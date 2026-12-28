import { createHash } from "node:crypto";
import { now } from "./clock.ts";
import { pool, transaction, type Db } from "./db.ts";
import { newLonelySeats, singleSeatPossible, type RowSeat } from "./engine/lonely.ts";
import { priceBooking, type Promotions } from "./engine/pricing.ts";

export type Violation = { rule: "MAX_SEATS" | "SEAT_TAKEN" | "LONELY_SEAT" | "UNKNOWN_SEAT" | "EVENT_STARTED"; seats: string[]; message: string };
export class HoldRejected extends Error {
  status: number;
  violations: Violation[];
  constructor(status: number, violations: Violation[]) {
    super("Hold rejected");
    this.status = status;
    this.violations = violations;
  }
}
export class IdempotencyConflict extends Error {}

type HoldRequest = { userId: number; eventId: number; seats: string[]; coupon: string | null; idempotencyKey: string };
type SeatRow = { id: number; label: string; number: number; row_id: number; row_position: number; section: string; price: number; taken: boolean };

/** Every seat of the event. A hold is active only while held_until is in the future, so no worker is needed to free it. */
async function readSeats(db: Pick<Db, "query">, eventId: number, at: Date): Promise<SeatRow[]> {
  const result = await db.query(
    `SELECT s.id, r.label || '-' || s.number AS label, s.number, r.id AS row_id, r.position AS row_position,
            sec.name AS section, sec.price_poisha AS price,
            (c.seat_id IS NOT NULL AND (c.held_until IS NULL OR c.held_until > $2)) AS taken
     FROM seats s JOIN seat_rows r ON r.id = s.row_id JOIN sections sec ON sec.id = r.section_id
     LEFT JOIN seat_claims c ON c.seat_id = s.id
     WHERE s.event_id = $1 ORDER BY r.position, s.number`, [eventId, at]);
  return result.rows;
}

export async function seatMap(eventId: number) {
  return (await readSeats(pool, eventId, now())).map(({ label, section, price, taken }) => ({ id: label, section, price, taken }));
}

export async function readPromotions(db: Pick<Db, "query">, eventId: number): Promise<Promotions> {
  const event = (await db.query("SELECT * FROM events WHERE id = $1", [eventId])).rows[0];
  const rows = (await db.query("SELECT * FROM promotions WHERE event_id = $1", [eventId])).rows;
  const eb = rows.find((p) => p.kind === "EARLY_BIRD");
  const group = rows.find((p) => p.kind === "GROUP");
  return {
    earlyBird: eb ? { percentBp: eb.percent_bp, sections: eb.sections, validUntil: eb.valid_until } : null,
    group: group ? { percentBp: group.percent_bp, minSeats: group.min_seats, validUntil: group.valid_until } : null,
    coupons: rows.filter((p) => p.kind === "COUPON").map((p) => ({
      code: p.code, percentBp: p.percent_bp, minSubtotal: p.min_subtotal ?? 0, cap: p.cap_poisha, validUntil: p.valid_until,
    })),
    serviceFee: { percentBp: event.service_fee_bp, min: event.service_fee_min, max: event.service_fee_max },
    vatBp: event.vat_bp,
  };
}

/** Holds every seat or none. Returns null when the event does not exist. */
export function createHold(request: HoldRequest) {
  const { userId, eventId, seats: labels, coupon, idempotencyKey } = request;
  const hash = createHash("sha256").update(JSON.stringify([eventId, [...labels].sort(), coupon])).digest("hex");

  return transaction(async (db) => {
    // STEP 1. Same customer + same key: wait for the first request, then return its hold.
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`${userId}:${idempotencyKey}`]);
    const earlier = (await db.query(
      "SELECT id, request_hash FROM bookings WHERE user_id = $1 AND idempotency_key = $2", [userId, idempotencyKey])).rows[0];
    if (earlier) {
      if (earlier.request_hash !== hash) throw new IdempotencyConflict();
      return readBooking(earlier.id, userId, db);
    }

    const event = (await db.query("SELECT * FROM events WHERE id = $1", [eventId])).rows[0];
    if (!event) return null;

    // STEP 2. Lock the whole ROW of every requested seat, not only the seats: the lonely-seat rule
    // depends on the neighbours. ORDER BY id = everybody locks in the same order = no deadlock.
    await db.query(
      `SELECT id FROM seat_rows WHERE id IN (
         SELECT s.row_id FROM seats s JOIN seat_rows r ON r.id = s.row_id
         WHERE s.event_id = $1 AND r.label || '-' || s.number = ANY($2))
       ORDER BY id FOR UPDATE`, [eventId, labels]);

    // STEP 3. Read the time and the seats only AFTER the lock, so we see what the previous owner committed.
    const at = now();
    const all = await readSeats(db, eventId, at);
    const wanted = new Set(labels);
    const chosen = all.filter((s) => wanted.has(s.label));
    const violations = checkRules(all, labels, event, at);
    if (violations.length > 0) {
      throw new HoldRejected(violations.some((v) => v.rule === "SEAT_TAKEN") ? 409 : 422, violations);
    }

    // STEP 4. Price it once and save everything in this same transaction.
    const price = priceBooking(
      chosen.map((s) => ({ id: s.label, rowPosition: s.row_position, number: s.number, section: s.section, price: s.price })),
      await readPromotions(db, eventId), coupon, at);
    const expiresAt = new Date(at.getTime() + event.hold_seconds * 1000);
    const booking = (await db.query(
      `INSERT INTO bookings (event_id, user_id, status, coupon, idempotency_key, request_hash, created_at, hold_expires_at, price, payable_poisha)
       VALUES ($1,$2,'HELD',$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [eventId, userId, coupon, idempotencyKey, hash, at, expiresAt, price, price.payable])).rows[0];

    const seatIds = chosen.map((s) => s.id);
    const nets = chosen.map((s) => price.seats.find((p) => p.id === s.label)!.net);
    await db.query(
      "INSERT INTO booking_seats (booking_id, event_id, seat_id, net_poisha) SELECT $1, $2, * FROM unnest($3::bigint[], $4::bigint[])",
      [booking.id, eventId, seatIds, nets]);
    // Remove expired claims, then insert ours. If a seat still had an owner, the PRIMARY KEY makes this fail.
    await db.query("DELETE FROM seat_claims WHERE seat_id = ANY($1) AND held_until <= $2", [seatIds, at]);
    await db.query("INSERT INTO seat_claims (seat_id, booking_id, held_until) SELECT unnest($1::bigint[]), $2, $3",
      [seatIds, booking.id, expiresAt]);
    return readBooking(booking.id, userId, db);
  });
}

/** Collects every broken rule instead of stopping at the first one. */
function checkRules(all: SeatRow[], labels: string[], event: { max_seats_per_booking: number; relax_lonely_rule: boolean; starts_at: Date }, at: Date): Violation[] {
  const violations: Violation[] = [];
  const known = new Map(all.map((s) => [s.label, s]));
  const unknown = labels.filter((l) => !known.has(l));
  const taken = labels.filter((l) => known.get(l)?.taken);

  if (at >= event.starts_at) violations.push({ rule: "EVENT_STARTED", seats: [], message: "This event has already started" });
  if (unknown.length) violations.push({ rule: "UNKNOWN_SEAT", seats: unknown, message: `No such seat: ${unknown.join(", ")}` });
  if (labels.length > event.max_seats_per_booking) {
    violations.push({ rule: "MAX_SEATS", seats: labels, message: `You can book at most ${event.max_seats_per_booking} seats` });
  }
  if (taken.length) violations.push({ rule: "SEAT_TAKEN", seats: taken, message: `Already taken: ${taken.join(", ")}` });

  const rows = new Map<number, RowSeat[]>();
  for (const s of all) {
    const row = rows.get(s.row_id) ?? [];
    row.push({ id: s.label, taken: s.taken });
    rows.set(s.row_id, row);
  }
  const selected = new Set(labels);
  const lonely = [...rows.values()].flatMap((row) => newLonelySeats(row, selected));
  const lifted = event.relax_lonely_rule && labels.length === 1 && !singleSeatPossible([...rows.values()]);
  if (lonely.length && !lifted) {
    violations.push({ rule: "LONELY_SEAT", seats: lonely, message: `Your selection leaves ${lonely.join(", ")} alone` });
  }
  return violations;
}

/** Only the owner can read a booking; for anybody else it does not exist. */
export async function readBooking(id: string, userId: number, db: Pick<Db, "query"> = pool) {
  const b = (await db.query("SELECT * FROM bookings WHERE id = $1 AND user_id = $2", [id, userId])).rows[0];
  if (!b) return null;
  const expired = b.status === "HELD" && b.hold_expires_at <= now();
  return {
    id: b.id as string, eventId: b.event_id as number, status: (expired ? "EXPIRED" : b.status) as string,
    expiresAt: b.hold_expires_at as Date, serverTime: now(), price: b.price as ReturnType<typeof priceBooking>,
  };
}

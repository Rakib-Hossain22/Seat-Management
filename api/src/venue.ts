import { z } from "zod";
import type { Db } from "./db.ts";

const int = z.number().int().nonnegative();
const date = z.iso.datetime({ offset: true });
export const Venue = z.object({
  slug: z.string(), name: z.string(), startsAt: date, timezone: z.string(),
  maxSeatsPerBooking: int, holdSeconds: int,
  serviceFee: z.object({ percentBp: int, min: int, max: int }),
  vatBp: int, relaxLonelyRule: z.boolean(),
  sections: z.array(z.object({ name: z.string(), price: int, rows: z.array(z.string()), seatsPerRow: int })),
  promotions: z.array(z.object({
    kind: z.enum(["EARLY_BIRD", "GROUP", "COUPON"]), percentBp: int, code: z.string().optional(),
    sections: z.array(z.string()).optional(), minSeats: int.optional(), minSubtotal: int.optional(),
    cap: int.optional(), validUntil: date.optional(),
  })),
  refundTiers: z.array(z.object({ minHours: int, percentBp: int })),
});

/** Loads one event with its seats and rules. Any venue in this format works without code changes. */
export async function loadVenue(db: Db, raw: unknown, organizerId: number): Promise<number> {
  const v = Venue.parse(raw);
  const event = await db.query(
    `INSERT INTO events (slug, organizer_id, name, starts_at, timezone, max_seats_per_booking, hold_seconds,
       service_fee_bp, service_fee_min, service_fee_max, vat_bp, relax_lonely_rule)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [v.slug, organizerId, v.name, v.startsAt, v.timezone, v.maxSeatsPerBooking, v.holdSeconds,
      v.serviceFee.percentBp, v.serviceFee.min, v.serviceFee.max, v.vatBp, v.relaxLonelyRule]);
  const eventId: number = event.rows[0].id;
  let position = 0;
  for (const s of v.sections) {
    const section = await db.query(
      "INSERT INTO sections (event_id, name, price_poisha) VALUES ($1,$2,$3) RETURNING id", [eventId, s.name, s.price]);
    for (const label of s.rows) {
      const row = await db.query(
        "INSERT INTO seat_rows (event_id, section_id, label, position) VALUES ($1,$2,$3,$4) RETURNING id",
        [eventId, section.rows[0].id, label, ++position]);
      await db.query("INSERT INTO seats (event_id, row_id, number) SELECT $1, $2, generate_series(1, $3::int)",
        [eventId, row.rows[0].id, s.seatsPerRow]);
    }
  }
  for (const p of v.promotions) {
    await db.query(
      `INSERT INTO promotions (event_id, kind, code, percent_bp, sections, min_seats, min_subtotal, cap_poisha, valid_until)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [eventId, p.kind, p.code, p.percentBp, p.sections, p.minSeats, p.minSubtotal, p.cap, p.validUntil]);
  }
  for (const t of v.refundTiers) {
    await db.query("INSERT INTO refund_tiers VALUES ($1,$2,$3)", [eventId, t.minHours, t.percentBp]);
  }
  return eventId;
}

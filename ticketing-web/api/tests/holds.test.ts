// Runs over HTTP against a real PostgreSQL. DB_POOL gives every parallel request its own connection.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { app } from "../src/app.ts";
import { createSession } from "../src/auth.ts";
import { resetClock, setClock } from "../src/clock.ts";
import { pool, transaction } from "../src/db.ts";
import { loadVenue } from "../src/venue.ts";

if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Use a database with 'test' in its name: these tests delete data");
const concert = JSON.parse(await readFile(new URL("../seed/winter-concert.json", import.meta.url), "utf8"));
const T0 = "2027-01-02T12:00:00+06:00";
const cookies: string[] = [];
let organizerId = 0, eventId = 0, base = "";
const server = app.listen(0);

before(async () => {
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  setClock(T0);
  await pool.query("TRUNCATE users, events CASCADE");
  const add = async (email: string, role: string) =>
    (await pool.query("INSERT INTO users (email, password_hash, role) VALUES ($1,'x',$2) RETURNING id", [email, role])).rows[0].id;
  organizerId = await add("o@test", "organizer");
  for (let i = 0; i < 50; i++) cookies.push(`session=${await createSession(await add(`c${i}@test`, "customer"))}`);
});
beforeEach(async () => { setClock(T0); await useVenue(concert); });
afterEach(resetClock);
after(async () => { server.close(); await pool.end(); });

async function useVenue(venue: object) {
  await pool.query("TRUNCATE events CASCADE");
  eventId = await transaction((db) => loadVenue(db, venue, organizerId));
}
async function hold(seats: string[], customer = 0, key: string = randomUUID(), extra: object = {}) {
  const res = await fetch(`${base}/holds`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookies[customer]!, "Idempotency-Key": key },
    body: JSON.stringify({ eventId, seats, ...extra }),
  });
  return { status: res.status, body: await res.json() as any };
}
const range = (row: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `${row}-${from + i}`);
/** Marks seats as sold without the hold rules, to set up a scenario. */
async function sell(...labels: string[]) {
  await transaction(async (db) => {
    const user = (await db.query("SELECT id FROM users WHERE role = 'customer' LIMIT 1")).rows[0].id;
    const booking = (await db.query(
      `INSERT INTO bookings (event_id, user_id, status, idempotency_key, request_hash, created_at, hold_expires_at, price, payable_poisha)
       VALUES ($1,$2,'HELD',$3,'x',now(),now(),'{}',0) RETURNING id`, [eventId, user, randomUUID()])).rows[0].id;
    const n = await db.query(
      `WITH s AS (INSERT INTO booking_seats SELECT $1, s.event_id, s.id, 0 FROM seats s JOIN seat_rows r ON r.id = s.row_id
         WHERE s.event_id = $2 AND r.label || '-' || s.number = ANY($3) RETURNING seat_id)
       SELECT seat_id FROM s`, [booking, eventId, labels]);
    assert.equal(n.rowCount, labels.length);
    await db.query("INSERT INTO seat_claims SELECT unnest($1::bigint[]), $2, NULL", [n.rows.map((r) => r.seat_id), booking]);
  });
}
const lonely = (r: { body: any }) => r.body.violations.find((v: any) => v.rule === "LONELY_SEAT")?.seats;

test("TC-01 seven seats", async () => {
  const r = await hold(range("G", 1, 7));
  assert.equal(r.status, 422);
  assert.deepEqual(r.body.violations.map((v: any) => v.rule), ["MAX_SEATS"]);
});
test("TC-02 leaves C-5 alone, then a legal choice", async () => {
  await sell(...range("C", 1, 4));
  const r = await hold(["C-6", "C-7"]);
  assert.equal(r.status, 422);
  assert.deepEqual(lonely(r), ["C-5"]);
  assert.equal((await hold(["C-5", "C-6"])).status, 201);
});
test("TC-03 both lonely seats are listed", async () => {
  const r = await hold(["D-2", "D-3", "D-5"]);
  assert.equal(r.status, 422);
  assert.deepEqual(lonely(r), ["D-1", "D-4"]);
});
test("TC-04 a seat that was already alone can be booked", async () => {
  await sell("F-1", "F-3");
  assert.equal((await hold(["F-2"])).status, 201);
});
test("TC-05 fifty customers, one pair of seats", async () => {
  const results = await Promise.all(cookies.map((_, i) => hold(["C-1", "C-2"], i)));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  const losers = results.filter((r) => r.status === 409);
  assert.equal(losers.length, 49);
  for (const r of losers) assert.deepEqual(r.body.violations.find((v: any) => v.rule === "SEAT_TAKEN").seats, ["C-1", "C-2"]);
});
test("TC-06 neighbours in parallel never leave E-3 alone", async () => {
  for (let i = 0; i < 20; i++) {
    await useVenue(concert);
    const results = await Promise.all([hold(["E-1", "E-2"], 0), hold(["E-4", "E-5"], 1)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 422]);
  }
});
test("TC-07 same seats in opposite order: no deadlock", async () => {
  for (let i = 0; i < 20; i++) {
    await useVenue(concert);
    const results = await Promise.all([hold(["C-1", "C-2", "C-3"], 0), hold(["C-3", "C-2", "C-1"], 1)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  }
});
test("seats in several rows, opposite order: no deadlock", async () => {
  for (let i = 0; i < 20; i++) {
    await useVenue(concert);
    const results = await Promise.all([hold(["C-1", "G-1"], 0), hold(["G-1", "C-1"], 1)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  }
});
test("TC-14 an expired hold is free at once, with no worker", async () => {
  const first = await hold(["C-1", "C-2"], 0);
  setClock("2027-01-02T12:07:59+06:00");
  assert.equal((await hold(["C-1", "C-2"], 1)).status, 409);
  setClock("2027-01-02T12:08:00+06:00");
  assert.equal((await hold(["C-1", "C-2"], 1)).status, 201);
  const old = await fetch(`${base}/bookings/${first.body.id}`, { headers: { Cookie: cookies[0]! } });
  assert.equal((await old.json() as any).status, "EXPIRED");
});
test("TC-15 double click returns the same hold", async () => {
  const key = randomUUID();
  const [a, b] = await Promise.all([hold(["C-1", "C-2"], 0, key), hold(["C-1", "C-2"], 0, key)]);
  assert.equal(a.status, 201);
  assert.deepEqual(a, b);
  assert.equal((await pool.query("SELECT 1 FROM bookings")).rowCount, 1);
  assert.equal((await hold(["C-5"], 0, key)).status, 422); // same key, different request
});
test("all violations come back together", async () => {
  await sell("D-3");
  const r = await hold(["D-2", "D-3", "G-1", "G-2", "G-3", "G-4", "G-5"]);
  assert.equal(r.status, 409);
  assert.deepEqual(r.body.violations.map((v: any) => v.rule), ["MAX_SEATS", "SEAT_TAKEN", "LONELY_SEAT"]);
});
test("D2 the last two free seats can be sold one by one", async () => {
  const map = (await (await fetch(`${base}/events/${eventId}/seats`)).json() as any).seats.map((s: any) => s.id);
  await sell(...map.filter((id: string) => id !== "C-1" && id !== "C-2"));
  assert.equal((await hold(["C-1"])).status, 201);
});
test("the database itself refuses a second owner", async () => {
  const a = await hold(["C-1", "C-2"]);
  await assert.rejects(pool.query(
    "INSERT INTO seat_claims SELECT seat_id, booking_id, NULL FROM booking_seats WHERE booking_id = $1", [a.body.id]), /duplicate key/);
});
test("a different venue works with no code change", async () => {
  await useVenue({ ...concert, slug: "small", maxSeatsPerBooking: 2, promotions: [],
    sections: [{ name: "BALCONY", price: 99900, rows: ["AA"], seatsPerRow: 5 }] });
  assert.equal((await hold(["AA-1", "AA-2", "AA-3"])).body.violations[0].message, "You can book at most 2 seats");
  const r = await hold(["AA-1", "AA-2"]);
  assert.equal(r.status, 201);
  assert.equal(r.body.price.gross, 199800);
});
test("access: 401 without sign-in, 404 for another customer's booking", async () => {
  assert.equal((await fetch(`${base}/holds`, { method: "POST" })).status, 401);
  const mine = await hold(["C-1", "C-2"], 0);
  assert.equal((await fetch(`${base}/bookings/${mine.body.id}`, { headers: { Cookie: cookies[1]! } })).status, 404);
});

import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { requireUser, setSessionCookie, signIn, type User } from "./auth.ts";
import { pool } from "./db.ts";
import { createHold, HoldRejected, IdempotencyConflict, readBooking, seatMap } from "./holds.ts";

export const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "20kb" }));

const Id = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const Login = z.object({ email: z.string(), password: z.string().max(200) });
const Hold = z.object({
  eventId: Id,
  seats: z.array(z.string().max(20)).min(1).max(100).refine((s) => new Set(s).size === s.length, "A seat is listed twice"),
  coupon: z.string().trim().toUpperCase().max(40).nullish().transform((c) => c || null),
});
const Key = z.string({ error: "Idempotency-Key header is required" }).min(8).max(100);

app.get("/health", async (_req, res) => { await pool.query("SELECT 1"); res.json({ ok: true }); });

app.post("/auth/login", async (req, res) => {
  const { email, password } = Login.parse(req.body);
  const token = await signIn(email, password);
  if (!token) return void res.status(401).json({ error: "Wrong email or password" });
  setSessionCookie(res, token);
  res.json({ ok: true });
});

app.get("/auth/me", requireUser, (_req, res) => { res.json(res.locals.user); });

app.get("/events", async (_req, res) => {
  res.json((await pool.query("SELECT id, name FROM events ORDER BY starts_at, id")).rows);
});

app.get("/events/:id/seats", async (req, res) => {
  const eventId = Id.parse(req.params.id);
  const event = (await pool.query(
    `SELECT id, name, starts_at AS "startsAt", timezone, max_seats_per_booking AS "maxSeats" FROM events WHERE id = $1`, [eventId])).rows[0];
  if (!event) return void res.status(404).json({ error: "Not found" });
  res.json({ event, seats: await seatMap(eventId) });
});

app.post("/holds", requireUser, async (req, res) => {
  const user = res.locals.user as User;
  if (user.role !== "customer") return void res.status(403).json({ error: "Only customers can hold seats" });
  const idempotencyKey = Key.parse(req.get("Idempotency-Key"));
  const hold = await createHold({ ...Hold.parse(req.body), idempotencyKey, userId: user.id });
  if (!hold) return void res.status(404).json({ error: "Not found" });
  res.status(201).json(hold);
});

app.get("/bookings/:id", requireUser, async (req, res) => {
  const id = z.uuid().safeParse(req.params.id);
  const booking = id.success ? await readBooking(id.data, (res.locals.user as User).id) : null;
  if (!booking) return void res.status(404).json({ error: "Not found" });
  res.json(booking);
});

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof HoldRejected) return void res.status(error.status).json({ violations: error.violations });
  if (error instanceof IdempotencyConflict) return void res.status(422).json({ error: "This Idempotency-Key was used for a different request" });
  if (error instanceof z.ZodError) return void res.status(400).json({ error: "Invalid request", issues: error.issues });
  const status = (error as { status?: number }).status;
  if (status && status >= 400 && status < 500) return void res.status(status).json({ error: "Invalid request" });
  console.error(error);
  res.status(500).json({ error: "Something went wrong" });
});

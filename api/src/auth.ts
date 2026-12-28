import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { NextFunction, Request, Response } from "express";
import { now } from "./clock.ts";
import { pool } from "./db.ts";

const derive = promisify<string, Buffer, number, Buffer>(scrypt);
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const SESSION_HOURS = 12;
export type User = { id: number; email: string; role: "customer" | "organizer" };

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await derive(password, salt, 32)).toString("hex")}`;
}

async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [salt = "", hash = ""] = stored.split(":");
  return timingSafeEqual(await derive(password, Buffer.from(salt, "hex"), 32), Buffer.from(hash, "hex"));
}

const unknownUserHash = await hashPassword(randomBytes(16).toString("hex"));

/** Returns a session token, or null. Only the hash of the token is stored. */
export async function signIn(email: string, password: string): Promise<string | null> {
  const user = (await pool.query("SELECT id, password_hash FROM users WHERE email = $1", [email])).rows[0];
  // Hash even for an unknown email, so the response time does not reveal which emails exist.
  const ok = await passwordMatches(password, user?.password_hash ?? unknownUserHash);
  return user && ok ? createSession(user.id) : null;
}

export async function createSession(userId: number): Promise<string> {
  const token = randomBytes(32).toString("hex");
  await pool.query("INSERT INTO sessions VALUES ($1, $2, $3)",
    [sha256(token), userId, new Date(now().getTime() + SESSION_HOURS * 3_600_000)]);
  return token;
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie("session", token, {
    httpOnly: true, sameSite: "lax", secure: process.env.COOKIE_SECURE === "true", maxAge: SESSION_HOURS * 3_600_000,
  });
}

export async function requireUser(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = /(?:^|;\s*)session=([0-9a-f]{64})/.exec(req.headers.cookie ?? "")?.[1];
  const found = token && (await pool.query(
    "SELECT u.id, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > $2",
    [sha256(token), now()])).rows[0];
  if (!found) { res.status(401).json({ error: "Please sign in" }); return; }
  res.locals.user = found as User;
  next();
}

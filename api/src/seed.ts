// npm run seed                     -> the Appendix A event
// npm run seed -- path/other.json  -> any other venue
import { readFile } from "node:fs/promises";
import { hashPassword } from "./auth.ts";
import { pool, transaction } from "./db.ts";
import { loadVenue } from "./venue.ts";

const password = process.env.SEED_PASSWORD;
if (!password) throw new Error("SEED_PASSWORD is not set");
const venue = JSON.parse(await readFile(process.argv[2] ?? new URL("../seed/winter-concert.json", import.meta.url), "utf8"));

await transaction(async (db) => {
  for (const [email, role] of [["customer@example.com", "customer"], ["organizer@example.com", "organizer"]] as const) {
    await db.query("INSERT INTO users (email, password_hash, role) VALUES ($1,$2,$3) ON CONFLICT (email) DO NOTHING",
      [email, await hashPassword(password), role]);
  }
  const exists = await db.query("SELECT 1 FROM events WHERE slug = $1", [venue.slug]);
  if (exists.rowCount) return console.log(`${venue.slug} is already loaded`);
  const organizer = await db.query("SELECT id FROM users WHERE email = 'organizer@example.com'");
  console.log(`loaded ${venue.slug} as event ${await loadVenue(db, venue, organizer.rows[0].id)}`);
});
await pool.end();

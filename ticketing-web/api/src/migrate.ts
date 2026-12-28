import { readdir, readFile } from "node:fs/promises";
import { pool, transaction } from "./db.ts";

const dir = new URL("../migrations/", import.meta.url);
await transaction(async (db) => {
  await db.query("SELECT pg_advisory_xact_lock(1)"); // two containers may start together
  await db.query("CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY)");
  for (const name of (await readdir(dir)).sort()) {
    const done = await db.query("SELECT 1 FROM migrations WHERE name = $1", [name]);
    if (done.rowCount) continue;
    await db.query(await readFile(new URL(name, dir), "utf8"));
    await db.query("INSERT INTO migrations VALUES ($1)", [name]);
    console.log(`applied ${name}`);
  }
});
await pool.end();

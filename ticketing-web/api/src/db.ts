import pg from "pg";

pg.types.setTypeParser(20, (text) => { // BIGINT -> number, refusing to lose digits
  const value = Number(text);
  if (!Number.isSafeInteger(value)) throw new Error(`Unsafe integer from database: ${text}`);
  return value;
});

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
export const pool = new pg.Pool({ connectionString: url, max: Number(process.env.DB_POOL ?? 20) });
export type Db = pg.PoolClient;

export async function transaction<T>(work: (db: Db) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const result = await work(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

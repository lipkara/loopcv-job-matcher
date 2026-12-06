import pg from "pg";
import { createLogger } from "./logger.js";

/** A connection pool. Its query(text, values) is the only thing the rest of the app uses. */
export function createPool({
  url = process.env.DATABASE_URL ?? "postgresql://loopcv:loopcv@localhost:5433/loopcv",
  logger = createLogger(),
} = {}) {
  const pool = new pg.Pool({ connectionString: url });
  // An idle connection can be dropped by Postgres (e.g. on a restart). Without a listener that error
  // would crash the process; with one, the pool discards the connection and opens a new one when needed.
  pool.on("error", (err) => logger.error(`Idle database connection failed: ${err.message}`));
  return pool;
}

/**
 * Runs fn(client) on one connection inside BEGIN ... COMMIT, and returns its result. If fn throws, ROLLBACK
 * undoes everything it wrote and fn's error is passed on. The connection always goes back to the pool, or is
 * dropped if it broke.
 */
export async function transaction(db, fn) {
  const client = await db.connect();
  // While a connection is checked out, the pool doesn't listen for its errors. If Postgres drops it between
  // two statements, that error would crash the process; with this listener, the next statement fails instead.
  const ignore = () => {};
  client.on("error", ignore);
  let broken;
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    // If ROLLBACK fails too, the connection is broken: keep fn's error, and have the pool drop the connection.
    await client.query("ROLLBACK").catch((rollbackErr) => {
      broken = rollbackErr;
    });
    throw err;
  } finally {
    client.removeListener("error", ignore);
    client.release(broken);
  }
}

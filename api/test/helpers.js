import { randomUUID } from "node:crypto";
import IORedis from "ioredis";
import pg from "pg";

const DATABASE_URL = process.env.DATABASE_URL ?? "postgresql://loopcv:loopcv@localhost:5433/loopcv";
const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6380";

/** A reason to skip the database tests, or false when Postgres is reachable. */
export async function dbUnavailable() {
  const client = new pg.Client({ connectionString: DATABASE_URL, connectionTimeoutMillis: 2000 });
  try {
    await client.connect();
    return false;
  } catch (err) {
    return `Postgres is not reachable (${err.message})`;
  } finally {
    await client.end().catch(() => {});
  }
}

// Inside the test's transaction, a transaction the app opens itself becomes a savepoint, so its COMMIT
// can't end the test's transaction and its ROLLBACK undoes only its own work.
const AS_SAVEPOINT = {
  BEGIN: "SAVEPOINT app_tx",
  COMMIT: "RELEASE SAVEPOINT app_tx",
  ROLLBACK: "ROLLBACK TO SAVEPOINT app_tx",
};

/**
 * Runs fn(db) inside a transaction that is always rolled back, so tests never change real data.
 * `db` works like the app's pool: query(), and connect() for code that opens its own transaction.
 */
export async function inTransaction(fn) {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  const db = {
    query: (text, values) => client.query(text, values),
    connect: async () => ({
      query: (text, values) => client.query(AS_SAVEPOINT[text] ?? text, values),
      on() {},
      removeListener() {},
      release() {},
    }),
  };
  try {
    await client.query("BEGIN");
    await fn(db);
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
}

/** Inserts one job (an Athens "test pilot" unless overridden) and returns its id. */
export async function insertJob(client, overrides = {}) {
  const id = overrides.id ?? randomUUID();
  const job = {
    title: "Test Pilot",
    normalized_title: "test pilot",
    seniority: null,
    company: "Test Co",
    city: "Athens",
    country: "GR",
    lat: 37.98,
    lon: 23.73,
    is_remote: false,
    posted_at: "2026-11-01",
    url: `https://example.com/${id}`,
    removed_at: null,
    ...overrides,
  };
  await client.query(
    `INSERT INTO jobs (id, title, normalized_title, seniority, company, city, country, lat, lon,
                       is_remote, posted_at, url, source_ids, removed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, ARRAY[$1]::uuid[], $13)`,
    [id, job.title, job.normalized_title, job.seniority, job.company, job.city, job.country, job.lat, job.lon,
     job.is_remote, job.posted_at, job.url, job.removed_at],
  );
  return id;
}

/** A reason to skip the Redis tests, or false when Redis is reachable. */
export async function redisUnavailable() {
  const redis = new IORedis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null });
  try {
    await redis.connect();
    await redis.ping();
    return false;
  } catch (err) {
    return `Redis is not reachable (${err.message})`;
  } finally {
    redis.disconnect();
  }
}

/** A Redis connection for tests; BullMQ workers need maxRetriesPerRequest: null. Close it with quit(). */
export function createTestRedis() {
  return new IORedis(REDIS_URL, { maxRetriesPerRequest: null });
}

/** A name no other test uses, for queues and Redis keys. */
export function uniqueName(prefix) {
  return `${prefix}-${randomUUID()}`;
}

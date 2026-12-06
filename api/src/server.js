import IORedis from "ioredis";
import { createApp } from "./app.js";
import { createPool } from "./db.js";
import { createLogger } from "./logger.js";
import { createApplyQueue } from "./queue/apply-queue.js";
import { createFairTickets } from "./queue/fair-tickets.js";

const port = Number(process.env.PORT ?? 3000);
const logger = createLogger();
const db = createPool({ logger });
// One retry per command: with Redis down an apply run answers 503 in about 50 ms instead of about 10 s
// (ioredis' default of 20 retries). Commands sent while it is still connecting wait for the connection.
const redis = new IORedis(process.env.REDIS_URL ?? "redis://localhost:6380", { maxRetriesPerRequest: 1 });
const applyQueue = createApplyQueue({ connection: redis, tickets: createFairTickets(redis), logger });

// Express 5 passes a listen failure (e.g. the port is taken) to this callback: throw it, so the process
// exits with an error instead of printing "listening" and quietly stopping.
const server = createApp({ db, logger, applyQueue }).listen(port, (err) => {
  if (err) throw err;
  logger.info(`API listening on port ${port}`);
});

// `docker compose stop` sends SIGTERM: finish open requests, then close the queue, Redis and the database pool.
process.on("SIGTERM", () => {
  logger.info("Shutting down");
  server.close(async () => {
    await applyQueue.close();
    await redis.quit();
    await db.end();
  });
});

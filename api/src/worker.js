// The second process (compose service "applier"): takes applications off the queue and applies,
// APPLY_CONCURRENCY at a time. The API only puts them on the queue.
import { Worker } from "bullmq";
import IORedis from "ioredis";
import { createPool } from "./db.js";
import { createLogger } from "./logger.js";
import { createApplyQueue } from "./queue/apply-queue.js";
import { createFairTickets } from "./queue/fair-tickets.js";
import { createApplicationsRepository } from "./repositories/applications.repository.js";
import { createApplier } from "./worker/applier.js";
import { resetTicketsWhenIdle } from "./worker/reset-when-idle.js";

const logger = createLogger();
const concurrency = Number(process.env.APPLY_CONCURRENCY ?? 5);
const db = createPool({ logger });
// A BullMQ worker waits for jobs with blocking Redis commands, so ioredis must not give up on them.
const redis = new IORedis(process.env.REDIS_URL ?? "redis://localhost:6380", { maxRetriesPerRequest: null });
const tickets = createFairTickets(redis);
const applyQueue = createApplyQueue({ connection: redis, tickets, logger });
const applications = createApplicationsRepository(db);

const worker = new Worker(applyQueue.name, createApplier({ applications, tickets, logger }), {
  connection: redis,
  concurrency,
});
resetTicketsWhenIdle({ worker, applyQueue, tickets, logger });
// E.g. Redis restarting: log it instead of crashing (an "error" event with no listener throws); BullMQ reconnects.
worker.on("error", (err) => logger.error(`Worker error: ${err.message}`, err));
logger.info(`Applier started: queue "${applyQueue.name}", ${concurrency} at a time`);

// `docker compose stop` sends SIGTERM: let the active applications finish, then close the connections.
process.on("SIGTERM", async () => {
  logger.info("Shutting down");
  await worker.close();
  await applyQueue.close();
  await redis.quit();
  await db.end();
});

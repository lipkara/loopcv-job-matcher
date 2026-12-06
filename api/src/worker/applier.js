// What the worker does with one queued application. There is no real job board to apply to, so it waits
// 200-800 ms like a real request would and fails one time in ten, which is what the retries are for.
// The applications table gets the outcome of every attempt; BullMQ decides whether to retry.
import { setTimeout as wait } from "node:timers/promises";
import { createLogger } from "../logger.js";

export function createApplier({
  applications,
  tickets,
  logger = createLogger(),
  random = Math.random,
  sleep = wait,
  failureRate = 0.1,
  minDelayMs = 200,
  maxDelayMs = 800,
}) {
  /** Called by the BullMQ Worker for each attempt; throwing tells BullMQ the attempt failed. */
  return async function apply(job) {
    const { userId, jobId } = job.data;
    const attempt = job.attemptsMade + 1;
    const maxAttempts = job.opts.attempts ?? 1;

    // This job has started, so the fairness clock moves up to its ticket (see fair-tickets.js).
    await tickets.started(job.opts.priority);

    try {
      await sleep(Math.round(minDelayMs + random() * (maxDelayMs - minDelayMs)));
      if (random() < failureRate) throw new Error("simulated application failure");
    } catch (err) {
      const last = attempt >= maxAttempts;
      // Not the last attempt: BullMQ will try again after the backoff, so it is still queued.
      await applications.update(userId, jobId, { status: last ? "failed" : "queued", attempts: attempt, error: err.message });
      if (last) logger.warn(`Gave up on job ${jobId} for user ${userId} after ${maxAttempts} attempts: ${err.message}`);
      else logger.warn(`Application to job ${jobId} for user ${userId} failed (attempt ${attempt} of ${maxAttempts}): ${err.message}, will retry`);
      throw err;
    }

    await applications.update(userId, jobId, { status: "applied", attempts: attempt, error: null });
    logger.info(`Applied to job ${jobId} for user ${userId} (attempt ${attempt} of ${maxAttempts})`);
  };
}

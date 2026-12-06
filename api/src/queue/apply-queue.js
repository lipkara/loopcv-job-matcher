// The BullMQ queue of applications. Fairness comes from the tickets (fair-tickets.js): each job's ticket is
// its BullMQ priority, and BullMQ always hands out the smallest priority first (FIFO among equal ones).
import { Queue } from "bullmq";
import { createLogger } from "../logger.js";

/** BullMQ's largest priority. */
export const MAX_PRIORITY = 2_097_151;

export function createApplyQueue({
  connection, tickets, name = "apply", logger = createLogger(), attempts = 3, backoffMs = 1000,
}) {
  const queue = new Queue(name, { connection });
  // BullMQ reports Redis trouble (Redis down: on every reconnect attempt) as an "error" event, and prints
  // the raw error when nobody listens. One line in our log format instead.
  queue.on("error", (err) => {
    logger.error(`Apply queue: Redis error ${[err.code, err.message].filter(Boolean).join(": ")}`);
  });
  return {
    name,

    /** One job per application, with the user's next tickets as priorities. Nothing to add: no Redis call. */
    async enqueue(userId, jobIds) {
      if (jobIds.length === 0) return;
      const ticketsTaken = await tickets.take(userId, jobIds.length);
      // The worker resets the tickets whenever the queue is empty, so this only happens to a queue that
      // hasn't been empty for about two million jobs. Those jobs then share the last priority (FIFO).
      const over = ticketsTaken.filter((ticket) => ticket > MAX_PRIORITY).length;
      if (over > 0) logger.warn(`Fairness tickets clamped to ${MAX_PRIORITY} for ${over} jobs of user ${userId}`);

      await queue.addBulk(jobIds.map((jobId, i) => ({
        name: "apply",
        data: { userId, jobId },
        opts: {
          jobId: `${userId}.${jobId}`, // BullMQ ids can't contain ":"; while queued, the same application can't be added twice
          priority: Math.min(ticketsTaken[i], MAX_PRIORITY),
          attempts,
          backoff: { type: "exponential", delay: backoffMs }, // 1 s, then 2 s
          removeOnComplete: true, // the applications table is the record
          removeOnFail: true,
        },
      })));
    },

    /** True when nothing is waiting, prioritized, delayed (a retry) or active. */
    async idle() {
      const counts = await queue.getJobCounts("waiting", "prioritized", "delayed", "active");
      return Object.values(counts).every((count) => count === 0);
    },

    close: () => queue.close(),
  };
}

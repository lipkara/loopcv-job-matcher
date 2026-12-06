import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { Queue, Worker } from "bullmq";
import { createApplyQueue } from "../src/queue/apply-queue.js";
import { createFairTickets } from "../src/queue/fair-tickets.js";
import { createTestRedis, redisUnavailable, uniqueName } from "./helpers.js";

const skip = await redisUnavailable();
const connection = skip ? null : createTestRedis();
after(() => connection?.quit());

/** An apply queue and tickets of its own, removed afterwards (`raw` is the same queue, used to empty it). */
async function withQueue(fn) {
  const name = uniqueName("test-apply");
  const tickets = createFairTickets(connection, { key: name });
  const applyQueue = createApplyQueue({ connection, tickets, name });
  const raw = new Queue(name, { connection });
  try {
    await fn({ applyQueue, tickets, name });
  } finally {
    await applyQueue.close();
    await raw.obliterate({ force: true });
    await raw.close();
    await tickets.reset();
  }
}

const ids = (count) => Array.from({ length: count }, () => randomUUID());

test("a user with 5 is served alongside a user with 50", { skip, timeout: 20_000 }, () =>
  withQueue(async ({ applyQueue, tickets, name }) => {
    const big = ids(50);
    await applyQueue.enqueue("a", big);
    await applyQueue.enqueue("b", ids(5));

    // One job at a time, so the order is exactly the queue's order.
    const served = [];
    let done;
    const finished = new Promise((resolve) => (done = resolve));
    const worker = new Worker(name, async (job) => {
      await tickets.started(job.opts.priority);
      served.push(job.data);
      if (served.length === 55) done();
    }, { connection, concurrency: 1 });
    await finished;
    await worker.close();

    const users = served.map((job) => job.userId);
    assert.deepEqual(users.slice(0, 10), ["a", "b", "a", "b", "a", "b", "a", "b", "a", "b"]);
    assert.deepEqual(served.filter((job) => job.userId === "a").map((job) => job.jobId), big);
  }));

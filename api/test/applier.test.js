import assert from "node:assert/strict";
import { after, test } from "node:test";
import { Worker } from "bullmq";
import { createLogger } from "../src/logger.js";
import { createApplyQueue } from "../src/queue/apply-queue.js";
import { createFairTickets } from "../src/queue/fair-tickets.js";
import { createApplicationsRepository } from "../src/repositories/applications.repository.js";
import { createPreferencesRepository } from "../src/repositories/preferences.repository.js";
import { createApplier } from "../src/worker/applier.js";
import { createTestRedis, dbUnavailable, inTransaction, insertJob, redisUnavailable, uniqueName } from "./helpers.js";

const skip = (await dbUnavailable()) || (await redisUnavailable());
const connection = skip ? null : createTestRedis();
after(() => connection?.quit());

/** u1 with one queued application; returns its job id and the repository. */
async function queuedApplication(db) {
  await createPreferencesRepository(db).save({
    user_id: "u1", titles: ["test pilot"], seniority: null,
    locations: [{ city: "Athens", country: "GR" }], near: null, remote: false,
  });
  const jobId = await insertJob(db);
  const applications = createApplicationsRepository(db);
  await applications.queue("u1", [jobId]);
  return { jobId, applications };
}

const statusOf = async (db, jobId) =>
  (await db.query("SELECT status, attempts, error FROM applications WHERE job_id = $1", [jobId])).rows[0];

test("a real worker retries with backoff until it gives up", { skip, timeout: 20_000 }, () =>
  inTransaction(async (db) => {
    const { jobId, applications } = await queuedApplication(db);
    const name = uniqueName("test-applier");
    const tickets = createFairTickets(connection, { key: name });
    const applyQueue = createApplyQueue({ connection, tickets, name, backoffMs: 10 });
    // Every attempt fails, with no waiting, so the test only takes the backoff (10 ms, then 20 ms).
    const apply = createApplier({
      applications, tickets, logger: createLogger("silent"), failureRate: 1, sleep: async () => {},
    });
    const worker = new Worker(name, apply, { connection, concurrency: 1 });
    try {
      await applyQueue.enqueue("u1", [jobId]);

      // Wait until the application is failed for good (after 3 attempts) and BullMQ has let go of the job.
      let row;
      let idle = false;
      for (let i = 0; i < 200 && !(row?.status === "failed" && idle); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 25));
        row = await statusOf(db, jobId);
        idle = await applyQueue.idle();
      }

      assert.deepEqual(row, { status: "failed", attempts: 3, error: "simulated application failure" });
      assert.equal(idle, true);
    } finally {
      await worker.close();
      await applyQueue.close();
      await tickets.reset();
    }
  }));

import assert from "node:assert/strict";
import { test } from "node:test";
import request from "supertest";
import { createApp } from "../src/app.js";
import { dbUnavailable, inTransaction, insertJob } from "./helpers.js";

const skip = await dbUnavailable();

function recordingLogger() {
  const lines = [];
  const log = (level) => (message) => lines.push(`${level} ${message}`);
  return { lines, info: log("INFO"), warn: log("WARNING"), error: log("ERROR") };
}

/** Stands in for the BullMQ queue: records what it was given, or refuses everything like Redis being down. */
function fakeQueue({ refuse = false } = {}) {
  const calls = [];
  return {
    calls,
    async enqueue(userId, jobIds) {
      if (refuse) throw new Error("connect ECONNREFUSED 127.0.0.1:6380");
      calls.push([userId, jobIds]);
    },
  };
}

const athens = { titles: ["test pilot"], locations: [{ city: "Athens", country: "GR" }] };
const savePrefs = (db, prefs = athens) => request(createApp({ db })).post("/users/u1/preferences").send(prefs).expect(200);
const applyRun = (db, applyQueue, logger) => request(createApp({ db, applyQueue, logger })).post("/users/u1/apply-runs");

/** Three matching jobs, oldest first, and one that doesn't match. */
async function threeMatches(db) {
  const ids = [];
  for (const posted_at of ["2026-11-01", "2026-11-02", "2026-11-03"]) ids.push(await insertJob(db, { posted_at }));
  await insertJob(db, { title: "Test Driver", normalized_title: "test driver" });
  await savePrefs(db);
  return ids;
}

const statuses = async (db) =>
  (await db.query("SELECT status, error FROM applications WHERE user_id = 'u1' ORDER BY job_id")).rows;

test("queues every match and reports the counts", { skip }, () =>
  inTransaction(async (db) => {
    const [oldest, middle, newest] = await threeMatches(db);
    const queue = fakeQueue();
    const logger = recordingLogger();

    const res = await applyRun(db, queue, logger).expect(202);

    assert.deepEqual(res.body, { queued: 3, skipped: 0 });
    assert.deepEqual(queue.calls, [["u1", [newest, middle, oldest]]]);
    assert.deepEqual(logger.lines, ["INFO Apply run for user u1: 3 queued, 0 skipped (already queued or applied)"]);
  }));

test("a second run queues nothing new", { skip }, () =>
  inTransaction(async (db) => {
    await threeMatches(db);
    const queue = fakeQueue();
    await applyRun(db, queue).expect(202);

    const res = await applyRun(db, queue).expect(202);

    assert.deepEqual(res.body, { queued: 0, skipped: 3 });
    assert.equal(queue.calls.length, 1);
  }));

test("503 when the queue refuses, and the applications are marked failed", { skip }, () =>
  inTransaction(async (db) => {
    await threeMatches(db);

    const res = await applyRun(db, fakeQueue({ refuse: true }), recordingLogger()).expect(503);

    assert.deepEqual(res.body, { error: "apply queue unavailable" });
    const failed = { status: "failed", error: "could not be queued" };
    assert.deepEqual(await statuses(db), [failed, failed, failed]);

    // Once the queue is back, the next run queues them all.
    const retry = await applyRun(db, fakeQueue()).expect(202);
    assert.deepEqual(retry.body, { queued: 3, skipped: 0 });
  }));

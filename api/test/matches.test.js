import assert from "node:assert/strict";
import { test } from "node:test";
import request from "supertest";
import { createApp } from "../src/app.js";
import { dbUnavailable, inTransaction, insertJob } from "./helpers.js";

const skip = await dbUnavailable();

const savePrefs = (db, prefs) => request(createApp({ db })).post("/users/u1/preferences").send(prefs).expect(200);
const matches = (db, query = "") => request(createApp({ db })).get(`/users/u1/matches${query}`);

const athens = { titles: ["test pilot"], locations: [{ city: "Athens", country: "GR" }] };

test("404 when the user has no preferences", { skip }, () =>
  inTransaction(async (db) => {
    const res = await matches(db).expect(404);
    assert.deepEqual(res.body, { error: "no preferences saved for this user" });
  }));

test("matches title and city, newest first, skips removed jobs and other titles", { skip }, () =>
  inTransaction(async (db) => {
    const older = await insertJob(db, { posted_at: "2026-11-01" });
    const newer = await insertJob(db, { posted_at: "2026-11-03" });
    await insertJob(db, { posted_at: "2026-11-05", removed_at: "2026-11-06" });
    await insertJob(db, { title: "Test Driver", normalized_title: "test driver", posted_at: "2026-11-05" });
    await savePrefs(db, athens);

    const res = await matches(db).expect(200);

    assert.deepEqual(res.body.jobs.map((job) => job.id), [newer, older]);
    assert.equal(res.body.total, 2);
    assert.equal(res.body.page, 1);
    assert.equal(res.body.limit, 20);
    assert.equal(res.body.total_pages, 1);
    assert.equal(res.body.jobs[0].posted_at, "2026-11-03");
    assert.equal(res.body.jobs[0].distance_km, null);
    assert.deepEqual(Object.keys(res.body.jobs[0]).sort(), [
      "company", "country", "city", "distance_km", "id", "is_remote", "normalized_title", "posted_at",
      "salary", "seniority", "title", "url",
    ].sort());
  }));

test("near finds jobs within the radius of the user's point", { skip }, () =>
  inTransaction(async (db) => {
    // One degree of longitude on the equator is about 111.2 km.
    const close = await insertJob(db, { lat: 0, lon: 1 });
    await insertJob(db, { lat: 0, lon: 2 });
    await insertJob(db, { lat: null, lon: null });

    await savePrefs(db, { titles: ["test pilot"], near: { lat: 0, lon: 0, radius_km: 120 } });
    let res = await matches(db).expect(200);
    assert.deepEqual(res.body.jobs.map((job) => job.id), [close]);
    const { distance_km } = res.body.jobs[0];
    assert.ok(distance_km > 111 && distance_km < 112, `distance ${distance_km}`);

    await savePrefs(db, { titles: ["test pilot"], near: { lat: 0, lon: 0, radius_km: 100 } });
    res = await matches(db).expect(200);
    assert.deepEqual(res.body.jobs, []);
  }));

test("paginates without overlap and reports totals", { skip }, () =>
  inTransaction(async (db) => {
    const ids = [
      await insertJob(db, { posted_at: "2026-11-01" }),
      await insertJob(db, { posted_at: "2026-11-02" }),
      await insertJob(db, { posted_at: "2026-11-03" }),
    ];
    await savePrefs(db, athens);

    const p1 = (await matches(db, "?limit=2").expect(200)).body;
    const p2 = (await matches(db, "?limit=2&page=2").expect(200)).body;
    const p3 = (await matches(db, "?limit=2&page=3").expect(200)).body;

    assert.equal(p1.jobs.length, 2);
    assert.equal(p2.jobs.length, 1);
    assert.deepEqual([...p1.jobs, ...p2.jobs].map((job) => job.id), [ids[2], ids[1], ids[0]]);
    for (const body of [p1, p2, p3]) {
      assert.equal(body.total, 3);
      assert.equal(typeof body.total, "number");
      assert.equal(body.total_pages, 2);
    }
    assert.deepEqual(p3.jobs, []);
    assert.equal(p3.page, 3);
  }));

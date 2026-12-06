import assert from "node:assert/strict";
import { test } from "node:test";
import request from "supertest";
import { createApp } from "../src/app.js";
import { dbUnavailable, inTransaction } from "./helpers.js";

const skip = await dbUnavailable();

const post = (db) => request(createApp({ db })).post("/users/u1/preferences");

test("saves preferences and returns them cleaned", { skip }, () =>
  inTransaction(async (db) => {
    const res = await post(db)
      .send({ titles: [" Backend Engineer ", "backend engineer"], locations: [{ city: "athens", country: "gr" }] })
      .expect(200);

    assert.deepEqual(res.body, {
      user_id: "u1",
      titles: ["backend engineer"],
      seniority: null,
      locations: [{ city: "Athens", country: "GR" }],
      near: null,
      remote: false,
    });
  }));

test("unknown title is refused with the valid list", { skip }, () =>
  inTransaction(async (db) => {
    const res = await post(db).send({ titles: ["backend developer"], remote: true }).expect(400);

    assert.equal(res.body.error, "unknown titles");
    assert.deepEqual(res.body.unknown, ["backend developer"]);
    assert.ok(res.body.valid_titles.includes("backend engineer"));
  }));

test("needs a location or remote", { skip }, () =>
  inTransaction(async (db) => {
    const res = await post(db).send({ titles: ["backend engineer"] }).expect(400);

    assert.equal(res.body.error, "invalid preferences");
  }));

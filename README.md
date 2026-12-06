# Loopcv take-home: job ingestion, matching and fair apply queue

A Python worker loads `jobs.json` into Postgres. A Node/Express API saves a user's preferences, returns the
matching jobs, and queues applications on a fair BullMQ queue that a separate worker processes.

## Run

```bash
docker compose up --build
```

This starts Postgres (host port 5433) and Redis (6380), then the ingestion worker, which loads `jobs.json` and
exits. Once it has succeeded, the API starts on http://localhost:3000, and so does the `applier` worker.

```bash
curl -X POST localhost:3000/users/demo/preferences -H 'Content-Type: application/json' \
  -d '{"titles": ["backend engineer"], "locations": [{"city": "Athens", "country": "GR"}], "remote": true}'
curl 'localhost:3000/users/demo/matches?limit=3'
curl -X POST localhost:3000/users/demo/apply-runs
curl localhost:3000/users/demo/applications
docker compose logs -f applier
```

Postman: import `api/postman/loopcv-api.postman_collection.json` and use **Run collection**.

Tests (the database and queue tests need the Docker Postgres and Redis, and are skipped without them):

```bash
cd ingestion
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m pytest

cd ../api
npm install
npm test
```

`docker compose down -v` empties Postgres and Redis. The schema in `db/` only runs on an empty volume.

## Part 1: Ingestion (Python)

`jobs.json` → validate → normalize → dedupe → upsert into `jobs` (`ingestion/app/`). Of 5,000 records, 160 are
broken and 836 are duplicates, which leaves 4,004 jobs. Every description says "We are hiring a *Role*…", and all
4,840 valid titles normalize to that role (`tests/test_dataset.py`).

| Choice | Why | Trade-off |
|---|---|---|
| Reject a record only when a later step needs the missing field, log the reason, and go on | One bad record shouldn't block the rest | Rejected records exist only in the logs |
| Fail the run if the file isn't a list or has no valid record | A broken export must not look like a successful run | A genuinely empty feed fails too |
| Title = the role before the first separator (` - `, `\|`, `,`); of the rest, known noise is dropped and anything else is kept in `title_qualifiers` | Noise is recognised by its position, not by word lists that only fit this file | Wrong when the role comes second (`Engineer - Backend`) |
| Seniority only from a leading word; no word → `NULL`, not `mid` | `Tech Lead` stays a role, and the data doesn't guess | 536 jobs have no level |
| Locations parsed by shape and looked up in GeoNames, offline; an unknown country hint stops the guess | Any city works, and wrong coordinates are worse than none (`Paris, TX` is not France) | Towns under 15,000 people get no coordinates |
| Duplicate = the same URL without `utm_*`, or the same company + title + seniority + location within 1 day of the first posting | 1 day is the smallest window that catches every same-URL duplicate | Reposts more than a day apart with a new URL aren't caught |
| Keep the earliest copy; it is remote if any copy says so | The original posting, without losing the remote flag (34 jobs) | Other fields come from the earliest copy only |
| Upsert by id; jobs missing from the next run get `removed_at` instead of being deleted; an empty run marks nothing | Re-running is safe, and applications keep pointing at real rows | Every reader filters on `removed_at IS NULL` |
| Salary stored as text | It comes in four formats, and nothing uses it | No salary filter |

## Part 2: API (Node.js + Express)

| Endpoint | Does |
|---|---|
| `POST /users/:id/preferences` | Validates and saves the user's preferences, replacing earlier ones |
| `GET /users/:id/matches?page=&limit=` | Matching active jobs, newest first (`limit` 20 by default, at most 100) |
| `GET /titles`, `GET /cities` | The titles and cities a user can choose |

```json
{ "titles": ["backend engineer"], "seniority": ["senior"],
  "locations": [{ "city": "Athens", "country": "GR" }, { "city": "Thessaloniki", "country": "GR" }],
  "near": { "lat": 40.85, "lon": 25.87, "radius_km": 350 }, "remote": true }
```

A job matches when it is active, its title is in `titles`, its level is in `seniority` (or it has no level), and
it is **in one of the cities, or within `radius_km` of `near`, or remote** (if `remote` is true). `titles` is
required, plus at least one of `locations`, `near` or `remote: true`. Errors: 400 for an invalid request or an
unknown title or city (the valid ones are listed), 404 for a user without preferences.

| Choice | Why | Trade-off |
|---|---|---|
| Titles and cities must be values that exist in `jobs` | Matches exactly what Part 1 normalized, and a typo fails loudly | No free text: `Backend Developer` is refused |
| Several cities, one row each in `preference_locations` | The database refuses the same city twice and removes them with the user | One save writes two tables, in one transaction |
| `near` is the user's own point (e.g. home), a separate filter from the cities, matched with OR | "In Athens" and "within 350 km of my village" are different questions | To search around a city, the client sends its coordinates |
| Jobs with no level match any `seniority` filter | Otherwise 536 jobs (13%) disappear only because the title didn't say | A senior may see a junior job |
| `remote` is opt-in | The user says whether remote jobs count | Region limits on remote jobs are ignored |
| Haversine distance in plain SQL | No extension needed, fast for thousands of rows | Millions of rows would need PostGIS |
| Offset pagination ordered by `posted_at DESC, id` | What the brief asks; `id` keeps pages from overlapping | Deep pages get slower |
| route → controller → service → repository, wired in `createApp()` | Each layer has one job, and tests pass in a database inside a rolled-back transaction | More files than a flat version |
| Raw SQL with `pg`, request validation with zod | Each query is readable in one place, and a 400 names the field | Queries are written by hand (values always go in as parameters) |
| No user accounts | The brief has none | Anyone can change any user's preferences |

Rejected: measuring the radius from the average of a city's job coordinates (a distance should be from the user),
and storing the cities in a `JSONB` column (the database can't check each entry).

## Part 3: Apply runs and the fair queue (BullMQ + Redis)

| Endpoint | Does |
|---|---|
| `POST /users/:id/apply-runs` | Queues every match not applied to yet, newest first. **202** `{ "queued": 159, "skipped": 0 }` |
| `GET /users/:id/applications` | `{ "counts": { "queued", "applied", "failed" }, "applications": [...] }` |

Both answer 404 for a user without preferences. If Redis is down, an apply run answers 503
`apply queue unavailable`; its applications are marked failed, and the next run queues them again.

The `applier` worker (`api/src/worker.js`) applies to 5 jobs at a time. Each application takes 200–800 ms and
fails 10% of the time (simulated), with up to 3 attempts: the retries come after 1 s and then 2 s. Every outcome
is written to the `applications` table.

**Fairness.** BullMQ serves the smallest `priority` first, first in first out among equal ones. Each
application gets a ticket, and the ticket is its priority:

```
ticket = max(user's last ticket, clock) + 1
clock  = ticket of the application that started last
```

Example: A queues 500 and gets tickets 1–500. After 20 have run, the clock is 20, and B's 5 get tickets 21–25.
From then on B's applications alternate with A's, so B is done after about 10 more instead of 480. The
technique is self-clocked fair queuing (Golestani, 1994), the same idea as Linux CFS's `vruntime`.

Measured on the compose stack: `big` queued 1,072, and 3 s later `small` queued 7. `small` was done 2.7 s after
that, while `big` still had 1,030 queued.

| Option (A queues 500, B queues 5 after 20 have run) | B done after | Why not |
|---|---|---|
| First in, first out, one queue | 505 | Exactly what the brief forbids |
| Round-robin, one queue per user | ~30 | A BullMQ worker listens to one queue: thousands of queues and workers, or a hand-written loop that re-does locks and retries |
| Round-robin through a dispatcher process | ~30 | One more process with its own state, which can lose jobs if it crashes |
| BullMQ Pro groups | ~30 | Paid licence |
| Priority = the user's queue size | ~25 | Shortest first is not fair: a stream of small users starves A |
| Random priority | 400+ | B's 5 land anywhere among A's 500 |
| **Tickets as priorities (picked)** | **~30** | An application's place is fixed when it is queued |

| Choice | Why | Trade-off |
|---|---|---|
| Tickets as BullMQ priorities on one queue, handed out by Lua scripts in Redis | Fair without a queue per user or a paid library; BullMQ still does locks, retries and backoff; two API instances can't take the same ticket | An application's place is fixed when it is queued |
| One `INSERT … ON CONFLICT … WHERE status = 'failed'` decides what a run queues; the BullMQ job id is `<user>.<job>` | No double applications, even with two runs at once; failed ones are retried by the next run | An applied job is never applied to again |
| The `applications` table is the record; Redis only holds pending work | Status is one SQL query | Two stores to keep in step |
| Write to the database first, then to Redis; if Redis refuses, mark the rows failed and answer 503 | There is never a job without a row | If the API dies between the two writes, rows stay `queued` with no job |
| The worker is its own process, from the same image as the API | A slow application never holds an HTTP request, and it scales on its own | One more container |
| A retry keeps its ticket | It goes ahead of newer work | A user whose applications fail often gets a little more of the worker |
| Reset the tickets whenever the queue is empty, checked after every finished application | Keeps tickets under BullMQ's limit (2,097,151); BullMQ's `drained` event alone fires while jobs are still running | One Redis call per application |
| Redis on a named volume with an append-only file | `docker compose down` and `up` keep the queued work | Redis writes every change to disk |
| The API retries a Redis command only once | With Redis down, a 503 in about 0.2 s instead of about 10 s | A short Redis restart gives a 503 |

## Tests

A few tests per part, run against the real Postgres and Redis:
- **Python:** normalization, deduplication, validation, and safe re-runs.
- **Node:** saving preferences, the match rule with radius and pagination, fairness with a real BullMQ worker,
  no double applications, the 503 path, and retries.

## Use of AI assistants

I used Claude (Claude Code):
- to learn how BullMQ and Redis queues work, and to compare approaches to fairness (round-robin, a dispatcher,
  priorities, tickets) before choosing one;
- to profile the dataset;
- to draft code, tests and this README.

The decisions and the architecture patterns are mine: Claude laid out the options, and I chose between them,
including the trade-offs and what to leave out. I reviewed every part and can explain and change it.

## With more time

- Map titles onto an occupation taxonomy (e.g. ESCO), so synonyms like developer and engineer match.
- Refuse a file that is mostly broken (today only a file with no valid record fails).
- Deduplicate across runs, and keep rejected records in a table.
- An outbox, or a sweeper, for applications left `queued` with no job.
- Weighted users (weight 2 gets twice the share).
- Keyset pagination and PostGIS, once there are millions of jobs.

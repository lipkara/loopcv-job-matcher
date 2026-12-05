# Loopcv take-home: job ingestion, matching and fair apply queue

> Work in progress. Sections are filled in as each part is built.

## How to run

```bash
docker compose up --build
```

Postgres starts first, and the ingestion worker waits until it is healthy, loads `jobs.json` once, then exits.
Postgres is exposed on host port **5433** (not 5432), to avoid clashing with a local install:
`psql postgresql://loopcv:loopcv@localhost:5433/loopcv`.

Run the ingestion tests locally:

```bash
cd ingestion
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m pytest
```

Reset the database (the schema in `db/` only runs on an empty volume):

```bash
docker compose down -v
```

## Part 1: Ingestion worker (Python)

Pipeline: `jobs.json` → **validate** → **normalize** → **dedupe** → **upsert into Postgres**.

| File | Job |
|---|---|
| `ingestion/app/validate.py` | Rejects unusable records and returns a reason, which is logged |
| `ingestion/app/normalize.py` | Rule-based cleanup of title, location and URL |
| `ingestion/app/dedup.py` | Groups duplicate postings and keeps the earliest |
| `ingestion/app/db.py` | Upserts into the `jobs` table (`db/01_jobs.sql`) |
| `ingestion/app/main.py` | Wires the steps together and logs a summary |

### What the data looked like (profiled before writing any rules)

- 5,000 records, 6 cities, 10 companies, 12 distinct roles.
- **160 broken records**: 66 missing or blank titles, 35 missing companies, 33 with `location: 12345`,
  10 `posted_at: null`, 9 impossible dates (`2026-13-45`) and 7 relative dates (`"yesterday"`).
- **Titles**: the role is always written in full. The noise around it is a fixed set:
  seniority (`Jr.`, `Sr.`, `Mid-level`, `Lead`, `Principal`), gender tags (`(m/f/d)`, `(f/m/x)`),
  remote and hybrid markers, `[Athens]`, `!!!`, `- URGENT`, random casing and extra spaces.
- **Locations** come in four formats: `"Berlin"`, `"Berlin, DE"`, `"Remote (Berlin)"`, and
  `{city, country, lat, lon}`.
- **Duplicates**: 739 postings share a URL with another one once `?utm_source=...` is removed.
  Within each such group the title noise and the date differ slightly, and the dates are always 0–1 days apart.

### Validation

**Rule of thumb:** reject a record only if a later step can't work without that field. Everything else is kept.

| Rule | Why | Trade-off |
|---|---|---|
| `id` required | Identifies the posting in storage, logs and merged duplicates | None (all records have one) |
| `title` required, not blank | No role means nothing to match or deduplicate | Titles that are only noise (`Senior !!!`) are dropped too |
| `company` required | Duplicates are defined per company | A real job with a missing company is lost (35 records) |
| `url` must be an http(s) link | It's where the application is sent | A posting with a malformed link is dropped, even if the rest is fine |
| `location` is a non-blank string, or an object with a city | Needed for matching and deduplication | `"Remote"` with no city passes, but can't be matched by city |
| `posted_at` must be an exact date | The duplicate time window needs a real date | 26 jobs lost (0.5%), including `"yesterday"`, which a scrape date could have resolved |
| `salary` and `description` not checked | Nothing depends on them | Bad values are stored as they are |
| Skip and log, never stop the run | About 3% of records are broken, and one bad record shouldn't block the rest | Rejected records exist only in the logs, not in a table you can query |
| Fail the run (exit code 1) if the file isn't a JSON list or has no valid record | A broken export that stores nothing must not look like a successful run to a scheduler or CI | A feed that is genuinely empty is reported as a failure too |
| Report the first failing rule only | The record is dropped either way | A record with several problems shows only one reason |

### Decisions
- **The rules must not depend on the exact values in this file.** A first version used word lists and a
  6-city table taken from `jobs.json`. It worked on this file but failed on the next one, so it was
  rewritten around two principles:
  - recognise noise by its **position**, not its words;
  - an unknown value may **blank out one field, but never crash the run**. The first version crashed on
    `"Berlin, Germany"`, because `Germany` doesn't fit a 2-letter country column.
- **Title normalization** splits a title into a **role** and **extras**, and only the role becomes
  `normalized_title`:

  ```
  "Sr. Backend Eng (Python) - Remote"
     role:   "Sr. Backend Eng"        → normalized_title "backend engineer", seniority "senior"
     extras: "Python", "Remote"       → title_qualifiers ["python"], is_remote true
  ```

  1. **Role** = what comes before the first separator (` - `, ` – `, ` | `, `, `), with brackets removed.
     **Extras** = what's inside `()`/`[]` and after the separator.
  2. Each extra is sorted, and **unknown extras are kept, not dropped**:
     - gender tags (`m/f/d`, `w/m/d`) and punctuation (`!!!`) → dropped;
     - only modifier words (seniority, `remote`/`hybrid`/`on-site`, `urgent`, `100%`) → set `seniority` /
       `is_remote`, then dropped;
     - anything else → kept in `title_qualifiers` (`payments`, `python`, `immediate start`).
  3. **Inside the role, modifiers only count at the start:**
     - `Senior Staff Backend Engineer` → seniority `staff` (on a general ladder,
       `intern < junior < mid < senior < staff < lead < principal`, the highest wins);
     - but `Tech Lead` keeps "lead" as part of the role;
     - a short protected list covers role names that *begin* with a modifier word: `lead generation`,
       `mid-market`, `remote sensing`;
     - interns are also recognised at the end (`Data Analyst Intern`), where they are usually written.
  4. Strip punctuation, join two-word spellings (`front end` → `frontend`), expand common abbreviations
     (`eng` → `engineer`, `swe` → `software engineer`, `ml` → `machine learning`), and collapse a repeated
     word (`SRE Engineer` → `site reliability engineer`).

  | Choice | Why | Trade-off |
  |---|---|---|
  | Role = text before the first separator | Removes any future qualifier (`- Immediate Start`) without a word list | Wrong when the role comes second (`Engineer - Backend` → `engineer`) or in reversed titles (`Manager, Customer Success` → `manager`). The rest is still kept as a qualifier |
  | Unknown extras are kept as `title_qualifiers` | Don't throw away tech or team information (`python`, `payments`) | A new kind of noise ends up as a qualifier, though never in the main title |
  | Qualifiers are **not** part of the duplicate key | The brief allows "small differences in title": one copy adding `(Python)` shouldn't split duplicates | `Backend Engineer, Payments` and `Backend Engineer, Identity` at the same company, city and day still merge |
  | `[Athens]` kept as a qualifier, not recognised as a place | Tested: place-name lookup misfires on `Mobile` (Alabama), `iOS`, `SQL`, `Rust`, `AI` (Anguilla), `ML` (Mali). The `location` field stays the source of truth | Location tags show up as qualifiers (360 jobs in this file) |
  | Seniority only as a leading modifier, plus a small protected list | Fixes `Tech Lead` and `Lead Generation Specialist` | The protected list needs upkeep, and `Staff Accountant` still reads as level `staff` |
  | No seniority word → `seniority` is `NULL`, not `mid` | The title doesn't say, so the data shouldn't guess | 536 of 4,004 jobs have no level; matching must decide whether they count for a user who wants e.g. `senior` |
  | Conservative abbreviations | Only expansions that are always right | `pm` (product or project?) isn't expanded, and synonyms like developer ↔ engineer stay different |

  - **Check:** every description reads "We are hiring a *Role*…", which gives a free ground truth.
    All 4,840 valid titles normalize exactly to that role (`tests/test_dataset.py`). After the rewrite,
    `normalized_title`, `seniority` and `is_remote` are identical for all 4,840 jobs compared with the
    previous version.
- **Locations** are normalized to `city`, `country` (ISO code), `region`, `is_remote`, `lat`, `lon`.
  - The string is parsed by shape: `City`, `City, Country`, `Remote (City)`, `Remote - Region`, `Remote`.
  - **Regions** (`EU`, `EMEA`, `APAC`, `LATAM`, `Worldwide`, …) are a short closed list, recognised
    *before* the city lookup and stored in `region`. Some are real place names, so without this step
    `Remote - APAC` became Apac, Uganda. The region is stored rather than dropped, because "remote in the EU"
    and "remote in APAC" mean different things to a candidate (time zones, work permits).
  - **An unrecognised country or state hint stops the guess.** `Paris, TX` keeps `Paris` as text, with no
    country and no coordinates, instead of becoming Paris, France. Wrong coordinates are worse than none:
    a radius search would confidently return a job on the wrong continent.
  - City and country are looked up in **GeoNames**: about 34,000 cities with population ≥ 15,000, plus all
    countries. It's bundled offline by `geonamescache`, so there are no network calls during ingestion.
  - Countries are recognised by ISO code, ISO-3 code or name (`DE`, `DEU`, `Germany`). `UK` is the one
    alias, because the ISO code is `GB`.
  - Alternative names work too (`Lisboa` → Lisbon). Accents are removed so a city has one spelling
    (`Thessaloníki` → `Thessaloniki`).
  - **Same name in several places:** the given country wins, otherwise the most populous city
    (`Athens` → Greece, `Athens, US` → Georgia).
  - Unknown places keep their text as given, with no coordinates.
  - **Coordinates:** the posting's own `lat`/`lon` win when present, and GeoNames fills them in otherwise.
    So one city can have two slightly different points, about 1 km apart. That's irrelevant for a radius
    filter, and the posting's own point may be more precise, such as an office address.

  | Choice | Why | Trade-off |
  |---|---|---|
  | Parse by shape: first part = city, last part = country | Works for any city without listing formats | Middle parts are ignored (`Austin, TX, US` → `TX` lost) |
  | GeoNames, cities ≥ 15,000 people, offline | Real reference data, no network calls, fast | Small towns are unknown and get no coordinates. A larger file (≥ 1,000) is available |
  | Biggest city wins when names repeat | Usually what a posting means | Only applies when no country hint is given |
  | Closed list of region words | Regions aren't cities, and some collide with place names | A region missing from the list is treated as a city name |
  | Unrecognised hint → no guess | Wrong coordinates are worse than missing ones | A country name GeoNames doesn't know (`Berlin, Deutschland`) also loses its coordinates |
  | Unknown text kept as the city | Never lose information or crash | Odd values can end up in the `city` column. The gap report lists them |
- **Gaps are reported, not hidden.** After normalizing, the worker logs cities it couldn't place, and
  titles seen only once (often leftover noise the rules missed).
- **Deduplication.** Two postings are the same position if they have:
  1. the same URL after removing `utm_*` params, **or**
  2. the same company + normalized title + seniority + location (city, country and region), posted within
     **1 day** of the group's first posting.

  The earliest posting is kept, and all merged ids are stored in `source_ids` for traceability.
  On `jobs.json`, 836 postings are merged: 760 share a URL, and 76 only match on the key within the window.
  - **One pass, not pairwise:** postings are sorted by date, and each one is checked against two
    lookup tables (URL → group, key → latest group). That's O(n log n) instead of comparing every pair (O(n²)).
  - **The location in the key is city, country *and* region,** so postings without a city don't all
    look alike: `Remote - EU` and `Remote - APAC` at the same company stay separate.
  - **A merged job is remote if *any* copy says so.** The rest of its fields come from the earliest
    copy. The "- Remote" title tag comes and goes between copies of the same posting (78 of 696 groups
    disagreed), and taking only the earliest copy marked 34 remote jobs as on-site.
  - **Why 1 day:** it's the smallest window that catches every duplicate with a matching URL.
    Each extra day only merges postings with *different* URLs:

    | window | unique jobs |
    |---|---|
    | 0 days | 4,075 |
    | **1 day** | **4,004** |
    | 2 days | 3,945 |
    | 7 days | 3,668 |

  - The window is measured from the group's *first* posting, not chained. Otherwise reposts one day
    apart could keep a group growing forever.
  - **No fuzzy matching.** After the rules, titles match exactly. A fuzzy score would risk merging
    different roles that look alike, such as `data engineer` and `data scientist`.

  | Choice | Why | Trade-off |
  |---|---|---|
  | Same URL = duplicate, no time limit | The same link is the same posting | A board that reuses URLs for new jobs would wrongly merge them |
  | 1-day window from the group's first posting | Smallest window that catches every same-URL duplicate, and groups can't chain forever | Reposts more than a day apart with a new URL aren't caught. Some of the 76 key-only merges may be separate postings |
  | Earliest copy kept, remote if any copy says so | The original posting, without losing the remote flag | Other fields (e.g. salary) still come from the earliest copy only |
  | Company names only lowercased | Enough for this file's 10 clean names | `Acme Corp`, `Acme Corporation` and `ACME GmbH` wouldn't match. Stripping legal suffixes would be a cheap next step |
  | Duplicates found within one run | Simple: the whole file is in memory | A repost arriving in a later file isn't caught |
- **Re-running is safe, and the table converges to the current rules.**
  - Rows are upserted by id (`ON CONFLICT (id) DO UPDATE`), so running twice doesn't duplicate anything.
  - In the same transaction, active rows that aren't in this run get `removed_at = now()`. These are
    postings that left the feed, or that a rule change now merges into another posting. A row that comes
    back is reactivated by the upsert.
  - **Verified on the real data:** switching to a 2-day window marked 60 rows removed (3,945 active),
    and switching back reactivated them (4,004 active).
  - **Readers must filter `WHERE removed_at IS NULL`.** The API's matching queries do.

  | Choice | Why | Trade-off |
  |---|---|---|
  | Soft delete (`removed_at`), not `DELETE` | Applications will point at jobs, and a delete would break or erase them. Mistakes are reversible | Removed rows stay in the table, and every reader has to filter them out |
  | Each input file is a **full snapshot** | Lets one run decide what is still current | A delta feed (only new postings) would mark everything else removed. It would need expiry by age instead |
  | An empty run marks nothing | An empty file is almost certainly broken, not "all jobs gone" | A truncated but non-empty file would still mark many rows removed. Because it's a soft delete, the next good run reverses it |
  | One transaction for upsert + mark | The table never shows a half-applied import | One bad row fails the whole run |
  | Upsert with `executemany` | Simple and fast enough for thousands of rows | For millions of rows, `COPY` into a staging table would be much faster |
- **Database tests** (`tests/test_db.py`) run against the Docker Postgres inside a transaction that is
  always rolled back, so they never change real data. They're skipped when Postgres isn't running.
- **Salary is stored raw.** It comes in four formats (`€60,000`, `40k-55k EUR`, `52000`, `competitive`),
  and nothing in the brief uses it.

## Use of AI assistants

Claude (Claude Code) was used to profile the dataset and to draft code, tests and this README.
I reviewed and can explain every part.

## With more time

- Map normalized titles onto an occupation taxonomy (e.g. the EU's ESCO, about 3,000 occupations with
  alternative names). That would also handle synonyms like "Backend Developer" = "Backend Engineer",
  which rules can't.
- Parse salary into `salary_min` / `salary_max` / `currency`.
- Deduplicate across runs (a repost that arrives in a later file).
- Write rejected records to a `rejected_jobs` table instead of only logging them.
- Refuse a file that is mostly broken. Today only a file with zero valid records fails; a file where
  10 of 5,000 records are valid would still mark every other job as removed. A guard such as "stop if
  valid jobs drop below half of the active ones" would catch it.

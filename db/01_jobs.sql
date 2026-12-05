-- Runs automatically the first time the Postgres container starts with an empty volume.
-- One row per *unique* posting: duplicates are merged by the ingestion worker before insert.

CREATE TABLE IF NOT EXISTS jobs (
    id               UUID PRIMARY KEY,          -- id of the earliest posting in its duplicate group
    title            TEXT NOT NULL,             -- original title, as posted
    normalized_title TEXT NOT NULL,             -- e.g. 'backend engineer'
    seniority        TEXT CHECK (seniority IN ('intern', 'junior', 'mid', 'senior', 'staff', 'lead', 'principal')),
    company          TEXT NOT NULL,
    city             TEXT,                      -- GeoNames spelling without accents; unknown cities kept as given
    country          CHAR(2),                   -- ISO code, or NULL if unknown
    is_remote        BOOLEAN NOT NULL DEFAULT FALSE,
    region           TEXT,                      -- 'EU', 'APAC', 'Worldwide' when a region is given instead of a city
    lat              DOUBLE PRECISION,
    lon              DOUBLE PRECISION,
    posted_at        DATE NOT NULL,
    url              TEXT NOT NULL,             -- tracking params (utm_*) removed
    salary           TEXT,                      -- kept raw, not parsed
    description      TEXT,
    title_qualifiers TEXT[] NOT NULL DEFAULT '{}',  -- extras from the title kept for search, e.g. {python}
    source_ids       UUID[] NOT NULL,           -- every original posting id merged into this row
    ingested_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    removed_at       TIMESTAMPTZ                -- set when a job is missing from the latest import; NULL = active
);

-- Matching filters on title and city, and pages newest first.
CREATE INDEX IF NOT EXISTS jobs_normalized_title_idx ON jobs (normalized_title);
CREATE INDEX IF NOT EXISTS jobs_city_idx ON jobs (city);
CREATE INDEX IF NOT EXISTS jobs_posted_at_idx ON jobs (posted_at DESC);

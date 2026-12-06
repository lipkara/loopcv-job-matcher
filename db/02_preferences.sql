-- What each user wants to be matched with. Written by POST /users/:id/preferences.
CREATE TABLE IF NOT EXISTS preferences (
    user_id    TEXT PRIMARY KEY,
    titles     TEXT[] NOT NULL,              -- known normalized_title values
    seniority  TEXT[],                       -- NULL = any level
    lat        DOUBLE PRECISION,             -- the user's own point (e.g. home), as sent
    lon        DOUBLE PRECISION,
    radius_km  DOUBLE PRECISION,             -- jobs within this distance of the point
    remote     BOOLEAN NOT NULL DEFAULT FALSE,  -- also match remote jobs anywhere
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((lat IS NULL) = (lon IS NULL) AND (lat IS NULL) = (radius_km IS NULL)),
    CHECK (lat BETWEEN -90 AND 90 AND lon BETWEEN -180 AND 180 AND radius_km > 0)
);

-- The cities a user wants jobs in: one row per city. Saved together with the preferences, in one transaction.
CREATE TABLE IF NOT EXISTS preference_locations (
    user_id TEXT    NOT NULL REFERENCES preferences (user_id) ON DELETE CASCADE,
    city    TEXT    NOT NULL,             -- spelled as in jobs
    country CHAR(2) NOT NULL,
    PRIMARY KEY (user_id, city, country)
);

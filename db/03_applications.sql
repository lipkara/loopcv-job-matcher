-- One row per application a user's apply runs queued. The record of what happened, and the guard that stops
-- a second run from applying twice. Written by POST /users/:id/apply-runs and by the applier worker.
CREATE TABLE IF NOT EXISTS applications (
    user_id    TEXT NOT NULL REFERENCES preferences (user_id) ON DELETE CASCADE,
    job_id     UUID NOT NULL REFERENCES jobs (id),       -- Part 1 marks jobs removed, it never deletes them
    status     TEXT NOT NULL CHECK (status IN ('queued', 'applied', 'failed')),
    attempts   INT NOT NULL DEFAULT 0,                    -- attempts made by the worker in the latest run
    error      TEXT,                                      -- why the latest attempt failed
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, job_id)
);

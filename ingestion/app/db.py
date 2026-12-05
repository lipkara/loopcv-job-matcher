from dataclasses import asdict

import psycopg

from app.dedup import Job

COLUMNS = ["id", "title", "normalized_title", "seniority", "company", "city", "country", "is_remote",
           "lat", "lon", "posted_at", "url", "salary", "description", "title_qualifiers", "region",
           "source_ids"]

UPSERT = f"""
    INSERT INTO jobs ({", ".join(COLUMNS)})
    VALUES (%(id)s::uuid, %(title)s, %(normalized_title)s, %(seniority)s, %(company)s, %(city)s,
            %(country)s, %(is_remote)s, %(lat)s, %(lon)s, %(posted_at)s, %(url)s, %(salary)s,
            %(description)s, %(title_qualifiers)s::text[], %(region)s, %(source_ids)s::uuid[])
    ON CONFLICT (id) DO UPDATE SET
        {", ".join(f"{c} = EXCLUDED.{c}" for c in COLUMNS if c != "id")},
        ingested_at = now(),
        removed_at = NULL
"""

# Rows from an earlier import that aren't in this one: the posting left the feed, or a rule change
# merged it into another posting. Marked, not deleted, so nothing that points at a job is ever lost,
# and a job that comes back is simply reactivated by the upsert above.
MARK_REMOVED = """
    UPDATE jobs SET removed_at = now()
    WHERE removed_at IS NULL AND NOT (id = ANY(%(ids)s::uuid[]))
"""


def connect(url: str) -> psycopg.Connection:
    return psycopg.connect(url)


def upsert_jobs(conn: psycopg.Connection, jobs: list[Job]) -> int:
    """Make the table match this run: write its jobs, mark the rest as removed. Returns how many were marked.

    Assumes each input file is a full snapshot of the current postings, not only the new ones.
    """
    if not jobs:
        # An empty run almost certainly means a broken input file: never mark the whole table removed.
        return 0
    rows = [{**asdict(job), "title_qualifiers": list(job.title_qualifiers), "source_ids": list(job.source_ids)}
            for job in jobs]
    with conn.transaction(), conn.cursor() as cur:
        cur.executemany(UPSERT, rows)
        cur.execute(MARK_REMOVED, {"ids": [job.id for job in jobs]})
        return cur.rowcount

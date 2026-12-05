"""Database tests. They run against the Docker Postgres and are skipped when it isn't running.

Each test runs inside a transaction that is rolled back at the end, so the real data is never changed.
"""

import os
import uuid
from datetime import date

import psycopg
import pytest

from app.db import upsert_jobs
from app.dedup import Job

DATABASE_URL = os.environ.get("DATABASE_URL", "postgresql://loopcv:loopcv@localhost:5433/loopcv")


@pytest.fixture
def conn():
    try:
        connection = psycopg.connect(DATABASE_URL, connect_timeout=2)
    except psycopg.OperationalError:
        pytest.skip("Postgres is not running (docker compose up)")
    # An outer transaction that is always rolled back. It has to be opened here: upsert_jobs() uses
    # conn.transaction() itself, which only becomes a nested savepoint if a transaction is already open.
    # Without this, every upsert would commit to the real table.
    with connection.transaction(force_rollback=True):
        yield connection
    connection.close()


def job(title="backend engineer"):
    job_id = str(uuid.uuid4())
    return Job(id=job_id, title=title, normalized_title=title, seniority=None, company="Initech",
               city="Berlin", country="DE", is_remote=False, lat=None, lon=None,
               posted_at=date(2026, 10, 1), url=f"https://jobs.example.com/{job_id}",
               salary=None, description=None, source_ids=(job_id,))


def active_ids(conn, ids):
    rows = conn.execute("SELECT id::text FROM jobs WHERE removed_at IS NULL AND id = ANY(%s::uuid[])",
                        [ids]).fetchall()
    return {row[0] for row in rows}


def test_running_twice_does_not_duplicate(conn):
    a = job()
    upsert_jobs(conn, [a])
    upsert_jobs(conn, [a])
    assert conn.execute("SELECT count(*) FROM jobs WHERE id = %s", [a.id]).fetchone()[0] == 1


def test_job_missing_from_the_next_run_is_marked_removed_not_deleted(conn):
    a, b = job(), job()
    upsert_jobs(conn, [a, b])

    upsert_jobs(conn, [a])

    assert active_ids(conn, [a.id, b.id]) == {a.id}
    assert conn.execute("SELECT count(*) FROM jobs WHERE id = %s", [b.id]).fetchone()[0] == 1  # still there


def test_job_that_comes_back_is_reactivated(conn):
    a, b = job(), job()
    upsert_jobs(conn, [a, b])
    upsert_jobs(conn, [a])

    upsert_jobs(conn, [a, b])

    assert active_ids(conn, [a.id, b.id]) == {a.id, b.id}


def test_empty_run_never_marks_everything_removed(conn):
    a = job()
    upsert_jobs(conn, [a])

    assert upsert_jobs(conn, []) == 0
    assert active_ids(conn, [a.id]) == {a.id}

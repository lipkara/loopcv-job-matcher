import json
import logging
import os
import sys
from collections import Counter
from datetime import date

from app.db import connect, upsert_jobs
from app.dedup import Job, dedupe
from app.normalize import canonical_url, normalize_location, normalize_title
from app.validate import validate

log = logging.getLogger("ingestion")


def to_job(record: dict) -> Job:
    """Turn a record that passed validation into a normalized Job."""
    title = normalize_title(record["title"])
    location = normalize_location(record["location"])
    salary = record.get("salary")
    return Job(
        id=record["id"],
        title=record["title"].strip(),
        normalized_title=title.normalized_title,
        seniority=title.seniority,
        company=record["company"].strip(),
        city=location.city,
        country=location.country,
        is_remote=location.is_remote or title.says_remote,
        lat=location.lat,
        lon=location.lon,
        posted_at=date.fromisoformat(record["posted_at"]),
        url=canonical_url(record["url"]),
        salary=str(salary) if salary is not None else None,
        description=record.get("description"),
        title_qualifiers=title.qualifiers,
        region=location.region,
    )


def prepare(records: list) -> tuple[list[Job], Counter]:
    """Validate and normalize every record. Returns the usable jobs and skip counts by reason."""
    jobs, skipped = [], Counter()
    for record in records:
        reason = validate(record)
        if reason is None:
            job = to_job(record)
            if not job.normalized_title:
                reason = "title is only noise"
        if reason:
            record_id = record.get("id") if isinstance(record, dict) else None
            log.warning("skipped id=%s reason=%s", record_id, reason)
            skipped[reason] += 1
            continue
        jobs.append(job)
    return jobs, skipped


def log_unmapped(jobs: list[Job]) -> None:
    """Make rule gaps visible instead of silently storing half-normalized data."""
    no_coordinates = Counter(j.city for j in jobs if j.city and j.lat is None)
    if no_coordinates:
        log.warning("cities without coordinates (not in GeoNames): %s", dict(no_coordinates.most_common(10)))

    # A title seen only once is often leftover noise the rules didn't catch ("backend engineer urgent").
    titles = Counter(j.normalized_title for j in jobs)
    rare = sorted(t for t, n in titles.items() if n == 1)
    if rare:
        log.warning("%d titles seen only once, check for unhandled noise: %s", len(rare), rare[:10])


def main(path: str) -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    with open(path, encoding="utf-8") as f:
        records = json.load(f)

    # Fail loudly (exit code 1) instead of a silent "success" that stored nothing,
    # so a scheduler or CI job sees the run as failed.
    if not isinstance(records, list):
        raise SystemExit(f"{path}: expected a JSON list of postings, got a JSON {type(records).__name__}")

    jobs, skipped = prepare(records)
    if not jobs:
        raise SystemExit(f"{path}: no valid postings in {len(records)} records {dict(skipped)}, nothing stored")

    log_unmapped(jobs)
    unique = dedupe(jobs)

    with connect(os.environ.get("DATABASE_URL", "postgresql://loopcv:loopcv@localhost:5433/loopcv")) as conn:
        removed = upsert_jobs(conn, unique)

    log.info("read=%d skipped=%d valid=%d duplicates_merged=%d stored=%d marked_removed=%d",
             len(records), sum(skipped.values()), len(jobs), len(jobs) - len(unique), len(unique), removed)
    for reason, count in skipped.most_common():
        log.info("  skipped %4d  %s", count, reason)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "jobs.json")

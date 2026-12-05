from dataclasses import dataclass, field, replace
from datetime import date

# In jobs.json, every group of postings sharing a URL spans at most 1 day,
# so 1 is the smallest window that still catches all of them.
WINDOW_DAYS = 1


@dataclass(frozen=True)
class Job:
    id: str
    title: str
    normalized_title: str
    seniority: str | None
    company: str
    city: str | None
    country: str | None
    is_remote: bool
    lat: float | None
    lon: float | None
    posted_at: date
    url: str
    salary: str | None
    description: str | None
    title_qualifiers: tuple[str, ...] = ()  # not part of the dedup key, see README
    region: str | None = None  # "EU", "APAC", "Worldwide" (when no city is given)
    source_ids: tuple[str, ...] = field(default=())

    def dedup_key(self) -> tuple:
        # The full location (city, country, region), so jobs without a city don't all look the same:
        # "Remote - EU" and "Remote - APAC" stay apart.
        return (self.company.strip().lower(), self.normalized_title, self.seniority,
                (self.city or "").lower(), self.country, self.region)


def dedupe(jobs: list[Job], window_days: int = WINDOW_DAYS) -> list[Job]:
    # Oldest first, so the first job we see in a group is the original posting.
    ordered = sorted(jobs, key=lambda j: (j.posted_at, j.id))

    groups: list[list[Job]] = []
    group_by_url: dict[str, int] = {}
    latest_group_by_key: dict[tuple, int] = {}

    for job in ordered:
        index = group_by_url.get(job.url)

        if index is None:
            candidate = latest_group_by_key.get(job.dedup_key())
            # Compare with the group's first posting, not its last one, so a chain of
            # reposts one day apart can't grow a group forever.
            if candidate is not None and (job.posted_at - groups[candidate][0].posted_at).days <= window_days:
                index = candidate

        if index is None:
            groups.append([job])
            index = len(groups) - 1
            latest_group_by_key[job.dedup_key()] = index
        else:
            groups[index].append(job)

        group_by_url.setdefault(job.url, index)

    # Keep the earliest posting, but a group is remote if any copy says so: the "- Remote" title tag
    # comes and goes between copies of the same posting.
    return [
        replace(group[0], source_ids=tuple(j.id for j in group), is_remote=any(j.is_remote for j in group))
        for group in groups
    ]

from datetime import date

from app.dedup import Job, dedupe


def job(id, posted_at, url=None, company="Initech", title="backend engineer", seniority="senior", city="Berlin",
        country="DE", region=None, is_remote=False):
    return Job(id=id, title=title, normalized_title=title, seniority=seniority, company=company,
               city=city, country=country, is_remote=is_remote, lat=None, lon=None,
               posted_at=date.fromisoformat(posted_at), url=url or f"https://jobs.example.com/{id}",
               salary=None, description=None, region=region)


def test_same_position_within_window_is_merged_and_earliest_is_kept():
    result = dedupe([job("b", "2026-10-02"), job("a", "2026-10-01")], window_days=1)
    assert [(j.id, j.source_ids) for j in result] == [("a", ("a", "b"))]


def test_same_position_outside_window_is_kept_separately():
    result = dedupe([job("a", "2026-10-01"), job("b", "2026-10-05")], window_days=1)
    assert len(result) == 2


def test_same_url_is_merged_even_if_dates_are_far_apart():
    url = "https://jobs.example.com/x"
    result = dedupe([job("a", "2026-10-01", url=url), job("b", "2026-10-20", url=url)], window_days=1)
    assert len(result) == 1


def test_different_seniority_company_or_city_is_not_a_duplicate():
    result = dedupe([
        job("a", "2026-10-01"),
        job("b", "2026-10-01", seniority="junior"),
        job("c", "2026-10-01", company="Globex"),
        job("d", "2026-10-01", city="Athens"),
    ], window_days=1)
    assert len(result) == 4


def test_window_is_measured_from_the_first_posting_not_chained():
    # a -> b is 1 day, b -> c is 1 day, but a -> c is 2 days: c starts a new group.
    result = dedupe([job("a", "2026-10-01"), job("b", "2026-10-02"), job("c", "2026-10-03")], window_days=1)
    assert [j.source_ids for j in result] == [("a", "b"), ("c",)]


def test_group_is_remote_if_any_copy_says_remote():
    # The earliest copy is kept, but the "- Remote" tag may only be on a later copy.
    url = "https://jobs.example.com/x"
    result = dedupe([job("a", "2026-10-01", url=url), job("b", "2026-10-02", url=url, is_remote=True)], window_days=1)
    assert [(j.id, j.is_remote) for j in result] == [("a", True)]


def test_jobs_without_a_city_are_kept_apart_by_region_and_country():
    result = dedupe([
        job("a", "2026-10-01", city=None, country=None, region="EU", is_remote=True),
        job("b", "2026-10-01", city=None, country=None, region="APAC", is_remote=True),
        job("c", "2026-10-01", city=None, country="DE", is_remote=True),
        job("d", "2026-10-01", city=None, country="FR", is_remote=True),
    ], window_days=1)
    assert len(result) == 4


def test_jobs_without_a_city_still_merge_when_the_region_matches():
    result = dedupe([
        job("a", "2026-10-01", city=None, country=None, region="EU"),
        job("b", "2026-10-02", city=None, country=None, region="EU"),
    ], window_days=1)
    assert [j.source_ids for j in result] == [("a", "b")]

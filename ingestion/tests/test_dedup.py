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


def test_different_seniority_company_or_city_is_not_a_duplicate():
    result = dedupe([
        job("a", "2026-10-01"),
        job("b", "2026-10-01", seniority="junior"),
        job("c", "2026-10-01", company="Globex"),
        job("d", "2026-10-01", city="Athens"),
    ], window_days=1)
    assert len(result) == 4

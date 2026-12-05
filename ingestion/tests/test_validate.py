import pytest

from app.validate import validate

GOOD = {
    "id": "8fbcd825-c14b-419f-b629-fe090490322b",
    "title": "Senior Backend Engineer",
    "company": "Initech",
    "location": "Berlin, DE",
    "posted_at": "2026-10-17",
    "url": "https://jobs.example.com/643b0587ea",
}


def test_good_record_passes():
    assert validate(GOOD) is None


@pytest.mark.parametrize("change, reason", [
    ({"title": None}, "missing title"),
    ({"title": "   "}, "missing title"),
    ({"company": None}, "missing company"),
    ({"location": 12345}, "invalid location: 12345"),
    ({"location": {"country": "DE"}}, "location object without city"),
    ({"posted_at": None}, "invalid posted_at: None"),
    ({"posted_at": "yesterday"}, "invalid posted_at: 'yesterday'"),
    ({"posted_at": "2026-13-45"}, "invalid posted_at: '2026-13-45'"),
    ({"url": None}, "missing url"),
    ({"url": "not-a-url"}, "invalid url: 'not-a-url'"),
    ({"url": "jobs.example.com/643b0587ea"}, "invalid url: 'jobs.example.com/643b0587ea'"),  # no scheme
    ({"url": "ftp://jobs.example.com/x"}, "invalid url: 'ftp://jobs.example.com/x'"),
    ({"url": "https://"}, "invalid url: 'https://'"),  # no host
])
def test_broken_records_are_rejected_with_a_reason(change, reason):
    assert validate({**GOOD, **change}) == reason


@pytest.mark.parametrize("url", [
    "https://jobs.example.com/643b0587ea?utm_source=board",
    "http://jobs.example.com/x",
    "HTTPS://Jobs.Example.com/x",
])
def test_valid_urls_pass(url):
    assert validate({**GOOD, "url": url}) is None


def test_non_object_is_rejected():
    assert validate(["not", "a", "dict"]) == "not an object"

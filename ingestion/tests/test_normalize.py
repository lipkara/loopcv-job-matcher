import pytest

from app.normalize import normalize_location, normalize_title


@pytest.mark.parametrize("raw, title, seniority, remote", [
    # The two examples from the exercise brief: both become the same title
    ("Sr. Backend Eng (m/f/d)", "backend engineer", "senior", False),
    ("Senior Backend Engineer – Remote", "backend engineer", "senior", True),
    # Patterns seen in jobs.json
    ("mid-level data scientist !!!", "data scientist", "mid", False),
    ("Jr. Product Manager (m/f/d) (m/f/d)", "product manager", "junior", False),
    ("PRINCIPAL CUSTOMER SUCCESS MANAGER - REMOTE ", "customer success manager", "principal", True),
    ("Lead UX Designer [Athens]", "ux designer", "lead", False),
    ("Backend Engineer - URGENT - Remote", "backend engineer", None, True),
    ("Product Manager (100% remote)", "product manager", None, True),
    ("junior devops engineer | hybrid", "devops engineer", "junior", False),
    ("Jr. Backend Engineer !!! - Remote", "backend engineer", "junior", True),
])
def test_titles_from_the_dataset(raw, title, seniority, remote):
    info = normalize_title(raw)
    assert (info.normalized_title, info.seniority, info.says_remote) == (title, seniority, remote)


# ---- Information that used to be dropped is kept as qualifiers, without changing the main title


# ---- Seniority and remote only count as modifiers, not when they are part of the role


@pytest.mark.parametrize("raw, city, country, remote", [
    # Formats in jobs.json
    ("Berlin", "Berlin", "DE", False),
    ("Berlin, DE", "Berlin", "DE", False),
    ("Remote (Lisbon)", "Lisbon", "PT", True),
    ({"city": "Athens", "country": "GR", "lat": 37.9838, "lon": 23.7275}, "Athens", "GR", False),
    # Cities and formats that are not in jobs.json
    ("Paris", "Paris", "FR", False),
    ("Berlin, Germany", "Berlin", "DE", False),  # used to crash the run: 'Germany' in a CHAR(2) column
    ("London, UK", "London", "GB", False),
    ("Lisboa", "Lisbon", "PT", False),  # alternative name
    ("Remote, Germany", None, "DE", True),  # a country, not a city
    ("Remote", None, None, True),
    ("Smalltown, DE", "Smalltown", "DE", False),  # unknown city: kept as given, no coordinates
])
def test_normalize_location(raw, city, country, remote):
    loc = normalize_location(raw)
    assert (loc.city, loc.country, loc.is_remote) == (city, country, remote)

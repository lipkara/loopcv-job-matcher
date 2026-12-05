import pytest

from app.normalize import canonical_url, normalize_location, normalize_title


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


@pytest.mark.parametrize("raw, title, seniority", [
    # Noise that never appears in jobs.json: handled by position, not by a word list
    ("Backend Engineer - Immediate Start", "backend engineer", None),
    ("Backend Developer (Python) | Part-time", "backend developer", None),
    ("Senior Backend Engineer, Payments", "backend engineer", "senior"),
    ("Remote Backend Engineer", "backend engineer", None),
    # Seniority levels the dataset doesn't use; several levels -> the highest wins
    ("Staff Backend Engineer", "backend engineer", "staff"),
    ("Senior Staff Engineer", "engineer", "staff"),
    ("Data Analyst Intern", "data analyst", "intern"),
    # Abbreviations and spelling variants
    ("Mid-level Full-Stack Dev", "full stack developer", "mid"),
    ("DevOps Engineer", "devops engineer", None),  # 'dev' inside a word is not expanded
])
def test_titles_not_in_the_dataset(raw, title, seniority):
    info = normalize_title(raw)
    assert (info.normalized_title, info.seniority) == (title, seniority)


def test_title_that_is_only_noise_becomes_empty():
    assert normalize_title("Senior - URGENT !!!").normalized_title == ""


# ---- Information that used to be dropped is kept as qualifiers, without changing the main title

@pytest.mark.parametrize("raw, title, qualifiers", [
    ("Backend Engineer, Payments", "backend engineer", ("payments",)),
    ("Backend Engineer (Python)", "backend engineer", ("python",)),
    ("Backend Developer (Python, Django) | Part-time", "backend developer", ("python", "django", "part time")),
    ("Team Lead, Platform", "team lead", ("platform",)),
    ("Backend Engineer - Immediate Start", "backend engineer", ("immediate start",)),  # unknown -> kept, not lost
    # Locations in brackets are kept as text: place-name lookup misfires on words like Mobile, iOS, AI
    ("Lead UX Designer [Athens]", "ux designer", ("athens",)),
])
def test_extras_worth_keeping_become_qualifiers(raw, title, qualifiers):
    info = normalize_title(raw)
    assert (info.normalized_title, info.qualifiers) == (title, qualifiers)


@pytest.mark.parametrize("raw", [
    "Sr. Backend Eng (m/f/d) - Remote",
    "Backend Engineer (w/m/d)",
    "Backend Engineer (all genders)",
    "Product Manager (100% remote)",
    "Backend Engineer - URGENT !!!",
    "Backend Engineer | Hybrid",
    "Backend Engineer - Senior",
])
def test_noise_and_modifiers_are_not_kept_as_qualifiers(raw):
    assert normalize_title(raw).qualifiers == ()


# ---- Seniority and remote only count as modifiers, not when they are part of the role

@pytest.mark.parametrize("raw, title, seniority, remote", [
    ("Tech Lead", "tech lead", None, False),  # 'lead' at the end is the role, not a level
    ("Lead Generation Specialist", "lead generation specialist", None, False),
    ("Mid-Market Account Executive", "mid market account executive", None, False),
    ("Remote Sensing Scientist", "remote sensing scientist", None, False),
    ("Backend Engineer - Lead Generation Team", "backend engineer", None, False),
    # ...but they still work as modifiers
    ("Lead Backend Engineer", "backend engineer", "lead", False),
    ("Backend Engineer - Senior", "backend engineer", "senior", False),
    ("Backend Engineer (Junior)", "backend engineer", "junior", False),
    ("Senior Remote Backend Engineer", "backend engineer", "senior", True),
])
def test_modifier_words_inside_a_role_are_left_alone(raw, title, seniority, remote):
    info = normalize_title(raw)
    assert (info.normalized_title, info.seniority, info.says_remote) == (title, seniority, remote)


@pytest.mark.parametrize("raw, title", [
    ("Front-End Developer", "frontend developer"),  # matches the dataset's 'Frontend Developer'
    ("Back End Engineer", "backend engineer"),
    ("SRE Engineer", "site reliability engineer"),  # repeated word collapsed
    ("SWE", "software engineer"),
    ("ML Engineer", "machine learning engineer"),
    ("PM", "pm"),  # ambiguous (product or project?), deliberately not expanded
])
def test_spelling_variants_and_abbreviations(raw, title):
    assert normalize_title(raw).normalized_title == title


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


@pytest.mark.parametrize("raw, city, country, region", [
    ("Remote - APAC", None, None, "APAC"),  # used to become Apac, Uganda
    ("Remote - EU", None, None, "EU"),
    ("Remote (Worldwide)", None, None, "Worldwide"),
    ("Europe", None, None, "Europe"),
    ("APAC - Singapore", "Singapore", "SG", "APAC"),  # region and city together
    ("Berlin, EU", "Berlin", "DE", "EU"),
])
def test_regions_are_recognised_before_the_city_lookup(raw, city, country, region):
    loc = normalize_location(raw)
    assert (loc.city, loc.country, loc.region) == (city, country, region)


@pytest.mark.parametrize("raw", [
    "Paris, TX",  # used to become Paris, France
    "Berlin, Deutschland",  # cost of the rule: a country name GeoNames doesn't know also stops the lookup
])
def test_unrecognised_hint_keeps_the_city_but_does_not_guess(raw):
    loc = normalize_location(raw)
    assert (loc.city, loc.country, loc.lat, loc.lon) == (raw.split(",")[0], None, None, None)


def test_recognised_country_at_the_end_still_resolves_the_city():
    loc = normalize_location("Austin, TX, US")
    assert (loc.city, loc.country) == ("Austin", "US") and loc.lat is not None


def test_same_city_name_prefers_given_country_then_biggest_city():
    assert normalize_location("Athens").country == "GR"
    assert normalize_location("Athens, US").country == "US"  # Athens, Georgia


def test_accents_are_removed_so_a_city_has_one_spelling():
    assert normalize_location("Thessaloníki").city == normalize_location("Thessaloniki").city == "Thessaloniki"


def test_coordinates_come_from_the_record_when_present_otherwise_geonames():
    assert normalize_location({"city": "Berlin", "country": "DE", "lat": 1.0, "lon": 2.0}).lat == 1.0
    assert normalize_location("Paris").lat == pytest.approx(48.85, abs=0.01)


def test_canonical_url_drops_tracking_params_only():
    assert canonical_url("https://jobs.example.com/abc?utm_source=board") == "https://jobs.example.com/abc"
    assert canonical_url("https://Jobs.Example.com/abc/?id=7&utm_medium=x#top") == "https://jobs.example.com/abc?id=7"

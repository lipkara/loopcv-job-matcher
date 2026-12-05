import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass
from functools import cache
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import geonamescache

# ---------------------------------------------------------------- titles
# A title = the role, plus extras: whatever is in brackets or after the first separator.
#   "Sr. Backend Eng (Python) - Remote"  ->  role "Sr. Backend Eng", extras ["Python", "Remote"]

BRACKETS = re.compile(r"\(([^)]*)\)|\[([^\]]*)\]")
TITLE_SEPARATOR = re.compile(r"\s+[-–—]\s+|\s*[|,]\s*")  # " - ", " – ", "|", ","
# Everything except letters, digits, + and # becomes a space (so "C++" and "C#" survive, "!!!" and "." don't).
NON_WORD = re.compile(r"[^a-z0-9+#\s]")
GENDER_TAG = re.compile(r"^(?:[a-z]\s*/\s*)+[a-z]$|^all genders$")  # m/f/d, f/m/x, w/m/d

# Career ladder, lowest to highest. Several levels ("Senior Staff Engineer") -> the highest wins.
SENIORITY_LADDER = ["intern", "junior", "mid", "senior", "staff", "lead", "principal"]
SENIORITY_WORDS = {
    "intern": "intern", "internship": "intern", "trainee": "intern",
    "junior": "junior", "jnr": "junior", "jr": "junior", "entrylevel": "junior", "graduate": "junior",
    "mid": "mid", "midlevel": "mid", "intermediate": "mid",
    "senior": "senior", "snr": "senior", "sr": "senior",
    "staff": "staff",
    "lead": "lead",
    "principal": "principal",
}
WORK_MODE_WORDS = {"remote", "hybrid", "onsite"}
URGENCY_WORDS = {"urgent", "asap"}
MODIFIER_WORDS = SENIORITY_WORDS.keys() | WORK_MODE_WORDS | URGENCY_WORDS

# Role names that start with a modifier word, where the word is part of the role.
PROTECTED_STARTS = {("lead", "generation"), ("mid", "market"), ("remote", "sensing")}

# Two-word spellings joined first, so every rule below sees a single word.
PHRASES = {
    "mid level": "midlevel",
    "entry level": "entrylevel",
    "on site": "onsite",
    "front end": "frontend",
    "back end": "backend",
}
# Common title abbreviations. Ambiguous ones are left alone on purpose: pm (product or project?), be, it.
ABBREVIATIONS = {
    "eng": "engineer",
    "engr": "engineer",
    "dev": "developer",
    "mgr": "manager",
    "swe": "software engineer",
    "ml": "machine learning",
    "fullstack": "full stack",
    "sre": "site reliability engineer",
}


@dataclass(frozen=True)
class TitleInfo:
    normalized_title: str  # '' if nothing is left after cleanup
    seniority: str | None
    says_remote: bool
    qualifiers: tuple[str, ...] = ()  # extras worth keeping: ("payments",), ("python",)


def normalize_title(raw: str) -> TitleInfo:
    """'Sr. Backend Eng (Python) - Remote' -> ('backend engineer', 'senior', remote, ('python',))."""
    text = raw.lower()

    # 1. Split the title into the role and its extras.
    in_brackets = [round_ or square for round_, square in BRACKETS.findall(text)]
    role, *after_separator = TITLE_SEPARATOR.split(BRACKETS.sub(" ", text).strip(" -–—|,"))
    extras = [piece for inside in in_brackets for piece in TITLE_SEPARATOR.split(inside)] + after_separator

    levels, says_remote, qualifiers = [], False, []

    # 2. Sort the extras: noise is dropped, modifiers set fields, anything else is kept as a qualifier.
    for extra in extras:
        words = _words(extra)
        if not words or GENDER_TAG.match(extra.strip()):  # "!!!", "m/f/d"
            continue
        if all(w in MODIFIER_WORDS or w.isdigit() for w in words):  # "Senior", "100% remote", "URGENT"
            levels += [SENIORITY_WORDS[w] for w in words if w in SENIORITY_WORDS]
            says_remote = says_remote or "remote" in words
            continue
        qualifiers.append(" ".join(_expand(words)))

    # 3. Inside the role, modifiers only count at the start: "Senior Remote Backend Engineer",
    #    but not "Tech Lead" or "Lead Generation Specialist".
    words = _words(role)
    while words and tuple(words[:2]) not in PROTECTED_STARTS:
        if words[0] in SENIORITY_WORDS:
            levels.append(SENIORITY_WORDS[words[0]])
        elif words[0] in WORK_MODE_WORDS:
            says_remote = says_remote or words[0] == "remote"
        else:
            break
        words = words[1:]
    # Interns are usually written at the end: "Data Analyst Intern".
    while words and SENIORITY_WORDS.get(words[-1]) == "intern":
        levels.append("intern")
        words = words[:-1]

    seniority = max(levels, key=SENIORITY_LADDER.index, default=None)
    return TitleInfo(" ".join(_expand(words)), seniority, says_remote, tuple(qualifiers))


def _words(text: str) -> list[str]:
    """Lowercase words without punctuation, with two-word spellings joined ('mid-level' -> 'midlevel')."""
    text = " ".join(NON_WORD.sub(" ", text.lower()).split())
    for phrase, word in PHRASES.items():
        text = re.sub(rf"\b{phrase}\b", word, text)
    return text.split()


def _expand(words: list[str]) -> list[str]:
    """Expand abbreviations, then drop a word that repeats the one before ('sre engineer')."""
    expanded = " ".join(ABBREVIATIONS.get(w, w) for w in words).split()
    return [w for i, w in enumerate(expanded) if i == 0 or w != expanded[i - 1]]


# ---------------------------------------------------------------- locations

LOCATION_SEPARATOR = re.compile(r"\s+[-–—|/]\s+|,")
WORK_MODE = re.compile(r"\b(?:remote|hybrid|on-?site)\b", re.IGNORECASE)
REMOTE = re.compile(r"\bremote\b", re.IGNORECASE)
# "UK" is what everyone writes, but the ISO code is GB.
COUNTRY_ALIASES = {"uk": "GB"}
# Regions people write instead of a city. Checked before the city lookup, because some are also
# real place names: "APAC" would otherwise become Apac, Uganda.
REGIONS = {
    "eu": "EU", "europe": "Europe", "emea": "EMEA", "dach": "DACH", "nordics": "Nordics",
    "apac": "APAC", "latam": "LATAM", "americas": "Americas", "north america": "North America",
    "worldwide": "Worldwide", "global": "Worldwide", "anywhere": "Worldwide",
}


@dataclass(frozen=True)
class LocationInfo:
    city: str | None
    country: str | None  # always an ISO-3166 alpha-2 code, or None
    is_remote: bool
    lat: float | None
    lon: float | None
    region: str | None = None  # "EU", "APAC", "Worldwide"


def normalize_location(raw) -> LocationInfo:
    """Handles 'Berlin', 'Berlin, DE', 'Berlin, Germany', 'Remote (Berlin)', 'Remote - EU', 'Remote'
    and {city, country, lat, lon}."""
    if isinstance(raw, dict):
        return _resolve(raw.get("city"), raw.get("country"), False, raw.get("lat"), raw.get("lon"))

    is_remote = bool(REMOTE.search(raw))
    text = WORK_MODE.sub(" ", raw)
    text = re.sub(r"[()\[\]]", " ", text)
    parts = [p.strip() for p in LOCATION_SEPARATOR.split(text) if p.strip()]

    regions = [REGIONS[p.lower()] for p in parts if p.lower() in REGIONS]
    parts = [p for p in parts if p.lower() not in REGIONS]

    city = parts[0] if parts else None
    country = parts[-1] if len(parts) > 1 else None
    return _resolve(city, country, is_remote, None, None, regions[0] if regions else None)


def _resolve(city_text, country_text, is_remote, lat, lon, region=None) -> LocationInfo:
    country = find_country(country_text)

    if country_text and country is None:
        # A hint we don't recognise ("Paris, TX", "Berlin, Deutschland"): keep the text,
        # but don't guess which city is meant, so no wrong country or coordinates.
        return LocationInfo(city_text, None, is_remote, lat, lon, region)

    place = find_city(city_text, country)

    if place is None and country_text is None and find_country(city_text):
        # A single part that is a country, not a city: "Remote (Germany)".
        return LocationInfo(None, find_country(city_text), is_remote, lat, lon, region)

    if place is None:
        # Unknown city: keep the text as given (matching by name still works), no coordinates.
        return LocationInfo(city_text, country, is_remote, lat, lon, region)

    return LocationInfo(
        city=_strip_accents(place["name"]),
        country=place["countrycode"],
        is_remote=is_remote,
        lat=lat if lat is not None else place["latitude"],
        lon=lon if lon is not None else place["longitude"],
        region=region,
    )


def find_country(text: str | None) -> str | None:
    """'DE', 'deu', 'Germany', 'UK' -> ISO code. Unknown -> None."""
    if not text:
        return None
    return _gazetteer().countries.get(text.strip().lower())


def find_city(name: str | None, country: str | None = None) -> dict | None:
    """Look a city up by its main name, then by alternative names ('Lisboa', 'Athina').
    Same name in several places: prefer the given country, then the most populous."""
    if not name:
        return None
    gazetteer = _gazetteer()
    key = name.strip().lower()
    candidates = gazetteer.by_name.get(key) or gazetteer.by_alt_name.get(key) or []
    if country:
        candidates = [c for c in candidates if c["countrycode"] == country]
    return max(candidates, key=lambda c: c["population"], default=None)


@dataclass(frozen=True)
class _Gazetteer:
    by_name: dict[str, list[dict]]
    by_alt_name: dict[str, list[dict]]
    countries: dict[str, str]


@cache
def _gazetteer() -> _Gazetteer:
    """Built once per process (~0.3s): every city with population >= 15,000, from GeoNames."""
    data = geonamescache.GeonamesCache()

    by_name, by_alt_name = defaultdict(list), defaultdict(list)
    for city in data.get_cities().values():
        by_name[city["name"].lower()].append(city)
        by_name[_strip_accents(city["name"]).lower()].append(city)
        for alt in set(city["alternatenames"]):
            by_alt_name[alt.lower()].append(city)
    by_name = {key: _unique(cities) for key, cities in by_name.items()}

    countries = dict(COUNTRY_ALIASES)
    for country in data.get_countries().values():
        for key in (country["iso"], country["iso3"], country["name"], country["name"].removeprefix("The ")):
            countries[key.lower()] = country["iso"]

    return _Gazetteer(by_name, dict(by_alt_name), countries)


def _unique(cities: list[dict]) -> list[dict]:
    return list({c["geonameid"]: c for c in cities}.values())


def _strip_accents(text: str) -> str:
    """'Thessaloníki' -> 'Thessaloniki', so one city has one spelling."""
    return "".join(ch for ch in unicodedata.normalize("NFKD", text) if not unicodedata.combining(ch))


# ---------------------------------------------------------------- urls

def canonical_url(url: str) -> str:
    """Drop utm_* tracking params and the fragment, so the same posting has one URL."""
    parts = urlsplit(url.strip())
    query = [(k, v) for k, v in parse_qsl(parts.query) if not k.lower().startswith("utm_")]
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path.rstrip("/"), urlencode(query), ""))

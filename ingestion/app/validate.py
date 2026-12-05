from datetime import date
from urllib.parse import urlsplit


def _blank(value) -> bool:
    return not isinstance(value, str) or not value.strip()


def _is_web_url(value: str) -> bool:
    parts = urlsplit(value.strip())
    return parts.scheme in ("http", "https") and bool(parts.netloc)


def validate(record) -> str | None:
    """Return None if the record is usable, otherwise the reason it was rejected."""
    if not isinstance(record, dict):
        return "not an object"
    if _blank(record.get("id")):
        return "missing id"
    if _blank(record.get("title")):
        return "missing title"
    if _blank(record.get("company")):
        return "missing company"
    if _blank(record.get("url")):
        return "missing url"
    if not _is_web_url(record["url"]):
        return f"invalid url: {record['url']!r}"

    location = record.get("location")
    if isinstance(location, dict):
        if _blank(location.get("city")):
            return "location object without city"
    elif _blank(location):
        return f"invalid location: {location!r}"

    # Only exact ISO dates. Relative dates like 'yesterday' are rejected:
    # the file has no scrape timestamp to resolve them against.
    posted_at = record.get("posted_at")
    if not isinstance(posted_at, str):
        return f"invalid posted_at: {posted_at!r}"
    try:
        date.fromisoformat(posted_at)
    except ValueError:
        return f"invalid posted_at: {posted_at!r}"

    return None

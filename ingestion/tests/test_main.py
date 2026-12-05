"""The worker must fail loudly on an unusable input file instead of reporting success.

Both checks happen before the database is touched, so these tests need no Postgres.
"""

import json

import pytest

from app.main import main


def write(tmp_path, content) -> str:
    path = tmp_path / "jobs.json"
    path.write_text(json.dumps(content))
    return str(path)


def test_file_that_is_not_a_list_fails(tmp_path):
    with pytest.raises(SystemExit, match="expected a JSON list of postings, got a JSON dict"):
        main(write(tmp_path, {"jobs": [], "meta": {}}))


def test_file_with_no_valid_postings_fails(tmp_path):
    with pytest.raises(SystemExit, match="no valid postings in 2 records"):
        main(write(tmp_path, [{"title": "Backend Engineer"}, "not a posting"]))


def test_empty_list_fails(tmp_path):
    with pytest.raises(SystemExit, match="no valid postings in 0 records"):
        main(write(tmp_path, []))

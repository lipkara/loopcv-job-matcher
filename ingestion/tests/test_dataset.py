"""Checks against the real jobs.json.

Every description reads "We are hiring a <Role> to join our team.", which gives us a ground
truth for what each messy title should normalize to.
"""

import json
from pathlib import Path

import pytest

from app.main import prepare

JOBS_FILE = Path(__file__).resolve().parents[2] / "jobs.json"
pytestmark = pytest.mark.skipif(not JOBS_FILE.exists(), reason="jobs.json not present")


@pytest.fixture(scope="module")
def prepared():
    records = json.loads(JOBS_FILE.read_text())
    jobs, skipped = prepare(records)
    return records, jobs, skipped


def test_every_valid_title_normalizes_to_the_role_in_its_description(prepared):
    records, jobs, _ = prepared
    role_by_id = {r["id"]: r["description"].removeprefix("We are hiring a ").removesuffix(" to join our team.").lower()
                  for r in records}
    wrong = [(j.title, j.normalized_title) for j in jobs if j.normalized_title != role_by_id[j.id]]
    assert wrong == []


def test_all_known_noise_is_recognised_as_noise(prepared):
    # Every extra in this file is noise ((m/f/d), - URGENT, | Hybrid, (100% remote), !!!) except the
    # [Athens] tag, which is kept on purpose. Anything else showing up here means a rule regressed.
    _, jobs, _ = prepared
    assert {q for j in jobs for q in j.title_qualifiers} == {"athens"}


def test_every_valid_job_gets_a_country_and_coordinates(prepared):
    _, jobs, _ = prepared
    missing = [(j.id, j.city) for j in jobs if j.country is None or j.lat is None]
    assert missing == []


def test_no_record_is_lost(prepared):
    records, jobs, skipped = prepared
    assert len(jobs) + sum(skipped.values()) == len(records)

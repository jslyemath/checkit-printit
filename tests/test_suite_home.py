"""The suite never reaches the instructor's real home (ROADMAP 9).

A module-scoped fixture in test_scans.py once wrote a vault into
~/CheckItPrintIt (2026-11-17), because nothing had set
CHECKIT_PRINTIT_HOME by the time it ran. conftest now sets it when it is
imported; these hold every place that resolves a home to it.
"""

import os

import pytest

from conftest import REAL_HOME, SUITE_HOME


def _inside(path, root):
    path, root = os.path.abspath(path), os.path.abspath(root)
    return path == root or path.startswith(root + os.sep)


def test_every_home_is_the_suites_own():
    from checkit_printit import course, nameguard, record, runner, vault

    homes = {
        "courses": course.default_root(),
        "vaults": vault.default_root(),
        "records": record.home_root(),
        "build output": runner.default_output_root(),
        "name guard": str(nameguard.home_root()),
    }
    for what, path in homes.items():
        assert _inside(path, SUITE_HOME), f"{what} resolves outside the suite's home"
        assert not _inside(path, REAL_HOME), f"{what} resolves into the real home"


def test_a_module_scoped_fixture_gets_it_too(suite_home_seen_by_module):
    """What went wrong on 2026-11-17 was a fixture set up before any
    function-scoped one; this one is module-scoped on purpose."""
    assert _inside(suite_home_seen_by_module, SUITE_HOME)


@pytest.fixture(scope="module")
def suite_home_seen_by_module():
    from checkit_printit import record
    return record.home_root()

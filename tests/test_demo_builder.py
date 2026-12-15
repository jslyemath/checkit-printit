"""Demo is made the way an instructor makes a course (his rule, 2026-12-15).

"Demo should be storing everything, including names, the same way an
instructor would in a real use case." The builder hand-wrote its
`course.toml` and a four-key `roster.toml` (no `first`, no `last`), so
Seating cut "Alder, Nora" at the first space and put the surname on
top, while every real course, imported from a class list, puts the
first name there. It also wrote "Alder, Nora" into the record, where a
real build writes `student.display`.
"""
import importlib.util
import os
import sqlite3

import pytest

from checkit_printit import course as course_mod
from checkit_printit import record as record_mod
from checkit_printit import roster as roster_mod

TOOL = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    "tools", "demo_rescan.py")


@pytest.fixture
def built(tmp_path, monkeypatch):
    # Its own home: a build with none writes the real one (house rules).
    monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path))
    spec = importlib.util.spec_from_file_location("demo_rescan", TOOL)
    tool = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tool)
    tool.build(home=str(tmp_path))
    return course_mod.path_for("Demo", os.path.join(str(tmp_path), "courses"))


def test_the_names_come_in_through_a_class_list(built):
    people = roster_mod.load(os.path.join(built, "roster.toml"))
    assert len(people) == 8
    for s in people:
        assert s.first and s.last, "a Demo student without first and last"
        assert "," not in s.first + s.last
    with open(os.path.join(built, "roster.toml"), encoding="utf-8") as f:
        assert "roster import" in f.read(), "the roster was not imported"


def test_the_course_is_made_by_init(built):
    # `course init` writes the schedule file; a hand-written course had none.
    assert os.path.isfile(os.path.join(built, "availability.toml"))
    ident = course_mod.identity("Demo", os.path.dirname(built))
    assert ident["code"] == "DEMO 101" and ident["professor"] == "A. Demonstrator"


def test_the_record_holds_what_a_build_would(built):
    people = {s.sid: s.display for s in
              roster_mod.load(os.path.join(built, "roster.toml"))}
    assert record_mod.runs(os.path.join(built, "record.db")), "no runs recorded"
    with sqlite3.connect(os.path.join(built, "record.db")) as db:
        names = db.execute("SELECT DISTINCT sid, name FROM printed").fetchall()
    assert names
    for sid, name in names:
        assert name == people[sid], "the record names %s as %r" % (sid, name)

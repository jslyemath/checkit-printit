"""The Print tab's two rules, held to the build's (DESIGN 23, step 6).

The table shows each paper's skills and each seat's letter as the panel
changes, before anything is saved, so the page carries second copies of
two rules: `wrappedLetter` (`assemble.wrapped`) and `paperParts`
(`roster.paper_skills`). This runs the page's under node beside the
Python, case by case. A difference is a table promising a paper the
build will not print.
"""

import json
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from checkit_printit import assemble as assemble_mod
from checkit_printit import roster as roster_mod
from test_gui_markup import run_js


class Chart:
    def __init__(self, versions):
        self.versions = tuple(versions)


WRAP_CASES = [
    # (letter, chart, count)
    ("A", "ABCD", 2), ("B", "ABCD", 2), ("C", "ABCD", 2), ("D", "ABCD", 2),
    ("C", "ABCD", 3), ("D", "ABCD", 3),
    ("D", "ABCD", 0), ("D", "ABCD", 4), ("D", "ABCD", 6),
    ("B", "AB", 1), ("A", "A", 1),
    # A letter the chart does not have stands, whatever the count.
    ("E", "ABCD", 2),
]


def test_the_wrap_is_the_build_s():
    js = run_js(f"console.log(JSON.stringify({json.dumps(WRAP_CASES)}"
                ".map(([l, c, n]) => wrappedLetter(l, c.split(''), n))));")
    py = [assemble_mod.wrapped(l, Chart(c), n) for l, c, n in WRAP_CASES]
    assert js == py
    # And the ruling itself, stated once more in plain letters.
    assert [assemble_mod.wrapped(l, Chart("ABCD"), 2) for l in "ABCD"] \
        == list("ABAB")


PAPER_CASES = [
    # own, overridden, importing, defaults, every, exclude
    ([], False, False, ["D1"], ["FCP"], []),
    (["W1"], False, True, ["D1"], ["FCP"], []),
    ([], False, True, ["D1"], ["FCP"], []),
    ([], False, True, ["D1"], ["FCP", "D1"], []),
    (["W1", "FCP"], False, True, [], ["FCP", "N2"], []),
    (["W1"], False, True, [], ["FCP", "N2"], ["N2"]),
    (["SU"], True, False, ["D1"], ["FCP"], ["FCP"]),
    ([], True, True, ["D1"], ["FCP"], []),
    ([], True, False, ["D1"], [], []),
    (["W1"], False, True, [], ["FCP"], ["W1"]),
]


def test_each_paper_is_the_build_s():
    """The printed skills, in order: everything but `excl`.

    The build has no `importing`: with no import the publication carries
    no default (`publication_text`), so the Python is given none."""
    cases = [{"own": o, "overridden": ov, "importing": imp, "defaults": d,
              "every": e, "exclude": x} for o, ov, imp, d, e, x in PAPER_CASES]
    js = run_js(f"console.log(JSON.stringify({json.dumps(cases)}.map(c => "
                "paperParts(c.own, c).filter(p => p.kind !== 'excl')"
                ".map(p => p.slug))));")
    py = [roster_mod.paper_skills(o, d if imp else (), e, x)
          for o, ov, imp, d, e, x in PAPER_CASES]
    assert js == py


class TestBuildSavesFirst:
    """One click, one request (DESIGN 23): the draft sent with Build is
    saved through `api_print_save`, so it is checked as any save is, and
    the build reads the file."""

    @pytest.fixture
    def course(self, tmp_path, monkeypatch, bank_dir):
        from checkit_printit import course as course_mod
        from checkit_printit import gui as gui_mod
        monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path))
        course_mod.init("P", bank=str(bank_dir), adopt=None)
        built = []
        monkeypatch.setattr(gui_mod, "_build",
                            lambda course, preview, seed=None, replace=False:
                            built.append(preview) or {"built": True})
        return gui_mod, gui_mod.Course("P"), built

    def test_the_draft_is_saved_then_built(self, course):
        from checkit_printit import printjob
        gui_mod, obj, built = course
        gui_mod.api_print_build(obj, {"draft": {"title": "Makeup",
                                                "date": "2026-12-01"}})
        assert printjob.load_draft("P")["title"] == "Makeup"
        assert built == [False]

    def test_a_bad_draft_is_neither_saved_nor_built(self, course):
        from checkit_printit import printjob
        gui_mod, obj, built = course
        before = printjob.load_draft("P")
        with pytest.raises(gui_mod.GuiError, match="not in the bank"):
            gui_mod.api_print_build(obj, {"draft": {
                "append_for_everyone": ["NOPE"]}})
        assert printjob.load_draft("P") == before and built == []


def test_the_kinds_say_where_each_came_from():
    """What the chips are drawn from, so the table's styling is right."""
    js = run_js(
        "console.log(JSON.stringify(["
        "paperParts(['W1'], {overridden: false, importing: true, defaults: ['D1'],"
        " every: ['FCP', 'N2'], exclude: ['N2']}),"
        "paperParts([], {overridden: false, importing: true, defaults: ['D1'],"
        " every: [], exclude: []}),"
        "paperParts(['SU'], {overridden: true, importing: false, defaults: [],"
        " every: [], exclude: []})]));")
    assert js == [
        [{"slug": "W1", "kind": "own"}, {"slug": "FCP", "kind": "all"},
         {"slug": "N2", "kind": "excl"}],
        [{"slug": "D1", "kind": "def"}],
        [{"slug": "SU", "kind": "ovr"}],
    ]

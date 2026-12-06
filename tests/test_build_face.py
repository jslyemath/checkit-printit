"""Build's percent and what Build becomes (DESIGN 37.5, 37.6).

Real builds, with pdflatex: what is being tested is whether a build now
would write what the last one wrote, and the only honest way to know
that is to have built.
"""

import json
import os
import re
import shutil
import sys

import pytest

sys.path.insert(0, os.path.dirname(__file__))

from checkit_printit import assemble as assemble_mod
from checkit_printit import compile as compile_mod
from checkit_printit import course as course_mod
from checkit_printit import gui as gui_mod
from checkit_printit import printjob
from checkit_printit import record as record_mod
from checkit_printit import roster as roster_mod
from checkit_printit import theme as theme_mod
from test_gui_markup import run_js

pdflatex = shutil.which("pdflatex")
needs_tex = pytest.mark.skipif(not pdflatex, reason="needs pdflatex")

MARK = re.compile(r"\\typeout\{printit-progress (\d+)/(\d+)\}")


@pytest.fixture
def course(tmp_path, monkeypatch, bank_dir):
    """A course of two on its own copy of the bank, whose theme a test
    may then change without changing every other test's."""
    monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path / "home"))
    monkeypatch.setattr(gui_mod.openfile, "open_path", lambda p: None)
    bank = tmp_path / "bank"
    shutil.copytree(bank_dir, bank)
    course_mod.init("F", bank=str(bank), adopt=None)
    c = gui_mod.Course("F")
    c.test_bank = str(bank)
    with open(c.file("roster"), "w", encoding="utf-8") as f:
        f.write(roster_mod.to_toml(roster_mod.Roster([
            roster_mod.Student(name="Ada Lovelace", skills=[], sid="806001"),
            roster_mod.Student(name="Grace Hopper", skills=[], sid="806002"),
        ]), "test"))
    # The chart gives each seat its version; the app refuses without one.
    with open(c.file("seating"), "w", encoding="utf-8") as f:
        f.write('versions = ["A", "B"]\n\n[[group]]\n'
                'seats = ["Ada Lovelace", "Grace Hopper"]\n')
    draft = dict(printjob.load_draft("F"))
    draft.update(title="Quiz", date="2026-12-07", import_from="",
                 append_for_everyone=["AD", "SU"])
    gui_mod.api_print_save(c, {"draft": draft})
    return c


def build(course):
    return gui_mod.api_print_build(course, {})


def fresh(course):
    return gui_mod.api_print_fresh(course, {})


# ------------------------------------------------------------- the marks --

@needs_tex
class TestTheMarks:
    def test_one_before_every_skill_page_numbered_through(self, course):
        out = build(course)
        tex = open(os.path.join(out["out"], "main.tex"), encoding="utf-8").read()
        lines = tex.splitlines()
        pages = [i for i, line in enumerate(lines) if line.startswith("\\skillpage")]
        marks = [MARK.fullmatch(lines[i - 1]) for i in pages]
        assert all(marks), "a skill page without its mark"
        total = len(pages)
        assert [(int(m[1]), int(m[2])) for m in marks] == [
            (n, total) for n in range(1, total + 1)]
        # Students, then keys: two students of two skills, and a key set.
        assert total >= 6

    def test_the_mark_is_compile_s_own_words(self):
        """One function writes it and one pattern reads it, in one file."""
        line = compile_mod.progress_mark(3, 7)
        assert MARK.fullmatch(line) and compile_mod.is_progress_mark(line)
        assert not compile_mod.is_progress_mark("\\skillpage{AD/AD v401}")
        # What pdflatex prints for it is what is inside the braces.
        assert compile_mod.read_mark("printit-progress 3/7\r\n") == (3, 7)
        assert compile_mod.read_mark("[3] (./AD/AD v401.tex") is None

    def test_the_manifest_keeps_keys_to_a_page(self, course):
        out = build(course)
        text = open(os.path.join(out["out"], "manifest.toml"), encoding="utf-8").read()
        assert re.search(r"^keys_per_page\s*=\s*1$", text, re.M)


# ----------------------------------------------------- how far it has got --

class TestTheProgressAnswer:
    def test_nothing_building_is_nothing(self):
        assert gui_mod.api_print_progress(None, {}) == {"building": False,
                                                        "fraction": None}

    def test_a_build_reports_then_lets_go(self, monkeypatch):
        """While the build runs the answer is its fraction; once it has
        returned, or failed, there is no build."""
        seen = []

        def fake_run(pub, **kw):
            kw["progress"](0.25)
            seen.append(gui_mod.api_print_progress(None, {}))
            raise gui_mod.runner_mod.BuildError("stopped on purpose")
        monkeypatch.setattr(gui_mod.runner_mod, "run", fake_run)
        with pytest.raises(gui_mod.GuiError, match="stopped on purpose"):
            gui_mod._run_build("folder", False, None)
        assert seen == [{"building": True, "fraction": 0.25}]
        assert gui_mod.api_print_progress(None, {}) == {"building": False,
                                                        "fraction": None}

    def test_before_the_first_mark_it_is_building_with_no_fraction(self, monkeypatch):
        seen = []

        def fake_run(pub, **kw):
            seen.append(gui_mod.api_print_progress(None, {}))
            raise gui_mod.runner_mod.BuildError("stopped")
        monkeypatch.setattr(gui_mod.runner_mod, "run", fake_run)
        with pytest.raises(gui_mod.GuiError):
            gui_mod._run_build("folder", False, None)
        assert seen == [{"building": True, "fraction": None}]


# --------------------------------------------------------------- current --

@needs_tex
class TestCurrent:
    def test_no_run_is_not_current(self, course):
        assert fresh(course) == {"run": None, "files": [], "fresh": False}

    def test_just_built_is_current(self, course):
        out = build(course)
        assert fresh(course) == {"run": out["run"], "files": ["keys", "papers"],
                                 "fresh": True}

    def test_asked_twice_it_is_still_current(self, course):
        """The scratch draw is the run's own: same seed, same number."""
        build(course)
        fresh(course)
        assert fresh(course)["fresh"] is True

    def test_a_roster_change_is_not(self, course):
        build(course)
        path = course.file("roster")
        text = open(path, encoding="utf-8").read()
        assert text.count("Grace Hopper") == 1
        with open(path, "w", encoding="utf-8") as f:
            f.write(text.replace("Grace Hopper", "Grace B. Hopper"))
        assert fresh(course)["fresh"] is False

    def test_a_theme_change_is_not(self, course):
        build(course)
        origin = theme_mod.bank_theme_path(course.test_bank)
        assert os.path.isfile(origin), "the build installs the bank's theme"
        with open(origin, "a", encoding="utf-8") as f:
            f.write("\n% a change to the theme\n")
        assert fresh(course)["fresh"] is False

    def test_keys_to_a_page_is_not(self, course):
        """It changes only the keys PDF, which the folder cannot show."""
        build(course)
        draft = dict(printjob.load_draft("F"))
        draft["keys_per_page"] = 2
        gui_mod.api_print_save(course, {"draft": draft})
        assert fresh(course)["fresh"] is False

    def test_a_run_from_before_the_marks_is_current(self, course):
        """Its main.tex has none; the marks print nothing."""
        out = build(course)
        path = os.path.join(out["out"], "main.tex")
        text = open(path, encoding="utf-8").read()
        with open(path, "w", encoding="utf-8") as f:
            f.write("\n".join(line for line in text.split("\n")
                              if not MARK.fullmatch(line)))
        assert fresh(course)["fresh"] is True

    def test_a_run_from_before_keys_to_a_page_was_kept_is_current(self, course):
        """Absence means the old behaviour (principle 9)."""
        out = build(course)
        path = os.path.join(out["out"], "manifest.toml")
        text = open(path, encoding="utf-8").read()
        with open(path, "w", encoding="utf-8") as f:
            f.write(re.sub(r"^keys_per_page.*\n", "", text, flags=re.M))
        assert fresh(course)["fresh"] is True

    def test_a_missing_exercise_file_is_not(self, course):
        out = build(course)
        gone = next(p for p in _files(out["out"]) if p.endswith(".tex")
                    and os.sep in p)
        os.remove(os.path.join(out["out"], gone))
        assert fresh(course)["fresh"] is False

    def test_a_graded_run_is_still_asked(self, course):
        """The build refuses a graded run; this only compares, so it
        must not refuse too."""
        out = build(course)
        record_mod.set_flags(course.file("record"), out["run"], graded=True)
        assert fresh(course)["fresh"] is True

    def test_it_writes_nothing_of_its_own(self, course):
        """No record, no folder: the run's files and the record's runs
        are as they were."""
        out = build(course)
        before = {p: open(os.path.join(out["out"], p), "rb").read()
                  for p in _files(out["out"])}
        runs = [r["run_id"] for r in record_mod.runs(course.file("record"))]
        fresh(course)
        after = {p: open(os.path.join(out["out"], p), "rb").read()
                 for p in _files(out["out"])}
        assert after == before
        assert [r["run_id"] for r in record_mod.runs(course.file("record"))] == runs


@needs_tex
class TestTakenCarriesTheFiles:
    def test_a_taken_name_says_what_its_run_has(self, course):
        out = build(course)
        got = gui_mod.api_print_taken(course, {"title": "Quiz", "date": "2026-12-07"})
        assert got["run"]["run"] == out["run"]
        assert got["run"]["files"] == ["keys", "papers"]


def _files(folder):
    out = []
    for root, _dirs, names in os.walk(folder):
        for name in names:
            out.append(os.path.relpath(os.path.join(root, name), folder))
    return out


# --------------------------------------------------------------- the face --

def face(**state):
    return run_js(f"console.log(JSON.stringify(printFace({json.dumps(state)})));")


RUN = {"run": "Quiz 2026-12-07", "files": ["keys", "papers"], "fresh": True}


class TestTheFace:
    def test_current_and_saved_is_the_files(self):
        assert face(dirty=False, taken=True, saved=RUN) == {
            "face": "files", "run": RUN["run"], "files": ["keys", "papers"],
            "last": None}

    def test_unsaved_is_rebuild_with_the_last_files_in_the_menu(self):
        assert face(dirty=True, taken=True, saved=RUN) == {
            "face": "rebuild", "run": None, "files": [],
            "last": {"run": RUN["run"], "files": ["keys", "papers"]}}

    def test_not_current_is_rebuild(self):
        stale = dict(RUN, fresh=False)
        assert face(dirty=False, taken=True, saved=stale)["face"] == "rebuild"

    def test_a_new_title_is_build_and_still_offers_the_last(self):
        got = face(dirty=True, taken=False, saved=RUN)
        assert got["face"] == "build"
        assert got["last"] == {"run": RUN["run"], "files": ["keys", "papers"]}

    def test_not_yet_known_is_checking(self):
        """A stale PDF must not look current, even for a second -- and
        a current one must not look stale (DESIGN 37.7)."""
        assert face(dirty=False, taken=True, saved=None) == {
            "face": "checking", "run": None, "files": [], "last": None}

    def test_not_yet_known_whether_the_name_is_taken_is_checking(self):
        """`taken` is null until the server has said: the tab showed
        Build for a third of a second before Checking."""
        assert face(dirty=False, taken=None, saved=None)["face"] == "checking"

    def test_checking_only_when_the_files_could_be_the_answer(self):
        """A new title is Build at once; anything unsaved is Build or
        Rebuild at once."""
        assert face(dirty=False, taken=False, saved=None) == {
            "face": "build", "run": None, "files": [], "last": None}
        assert face(dirty=True, taken=True, saved=None)["face"] == "rebuild"
        assert face(dirty=True, taken=False, saved=None)["face"] == "build"

    def test_a_check_that_failed_is_rebuild(self):
        failed = {"run": None, "failed": "the bank could not be read"}
        assert face(dirty=False, taken=True, saved=failed) == {
            "face": "rebuild", "run": None, "files": [], "last": None}

    def test_a_run_with_no_files_is_never_the_files(self):
        """Built before the split, or never split: nothing to open."""
        bare = dict(RUN, files=[])
        assert face(dirty=False, taken=True, saved=bare) == {
            "face": "rebuild", "run": None, "files": [], "last": None}

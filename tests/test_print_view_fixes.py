"""Six things reported against the Print job view, and what they needed.

The two with teeth:

`open the folder` answered with nothing at all. `sys` was never imported, so
`sys.platform` raised NameError, the handler died before writing a response,
and the browser could only say the fetch failed. Both halves are covered
here -- the import, and a server that answers when a handler raises
something nobody expected.

A version can now be a letter the seating chart has never heard of, because
that is how one is added from the table. `assemble` has to draw seeds for
it, or the pin arrives at `build_handouts` and is reported as a skill
missing from the bank.

No real student appears here.
"""

import json
import os
import pathlib
import sys
import threading
import urllib.error
import urllib.request

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from checkit_printit import assemble as assemble_mod
from checkit_printit import course as course_mod
from checkit_printit import gui as gui_mod
from checkit_printit import printjob as printjob_mod
from checkit_printit import publication as pub_mod
from checkit_printit import seating as seating_mod


def chart_of(*letters):
    return seating_mod.Chart(
        seats=[seating_mod.Seat(name=f"S{i}", group=0, version=v)
               for i, v in enumerate(letters)],
        versions=tuple(letters))


class TestEveryLetterAPinNamesGetsSeeds:
    """`versions_for` is the rule; the test that it is *used* is below."""

    def pub(self, **kw):
        return pub_mod.Publication(bank_path="x", roster_path=None,
                                   seating_path=None, **kw)

    def test_with_no_pins_it_is_the_charts_list(self):
        chart = chart_of("A", "B")
        assert assemble_mod.versions_for(chart, self.pub()) == ["A", "B"]

    def test_a_pin_beyond_the_chart_is_added(self):
        chart = chart_of("A", "B")
        pub = self.pub(student_versions={"806001": "E"})
        assert assemble_mod.versions_for(chart, pub) == ["A", "B", "E"]

    def test_a_pin_the_chart_already_has_adds_nothing(self):
        chart = chart_of("A", "B")
        pub = self.pub(student_versions={"806001": "B"})
        assert assemble_mod.versions_for(chart, pub) == ["A", "B"]

    def test_the_first_letter_does_not_move(self):
        """`versions[0]` is what an unseated student is given, so sorting
        the new letter in would reseat people who were never pinned."""
        chart = chart_of("C", "D")
        pub = self.pub(student_versions={"806001": "A"})
        assert assemble_mod.versions_for(chart, pub)[0] == "C"

    def test_without_a_chart_there_is_still_a_default(self):
        pub = self.pub(student_versions={"806001": "B"})
        assert assemble_mod.versions_for(None, pub) == ["A", "B"]

    def test_the_build_actually_draws_them(self, bank_dir, tmp_path):
        """The wiring. Reverting the call site to `list(chart.versions)`
        leaves every test above green and the bug exactly as it was."""
        from checkit_printit.roster import Roster, Student
        people = Roster([Student(name="Ada Lovelace", skills=["AD"],
                                 sid="806001")])
        chart = seating_mod.Chart(
            seats=[seating_mod.Seat(name="Ada Lovelace", group=0, version="A")],
            versions=("A", "B"))
        publication = pub_mod.Publication(
            bank_path=bank_dir, roster_path=None, seating_path=None,
            simply_print=("AD",), student_versions={"806001": "E"})
        report = assemble_mod.assemble(publication, people, chart,
                                       str(tmp_path / "out"), None,
                                       dry_run=True)
        assert ("E", "AD") in report["seeds"], \
            "no seeds for the pinned letter; the pin would read as a bad slug"
        assert report["handouts"][0]["version"] == "E"


class TestTheWrongFaultWasReported:
    def test_a_pin_with_no_paper_says_so(self):
        """It used to say the student had asked for a skill that is in the
        bank, which sends you to the wrong file."""
        from checkit_printit.roster import Roster, Student
        people = Roster([Student(name="Ada Lovelace", skills=["AD"],
                                 sid="806001")])
        chart = chart_of("A", "B")
        chart.seats[0].name = "Ada Lovelace"

        class Pub:
            student_versions = {"806001": "E"}
            names = True
            only_students = None
        with pytest.raises(assemble_mod.AssemblyError,
                           match="pinned to version 'E'"):
            assemble_mod.build_handouts(people, chart, Pub(),
                                        {("A", "AD"): 401, ("B", "AD"): 402},
                                        order=["AD", "SU"])


class TestOpeningARunsFiles:
    """DESIGN 30: by run and by name, never by a path from the page."""

    class Course:
        def file(self, _name):
            return "record.db"

    @pytest.fixture
    def run(self, tmp_path, monkeypatch):
        folder = tmp_path / "MAT 106" / "Redo 2026-10-02"
        folder.mkdir(parents=True)
        (folder / "Redo 2026-10-02 students.pdf").write_bytes(b"%PDF")
        monkeypatch.setattr(
            gui_mod.record_mod, "run_detail",
            lambda _path, run_id: ({"output": str(folder)}
                                   if run_id == "Redo 2026-10-02" else None))
        opened = []
        monkeypatch.setattr(gui_mod.openfile, "open_path", opened.append)
        return folder, opened

    def open(self, run_id, which):
        return gui_mod.api_run_open(self.Course(), {"id": run_id, "file": which})

    def test_an_old_run_s_students_pdf_opens_as_its_papers(self, run):
        """The fixture's run was split before 2026-12-05 (DESIGN 37.5)."""
        folder, opened = run
        assert self.open("Redo 2026-10-02", "papers") == {"opened": "papers"}
        assert opened == [str(folder / "Redo 2026-10-02 students.pdf")]

    def test_the_papers_pdf(self, run):
        folder, opened = run
        (folder / "Redo 2026-10-02 papers.pdf").write_bytes(b"%PDF")
        self.open("Redo 2026-10-02", "papers")
        assert opened == [str(folder / "Redo 2026-10-02 papers.pdf")]

    def test_the_old_word_is_refused(self, run):
        with pytest.raises(gui_mod.GuiError, match="not something a run"):
            self.open("Redo 2026-10-02", "students")

    def test_the_folder(self, run):
        folder, opened = run
        self.open("Redo 2026-10-02", "folder")
        assert opened == [str(folder)]

    def test_a_pdf_the_run_does_not_have(self, run):
        with pytest.raises(gui_mod.GuiError, match="no keys PDF"):
            self.open("Redo 2026-10-02", "keys")

    def test_a_run_the_record_does_not_have(self, run):
        with pytest.raises(gui_mod.GuiError, match="no run called"):
            self.open("Elsewhere", "papers")

    def test_anything_else_is_refused_before_the_record_is_read(self, run):
        with pytest.raises(gui_mod.GuiError, match="not something a run"):
            self.open("Redo 2026-10-02", "C:/Windows/notepad.exe")

    def test_sys_is_imported(self):
        """The whole fault, once: `sys.platform` on a module that never
        imported `sys`. A NameError here reaches the browser as "failed to
        fetch", because the handler dies before writing anything."""
        assert gui_mod.sys is sys


class TestAnUnexpectedFaultStillAnswers:
    """A handler that raises something unplanned used to kill the
    connection, and the browser could only say the fetch failed -- which is
    the least useful thing it could say and is what hid a missing import.
    """

    @pytest.fixture
    def running(self, tmp_path, monkeypatch, bank_dir):
        monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path))
        course_mod.init("P", bank=str(bank_dir), adopt=None)
        httpd, url, token = gui_mod.serve("P", port=0, open_browser=False,
                                          forever=False)
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        yield url, token
        httpd.shutdown()
        httpd.server_close()

    def _post(self, url, token, path, body=None):
        req = urllib.request.Request(
            url.rstrip("/") + path,
            data=json.dumps(body or {}).encode(),
            headers={"Content-Type": "application/json",
                     gui_mod.TOKEN_HEADER: token})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as exc:
            return exc.code, json.loads(exc.read())

    def test_it_returns_a_message_rather_than_closing(self, running,
                                                      monkeypatch):
        url, token = running

        def explode(_course, _body):
            raise ZeroDivisionError("something nobody planned for")

        monkeypatch.setitem(gui_mod.ROUTES, "/api/run/open", explode)
        status, payload = self._post(url, token, "/api/run/open")
        assert status == 500
        assert "ZeroDivisionError" in payload["error"]
        assert "nobody planned for" in payload["error"]

    def test_a_rule_saying_no_is_still_a_400(self, running):
        """Broadening the catch must not turn every refusal into a crash."""
        url, token = running
        status, payload = self._post(url, token, "/api/run/open",
                                     {"id": "x", "file": "C:/nowhere"})
        assert status == 400
        assert "not something a run has to open" in payload["error"]


class TestResettingTheWholeJob:
    @pytest.fixture
    def course(self, tmp_path, monkeypatch, bank_dir):
        monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path))
        course_mod.init("P", bank=str(bank_dir), adopt=None)
        return gui_mod.Course("P")

    def test_the_view_is_told_what_empty_looks_like(self, course):
        """Reset is an ordinary edit the Discard button can undo, so the
        client fills the draft with these rather than calling a second
        endpoint that writes the file behind Discard's back."""
        out = gui_mod.api_print(course, {})
        assert out["defaults"] == printjob_mod.fresh()

    def test_the_defaults_are_a_copy(self, course):
        """Handing out the module's own dict would let one request's edit
        change what every later one calls empty -- its lists included."""
        out = gui_mod.api_print(course, {})
        out["defaults"]["title"] = "mutated"
        out["defaults"]["append_for_everyone"].append("mutated")
        assert printjob_mod.DEFAULTS["title"] != "mutated"
        assert printjob_mod.DEFAULTS["append_for_everyone"] == []


class TestTheBuildReportNamesCollisions:
    """`printed_collisions` returns triples now. The CLI was updated and
    this path was not, so any build with a collision raised a ValueError
    inside the GUI -- a crash reachable only by the rare case the warning
    exists for."""

    @pytest.fixture
    def course(self, tmp_path, monkeypatch, bank_dir):
        monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path))
        course_mod.init("P", bank=str(bank_dir), adopt=None)
        return gui_mod.Course("P")

    def test_a_collision_becomes_a_sentence(self, course, monkeypatch):
        seat = seating_mod.Seat(name="Ada Lovelace", group=2, version="A")
        other = seating_mod.Seat(name="Grace Hopper", group=2, version="B")

        class Result:
            out = "out"
            run_seed = 1
            pdf = None
            recorded = 0
            record_error = ""
            theme_installed = ""
            unmatched_overrides = ()
            # Every field the view reads. A stand-in missing one
            # cannot fail the way the real result fails: it raises
            # AttributeError in a test about collisions instead of
            # saying anything about collisions.
            anonymous = False
            split, split_note = None, ""
            report = {"students": 2, "extras": 0, "skills": [], "versions": 0,
                      "keys": 0, "seeds": {}, "unseated": [],
                      "missing_fields": {},
                      "collisions": [(seat, other, "B")]}

        monkeypatch.setattr(gui_mod.printjob_mod, "write_job",
                            lambda *a, **k: "folder")
        monkeypatch.setattr(gui_mod.runner_mod, "run", lambda *a, **k: Result())
        out = gui_mod._build(course, preview=True)
        assert out["collisions"] == [
            "Ada Lovelace and Grace Hopper were both printed version B "
            "at table 2"]


class TestAPreviewWritesNothing:
    """RV-14 of the 2026-11-16 review. `api_print_preview` says "Draw and
    report, writing nothing", and `_build` began by writing the job folder's
    publication.toml whether or not it was a preview -- over the one a
    real build had left there."""

    @pytest.fixture
    def course(self, tmp_path, monkeypatch, bank_dir):
        monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path))
        course_mod.init("P", bank=str(bank_dir), adopt=None)
        from checkit_printit import printjob
        printjob.save_draft("P", {"title": "Checkpoint", "date": "2026-11-20"})
        return gui_mod.Course("P")

    def fake_run(self, seen):
        class Result:
            out = "out"
            run_seed = 1
            pdf = None
            recorded = 0
            record_error = ""
            theme_installed = ""
            unmatched_overrides = ()
            anonymous = False
            split, split_note = None, ""
            report = {"students": 0, "extras": 0, "skills": [], "versions": 0,
                      "keys": 0, "seeds": {}, "unseated": [],
                      "missing_fields": {}, "collisions": []}

        def run(path, **kw):
            seen.append((path, os.path.isfile(path)))
            return Result()
        return run

    def test_no_job_folder_is_written(self, course, tmp_path, monkeypatch):
        seen = []
        monkeypatch.setattr(gui_mod.runner_mod, "run", self.fake_run(seen))
        gui_mod._build(course, preview=True)
        # The course's own jobs folder (DESIGN 27); the old shared one
        # is never written now, so checking it would pass on nothing.
        assert not os.path.exists(printjob_mod.jobs_root("P"))
        assert not (tmp_path / "jobs").exists()
        [(path, existed)] = seen
        assert existed, "the run was still handed a publication to read"

    def test_a_build_still_writes_one(self, course, tmp_path, monkeypatch):
        seen = []
        monkeypatch.setattr(gui_mod.runner_mod, "run", self.fake_run(seen))
        gui_mod._build(course, preview=False)
        assert os.path.isdir(printjob_mod.jobs_root("P"))
        assert not (tmp_path / "jobs").exists(), "never the shared folder"


class TestThePageShowsThePrintOrder:
    """The Print tab lists students in the order they will print.

    It did not. `api_print` enumerated the roster while the build
    handed the same roster to `chart.order()`, so changing the
    seating chart changed the paper and not the page -- which reads
    exactly like a tab that has not noticed, and sent the instructor
    looking for a save that had worked all along.
    """

    def course_with(self, tmp_path, monkeypatch, seats):
        from checkit_printit import course as course_mod
        monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path))
        course_mod.init("T")
        folder = pathlib.Path(course_mod.path_for("T"))
        (folder / "roster.toml").write_text("".join(
            f'[[student]]\nname = "{n}"\nsection = "1"\n'
            f'sid = "{s}"\nskills = ["AD"]\n\n'
            for n, s in (("Ada", "1"), ("Bo", "2"), ("Cy", "3"))),
            encoding="utf-8")
        (folder / "seating.toml").write_text(
            "[[group]]\nseats = [" + ", ".join(f'"{n}"' for n in seats)
            + "]\n", encoding="utf-8")
        return gui_mod.Course("T")

    def names(self, course):
        return [s["name"] for s in gui_mod.api_print(course, {})["students"]]

    def test_the_order_is_the_charts(self, tmp_path, monkeypatch):
        course = self.course_with(tmp_path, monkeypatch, ["Cy", "Ada", "Bo"])
        assert self.names(course) == ["Cy", "Ada", "Bo"]

    def test_changing_the_chart_changes_the_page(self, tmp_path,
                                                  monkeypatch):
        """The bug, in one assertion. Both orders are legal rosters,
        so a table that ignored the chart would pass the test above
        and fail this one."""
        course = self.course_with(tmp_path, monkeypatch, ["Cy", "Ada", "Bo"])
        assert self.names(course) == ["Cy", "Ada", "Bo"]
        pathlib.Path(course.file("seating")).write_text(
            '[[group]]\nseats = ["Bo", "Cy", "Ada"]\n', encoding="utf-8")
        assert self.names(course) == ["Bo", "Cy", "Ada"]

    def test_an_unseated_student_is_last(self, tmp_path, monkeypatch):
        """What the build does, so what the page must show."""
        course = self.course_with(tmp_path, monkeypatch, ["Cy", "Ada"])
        assert self.names(course) == ["Cy", "Ada", "Bo"]

    def test_the_page_agrees_with_the_paper(self, tmp_path, monkeypatch):
        """Both asked of the same chart, through the same call. This
        is the assertion nobody had written: each side was right
        about its own thing and they were never put side by side."""
        from checkit_printit import roster as roster_mod
        from checkit_printit import seating as seating_mod
        course = self.course_with(tmp_path, monkeypatch, ["Bo", "Cy", "Ada"])
        page = self.names(course)
        chart = seating_mod.load(course.file("seating"))
        people = roster_mod.load(course.file("roster"))
        seated, unseated = chart.order(list(people.live()))
        assert page == [s.name for s in list(seated) + list(unseated)]

    def test_a_chart_that_cannot_be_read_says_so(self, tmp_path,
                                                 monkeypatch):
        """Roster order is the fallback, and it is announced. A table
        that quietly reverted would be the original bug again."""
        course = self.course_with(tmp_path, monkeypatch, ["Ada", "Ada"])
        out = gui_mod.api_print(course, {})
        assert out["seatingNote"]
        assert [s["name"] for s in out["students"]] == ["Ada", "Bo", "Cy"]


class TestTheDateOnThePaper:
    """m/d on the page, ISO in the folder."""

    def pub(self, date):
        return pub_mod.Publication(
            course="MAT 106", semester="Fall", professor="Slye",
            title="Skill Checkpoint", date=date, bank_path="")

    def test_the_page_gets_month_and_day(self):
        assert self.pub("2026-10-26").printed_title == "Skill Checkpoint 10/26"

    def test_no_leading_zeros(self):
        assert self.pub("2026-01-05").printed_title == "Skill Checkpoint 1/5"

    def test_the_folder_keeps_the_year(self):
        """`full_title` names the output folder and the `run_id` in
        the print record, and four runs are already filed under it.
        A slash is also not a character a folder may contain."""
        assert self.pub("2026-10-26").full_title == "Skill Checkpoint 2026-10-26"

    def test_a_date_that_is_not_a_date_is_left_alone(self):
        """A job may carry "Week 4". A date field is not a promise of
        a format, and mangling one is worse than printing it."""
        assert self.pub("Week 4").printed_title == "Skill Checkpoint Week 4"
        assert self.pub("").printed_title == "Skill Checkpoint"

    def test_it_is_the_short_one_that_reaches_the_document(self, bank_dir,
                                                           tmp_path):
        """Through `assemble`, because a property nothing calls is a
        property nothing prints."""
        import random
        from checkit_printit import assemble as assemble_mod
        from checkit_printit import roster as roster_mod
        from checkit_printit import seating, theme
        chart = tmp_path / "seating.toml"
        chart.write_text('[[group]]\nseats = ["Ada"]\n', encoding="utf-8")
        people = roster_mod.Roster([
            roster_mod.Student(name="Ada", section="1", skills=["AD"])])
        publication = pub_mod.Publication(
            course="T", semester="Fall", professor="N",
            title="Skill Checkpoint", date="2026-10-26", bank_path=bank_dir)
        out = str(tmp_path / "out")
        source, _ = theme.load(bank_dir)
        assemble_mod.assemble(publication, people, seating.load(str(chart)),
                              out, source, rng=random.Random(1))
        main = (pathlib.Path(out) / "main.tex").read_text(encoding="utf-8")
        assert "\\title{Skill Checkpoint 10/26}" in main
        assert "2026-10-26" not in main.split("begin{document}")[0]

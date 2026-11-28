"""The pull, lifted out of `form pull`'s click body.

What was stuck in that body was the rule, not the reporting: which skills
count as known, what counts as trouble, and the write itself. The web app's
card calls this, so there is one copy rather than two that have to agree.

Since DESIGN 23 a pull stores every response in the record, by the date
its student confirmed, as a mirror of the form -- and no longer touches the
roster.

Nothing here talks to Google. The one call that would is stubbed, which is
the only part a test can usefully fake -- everything on either side of it
is the behaviour being checked.

No real student appears here.
"""

import datetime
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from checkit_printit import course as course_mod
from checkit_printit import form as form_mod
from checkit_printit import record as record_mod
from checkit_printit import responses as responses_mod
from checkit_printit import roster as roster_mod
from checkit_printit.roster import Roster, Student

CONFIRM, CHOOSE = "111", "222"
DAY = "2026-10-02"


class FakeConn:
    items = {"confirm_date": CONFIRM, "choose_skills": CHOOSE}
    # The real Conn has these, and the print view reads `ready` to decide
    # whether to warn that the form is unreachable. A fake missing an
    # attribute the boundary has is how that warning would have shipped
    # untested -- see "a fake built from your own vocabulary".
    url = "https://script.example/exec"
    secret = "s3cret"

    @property
    def ready(self):
        return bool(self.url and self.secret)


def answer(email, when="10/2", picked=("AD",), at="2026-10-01T09:00:00Z"):
    return {
        "email": email,
        "timestamp": at,
        "answers": {
            CONFIRM: [f"I understand that I am selecting skills for {when}."],
            CHOOSE: list(picked),
        },
    }


def write_roster(space, people):
    with open(course_mod.file_in(space, "roster"), "w",
              encoding="utf-8") as f:
        f.write(roster_mod.to_toml(Roster(people), "test"))


@pytest.fixture
def course(tmp_path, monkeypatch, bank_dir):
    monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path))
    course_mod.init("P", bank=str(bank_dir), adopt=None)
    write_roster("P", [
        Student(name="Ada Lovelace", skills=[], sid="806001",
                email="ada@example.edu"),
        Student(name="Grace Hopper", skills=[], sid="806002",
                email="grace@example.edu"),
    ])
    from checkit_printit import availability as availability_mod
    availability_mod.set_assessment(course_mod.file_in("P", "availability"),
                                    name="Checkpoint", date=DAY)
    monkeypatch.setattr(form_mod, "load", lambda path: FakeConn())
    return "P"


def responding(monkeypatch, *answers):
    monkeypatch.setattr(form_mod, "call",
                        lambda conn, what: {"responses": list(answers)})


def stored(space, date=DAY):
    """{student key: skills} the record holds for one date."""
    return {k: v["skills"] for k, v in record_mod.responses_on(
        course_mod.file_in(space, "record"), date).items()}


def roster_bytes(space):
    with open(course_mod.file_in(space, "roster"), "rb") as f:
        return f.read()


class TestItRefusesBeforeItTries:
    def test_a_course_that_does_not_exist(self, tmp_path, monkeypatch):
        monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path))
        with pytest.raises(responses_mod.ResponseError, match="no course"):
            responses_mod.pull_for_course("nope")

    def test_a_course_with_no_roster(self, course, monkeypatch):
        """There is nobody to match responses to, and saying so beats
        matching nothing and reporting a clean pull."""
        os.remove(course_mod.file_in(course, "roster"))
        responding(monkeypatch)
        with pytest.raises(responses_mod.ResponseError,
                           match="nobody to match"):
            responses_mod.pull_for_course(course)


class TestTheMirror:
    def test_it_stores_what_was_chosen(self, course, monkeypatch):
        responding(monkeypatch, answer("ada@example.edu", picked=["AD", "SU"]))
        out = responses_mod.pull_for_course(course)
        assert out.written is True
        assert stored(course) == {"806001": ["AD", "SU"]}

    def test_the_roster_is_not_touched(self, course, monkeypatch):
        """The roster is the course, written by an import or by hand; what
        a student chose belongs to one date (DESIGN 23)."""
        before = roster_bytes(course)
        responding(monkeypatch, answer("ada@example.edu"),
                   answer("grace@example.edu", when="9/18"))
        responses_mod.pull_for_course(course)
        assert roster_bytes(course) == before

    def test_every_date_is_kept(self, course, monkeypatch):
        responding(monkeypatch,
                   answer("ada@example.edu", picked=["AD"]),
                   answer("ada@example.edu", when="9/18", picked=["SU"],
                          at="2026-09-15T09:00:00Z"))
        out = responses_mod.pull_for_course(course)
        assert stored(course) == {"806001": ["AD"]}
        assert stored(course, "2026-09-18") == {"806001": ["SU"]}
        assert out.dates == [(DAY, 1), ("2026-09-18", 1)]

    def test_an_answer_deleted_from_the_form_leaves_the_record(
            self, course, monkeypatch):
        """A mirror, not an accumulation: an answer lingering after its
        response was deleted would be a wrong paper."""
        responding(monkeypatch, answer("ada@example.edu"),
                   answer("grace@example.edu", picked=["SU"]))
        responses_mod.pull_for_course(course)
        responding(monkeypatch, answer("ada@example.edu"))
        responses_mod.pull_for_course(course)
        assert stored(course) == {"806001": ["AD"]}

    def test_a_later_answer_replaces_an_earlier_one(self, course, monkeypatch):
        responding(monkeypatch,
                   answer("ada@example.edu", picked=["AD"],
                          at="2026-10-01T09:00:00Z"),
                   answer("ada@example.edu", picked=["SU"],
                          at="2026-10-01T11:00:00Z"))
        out = responses_mod.pull_for_course(course)
        assert stored(course) == {"806001": ["SU"]}
        assert out.pulled.superseded == 1

    def test_answering_and_picking_nothing_is_stored(self, course,
                                                     monkeypatch):
        """Different from silence: this student did answer, for this
        date, and chose nothing."""
        responding(monkeypatch, answer("ada@example.edu", picked=[]))
        responses_mod.pull_for_course(course)
        assert stored(course) == {"806001": []}

    def test_the_silent_are_named(self, course, monkeypatch):
        responding(monkeypatch, answer("ada@example.edu"))
        out = responses_mod.pull_for_course(course)
        assert [s.display for s in out.pulled.silent] == ["Grace Hopper"]

    def test_a_dropped_student_is_not_silent(self, course, monkeypatch):
        write_roster(course, [
            Student(name="Ada Lovelace", skills=[], sid="806001",
                    email="ada@example.edu"),
            Student(name="Grace Hopper", skills=[], sid="806002",
                    email="grace@example.edu", dropped=True),
        ])
        responding(monkeypatch, answer("ada@example.edu"))
        out = responses_mod.pull_for_course(course)
        assert out.pulled.silent == []


class TestTheDryRun:
    def test_it_decides_everything_and_stores_nothing(self, course,
                                                      monkeypatch):
        responding(monkeypatch, answer("ada@example.edu", picked=["AD"]))
        out = responses_mod.pull_for_course(course, write=False)
        assert out.pulled.answered == 1
        assert out.written is False
        assert stored(course) == {}, "it stored anyway"

    def test_the_counts_come_off_the_outcome(self, course, monkeypatch):
        """Every number the CLI used to compute inline, so the web app does
        not derive a second version of 'how many were out of scope'."""
        responding(monkeypatch,
                   answer("ada@example.edu"),
                   answer("grace@example.edu", when="9/18"))
        out = responses_mod.pull_for_course(course, write=False)
        assert out.total == 2
        assert out.pulled.answered == 1
        assert out.pulled.out_of_scope == 1
        assert out.assessment == "Checkpoint"
        assert out.known_from_bank is True


class TestAnEmptyForm:
    """A form that suddenly holds nothing is likelier a fault than a fact,
    and mirroring it would erase every stored answer."""

    def test_it_is_refused_over_stored_answers(self, course, monkeypatch):
        responding(monkeypatch, answer("ada@example.edu"))
        responses_mod.pull_for_course(course)
        responding(monkeypatch)
        with pytest.raises(responses_mod.ResponseError, match="--force"):
            responses_mod.pull_for_course(course)
        assert stored(course) == {"806001": ["AD"]}

    def test_force_mirrors_it(self, course, monkeypatch):
        responding(monkeypatch, answer("ada@example.edu"))
        responses_mod.pull_for_course(course)
        responding(monkeypatch)
        responses_mod.pull_for_course(course, force=True)
        assert stored(course) == {}

    def test_a_new_course_with_an_empty_form_is_fine(self, course,
                                                     monkeypatch):
        """Nothing to erase, so nothing to refuse."""
        responding(monkeypatch)
        assert responses_mod.pull_for_course(course).written is True


class TestTrouble:
    """Reasons a student might not get the paper they asked for. Reported
    on every pull, and no longer a reason to store nothing: a pull keeps
    every date, so one bad response would block every pull after it."""

    def test_an_address_nobody_has_is_reported(self, course, monkeypatch):
        responding(monkeypatch, answer("someone.else@example.edu"),
                   answer("ada@example.edu"))
        out = responses_mod.pull_for_course(course)
        assert out.trouble is True
        assert out.pulled.unknown_emails == ["someone.else@example.edu"]
        assert out.written is True
        assert stored(course) == {"806001": ["AD"]}

    def test_an_answer_naming_no_real_skill_is_reported_and_kept(
            self, course, monkeypatch):
        """Kept on the row, so the build refuses that student."""
        responding(monkeypatch,
                   answer("ada@example.edu", picked=["AD", "Something else"]))
        out = responses_mod.pull_for_course(course)
        assert out.trouble is True
        assert out.pulled.unrecognised == [("ada@example.edu",
                                            "Something else")]
        held = record_mod.responses_on(course_mod.file_in(course, "record"),
                                       DAY)
        assert held["806001"] == {"skills": ["AD"],
                                  "unknown": ["Something else"]}

    def test_a_response_for_another_day_is_not_trouble(self, course,
                                                       monkeypatch):
        responding(monkeypatch,
                   answer("ada@example.edu", picked=["AD"]),
                   answer("grace@example.edu", when="9/18"))
        out = responses_mod.pull_for_course(course)
        assert out.trouble is False and out.written is True
        assert out.pulled.out_of_scope == 1


class TestAnImport:
    """`answers_on`: what a run importing one date reads."""

    def path(self, space):
        return course_mod.file_in(space, "record")

    def test_the_record_s_answers_for_the_date(self, course, monkeypatch):
        responding(monkeypatch, answer("ada@example.edu", picked=["SU"]),
                   answer("grace@example.edu", when="9/18"))
        responses_mod.pull_for_course(course)
        people = roster_mod.load(course_mod.file_in(course, "roster"))
        assert responses_mod.answers_on(self.path(course), people, DAY) \
            == {"806001": (["SU"], [])}

    def test_the_roster_s_old_answers_count_for_their_own_date(self, course):
        """Written by pulls before DESIGN 23: one more dated set."""
        people = Roster([
            Student(name="Ada Lovelace", skills=["AD"], sid="806001",
                    chose_for=datetime.date(2026, 10, 2)),
            Student(name="Grace Hopper", skills=["SU"], sid="806002",
                    chose_for=datetime.date(2026, 9, 25)),
            Student(name="Alan Turing", skills=["SU"], sid="806003"),
        ])
        assert responses_mod.answers_on(self.path(course), people, DAY) \
            == {"806001": (["AD"], [])}

    def test_the_record_wins_over_the_roster_for_one_student_and_date(
            self, course, monkeypatch):
        write_roster(course, [
            Student(name="Ada Lovelace", skills=["AD"], sid="806001",
                    email="ada@example.edu",
                    chose_for=datetime.date(2026, 10, 2)),
        ])
        responding(monkeypatch, answer("ada@example.edu", picked=["SU"]))
        responses_mod.pull_for_course(course)
        people = roster_mod.load(course_mod.file_in(course, "roster"))
        assert responses_mod.answers_on(self.path(course), people, DAY) \
            == {"806001": (["SU"], [])}

    def test_the_dates_for_the_dropdown(self, course, monkeypatch):
        write_roster(course, [
            Student(name="Ada Lovelace", skills=["AD"], sid="806001",
                    email="ada@example.edu",
                    chose_for=datetime.date(2026, 9, 11)),
            Student(name="Grace Hopper", skills=[], sid="806002",
                    email="grace@example.edu"),
        ])
        responding(monkeypatch, answer("ada@example.edu"),
                   answer("grace@example.edu"),
                   answer("grace@example.edu", when="9/18",
                          at="2026-09-15T09:00:00Z"))
        responses_mod.pull_for_course(course)
        people = roster_mod.load(course_mod.file_in(course, "roster"))
        assert responses_mod.answered_dates(self.path(course), people) == [
            (DAY, 2), ("2026-09-18", 1), ("2026-09-11", 1)]

    def test_a_course_with_no_record_creates_none_by_asking(self, course):
        """A build must not leave a database behind by asking."""
        path = self.path(course)
        assert not os.path.exists(path)
        assert responses_mod.answers_on(path, Roster([]), DAY) == {}
        assert responses_mod.answered_dates(path, Roster([])) == []
        assert not os.path.exists(path)


class TestTheRosterStillReadsItsOldDates:
    """No pull writes `chose_for` now, but rosters carry it from pulls
    before DESIGN 23, and `answers_on` reads it."""

    def test_it_round_trips_through_toml(self, tmp_path):
        people = Roster([Student(name="Ada", skills=["AD"],
                                 chose_for=datetime.date(2026, 10, 23))])
        path = tmp_path / "r.toml"
        path.write_text(roster_mod.to_toml(people, "test"), encoding="utf-8")
        assert "chose_for = 2026-10-23" in path.read_text(encoding="utf-8")
        back = list(roster_mod.load(str(path)))[0]
        assert back.chose_for == datetime.date(2026, 10, 23)

    def test_a_roster_written_before_the_field_existed_reads_as_unknown(
            self, tmp_path):
        """None, not today -- and an undated answer counts for no date."""
        path = tmp_path / "r.toml"
        path.write_text('[[student]]\nname = "Ada"\nskills = ["AD"]\n',
                        encoding="utf-8")
        student = list(roster_mod.load(str(path)))[0]
        assert student.skills == ["AD"]
        assert student.chose_for is None

    def test_an_unreadable_date_is_refused_not_ignored(self, tmp_path):
        """Absent means unknown. Unreadable would otherwise collapse into
        the same thing and hide a typo."""
        path = tmp_path / "r.toml"
        path.write_text('[[student]]\nname = "Ada"\nskills = []\n'
                        'chose_for = "last tuesday"\n', encoding="utf-8")
        with pytest.raises(roster_mod.RosterError, match="chose_for"):
            roster_mod.load(str(path))


class TestTheViewCallsTheSameThing:
    def test_the_endpoint_is_routed(self):
        from checkit_printit import gui as gui_mod
        assert gui_mod.ROUTES["/api/print/pull"] is gui_mod.api_print_pull

    def test_it_returns_the_pull_and_the_refreshed_table(self, course,
                                                         monkeypatch):
        """A pull changes the stored answers and the table underneath is
        showing them, so the view would otherwise draw the old ones until
        something else happened to reload. Every date's answers come back,
        so Import choices can be changed on screen without asking again."""
        from checkit_printit import gui as gui_mod
        responding(monkeypatch, answer("ada@example.edu", picked=["AD"]))
        out = gui_mod.api_print_pull(gui_mod.Course(course), {"write": True})
        assert out["pull"]["written"] is True
        assert out["print"]["answers"] == {
            DAY: {"806001": {"skills": ["AD"], "unknown": []}}}
        assert out["print"]["importDates"] == [{"date": DAY, "answered": 1}]

    def test_a_refusal_arrives_as_a_gui_error(self, course, monkeypatch):
        from checkit_printit import gui as gui_mod
        os.remove(course_mod.file_in(course, "roster"))
        responding(monkeypatch)
        with pytest.raises(gui_mod.GuiError, match="nobody to match"):
            gui_mod.api_print_pull(gui_mod.Course(course), {})

    def test_the_card_knows_whether_there_is_a_form(self, course):
        """It is hidden on a course that has never had one."""
        from checkit_printit import gui as gui_mod
        assert gui_mod.api_print(gui_mod.Course(course), {})["hasForm"] is False

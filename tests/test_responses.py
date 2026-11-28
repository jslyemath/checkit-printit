"""Reading the form's responses.

The Google half returns what the form holds and judges nothing, so every rule
worth getting wrong lives here and is testable without a network.
"""

import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from checkit_printit import responses as r
from checkit_printit.roster import Roster, Student

CONFIRM = "1057415225"
CHOOSE = "2133307229"
ITEMS = {"confirm_date": CONFIRM, "choose_skills": CHOOSE}
KNOWN = ("W1", "W2", "W3", "D1")


def answer(email, when, confirmed="Friday, 9/25", picked=("W1",), descr=True):
    chose = [f"{s} - I can do {s} things" if descr else s for s in picked]
    return {
        "email": email,
        "timestamp": when,
        "answers": {
            CONFIRM: [f"I understand that I am selecting skills for {confirmed}."],
            CHOOSE: list(chose),
        },
    }


def roster_of(*people):
    return Roster([
        Student(name=n, skills=[], sid=sid, email=e, emails=list(extra))
        for n, sid, e, extra in people
    ])


ADA = ("Ada L", "806001", "ada@example.edu", [])
BOB = ("Bo M", "806002", "bo@example.edu", ["bo.m@other.example.edu"])


class TestTheConfirmedDate:
    def test_it_is_read_out_of_the_student_s_own_answer(self):
        assert r.confirmed_date(
            ["I understand that I am selecting skills for Friday, 9/25."]
        ) == (9, 25)

    def test_a_bare_string_works_as_well_as_a_list(self):
        assert r.confirmed_date("for Monday, 12/1.") == (12, 1)

    def test_nothing_ticked_is_no_date(self):
        assert r.confirmed_date([]) is None
        assert r.confirmed_date(None) is None

    def test_an_answer_with_no_date_in_it_is_no_date(self):
        assert r.confirmed_date(["I understand."]) is None


class TestTheYear:
    """The form says "9/25"; the year is the one nearest the moment the
    response was sent (DESIGN 23)."""

    def at(self, text):
        import datetime
        return datetime.datetime.fromisoformat(text)

    def test_the_ordinary_case(self):
        import datetime
        assert r.dated((9, 25), self.at("2026-09-20T10:00:00")) \
            == datetime.date(2026, 9, 25)

    def test_december_answering_for_january_is_next_year(self):
        import datetime
        assert r.dated((1, 8), self.at("2026-12-18T10:00:00")) \
            == datetime.date(2027, 1, 8)

    def test_january_answering_for_december_is_last_year(self):
        """Late, but still placed on the day it names."""
        import datetime
        assert r.dated((12, 18), self.at("2027-01-03T10:00:00")) \
            == datetime.date(2026, 12, 18)

    def test_a_day_no_year_has_is_no_date(self):
        assert r.dated((2, 30), self.at("2026-02-20T10:00:00")) is None
        assert r.dated((13, 1), self.at("2026-02-20T10:00:00")) is None


class TestEveryDate:
    """A pull keeps every date, one answer per student and date."""

    def all(self, rows, roster=None):
        return r.collect_all(rows, roster or roster_of(ADA, BOB), ITEMS, KNOWN)

    def test_each_date_is_kept(self):
        out = self.all([
            answer("ada@example.edu", "2026-09-20T10:00:00",
                   confirmed="Friday, 9/25", picked=("W1",)),
            answer("ada@example.edu", "2026-09-14T10:00:00",
                   confirmed="Friday, 9/18", picked=("W2",))])
        assert {k: v["skills"] for k, v in out.rows.items()} == {
            ("806001", "2026-09-25"): ["W1"],
            ("806001", "2026-09-18"): ["W2"]}
        assert out.dates() == [("2026-09-25", 1), ("2026-09-18", 1)]

    def test_a_response_that_ticked_nothing_is_counted_not_placed(self):
        row = answer("ada@example.edu", "2026-09-20T10:00:00")
        row["answers"][CONFIRM] = []
        out = self.all([row])
        assert out.rows == {} and out.unconfirmed == 1

    def test_the_confirmation_is_found_by_id_not_position(self):
        """`getItems(CHECKBOX)[1]` is how the old script did it, and one
        inserted header retargeted every write."""
        row = answer("ada@example.edu", "2026-09-20T10:00:00")
        row["answers"] = {"9999": row["answers"][CONFIRM]}
        out = self.all([row])
        assert out.rows == {} and out.unconfirmed == 1

    def test_the_latest_for_a_student_and_date_wins(self):
        out = self.all([
            answer("ada@example.edu", "2026-09-20T09:00:00", picked=("W1",)),
            answer("ada@example.edu", "2026-09-20T17:00:00", picked=("W2",))])
        assert out.rows[("806001", "2026-09-25")]["skills"] == ["W2"]
        assert out.superseded["2026-09-25"] == 1

    def test_order_in_the_list_does_not_decide_it(self):
        """A test that passed by luck once before, because the input happened
        to be sorted."""
        out = self.all([
            answer("ada@example.edu", "2026-09-20T17:00:00", picked=("W2",)),
            answer("ada@example.edu", "2026-09-20T09:00:00", picked=("W1",))])
        assert out.rows[("806001", "2026-09-25")]["skills"] == ["W2"]

    def test_two_addresses_of_one_student_are_one_answer(self):
        """The latest won per *address* before, so a student who answered
        once from each of two addresses counted twice."""
        out = self.all([
            answer("bo@example.edu", "2026-09-20T09:00:00", picked=("W1",)),
            answer("bo.m@other.example.edu", "2026-09-20T17:00:00",
                   picked=("W2",))])
        assert list(out.rows) == [("806002", "2026-09-25")]
        assert out.rows[("806002", "2026-09-25")]["skills"] == ["W2"]

    def test_addresses_differing_only_in_case_are_one_student(self):
        out = self.all([
            answer("ADA@example.edu", "2026-09-20T09:00:00", picked=("W1",)),
            answer("ada@example.edu", "2026-09-20T17:00:00", picked=("W2",))])
        assert len(out.rows) == 1

    def test_an_option_naming_no_skill_is_kept_on_the_row(self):
        """Stored beside the skills it did name, so the build can refuse
        that student rather than print a paper short of one."""
        row = answer("ada@example.edu", "2026-09-20T09:00:00")
        row["answers"][CHOOSE] = ["W1 - a", "ZZ9 - retired last year"]
        got = self.all([row]).rows[("806001", "2026-09-25")]
        assert got["skills"] == ["W1"]
        assert got["unknown"] == ["ZZ9 - retired last year"]

    def test_no_address_is_in_what_is_stored(self):
        """The key joins; nothing needs the address after the match. The
        columns are the ones `pull_for_course` hands the record."""
        out = self.all([answer("ada@example.edu", "2026-09-20T09:00:00")])
        row = next(iter(out.rows.values()))
        stored = {k: row[k] for k in ("sid", "date", "skills", "unknown",
                                      "submitted")}
        assert "ada@example.edu" not in repr(stored)

    def test_an_unreadable_timestamp_is_a_sentence(self):
        with pytest.raises(r.ResponseError, match="unreadable timestamp"):
            self.all([answer("ada@example.edu", "not a date")])


class TestRecoveringTheSlug:
    def test_the_option_text_gives_back_the_slug(self):
        assert r.slug_of("W1 - I can convert numerals", KNOWN) == "W1"

    def test_a_description_containing_a_dash_does_not_confuse_it(self):
        assert r.slug_of("W2 - add base-b numbers - carefully", KNOWN) == "W2"

    def test_a_skill_with_no_description_still_works(self):
        assert r.slug_of("D1", KNOWN) == "D1"

    def test_an_unknown_slug_is_refused_rather_than_guessed(self):
        """A retired or renamed skill must not ride into a print run."""
        assert r.slug_of("ZZ9 - something else", KNOWN) == ""


class TestCollecting:
    def one(self, rows, roster=None, date="2026-09-25"):
        return r.collect(rows, roster or roster_of(ADA, BOB), ITEMS, date,
                         KNOWN)

    def test_a_student_is_matched_by_email_and_their_choices_recorded(self):
        out = self.one([answer("ada@example.edu", "2026-09-20T09:00:00",
                               picked=("W1", "W3"))])
        assert out.chosen == {"806001": ["W1", "W3"]}
        assert out.answered == 1

    def test_a_secondary_address_matches_too(self):
        """One real student appears under two addresses in two same-day
        exports, and the form only ever sees one of them."""
        out = self.one([answer("bo.m@other.example.edu",
                               "2026-09-20T09:00:00", picked=("W2",))])
        assert out.chosen == {"806002": ["W2"]}

    def test_an_address_nobody_on_the_roster_has_is_reported(self):
        out = self.one([answer("ghost@example.edu", "2026-09-20T09:00:00")])
        assert out.unknown_emails == ["ghost@example.edu"]
        assert out.chosen == {}

    def test_everyone_who_did_not_answer_is_listed(self):
        out = self.one([answer("ada@example.edu", "2026-09-20T09:00:00")])
        assert [s.sid for s in out.silent] == ["806002"]

    def test_a_dropped_student_is_not_counted_as_silent(self):
        people = roster_of(ADA, BOB)
        people.students[1].dropped = True
        out = self.one([answer("ada@example.edu", "2026-09-20T09:00:00")],
                       roster=people)
        assert out.silent == []

    def test_an_unrecognised_option_is_reported_not_dropped(self):
        row = answer("ada@example.edu", "2026-09-20T09:00:00")
        row["answers"][CHOOSE] = ["ZZ9 - retired last year"]
        out = self.one([row])
        assert out.unrecognised == [("ada@example.edu", "ZZ9 - retired last year")]
        assert out.chosen == {"806001": []}

    def test_a_duplicate_pick_is_recorded_once(self):
        row = answer("ada@example.edu", "2026-09-20T09:00:00")
        row["answers"][CHOOSE] = ["W1 - a", "W1 - a"]
        out = self.one([row])
        assert out.chosen == {"806001": ["W1"]}

    def test_the_counts_add_up(self):
        rows = [
            answer("ada@example.edu", "2026-09-20T09:00:00"),
            answer("ada@example.edu", "2026-09-20T10:00:00"),
            answer("bo@example.edu", "2026-09-20T09:00:00",
                   confirmed="Friday, 9/18"),
        ]
        rows.append(answer("x@y", "2026-09-20T09:00:00"))
        rows[-1]["answers"][CONFIRM] = []
        out = self.one(rows)
        assert out.superseded == 1
        assert out.out_of_scope == 1
        assert out.unconfirmed == 1

    def test_not_knowing_which_item_is_which_says_what_to_run(self):
        with pytest.raises(r.ResponseError, match="form map"):
            r.collect([], roster_of(ADA), {}, "2026-09-25", KNOWN)


class TestTheRefusalNamesBothFrontEnds:
    def test_an_unset_date_points_at_the_tab_as_well_as_the_cli(self):
        """`responses.summary` is reached from the Pull button and from
        the command, and it used to name only `skills set --date` --
        sending somebody who is looking at a Skills tab with a date field
        on it away to a terminal."""
        import pytest
        from checkit_printit import responses as responses_mod
        with pytest.raises(responses_mod.ResponseError) as caught:
            responses_mod.summary(responses_mod.Collected(), [], None)
        said = str(caught.value)
        assert "Skills tab" in said
        assert "skills set --date" in said

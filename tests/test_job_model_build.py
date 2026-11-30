"""DESIGN 23's job model, reaching paper.

`test_printjob.py` checks the draft and the run file; this checks what a
build of them prints: whose answers count, exclusions, spare rows, the
version count, and that a run written in the old shape still prints what
it did. Every student here is invented.
"""

import datetime
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from checkit_printit import assemble as assemble_mod
from checkit_printit import course as course_mod
from checkit_printit import printjob
from checkit_printit import publication as pub_mod
from checkit_printit import runner as runner_mod
from checkit_printit.roster import Roster, Student
from checkit_printit import roster as roster_mod

RUN_DATE = "2026-10-02"
DAY = datetime.date(2026, 10, 2)
LAST_WEEK = datetime.date(2026, 9, 25)


def _write(path, text):
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


@pytest.fixture
def course(tmp_path, monkeypatch, bank_dir):
    """Four students at one table, versions A to D, seat letters A B C D.

    - Ada answered for the run's date;
    - Grace answered for last week's;
    - Alan answered with no date recorded (from before dates were);
    - Kath did not answer.
    """
    monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path))
    course_mod.init("T", bank=str(bank_dir), adopt=None)
    folder = os.path.join(str(tmp_path), "courses", "T")
    _write(os.path.join(folder, "roster.toml"), roster_mod.to_toml(Roster([
        Student(name="Ada Lovelace", skills=["SU"], sid="806001",
                chose_for=DAY),
        Student(name="Grace Hopper", skills=["SU"], sid="806002",
                chose_for=LAST_WEEK),
        Student(name="Alan Turing", skills=["SU"], sid="806003"),
        Student(name="Kath Johnson", skills=[], sid="806004"),
    ]), "test"))
    _write(os.path.join(folder, "seating.toml"), "\n".join([
        'versions = ["A", "B", "C", "D"]', "", "[[group]]",
        'seats = ["Ada Lovelace", "Grace Hopper", "Alan Turing", '
        '"Kath Johnson"]', ""]))
    return tmp_path


def build(tmp, **draft_kw):
    """Through the app's own path: a draft, `write_job`, `runner.run`."""
    draft = dict(printjob.load_draft("T"))
    draft.update(title="T", date=RUN_DATE)
    draft.update(**draft_kw)
    folder = printjob.write_job("T", draft, course_name="MAT 106",
                                root=str(tmp / "jobs"))
    return run(tmp, os.path.join(folder, "publication.toml"))


def run(tmp, path):
    # `install_theme=False`: the bank fixture is session-scoped, and a
    # build that installs the theme into it changes it for later tests.
    return runner_mod.run(path, out=str(tmp / "out"), do_compile=False,
                          install_theme=False, seed=7)


def papers(result):
    """{name: [slugs]} and {name: version}, from what the build decided."""
    handouts = result.report["handouts"]
    return ({h["name"]: [slug for slug, _ in h["papers"]] for h in handouts},
            {h["name"]: h["version"] for h in handouts})


class TestNoSeatingChart:
    def test_the_build_says_to_make_one(self, course):
        """Demo had none, and the build said `[Errno 2] No such file`. A
        refusal, not one version for all: neighbours on one version is a
        printed paper nobody can take back."""
        os.remove(os.path.join(str(course), "courses", "T", "seating.toml"))
        with pytest.raises(runner_mod.BuildError,
                           match="no seating chart yet.*Seating tab") as caught:
            build(course, import_from="", append_for_everyone=["AD"])
        assert "Errno" not in str(caught.value)


class TestWhoseAnswersCount:
    def test_none_prints_add_for_everyone_and_nobody_s_choices(self, course):
        skills, _ = papers(build(course, import_from="",
                                 append_for_everyone=["AD"]))
        assert set(map(tuple, skills.values())) == {("AD",)}

    def test_an_override_still_applies_under_none(self, course):
        """The table's editor works whatever the import says."""
        skills, _ = papers(build(course, import_from="",
                                 append_for_everyone=["AD"],
                                 overrides={"806004": ["SU"]}))
        assert skills["Kath Johnson"] == ["AD", "SU"], "bank order"
        assert skills["Ada Lovelace"] == ["AD"]

    def test_a_date_counts_that_date_s_answers_and_no_other(self, course):
        """His ruling: an answer for another day is simply not an answer.
        Nor is one with no date: it is not provably for this one, and an
        old choice read as a current one is the 10/16 failure."""
        skills, _ = papers(build(course, import_from=RUN_DATE,
                                 default_when_missing=["AD"]))
        assert skills["Ada Lovelace"] == ["SU"]
        assert skills["Grace Hopper"] == ["AD"], "last week's is no answer"
        assert skills["Alan Turing"] == ["AD"], "an undated one is none"
        assert skills["Kath Johnson"] == ["AD"]

    def test_the_record_s_answers_reach_paper(self, course):
        """A pull stores answers in the record; the build reads them."""
        from checkit_printit import record as record_mod
        record_mod.replace_responses(
            course_mod.file_in("T", "record"),
            [{"sid": "806004", "date": RUN_DATE, "skills": ["AD", "SU"],
              "unknown": [], "submitted": "2026-10-01T09:00:00"}])
        skills, _ = papers(build(course, import_from=RUN_DATE))
        assert skills["Kath Johnson"] == ["AD", "SU"]

    def test_an_answer_naming_no_skill_stops_the_build(self, course):
        """Better than a paper quietly short of what was asked for."""
        from checkit_printit import record as record_mod
        record_mod.replace_responses(
            course_mod.file_in("T", "record"),
            [{"sid": "806004", "date": RUN_DATE, "skills": ["AD"],
              "unknown": ["ZZ9 - retired"], "submitted": "2026-10-01T09:00"}])
        with pytest.raises(runner_mod.BuildError,
                           match="Kath Johnson: 'ZZ9 - retired'"):
            build(course, import_from=RUN_DATE)

    def test_an_override_for_that_student_is_the_fix(self, course):
        from checkit_printit import record as record_mod
        record_mod.replace_responses(
            course_mod.file_in("T", "record"),
            [{"sid": "806004", "date": RUN_DATE, "skills": ["AD"],
              "unknown": ["ZZ9 - retired"], "submitted": "2026-10-01T09:00"}])
        skills, _ = papers(build(course, import_from=RUN_DATE,
                                 overrides={"806004": ["SU"]}))
        assert skills["Kath Johnson"] == ["SU"]

    def test_a_student_not_in_the_run_does_not_stop_it(self, course):
        from checkit_printit import record as record_mod
        record_mod.replace_responses(
            course_mod.file_in("T", "record"),
            [{"sid": "806004", "date": RUN_DATE, "skills": ["AD"],
              "unknown": ["ZZ9 - retired"], "submitted": "2026-10-01T09:00"}])
        skills, _ = papers(build(course, import_from=RUN_DATE,
                                 who="these", only=["806001"]))
        assert list(skills) == ["Ada Lovelace"]

    def test_an_old_run_reads_every_choice_whatever_its_date(self, course):
        """A publication from before `import_from` (principle 9)."""
        draft = dict(printjob.load_draft("T"), title="T", date=RUN_DATE,
                     import_from=RUN_DATE)
        folder = printjob.write_job("T", draft, course_name="MAT 106",
                                    root=str(course / "jobs"))
        path = os.path.join(folder, "publication.toml")
        text = open(path, encoding="utf-8").read()
        line = f'import_from = "{RUN_DATE}"\n'
        assert text.count(line) == 1
        _write(path, text.replace(line, ""))
        skills, _ = papers(run(course, path))
        assert skills["Grace Hopper"] == ["SU"]


class TestAStudentWithNothing:
    """Not every student needs a skill for a print job (his point,
    2026-11-27). One with none gets no paper and is no handout -- not a
    refusal, and not an empty entry in the record or the count."""

    def test_the_build_goes_ahead_and_prints_only_the_others(self, course):
        result = build(course, import_from="", overrides={"806002": ["AD"]})
        skills, _ = papers(result)
        assert skills == {"Grace Hopper": ["AD"]}
        assert result.report["students"] == 1


class TestExclusions:
    def test_it_takes_one_skill_off_one_paper(self, course):
        skills, _ = papers(build(course, import_from="",
                                 append_for_everyone=["AD", "SU"],
                                 exclude={"806002": ["SU"]}))
        assert skills["Grace Hopper"] == ["AD"]
        assert skills["Ada Lovelace"] == ["AD", "SU"]

    def test_it_does_not_remove_the_student_s_own_choice(self, course):
        """It is about Add for everyone, not about what they asked for."""
        skills, _ = papers(build(course, import_from=RUN_DATE,
                                 append_for_everyone=["SU"],
                                 exclude={"806001": ["SU"]}))
        assert skills["Ada Lovelace"] == ["SU"]

    def test_one_for_nobody_is_reported(self, course):
        result = build(course, import_from="", append_for_everyone=["AD"],
                       exclude={"999999": ["AD"]})
        assert "999999" in result.unmatched_overrides


class TestSpares:
    def test_they_print_after_the_students(self, course):
        result = build(course, import_from="", append_for_everyone=["AD"],
                       spares=[printjob.spare(), printjob.spare(),
                               printjob.spare(on=False)])
        assert result.report["extras"] == 2, "the unticked row is not in it"

    def _spares(self, **pub_kw):
        """`build_spares` alone, so each paper can be read."""
        pub = pub_mod.Publication(**pub_kw)
        seeds = {(v, s): 400 + i for i, (v, s) in enumerate(
            (v, s) for v in "ABCD" for s in ("AD", "SU"))}
        import random
        return assemble_mod.build_spares(pub, seeds, ["A", "B", "C", "D"],
                                         random.Random(1), order=["AD", "SU"])

    def test_one_with_no_skills_is_a_student_who_did_not_answer(self):
        out = self._spares(spares=(pub_mod.Spare(),),
                           import_from=RUN_DATE,
                           default_when_missing=("SU",),
                           append_for_everyone=("AD",))
        assert [s for s, _ in out[0].versions] == ["AD", "SU"], "bank order"

    def test_its_own_skills_and_exclusions(self):
        out = self._spares(spares=(pub_mod.Spare(skills=("SU",),
                                                 exclude=("AD",)),),
                           import_from="", append_for_everyone=("AD",))
        assert [s for s, _ in out[0].versions] == ["SU"]

    def test_a_named_version_is_used_and_drawn_ones_differ(self):
        out = self._spares(spares=(pub_mod.Spare(skills=("SU",), version="B"),
                                   pub_mod.Spare(skills=("SU",)),
                                   pub_mod.Spare(skills=("SU",)),
                                   pub_mod.Spare(skills=("SU",))),
                           import_from="")
        assert out[0].version == "B"
        drawn = [h.version for h in out[1:]]
        assert len(set(drawn)) == 3, "three drawn spares, three versions"

    def test_one_with_nothing_on_it_is_refused(self):
        with pytest.raises(assemble_mod.AssemblyError, match="spare 1 has no"):
            self._spares(spares=(pub_mod.Spare(),), import_from="")

    def test_a_spare_naming_a_letter_draws_it(self, course):
        """Like a move: past the run's letters, it still gets seeds."""
        result = build(course, import_from="", append_for_everyone=["AD"],
                       version_count=2,
                       spares=[printjob.spare(version="D")])
        assert ("D", "AD") in result.report["seeds"]


class TestABankOrderStack:
    """DESIGN 28: a paper's skills print in the order of bank.xml.

    They used to print in the order they were collected: a student's own
    skills, then each Add-for-everyone skill on the end. So R1 and R2,
    added for everyone, came after whatever the student chose. The bank
    fixture's order is AD, then SU.
    """

    def stack(self, course, name):
        """The skills of one student's block in `main.tex`, in print order.

        Read from the file the build wrote, not from the report, because
        the file is what prints.
        """
        import glob
        import re
        [main] = glob.glob(os.path.join(str(course), "out", "**", "main.tex"),
                           recursive=True)
        with open(main, encoding="utf-8") as f:
            text = f.read()
        block = text.split("\\setname{" + name + "}")[1].split(
            "\\preparefornextstudent")[0]
        return [ref.split("/")[0]
                for ref in re.findall(r"\\skillpage\{([^}]+)\}", block)]

    def test_add_for_everyone_takes_its_place_in_the_bank(self, course):
        """The case he saw: the student's own skill, then one for all."""
        skills, _ = papers(build(course, import_from=RUN_DATE,
                                 append_for_everyone=["AD"]))
        assert skills["Ada Lovelace"] == ["AD", "SU"]
        assert self.stack(course, "Ada Lovelace") == ["AD", "SU"]

    def test_a_student_s_own_order_does_not_count(self, course):
        """An override written SU, AD still prints AD, SU."""
        skills, _ = papers(build(course, import_from="",
                                 overrides={"806004": ["SU", "AD"]}))
        assert skills["Kath Johnson"] == ["AD", "SU"]
        assert self.stack(course, "Kath Johnson") == ["AD", "SU"]

    def test_a_spare_too(self):
        pub = pub_mod.Publication(spares=(pub_mod.Spare(skills=("SU", "AD")),),
                                  import_from="")
        seeds = {(v, s): 400 + i for i, (v, s) in enumerate(
            (v, s) for v in "AB" for s in ("AD", "SU"))}
        import random
        [out] = assemble_mod.build_spares(pub, seeds, ["A", "B"],
                                          random.Random(1),
                                          order=["AD", "SU"])
        assert [s for s, _ in out.versions] == ["AD", "SU"]

    def test_the_order_must_be_given(self):
        """Required, so a new caller cannot quietly get the old order."""
        with pytest.raises(TypeError, match="order"):
            assemble_mod.build_handouts(Roster([]), None,
                                        pub_mod.Publication(), {})
        with pytest.raises(TypeError, match="order"):
            assemble_mod.build_spares(pub_mod.Publication(), {}, ["A"], None)


class TestTheVersionCount:
    def test_below_the_chart_s_count_seat_letters_wrap(self, course):
        """His ruling: A B C D with 2 is A B A B."""
        _, versions = papers(build(course, import_from="",
                                   append_for_everyone=["AD"],
                                   version_count=2))
        assert [versions[n] for n in ("Ada Lovelace", "Grace Hopper",
                                      "Alan Turing", "Kath Johnson")] \
            == ["A", "B", "A", "B"]

    def test_only_those_letters_are_drawn(self, course):
        result = build(course, import_from="", append_for_everyone=["AD"],
                       version_count=2)
        assert {v for v, _ in result.report["seeds"]} == {"A", "B"}

    def test_zero_and_above_leave_the_seats_alone(self, course):
        for count in (0, 4, 6):
            _, versions = papers(build(course, import_from="",
                                       append_for_everyone=["AD"],
                                       version_count=count))
            assert versions["Kath Johnson"] == "D", count

    def test_a_move_still_beats_the_wrap(self, course):
        _, versions = papers(build(course, import_from="",
                                   append_for_everyone=["AD"],
                                   version_count=2,
                                   versions={"806003": "C"}))
        assert versions["Alan Turing"] == "C"

    def test_neighbours_the_wrap_puts_together_are_reported(self, course):
        """A table whose seats are pinned A and C: with two versions, C
        wraps to A, beside the A."""
        seats = os.path.join(str(course), "courses", "T", "seating.toml")
        _write(seats, "\n".join([
            'versions = ["A", "B", "C"]', "", "[[group]]",
            'seats = [{name = "Ada Lovelace", version = "A"}, '
            '{name = "Grace Hopper", version = "C"}]', "", "[[group]]",
            'seats = ["Alan Turing"]', "", "[[group]]",
            'seats = ["Kath Johnson"]', ""]))
        result = build(course, import_from="", append_for_everyone=["AD"],
                       version_count=2)
        assert [(a.name, b.name, v) for a, b, v
                in result.report["collisions"]] \
            == [("Ada Lovelace", "Grace Hopper", "A")]


class TestAnOldRunReplaysAsItBuilt:
    """`simply_print` and `[[extras]]`, as the app wrote them before."""

    OLD = "\n".join([
        "[course]", 'name = "MAT 106"', 'folder = "T"', 'title = "T"',
        f'date = "{RUN_DATE}"', "",
        "[selection]", 'simply_print = ["AD"]', "",
        "[[extras]]", 'skill = "SU"', "copies = 2", ""])

    def test_everyone_gets_the_list_and_the_extras_are_one_skill(self,
                                                                 course):
        path = os.path.join(str(course), "old.toml")
        _write(path, self.OLD)
        result = run(course, path)
        skills, _ = papers(result)
        assert set(map(tuple, skills.values())) == {("AD",)}
        assert result.report["extras"] == 2

    def test_no_spares_means_the_draw_is_not_touched(self, monkeypatch,
                                                     course):
        """An old run's seeds are its record, so the spare code must not
        consume the random stream of a run that has no spares."""
        def refuse(*_a, **_k):
            raise AssertionError("build_spares ran for a run with none")
        monkeypatch.setattr(assemble_mod, "build_spares", refuse)
        path = os.path.join(str(course), "old.toml")
        _write(path, self.OLD)
        run(course, path)


class TestTheRunFileRefusesContradictions:
    def load(self, course, selection):
        path = os.path.join(str(course), "p.toml")
        _write(path, "\n".join(["[course]", 'folder = "T"', "",
                                "[selection]", *selection, ""]))
        return pub_mod.load(path)

    def test_both_ways_of_saying_where_skills_come_from(self, course):
        with pytest.raises(pub_mod.PublicationError, match="both import_from"):
            self.load(course, ['import_from = ""', 'simply_print = ["AD"]'])

    def test_a_default_under_none(self, course):
        with pytest.raises(pub_mod.PublicationError, match="nobody has one"):
            self.load(course, ['import_from = ""',
                               'default_when_missing = ["AD"]'])

    def test_absent_is_not_empty(self, course):
        assert self.load(course, []).import_from is None
        assert self.load(course, ['import_from = ""']).import_from == ""

    def test_a_spare_version_that_is_not_a_letter(self, course):
        path = os.path.join(str(course), "p.toml")
        _write(path, '[course]\nfolder = "T"\n[[spare]]\nversion = "AB"\n')
        with pytest.raises(pub_mod.PublicationError, match="spare 1"):
            pub_mod.load(path)

    def test_a_negative_version_count(self, course):
        path = os.path.join(str(course), "p.toml")
        _write(path, '[course]\nfolder = "T"\n[print]\nversion_count = -1\n')
        with pytest.raises(pub_mod.PublicationError, match="version_count"):
            pub_mod.load(path)

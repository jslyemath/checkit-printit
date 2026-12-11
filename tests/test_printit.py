"""Tests for checkit-printit.

Weighted toward the things that would be wrong *silently*: a version handed to
two neighbours, a key that does not match the handouts, an output folder that
only compiles because the bank happened to be next to it.
"""

import os
import re
import random
import shutil
import subprocess
import sys

import pytest

from checkit_printit import assemble as assemble_mod
from checkit_printit import manifest as manifest_mod
import checkit_printit.__main__ as main_mod
from checkit_printit import compile as compile_mod
from checkit_printit import publication as pub_mod
from checkit_printit import roster as roster_mod
from checkit_printit import seating, spatext, theme
from checkit_printit.bank import Bank, BankError, FIRST_PRINTABLE_SEED
from checkit_printit.jinja import make_env


# ---------------------------------------------------------------- bank ----

class TestBank:
    def test_printable_seeds_start_above_the_published_range(self, bank_dir):
        """Seeds 50-399 are published in derived.json *with their answers*.
        Printing from there would print a quiz whose answers are a fetch away."""
        seeds = Bank(bank_dir).printable_seeds("AD")
        assert seeds, "the fixture bank generated nothing printable"
        assert min(seeds) >= FIRST_PRINTABLE_SEED

    def test_variant_labels_are_readable(self, bank_dir):
        bank = Bank(bank_dir)
        labels = {bank.variant("VR", s) for s in bank.printable_seeds("VR")}
        assert labels == {"small", "large"}

    def test_a_skill_without_variants_reports_none(self, bank_dir):
        """How every caller tells "declares none" from "declares some, and
        nobody chose": the first is a skill the question does not apply to."""
        bank = Bank(bank_dir)
        assert bank.variant_labels("AD") == []
        assert bank.variant_labels("VR") == ["large", "small"]

    def test_asking_for_a_variant_narrows_the_pool(self, bank_dir):
        bank = Bank(bank_dir)
        small = bank.seeds_with_variant("VR", "small")
        assert small
        assert all(bank.variant("VR", s) == "small" for s in small)

    def test_an_unknown_variant_says_what_exists(self, bank_dir):
        with pytest.raises(BankError, match="small"):
            Bank(bank_dir).seeds_with_variant("VR", "enormous")

    def test_a_directory_that_is_not_a_bank_says_so(self, tmp_path):
        with pytest.raises(BankError, match="bank.xml"):
            Bank(str(tmp_path))


# -------------------------------------------------------------- roster ----

class TestRoster:
    def write(self, tmp_path, body):
        p = tmp_path / "roster.toml"
        p.write_text(body, encoding="utf-8")
        return str(p)

    def test_loads_students(self, tmp_path):
        r = roster_mod.load(self.write(tmp_path, """
            [[student]]
            name = "Ada"
            skills = ["AD"]
        """))
        assert len(r) == 1
        assert r.students[0].name == "Ada"

    def test_a_nameless_student_is_refused(self, tmp_path):
        with pytest.raises(roster_mod.RosterError, match="no name"):
            roster_mod.load(self.write(tmp_path, '[[student]]\nskills = ["AD"]'))

    def test_skills_used_keeps_first_seen_order(self, tmp_path):
        """The key follows this order, so it can be checked against the stack."""
        r = roster_mod.load(self.write(tmp_path, """
            [[student]]
            name = "Ada"
            skills = ["SU", "AD"]
            [[student]]
            name = "Bo"
            skills = ["AD"]
        """))
        assert r.skills_used() == ["SU", "AD"]


class TestSelectionModes:
    def roster(self):
        return roster_mod.Roster([
            roster_mod.Student(name="Ada", skills=["AD"]),
            roster_mod.Student(name="Bo", skills=[]),
        ])

    def test_simply_print_overrides_everyone(self):
        out = roster_mod.apply_selection_modes(self.roster(), simply_print=["SU"])
        assert [s.skills for s in out] == [["SU"], ["SU"]]

    def test_default_applies_only_to_the_student_who_chose_nothing(self):
        out = roster_mod.apply_selection_modes(self.roster(), default_when_missing=["SU"])
        assert [s.skills for s in out] == [["AD"], ["SU"]]

    def test_append_adds_to_both_and_does_not_duplicate(self):
        out = roster_mod.apply_selection_modes(
            self.roster(), default_when_missing=["SU"], append_for_everyone=["AD"])
        assert [s.skills for s in out] == [["AD"], ["SU", "AD"]]

    def test_the_input_roster_is_not_mutated(self):
        original = self.roster()
        roster_mod.apply_selection_modes(original, simply_print=["SU"])
        assert original.students[0].skills == ["AD"]


# ------------------------------------------------------------- seating ----

class TestSeating:
    def write(self, tmp_path, body):
        p = tmp_path / "seating.toml"
        p.write_text(body, encoding="utf-8")
        return str(p)

    def test_versions_alternate_so_neighbours_differ(self, tmp_path):
        chart = seating.load(self.write(tmp_path, """
            [[group]]
            seats = ["A1", "A2", "A3", "A4"]
        """))
        assert [s.version for s in chart] == ["A", "B", "A", "B"]
        assert chart.collisions() == []

    def test_each_group_restarts_the_alternation(self, tmp_path):
        """Groups are tables. Two tables are not adjacent to each other, so the
        pattern restarts rather than running on."""
        chart = seating.load(self.write(tmp_path, """
            [[group]]
            seats = ["A1", "A2", "A3"]
            [[group]]
            seats = ["B1", "B2"]
        """))
        assert [s.version for s in chart] == ["A", "B", "A", "A", "B"]
        assert chart.collisions() == []

    def test_a_pinned_seat_keeps_its_version(self, tmp_path):
        chart = seating.load(self.write(tmp_path, """
            [[group]]
            seats = [{name = "A1", version = "B"}, "A2"]
        """))
        assert next(s.version for s in chart.seats if s.name == "A1") == "B"

    def test_a_pin_that_collides_is_reported_not_refused(self, tmp_path):
        """Pinning is deliberate; the operator may have a reason. Say so and
        let them decide."""
        chart = seating.load(self.write(tmp_path, """
            [[group]]
            seats = ["A1", {name = "A2", version = "A"}]
        """))
        collisions = chart.collisions()
        assert len(collisions) == 1
        assert {s.name for s in collisions[0]} == {"A1", "A2"}

    def test_one_version_is_fine_when_nobody_shares_a_table(self, tmp_path):
        """A single-student makeup has no neighbour, so demanding a second
        version would mean inventing a paper nobody receives."""
        chart = seating.load(self.write(tmp_path, """
            versions = ["A"]
            [[group]]
            seats = ["A1"]
        """))
        assert [s.version for s in chart] == ["A"]
        assert chart.collisions() == []

    def test_one_version_is_refused_where_two_people_sit_together(self, tmp_path):
        with pytest.raises(seating.SeatingError, match="table 1 seats 2"):
            seating.load(self.write(tmp_path, """
                versions = ["A"]
                [[group]]
                seats = ["A1", "A2"]
            """))

    def test_the_refusal_names_the_table_that_is_actually_crowded(self, tmp_path):
        """A lone seat comes first, so naming table 1 would send the operator
        to the wrong line of the file."""
        with pytest.raises(seating.SeatingError, match="table 2 seats 3"):
            seating.load(self.write(tmp_path, """
                versions = ["A"]
                [[group]]
                seats = ["A1"]
                [[group]]
                seats = ["B1", "B2", "B3"]
            """))

    def test_an_empty_version_list_is_refused_rather_than_defaulted(self, tmp_path):
        """Leaving the key out takes the default. Writing an empty list is a
        mistake, and quietly supplying A and B would hide it."""
        with pytest.raises(seating.SeatingError, match="versions is empty"):
            seating.load(self.write(tmp_path, """
                versions = []
                [[group]]
                seats = ["A1"]
            """))

    def test_an_unknown_pin_is_refused(self, tmp_path):
        with pytest.raises(seating.SeatingError, match="not in"):
            seating.load(self.write(tmp_path,
                '[[group]]\nseats = [{name = "A1", version = "Z"}]'))

    def test_order_puts_unseated_students_last_rather_than_dropping_them(self, tmp_path):
        chart = seating.load(self.write(tmp_path, '[[group]]\nseats = ["Bo"]'))
        r = roster_mod.Roster([
            roster_mod.Student(name="Ada", skills=[]),
            roster_mod.Student(name="Bo", skills=[]),
        ])
        ordered, unseated = chart.order(r)
        assert [s.name for s in ordered] == ["Bo"]
        assert [s.name for s in unseated] == ["Ada"]


# --------------------------------------------------------------- jinja ----

class TestJinja:
    def test_var_delimiters_are_what_the_templates_use(self):
        env = make_env()
        assert env.from_string(r"\VAR{x}!").render(x=3) == "3!"

    def test_backslashes_survive(self):
        """Jinja's autoescape is for HTML. Left on, it would mangle every
        command in the generated mathematics."""
        env = make_env()
        assert env.from_string(r"\VAR{m}").render(m=r"\frac{1}{2}") == r"\frac{1}{2}"

    def test_a_missing_key_renders_empty_and_is_recorded(self):
        """Neither raising nor silence is right: a retired block commented out
        with LaTeX % still resolves its \\VAR, so raising breaks a working
        template -- but silence is how a hole in a sentence ships."""
        seen = set()
        env = make_env(missing=seen)
        assert env.from_string(r"a\VAR{nope}b").render() == "ab"
        assert seen == {"nope"}


# -------------------------------------------------------------- manifest ----

class TestManifest:
    """A run seed repeats the draw; the manifest repeats the result. The
    difference matters the moment an input changes."""

    def build(self, bank_dir, tmp_path, name="out", publication=None,
              roster=None, run_seed=99, dry_run=False):
        publication = publication or make_publication(bank_dir)
        roster = roster or two_students()
        chart = chart_for(tmp_path, ["Ada", "Bo"])
        out = str(tmp_path / name)
        source, _ = theme.load(bank_dir)
        report = assemble_mod.assemble(
            publication, roster, chart, out, source, rng=random.Random(1),
            dry_run=dry_run, run_seed=run_seed)
        return out, report

    def test_a_build_writes_one(self, bank_dir, tmp_path):
        out, _ = self.build(bank_dir, tmp_path)
        assert os.path.isfile(os.path.join(out, manifest_mod.FILENAME))

    def test_a_preview_writes_nothing_at_all(self, bank_dir, tmp_path):
        out, _ = self.build(bank_dir, tmp_path, dry_run=True)
        assert not os.path.exists(os.path.join(out, manifest_mod.FILENAME))

    def test_every_printed_paper_is_recorded(self, bank_dir, tmp_path):
        out, report = self.build(bank_dir, tmp_path)
        raw = manifest_mod.load(out)
        recorded = {(p["skill"], p["version"]): p["seed"] for p in raw["paper"]}
        expected = {(slug, v): s for (v, slug), s in report["seeds"].items()
                    if slug in report["skills"]}
        assert recorded == expected

    def test_the_run_seed_is_recorded(self, bank_dir, tmp_path):
        out, _ = self.build(bank_dir, tmp_path, run_seed=4242)
        assert manifest_mod.load(out)["run"]["seed"] == 4242

    def test_replaying_reproduces_the_papers_under_a_different_draw(
            self, bank_dir, tmp_path):
        """The whole point: replay pins, so the lottery is irrelevant."""
        first, report = self.build(bank_dir, tmp_path, name="a")
        raw = manifest_mod.load(first)
        replayed = manifest_mod.apply(raw, make_publication(bank_dir))
        source, _ = theme.load(bank_dir)
        again = assemble_mod.assemble(
            replayed, two_students(), chart_for(tmp_path, ["Ada", "Bo"]),
            str(tmp_path / "b"), source,
            rng=random.Random(12345),      # a different lottery entirely
            run_seed=12345)
        printed = {k: v for k, v in report["seeds"].items()
                   if k[1] in report["skills"]}
        assert {k: again["seeds"][k] for k in printed} == printed

    def test_a_changed_variant_is_refused(self, bank_dir, tmp_path):
        out, _ = self.build(bank_dir, tmp_path)
        raw = manifest_mod.load(out)
        raw["paper"][0]["variant"] = "a_case_this_bank_never_had"
        refusals, _ = manifest_mod.check(
            raw, Bank(bank_dir), make_publication(bank_dir))
        assert refusals and "different paper" in refusals[0]

    def test_an_unchanged_bank_refuses_nothing(self, bank_dir, tmp_path):
        out, _ = self.build(bank_dir, tmp_path)
        refusals, _ = manifest_mod.check(
            manifest_mod.load(out), Bank(bank_dir), make_publication(bank_dir))
        assert refusals == []

    def test_a_changed_input_is_a_note_not_a_refusal(self, bank_dir, tmp_path):
        """Fixing a misspelt name must not redraw the class."""
        roster_file = tmp_path / "roster.toml"
        roster_file.write_text('[[student]]\nname = "Ada"\nskills = ["AD"]\n',
                               encoding="utf-8")
        pub = make_publication(bank_dir, roster_path=str(roster_file))
        out, _ = self.build(bank_dir, tmp_path, publication=pub)

        roster_file.write_text('[[student]]\nname = "Ada L"\nskills = ["AD"]\n',
                               encoding="utf-8")
        refusals, notes = manifest_mod.check(
            manifest_mod.load(out), Bank(bank_dir), pub)
        assert refusals == []
        assert any("roster has changed" in n for n in notes)

    def test_a_folder_without_one_says_so(self, tmp_path):
        with pytest.raises(manifest_mod.ManifestError, match="does not exist"):
            manifest_mod.load(str(tmp_path))


# ---------------------------------------------------------- publication ----

class TestPublication:
    def test_paths_resolve_relative_to_the_file(self, tmp_path, bank_dir):
        sub = tmp_path / "course"
        sub.mkdir()
        (sub / "publication.toml").write_text(
            f'[bank]\npath = {bank_dir!r}\n[roster]\npath = "roster.toml"\n',
            encoding="utf-8")
        pub = pub_mod.load(str(sub / "publication.toml"))
        assert pub.roster_path == os.path.normpath(str(sub / "roster.toml"))

    def test_mixing_the_two_pin_forms_is_refused(self, tmp_path, bank_dir):
        """One letter pinned for everything and another pinned for one skill
        is not a shorthand for anything; guessing which wins would be worse."""
        p = tmp_path / "publication.toml"
        p.write_text(f"""
[bank]
path = {bank_dir!r}
[seeds]
A = 451
[seeds.AD]
B = 452
""", encoding="utf-8")
        with pytest.raises(pub_mod.PublicationError, match="Pick one form"):
            pub_mod.load(str(p))

    def test_the_two_pin_forms_are_read_apart(self, tmp_path, bank_dir):
        p = tmp_path / "publication.toml"
        p.write_text(f"""
[bank]
path = {bank_dir!r}
[seeds.AD]
A = 451
""", encoding="utf-8")
        pub = pub_mod.load(str(p))
        assert pub.seeds == {}
        assert pub.skill_seeds == {"AD": {"A": 451}}

    def test_a_missing_bank_is_refused_up_front(self, tmp_path):
        p = tmp_path / "publication.toml"
        p.write_text('[bank]\npath = "nowhere"\n', encoding="utf-8")
        with pytest.raises(pub_mod.PublicationError, match="does not exist"):
            pub_mod.load(str(p))


# ------------------------------------------------------------ assembly ----

def make_publication(bank_dir, **kwargs):
    return pub_mod.Publication(
        course="TEST 101", semester="Fall", professor="Nobody",
        title="Checkpoint", date="2026-01-01", bank_path=bank_dir, **kwargs)


def two_students():
    return roster_mod.Roster([
        roster_mod.Student(name="Ada", section="1", skills=["AD"]),
        roster_mod.Student(name="Bo", section="1", skills=["AD", "SU"]),
    ])


def chart_for(tmp_path, names):
    p = tmp_path / "seating.toml"
    seats = ", ".join(f'"{n}"' for n in names)
    p.write_text(f"[[group]]\nseats = [{seats}]\n", encoding="utf-8")
    return seating.load(str(p))


class TestAssembly:
    def build(self, bank_dir, tmp_path, publication=None, roster=None,
              chart=None, run_id=None):
        publication = publication or make_publication(bank_dir)
        roster = roster or two_students()
        chart = chart if chart is not None else chart_for(tmp_path, ["Ada", "Bo"])
        out = str(tmp_path / "out")
        source, _ = theme.load(bank_dir)
        report = assemble_mod.assemble(publication, roster, chart, out, source,
                                       rng=random.Random(1), run_id=run_id)
        return out, report

    def test_a_dropped_student_prints_nothing(self, bank_dir, tmp_path):
        """Dropping takes a student out of the whole run.

        It used to take them out of the seating chart only, and
        `build_handouts` prints the seated *plus* everyone unseated --
        so emptying the seat moved the student into the second group
        instead of removing them. On 2026-10-23 that put a three-page
        packet, built from the previous week's choices, into a real run
        for a student who had been dropped a fortnight earlier. The
        existing guard looks for the opposite mistake (dropped but
        still seated) and passed cleanly.
        """
        people = roster_mod.Roster([
            roster_mod.Student(name="Ada", section="1", skills=["AD"]),
            roster_mod.Student(name="Bo", section="1", skills=["AD", "SU"]),
            roster_mod.Student(name="Cy", section="1", skills=["AD", "SU"],
                               dropped=True, dropped_by="instructor"),
        ])
        out, report = self.build(bank_dir, tmp_path, roster=people,
                                 chart=chart_for(tmp_path, ["Ada", "Bo"]))
        main = open(os.path.join(out, "main.tex"), encoding="utf-8").read()
        assert r"\setname{Cy}" not in main
        assert r"\setname{Ada}" in main and r"\setname{Bo}" in main

    def test_the_dropped_are_not_counted_as_unseated(self, bank_dir, tmp_path):
        """The route the bug took. An empty seat is the point of
        dropping, so "unseated" must not quietly mean "print anyway"."""
        people = roster_mod.Roster([
            roster_mod.Student(name="Ada", section="1", skills=["AD"]),
            roster_mod.Student(name="Cy", section="1", skills=["AD"],
                               dropped=True),
        ])
        _, report = self.build(bank_dir, tmp_path, roster=people,
                               chart=chart_for(tmp_path, ["Ada"]))
        assert "Cy" not in str(report.get("unseated", []))

    def test_build_handouts_drops_them_on_its_own(self, bank_dir, tmp_path):
        """Called directly, not through `assemble`.

        Both functions filter, which is a deliberate second copy -- and
        a second copy nothing exercises separately is one that rots. A
        mutation run proved that: with only one of the two filters in
        place every other test still passed, so neither was pinned down
        on its own. This pins `build_handouts`.
        """
        people = roster_mod.Roster([
            roster_mod.Student(name="Ada", section="1", skills=["AD"]),
            roster_mod.Student(name="Cy", section="1", skills=["AD", "SU"],
                               dropped=True, dropped_by="instructor"),
        ])
        source, _ = theme.load(bank_dir)
        publication = make_publication(bank_dir)
        seeds = assemble_mod.choose_seeds(
            assemble_mod.Bank(bank_dir), ["A", "B"], publication,
            random.Random(1))
        handouts, unseated = assemble_mod.build_handouts(
            people, chart_for(tmp_path, ["Ada"]), publication, seeds,
            order=assemble_mod.Bank(bank_dir).slugs())
        assert [h.name for h in handouts] == ["Ada"]
        assert [s.display for s in unseated] == []

    def test_a_dropped_students_old_skills_cannot_refuse_the_run(
            self, bank_dir, tmp_path):
        """The other half of the filter, and not a cosmetic one.

        `check_flat_pins` refuses a flat `[seeds]` pin when the run
        prints more than one skill, because one seed across several
        skills cannot mean what it says. It counts skills off the
        roster -- so a dropped student still carrying last term's
        choices adds slugs nobody is printing, and the build refuses a
        run that is perfectly valid.

        Here the live student asks for one skill, so the pin is legal;
        the dropped student's leftover second skill must not be
        counted. Found by mutation: with only `build_handouts`
        filtering, every other test still passed.
        """
        people = roster_mod.Roster([
            roster_mod.Student(name="Ada", section="1", skills=["AD"]),
            roster_mod.Student(name="Cy", section="1", skills=["SU"],
                               dropped=True, dropped_by="instructor"),
        ])
        # The fixture bank draws BUNDLE_UNTIL + 40 seeds, so printable
        # ones run 400..439. 450 is past the end and fails for an
        # unrelated reason.
        publication = make_publication(bank_dir, seeds={"A": 420})
        out, _ = self.build(bank_dir, tmp_path, publication=publication,
                            roster=people,
                            chart=chart_for(tmp_path, ["Ada"]))
        main = open(os.path.join(out, "main.tex"), encoding="utf-8").read()
        assert r"\setname{Ada}" in main
        assert r"\setname{Cy}" not in main

    def test_a_run_with_a_record_declares_its_number(self, bank_dir,
                                                     tmp_path):
        """Design 14.5/14.12. `\\setrunid` is the one line that tells
        the theme this is a printit run: it opens the page index and
        switches on the footer code. Once, because it opens a file."""
        out, _ = self.build(bank_dir, tmp_path, run_id=7)
        main = open(os.path.join(out, "main.tex"), encoding="utf-8").read()
        assert main.count(r"\setrunid") == 1
        assert r"\setrunid{7}" in main

    def test_a_run_with_no_record_declares_nothing(self, bank_dir, tmp_path):
        """No course, or --no-record, means no number -- and then the
        line is left out entirely rather than written as 0.

        A zero would name a run that was never recorded, and the
        theme would go on to print codes keyed to it. A code that
        looks readable and resolves to nothing is worse than no code:
        it is only discovered at the scanner, by which time the paper
        has been written on."""
        out, _ = self.build(bank_dir, tmp_path)
        main = open(os.path.join(out, "main.tex"), encoding="utf-8").read()
        assert r"\setrunid" not in main

    def test_every_student_block_sets_an_id(self, bank_dir, tmp_path):
        """The header draws boxes from it, and the footer code carries
        it. A block without one would print a paper that cannot be
        attributed when it comes back."""
        out, _ = self.build(bank_dir, tmp_path)
        main = open(os.path.join(out, "main.tex"), encoding="utf-8").read()
        assert main.count(r"\setname") == main.count(r"\setsid")

    def test_a_known_id_is_printed_whether_or_not_names_are(
            self, bank_dir, tmp_path):
        r"""DESIGN 45.4: Print IDs and Print names are two switches.
        Until then a run printing no names printed no ids either."""
        people = roster_mod.Roster([
            roster_mod.Student(name="Ada", section="1", skills=["AD"],
                               sid="806001"),
        ])
        out, _ = self.build(bank_dir, tmp_path, roster=people,
                            chart=chart_for(tmp_path, ["Ada"]))
        main = open(os.path.join(out, "main.tex"), encoding="utf-8").read()
        assert r"\setsid{806001}" in main

        anon = make_publication(bank_dir, names=False)
        second = tmp_path / "anon"
        second.mkdir()
        out2, _ = self.build(bank_dir, second, publication=anon,
                             roster=people,
                             chart=chart_for(second, ["Ada"]))
        main2 = open(os.path.join(out2, "main.tex"), encoding="utf-8").read()
        assert r"\setname{Blank}" in main2
        assert r"\setsid{806001}" in main2

    def test_the_theme_defines_what_main_tex_calls(self, bank_dir, tmp_path):
        r"""The two travel separately -- `printit.sty` is installed into
        a bank and may be an older copy -- so a macro emitted here and
        missing there is a build that dies at the first page. It did:
        the first real build against the live bank failed on an
        undefined `\setrunseed`."""
        out, _ = self.build(bank_dir, tmp_path, run_id=7)
        main = open(os.path.join(out, "main.tex"), encoding="utf-8").read()
        sty = open(os.path.join(out, "printit.sty"), encoding="utf-8").read()
        for macro in ("setrunid", "setsid"):
            assert "\\" + macro in main, f"main.tex never calls {macro}"
            assert "newcommand{\\" + macro + "}" in sty, \
                f"the theme beside it does not define {macro}"

    def test_every_mark_is_on_unless_asked_otherwise(self, bank_dir,
                                                     tmp_path):
        """The package line has no option, and the two students, both
        with ids on the roster, have them printed."""
        out, _ = self.build(bank_dir, tmp_path)
        main = open(os.path.join(out, "main.tex"), encoding="utf-8").read()
        assert r"\usepackage{printit}" in main
        assert r"\setsid{}" not in main.split("% ---- answer keys")[0]

    def test_turning_the_code_off_is_a_package_option(self, bank_dir,
                                                      tmp_path):
        publication = make_publication(bank_dir, codes=False)
        out, _ = self.build(bank_dir, tmp_path, publication=publication)
        main = open(os.path.join(out, "main.tex"), encoding="utf-8").read()
        assert r"\usepackage[noqrcode]{printit}" in main

    def test_turning_the_ids_off_leaves_the_code_alone(self, bank_dir,
                                                       tmp_path):
        """Separate options. Found worth stating because they used to
        live in the same two lines of `main_tex`, where a copy-paste
        would tie them together."""
        publication = make_publication(bank_dir, print_ids=False,
                                       writein_ids=False)
        out, _ = self.build(bank_dir, tmp_path, publication=publication)
        main = open(os.path.join(out, "main.tex"), encoding="utf-8").read()
        assert r"\usepackage{printit}" in main
        assert main.count(r"\setsid{}") == main.count(r"\setsid")

    def test_the_theme_knows_the_option_main_tex_writes(self, bank_dir,
                                                        tmp_path):
        """`main_tex` and `printit.sty` travel separately, so an option
        written by one and unknown to the other is a build that dies on
        the first page -- an unknown option stops the compile now."""
        out, _ = self.build(bank_dir, tmp_path)
        sty = open(os.path.join(out, "printit.sty"), encoding="utf-8").read()
        assert r"\DeclareOption{noqrcode}" in sty

    def test_write_job_records_both_options(self, bank_dir, tmp_path,
                                            monkeypatch):
        """Written by `write_job`, read back by `publication.load`.
        The two halves live in different modules, and a key spelt one
        way in one and another way in the other defaults silently back
        to true."""
        from checkit_printit import course as course_mod
        from checkit_printit import printjob, publication as pub_mod
        monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path / "home"))
        course_mod.init("P", bank=str(bank_dir), adopt=None)

        draft = dict(printjob.DEFAULTS)
        draft.update({"title": "T", "date": "2026-01-01",
                      "print_ids": False, "writein_ids": False,
                      "codes": False})
        folder = printjob.write_job("P", draft, course_name="TEST 101",
                                    root=str(tmp_path / "jobs"))
        back = pub_mod.load(os.path.join(folder, "publication.toml"))
        assert back.print_ids is False and back.writein_ids is False
        assert back.codes is False

    def test_an_older_publication_keeps_both_marks(self, bank_dir, tmp_path):
        """A publication.toml written before these existed describes a
        run that had both. Reading a missing key as False would quietly
        change what an old job reprints.

        The file is shaped like a real one -- name and folder inside
        `[course]` -- because an invented one failed in the loader and
        tested nothing.
        """
        from checkit_printit import publication as pub_mod
        path = tmp_path / "publication.toml"
        path.write_text(
            "[course]\n"
            'name  = "TEST 101"\n'
            'title = "T"\n'
            'date  = "2026-01-01"\n'
            "\n[bank]\n"
            "path = '" + str(bank_dir) + "'\n"
            "\n[print]\nkeys = true\n",
            encoding="utf-8")
        back = pub_mod.load(str(path))
        assert back.print_ids is True and back.writein_ids is True
        assert back.codes is True

    def runner_build(self, bank_dir, tmp_path, names=True, **over):
        """Through `runner.run`, which is what the `build` command
        calls -- not through `assemble`. The override lives in the
        runner, so a test that skips it tests nothing about the flags.

        `names` is not one of the overrides: only the id switches and
        `codes` got flags, because only those are a per-build decision.
        Whether a run prints names is what the job *is*, so it goes
        in the publication with the rest of the job.
        """
        from checkit_printit import runner
        pub = tmp_path / "publication.toml"
        pub.write_text(
            "[course]\n"
            'name  = "TEST 101"\n'
            'title = "T"\n'
            'date  = "2026-01-01"\n'
            "\n[bank]\n"
            "path = '" + str(bank_dir) + "'\n"
            "\n[roster]\npath = 'roster.toml'\n"
            "\n[print]\nkeys = false\n"
            f"names = {'true' if names else 'false'}\n",
            encoding="utf-8")
        (tmp_path / "roster.toml").write_text(
            '[[student]]\nname = "Ada"\nsection = "1"\n'
            'skills = ["AD"]\n', encoding="utf-8")
        out = tmp_path / ("out" + "".join(sorted(over)) + ("n" if names else ""))
        # `install_theme=False`: `bank_dir` is session-scoped, and
        # installing into it leaves a theme behind for every test that
        # runs afterwards. These read `main.tex` and nothing else.
        self.last = runner.run(str(pub), out=str(out), do_compile=False,
                               seed=1, install_theme=False, **over)
        return (out / "main.tex").read_text(encoding="utf-8")

    def test_a_run_nobody_can_be_identified_from_is_flagged(self, bank_dir,
                                                            tmp_path):
        """Names off and the id field off together leave nothing on
        the paper that says who sat it: no printed name, no printed
        id, and no grid to write one into. The code still resolves to
        a skill and a version, and the owner is simply gone.

        A warning and not a refusal -- an anonymous practice set is a
        reasonable thing to want, and this is only a mistake if
        somebody meant to grade it.
        """
        self.runner_build(bank_dir, tmp_path, print_ids=False,
                          writein_ids=False, names=False)
        assert self.last.anonymous

    def test_blank_names_with_the_grid_left_on_is_not_flagged(self, bank_dir,
                                                              tmp_path):
        """The ordinary blank run. The student writes their own name
        and id, so the paper is attributable and nothing is wrong."""
        self.runner_build(bank_dir, tmp_path, names=False)
        assert not self.last.anonymous

    def test_named_without_the_grid_is_not_flagged(self, bank_dir, tmp_path):
        """The id field is redundant on a named paper as far as the
        machine goes -- the code plus the page index already name the
        student. Turning it off is a layout choice, not a loss."""
        self.runner_build(bank_dir, tmp_path, print_ids=False,
                          writein_ids=False)
        assert not self.last.anonymous

    def test_no_codes_reaches_the_document(self, bank_dir, tmp_path):
        tex = self.runner_build(bank_dir, tmp_path, codes=False)
        assert r"\usepackage[noqrcode]{printit}" in tex
        assert r"\setsid{Blank}" in tex

    def test_no_writein_reaches_the_document(self, bank_dir, tmp_path):
        """Ada has no id on this roster, so it is Write-in IDs that
        decides her paper's field."""
        tex = self.runner_build(bank_dir, tmp_path, writein_ids=False)
        assert r"\setsid{}" in tex
        assert r"\usepackage{printit}" in tex

    def test_passing_neither_leaves_the_publication_alone(self, bank_dir,
                                                          tmp_path):
        """None means "whatever the file says". A plain `False`
        default on those parameters would have turned the marks off
        for every caller that did not think about them -- `--replay`
        among them."""
        tex = self.runner_build(bank_dir, tmp_path)
        assert r"\usepackage{printit}" in tex
        assert r"\setsid{Blank}" in tex

    def test_an_override_does_not_rewrite_the_publication(self, bank_dir,
                                                          tmp_path):
        """The flag is for one build. A run that quietly edited the
        file would change every later reprint of the same job."""
        self.runner_build(bank_dir, tmp_path, codes=False)
        text = (tmp_path / "publication.toml").read_text(encoding="utf-8")
        assert "codes" not in text

    def test_neighbours_get_different_versions(self, bank_dir, tmp_path):
        out, report = self.build(bank_dir, tmp_path)
        main = open(os.path.join(out, "main.tex"), encoding="utf-8").read()
        ada = main.split(r"\setname{Ada}")[1].split(r"\preparefornextstudent")[0]
        bo = main.split(r"\setname{Bo}")[1].split(r"\preparefornextstudent")[0]
        assert "AD/AD v" in ada and "AD/AD v" in bo
        assert ada.split("AD/AD v")[1][:4] != bo.split("AD/AD v")[1][:4]

    def test_every_referenced_skill_file_exists(self, bank_dir, tmp_path):
        """The failure that produced no PDF the first time this ran."""
        out, _ = self.build(bank_dir, tmp_path)
        main = open(os.path.join(out, "main.tex"), encoding="utf-8").read()
        import re
        for ref in re.findall(r"\\skillpage\{([^}]+)\}", main):
            assert os.path.isfile(os.path.join(out, ref + ".tex")), ref

    def test_keys_are_deduplicated_and_ordered_by_the_bank(self, bank_dir, tmp_path):
        pub = make_publication(bank_dir, keys=True, key_copies=1)
        out, report = self.build(bank_dir, tmp_path, publication=pub)
        main = open(os.path.join(out, "main.tex"), encoding="utf-8").read()
        key_block = main.split("% ---- answer keys")[1]
        import re
        refs = re.findall(r"\\skillpage\{([^}]+)\}", key_block)
        assert len(refs) == len(set(refs)), "a key page was printed twice"
        slugs = [r.split("/")[0] for r in refs]
        assert slugs == sorted(slugs, key=["AD", "SU"].index)

    def test_no_keys_when_asked_for_none(self, bank_dir, tmp_path):
        pub = make_publication(bank_dir, keys=False)
        out, _ = self.build(bank_dir, tmp_path, publication=pub)
        main = open(os.path.join(out, "main.tex"), encoding="utf-8").read()
        assert r"\setboolean{anstoggle}{true}" not in main
        assert "answer keys" not in main

    def test_extras_are_appended_with_a_blank_name(self, bank_dir, tmp_path):
        pub = make_publication(bank_dir, extras=(pub_mod.Extra("AD", 2),))
        out, report = self.build(bank_dir, tmp_path, publication=pub)
        assert report["extras"] == 2
        main = open(os.path.join(out, "main.tex"), encoding="utf-8").read()
        extras_block = main.split("% ---- extras")[1]
        assert extras_block.count(r"\setname{Blank}") == 2
        assert main.index(r"\setname{Ada}") < main.index("% ---- extras")

    def test_names_off_blanks_every_student(self, bank_dir, tmp_path):
        pub = make_publication(bank_dir, names=False)
        out, _ = self.build(bank_dir, tmp_path, publication=pub)
        main = open(os.path.join(out, "main.tex"), encoding="utf-8").read()
        assert r"\setname{Ada}" not in main
        assert r"\setname{Blank}" in main

    def test_a_pinned_seed_is_used(self, bank_dir, tmp_path):
        seed = Bank(bank_dir).printable_seeds("AD")[0]
        pub = make_publication(bank_dir, skill_seeds={"AD": {"A": seed, "B": seed}})
        out, report = self.build(bank_dir, tmp_path, publication=pub)
        assert report["seeds"][("A", "AD")] == seed

    def test_a_pinned_seed_outside_the_printable_range_is_refused(self, bank_dir, tmp_path):
        pub = make_publication(bank_dir, skill_seeds={"AD": {"A": 3}})
        with pytest.raises(assemble_mod.AssemblyError, match="pinned"):
            self.build(bank_dir, tmp_path, publication=pub)

    def test_pinning_one_skill_leaves_the_others_drawn(self, bank_dir, tmp_path):
        """The point of the per-skill form: name one paper, draw the rest."""
        bank = Bank(bank_dir)
        seed = bank.printable_seeds("AD")[0]
        pub = make_publication(bank_dir, skill_seeds={"AD": {"A": seed}})
        out, report = self.build(bank_dir, tmp_path, publication=pub)
        assert report["seeds"][("A", "AD")] == seed
        # SU was never pinned, so it drew from its own pool rather than
        # inheriting AD's number the way the flat form would have handed it.
        assert report["seeds"][("A", "SU")] in bank.printable_seeds("SU")

    def test_a_flat_pin_across_several_skills_is_refused(self, bank_dir, tmp_path):
        """A letter with no skill means every skill, which across more than one
        is silently three wrong papers and one right one."""
        seed = Bank(bank_dir).printable_seeds("AD")[0]
        pub = make_publication(bank_dir, seeds={"A": seed})
        with pytest.raises(assemble_mod.AssemblyError,
                           match="pins a letter across every skill"):
            self.build(bank_dir, tmp_path, publication=pub)

    def test_a_flat_pin_is_allowed_when_one_skill_is_printed(self, bank_dir, tmp_path):
        """With nothing to confuse it with, the short form still reads fine."""
        seed = Bank(bank_dir).printable_seeds("AD")[0]
        one = roster_mod.Roster(
            [roster_mod.Student(name="Ada", section="1", skills=["AD"])])
        pub = make_publication(bank_dir, seeds={"A": seed})
        out, report = self.build(bank_dir, tmp_path, publication=pub, roster=one,
                                 chart=chart_for(tmp_path, ["Ada"]))
        assert report["seeds"][("A", "AD")] == seed

    def test_the_same_run_seed_draws_the_same_papers(self, bank_dir, tmp_path):
        """What makes --seed worth reporting: the draw is a function of it."""
        source, _ = theme.load(bank_dir)
        def draw(n):
            return assemble_mod.assemble(
                make_publication(bank_dir), two_students(),
                chart_for(tmp_path, ["Ada", "Bo"]), str(tmp_path / f"out{n}"),
                source, rng=random.Random(n))["seeds"]
        assert draw(7) == draw(7)
        assert draw(7) != draw(8), "two seeds produced the same draw"

    def test_an_unknown_skill_names_the_student(self, bank_dir, tmp_path):
        r = roster_mod.Roster([roster_mod.Student(name="Ada", skills=["NOPE"])])
        with pytest.raises(assemble_mod.AssemblyError, match="Ada"):
            self.build(bank_dir, tmp_path, roster=r,
                       chart=chart_for(tmp_path, ["Ada", "Bo"]))

    def test_descriptions_are_generated_from_bank_xml(self, bank_dir, tmp_path):
        out, _ = self.build(bank_dir, tmp_path)
        text = open(os.path.join(out, "Skill Descriptions.tex"), encoding="utf-8").read()
        assert r"\setskilldesc{AD}{I can add two numbers.}" in text

    def test_preview_writes_nothing(self, bank_dir, tmp_path):
        out = str(tmp_path / "nothing")
        source, _ = theme.load(bank_dir)
        assemble_mod.assemble(make_publication(bank_dir), two_students(),
                              chart_for(tmp_path, ["Ada", "Bo"]), out, source,
                              rng=random.Random(1), dry_run=True)
        assert not os.path.exists(out)

    def test_an_outcome_without_a_print_template_renders_from_spatext(
            self, bank_dir, tmp_path):
        """The intended default: one template per outcome, not two. SU has no
        textemplate.tex, so it comes through latex.xsl."""
        out, _ = self.build(bank_dir, tmp_path)
        files = [f for f in os.listdir(os.path.join(out, "SU")) if f.endswith(".tex")]
        assert files
        body = open(os.path.join(out, "SU", files[0]), encoding="utf-8").read()
        assert r"\skillheader{SU}" in body, "no skill header"
        assert r"\setvseed{" in body, "no version stamp"
        assert "SpaTeXt Commands" not in body, "the per-file preamble was not stripped"
        assert r"\stxKnowl{" in body, "no rendered body"

    def test_the_spatext_route_still_carries_the_answer(self, bank_dir, tmp_path):
        """The outtro has to survive, or a key prints blank."""
        out, _ = self.build(bank_dir, tmp_path)
        files = [f for f in os.listdir(os.path.join(out, "SU")) if f.endswith(".tex")]
        body = open(os.path.join(out, "SU", files[0]), encoding="utf-8").read()
        assert r"\stxOuttro{" in body

    def test_the_theme_defines_the_spatext_commands(self, bank_dir, tmp_path):
        r"""Stripped from each skill file, so they must exist once -- in
        the theme since DESIGN 45.4, which took them out of main.tex.

        \stxOuttro must obey anstoggle without using \ans: \ans wraps its
        argument in \textcolor, which is not long, and a rendered outtro
        routinely ends in a blank line. That combination fails to compile.
        `\newcommand`, not `\newcommand*`, so its own argument is long."""
        out, _ = self.build(bank_dir, tmp_path)
        sty = open(os.path.join(out, "printit.sty"), encoding="utf-8").read()
        assert r"\newcommand{\stxKnowl}" in sty
        outtro = next(line for line in sty.splitlines()
                      if line.startswith(r"\newcommand{\stxOuttro}"))
        assert "ifanstoggle" in outtro, (
            "stxOuttro must not route through \\ans: \\textcolor is not long, "
            "and a rendered outtro routinely ends in a blank line")

    def test_the_theme_travels_with_the_output(self, bank_dir, tmp_path):
        out, _ = self.build(bank_dir, tmp_path)
        assert os.path.isfile(os.path.join(out, "printit.sty"))


# --------------------------------------------------- SpaTeXt in a field ----

class TestSpatextFields:
    """A generator's data fields can carry inline SpaTeXt.

    `template.xml` inserts them with triple braces, so the web renders them.
    `textemplate.tex` inserts them into LaTeX, where a tag is only text -- which
    is how `<glyphs font="egyptian">` once carried a hieroglyph into pdflatex.
    """

    def test_inline_maths_becomes_latex(self):
        assert spatext.to_latex("<m>91</m> is composite") == r"\(91\) is composite"

    def test_glyphs_use_the_latex_they_carry_not_their_unicode(self):
        r"""The Unicode is for the screen. `@latex` is the print form, and the
        stylesheet has always known to prefer it.

        Grouped, because a @latex value usually opens with a size switch and a
        switch is a declaration: unbraced, \Large ran to the end of the
        document and made every page after the first Egyptian numeral huge.
        """
        out = spatext.to_latex(
            '<glyphs font="egyptian" latex="\\Large\\Hone\\Hten">\U000133fa</glyphs>')
        assert out == r"{\Large\Hone\Hten}"
        assert "\U000133fa" not in out

    def test_nobreak_survives_as_mbox(self):
        """The reason <nobreak> exists: a statement that must not break across
        lines. Losing it in print would be silent and would look fine."""
        assert spatext.to_latex("<nobreak><m>7 \\cdot 13</m></nobreak>") \
            == r"\mbox{\(7 \cdot 13\)}"

    def test_plain_latex_is_left_alone(self):
        """Most fields are bare LaTeX. Parsing them as XML would fail on
        characters that are perfectly good LaTeX, so they are not parsed."""
        for value in (r"3 < 5", r"x \frac{1}{2} y", "55,476", r"a & b"):
            assert spatext.to_latex(value) == value

    def test_entities_resolve_even_with_no_markup(self):
        r"""A field bound for a {{{triple brace}}} slot arrives already escaped,
        or template.xml would not parse. N2's alignment ampersands are `&amp;`
        in the data: the web gets them back when the XML is parsed, but print
        parses nothing, so \begin{align*} received `&amp;=` and typeset a column
        break followed by the word `amp;`."""
        assert spatext.to_latex(r"467 \div 2 &amp;= 233") == r"467 \div 2 &= 233"
        assert spatext.to_latex("a &lt; b") == "a < b"

    def test_a_raw_ampersand_is_not_touched(self):
        """Unescaping has to be safe for a field that was never escaped: a bare
        & matches no entity, so it survives."""
        assert spatext.to_latex(r"x &= y \\ z &= w") == r"x &= y \\ z &= w"

    def test_markup_that_will_not_parse_names_the_field(self):
        with pytest.raises(spatext.SpatextError) as exc:
            spatext.to_latex("<m>1 & 2</m>", where="N2's answer")
        assert "N2's answer" in str(exc.value)

    def test_a_print_template_gets_rendered_fields(self, bank_dir, tmp_path):
        """End to end, with markup put into the bank's own data.

        The fixture's generator emits plain numbers, so this seeds the bank with
        what mat-106's generators actually produce and follows it to the .tex.
        """
        import json

        root = str(tmp_path / "bank")
        shutil.copytree(bank_dir, root)
        seeds_json = os.path.join(root, "assets", "AD", "generated", "seeds.json")
        with open(seeds_json, encoding="utf-8") as f:
            payload = json.load(f)
        for entry in payload["seeds"]:
            entry["data"]["answer"] = "<m>%s</m>" % entry["data"]["answer"]
        with open(seeds_json, "w", encoding="utf-8") as f:
            json.dump(payload, f)

        out = str(tmp_path / "out")
        source, _ = theme.load(root)
        assemble_mod.assemble(make_publication(root), two_students(),
                              chart_for(tmp_path, ["Ada", "Bo"]), out, source,
                              rng=random.Random(1))
        for name in os.listdir(os.path.join(out, "AD")):
            body = open(os.path.join(out, "AD", name), encoding="utf-8").read()
            assert "<m>" not in body, "markup reached the LaTeX file"
            assert "\\(" in body, "the maths was dropped rather than rendered"


# ---------------------------------------------------------------- color ----

class TestColorMap:
    """`bank.xml` may color each family of skills, and print ignored it.

    Every printed box came out in the theme's default blue, which is not what a
    bank declaring a color map is asking for -- and it left no way to make one
    outcome stand apart from the rest.
    """

    def bank_with_map(self, bank_dir, tmp_path, entries):
        root = str(tmp_path / "bank")
        shutil.copytree(bank_dir, root)
        path = os.path.join(root, "bank.xml")
        with open(path, encoding="utf-8") as f:
            xml = f.read()
        rows = "".join(f'<category prefix="{p}" color="{c}" />'
                       for p, c in entries)
        xml = xml.replace("<outcomes>", f"<color_map>{rows}</color_map><outcomes>")
        with open(path, "w", encoding="utf-8") as f:
            f.write(xml)
        return root

    def test_a_prefix_colors_its_family(self, bank_dir, tmp_path):
        root = self.bank_with_map(bank_dir, tmp_path, [("A", "Violet")])
        assert Bank(root).color("AD") == "Violet"

    def test_no_map_means_no_color(self, bank_dir, tmp_path):
        """An uncolored bank keeps the theme's default rather than being given
        one, so nothing changes for a bank that never asked."""
        assert Bank(bank_dir).color("AD") is None

    def test_the_longest_prefix_wins(self, bank_dir, tmp_path):
        """How one outcome claims a color of its own: FCP would otherwise take
        the fractions' color, since F is the only other match."""
        root = self.bank_with_map(bank_dir, tmp_path,
                                  [("A", "teal"), ("AD", "Sepia")])
        assert Bank(root).color("AD") == "Sepia"
        assert Bank(root).color("AX") == "teal"

    def test_the_color_reaches_the_descriptions_file(self, bank_dir, tmp_path):
        """Where it actually has to arrive: \\setskilldesc's optional argument."""
        root = self.bank_with_map(bank_dir, tmp_path, [("A", "Violet")])
        bank = Bank(root)
        written = assemble_mod.descriptions_tex(bank, ["AD", "SU"])
        assert r"\setskilldesc[Violet]{AD}" in written
        assert r"\setskilldesc{SU}" in written, "an unmapped slug gets no color"


# --------------------------------------------------------------- figures ----

class TestFigures:
    """Figures are copied by scanning the written skill files.

    mat-106's R1 holds 38 hand-drawn PNGs directly in `assets/R1/`, and one quiz
    needs two of them. Copying `assets/<slug>/generated/` -- which is where the
    machine-made ones go -- missed every hand-drawn one, and the first real quiz
    failed on a `pemdas-1p.png` that was sitting in the bank all along.
    """

    def bank_with_figure(self, bank_dir, tmp_path, reference, on_disk=()):
        """A copy of the fixture bank whose AD template references `reference`."""
        root = str(tmp_path / "bank")
        shutil.copytree(bank_dir, root)
        for rel in on_disk:
            path = os.path.join(root, rel)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "wb") as f:
                f.write(b"\x89PNG\r\n\x1a\n")          # enough to exist
        tex = os.path.join(root, "outcomes", "AD", "textemplate.tex")
        with open(tex, encoding="utf-8") as f:
            body = f.read()
        with open(tex, "w", encoding="utf-8") as f:
            f.write(body + "\n\\includegraphics{%s}\n" % reference)
        return root

    def build(self, root, tmp_path):
        out = str(tmp_path / "out")
        source, _ = theme.load(root)
        assemble_mod.assemble(make_publication(root), two_students(),
                              chart_for(tmp_path, ["Ada", "Bo"]), out, source,
                              rng=random.Random(1))
        return out

    def test_a_hand_drawn_figure_beside_the_slug_is_copied(self, bank_dir, tmp_path):
        root = self.bank_with_figure(bank_dir, tmp_path, "assets/AD/pemdas-1p.png",
                                     on_disk=["assets/AD/pemdas-1p.png"])
        out = self.build(root, tmp_path)
        assert os.path.isfile(os.path.join(out, "assets", "AD", "pemdas-1p.png"))

    def test_only_what_is_referenced_travels(self, bank_dir, tmp_path):
        """38 PNGs in the bank, 2 in the quiz. The folder is meant to be
        archived, so it carries what it uses."""
        root = self.bank_with_figure(
            bank_dir, tmp_path, "assets/AD/wanted.png",
            on_disk=["assets/AD/wanted.png", "assets/AD/unused.png"])
        out = self.build(root, tmp_path)
        assert os.path.isfile(os.path.join(out, "assets", "AD", "wanted.png"))
        assert not os.path.exists(os.path.join(out, "assets", "AD", "unused.png"))

    def test_a_figure_the_bank_does_not_have_is_named(self, bank_dir, tmp_path):
        """Otherwise it surfaces as `using draft setting` a thousand log lines
        before pdflatex gives up."""
        root = self.bank_with_figure(bank_dir, tmp_path, "assets/AD/gone.png")
        with pytest.raises(assemble_mod.AssemblyError) as exc:
            self.build(root, tmp_path)
        assert "assets/AD/gone.png" in str(exc.value)

    def test_a_figure_outside_the_bank_is_refused(self, bank_dir, tmp_path):
        """Copying it would land the file outside the output folder, and the
        folder has to stand alone."""
        root = self.bank_with_figure(bank_dir, tmp_path, "../elsewhere.png")
        with pytest.raises(assemble_mod.AssemblyError):
            self.build(root, tmp_path)


# --------------------------------------------------------------- compile ----

class TestCompileLog:
    def test_a_byte_the_locale_cannot_decode_does_not_lose_the_log(self):
        """pdflatex echoes font and file names byte for byte. With text=True the
        locale decides the encoding, so on a cp1252 Windows console one 0x81
        killed the reader thread, left stdout as None, and turned a real LaTeX
        error into a TypeError six lines later."""
        result = subprocess.run(
            [sys.executable, "-c",
             r"import sys; sys.stdout.buffer.write(b'A\x81B')"],
            capture_output=True, **compile_mod.DECODING)
        assert result.stdout is not None
        assert result.stdout.startswith("A") and result.stdout.endswith("B")


# ---------------------------------------------------------- integration ----

pdflatex = shutil.which("pdflatex")


@pytest.mark.skipif(pdflatex is None, reason="pdflatex is not installed")
class TestTheOutputCompiles:
    def test_it_builds_somewhere_else_entirely(self, bank_dir, tmp_path):
        """The promise the whole output format exists for: the folder compiles
        with `pdflatex main.tex` and nothing else -- no tool, no bank, no
        TEXINPUTS. Copied elsewhere first, because compiling it where it was
        built would prove nothing about what it depends on."""
        out = str(tmp_path / "built")
        source, _ = theme.load(bank_dir)
        assemble_mod.assemble(make_publication(bank_dir), two_students(),
                              chart_for(tmp_path, ["Ada", "Bo"]), out, source,
                              rng=random.Random(1))

        moved = str(tmp_path / "moved")
        shutil.copytree(out, moved)

        for _ in range(2):
            subprocess.run([pdflatex, "-interaction=nonstopmode", "-halt-on-error",
                            "main.tex"], cwd=moved, capture_output=True, timeout=300)
        pdf = os.path.join(moved, "main.pdf")
        assert os.path.isfile(pdf), _why(moved)
        assert os.path.getsize(pdf) > 1000

    def test_a_document_with_a_figure_in_it_compiles(self, tmp_path):
        """The test above compiles a whole folder and still missed this.

        Its two students' pages carry no picture, and the break was in
        the figures package: `qrcode`, pulled in for the footer code,
        opens with `\\let\\xa=\\expandafter` and took the name
        printitfigures had been using for the left end of an axis. Every
        \\setmyx in the document then died with

            ! Package tikz Error: tikz math library:
              Unknown function or keyword '='.

        which is fatal -- pdflatex wrote no PDF at all, and a job of
        three skills produced nothing. Nothing in the suite drew a
        figure, so nothing noticed until a print run failed.

        Both halves have to be in the one document: a figure, and the
        footer code that loads `qrcode`. Either alone compiles fine.
        """
        folder = tmp_path / "figure"
        folder.mkdir()
        source, _ = theme.load()
        figures, _ = theme.figures_source()
        (folder / theme.THEME_FILENAME).write_text(source, encoding="utf-8")
        (folder / theme.FIGURES_FILENAME).write_text(figures,
                                                     encoding="utf-8")
        # printit.sty \inputs this one unconditionally.
        (folder / "Skill Descriptions.tex").write_text("", encoding="utf-8")
        (folder / "main.tex").write_text(FIGURE_DOC, encoding="utf-8")

        for _ in range(2):
            subprocess.run([pdflatex, "-interaction=nonstopmode",
                            "-halt-on-error", "main.tex"],
                           cwd=str(folder), capture_output=True, timeout=300)

        pdf = folder / "main.pdf"
        assert pdf.is_file(), _why(str(folder))
        assert pdf.stat().st_size > 1000


#: A page that draws two things and carries the footer code. \setrunid is
#: what turns the code on, and the code is what loads `qrcode`; \setmyx
#: and the axis style are what read the range variables the clash was
#: over. The plain \draw covers the F3 case, which sets a range and then
#: does not use it -- that was the exercise the real job died on.
FIGURE_DOC = r"""\documentclass[12pt,twoside]{article}
\usepackage{printit}
\acadclass{MAT 000}
\title{Probe}
\author{Nobody}
\date{Today}
\begin{document}
\setrunid{1}
\setname{Aaa Bbb}
\setsect{1}
\setsid{000000000}

\setmyx{0}{0}
\begin{tikzpicture}[scale=2.3]
    \draw [line width=2, Stealth-Stealth] (-3.5,0) -- (3.5,0);
\end{tikzpicture}

\setmyx{-3}{4}
\setmyy{-2}{5}
\begin{tikzpicture}
  \begin{axis}[printed axis style]
    \addplot[blue]{x};
  \end{axis}
\end{tikzpicture}
\end{document}
"""


def _why(directory):
    log = os.path.join(directory, "main.log")
    if not os.path.isfile(log):
        return "no PDF and no log"
    text = open(log, encoding="utf-8", errors="replace").read()
    for i, line in enumerate(text.splitlines()):
        if line.startswith("! "):
            return "\n".join(text.splitlines()[i:i + 8])
    return "no PDF; the log has no '!' line"


# ------------------------------------------------------------- the theme ----

class TestThemeInstall:
    """The theme belongs to this tool, and lives in the bank.

    It decides two things at once: how printed handouts look, and what the
    viewer's Assessment tab exports -- CheckIt publishes the installed file so
    a browser can read it. Before it was installed anywhere, a bank on the
    bundled default got themed handouts and a plain-looking web export, and
    nothing said why.
    """

    def test_install_writes_the_default_into_the_bank(self, bank_dir, tmp_path):
        root = str(tmp_path / "bank")
        shutil.copytree(bank_dir, root)

        path, action, _ = theme.install(root)

        assert action == "installed"
        assert path == os.path.join(root, "printit", "printit.sty")
        with open(path, encoding="utf-8") as f:
            assert r"\ProvidesPackage{printit}" in f.read()

    def test_install_keeps_an_existing_theme(self, bank_dir, tmp_path):
        """That file is the author's, and may be a term of layout work."""
        root = str(tmp_path / "bank")
        shutil.copytree(bank_dir, root)
        theme.install(root)
        mine = os.path.join(root, "printit", "printit.sty")
        with open(mine, "w", encoding="utf-8") as f:
            f.write("% mine\n")

        path, action, _ = theme.install(root)

        assert action == "kept"
        with open(path, encoding="utf-8") as f:
            assert f.read() == "% mine\n"

    def test_force_replaces_it(self, bank_dir, tmp_path):
        root = str(tmp_path / "bank")
        shutil.copytree(bank_dir, root)
        theme.install(root)
        mine = os.path.join(root, "printit", "printit.sty")
        with open(mine, "w", encoding="utf-8") as f:
            f.write("% mine\n")

        path, action, _ = theme.install(root, force=True)

        assert action == "replaced"
        with open(path, encoding="utf-8") as f:
            assert r"\ProvidesPackage{printit}" in f.read()

    def test_a_bank_on_the_old_layout_stops_with_instructions(self, bank_dir, tmp_path):
        """Installing beside the old file would leave the bank with two themes,
        print using the new one and hand-written .tex still loading the old."""
        root = str(tmp_path / "bank")
        shutil.copytree(bank_dir, root)
        legacy = os.path.join(root, "skillcheckpoints.sty")
        with open(legacy, "w", encoding="utf-8") as f:
            f.write(r"\ProvidesPackage{skillcheckpoints}" + "\n")

        with pytest.raises(theme.ThemeError) as caught:
            theme.install(root)

        assert "git mv" in str(caught.value)
        assert not os.path.exists(os.path.join(root, "printit", "printit.sty"))

    def test_loading_an_old_layout_refuses_rather_than_using_the_default(
            self, bank_dir, tmp_path):
        """Silently falling back would print a whole class set in a theme the
        author had already replaced."""
        root = str(tmp_path / "bank")
        shutil.copytree(bank_dir, root)
        with open(os.path.join(root, "skillcheckpoints.sty"), "w",
                  encoding="utf-8") as f:
            f.write("% old\n")

        with pytest.raises(theme.ThemeError):
            theme.load(root)

    def test_a_bank_without_one_gets_the_bundled_default(self, bank_dir):
        """Not a fault: printing works before anything is installed."""
        source, origin = theme.load(bank_dir)

        assert r"\ProvidesPackage{printit}" in source
        assert origin == theme.default_path()

    def test_an_installed_theme_is_the_one_used(self, bank_dir, tmp_path):
        root = str(tmp_path / "bank")
        shutil.copytree(bank_dir, root)
        theme.install(root)
        path = os.path.join(root, "printit", "printit.sty")
        # An edit keeps the \ProvidesPackage line, version and all; a
        # file without it is refused as older (DESIGN 45.4).
        current, _ = theme.load()
        edited = current + "% edited by the author\n"
        with open(path, "w", encoding="utf-8", newline="") as f:
            f.write(edited)

        source, origin = theme.load(root)

        assert source == edited
        assert origin == path

    def test_install_declares_the_theme_in_the_manifest(self, bank_dir, tmp_path):
        """CheckIt publishes what a bank declares, and knows nothing about this
        tool -- so writing the declaration is this tool's job."""
        root = str(tmp_path / "bank")
        shutil.copytree(bank_dir, root)

        theme.install(root)

        with open(os.path.join(root, "bank.xml"), encoding="utf-8") as f:
            xml = f.read()
        assert "<latex-support>" in xml
        assert 'path="printit/printit.sty"' in xml
        assert 'role="theme"' in xml

    def test_declaring_twice_does_nothing(self, bank_dir, tmp_path):
        root = str(tmp_path / "bank")
        shutil.copytree(bank_dir, root)
        theme.install(root)
        manifest = os.path.join(root, "bank.xml")
        with open(manifest, encoding="utf-8") as f:
            once = f.read()

        assert theme.declare(root) is False

        with open(manifest, encoding="utf-8") as f:
            assert f.read() == once

    def test_a_hand_copied_theme_still_gets_declared(self, bank_dir, tmp_path):
        """`install` on a bank whose theme was copied in by hand adds the
        declaration, rather than reporting "kept" and publishing nothing."""
        root = str(tmp_path / "bank")
        shutil.copytree(bank_dir, root)
        os.makedirs(os.path.join(root, "printit"))
        with open(os.path.join(root, "printit", "printit.sty"), "w",
                  encoding="utf-8") as f:
            f.write("% copied in by hand\n")

        _, action, _ = theme.install(root)

        assert action == "kept"
        with open(os.path.join(root, "bank.xml"), encoding="utf-8") as f:
            assert 'path="printit/printit.sty"' in f.read()

    def test_the_manifest_keeps_its_comments(self, bank_dir, tmp_path):
        """bank.xml is hand-maintained. Re-serialising the XML would move or
        drop its comments, so the declaration is inserted as text."""
        root = str(tmp_path / "bank")
        shutil.copytree(bank_dir, root)
        manifest = os.path.join(root, "bank.xml")
        with open(manifest, encoding="utf-8") as f:
            before = f.read()

        theme.install(root)

        with open(manifest, encoding="utf-8") as f:
            after = f.read()
        # Unchanged apart from one insertion: cutting the added block back out
        # gives the original byte for byte. That catches a reformat, a dropped
        # comment and a moved element all at once.
        head, opened, tail = after.partition("    <latex-support>\n")
        block, closed, rest = tail.partition("    </latex-support>\n")
        assert opened and closed, "no <latex-support> block was added"
        assert 'path="printit/printit.sty"' in block
        assert head + rest == before

    def test_a_path_named_in_a_comment_is_not_a_declaration(self, bank_dir, tmp_path):
        """The bug this replaced: idempotence was a substring search, so the
        path written in a comment elsewhere in bank.xml counted as a
        declaration. The theme was then never published, and nothing said so.
        """
        root = str(tmp_path / "bank")
        shutil.copytree(bank_dir, root)
        manifest = os.path.join(root, "bank.xml")
        with open(manifest, encoding="utf-8") as f:
            xml = f.read()
        with open(manifest, "w", encoding="utf-8") as f:
            f.write(xml.replace(
                "<outcomes>",
                "<!-- see printit/printit.sty for the layout -->\n    <outcomes>",
                1))

        theme.install(root)

        with open(manifest, encoding="utf-8") as f:
            assert 'path="printit/printit.sty"' in f.read()


# ------------------------------------------------------- distinct versions ----

class TestVersionsAreDistinct:
    """Two version letters must never be the same paper.

    Seeds were drawn independently per letter, so they could collide. With ten
    versions out of six hundred printable seeds that is about one run in
    fourteen -- and the build still reported the full count of versions while
    two neighbours held identical sheets.
    """

    def publication(self, bank_dir, **kwargs):
        return pub_mod.Publication(
            bank_path=bank_dir, roster_path=None, seating_path=None,
            simply_print=("AD",), **kwargs)

    def test_every_version_gets_a_different_seed(self, bank_dir):
        versions = [chr(ord("A") + i) for i in range(10)]
        bank = Bank(bank_dir)
        # Many draws, because a collision is occasional rather than reliable.
        for attempt in range(60):
            chosen = assemble_mod.choose_seeds(
                bank, versions, self.publication(bank_dir),
                random.Random(attempt))
            seeds = [chosen[(v, "AD")] for v in versions]
            assert len(set(seeds)) == len(seeds), (
                f"attempt {attempt} repeated a seed: {seeds}")

    def test_a_pinned_seed_is_not_drawn_again(self, bank_dir):
        bank = Bank(bank_dir)
        printable = bank.printable_seeds("AD")
        pinned = printable[0]
        versions = ["A", "B", "C"]
        for attempt in range(40):
            chosen = assemble_mod.choose_seeds(
                bank, versions, self.publication(bank_dir, seeds={"A": pinned}),
                random.Random(attempt))
            assert chosen[("A", "AD")] == pinned
            others = [chosen[(v, "AD")] for v in ("B", "C")]
            assert pinned not in others, "an unpinned letter reproduced the pin"
            assert others[0] != others[1]

    def test_asking_for_more_versions_than_exist_is_refused(self, bank_dir):
        """Silently repeating would be worse: the report would claim versions
        that are not different."""
        bank = Bank(bank_dir)
        too_many = [f"V{i}" for i in range(len(bank.printable_seeds("AD")) + 1)]
        with pytest.raises(assemble_mod.AssemblyError, match="distinct"):
            assemble_mod.choose_seeds(
                bank, too_many, self.publication(bank_dir), random.Random(0))


class TestAnUnchosenVariantIsRefused:
    """The 2026-10-12 Extravaganza printed ten students a W5 with no
    multiplication on it, and nine a W7 that did not terminate.

    `seeds_with_variant(slug, None)` returns the whole printable tier, so
    four version letters dealt roughly two of each. The instructor had
    chosen `W5 = "multiplication"` and `W7 = "terminating"` in the draft;
    the run was built by hand from a publication carrying neither, and the
    only thing that noticed was `manifest.toml`, which recorded
    `variant = "no_multiplication"` and was not read.

    So the draw may no longer decide how far the course has got.
    """

    def roster(self):
        return roster_mod.Roster([
            roster_mod.Student(name="Ada", section="1", skills=["VR"]),
            roster_mod.Student(name="Bo", section="1", skills=["AD", "VR"]),
        ])

    def build(self, bank_dir, tmp_path, publication, dry_run=False):
        source, _ = theme.load(bank_dir)
        out = str(tmp_path / "out")
        assemble_mod.assemble(
            publication, self.roster(), chart_for(tmp_path, ["Ada", "Bo"]),
            out, source, rng=random.Random(1), dry_run=dry_run)
        return out

    def test_printing_a_variant_skill_without_choosing_is_refused(
            self, bank_dir, tmp_path):
        with pytest.raises(assemble_mod.AssemblyError) as exc:
            self.build(bank_dir, tmp_path, make_publication(bank_dir))
        assert "VR" in str(exc.value)

    def test_the_refusal_says_what_to_write(self, bank_dir, tmp_path):
        """A refusal nobody can act on is a refusal that gets worked around,
        and this one arrives in the middle of printing for a class."""
        with pytest.raises(assemble_mod.AssemblyError) as exc:
            self.build(bank_dir, tmp_path, make_publication(bank_dir))
        text = str(exc.value)
        assert "[variants]" in text
        assert 'VR = ""' in text, "no line to fill in"
        assert "large" in text and "small" in text, "the choices are not listed"
        assert 'VR = "large"' not in text, (
            "a pre-filled guess gets pasted unread, and alphabetically first "
            "is the wrong level as often as the right one")

    def test_choosing_one_builds_and_every_paper_is_it(self, bank_dir, tmp_path):
        out = self.build(bank_dir, tmp_path,
                         make_publication(bank_dir, variants={"VR": "small"}))
        bank = Bank(bank_dir)
        printed = [int(f.split(" v")[1][:-len(".tex")])
                   for f in os.listdir(os.path.join(out, "VR"))
                   if f.endswith(".tex")]
        assert printed, "nothing was printed, so the assertion below is vacuous"
        assert all(bank.variant("VR", s) == "small" for s in printed)

    def test_a_blank_choice_is_not_a_choice(self, bank_dir, tmp_path):
        """The refusal hands over a template with blanks in it, so a blank
        has to be refused too or the instructor pastes it and loops."""
        with pytest.raises(assemble_mod.AssemblyError):
            self.build(bank_dir, tmp_path,
                       make_publication(bank_dir, variants={"VR": ""}))

    def test_a_skill_nobody_prints_needs_no_choice(self, bank_dir, tmp_path):
        """VR declares variants and this roster does not take it. Asking
        about a paper that will not exist is noise, and noise is what gets
        a guard switched off."""
        source, _ = theme.load(bank_dir)
        assemble_mod.assemble(
            make_publication(bank_dir), two_students(),
            chart_for(tmp_path, ["Ada", "Bo"]), str(tmp_path / "out"), source,
            rng=random.Random(1))

    def test_a_pinned_seed_does_not_need_a_variant(self, bank_dir, tmp_path):
        """Which is what a replay is: every paper named outright, so the draw
        had no say and there is nothing left for a variant to decide."""
        printable = Bank(bank_dir).printable_seeds("VR")
        pins = dict(zip(("A", "B"), printable))
        self.build(bank_dir, tmp_path,
                   make_publication(bank_dir, skill_seeds={"VR": pins}))

    def test_the_preview_refuses_too(self, bank_dir, tmp_path):
        """A preview that passes and a build that refuses would be this
        project's own "verify the artifact, not the dry run", backwards."""
        with pytest.raises(assemble_mod.AssemblyError):
            self.build(bank_dir, tmp_path, make_publication(bank_dir),
                       dry_run=True)


class TestTheRunSeed:
    """A replay must not invent a seed.

    Replaying the 2026-09-21 run reproduced all twelve files byte for byte
    and wrote `seed = 65131431` -- a number that had chosen nothing. Passing
    it to `--seed` would give different papers, and record.db, where it also
    landed, outlives the output folder.
    """

    def test_a_plain_run_uses_the_seed_it_was_given(self):
        assert main_mod._choose_run_seed(None, 4242) == 4242

    def test_a_plain_run_with_no_seed_draws_one(self):
        a = main_mod._choose_run_seed(None, None)
        assert isinstance(a, int) and a >= 0

    def test_a_replay_carries_the_replayed_run_s_seed(self):
        record = {"run": {"seed": 258981610}, "paper": [{}]}
        assert main_mod._choose_run_seed(record, None) == 258981610

    def test_a_replay_ignores_an_explicit_seed_too(self):
        """--seed says which draw to repeat, and a replay does not draw."""
        record = {"run": {"seed": 258981610}, "paper": [{}]}
        assert main_mod._choose_run_seed(record, 999) == 258981610

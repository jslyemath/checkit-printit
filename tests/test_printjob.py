"""The print job draft, and turning it into a job folder.

The draft is written in one shape and read in another, which is where this
went wrong once already: `save_draft` put `simply_print` under `[selection]`
and `load_draft` looked for it at the root, so a draft naming two skills
built a run that printed neither.

Since DESIGN 23 the draft has no mode: `import_from` says whose answers the
papers start from, and a draft from before it is read by `upgrade` as it
always printed.
"""

import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from checkit_printit import course as course_mod
from checkit_printit import printjob
from checkit_printit import publication as pub_mod


@pytest.fixture
def space(tmp_path, monkeypatch, bank_dir):
    # A bank, because a publication without one is refused -- which is
    # correct, and is why the view blocks Build for a course that names
    # none rather than writing a job that cannot load.
    monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path))
    course_mod.init("Test", bank=str(bank_dir), adopt=None)
    return "Test"


def write_raw(space, text):
    with open(printjob.draft_path(space), "w", encoding="utf-8") as f:
        f.write(text)


FULL = {
    "title": "Redo", "date": "2026-10-02",
    "keys": False, "key_copies": 3, "keys_per_page": 4, "names": False,
    # Every key of DEFAULTS, at a value that is not its default. `ids`
    # and `codes` were once missing, and `save_draft` never wrote them:
    # unticking either in the app reached nothing, because the build
    # reads the draft back from disk (2026-11-17). `ids` became two in
    # DESIGN 45.4.
    "print_ids": False, "writein_ids": False, "codes": False,
    "who": "these", "only": ["806001"],
    "import_from": "2026-09-30",
    "default_when_missing": ["D1"],
    "append_for_everyone": ["D1-E"],
    "variants": {"W4": "multiplication"},
    "overrides": {"806001": ["W3"]},
    "versions": {"806001": "B"},
    "exclude": {"806002": ["D1-E"]},
    "spares": [printjob.spare(skills=["W1"], exclude=["D1-E"], version="C",
                              on=False),
               printjob.spare()],
    "version_count": 3,
}


def test_the_round_trip_covers_every_key():
    """So a key added to DEFAULTS cannot be left out of the test below."""
    assert set(FULL) == set(printjob.DEFAULTS)


class TestTheDraftRoundTrips:
    """Every key, because the ones in tables were the ones that broke."""

    @pytest.mark.parametrize("key", sorted(FULL))
    def test_each_key_survives_a_save_and_a_load(self, space, key):
        printjob.save_draft(space, FULL)
        assert printjob.load_draft(space)[key] == FULL[key]

    def test_a_course_with_no_draft_still_opens(self, space):
        """A form with no saved state has to render, so every key is
        present whether or not anything was ever written."""
        draft = printjob.load_draft(space)
        assert set(draft) == set(printjob.DEFAULTS)
        assert draft["title"] and draft["import_from"] == ""

    def test_a_fresh_draft_does_not_share_the_module_s_lists(self, space):
        printjob.load_draft(space)["append_for_everyone"].append("X")
        printjob.fresh()["spares"].append("X")
        assert printjob.DEFAULTS["append_for_everyone"] == []
        assert printjob.DEFAULTS["spares"] == []

    def test_a_partial_save_keeps_what_it_did_not_mention(self, space):
        printjob.save_draft(space, FULL)
        printjob.save_draft(space, {"title": "Something else"})
        after = printjob.load_draft(space)
        assert after["title"] == "Something else"
        assert after["default_when_missing"] == ["D1"]
        assert after["spares"] == FULL["spares"]

    def test_the_default_is_kept_under_none(self, space):
        """Hidden while Import choices is None, and back in view with its
        value the moment a date is chosen -- so it is never a setting
        nobody can see. The run is what drops it (see below)."""
        printjob.save_draft(space, dict(FULL, import_from=""))
        assert printjob.load_draft(space)["default_when_missing"] == ["D1"]

    def test_the_old_keys_are_not_written(self, space):
        printjob.save_draft(space, FULL)
        text = open(printjob.draft_path(space), encoding="utf-8").read()
        for old in ("mode", "simply_print", "[[extras]]"):
            assert old not in text

    def test_a_hand_edited_draft_of_the_wrong_shape_does_not_poison_the_view(
            self, space):
        """The tables are whole dicts and the view indexes them, so a
        hand-edit leaving the wrong type is ignored rather than handed on.

        This is what the `table == key` branch is for -- removing it is
        otherwise indistinguishable from the root fallback, because a table
        named for its key is found either way."""
        write_raw(space, '\n'.join(['title = "x"', 'import_from = ""',
                                    'variants = "not a table"',
                                    'overrides = 7', 'versions = []',
                                    'exclude = "no"', 'spare = 3',
                                    'version_count = "lots"']))
        draft = printjob.load_draft(space)
        assert draft["variants"] == {}
        assert draft["overrides"] == {}
        assert draft["versions"] == {}
        assert draft["exclude"] == {}
        assert draft["spares"] == []
        assert draft["version_count"] == 0

    def test_every_key_in_a_table_is_declared(self):
        """The pairing that stops this breaking again: a key written into a
        table must be read from the same one."""
        for key, table in printjob.IN_TABLE.items():
            assert key in printjob.DEFAULTS
            assert table in ("selection", key)


class TestAnOldDraftPrintsWhatItDid:
    """A draft from before DESIGN 23 has `mode` and no `import_from`.
    Absence means the old behaviour (principle 9)."""

    def test_same_is_none_with_its_list_for_everyone(self, space):
        write_raw(space, '\n'.join([
            'mode = "same"', 'date = "2026-10-02"',
            '[selection]', 'simply_print = ["W1", "W2"]',
            'append_for_everyone = ["W2", "W3"]',
            '[overrides]', '"806001" = ["N2"]']))
        draft = printjob.load_draft(space)
        assert draft["import_from"] == ""
        assert draft["append_for_everyone"] == ["W1", "W2", "W3"]
        # "same" never printed them; with no mode to switch, keeping
        # them would print them.
        assert draft["overrides"] == {}

    def test_chose_imports_the_run_s_own_date(self, space):
        """The old tab called an answer for any other day stale."""
        write_raw(space, '\n'.join([
            'mode = "chose"', 'date = "2026-10-02"',
            '[selection]', 'default_when_missing = ["D1"]',
            '[overrides]', '"806001" = ["N2"]']))
        draft = printjob.load_draft(space)
        assert draft["import_from"] == "2026-10-02"
        assert draft["default_when_missing"] == ["D1"]
        assert draft["overrides"] == {"806001": ["N2"]}

    def test_no_mode_says_which_by_whether_the_list_has_anything(self, space):
        write_raw(space, 'title = "x"\ndate = "2026-10-02"\n'
                         '[selection]\nsimply_print = ["W1"]\n')
        assert printjob.load_draft(space)["import_from"] == ""
        write_raw(space, 'title = "x"\ndate = "2026-10-02"\n')
        assert printjob.load_draft(space)["import_from"] == "2026-10-02"

    def test_a_nonsense_mode_is_inferred_rather_than_crashing(self, space):
        """These files are hand-editable, and the view has to render."""
        write_raw(space, 'mode = "whatever"\ndate = "2026-10-02"\n')
        assert printjob.load_draft(space)["import_from"] == "2026-10-02"

    def test_extras_become_spare_rows_that_print_what_they_did(self, space):
        """One skill, N copies, drawn. Every Add-for-everyone skill is
        excluded from them, because an extra never had any."""
        write_raw(space, '\n'.join([
            'mode = "chose"', 'date = "2026-10-02"',
            '[selection]', 'append_for_everyone = ["D1"]',
            '[[extras]]', 'skill = "W1"', 'copies = 2',
            '[[extras]]', 'skill = "W2"', 'copies = 1']))
        spares = printjob.load_draft(space)["spares"]
        assert spares == [
            printjob.spare(skills=["W1"], exclude=["D1"]),
            printjob.spare(skills=["W1"], exclude=["D1"]),
            printjob.spare(skills=["W2"], exclude=["D1"]),
        ]

    def test_the_upgrade_is_written_back_in_the_new_shape(self, space):
        write_raw(space, 'mode = "same"\ndate = "2026-10-02"\n'
                         '[selection]\nsimply_print = ["W1"]\n')
        printjob.save_draft(space, {})
        text = open(printjob.draft_path(space), encoding="utf-8").read()
        assert 'import_from   = ""' in text
        assert "simply_print" not in text


class TestARequestInTheOldShape:
    """The tab that sent `mode`, `simply_print` and `extras` is gone
    (DESIGN 23, step 6). A request carrying one is refused; old *files*
    are still read, by `upgrade`."""

    @pytest.mark.parametrize("key", ["mode", "simply_print", "extras"])
    def test_it_is_refused(self, space, key):
        with pytest.raises(printjob.PrintJobError, match="no longer a setting"):
            printjob.save_draft(space, {key: []})

    def test_nothing_is_written(self, space):
        printjob.save_draft(space, FULL)
        before = open(printjob.draft_path(space), "rb").read()
        with pytest.raises(printjob.PrintJobError):
            printjob.save_draft(space, {"mode": "same", "title": "Other"})
        assert open(printjob.draft_path(space), "rb").read() == before

    def test_the_old_tab_s_hint_in_a_file_is_ignored_and_dropped(self, space):
        """A `mode` beside `import_from` was written for a few days while
        both tabs existed. Read as nothing, gone at the next save."""
        write_raw(space, 'import_from = ""\nmode = "same"\ntitle = "x"\n')
        assert "mode" not in printjob.load_draft(space)
        printjob.save_draft(space, {})
        assert "mode" not in open(printjob.draft_path(space),
                                  encoding="utf-8").read()


class TestTheRunCarriesOnlyWhatItUses:
    """A file with a setting the run did not use is a file that will be
    read back later and believed."""

    def text(self, space, **over):
        draft = dict(printjob.load_draft(space))
        draft.update(FULL, **over)
        return printjob.publication_text(space, draft, "MAT 106")

    def test_none_is_written_and_the_default_is_not(self, space):
        text = self.text(space, import_from="")
        assert 'import_from = ""' in text
        assert "default_when_missing" not in text
        assert "append_for_everyone" in text

    def test_a_date_brings_the_default(self, space):
        text = self.text(space)
        assert 'import_from = "2026-09-30"' in text
        assert "default_when_missing" in text

    def test_only_ticked_spares_and_no_tick(self, space):
        text = self.text(space)
        assert text.count("[[spare]]") == 1
        assert "version = \"C\"" not in text, "the unticked spare"
        import re
        assert not re.search(r"^on\s*=", text, re.MULTILINE)

    def test_the_version_count_only_when_it_is_not_the_chart_s(self, space):
        assert "version_count = 3" in self.text(space)
        assert "version_count" not in self.text(space, version_count=0)

    def test_what_every_run_keeps(self, space):
        text = self.text(space, import_from="")
        for table in ("[variants]", "[versions]", "[overrides]",
                      "[exclude]"):
            assert table in text

    def test_an_old_shaped_draft_is_upgraded_first(self, space):
        """`publication_text` is handed a draft by its callers, and a
        test or the old tab may still hand it the old shape."""
        draft = dict(printjob.load_draft(space))
        draft.update(date="2026-10-02", mode="same", simply_print=["W1"],
                     overrides={"806001": ["N2"]})
        text = printjob.publication_text(space, draft, "MAT 106")
        assert 'import_from = ""' in text
        assert 'append_for_everyone = ["W1"]' in text
        assert "simply_print" not in text and "[overrides]" not in text


class TestWritingTheJob:
    def test_it_writes_a_publication_the_loader_accepts(self, space, tmp_path):
        printjob.save_draft(space, FULL)
        folder = printjob.write_job(space, printjob.load_draft(space),
                                    course_name="MAT 106", semester="Fall 2026",
                                    professor="Slye",
                                    root=str(tmp_path / "jobs"))
        pub = pub_mod.load(os.path.join(folder, "publication.toml"))
        assert pub.title == "Redo"
        assert pub.course == "MAT 106"
        assert pub.course_folder == space
        assert pub.import_from == "2026-09-30"
        assert pub.simply_print == ()
        assert pub.append_for_everyone == ("D1-E",)
        assert pub.default_when_missing == ("D1",)
        assert pub.variants == {"W4": "multiplication"}
        assert pub.student_excludes == {"806002": ["D1-E"]}
        assert pub.spares == (pub_mod.Spare(),)
        assert pub.extras == ()
        assert pub.version_count == 3
        assert pub.keys is False and pub.key_copies == 3

    def test_it_names_the_course_rather_than_copying_its_files(self, space,
                                                               tmp_path):
        """So a student who drops is fixed in one place."""
        printjob.save_draft(space, FULL)
        folder = printjob.write_job(space, printjob.load_draft(space),
                                    course_name="MAT 106",
                                    root=str(tmp_path / "jobs"))
        text = open(os.path.join(folder, "publication.toml"),
                    encoding="utf-8").read()
        assert "[roster]" not in text and "[seating]" not in text
        assert f'folder    = "{space}"' in text

    def test_no_date_is_refused(self, space, tmp_path):
        """The date names the folder, prints on the paper, and is how a
        response is matched to an assessment."""
        draft = dict(printjob.load_draft(space))
        draft["date"] = ""
        with pytest.raises(printjob.PrintJobError, match="needs a date"):
            printjob.write_job(space, draft, course_name="MAT 106",
                               root=str(tmp_path / "jobs"))

    def test_the_folder_is_named_for_the_title_and_date(self, space, tmp_path):
        draft = dict(printjob.load_draft(space))
        draft.update(title="Skill Checkpoint Redo", date="2026-10-02")
        folder = printjob.folder_for(space, draft, root=str(tmp_path))
        assert os.path.basename(folder) == "Skill Checkpoint Redo 2026-10-02"

    def test_a_title_with_a_slash_does_not_escape_the_folder(self, space,
                                                             tmp_path):
        draft = dict(printjob.load_draft(space))
        draft.update(title="W1/W2: redo", date="2026-10-02")
        folder = printjob.folder_for(space, draft, root=str(tmp_path))
        assert os.path.dirname(folder) == str(tmp_path)
        assert "/" not in os.path.basename(folder)


class TestAJobBelongsToItsCourse:
    """DESIGN 27. Two courses' runs with one title and date shared one job
    folder, and Prior assessments found a run's job by that name."""

    TITLE, DATE = "Skill Checkpoint", "2026-10-26"

    def write(self, space):
        draft = dict(printjob.load_draft(space))
        draft.update(title=self.TITLE, date=self.DATE)
        return printjob.write_job(space, draft, course_name=space)

    def shared(self, owner):
        """A job in the old shared folder, as written before DESIGN 27."""
        folder = os.path.join(printjob.shared_jobs_root(),
                              f"{self.TITLE} {self.DATE}")
        os.makedirs(folder, exist_ok=True)
        body = f'[course]\nfolder = "{owner}"\n' if owner else 'title = "x"\n'
        with open(os.path.join(folder, "publication.toml"), "w",
                  encoding="utf-8") as f:
            f.write(body)
        return os.path.join(folder, "publication.toml")

    def test_a_new_job_is_written_inside_its_course(self, space):
        folder = self.write(space)
        assert os.path.dirname(folder) == printjob.jobs_root(space)
        assert os.path.dirname(os.path.dirname(folder)) == \
            course_mod.path_for(space)

    def test_two_courses_with_one_title_and_date_do_not_share(self, space,
                                                               bank_dir):
        course_mod.init("Other", bank=str(bank_dir), adopt=None)
        mine, theirs = self.write(space), self.write("Other")
        assert mine != theirs
        assert printjob.find_job(space, self.TITLE, self.DATE) == \
            os.path.join(mine, "publication.toml")

    def test_the_course_s_own_job_is_found_first(self, space):
        self.shared("Other")
        own = self.write(space)
        assert printjob.find_job(space, self.TITLE, self.DATE) == \
            os.path.join(own, "publication.toml")

    def test_an_old_run_s_job_is_found_in_the_shared_folder(self, space):
        path = self.shared(space)
        assert printjob.find_job(space, self.TITLE, self.DATE) == path

    def test_a_job_from_before_courses_is_still_found(self, space):
        """It names no course: absence means the old behaviour."""
        path = self.shared("")
        assert printjob.find_job(space, self.TITLE, self.DATE) == path

    def test_another_course_s_job_is_refused_not_read(self, space):
        self.shared("Other")
        with pytest.raises(printjob.PrintJobError, match="'Other'"):
            printjob.find_job(space, self.TITLE, self.DATE)

    def test_no_job_anywhere_says_where_it_looked(self, space):
        with pytest.raises(printjob.PrintJobError,
                           match="not on disk.*jobs.*jobs"):
            printjob.find_job(space, self.TITLE, self.DATE)


class TestMovingOneStudentToAnotherVersion:
    """The letter comes from a seat, which is right almost always. The
    exception is the run where it is not -- someone sitting elsewhere that
    day, two who ended up adjacent after a drop. Today that means editing
    the seating chart and putting it back."""

    def test_it_round_trips_through_the_draft(self, space):
        printjob.save_draft(space, {"versions": {"806001": "D"}})
        assert printjob.load_draft(space)["versions"] == {"806001": "D"}

    def test_it_reaches_the_publication(self, space, tmp_path):
        draft = dict(printjob.load_draft(space))
        draft.update(FULL, versions={"806001": "C"})
        folder = printjob.write_job(space, draft, course_name="MAT 106",
                                    root=str(tmp_path / "jobs"))
        pub = pub_mod.load(os.path.join(folder, "publication.toml"))
        assert pub.student_versions == {"806001": "C"}

    def test_the_seating_chart_is_not_touched(self, space, tmp_path):
        """A property of the run, not of the room: next week's print is
        unaffected, and nothing has to be put back."""
        draft = dict(printjob.load_draft(space))
        draft.update(FULL, versions={"806001": "C"})
        folder = printjob.write_job(space, draft, course_name="MAT 106",
                                    root=str(tmp_path / "jobs"))
        text = open(os.path.join(folder, "publication.toml"),
                    encoding="utf-8").read()
        assert "[versions]" in text and "[seating]" not in text

    def test_no_override_writes_no_table(self, space, tmp_path):
        folder = printjob.write_job(space, printjob.load_draft(space)
                                    | {"date": "2026-10-02"},
                                    course_name="MAT 106",
                                    root=str(tmp_path / "jobs"))
        text = open(os.path.join(folder, "publication.toml"),
                    encoding="utf-8").read()
        assert "[versions]" not in text


class TestThePinnedVersionIsUsed:
    """Reaching publication.toml is not the same as reaching the paper."""

    def _handouts(self, pinned, seat_version="A"):
        from checkit_printit.assemble import build_handouts
        from checkit_printit.roster import Student, Roster
        from checkit_printit import seating as seating_mod

        student = Student(name="Ada Lovelace", skills=["AD"], sid="806001")
        chart = seating_mod.Chart(
            seats=[seating_mod.Seat(name="Ada Lovelace", group=0,
                                    version=seat_version)],
            versions=("A", "B"))

        class Pub:
            student_versions = pinned
            names = True
            only_students = None
        seeds = {("A", "AD"): 401, ("B", "AD"): 402}
        # build_handouts returns (handouts, unseated).
        return build_handouts(Roster([student]), chart, Pub(), seeds,
                              order=["AD", "SU"])[0]

    def test_with_no_override_the_seat_decides(self):
        handouts = self._handouts({}, seat_version="A")
        assert handouts[0].version == "A"
        assert handouts[0].versions == [("AD", 401)]

    def test_an_override_beats_the_seat(self):
        handouts = self._handouts({"806001": "B"}, seat_version="A")
        assert handouts[0].version == "B"
        assert handouts[0].versions == [("AD", 402)], \
            "the seed has to change too, or only the label moved"

    def test_it_is_keyed_by_id_not_name(self):
        """Like everything else that must survive a rename."""
        assert self._handouts({"Ada Lovelace": "B"})[0].version == "B"
        assert self._handouts({"someone else": "B"})[0].version == "A"

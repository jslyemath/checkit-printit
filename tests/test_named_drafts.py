"""Named drafts and Open (DESIGN 23, step 5).

A named draft is a copy of the working draft under a name, in its own
format; Open lists them and the course's runs, and opening one saves
nothing. Every student here is invented.
"""

import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from checkit_printit import course as course_mod
from checkit_printit import gui as gui_mod
from checkit_printit import printjob
from checkit_printit import record as record_mod


@pytest.fixture
def space(tmp_path, monkeypatch, bank_dir):
    monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path))
    course_mod.init("Test", bank=str(bank_dir), adopt=None)
    return "Test"


def working(space, **fields):
    printjob.save_draft(space, dict({"title": "Redo", "date": "2026-10-02",
                                     "import_from": "",
                                     "append_for_everyone": ["AD"]},
                                    **fields))


def age(space, name, seconds):
    """Set a named draft's saved time, so order is not a race."""
    path = printjob._named_file(space, name)
    os.utime(path, (seconds, seconds))


class TestSavingAndOpening:
    def test_a_named_draft_is_the_working_draft(self, space):
        working(space, version_count=2,
                spares=[printjob.spare(skills=["SU"], version="B")])
        printjob.save_named(space, "Makeup")
        assert printjob.open_named(space, "Makeup") == printjob.load_draft(space)

    def test_opening_saves_nothing(self, space):
        """Shown as unsaved changes; Discard puts the working draft back."""
        working(space, title="First")
        printjob.save_named(space, "First")
        working(space, title="Second")
        before = open(printjob.draft_path(space), "rb").read()
        assert printjob.open_named(space, "First")["title"] == "First"
        assert open(printjob.draft_path(space), "rb").read() == before

    def test_the_name_is_kept_as_typed(self, space):
        """The file name is the name made safe for a folder, which loses
        the slash; the list must not show that."""
        working(space)
        printjob.save_named(space, "W1/W2 redo")
        assert [d["name"] for d in printjob.named_drafts(space)] \
            == ["W1/W2 redo"]
        assert printjob.open_named(space, "W1/W2 redo")["title"] == "Redo"

    def test_a_draft_opens_with_its_title_and_date(self, space):
        """It is that draft -- unlike reusing a run, which never carries
        them."""
        working(space, title="Makeup", date="2026-11-24")
        printjob.save_named(space, "M")
        working(space, title="Other", date="2026-12-01")
        opened = printjob.open_named(space, "M")
        assert (opened["title"], opened["date"]) == ("Makeup", "2026-11-24")

    def test_one_that_does_not_exist(self, space):
        with pytest.raises(printjob.PrintJobError, match="no draft called"):
            printjob.open_named(space, "Nope")


class TestNames:
    def test_a_name_already_saved_is_refused(self, space):
        working(space)
        printjob.save_named(space, "Makeup")
        with pytest.raises(printjob.PrintJobError, match="already a draft"):
            printjob.save_named(space, "Makeup")

    def test_replace_overwrites_it(self, space):
        working(space, title="First")
        printjob.save_named(space, "Makeup")
        working(space, title="Second")
        printjob.save_named(space, "Makeup", replace=True)
        assert printjob.open_named(space, "Makeup")["title"] == "Second"

    def test_a_different_name_with_the_same_file_is_refused_even_to_replace(
            self, space):
        """Replacing it would silently destroy a draft called something
        else."""
        working(space)
        printjob.save_named(space, "W1/W2")
        with pytest.raises(printjob.PrintJobError, match="'W1/W2'"):
            printjob.save_named(space, "W1_W2", replace=True)
        assert [d["name"] for d in printjob.named_drafts(space)] == ["W1/W2"]
        with pytest.raises(printjob.PrintJobError, match="no draft called"):
            printjob.open_named(space, "W1_W2")

    @pytest.mark.parametrize("name", ["", "   ", None])
    def test_an_empty_name(self, space, name):
        working(space)
        with pytest.raises(printjob.PrintJobError, match="needs a name"):
            printjob.save_named(space, name)

    def test_an_overlong_name(self, space):
        working(space)
        with pytest.raises(printjob.PrintJobError, match="at most 60"):
            printjob.save_named(space, "x" * 61)
        printjob.save_named(space, "x" * 60)


class TestTheList:
    def test_most_recently_saved_first(self, space):
        working(space)
        for n, name in enumerate(["Old", "New", "Middle"]):
            printjob.save_named(space, name)
        age(space, "Old", 1_700_000_000)
        age(space, "Middle", 1_700_000_100)
        age(space, "New", 1_700_000_200)
        assert [d["name"] for d in printjob.named_drafts(space)] \
            == ["New", "Middle", "Old"]

    def test_it_carries_title_and_date(self, space):
        working(space, title="Makeup", date="2026-11-24")
        printjob.save_named(space, "M")
        row = printjob.named_drafts(space)[0]
        assert (row["title"], row["date"]) == ("Makeup", "2026-11-24")
        assert row["saved"][:4].isdigit()

    def test_a_hand_made_file_is_listed_and_opens(self, space):
        os.makedirs(printjob.drafts_path(space))
        with open(os.path.join(printjob.drafts_path(space), "byhand.toml"),
                  "w", encoding="utf-8") as f:
            f.write('import_from = ""\ntitle = "By hand"\n')
        assert [d["name"] for d in printjob.named_drafts(space)] == ["byhand"]
        assert printjob.open_named(space, "byhand")["title"] == "By hand"

    def test_an_unreadable_file_is_listed_not_hidden(self, space):
        """Hidden, it could never be found to fix."""
        os.makedirs(printjob.drafts_path(space))
        with open(os.path.join(printjob.drafts_path(space), "broken.toml"),
                  "w", encoding="utf-8") as f:
            f.write("title = \n")
        assert [d["name"] for d in printjob.named_drafts(space)] == ["broken"]
        with pytest.raises(printjob.PrintJobError, match="could not be read"):
            printjob.open_named(space, "broken")

    def test_no_folder_is_no_drafts(self, space):
        assert printjob.named_drafts(space) == []


class TestTheApp:
    def course(self, space):
        return gui_mod.Course(space)

    def test_the_routes(self):
        assert gui_mod.ROUTES["/api/print/drafts"] is gui_mod.api_print_drafts
        assert gui_mod.ROUTES["/api/print/draft/save"] \
            is gui_mod.api_print_draft_save
        assert gui_mod.ROUTES["/api/print/draft/open"] \
            is gui_mod.api_print_draft_open

    def test_save_as_draft_saves_the_working_draft_first(self, space):
        out = gui_mod.api_print_draft_save(self.course(space), {
            "name": "Makeup",
            "draft": {"title": "Makeup run", "date": "2026-11-24"}})
        assert printjob.load_draft(space)["title"] == "Makeup run"
        assert printjob.open_named(space, "Makeup")["title"] == "Makeup run"
        assert [d["name"] for d in out["drafts"]] == ["Makeup"]

    def test_the_working_draft_is_checked_as_every_save_is(self, space):
        """Through `api_print_save`, so a skill not in the bank is refused
        before anything is named."""
        with pytest.raises(gui_mod.GuiError, match="not in the bank"):
            gui_mod.api_print_draft_save(self.course(space), {
                "name": "Bad",
                "draft": {"append_for_everyone": ["NOPE"]}})
        assert printjob.named_drafts(space) == []

    def test_a_refusal_is_a_gui_error(self, space):
        gui_mod.api_print_draft_save(self.course(space), {"name": "M"})
        with pytest.raises(gui_mod.GuiError, match="already a draft"):
            gui_mod.api_print_draft_save(self.course(space), {"name": "M"})

    def test_open_sends_the_draft_as_it_is(self, space):
        working(space, title="Makeup")
        printjob.save_named(space, "M")
        out = gui_mod.api_print_draft_open(self.course(space), {"name": "M"})
        assert out["from"] == "M"
        assert out["draft"] == printjob.open_named(space, "M")
        assert out["draft"]["import_from"] == ""
        assert out["draft"]["append_for_everyone"] == ["AD"]

    def test_open_lists_drafts_then_runs_newest_first(self, space):
        course = self.course(space)
        for day in ("2026-09-18", "2026-10-02", "2026-09-25"):
            record_mod.write_run(
                course.file("record"), run_id=f"Checkpoint {day}",
                title="Checkpoint", date=day, built=f"{day}T10:00:00",
                seed=1, output=str(course.path), extras=0,
                handouts=[{"sid": "806001", "name": "Ada Lovelace",
                           "section": "", "version": "A",
                           "papers": [("AD", 401)]}])
        record_mod.set_flags(course.file("record"), "Checkpoint 2026-09-25",
                             delisted=True)
        working(space)
        printjob.save_named(space, "Makeup")
        out = gui_mod.api_print_drafts(course, {})
        assert [d["name"] for d in out["drafts"]] == ["Makeup"]
        assert [r["date"] for r in out["runs"]] \
            == ["2026-10-02", "2026-09-18"], "newest first, delisted left out"

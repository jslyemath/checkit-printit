"""A title and date already used (DESIGN 36).

The Print job tab asks, while a title and date are typed, whether the
course's record already has a run of that name and whether it is
graded: taken and not graded, Build asks before replacing it; graded,
Build is blocked. These are the pieces under that: the record's
answer, the one rule for "graded", the name the tab asks by -- which
has to be the name the build records -- and `replace` reaching the
build only when the tab sends exactly `true`.
"""
import os

import pytest

from checkit_printit import record


class _ACourse:
    """A throwaway course of two students, built through the runner the
    way the app builds: no `out`, so the folder is the one the course
    and the title and date name."""

    @pytest.fixture
    def course(self, tmp_path, monkeypatch, bank_dir):
        from checkit_printit import course as course_mod
        monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path))
        course_mod.init("Test", bank=str(bank_dir), adopt=None)
        with open(course_mod.file_in("Test", "roster"), "w",
                  encoding="utf-8") as fh:
            fh.write('[[student]]\nname = "Ada"\nsid = "001"\n'
                     '[[student]]\nname = "Bo"\nsid = "002"\n')
        with open(course_mod.file_in("Test", "seating"), "w",
                  encoding="utf-8") as fh:
            fh.write('[[group]]\nseats = ["Ada", "Bo"]\n')
        return tmp_path

    def build(self, title="Checkpoint", date="2026-10-26", skills=("AD",),
              only=None, **kw):
        from checkit_printit import printjob, runner
        draft = dict(printjob.DEFAULTS)
        draft.update({"title": title, "date": date, "mode": "same",
                      "simply_print": list(skills), "keys": False})
        if only:
            draft.update({"who": "these", "only": list(only)})
        folder = printjob.write_job("Test", draft, "Test")
        return runner.run(os.path.join(folder, "publication.toml"),
                          do_compile=False, install_theme=False, seed=7,
                          **kw)

    def db(self, root):
        return os.path.join(root, "courses", "Test", "record.db")

    def taken(self, title="Checkpoint", date="2026-10-26"):
        from checkit_printit import gui as gui_mod
        return gui_mod.api_print_taken(gui_mod.Course("Test"),
                                       {"title": title, "date": date})["run"]


class TestRunState(_ACourse):

    def test_no_record_is_none(self, tmp_path):
        assert record.run_state(str(tmp_path / "nope.db"), "X") is None

    def test_a_name_never_built_is_none(self, course):
        self.build()
        assert record.run_state(self.db(course), "Other 2026-10-26") is None

    def test_it_counts_papers_and_students(self, course):
        self.build(skills=("AD", "SU"))
        state = record.run_state(self.db(course), "Checkpoint 2026-10-26")
        assert (state["papers"], state["students"]) == (4, 2)
        assert state["title"] == "Checkpoint"
        assert state["date"] == "2026-10-26"
        assert state["built"]
        assert (state["graded"], state["marks"]) == (False, 0)

    def test_a_mark_is_graded(self, course):
        self.build()
        record.save_attempts(self.db(course), [{
            "run_id": "Checkpoint 2026-10-26", "sid": "001", "slug": "AD",
            "outcome": "passed"}])
        state = record.run_state(self.db(course), "Checkpoint 2026-10-26")
        assert (state["graded"], state["marks"]) == (True, 1)

    def test_the_flag_alone_is_graded(self, course):
        self.build()
        record.set_flags(self.db(course), "Checkpoint 2026-10-26",
                         graded=True)
        state = record.run_state(self.db(course), "Checkpoint 2026-10-26")
        assert (state["graded"], state["marks"]) == (True, 0)


class TestOneRuleForGraded(_ACourse):
    """The build refused on marks alone; discard on the flag or marks.
    Now both ask `run_state`'s rule."""

    def test_a_run_marked_graded_by_hand_is_not_built_over(self, course):
        from checkit_printit import runner
        self.build()
        record.set_flags(self.db(course), "Checkpoint 2026-10-26",
                         graded=True)
        with pytest.raises(runner.BuildError, match="marked graded"):
            self.build()

    def test_nor_replaced(self, course):
        from checkit_printit import runner
        self.build()
        record.set_flags(self.db(course), "Checkpoint 2026-10-26",
                         graded=True)
        with pytest.raises(runner.BuildError, match="graded"):
            self.build(only=["001"], replace=True)

    def test_marks_still_say_how_many(self, course):
        from checkit_printit import runner
        self.build()
        record.save_attempts(self.db(course), [{
            "run_id": "Checkpoint 2026-10-26", "sid": "001", "slug": "AD",
            "outcome": "passed"}])
        with pytest.raises(runner.BuildError, match="1 paper\\(s\\) read back"):
            self.build()

    def test_discard_still_refuses_the_flag(self, course):
        self.build()
        record.set_flags(self.db(course), "Checkpoint 2026-10-26",
                         graded=True)
        with pytest.raises(record.RecordError, match="graded"):
            record.discard_run(self.db(course), "Checkpoint 2026-10-26")

    def test_and_discards_an_ungraded_run(self, course):
        self.build()
        assert record.discard_run(self.db(course),
                                  "Checkpoint 2026-10-26") == 2


class TestTheTabAsksByTheBuildsName(_ACourse):
    """`/api/print/taken`. Its name for a run is `printjob.run_name`;
    the build's is its output folder. Built, then asked."""

    def test_free_is_none(self, course):
        assert self.taken() is None

    def test_no_date_is_none(self, course):
        self.build()
        assert self.taken(date="") is None

    def test_built_is_found(self, course):
        self.build(skills=("AD", "SU"))
        run = self.taken()
        assert run["run"] == "Checkpoint 2026-10-26"
        assert (run["papers"], run["students"], run["graded"]) == (4, 2, False)

    def test_another_date_is_free(self, course):
        self.build()
        assert self.taken(date="2026-10-27") is None

    @pytest.mark.parametrize("title", ["Checkpoint ", "Quiz: 1/2",
                                       "Redo?", " Lead"])
    def test_an_awkward_title_is_named_as_the_build_names_it(self, course,
                                                             title):
        """A trailing space, and characters a folder cannot hold: the
        tab must find the run under the same name the build gave it."""
        result = self.build(title=title)
        recorded = os.path.basename(os.path.normpath(result.out))
        run = self.taken(title=title)
        assert run is not None, recorded
        assert run["run"] == recorded

    def test_graded_says_so(self, course):
        self.build()
        record.set_flags(self.db(course), "Checkpoint 2026-10-26",
                         graded=True)
        assert self.taken()["graded"] is True


class TestReplaceReachesTheBuild:
    """`replace` only when the tab sends `true`, and through to
    `runner.run`."""

    @pytest.fixture
    def gui(self):
        from checkit_printit import gui as gui_mod
        return gui_mod

    @pytest.mark.parametrize("sent, passed", [
        (True, True), (False, False), (None, False), ("yes", False),
        (1, False)])
    def test_only_true_is_replace(self, gui, monkeypatch, sent, passed):
        seen = {}
        monkeypatch.setattr(gui, "_build",
                            lambda course, preview, seed=None, replace=False:
                            seen.update(replace=replace) or {})
        body = {} if sent is None else {"replace": sent}
        gui.api_print_build(object(), body)
        assert seen["replace"] is passed

    def test_run_build_hands_it_to_the_runner(self, gui, monkeypatch):
        seen = {}

        def run(path, **kw):
            seen.update(kw)
            raise gui.runner_mod.BuildError("stop here")

        monkeypatch.setattr(gui.runner_mod, "run", run)
        with pytest.raises(gui.GuiError, match="stop here"):
            gui._run_build("folder", False, None, True)
        assert seen["replace"] is True

    def test_the_route_is_there(self, gui):
        assert gui.ROUTES["/api/print/taken"] is gui.api_print_taken

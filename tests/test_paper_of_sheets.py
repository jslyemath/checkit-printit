"""A paper of several sheets is one row on Scans (DESIGN 31).

A skill can run to two sheets -- mat-106's FCP does -- and only the
first carries a grading box, because one skill is ticked once. Until
2026-12-01 Scans made a row of every sheet: the second sheet came up as
a paper with nothing read, Save waited on it, and its mark was saved as
the skill's result over the first sheet's. A second sheet that did not
come back was worse: an absentee row with "absent" already chosen,
saved after the paper's own row -- so a passed FCP whose second sheet
stuck in the feeder was recorded, and emailed, as absent.

Real page-index files and the real resolver, as in `test_rescan.py`:
`_review_rows` builds its own reader from the record, so fakes handed
in would never be consulted.
"""
import os

import pytest

from checkit_printit import gui as gui_mod
from checkit_printit import pageindex
from checkit_printit import record as record_mod
from checkit_printit import scans

RUN = 3

#: The run as printed: three students' FCP on two sheets each, then a
#: one-sheet N1 for the first of them. `(sid, slug, sheet)` by page.
PRINTED = {
    1: ("806200001", "FCP", 1), 2: ("806200001", "FCP", 2),
    3: ("806200002", "FCP", 1), 4: ("806200002", "FCP", 2),
    5: ("806200003", "FCP", 1), 6: ("806200003", "FCP", 2),
    7: ("806200001", "N1", 1),
}


@pytest.fixture
def world(tmp_path):
    folder = str(tmp_path / "run")
    os.makedirs(folder)
    lines = [f"run*{RUN}"] + [f"{page}*student*{sid}*{slug}*100*{sheet}"
                              for page, (sid, slug, sheet) in PRINTED.items()]
    with open(os.path.join(folder, pageindex.FILENAME), "w",
              encoding="utf-8") as handle:
        handle.write("\n".join(lines) + "\n")
    index = pageindex.load(folder)
    path = str(tmp_path / "record.db")
    by_sid = {}
    for page, (sid, slug, sheet) in PRINTED.items():
        if sheet == 1:
            by_sid.setdefault(sid, []).append((slug, 100))
    record_mod.write_run(
        path, run_id="r3", title="Checkpoint", date="2026-12-01",
        built="2026-12-01T09:00", seed=1, output=folder,
        handouts=[{"sid": sid, "name": f"Student {sid[-1]}",
                   "section": "820", "version": "A", "papers": papers}
                  for sid, papers in by_sid.items()],
        run_no=RUN)
    resolve = scans.index_reader(path)
    assert resolve(RUN) is not None, "the real resolver cannot find the run"
    return path, index


def sheets(index, *pages):
    """The sheets of these printed pages, as a read places them, each at
    its own place in one stack."""
    return [scans.Sheet(source="stack.pdf", scan_page=k + 1, status="placed",
                        run_no=RUN, run_page=page, entry=index.get(page))
            for k, page in enumerate(pages)]


def rows_for(path, index, *pages):
    batch = scans.Batch(sheets=sheets(index, *pages))
    return gui_mod._review_rows(batch, path, record_mod.names_printed(path))


def one(rows, sid, slug):
    found = [r for r in rows if r["sid"] == sid and r["skill"] == slug]
    assert len(found) == 1, f"{len(found)} rows for {sid} {slug}"
    return found[0]


class TestRowsByPaper:
    def test_a_paper_of_two_sheets_is_one_row(self, world):
        path, index = world
        rows = rows_for(path, index, 2, 1, 3, 4, 5, 6, 7)
        assert len(rows) == 4
        row = one(rows, "806200001", "FCP")
        assert (row["id"], row["page"], row["lost"]) == (f"{RUN}-1", 1, [])
        # Printed order, whatever order the stack was in.
        assert [(p["n"], p["runPage"], p["at"]) for p in row["pages"]] == [
            (1, 1, [{"file": "stack.pdf", "page": 2}]),
            (2, 2, [{"file": "stack.pdf", "page": 1}])]

    def test_a_lost_second_sheet_is_a_short_paper_not_an_absentee(
            self, world):
        """The case that recorded a passed FCP as absent."""
        path, index = world
        rows = rows_for(path, index, 1, 2, 3, 5, 6, 7)
        row = one(rows, "806200002", "FCP")
        assert (row["scanned"], row["page"], row["lost"]) == (True, 3, [2])
        assert [p["at"] for p in row["pages"]][1] == []
        assert not [r for r in rows if not r["scanned"]], \
            "a sheet that did not come back became a row of its own"

    def test_a_lost_first_sheet_makes_the_row_from_the_second(self, world):
        """Keyed by the first page all the same, so the decision lands
        where a whole paper's would. No box came back, so nothing was
        read and nothing is suggested: he marks it by looking."""
        path, index = world
        rows = rows_for(path, index, 1, 2, 3, 4, 6, 7)
        row = one(rows, "806200003", "FCP")
        assert (row["id"], row["page"], row["scanned"], row["lost"]) == (
            f"{RUN}-5", 5, True, [1])
        assert (row["crops"], row["read"], row["outcome"], row["sure"]) == (
            [], "", "", None)

    def test_a_paper_none_of_whose_sheets_came_back_is_one_absentee(
            self, world):
        path, index = world
        rows = rows_for(path, index, 3, 4, 5, 6, 7)
        row = one(rows, "806200001", "FCP")
        assert (row["scanned"], row["page"], row["outcome"]) == (
            False, 1, "absent")
        assert ([p["runPage"] for p in row["pages"]], row["lost"]) == (
            [1, 2], [1, 2])

    def test_a_one_sheet_paper_is_as_it_was(self, world):
        path, index = world
        row = one(rows_for(path, index, 1, 2, 7), "806200001", "N1")
        assert (row["id"], row["lost"], len(row["pages"])) == (
            f"{RUN}-7", [], 1)


class TestAStackReadAgain:
    """Sheets he matched by hand come back where he put them (31.6).

    A sheet no code placed, that an earlier save stored as a printed
    page of somebody's paper, stands in that paper on a fresh read --
    not in Other pages, and not leaving its paper short."""

    def read(self, path, index, placed, loose, corrections):
        """The batch a read makes: `placed` printed pages, each where its
        code put it, and `loose` sheets no code placed, at those places
        in the stack -- with what earlier saves stored about them."""
        stack = sheets(index, *placed)
        stack += [scans.Sheet(source="stack.pdf", scan_page=at,
                              status="unreadable") for at in loose]
        return gui_mod._batch_json(scans.Batch(sheets=stack), path,
                                   corrections=corrections)

    def test_a_second_sheet_matched_by_hand_is_in_its_paper(self, world):
        path, index = world
        out = self.read(path, index, [1, 2, 3, 5, 6, 7], [9],
                        {("stack.pdf", 9): ("r3", "806200002", "FCP", 4)})
        assert [u["at"] for u in out["unplaced"]] == []
        row = one(out["review"], "806200002", "FCP")
        assert row["lost"] == []
        assert row["pages"][1]["at"] == [{
            "file": "stack.pdf", "page": 9, "byHand": True,
            "status": "unreadable", "look": ""}]

    def test_a_paper_whose_only_sheet_was_matched_by_hand_is_not_absent(
            self, world):
        path, index = world
        out = self.read(path, index, [1, 2, 3, 4, 7], [9],
                        {("stack.pdf", 9): ("r3", "806200003", "FCP", 5)})
        row = one(out["review"], "806200003", "FCP")
        assert (row["scanned"], row["lost"], row["sure"]) == (True, [2], None)
        assert [m["page"] for m in out["missing"]] == []

    def test_a_record_with_no_printed_page_leaves_the_sheet_unplaced(
            self, world):
        """Stored before the printed page was: nothing to go by."""
        path, index = world
        out = self.read(path, index, [1, 2, 3, 5, 6, 7], [9],
                        {("stack.pdf", 9): ("r3", "806200002", "FCP", None)})
        assert [u["at"] for u in out["unplaced"]] == [9]
        assert one(out["review"], "806200002", "FCP")["lost"] == [2]

    def test_a_record_naming_another_skill_s_page_leaves_it_unplaced(
            self, world):
        """Page 7 is N1, not FCP: put back on that, it would be
        somebody's page for a reason nobody can see."""
        path, index = world
        out = self.read(path, index, [1, 2, 3, 5, 6], [9],
                        {("stack.pdf", 9): ("r3", "806200001", "FCP", 7)})
        assert [u["at"] for u in out["unplaced"]] == [9]


class TestAbsenteesByPaper:
    """`_papers_gone` is the one place the table and the job cards both
    count absentees from."""

    def test_only_a_paper_with_nothing_back_is_gone(self, world):
        path, index = world
        batch = scans.Batch(sheets=sheets(index, 1, 4, 7))
        resolve = scans.index_reader(path)
        # What did not arrive, by sheet -- unchanged, and asserted so a
        # pass below cannot come from the batch losing its answer.
        assert batch.missing(resolve) == {RUN: [2, 3, 5, 6]}
        assert gui_mod._papers_gone(batch, resolve) == {RUN: [5]}

    def test_the_job_cards_count_papers(self, world):
        path, index = world
        out = gui_mod._batch_json(scans.Batch(sheets=sheets(index, 1, 4, 7)),
                                  path)
        assert [(m["page"], m["sid"]) for m in out["missing"]] == [
            (5, "806200003")]

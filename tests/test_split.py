"""DESIGN 30: the keys several to a sheet, and which pages are keys.

`layout` is tested here on its own, before any PDF is involved: every
worked example in DESIGN 30.3, and then random lists against a brute
force that knows nothing about how `layout` searches.
"""

import itertools
import os
import random

import pytest

from checkit_printit import pageindex
from checkit_printit import split
from checkit_printit.split import KeyPaper


def papers(*skills):
    """`papers(("R1", 1), ("R2", 1, 1, 1))`: a skill and each version's
    page count. Pages are numbered from 1 in order, as in `main.pdf`."""
    out, page = [], 1
    for slug, *sizes in skills:
        for n, size in enumerate(sizes):
            out.append(KeyPaper(slug=slug, seed=str(400 + n),
                                pages=tuple(range(page, page + size))))
            page += size
    return out


def shape(sheets, given):
    """Each sheet as the skills in its slots, '-' for an empty one."""
    owner = {p: paper.slug for paper in given for p in paper.pages}
    return [[owner[p] if p else "-" for p in sheet] for sheet in sheets]


# ------------------------------------------------------ the worked examples --

class TestTheWorkedExamples:
    """DESIGN 30.3, at 4 to a page unless it says otherwise."""

    def test_one_version_and_three_share_a_sheet(self):
        given = papers(("R1", 1), ("R2", 1, 1, 1))
        assert shape(split.layout(given, 4), given) == [["R1", "R2", "R2", "R2"]]

    def test_a_skill_that_does_not_fit_what_is_left_starts_a_sheet(self):
        given = papers(("A", 1, 1), ("B", 1, 1, 1))
        assert shape(split.layout(given, 4), given) == [
            ["A", "A", "-", "-"], ["B", "B", "B", "-"]]

    def test_two_two_page_versions_are_one_sheet(self):
        given = papers(("FCP", 2, 2))
        assert split.layout(given, 4) == [[1, 2, 3, 4]]

    def test_three_two_page_versions_are_two_sheets_versions_whole(self):
        given = papers(("FCP", 2, 2, 2), ("N1", 1, 1))
        assert split.layout(given, 4) == [[1, 2, 3, 4], [5, 6, 7, 8]]

    def test_five_versions_of_one_skill_take_the_fewest_sheets(self):
        given = papers(("W1", 1, 1, 1, 1, 1))
        assert len(split.layout(given, 4)) == 2

    def test_a_big_skill_may_start_part_way_when_it_costs_nothing(self):
        """Five pages need two sheets either way, so after a one-page
        skill it starts in the three slots left, and saves a sheet."""
        given = papers(("R1", 1), ("W1", 1, 1, 1, 1, 1))
        assert shape(split.layout(given, 4), given) == [
            ["R1", "W1", "W1", "W1"], ["W1", "W1", "-", "-"]]

    def test_the_price_of_keeping_skills_whole(self):
        """3, 2 and 3 pages: three sheets, where splitting the middle
        skill would make two. His ruling: whole skills first."""
        given = papers(("A", 1, 1, 1), ("B", 1, 1), ("C", 1, 1, 1))
        assert shape(split.layout(given, 4), given) == [
            ["A", "A", "A", "-"], ["B", "B", "-", "-"], ["C", "C", "C", "-"]]

    def test_at_two_a_two_page_version_is_an_open_booklet(self):
        given = papers(("N1", 1), ("FCP", 2))
        assert split.layout(given, 2) == [[1, None], [2, 3]]

    def test_at_one_every_page_is_its_own_sheet(self):
        given = papers(("FCP", 2), ("N1", 1, 1))
        assert split.layout(given, 1) == [[1], [2], [3], [4]]

    def test_a_version_bigger_than_a_sheet_runs_on(self):
        """Three pages at two a sheet cannot be whole; it takes the two
        sheets it must, and what follows fills the slot after it."""
        given = papers(("FCP", 3), ("N1", 1))
        assert split.layout(given, 2) == [[1, 2], [3, 4]]


class TestTies:
    def test_of_equal_layouts_the_earlier_sheets_are_fuller(self):
        """[P P Q] [R R] [S] and [P P] [Q R R] [S] cost the same: no
        skill split, three sheets. A person fills the first sheet first."""
        given = papers(("P", 2), ("Q", 1), ("R", 2), ("S", 4))
        assert shape(split.layout(given, 4), given) == [
            ["P", "P", "Q", "-"], ["R", "R", "-", "-"], ["S", "S", "S", "S"]]

    def test_the_last_sheet_too(self):
        given = papers(("A", 1, 1, 1), ("B", 1), ("C", 2))
        assert shape(split.layout(given, 4), given) == [
            ["A", "A", "A", "B"], ["C", "C", "-", "-"]]


class TestItRefuses:
    def test_a_per_page_it_does_not_offer(self):
        with pytest.raises(split.SplitError, match="1, 2, 4"):
            split.layout(papers(("A", 1)), 3)

    def test_a_paper_with_no_pages(self):
        with pytest.raises(split.SplitError, match="no pages"):
            split.layout([KeyPaper("A", "400", ())], 2)

    def test_nothing_is_nothing(self):
        assert split.layout([], 4) == []


# --------------------------------------------------- against a brute force --

def score(sheets, given):
    """(crossings, sheets), read off finished sheets and nothing else.

    A skill's crossings are the sheets it touches, less one."""
    where = {}
    for n, sheet in enumerate(sheets):
        for page in sheet:
            if page is not None:
                where[page] = n
    crossings = 0
    for slug in dict.fromkeys(p.slug for p in given):
        touched = {where[pg] for p in given if p.slug == slug for pg in p.pages}
        crossings += len(touched) - 1
    return crossings, len(sheets)


def obeys_the_walls(sheets, given, slots):
    """Rule 1, the order kept; rule 2, a version that fits is whole."""
    flat = [p for sheet in sheets for p in sheet if p is not None]
    if flat != [pg for p in given for pg in p.pages]:
        return False
    if any(len(sheet) != slots for sheet in sheets):
        return False
    if any(all(p is None for p in sheet) for sheet in sheets):
        return False
    for paper in given:
        if len(paper.pages) <= slots:
            if len({n for n, sheet in enumerate(sheets)
                    for p in sheet if p in paper.pages}) != 1:
                return False
    return True


def every_layout(given, slots):
    """Every cut of the page sequence into sheets of at most `slots`,
    padded -- with no idea of versions, skills or a search."""
    pages = [pg for p in given for pg in p.pages]
    for cuts in itertools.product((False, True), repeat=len(pages) - 1):
        sheets, current = [], [pages[0]]
        for page, cut in zip(pages[1:], cuts):
            if cut:
                sheets.append(current)
                current = []
            current.append(page)
        sheets.append(current)
        if all(len(s) <= slots for s in sheets):
            yield [s + [None] * (slots - len(s)) for s in sheets]


class TestAgainstEveryLayout:
    @pytest.mark.parametrize("slots", [2, 4])
    def test_it_is_the_cheapest_that_obeys_the_walls(self, slots):
        rng = random.Random(30)
        tried = 0
        for _ in range(250):
            skills = []
            for k in range(rng.randint(1, 4)):
                versions = [rng.choice((1, 1, 1, 2, 3))
                            for _ in range(rng.randint(1, 4))]
                skills.append((f"S{k}", *versions))
            given = papers(*skills)
            if sum(len(p.pages) for p in given) > 13:
                continue
            tried += 1
            got = split.layout(given, slots)
            assert obeys_the_walls(got, given, slots), (skills, got)
            best = min(score(s, given) for s in every_layout(given, slots)
                       if obeys_the_walls(s, given, slots))
            assert score(got, given) == best, (skills, got)
        assert tried > 150, "too few cases survived the size limit"


# ------------------------------------------------------ which pages are keys --

def index(lines):
    """An index from `(page, kind, slug, seed, sheet)` tuples."""
    pages = {n: pageindex.Page(page=n, kind=kind, sid="", slug=slug,
                               vseed=seed, sheet=sheet)
             for n, kind, slug, seed, sheet in lines}
    return pageindex.Index(run_id=1, pages=pages)


STUDENT = [(1, "student", "N1", "401", 1), (2, "student", "FCP", "402", 1),
           (3, "student", "FCP", "402", 2)]


class TestKeyPapers:
    def test_two_sets_are_one_set_twice(self):
        keys = [(5, "key", "FCP", "402", 1), (6, "key", "FCP", "402", 2),
                (7, "key", "N1", "401", 1)]
        again = [(n + 4, k, s, v, sh) for n, k, s, v, sh in keys]
        found, sets = split.key_papers(index(STUDENT + keys + again))
        assert sets == 2
        assert found == [KeyPaper("FCP", "402", (5, 6)),
                         KeyPaper("N1", "401", (7,))]

    def test_no_keys(self):
        assert split.key_papers(index(STUDENT)) == ([], 0)

    def test_sets_that_differ_are_refused(self):
        keys = [(5, "key", "N1", "401", 1), (6, "key", "N2", "403", 1),
                (7, "key", "N1", "401", 1), (8, "key", "N3", "404", 1)]
        with pytest.raises(split.SplitError, match="not the same papers"):
            split.key_papers(index(STUDENT + keys))

    def test_a_part_set_is_refused(self):
        keys = [(5, "key", "N1", "401", 1), (6, "key", "N2", "403", 1),
                (7, "key", "N1", "401", 1)]
        with pytest.raises(split.SplitError, match="whole number"):
            split.key_papers(index(STUDENT + keys))


# -------------------------------------------------------------- the files --

LETTER = (612, 792)


def grey(page):
    """Each page of the made-up main.pdf is one flat grey, its own."""
    return 10 + 8 * page


def make_run(folder, lines, total=None, name="Checkpoint A 2026-10-26"):
    """A run folder: `main.pdf` of flat grey pages and its `main.pages`.

    `lines` are `(page, kind, slug, seed, sheet)`; pages not named are
    padding, as in a real run."""
    import pypdfium2 as pdfium
    import pypdfium2.raw as raw
    run = folder / name
    run.mkdir()
    total = total or max(n for n, *_ in lines)
    doc = pdfium.PdfDocument.new()
    for n in range(1, total + 1):
        page = doc.new_page(*LETTER)
        rect = raw.FPDFPageObj_CreateNewRect(0, 0, *LETTER)
        g = grey(n)
        raw.FPDFPageObj_SetFillColor(rect, g, g, g, 255)
        raw.FPDFPath_SetDrawMode(rect, raw.FPDF_FILLMODE_ALTERNATE, False)
        raw.FPDFPage_InsertObject(page.raw, rect)
        raw.FPDFPage_GenerateContent(page.raw)
        page.close()
    doc.save(str(run / "main.pdf"))
    doc.close()
    (run / "main.pages").write_text(
        "run*7\n" + "".join(f"{n}*{kind}*{'806000111' if kind == 'student' else ''}"
                            f"*{slug}*{seed}*{sheet}\n"
                            for n, kind, slug, seed, sheet in lines),
        encoding="utf-8")
    return run


def read(path, slots=1):
    """[[grey of each slot]] for every page of a PDF; 255 is empty.

    Sampled at each slot's centre, which a page fitted to its slot always
    covers."""
    import pypdfium2 as pdfium
    doc = pdfium.PdfDocument(str(path))
    out = []
    try:
        for page in doc:
            image = page.render(scale=0.25).to_pil().convert("L")
            w, h = image.size
            cols, rows = {1: (1, 1), 2: (2, 1), 4: (2, 2)}[slots]
            out.append([image.getpixel((int((c + 0.5) * w / cols),
                                        int((r + 0.5) * h / rows)))
                        for r in range(rows) for c in range(cols)])
            page.close()
    finally:
        doc.close()
    return out


def sizes(path):
    import pypdfium2 as pdfium
    doc = pdfium.PdfDocument(str(path))
    try:
        return [tuple(round(v) for v in doc[i].get_size()) for i in range(len(doc))]
    finally:
        doc.close()


#: Three students' pages with a padding page (4), then two sets of keys:
#: FCP of two pages, two versions of N1, and padding (11) between sets.
RUN = [(1, "student", "N1", "401", 1), (2, "student", "FCP", "402", 1),
       (3, "student", "FCP", "402", 2), (5, "spare", "N1", "401", 1),
       (6, "spare", "N1", "401", 1),
       (7, "key", "FCP", "402", 1), (8, "key", "FCP", "402", 2),
       (9, "key", "N1", "401", 1), (10, "key", "N1", "405", 1),
       (12, "key", "FCP", "402", 1), (13, "key", "FCP", "402", 2),
       (14, "key", "N1", "401", 1), (15, "key", "N1", "405", 1)]


class TestTheFiles:
    def test_the_names_carry_the_run(self, tmp_path):
        run = make_run(tmp_path, RUN, total=16)
        got = split.split_folder(str(run), 1)
        assert os.path.basename(got.papers) == "Checkpoint A 2026-10-26 papers.pdf"
        assert os.path.basename(got.keys) == "Checkpoint A 2026-10-26 keys.pdf"

    def test_a_run_built_before_papers_still_has_its_file(self, tmp_path):
        """DESIGN 37.5: a run split before 2026-12-05 has `students.pdf`,
        found as its papers and never renamed."""
        run = make_run(tmp_path, RUN, total=16)
        old = run / "Checkpoint A 2026-10-26 students.pdf"
        old.write_bytes(b"%PDF")
        assert split.files_in(str(run)) == {"papers": str(old)}

    def test_a_split_takes_the_old_name_away_too(self, tmp_path):
        """Rebuilt, an old run is not left with both names."""
        run = make_run(tmp_path, RUN, total=16)
        old = run / "Checkpoint A 2026-10-26 students.pdf"
        old.write_bytes(b"an old build's papers")
        got = split.split_folder(str(run), 1)
        assert not old.exists(), "the old name stayed beside the new"
        assert split.files_in(str(run))["papers"] == got.papers

    def test_the_papers_are_main_up_to_the_first_key_exactly(self, tmp_path):
        run = make_run(tmp_path, RUN, total=16)
        got = split.split_folder(str(run), 4)
        assert read(got.papers) == [[grey(n)] for n in range(1, 7)]
        assert sizes(got.papers) == [LETTER] * 6

    def test_one_per_page_is_the_rest_of_main_exactly(self, tmp_path):
        run = make_run(tmp_path, RUN, total=16)
        got = split.split_folder(str(run), 1)
        assert read(got.keys) == [[grey(n)] for n in range(7, 17)]
        assert (got.key_sheets, got.sets) == (10, 2)

    def test_four_per_page_is_the_layout_once_per_set(self, tmp_path):
        """FCP (7, 8) and N1's two versions (9, 10) are one sheet, so two
        sets are two sheets. One sheet a set is odd, so the first set is
        padded with a blank sheet: two-sided, the sets never share paper."""
        run = make_run(tmp_path, RUN, total=16)
        got = split.split_folder(str(run), 4)
        one = [grey(7), grey(8), grey(9), grey(10)]
        assert read(got.keys, 4) == [one, [255] * 4, one]
        assert sizes(got.keys) == [LETTER] * 3
        assert (got.key_sheets, got.sets) == (3, 2)

    def test_two_per_page_is_landscape_side_by_side(self, tmp_path):
        """FCP's two pages are a sheet; N1's two versions another."""
        run = make_run(tmp_path, RUN, total=16)
        got = split.split_folder(str(run), 2)
        one = [[grey(7), grey(8)], [grey(9), grey(10)]]
        assert read(got.keys, 2) == one + one, "two sheets a set: no padding"
        assert sizes(got.keys) == [(792, 612)] * 4

    def test_a_run_with_no_keys_has_a_papers_pdf_and_nothing_else(self, tmp_path):
        run = make_run(tmp_path, RUN[:5], total=6)
        stale = run / "Checkpoint A 2026-10-26 keys.pdf"
        stale.write_bytes(b"an old build's keys")
        got = split.split_folder(str(run), 2)
        assert got.keys is None and not stale.exists(), "the old keys stay"
        assert len(read(got.papers)) == 6

    def test_an_old_split_is_replaced_not_kept(self, tmp_path):
        run = make_run(tmp_path, RUN, total=16)
        split.split_folder(str(run), 4)
        got = split.split_folder(str(run), 1)
        assert len(read(got.keys)) == 10

    def test_one_held_open_by_a_viewer_says_to_close_it(self, tmp_path,
                                                        monkeypatch):
        """Some Windows viewers lock a file they have open, and a build
        that opens its own PDFs will meet one on the next rebuild."""
        run = make_run(tmp_path, RUN, total=16)
        got = split.split_folder(str(run), 4)
        real_remove = os.remove

        def locked(path):
            if path == got.keys:
                raise PermissionError(13, "in use by another process")
            real_remove(path)
        monkeypatch.setattr(split.os, "remove", locked)
        with pytest.raises(split.SplitError, match="Close it wherever it is open"):
            split.split_folder(str(run), 4)


class TestTheFilesRefuse:
    def test_no_page_index(self, tmp_path):
        run = make_run(tmp_path, RUN, total=16)
        (run / "main.pages").unlink()
        with pytest.raises(split.SplitError, match="no page index"):
            split.split_folder(str(run), 1)

    def test_an_index_from_another_build(self, tmp_path):
        run = make_run(tmp_path, RUN, total=16)
        (run / "main.pdf").unlink()
        import shutil
        other = make_run(tmp_path, RUN[:3], total=3, name="short")
        shutil.copy(other / "main.pdf", run / "main.pdf")
        with pytest.raises(split.SplitError, match="not from the same build"):
            split.split_folder(str(run), 1)

    def test_a_student_page_after_the_keys(self, tmp_path):
        run = make_run(tmp_path, RUN + [(16, "student", "N1", "401", 1)])
        with pytest.raises(split.SplitError, match="after its first key"):
            split.split_folder(str(run), 1)

    def test_a_refusal_after_the_students_are_written_leaves_nothing(
            self, tmp_path):
        """The sets are found to differ only once the student PDF is on
        disk; half a split is not this build's split."""
        bad = RUN[:-1] + [(15, "key", "N9", "499", 1)]
        run = make_run(tmp_path, bad, total=16)
        with pytest.raises(split.SplitError, match="not the same papers"):
            split.split_folder(str(run), 4)
        assert not list(run.glob("* papers.pdf")), "half a split was left"
        assert (run / "main.pdf").exists()

    def test_a_per_page_it_does_not_offer(self, tmp_path):
        run = make_run(tmp_path, RUN, total=16)
        with pytest.raises(split.SplitError, match="1, 2, 4"):
            split.split_folder(str(run), 3)


# ------------------------------------------------------- on a real compile --

import shutil

pdflatex = shutil.which("pdflatex")


@pytest.fixture(scope="module")
def compiled(bank_dir, tmp_path_factory):
    """A real build of the test bank, compiled by pdflatex: Ada's one
    skill forces a padding page; the key pages are TeX's, not made up."""
    from test_pageindex import build_and_compile
    return build_and_compile(bank_dir, tmp_path_factory.mktemp("split"))


@pytest.mark.skipif(not pdflatex, reason="no pdflatex")
class TestOnARealCompile:
    @pytest.mark.parametrize("per_page", [1, 2, 4])
    def test_every_page_is_accounted_for(self, compiled, per_page):
        import pypdfium2 as pdfium
        index = pageindex.load(compiled)
        main = pdfium.PdfDocument(os.path.join(compiled, "main.pdf"))
        total = len(main)
        main.close()
        got = split.split_folder(compiled, per_page)
        first_key = min(n for n, p in index.pages.items() if p.kind == "key")
        students = pdfium.PdfDocument(got.papers)
        assert len(students) == first_key - 1
        students.close()
        papers, sets = split.key_papers(index)
        assert sets == 1
        if per_page == 1:
            assert got.key_sheets == total - first_key + 1
        else:
            assert got.key_sheets == len(split.layout(papers, per_page))
        on_sheets = [p for s in split.layout(papers, per_page) for p in s if p]
        assert on_sheets == [pg for p in papers for pg in p.pages]


# ----------------------------------------------- the setting, end to end --

from checkit_printit import printjob
from checkit_printit import publication as pub_mod


def _job(tmp_path, bank_dir, extra=""):
    path = tmp_path / "publication.toml"
    # A literal string: the bank's path has backslashes on Windows.
    path.write_text(f"[course]\ntitle = \"T\"\n[bank]\npath = '{bank_dir}'\n"
                    f'[print]\n{extra}', encoding="utf-8")
    return str(path)


class TestTheSetting:
    def test_a_job_file_without_it_is_one_to_a_page(self, tmp_path, bank_dir):
        """Absence means the old behaviour (principle 9)."""
        assert pub_mod.load(_job(tmp_path, bank_dir)).keys_per_page == 1

    def test_a_job_file_with_it(self, tmp_path, bank_dir):
        got = pub_mod.load(_job(tmp_path, bank_dir, "keys_per_page = 4\n"))
        assert got.keys_per_page == 4

    def test_a_job_file_with_three_is_refused(self, tmp_path, bank_dir):
        with pytest.raises(pub_mod.PublicationError, match="1, 2, 4"):
            pub_mod.load(_job(tmp_path, bank_dir, "keys_per_page = 3\n"))

    def test_the_draft_carries_it_into_the_job(self, tmp_path, monkeypatch,
                                               bank_dir):
        from checkit_printit import course as course_mod
        monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path))
        course_mod.init("T", bank=str(bank_dir), adopt=None)
        draft = dict(printjob.load_draft("T"))
        assert draft["keys_per_page"] == 1
        draft.update(title="T", date="2026-11-30", keys_per_page=2)
        folder = printjob.write_job("T", draft, course_name="T")
        got = pub_mod.load(os.path.join(folder, "publication.toml"))
        assert got.keys_per_page == 2

    def test_a_reused_run_keeps_it(self):
        pub = pub_mod.Publication(keys_per_page=4)
        assert printjob.reuse(pub, printjob.fresh())["keys_per_page"] == 4

    def test_a_draft_saying_three_shows_as_one(self):
        """The view offers 1, 2 and 4; a hand-edited draft is shown as 1
        rather than breaking the tab. The job file is checked strictly."""
        assert printjob._complete({"keys_per_page": 3})["keys_per_page"] == 1


@pytest.mark.skipif(not pdflatex, reason="no pdflatex")
class TestTheBuildSplits:
    """Through `runner.run`, as the app and the CLI both build."""

    @pytest.fixture
    def course(self, tmp_path, monkeypatch, bank_dir):
        from checkit_printit import course as course_mod
        from checkit_printit import roster as roster_mod
        monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path))
        course_mod.init("T", bank=str(bank_dir), adopt=None)
        folder = os.path.join(str(tmp_path), "courses", "T")
        with open(os.path.join(folder, "roster.toml"), "w", encoding="utf-8") as f:
            f.write(roster_mod.to_toml(roster_mod.Roster([
                roster_mod.Student(name="Ada Lovelace", skills=[], sid="806001"),
                roster_mod.Student(name="Grace Hopper", skills=[], sid="806002"),
            ]), "test"))
        with open(os.path.join(folder, "seating.toml"), "w", encoding="utf-8") as f:
            f.write('versions = ["A", "B"]\n\n[[group]]\n'
                    'seats = ["Ada Lovelace", "Grace Hopper"]\n')
        return tmp_path

    def build(self, course, **kw):
        from checkit_printit import runner
        draft = dict(printjob.load_draft("T"))
        draft.update(title="T", date="2026-11-30", import_from="",
                     append_for_everyone=["AD", "SU"], **kw.pop("draft", {}))
        folder = printjob.write_job("T", draft, course_name="T",
                                    root=str(course / "jobs"))
        return runner.run(os.path.join(folder, "publication.toml"),
                          out=str(course / "out"), install_theme=False,
                          seed=7, **kw)

    def test_at_the_job_s_setting(self, course):
        result = self.build(course, draft={"keys_per_page": 2})
        assert result.split.per_page == 2
        assert os.path.isfile(result.split.papers)
        assert os.path.isfile(result.split.keys)
        assert os.path.basename(result.split.keys) == "out keys.pdf"

    def test_the_build_s_own_setting_wins(self, course):
        result = self.build(course, draft={"keys_per_page": 2}, keys_per_page=4)
        assert result.split.per_page == 4

    def test_a_build_with_no_record_is_not_split_and_says_so(self, course):
        result = self.build(course, keep_record=False)
        assert result.compiled and result.split is None
        assert "no page index" in result.split_note

    def test_keys_off_is_a_papers_pdf_alone(self, course):
        result = self.build(course, draft={"keys": False})
        assert result.split.keys is None and os.path.isfile(result.split.papers)


# ------------------------------------------------------------------ CLI --

class TestTheCommand:
    def run(self, *args):
        from click.testing import CliRunner
        from checkit_printit.__main__ import main
        return CliRunner().invoke(main, list(args), catch_exceptions=False)

    def test_split_makes_both_from_a_folder(self, tmp_path):
        run = make_run(tmp_path, RUN, total=16)
        got = self.run("split", str(run), "--keys-per-page", "4")
        assert got.exit_code == 0, got.output
        assert "papers:" in got.output and "4 to a page, 3 page(s), 2 set(s)" in got.output
        assert len(read(run / "Checkpoint A 2026-10-26 keys.pdf", 4)) == 3

    def test_split_refuses_in_a_sentence(self, tmp_path):
        run = make_run(tmp_path, RUN, total=16)
        (run / "main.pages").unlink()
        got = self.run("split", str(run))
        assert got.exit_code != 0 and "no page index" in got.output

    def test_open_hands_each_file_to_the_opener(self, tmp_path, monkeypatch):
        from checkit_printit import openfile
        opened = []
        monkeypatch.setattr(openfile, "open_path", opened.append)
        run = make_run(tmp_path, RUN, total=16)
        got = self.run("split", str(run), "--open", "keys", "--open", "papers")
        assert got.exit_code == 0, got.output
        assert [os.path.basename(p) for p in opened] == [
            "Checkpoint A 2026-10-26 keys.pdf",
            "Checkpoint A 2026-10-26 papers.pdf"]

    def test_open_students_is_refused_with_the_choices(self, tmp_path):
        """The old word is refused, not guessed at (DESIGN 37.5)."""
        run = make_run(tmp_path, RUN, total=16)
        got = self.run("split", str(run), "--open", "students")
        assert got.exit_code != 0
        assert "'papers'" in got.output and "'keys'" in got.output

    def test_open_keys_when_there_are_none_says_so(self, tmp_path, monkeypatch):
        from checkit_printit import openfile
        monkeypatch.setattr(openfile, "open_path", lambda p: None)
        run = make_run(tmp_path, RUN[:5], total=6)
        got = self.run("split", str(run), "--open", "keys")
        assert "nothing to open for keys" in got.output


# ------------------------------------------------- this computer's setting --

from checkit_printit import computer


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path))
    return tmp_path


class TestThisComputer:
    def test_no_file_is_every_setting_off(self, home):
        assert computer.load() == {"open_after_build": []}

    def test_set_and_read_back(self, home):
        computer.set_open_after_build(["keys", "papers"])
        assert computer.load() == {"open_after_build": ["papers", "keys"]}
        assert (home / "settings.toml").is_file()

    def test_a_comment_he_wrote_is_kept(self, home):
        """Edited by line, never dumped (principle 6)."""
        computer.set_open_after_build(["keys"])
        path = home / "settings.toml"
        path.write_text("# mine, keep it\n" + path.read_text(encoding="utf-8"),
                        encoding="utf-8")
        computer.set_open_after_build([])
        text = path.read_text(encoding="utf-8")
        assert "# mine, keep it" in text and "open = []" in text
        assert computer.load() == {"open_after_build": []}

    def test_a_file_without_the_section_gets_it(self, home):
        (home / "settings.toml").write_text("# nothing yet\n", encoding="utf-8")
        computer.set_open_after_build(["papers"])
        assert computer.load() == {"open_after_build": ["papers"]}

    def test_a_file_that_says_students_means_papers(self, home):
        """Written before 2026-12-05 (principle 9)."""
        (home / "settings.toml").write_text(
            '[after_build]\nopen = ["students", "keys"]\n', encoding="utf-8")
        assert computer.load() == {"open_after_build": ["papers", "keys"]}

    def test_a_name_it_does_not_know_is_refused_both_ways(self, home):
        with pytest.raises(computer.SettingsError, match="'main'"):
            computer.set_open_after_build(["main"])
        (home / "settings.toml").write_text(
            '[after_build]\nopen = ["keyz"]\n', encoding="utf-8")
        with pytest.raises(computer.SettingsError, match="keyz"):
            computer.load()


class TestTheOpener:
    def test_windows_hands_it_to_startfile(self, tmp_path, monkeypatch):
        from checkit_printit import openfile
        got = []
        monkeypatch.setattr(openfile.sys, "platform", "win32")
        monkeypatch.setattr(openfile.os, "startfile", got.append, raising=False)
        target = tmp_path / "a.pdf"
        target.write_bytes(b"%PDF")
        openfile.open_path(str(target))
        assert got == [str(target)]

    def test_a_file_that_is_gone(self, tmp_path):
        from checkit_printit import openfile
        with pytest.raises(openfile.OpenError, match="not there any more"):
            openfile.open_path(str(tmp_path / "gone.pdf"))

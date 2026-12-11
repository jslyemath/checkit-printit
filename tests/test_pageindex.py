"""The table the footer code keys into.

Split between what parsing does with a malformed file and what a real
compile actually writes, because they fail differently and the second
is slow. The compiling tests are the ones that matter: the index is
produced by TeX at page-break time, and no amount of testing the
parser says whether TeX wrote the right thing.
"""

import os
import random
import shutil
import subprocess

import pytest

from checkit_printit import assemble as assemble_mod
from checkit_printit import pageindex
from checkit_printit import publication as pub_mod
from checkit_printit import roster as roster_mod
from checkit_printit import seating, theme
from checkit_printit.compile import find_pdflatex

GOOD = (
    "run*7\n"
    "1*student*806230254*W5*803*1\n"
    "mark*1*box*34926110*1819429*1769472*1310720*131072\n"
    "mark*1*id*21000000*2900000*1500000*300000*60000\n"
    "2*student*806230254*W5*803*2\n"
    "4*spare**W6*571*1\n"
    "5*key**N2*840*1\n"
)


class TestReadingTheFile:
    def test_it_reads_the_run_and_the_pages(self):
        index = pageindex.parse(GOOD)
        assert index.run_id == 7
        assert sorted(index.pages) == [1, 2, 4, 5]
        assert index.get(1).slug == "W5"
        assert index.get(2).sheet == 2
        assert index.get("4").kind == "spare"

    def test_a_gap_is_a_blank(self):
        """Derived from the pages, never recorded. A recorded list of
        blanks is a second copy of the same fact and can disagree."""
        assert pageindex.parse(GOOD).blanks() == [3]

    def test_a_trailing_blank_needs_the_page_count(self):
        """The index cannot see past its own last line, and a run
        almost always ends on a padding sheet -- the last thing in the
        document is a \\preparefornextstudent. Given the PDF's page
        count it reports that one too."""
        index = pageindex.parse(GOOD)
        assert index.blanks() == [3]
        assert index.blanks(total=7) == [3, 6, 7]

    def test_no_pages_means_no_blanks_rather_than_an_error(self):
        assert pageindex.parse("run*1\n").blanks() == []

    def test_a_key_is_not_gradable(self):
        index = pageindex.parse(GOOD)
        assert index.get(1).gradable
        assert not index.get(5).gradable

    def test_a_spare_is_owned_by_nobody(self):
        index = pageindex.parse(GOOD)
        assert index.get(1).owned
        assert not index.get(4).owned

    def test_without_a_run_header_it_refuses(self):
        """The header is what ties these pages to the seed in the code.
        Without it the file is a list of page numbers belonging to no
        run, and matching it to a scan would be a guess."""
        with pytest.raises(pageindex.PageIndexError, match="run header"):
            pageindex.parse("1*student*1*W5*803*1\n")

    def test_a_short_line_names_itself(self):
        with pytest.raises(pageindex.PageIndexError, match="line 2 has 5"):
            pageindex.parse("run*1\n1*student*1*W5*803\n")

    def test_an_unknown_kind_is_refused_not_assumed(self):
        """A kind this reader does not know means a theme newer than
        it. Falling back to "student" would record attempts against
        papers nobody sat."""
        with pytest.raises(pageindex.PageIndexError, match="'sample'"):
            pageindex.parse("run*1\n1*sample*1*W5*803*1\n")

    def test_marks_are_attached_to_their_page(self):
        index = pageindex.parse(GOOD)
        assert index.get(1).marks["box"].x == 34926110
        assert index.get(1).marks["box"].width == 1769472
        assert index.get(1).marks["id"].x == 21000000

    def test_box_is_a_shorthand_for_the_box_mark(self):
        """Scans asks for the grading box constantly and for the
        others rarely, so the common one keeps a name."""
        index = pageindex.parse(GOOD)
        assert index.get(1).box is index.get(1).marks["box"]

    def test_a_continuation_sheet_has_no_box(self):
        """Sheet 2 of a skill deliberately omits it -- one skill is
        ticked once -- so None here means "nothing to grade on this
        page", not "the record is incomplete"."""
        assert pageindex.parse(GOOD).get(2).box is None
        assert pageindex.parse(GOOD).get(2).marks == {}

    def test_a_mark_on_a_page_that_has_no_entry_is_refused(self):
        """The two lines are written by different mechanisms, one
        immediate and one deferred. If they ever disagree about what a
        page is, cropping would read something belonging to
        nobody."""
        with pytest.raises(pageindex.PageIndexError, match=r"\[9\]"):
            pageindex.parse(GOOD + "mark*9*box*1*2*3*4*5\n")

    def test_the_same_mark_twice_on_one_page_is_refused(self):
        with pytest.raises(pageindex.PageIndexError, match="second 'box'"):
            pageindex.parse(GOOD + "mark*1*box*1*2*3*4*5\n")

    def test_an_unknown_mark_is_refused_not_dropped(self):
        """A label this reader does not know means a theme newer than
        it. Dropping it quietly would mean cropping nothing where
        something was recorded."""
        with pytest.raises(pageindex.PageIndexError, match="'signature'"):
            pageindex.parse(GOOD + "mark*1*signature*1*2*3*4*5\n")

    def test_a_malformed_mark_line_is_refused(self):
        with pytest.raises(pageindex.PageIndexError, match="line 2"):
            pageindex.parse("run*1\nmark*1*box*nope*2*3*4*5\n")

    def test_the_rectangle_counts_down_from_the_top(self):
        """`\\pdfsavepos` measures up from the bottom of the page and
        an image counts down from the top, so the conversion has to
        flip -- and the page height it flips about is in PostScript
        points while the position is in TeX points. Getting that wrong
        is a 0.4% error, which at the bottom of a page is a pixel and
        a half."""
        box = pageindex.parse(GOOD).get(1).box
        left, top, right, bottom = box.rect(dpi=200, page_height_pt=792)
        assert bottom > top, "the rectangle is upside down"
        assert right > left
        # 1769472sp is 27pt, which at 200dpi over 72.27pt to the inch
        # is 74.7px. Height plus depth is 1441792sp, or 22pt, 60.9px.
        assert round(right - left) == 75
        assert round(bottom - top) == 61
        # The page is 792pt, so 2200px tall at this dpi, and the box
        # sits in the footer: its foot is 25.76pt up, which is 71px.
        assert round(2200 - bottom) == 71

    def test_a_page_listed_twice_is_refused(self):
        """Storing into a dict would hide this: the second line would
        overwrite the first and the file would read as correct."""
        with pytest.raises(pageindex.PageIndexError, match="second entry"):
            pageindex.parse(GOOD + "1*student*999*W5*803*1\n")

    def test_a_missing_file_says_how_to_get_one(self, tmp_path):
        with pytest.raises(pageindex.PageIndexError, match="install --force"):
            pageindex.load(str(tmp_path))


class TestThePayload:
    def test_it_reads_a_code(self):
        assert pageindex.read_payload("C1-7-17") == (7, 17)

    def test_a_foreign_code_is_not_an_error(self):
        """A scanned page may carry a library barcode or a watermark.
        Meeting one is ordinary, so it returns None rather than
        raising -- the caller is looping over a stack."""
        assert pageindex.read_payload("9781234567897") is None
        assert pageindex.read_payload("https://example.edu") is None

    def test_the_payload_cannot_outgrow_version_1(self):
        """The budget, written down where it can fail.

        Version 1 holds 14 bytes at level M. `C1-<run>-<page>` with
        999 runs in a course and 9999 pages in a run is 12. Past 14
        the encoder moves to version 2 silently, the modules shrink,
        and 9mm stops reading."""
        assert len("C1-999-9999") <= 14
        assert len("C1-99999-99999") <= 14      # absurd, and still fits
        """What the `C1` tag is for. A code with different fields has
        to be distinguishable from this one, not silently misread."""
        assert pageindex.read_payload("C2-7-17-W5") is None


class TestWhatTheDocumentDeclares:
    """`\\setkind` in main.tex, without paying for a compile.

    Spares are here and not in the compiled fixture because building
    one needs a roster with somebody unseated, and what is in question
    is only which word the document writes.
    """

    def main_tex(self, extras=(), keys=None):
        publication = pub_mod.Publication(
            course="TEST 101", semester="Fall", professor="Nobody",
            title="Checkpoint", date="2026-01-01", bank_path="")

        class Handout:
            blank_name = False
            name = "Ada"
            section = "1"
            sid = "111"
            versions = [("AD", 607)]

        return assemble_mod.main_tex(publication, [Handout()], list(extras),
                                     keys)

    def test_a_handout_is_a_student(self):
        assert r"\setkind{student}" in self.main_tex()

    def test_an_extra_is_a_spare(self):
        """A spare is printed for whoever turns up without one, so it
        is owned by nobody until somebody writes an id on it. Recorded
        as a student it would become an attempt by the person whose
        name happened to be on the handout it was copied from."""
        class Spare:
            blank_name = True
            name = ""
            section = ""
            sid = ""
            versions = [("AD", 607)]

        tex = self.main_tex(extras=[Spare()])
        assert r"\setkind{spare}" in tex

    def test_a_spare_is_one_sided(self):
        """DESIGN 40: each skill of a spare on a sheet of its own, the
        padding after every skill rather than once after the paper."""
        import re

        class Spare:
            blank_name = True
            name = ""
            section = ""
            sid = ""
            versions = [("AD", 607), ("SU", 608)]

        spare = self.main_tex(extras=[Spare()]).split(r"\setkind{spare}")[1]
        steps = re.findall(r"\\(skillpage|preparefornextstudent)", spare)
        assert steps == ["skillpage", "preparefornextstudent"] * 2

    def test_a_student_s_paper_is_still_two_sided(self):
        import re
        publication = pub_mod.Publication(
            course="TEST 101", semester="Fall", professor="Nobody",
            title="Checkpoint", date="2026-01-01", bank_path="")

        class Handout:
            blank_name = False
            name = "Ada"
            section = "1"
            sid = "111"
            versions = [("AD", 607), ("SU", 608)]

        tex = assemble_mod.main_tex(publication, [Handout()], [], None)
        steps = re.findall(r"\\(skillpage|preparefornextstudent)",
                           tex.split(r"\setkind{student}")[1])
        assert steps == ["skillpage", "skillpage", "preparefornextstudent"]

    def test_a_key_is_a_key(self):
        tex = self.main_tex(keys={"copies": 1, "versions": [("AD", 607)]})
        assert r"\setkind{key}" in tex

    def test_main_tex_carries_no_fallback_for_an_older_theme(self):
        """DESIGN 45.4: an older theme is refused before anything is
        compiled (`theme.load`), so main.tex no longer carries
        \\providecommand stand-ins for what one might lack."""
        assert r"\providecommand" not in self.main_tex()


# --------------------------------------------------------- what TeX writes --

pdflatex = find_pdflatex()


def one_page_and_two_page_students():
    """Ada takes one skill and so ends on an odd page, which forces a
    padding sheet. That is the case the index has to step over.

    Nine-digit ids, as the real ones are. With `sid="111"` the id
    field was narrower than the grading box, so a bug that reported
    the box's width for every mark still produced a rectangle wide
    enough to cover the id -- and the pixel test saw nothing wrong.
    A fixture smaller than the thing it stands for hides the bugs
    that are about size.
    """
    return roster_mod.Roster([
        roster_mod.Student(name="Ada", section="1", skills=["AD"],
                           sid="800000111"),
        roster_mod.Student(name="Bo", section="1", skills=["AD", "SU"],
                           sid="800000222"),
    ])


def build_and_compile(bank_dir, tmp_path, **options):
    chart = tmp_path / "seating.toml"
    chart.write_text('[[group]]\nseats = ["Ada", "Bo"]\n', encoding="utf-8")
    publication = pub_mod.Publication(
        course="TEST 101", semester="Fall", professor="Nobody",
        title="Checkpoint", date="2026-01-01", bank_path=bank_dir,
        keys=True, key_copies=1, **options)
    out = str(tmp_path / "out")
    source, _ = theme.load(bank_dir)
    assemble_mod.assemble(publication, one_page_and_two_page_students(),
                          seating.load(str(chart)), out, source,
                          rng=random.Random(1), run_seed=4242, run_id=7)
    for _ in range(2):
        subprocess.run([pdflatex, "-interaction=nonstopmode",
                        "-halt-on-error", "main.tex"],
                       cwd=out, capture_output=True, timeout=300)
    assert os.path.isfile(os.path.join(out, "main.pdf"))
    return out


@pytest.fixture(scope="class")
def compiled(bank_dir, tmp_path_factory):
    """One build, compiled once, shared by the tests below.

    `scope="class"` because pdflatex is seconds and these all ask
    questions about the same document.
    """
    return build_and_compile(bank_dir, tmp_path_factory.mktemp("pages"))


@pytest.fixture(scope="class")
def compiled_without_codes(bank_dir, tmp_path_factory):
    return build_and_compile(bank_dir, tmp_path_factory.mktemp("nocodes"),
                             codes=False)


@pytest.fixture(scope="class")
def compiled_with_a_spare(bank_dir, tmp_path_factory):
    return build_and_compile(bank_dir, tmp_path_factory.mktemp("spare"),
                             spares=(pub_mod.Spare(skills=("AD", "SU")),))


@pytest.mark.skipif(not pdflatex, reason="no pdflatex")
class TestASpareIsOneSided:
    """DESIGN 40, in the PDF: every sheet a spare's skill starts on has
    nothing on its back. Checked against the pages themselves, not only
    against the index's gaps."""

    def test_each_skill_starts_a_front_with_a_blank_back(
            self, compiled_with_a_spare):
        pdfium = pytest.importorskip("pypdfium2")
        pdf = pdfium.PdfDocument(os.path.join(compiled_with_a_spare,
                                              "main.pdf"))
        index = pageindex.load(compiled_with_a_spare)
        spare = sorted(n for n, p in index.pages.items() if p.kind == "spare")
        assert [index.get(n).slug for n in spare] == ["AD", "SU"], (
            "the fixture's skills are one page each; this test assumes it")
        for n in spare:
            assert n % 2 == 1, f"spare page {n} is on the back of a sheet"
            back = pdf[n].get_textpage().get_text_range().strip()
            assert not back, f"the back of spare page {n} has {back[:40]!r}"


@pytest.mark.skipif(not pdflatex, reason="no pdflatex")
class TestWhatACompileWrites:
    def test_the_index_is_written_beside_the_pdf(self, compiled):
        assert os.path.isfile(os.path.join(compiled, pageindex.FILENAME))

    def test_the_run_number_is_the_one_the_build_was_given(self, compiled):
        assert pageindex.load(compiled).run_id == 7

    def test_every_student_page_names_its_owner(self, compiled):
        index = pageindex.load(compiled)
        owners = {p.sid for p in index.pages.values() if p.kind == "student"}
        assert owners == {"800000111", "800000222"}

    def test_the_index_covers_every_page_of_the_pdf(self, compiled):
        """Between the lines and the gaps, nothing is unaccounted for.
        A page neither indexed nor blank is a page a scan could not
        place at all."""
        pdfium = pytest.importorskip("pypdfium2")
        pdf = pdfium.PdfDocument(os.path.join(compiled, "main.pdf"))
        index = pageindex.load(compiled)
        assert set(index.pages) | set(index.blanks(total=len(pdf))) == \
            set(range(1, len(pdf) + 1))

    def test_the_key_pages_are_marked_as_keys(self, compiled):
        index = pageindex.load(compiled)
        keys = [p for p in index.pages.values() if p.kind == "key"]
        assert keys, "the build asked for a key and the index has none"
        assert all(not p.sid for p in keys)
        assert all(not p.gradable for p in keys)

    def test_a_key_has_no_id_field(self, compiled):
        """His words, 2026-12-11: the ID "shouldn't be on the keys, ever".
        Read off the PDF, not the source: no "ID:" on a key page, and no
        id mark in the index for one, while every student page has both."""
        pdfium = pytest.importorskip("pypdfium2")
        pdf = pdfium.PdfDocument(os.path.join(compiled, "main.pdf"))
        index = pageindex.load(compiled)
        kinds = {}
        for n, p in index.pages.items():
            text = pdf[n - 1].get_textpage().get_text_range()
            kinds.setdefault(p.kind, []).append(("ID:" in text, "id" in p.marks))
        assert kinds["key"] and kinds["student"]
        assert all(pair == (False, False) for pair in kinds["key"]), kinds["key"]
        assert all(pair == (True, True) for pair in kinds["student"])

    def test_a_padding_page_is_a_gap_and_not_a_line(self, compiled):
        """The whole reason the index is written from the footer.
        \\preparefornextstudent pads under \\pagestyle{empty}, which has
        no footer, so a blank writes nothing. If it ever did, every
        page after it would be attributed to the wrong student.

        Ada takes one skill, so her paper ends on an odd page and the
        run is guaranteed to contain one."""
        index = pageindex.load(compiled)
        assert index.blanks(), "no padding page, so this proves nothing"

    def test_the_gaps_really_are_empty_pages(self, compiled):
        """Checked against the PDF rather than trusted: a gap proves
        the index skipped a number, not that the page is blank."""
        pdfium = pytest.importorskip("pypdfium2")
        pdf = pdfium.PdfDocument(os.path.join(compiled, "main.pdf"))
        index = pageindex.load(compiled)
        for n in index.blanks(total=len(pdf)):
            text = pdf[n - 1].get_textpage().get_text_range().strip()
            assert not text, f"page {n} is a gap but has {text[:40]!r} on it"

    def test_turning_the_codes_off_does_not_empty_the_index(
            self, compiled, compiled_without_codes):
        """Two unrelated decisions. Keeping `\\cipwriteindex` inside
        `\\ifcipcodeon` would mean a run printed without a symbol also
        recorded nothing about its pages -- and an empty index does
        not read as "no codes", it reads as a run with no pages.

        Written because a mutation that tied them together passed
        every other test here."""
        full = pageindex.load(compiled)
        bare = pageindex.load(compiled_without_codes)
        assert bare.pages, "codes off, and the index came out empty"
        assert sorted(bare.pages) == sorted(full.pages)
        assert bare.run_id == full.run_id

    def test_with_the_codes_off_there_is_nothing_to_scan(
            self, compiled_without_codes):
        """The other half: the index is unchanged, the symbol is gone.
        Without this the test above would also pass if `codes=False`
        quietly did nothing."""
        pdfium = pytest.importorskip("pypdfium2")
        zxingcpp = pytest.importorskip("zxingcpp")
        pdf = pdfium.PdfDocument(
            os.path.join(compiled_without_codes, "main.pdf"))
        for n in sorted(pageindex.load(compiled_without_codes).pages):
            image = pdf[n - 1].render(scale=200 / 72).to_pil()
            assert not zxingcpp.read_barcodes(image), \
                f"page {n} still carries a code"

    def test_every_paper_records_a_name_and_an_id(self, compiled):
        """A blank-name run writes both by hand, and both get cropped
        and shown during review -- two independent reads of who the
        paper belongs to. A key belongs to nobody and has no id field
        (`test_a_key_has_no_id_field`), so it has a name and no id."""
        index = pageindex.load(compiled)
        for entry in index.pages.values():
            assert "name" in entry.marks, f"page {entry.page} has no name"
            if entry.kind != "key":
                assert "id" in entry.marks, f"page {entry.page} has no id"

    def test_the_three_marks_measure_three_different_things(self, compiled):
        """A name, nine digits and a 20pt square are not the same
        width. They were: one save box serves all three and the
        writes are deferred, so every mark reported whichever was
        measured last.

        The pixel test below passed throughout, because a rectangle
        that is too narrow still lands on ink."""
        index = pageindex.load(compiled)
        for entry in index.pages.values():
            if entry.kind == "key":
                continue
            widths = {label: entry.marks[label].width
                      for label in ("name", "id", "box")}
            assert len(set(widths.values())) == 3, \
                f"page {entry.page}: {widths}"

    def test_each_rectangle_holds_its_whole_element(self, compiled):
        """Ink inside, white immediately outside.

        "Is there ink in here" alone cannot tell a rectangle that fits
        from one that covers the first third of what it is meant to
        cover. All three of these are followed by white space on the
        page, so a correct right edge has white just beyond it and a
        short one has the element still running."""
        pdfium = pytest.importorskip("pypdfium2")
        numpy = pytest.importorskip("numpy")
        pdf = pdfium.PdfDocument(os.path.join(compiled, "main.pdf"))
        index = pageindex.load(compiled)
        checked = 0
        for entry in index.pages.values():
            if entry.kind == "key":
                continue                  # keys print no name or id
            page = pdf[entry.page - 1]
            grey = page.render(scale=200 / 72).to_pil().convert("L")
            for label in ("name", "id", "box"):
                left, top, right, bottom = entry.marks[label].rect(
                    200, page.get_height())
                inside = numpy.asarray(grey.crop(
                    (round(left), round(top), round(right), round(bottom))),
                    dtype=float)
                assert inside.size, f"page {entry.page} {label}: off-page"
                assert (inside < 128).sum() > 10, \
                    f"page {entry.page} {label}: the rectangle holds no ink"

                beyond = numpy.asarray(grey.crop(
                    (round(right) + 1, round(top),
                     round(right) + 7, round(bottom))), dtype=float)
                assert (beyond < 128).sum() == 0, \
                    (f"page {entry.page} {label}: ink continues past the "
                     f"right edge, so the rectangle is too narrow")
                checked += 1
        assert checked, "no page carried all three marks"

    def test_the_recorded_rectangle_lands_on_the_grading_box(self, compiled):
        """Checked by ink, because a coordinate system can be wrong in
        a way that still produces plausible numbers -- and this one
        was: the first version measured the box inside the group the
        footer is built in, and the deferred write read a void
        register, giving the right position and a width of zero.

        The box is a thick rounded outline filled white. So inside the
        rectangle there must be dark pixels around the edge and almost
        none in the middle. A rectangle on blank paper has none at
        all; one that slid onto the skill slug beside it has them in
        the middle.
        """
        pdfium = pytest.importorskip("pypdfium2")
        numpy = pytest.importorskip("numpy")
        pdf = pdfium.PdfDocument(os.path.join(compiled, "main.pdf"))
        index = pageindex.load(compiled)
        boxed = [p for p in index.pages.values() if p.box]
        assert boxed, "no page recorded a grading box"

        for entry in boxed:
            page = pdf[entry.page - 1]
            left, top, right, bottom = entry.box.rect(200, page.get_height())
            image = page.render(scale=200 / 72).to_pil().convert("L")
            crop = numpy.asarray(
                image.crop((round(left), round(top),
                            round(right), round(bottom))), dtype=float)
            assert crop.size, f"page {entry.page}: the rectangle is off-page"
            dark = crop < 128
            inset = max(1, min(crop.shape) // 4)
            middle = dark[inset:-inset, inset:-inset]
            assert dark.sum() - middle.sum() > 20, \
                f"page {entry.page}: no box outline inside the rectangle"
            assert middle.sum() < middle.size * 0.2, \
                f"page {entry.page}: the rectangle is not on an empty box"

    def test_measuring_the_box_does_not_move_anything(self, compiled,
                                                      tmp_path):
        """Instrumenting the footer must leave the page alone.

        The first version drew the *measured copy* of the box with
        `\\usebox`, and the box and the skill slug beside it shifted
        about 0.8mm -- `\\roundbox` ends in `\\xspace`, which decides
        whether to add a space by looking at what comes next, and
        inside a save box what comes next is the end of the box.

        3,344 pixels out of 8.4 million, all in one corner. Small
        enough to miss by eye on every page of a print run, which is
        why it is a test rather than a look.
        """
        pdfium = pytest.importorskip("pypdfium2")
        numpy = pytest.importorskip("numpy")

        plain = tmp_path / "plainbox"
        shutil.copytree(compiled, plain)
        sty = plain / "printit.sty"
        text = sty.read_text(encoding="utf-8")
        for marker, bare in ((r"\cipmark{box}{\roundbox{20pt}}",
                              r"\roundbox{20pt}"),
                             (r"\cipmark{name}{\cipfittedname}",
                              r"\cipfittedname"),
                             (r"\cipmark{id}{\cipidfield}", r"\cipidfield")):
            assert text.count(marker) == 1, f"{marker} moved"
            text = text.replace(marker, bare)
        sty.write_text(text, encoding="utf-8")
        for _ in range(2):
            subprocess.run([pdflatex, "-interaction=nonstopmode",
                            "-halt-on-error", "main.tex"],
                           cwd=plain, capture_output=True, timeout=300)

        was = pdfium.PdfDocument(str(plain / "main.pdf"))
        now = pdfium.PdfDocument(os.path.join(compiled, "main.pdf"))
        assert len(was) == len(now)
        for n in range(min(len(was), 4)):
            a = numpy.asarray(was[n].render(scale=150 / 72).to_pil()
                              .convert("L"), dtype=int)
            b = numpy.asarray(now[n].render(scale=150 / 72).to_pil()
                              .convert("L"), dtype=int)
            moved = int((numpy.abs(a - b) > 8).sum())
            assert moved == 0, \
                f"page {n + 1}: {moved} pixels moved when the box was measured"

    def test_the_symbol_is_still_one_version_1(self, compiled):
        """21 modules, and the whole size argument rests on it.

        A version-1 symbol holds 14 bytes at level M. Past that the
        encoder silently moves to version 2, which is 25 modules --
        and because the height is fixed, more modules means each one
        is *smaller*, so the symbol stops reading at 9mm. Nothing
        errors; it just quietly becomes unscannable.

        Counted off the render rather than from the version tables,
        which have been misread here before.
        """
        pdfium = pytest.importorskip("pypdfium2")
        zxingcpp = pytest.importorskip("zxingcpp")
        numpy = pytest.importorskip("numpy")
        pdf = pdfium.PdfDocument(os.path.join(compiled, "main.pdf"))
        image = pdf[0].render(scale=600 / 72).to_pil()
        found = zxingcpp.read_barcodes(image)
        assert found, "page 1 carries no readable code"
        p = found[0].position
        xs = [p.top_left.x, p.top_right.x, p.bottom_left.x, p.bottom_right.x]
        ys = [p.top_left.y, p.top_right.y, p.bottom_left.y, p.bottom_right.y]
        across = max(max(xs) - min(xs), max(ys) - min(ys))

        # A module, measured off the page. The top-left finder's bar
        # is exactly 7 modules wide, so the first dark run along the
        # symbol's top edge gives the module size without assuming
        # the answer -- which the first version of this test did,
        # dividing the width by 21 and then checking it was 21.
        grey = numpy.asarray(image.convert("L"), dtype=float)
        row = grey[round(min(ys) + across * 0.5 / 21),
                   round(min(xs)):round(max(xs)) + 1] < 128
        assert row[0], "the symbol's top-left corner is not dark"
        bar = int(numpy.argmin(row))        # first light pixel
        module_px = bar / 7.0
        modules = round(across / module_px)
        assert modules == 21, \
            (f"{modules} modules, so not version 1 -- the payload has "
             f"outgrown what level M holds and the symbol is now finer "
             f"than 9mm can carry")

    def test_the_code_on_a_page_resolves_to_that_page(self, compiled):
        """The claim the short payload rests on, read back off the
        page at 200dpi -- the low end of the instructor's copier.
        \\thepage is expanded while the footer is built inside the
        output routine, which is correct in principle and had never
        been checked against a rendered page."""
        pdfium = pytest.importorskip("pypdfium2")
        zxingcpp = pytest.importorskip("zxingcpp")
        pdf = pdfium.PdfDocument(os.path.join(compiled, "main.pdf"))
        index = pageindex.load(compiled)
        for n, entry in sorted(index.pages.items()):
            image = pdf[n - 1].render(scale=200 / 72).to_pil()
            found = [c.text for c in zxingcpp.read_barcodes(image)]
            assert found, f"page {n} carries no readable code"
            assert pageindex.read_payload(found[0]) == (index.run_id, n)
            assert entry.page == n

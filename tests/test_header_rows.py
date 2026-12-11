"""DESIGN 45: the top of a printed page.

Two halves. The theme, compiled from documents written the way a person
writes one by hand -- because `printit.sty` is a by-hand system first and
printit's target second -- and `main.tex`, read as text, for what printit
writes into it for each switch.

The names, ids and instructors here are invented.
"""

import os
import random
import subprocess

import pytest

from checkit_printit import assemble as assemble_mod
from checkit_printit import publication as pub_mod
from checkit_printit import theme
from checkit_printit.compile import find_pdflatex

pdflatex = find_pdflatex()

DESCRIPTIONS = (
    r"\setskilldesc[Violet]{W2}{I can compute addition of multi-digit "
    r"whole numbers using non-standard addition algorithms.}" "\n"
    r"\setskilldesc[Red]{FCP}{I can perform the fundamental calculations.}"
    "\n")


def compile_doc(folder, body, options=""):
    """Compile `body` against the packaged theme, as a person would.

    Returns `(pdf, log)`: the pypdfium2 document, or None when no PDF
    came out, and the log's text.
    """
    folder.mkdir(parents=True, exist_ok=True)
    source, _ = theme.load()
    figures, _ = theme.figures_source()
    (folder / theme.THEME_FILENAME).write_text(source, encoding="utf-8")
    (folder / theme.FIGURES_FILENAME).write_text(figures, encoding="utf-8")
    (folder / "Skill Descriptions.tex").write_text(DESCRIPTIONS,
                                                   encoding="utf-8")
    pkg = f"\\usepackage[{options}]{{printit}}" if options else \
        r"\usepackage{printit}"
    (folder / "main.tex").write_text(
        "\\documentclass[12pt,twoside]{article}\n" + pkg + "\n"
        "\\acadclass{MAT 106}\n\\date{Fall 26}\n"
        "\\author{Pemberton-Thistlewaite}\n\\title{SC 12/7}\n"
        "\\begin{document}\n" + body + "\n\\end{document}\n",
        encoding="utf-8")
    subprocess.run([pdflatex, "-interaction=nonstopmode", "-halt-on-error",
                    "main.tex"], cwd=str(folder), capture_output=True,
                   timeout=300)
    log = folder / "main.log"
    log_text = log.read_text(encoding="utf-8", errors="replace") \
        if log.is_file() else ""
    pdf_path = folder / "main.pdf"
    if not pdf_path.is_file():
        return None, log_text
    pdfium = pytest.importorskip("pypdfium2")
    return pdfium.PdfDocument(str(pdf_path)), log_text


def text_of(pdf, n=0):
    return pdf[n].get_textpage().get_text_range()


def top_of(pdf, word, n=0):
    """The top of `word`'s first letter on page `n`, in points from the
    bottom, or None when it is not on the page."""
    tp = pdf[n].get_textpage()
    hit = tp.search(word, match_case=True).get_next()
    return None if not hit else tp.get_charbox(hit[0])[3]


def size_of(pdf, word, n=0):
    import pypdfium2.raw as raw
    tp = pdf[n].get_textpage()
    hit = tp.search(word, match_case=True).get_next()
    return raw.FPDFText_GetFontSize(tp.raw, hit[0])


def paper(name="Ada Lovelace", sect="820", sid=None, skill=r"\skillheader{W2}",
          more=""):
    lines = [f"\\setname{{{name}}}", f"\\setsect{{{sect}}}"]
    if sid is not None:
        lines.append(f"\\setsid{{{sid}}}")
    return "\n".join(lines) + "\n" + skill + "\nSome work.\n" + more


@pytest.mark.skipif(not pdflatex, reason="no pdflatex")
class TestTheThreeCommandsReadAlike:
    """45.3: a value prints, `Blank` asks for it, empty means none."""

    @pytest.mark.parametrize("spelling", ["BLANK", " blank ", "bLaNk"])
    def test_blank_is_blank_however_it_is_written(self, tmp_path, spelling):
        pdf, log = compile_doc(tmp_path / "b", paper(name=spelling))
        assert pdf, log[-2000:]
        assert spelling.strip() not in text_of(pdf), \
            f"{spelling!r} was printed as a name"

    def test_an_empty_name_has_no_name_field(self, tmp_path):
        pdf, log = compile_doc(tmp_path / "n", paper(name=""))
        assert pdf, log[-2000:]
        assert "Name:" not in text_of(pdf)

    def test_a_document_that_never_mentions_an_id_has_none(self, tmp_path):
        """His own documents never said \\setsid. They print as they did
        before ids existed: no field, one header row."""
        pdf, log = compile_doc(tmp_path / "i", paper())
        assert pdf, log[-2000:]
        assert "ID:" not in text_of(pdf)
        assert top_of(pdf, "MAT") == top_of(pdf, "Fall")

    def test_an_empty_id_has_none(self, tmp_path):
        pdf, log = compile_doc(tmp_path / "e", paper(sid=""))
        assert pdf, log[-2000:]
        assert "ID:" not in text_of(pdf)

    @pytest.mark.parametrize("sid", ["Blank", "800123456"])
    def test_an_id_puts_it_on_a_second_row(self, tmp_path, sid):
        pdf, log = compile_doc(tmp_path / "r", paper(sid=sid))
        assert pdf, log[-2000:]
        assert "ID:" in text_of(pdf)
        assert top_of(pdf, "Fall") < top_of(pdf, "MAT") - 10, \
            "term and instructor are not on a row of their own"
        assert top_of(pdf, "ID:") < top_of(pdf, "Name:") - 10

    def test_both_rows_are_one_size(self, tmp_path):
        """His words: "I want them the same size"."""
        pdf, log = compile_doc(tmp_path / "s", paper(sid="800123456"))
        assert pdf, log[-2000:]
        sizes = {w: round(size_of(pdf, w), 1)
                 for w in ("Name:", "MAT", "ID:", "Fall", "Pemberton")}
        assert len(set(sizes.values())) == 1, sizes

    def test_a_later_sheet_has_one_row_and_no_id(self, tmp_path):
        """45.5: every sheet after a skill's first, whatever it asks for."""
        pdf, log = compile_doc(tmp_path / "l", paper(
            sid="Blank", more="\\newpage\nMore work.\n"))
        assert pdf, log[-2000:]
        assert len(pdf) == 2
        assert "ID:" not in text_of(pdf, 1)
        assert top_of(pdf, "MAT", 1) == top_of(pdf, "Fall", 1)

    def test_a_blank_section_is_asked_for_on_two_rows(self, tmp_path):
        pdf, log = compile_doc(tmp_path / "t",
                               paper(sect="Blank", sid="Blank"))
        assert pdf, log[-2000:]
        assert "Section:" in text_of(pdf)

    def test_a_blank_section_is_dropped_on_one_row(self, tmp_path):
        pdf, log = compile_doc(tmp_path / "o", paper(sect="Blank", sid=""))
        assert pdf, log[-2000:]
        assert "Section:" not in text_of(pdf)
        assert "Blank" not in text_of(pdf)

    def test_an_empty_section_is_dropped(self, tmp_path):
        pdf, log = compile_doc(tmp_path / "d", paper(sect="", sid="Blank"))
        assert pdf, log[-2000:]
        assert "Section:" not in text_of(pdf)

    def test_a_key_has_no_id_even_when_asked(self, tmp_path):
        """A key written by hand that still says \\setsid{Blank}."""
        pdf, log = compile_doc(tmp_path / "k", "\\setboolean{anstoggle}{true}\n"
                               + paper(name="Key", sid="Blank"))
        assert pdf, log[-2000:]
        assert "ID:" not in text_of(pdf)


@pytest.mark.skipif(not pdflatex, reason="no pdflatex")
class TestThePackageOptions:
    def test_noqrcode_is_an_option(self, tmp_path):
        pdf, log = compile_doc(tmp_path / "q", paper(), options="noqrcode")
        assert pdf, log[-2000:]

    @pytest.mark.parametrize("option", ["nocode", "noid", "noqrcod"])
    def test_an_option_the_theme_does_not_know_stops_the_compile(
            self, tmp_path, option):
        """It used to be ignored, so a misspelt `noqrcod` printed the
        code without a word."""
        pdf, log = compile_doc(tmp_path / option, paper(), options=option)
        assert pdf is None
        assert option in log and "printit" in log


@pytest.mark.skipif(not pdflatex, reason="no pdflatex")
class TestTheSkillHeader:
    """45.5, items 5 to 7."""

    def test_a_long_title_leads_the_description(self, tmp_path):
        pdf, log = compile_doc(tmp_path / "f", paper(
            skill=r"\skillheader[Fundamentals Checkpoint]{FCP}"))
        assert pdf, log[-2000:]
        text = " ".join(text_of(pdf).split())
        assert "Fundamentals Checkpoint: I can perform" in text
        assert "FCP" in text

    def test_the_long_title_is_in_the_description_s_grey(self, tmp_path):
        """His call, 2026-12-11: bold Red on Red's tint was 3.1:1, under
        the 4.5:1 bold text this size needs. Read off the PDF: the fill
        colour of the title's first letter is the description's."""
        import ctypes
        import pypdfium2.raw as raw
        pdf, log = compile_doc(tmp_path / "g", paper(
            skill=r"\skillheader[Fundamentals Checkpoint]{FCP}"))
        assert pdf, log[-2000:]
        tp = pdf[0].get_textpage()

        def fill(word):
            index = tp.search(word, match_case=True).get_next()[0]
            rgba = [ctypes.c_uint() for _ in range(4)]
            assert raw.FPDFText_GetFillColor(tp.raw, index,
                                             *map(ctypes.byref, rgba))
            return tuple(c.value for c in rgba[:3])

        assert fill("Fundamentals") == fill("perform")

    @pytest.mark.parametrize("slug", ["W2", "FCP"])
    def test_the_slug_has_the_same_room_on_both_sides(self, tmp_path, slug):
        """His question: "is it possible to make the left margin on the
        slug and the right margin via latex code, no matter the width of
        the slug text?" Measured on the rendered page, in ink: within
        half a millimetre, which is the letters' own side bearings."""
        pdf, log = compile_doc(tmp_path / slug,
                               paper(skill=f"\\skillheader{{{slug}}}"))
        assert pdf, log[-2000:]
        left, right = slug_room(pdf)
        assert abs(left - right) < 0.5, (left, right)
        assert 3.0 < left < 5.0, left

    def test_the_stx_wrappers_come_with_the_theme(self, tmp_path):
        r"""Moved out of main.tex's preamble (45.4): a document written
        against the theme alone can use them."""
        pdf, log = compile_doc(tmp_path / "x", paper(
            more=r"\stxKnowl{known}\stxTitle{titled}\stxOuttro{out}"))
        assert pdf, log[-2000:]
        assert "known" in text_of(pdf)


def slug_room(pdf, dpi=600):
    """Millimetres of the skill's colour left and right of the slug's
    ink, inside its block."""
    from collections import Counter
    mm = dpi / 25.4
    img = pdf[0].render(scale=dpi / 72).to_pil().convert("RGB")
    # The skill header sits in the top third, left half.
    crop = img.crop((0, 0, img.width // 2, img.height // 3))
    w, h = crop.size
    px = crop.load()
    sat = lambda c: max(c) - min(c)
    colour = Counter(px[x, y] for x in range(0, w, 3) for y in range(0, h, 3)
                     if sat(px[x, y]) > 60).most_common(1)[0][0]
    near = lambda c: sum(abs(a - b) for a, b in zip(c, colour)) < 40
    white = lambda c: min(c) > 240
    cols = [x for x in range(w) if any(near(px[x, y]) for y in range(0, h, 2))]
    x0 = min(cols)
    probe = x0 + int(1.5 * mm)
    rows = [y for y in range(h) if near(px[probe, y])]
    top, bottom = min(rows), max(rows)
    band = range(top + (bottom - top) // 5, bottom - (bottom - top) // 5)

    def colour_or_white(x):
        return sum(near(px[x, y]) or white(px[x, y]) for y in band) / len(band)

    seam = next(x for x in range(x0 + 1, w) if colour_or_white(x) < 0.05)
    ink = [x for x in range(x0, seam) if any(white(px[x, y]) for y in band)]
    return (min(ink) - x0) / mm, (seam - max(ink)) / mm


# ------------------------------------------------------- what main.tex says --

class Student:
    blank_name = False
    name = "Ada Lovelace"
    section = "820"
    sid = "806001"
    versions = [("AD", 607)]


class Spare:
    blank_name = True
    name = ""
    section = ""
    sid = ""
    versions = [("AD", 608)]


def main_tex(keys=None, student=Student, **options):
    publication = pub_mod.Publication(
        course="TEST 101", semester="Fall", professor="Nobody",
        title="Checkpoint", date="2026-01-01", bank_path="", **options)
    return assemble_mod.main_tex(publication, [student()], [Spare()], keys)


def block(tex, kind):
    return tex.split(f"\\setkind{{{kind}}}")[0].rsplit(r"\setname", 1)[1]


class TestWhatEachSwitchWrites:
    """45.4, one row of the table each."""

    def test_both_id_switches_on(self):
        tex = main_tex()
        assert r"\setsid{806001}" in block(tex, "student")
        assert r"\setsid{Blank}" in block(tex, "spare")

    def test_print_ids_off_asks_the_student(self):
        tex = main_tex(print_ids=False)
        assert r"\setsid{Blank}" in block(tex, "student")

    def test_write_in_off_leaves_the_spare_without(self):
        tex = main_tex(writein_ids=False)
        assert r"\setsid{}" in block(tex, "spare")

    def test_both_off_is_no_id_anywhere(self):
        tex = main_tex(print_ids=False, writein_ids=False)
        assert r"\setsid{}" in block(tex, "student")
        assert r"\setsid{}" in block(tex, "spare")

    def test_print_ids_does_not_depend_on_print_names(self):
        """Print names off reaches main_tex as `blank_name` on each
        handout (`assemble` sets it from the publication)."""
        class Unnamed(Student):
            blank_name = True
        tex = main_tex(names=False, student=Unnamed)
        assert block(tex, "student").startswith("{Blank}")
        assert r"\setsid{806001}" in block(tex, "student")

    def test_a_student_with_no_id_is_asked_for_one(self):
        class NoId(Student):
            sid = ""
        tex = main_tex(student=NoId)
        assert r"\setsid{Blank}" in block(tex, "student")

    def test_a_spare_is_asked_for_its_section(self):
        assert r"\setsect{Blank}" in block(main_tex(), "spare")

    def test_a_student_with_no_section_is_not(self):
        class NoSection(Student):
            section = ""
        assert r"\setsect{}" in block(main_tex(student=NoSection), "student")

    def test_a_key_has_neither(self):
        tex = main_tex(keys={"copies": 1, "versions": [("AD", 607)]})
        key = tex.split(r"\setkind{key}")[0].rsplit(r"\setname{Key}", 1)[1]
        assert r"\setsect{}" in key and r"\setsid{}" in key

    def test_no_scan_code_is_a_package_option(self):
        tex = main_tex(codes=False)
        assert r"\usepackage[noqrcode]{printit}" in tex
        assert r"\cipcodeonfalse" not in tex

    def test_the_preamble_is_what_a_person_would_write(self):
        """45.4: the compatibility block is gone, and no switch is
        written for the whole document."""
        tex = main_tex(codes=False, print_ids=False, writein_ids=False)
        preamble = tex.split(r"\begin{document}")[0]
        assert r"\providecommand" not in preamble
        assert r"\cipidfalse" not in tex
        assert "%" not in preamble


class TestTheSwitchesAreStored:
    def test_a_job_file_round_trips_both(self, bank_dir, tmp_path,
                                         monkeypatch):
        from checkit_printit import course as course_mod
        from checkit_printit import printjob
        monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path / "home"))
        course_mod.init("P", bank=str(bank_dir), adopt=None)
        draft = dict(printjob.DEFAULTS)
        draft.update({"title": "T", "date": "2026-01-01",
                      "print_ids": False, "writein_ids": True})
        folder = printjob.write_job("P", draft, course_name="TEST 101",
                                    root=str(tmp_path / "jobs"))
        back = pub_mod.load(os.path.join(folder, "publication.toml"))
        assert back.print_ids is False and back.writein_ids is True

    @pytest.mark.parametrize("old,want", [("true", True), ("false", False)])
    def test_an_older_file_s_ids_sets_both(self, bank_dir, tmp_path, old,
                                           want):
        """Principle 9: a file from before the split meant both."""
        path = tmp_path / "publication.toml"
        path.write_text(
            '[course]\nname = "TEST 101"\ntitle = "T"\ndate = "2026-01-01"\n'
            "\n[bank]\npath = '" + str(bank_dir) + "'\n"
            f"\n[print]\nids = {old}\n", encoding="utf-8")
        back = pub_mod.load(str(path))
        assert back.print_ids is want and back.writein_ids is want


class TestTheDraftFile:
    def test_an_older_draft_s_ids_sets_both(self, tmp_path):
        from checkit_printit import printjob
        path = tmp_path / "job.toml"
        path.write_text('import_from = ""\nids = false\n', encoding="utf-8")
        draft = printjob._load_file(str(path))
        assert draft["print_ids"] is False and draft["writein_ids"] is False

    def test_a_request_naming_ids_is_refused(self):
        """It would otherwise vanish without a word, and the switch the
        sender meant to turn off would stay on."""
        from checkit_printit import printjob
        with pytest.raises(printjob.PrintJobError, match="print_ids"):
            printjob._complete({"ids": False})


class TestAnOlderThemeIsRefused:
    def test_a_bank_copy_from_before_45_stops_the_build(self, tmp_path):
        bank = tmp_path / "bank"
        (bank / theme.BANK_DIR).mkdir(parents=True)
        (bank / theme.BANK_DIR / theme.THEME_FILENAME).write_text(
            "\\ProvidesPackage{printit}\n", encoding="utf-8")
        with pytest.raises(theme.ThemeError) as caught:
            theme.load(str(bank))
        assert "install" in str(caught.value) and "--force" in str(caught.value)

    def test_the_packaged_theme_is_current(self, tmp_path):
        bank = tmp_path / "bank"
        (bank / theme.BANK_DIR).mkdir(parents=True)
        source, _ = theme.load()
        (bank / theme.BANK_DIR / theme.THEME_FILENAME).write_text(
            source, encoding="utf-8")
        assert theme.load(str(bank))[0] == source

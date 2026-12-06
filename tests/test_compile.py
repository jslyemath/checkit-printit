"""Running pdflatex, and believing it only when it succeeded.

RV-5 of the 2026-11-16 review: `compile_pdf` asked one question -- does
`main.pdf` exist? -- and never looked at pdflatex's exit code or removed
an earlier PDF. Built a second time with an error in the *preamble*,
pdflatex stops before it opens its output, the first build's PDF is
still there, and it was handed back as this build's. The platform
learned "a PDF existing is not a clean compile" in `wrapper/tikz.py`;
this was the second copy of the same code.

Real pdflatex, because the behaviour being tested is pdflatex's.
"""

import os
import shutil

import pytest

from checkit_printit import compile as compile_mod

pytestmark = pytest.mark.skipif(shutil.which("pdflatex") is None,
                                reason="needs pdflatex")

GOOD = "\\documentclass{article}\n\\begin{document}\nfirst\n\\end{document}\n"
BAD_PREAMBLE = ("\\documentclass{article}\n\\usepackage{no-such-package-xyz}\n"
                "\\begin{document}\nsecond\n\\end{document}\n")
BAD_LATE = ("\\documentclass{article}\n\\begin{document}\npage one\\newpage\n"
            "\\undefinedmacroxyz\n\\end{document}\n")


def write(folder, text):
    with open(os.path.join(folder, "main.tex"), "w", encoding="utf-8") as f:
        f.write(text)


def test_a_clean_document_compiles(tmp_path):
    write(tmp_path, GOOD)
    assert os.path.isfile(compile_mod.compile_pdf(str(tmp_path)))


def test_an_error_in_the_preamble_is_not_last_week_s_pdf(tmp_path):
    write(tmp_path, GOOD)
    compile_mod.compile_pdf(str(tmp_path))
    write(tmp_path, BAD_PREAMBLE)
    with pytest.raises(compile_mod.CompileError):
        compile_mod.compile_pdf(str(tmp_path))


def test_the_stale_pdf_is_not_left_to_be_mistaken_for_this_one(tmp_path):
    """Somebody opening the folder by hand should not find it either."""
    write(tmp_path, GOOD)
    compile_mod.compile_pdf(str(tmp_path))
    write(tmp_path, BAD_PREAMBLE)
    with pytest.raises(compile_mod.CompileError):
        compile_mod.compile_pdf(str(tmp_path))
    assert not os.path.exists(tmp_path / "main.pdf")


def test_an_error_after_the_first_page_is_refused(tmp_path):
    write(tmp_path, BAD_LATE)
    with pytest.raises(compile_mod.CompileError):
        compile_mod.compile_pdf(str(tmp_path))


def test_an_error_only_on_the_second_pass_is_refused(tmp_path):
    """The case only the exit code catches. Pass one succeeds and writes
    a PDF; pass two, reading the labels pass one wrote, fails before it
    ships a page -- so pass one's PDF is still there, looking finished.
    Errors that appear once cross-references resolve are exactly this."""
    write(tmp_path, "\\documentclass{article}\n\\begin{document}\nfirst\n"
                    "\\makeatletter\\@ifundefined{r@x}{}{\\undefinedmacroxyz}"
                    "\\makeatother\n\\label{x}\n\\end{document}\n")
    with pytest.raises(compile_mod.CompileError):
        compile_mod.compile_pdf(str(tmp_path))


def test_the_message_carries_the_first_error(tmp_path):
    write(tmp_path, BAD_PREAMBLE)
    with pytest.raises(compile_mod.CompileError, match="no-such-package-xyz"):
        compile_mod.compile_pdf(str(tmp_path))


# ------------------------------------------------ how far it has got (37.6) --

def marked(total):
    """A document of `total` pages, each preceded by the mark `assemble`
    writes before a skill page."""
    body = "\n".join(compile_mod.progress_mark(n, total) + f"\npage {n}\\newpage"
                     for n in range(1, total + 1))
    return f"\\documentclass{{article}}\n\\begin{{document}}\n{body}\n\\end{{document}}\n"


def test_the_marks_run_over_both_passes(tmp_path):
    """Half the bar for each pass, by marks: the first pass is as long as
    the second (26s and 24s on the 12/2 job), so it is not a moment to
    wait through before counting."""
    write(tmp_path, marked(4))
    seen = []
    compile_mod.compile_pdf(str(tmp_path), progress=seen.append)
    assert seen == [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1.0]


def test_the_marks_print_nothing(tmp_path):
    """Four pages, not eight: the mark is for the terminal only."""
    import pypdfium2 as pdfium
    write(tmp_path, marked(4))
    doc = pdfium.PdfDocument(compile_mod.compile_pdf(str(tmp_path)))
    try:
        assert len(doc) == 4
    finally:
        doc.close()


def test_a_document_without_marks_says_nothing_and_compiles(tmp_path):
    write(tmp_path, GOOD)
    seen = []
    assert os.path.isfile(compile_mod.compile_pdf(str(tmp_path), progress=seen.append))
    assert seen == []


def test_the_log_is_still_kept_whole(tmp_path):
    write(tmp_path, marked(2))
    compile_mod.compile_pdf(str(tmp_path), progress=lambda f: None)
    log = (tmp_path / "compile.log").read_text(encoding="utf-8")
    assert log.count("Output written on main.pdf") == 2
    assert compile_mod.progress_mark(2, 2).split("{")[1].rstrip("}") in log


def test_one_that_never_finishes_is_stopped_in_a_sentence(tmp_path, monkeypatch):
    """It was `subprocess.run(timeout=)`, whose TimeoutExpired was not a
    CompileError: the app said "Not built" with a Python traceback's
    worth of nothing."""
    write(tmp_path, "\\documentclass{article}\n\\begin{document}\n"
                    "\\def\\x{\\x}\\x\n\\end{document}\n")
    monkeypatch.setattr(compile_mod, "TIMEOUT", 3)
    with pytest.raises(compile_mod.CompileError, match="more than 3 seconds"):
        compile_mod.compile_pdf(str(tmp_path))

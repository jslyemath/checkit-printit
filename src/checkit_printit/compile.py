"""Running pdflatex over an assembled folder.

Shells out rather than using the `latex` PyPI package the original pipeline
depended on: that package is unmaintained, and "run a command in a directory"
does not need one.
"""

import os
import re
import shutil
import subprocess
import threading


class CompileError(Exception):
    pass


#: Twice, because the theme uses `lastpage` -- "Page 3 of 12" is wrong on the
#: first run, when the label does not exist yet.
PASSES = 2

TIMEOUT = 600

#: What `assemble` writes before each skill page, and what is read back
#: from pdflatex's output to say how far a build has got (DESIGN 37.6).
#: One function writes it and one pattern reads it, both here.
_MARK = "printit-progress"
_MARK_LINE = re.compile(re.escape(_MARK) + r" (\d+)/(\d+)")


def progress_mark(n, total):
    """The line before skill page `n` of `total`. `\\typeout` goes to the
    terminal only: nothing prints."""
    return f"\\typeout{{{_MARK} {int(n)}/{int(total)}}}"


def read_mark(line):
    """`(n, total)` from a line of pdflatex's output, or None."""
    found = _MARK_LINE.fullmatch(line.strip())
    return (int(found[1]), int(found[2])) if found else None


_TEX_MARK = re.compile(r"\\typeout\{" + re.escape(_MARK) + r" \d+/\d+\}")


def is_progress_mark(line):
    """Whether a line of `main.tex` is a mark `progress_mark` wrote."""
    return bool(_TEX_MARK.fullmatch(line.strip()))


#: The log is for reading, not for parsing, so a byte that decodes to nothing
#: sensible should cost one character and not the whole run.
DECODING = {"encoding": "utf-8", "errors": "replace"}


def find_pdflatex():
    found = shutil.which("pdflatex")
    if found is None:
        raise CompileError(
            "pdflatex is not on your PATH. Install a LaTeX distribution "
            "(TeX Live, MiKTeX, or MacTeX), or use --no-compile and build the "
            "generated folder yourself."
        )
    return found


def compile_pdf(out_dir, log_path=None, progress=None):
    """Compile `main.tex`. Returns the path to the PDF.

    Success is the exit code **and** a PDF this run wrote. It used to be
    the PDF alone, on the reasoning that pdflatex can recover from an
    error and still write a good one. Under `-halt-on-error` it does not
    recover -- and judging by the file alone meant that a second build
    whose error was in the preamble, where pdflatex stops before opening
    its output, handed back the *first* build's PDF as its own (RV-5,
    2026-11-16). So an existing `main.pdf` is removed before the first
    pass, and a pass that exits non-zero stops the compile.

    The log is kept either way: it is the only place the real error
    message lives, and it is far too long for a terminal.

    `progress`, if given, is called with the fraction done each time a
    mark from `progress_mark` comes out: half the bar for each pass,
    since the first is as long as the second (DESIGN 37.6).
    """
    pdflatex = find_pdflatex()
    main = os.path.join(out_dir, "main.tex")
    if not os.path.isfile(main):
        raise CompileError(f"no main.tex in {out_dir!r}; assemble first.")

    pdf = os.path.join(out_dir, "main.pdf")
    if os.path.exists(pdf):
        try:
            os.remove(pdf)
        except OSError as exc:
            # Open in a viewer, on Windows. Compiling anyway would leave
            # the old file there to be mistaken for this build's.
            raise CompileError(
                f"{pdf} could not be replaced ({exc}). Close it wherever "
                f"it is open and build again.") from None

    output = []
    failed = None
    timed_out = False
    for done in range(PASSES):
        code, said, timed_out = _one_pass(pdflatex, out_dir, done, progress)
        output.append(said)
        if timed_out or code != 0:
            failed = code
            break

    log_path = log_path or os.path.join(out_dir, "compile.log")
    with open(log_path, "w", encoding="utf-8") as f:
        f.write("\n\n".join(output))

    if failed is not None:
        # Whatever pdflatex left behind is not this build's PDF.
        if os.path.exists(pdf):
            os.remove(pdf)
        if timed_out:
            raise CompileError(
                f"pdflatex ran for more than {TIMEOUT} seconds on one pass "
                f"and was stopped. The full log is at {log_path}.")
        raise CompileError(
            f"pdflatex stopped with an error (exit {failed}). The full log "
            f"is at {log_path}.\n" + _first_error(output[-1]))
    if not os.path.isfile(pdf):
        raise CompileError(
            f"pdflatex produced no PDF. The full log is at {log_path}.\n"
            + _first_error(output[-1])
        )
    return pdf


def _one_pass(pdflatex, out_dir, done, progress):
    """One pass, its output read as it comes. `(exit code, output,
    timed out)`.

    Read line by line rather than waited for, so a mark is seen when
    the page after it is being set, not when the pass ends. Stderr is
    folded into stdout: pdflatex writes nearly nothing there, and two
    pipes read one after the other can each fill and stall the other.
    Bytes are decoded here, as `DECODING` says, rather than by the pipe:
    pdflatex echoes font and file names byte for byte, and on a cp1252
    console a single 0x81 from a font the theme loads once killed the
    reader and turned a real LaTeX error into a TypeError.
    """
    proc = subprocess.Popen(
        [pdflatex, "-interaction=nonstopmode", "-halt-on-error", "main.tex"],
        cwd=out_dir, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL)
    stopped = threading.Event()

    def stop():
        stopped.set()
        proc.kill()
    timer = threading.Timer(TIMEOUT, stop)
    timer.daemon = True
    timer.start()
    lines = []
    try:
        for raw_line in proc.stdout:
            line = raw_line.decode(**DECODING)
            lines.append(line)
            if progress is not None:
                mark = read_mark(line)
                if mark and mark[1]:
                    progress((done + mark[0] / mark[1]) / PASSES)
        proc.wait()
    finally:
        timer.cancel()
        proc.stdout.close()
    return proc.returncode, "".join(lines), stopped.is_set()


def _first_error(log):
    """The first LaTeX error, which is usually the only one that matters.

    Everything after the first is often a cascade, and a thousand lines of it is
    how a real message gets lost.
    """
    lines = log.splitlines()
    for i, line in enumerate(lines):
        if line.startswith("! "):
            return "\n".join(lines[i:i + 6])
    return "No line starting with '!' was found; the log may explain why."

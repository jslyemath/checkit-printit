"""Headings without capitals (DESIGN 42).

Every heading is sentence case, semibold, in `--ink-2`, with no letter
spacing: a column heading at the cells' size, `--t-md`, and a heading
over a group -- the settings on Print, a heading in a menu, a band in
the "Whose paper is this?" list -- at `--t-head`.
"""

import os
import re

STATIC = os.path.join(os.path.dirname(__file__), "..", "src", "checkit_printit",
                      "gui", "static")


def _css():
    with open(os.path.join(STATIC, "style.css"), encoding="utf-8") as f:
        return re.sub(r"/\*.*?\*/", "", f.read(), flags=re.S)


def declarations(css, selector):
    """The declarations of every rule whose selector list names
    `selector` exactly, merged in order."""
    out = {}
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", css):
        names = [" ".join(p.split()) for p in m.group(1).split(",")]
        if selector not in names:
            continue
        for d in m.group(2).split(";"):
            if ":" in d:
                k, v = d.split(":", 1)
                out[k.strip()] = " ".join(v.split())
    return out


def _every_stylesheet():
    """(path, text without comments) for every .css under static/ --
    Seating's own sheet included, which the first version of the test
    below never read, so two rules in capitals outlived DESIGN 42."""
    for root, _dirs, files in os.walk(STATIC):
        for name in sorted(files):
            if name.endswith(".css"):
                path = os.path.join(root, name)
                with open(path, encoding="utf-8") as f:
                    yield path, re.sub(r"/\*.*?\*/", "", f.read(), flags=re.S)


def test_nothing_is_set_in_capitals():
    """A heading in capitals cannot come back one rule at a time."""
    sheets = list(_every_stylesheet())
    assert any(p.endswith("seating.css") for p, _ in sheets), "seating.css not read"
    found = [os.path.relpath(p, STATIC) for p, css in sheets
             if re.search(r"text-transform\s*:\s*uppercase", css)]
    assert not found, f"text-transform: uppercase is back in {found} (DESIGN 42)"


def test_the_group_heading_size_is_a_token():
    assert declarations(_css(), ":root").get("--t-head") == "14px"


COLUMN = "table.dtable thead th"
GROUPS = [".plabel", ".pmenu-head", ".rematch-band"]


def _assert_heading(selector, size):
    got = declarations(_css(), selector)
    assert got.get("font-size") == size, (selector, got)
    assert got.get("font-weight") == "600", (selector, got)
    assert got.get("color") == "var(--ink-2)", (selector, got)
    assert got.get("letter-spacing") in (None, "0"), (selector, got)


def test_a_column_heading_is_the_cells_size():
    _assert_heading(COLUMN, "var(--t-md)")


def test_a_heading_over_a_group_is_a_size_up():
    for selector in GROUPS:
        _assert_heading(selector, "var(--t-head)")


def test_a_band_name_is_not_letter_spaced():
    assert declarations(_css(), ".secband-name").get("letter-spacing") in (None, "0")

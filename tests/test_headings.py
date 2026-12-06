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


def test_nothing_is_set_in_capitals():
    """A heading in capitals cannot come back one rule at a time."""
    css = _css()
    found = [m.group(0) for m in re.finditer(r"text-transform\s*:\s*uppercase", css)]
    assert not found, "text-transform: uppercase is back in style.css (DESIGN 42)"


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

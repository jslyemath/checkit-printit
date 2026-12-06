"""One left edge in a table (DESIGN 44).

A heading's text, a cell's text, an edit box's text and a section band's
chevron all start `--cell-x` into the column. Measured on Demo before:
the chevron 7px right of the names, the section number 25px, the
Roster's names 6.6px right of their own heading.

The browser measured it; this holds the numbers the measurement
depends on, so a change to one of them fails here first.
"""

import os
import re

STATIC = os.path.join(os.path.dirname(__file__), "..", "src", "checkit_printit",
                      "gui", "static")


def _read(name):
    with open(os.path.join(STATIC, name), encoding="utf-8") as f:
        return f.read()


def _css():
    return re.sub(r"/\*.*?\*/", "", _read("style.css"), flags=re.S)


def split_top(selector):
    """A selector list split on its own commas, not those in `:is()`."""
    parts, depth, cur = [], 0, ""
    for ch in selector:
        depth += (ch == "(") - (ch == ")")
        if ch == "," and depth == 0:
            parts.append(cur)
            cur = ""
        else:
            cur += ch
    return [" ".join(p.split()) for p in parts + [cur]]


def declarations(css, selector):
    out = {}
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", css):
        names = split_top(m.group(1))
        if selector in names:
            for d in m.group(2).split(";"):
                if ":" in d:
                    k, v = d.split(":", 1)
                    out[k.strip()] = " ".join(v.split())
    return out


def px(value):
    return float(re.fullmatch(r"(-?[\d.]+)px", value).group(1))


def test_the_cells_and_headings_use_one_edge():
    css = _css()
    assert declarations(css, ":root").get("--cell-x") == "8px"
    assert declarations(css, "table.dtable thead th")["padding"] == "0 var(--cell-x)"
    cells = declarations(css, "table.dtable tbody tr:not(.secband) > :is(td, th)")
    assert cells["padding-left"] == cells["padding-right"] == "var(--cell-x)"


def test_the_chevron_stroke_starts_on_the_edge():
    """`--band-x` is the edge less the chevron's own inset: its path
    starts at x = 6 of a 24-unit box drawn 13px wide."""
    css = _css()
    assert re.search(r'chev:\s*"M6 ', _read("app.js")), "the chevron's path moved"
    assert declarations(css, ".bandtoggle .glyph")["width"] == "13px"
    assert declarations(css, ":root").get("--band-x") == \
        "calc(var(--cell-x) - 13px * 6 / 24)"
    assert declarations(css, ".bandtoggle")["padding-left"] == "var(--band-x)"
    # Sticky at the distance it rests at, or it slides on the first scroll.
    assert declarations(css, ".secband-label")["left"] == "var(--band-x)"
    assert declarations(css, "#p-who tr.secband .secband-label")["left"] == \
        "calc(var(--pin2, 0px) + var(--band-x))"


def test_an_edit_box_puts_its_text_on_the_edge():
    """Its padding and border taken back as margin, both sides."""
    got = declarations(_css(), "td input")
    pad = px(got["padding"].split()[1])
    border = px(got["border"].split()[0])
    out = pad + border
    assert got["margin-left"] == got["margin-right"] == f"-{out:g}px"
    assert got["width"] == f"calc(100% + {2 * out:g}px)"
    # The outline still inside the cell.
    assert out < 8

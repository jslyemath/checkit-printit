"""One copy of each piece of the interface (WORKING_RULES, belief 2).

The app grew a table per tab, a scrollbar per scroller and a select per
panel, and each copy drifted from the others: Print's section band let
its name scroll away while the Roster's held still, the Roster's
scrollbar had no arrows and a white corner, and the dropdowns' arrows
sat in three different places (his eye, 2026-11-27 and 11-28). A
paragraph saying "reuse the shared piece" had been in the house rules
all along and had not stopped one of them -- belief 3: when a rule is
broken twice, make the tool enforce it.

Two kinds of check:

- **One place only.** Things already unified. A second copy fails.
- **Ratchets.** Things not yet unified, listed as they stand. A *new*
  copy fails, and so does one that has gone without the list shrinking
  to match, so the list only ever gets shorter. `SORTERS` and the select
  rules emptied on 2026-11-28 and became "one place only" checks.

Reading source with regular expressions is crude, and is meant to be:
each check looks for the one spelling that a copy has to use.
"""

import os
import re

import pytest

STATIC = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                      "src", "checkit_printit", "gui", "static")


def read(*parts):
    with open(os.path.join(STATIC, *parts), encoding="utf-8") as f:
        return f.read()


@pytest.fixture(scope="module")
def js():
    return read("app.js")


@pytest.fixture(scope="module")
def seating_js():
    return read("seating", "seating.js")


@pytest.fixture(scope="module")
def html():
    return read("index.html")


@pytest.fixture(scope="module")
def css():
    """Every stylesheet the app ships, comments removed so that a rule
    named in prose does not count as a rule."""
    text = read("style.css") + "\n" + read("seating", "seating.css")
    return re.sub(r"/\*.*?\*/", "", text, flags=re.S)


# ---- one place only -------------------------------------------------------

def test_one_scrollbar(css):
    """The app's one scrollbar is `scrollbar-color` on `:root` (style.css,
    top). Nothing else may style a scrollbar: no `::-webkit-scrollbar`,
    no second `scrollbar-color`, no `scrollbar-width`."""
    assert re.findall(r"::-webkit-scrollbar", css) == [], \
        "a scroller styles its own bar; use the app's one scrollbar"
    assert len(re.findall(r"scrollbar-color\s*:", css)) == 1
    assert re.findall(r"scrollbar-width\s*:", css) == []


def test_one_section_band(js):
    """Bands come from `sectionBand` and nowhere else: one place makes a
    `secband` row, and no table builds a band row of its own (Print's
    `bandRow` was one, until 2026-11-28)."""
    assert len(re.findall(r'className\s*=\s*"secband"', js)) == 1
    assert re.findall(r'pel\("tr",\s*"[^"]*band', js) == []


def test_one_place_sets_frozen_offsets(js):
    """Where a frozen column sticks is set by `pinOffsets` alone."""
    assert len(re.findall(r'setProperty\("--pin', js)) == 1


def test_frozen_now_is_read_through_pin_of(js):
    """A column's `pin` is a wish; the cap (DESIGN 26.10) may have thawed
    it. Whatever draws or measures a column as frozen asks `pinOf`, so a
    thawed column is never drawn sticky by a reader that skipped it."""
    assert re.findall(r'"pin"\s*\+\s*\w+\.pin\b', js) == []
    # The two that read the wish itself: `numberPins` and `fitPins`.
    assert len(re.findall(r'\.test\(\w+\.pin\b', js)) == 2


def test_one_slide(js):
    """A side panel goes in and out through `slidePanel`, the one tween."""
    assert len(re.findall(r"function slidePanel\(", js)) == 1


def test_one_table_one_name_pair_one_dock(js):
    """The shared pieces of DESIGN 24 and 25, each defined once: the
    table, its pair of name columns, and the side panel with its rail.
    Nothing else opens a side panel by hand."""
    for name in ("makeTable", "nameColumns", "placeNameColumns", "setDock"):
        assert len(re.findall(rf"function {name}\(", js)) == 1, name
    assert re.findall(r'getElementById\("[^"]+"\)\.hidden\s*=\s*!?open', js) == []


def test_one_page_viewer_one_row_flag(js, css):
    """A paper's pages, whole, are shown by `openPages` alone (DESIGN 31):
    it is the only thing that fills `#sheet-holder` and the only full-size
    fetch of a scanned page -- the other fetch is Progress's thumbnail.
    Scans' pictures open it through `opensPaper`. A row's warning glyph is
    `rowFlag`, which the clash flag and the missing-page flag share."""
    assert len(re.findall(r"function openPages\(", js)) == 1
    assert len(re.findall(r'getElementById\("sheet-holder"\)', js)) == 1
    assert len(re.findall(r'api\("/api/scan/sheet"', js)) == 2
    assert len(re.findall(r"thumb:\s*true", js)) == 1
    assert len(re.findall(r'className\s*=\s*"rowflag"', js)) == 1
    assert "clashflag" not in js + css


def test_every_table_is_the_shared_table(js, html):
    """Every table is a `makeTable` (DESIGN 24, 26.2). Each `<table>` in
    the page is named by some table's `el`, and a table made in script is
    handed straight to one (`el: () => table`). Prior assessments' four
    were plain tables until 2026-11-28."""
    for tid in re.findall(r'<table id="([^"]+)"', html):
        assert re.search(rf'el:\s*\(\)\s*=>\s*document\.getElementById\("{tid}"\)', js), \
            f"#{tid} is not drawn by makeTable"
    made = len(re.findall(r'createElement\("table"\)', js))
    handed = len(re.findall(r"el:\s*\(\)\s*=>\s*table\b", js))
    assert made == handed, "a table made in script is not a makeTable"


def test_one_choice_control(js, seating_js, css):
    """"Pick one of a few" is `makeTrack` and nothing else (DESIGN 26.6):
    built once, its segments made in one place, styled in one stylesheet.
    It was four controls, two of them the same track built twice."""
    assert len(re.findall(r"function makeTrack\(", js)) == 1
    assert len(re.findall(r'className\s*=\s*"trackpick"', js + seating_js)) == 1
    assert "review-pick" not in js + seating_js + css
    seating_css = re.sub(r"/\*.*?\*/", "", read("seating", "seating.css"), flags=re.S)
    assert "trackpick" not in seating_css, \
        "the island points the track's colours at its own; it does not redraw it"


def test_one_dropdown(js, html, css):
    """Every `<select>` is a `psel` in `selectArrow`'s box (DESIGN 26.7),
    and no rule styles a select any other way. Was a ratchet of eleven
    rules; empty on 2026-11-28."""
    assert select_selectors(css) == set(), \
        "a new way of styling a select; use `select.psel` through `selectArrow`"
    for tag in re.findall(r"<select[^>]*>", html):
        assert 'class="psel"' in tag, tag
    assert re.findall(r'pel\("select"(?!,\s*"psel")', js) == []


def test_one_menu_and_one_set_of_tabs(js, html):
    """A menu is `showMenu`, into the one `#menu` at the page's level, and
    tabs are `makeTabs` (DESIGN 35.5). Print's menu was its own, inside
    the Print view, until the email card needed one too (2026-12-11)."""
    assert len(re.findall(r"function showMenu\(", js)) == 1
    assert len(re.findall(r'class="pfloat pmenu"', html)) == 1, "a second menu"
    assert re.findall(r'"pfloat pmenu"', js) == [], "a menu made in script"
    assert len(re.findall(r"function makeTabs\(", js)) == 1
    assert len(re.findall(r'setAttribute\("role",\s*"tab"\)', js)) == 1
    assert len(re.findall(r'"tablist"', js + html)) == 1, "tabs made by hand"


def test_one_roominess(css):
    """Row height, control height and heading height are set once, as
    tokens (DESIGN 24.6). A second definition is a table going its own
    way again."""
    for token in ("--row-h", "--ctl-h", "--head-h", "--side-w"):
        assert len(re.findall(rf"{token}\s*:", css)) == 1, token


# ---- ratchets ---------------------------------------------------------------

#: Tables that sort through their own `makeSorter` call. DESIGN 24 moves
#: each into `makeTable`; remove a name here when its table moves.
#: `sorter` is `makeTable`'s own (`t.sorter = makeSorter(...)`), the one
#: that stays. Every table moved on 2026-11-28: Roster, Print, Progress,
#: and the three on Scans. The ratchet is now an "only one": a table
#: that sorts by itself again fails here.
SORTERS = {"sorter"}

#: Rules that set a table cell's type or padding for one table rather
#: than for all (DESIGN 26.1). The one heading and the one cell are set on
#: `table.dtable`; these are the cells that hold pictures, which are
#: taller on purpose (24.6): the matched papers, and Progress's squares.
CELL_RULES = {"#progress-grid td.cell", "table.matched td"}

CELL_PROPS = {"font", "font-size", "font-weight", "letter-spacing",
              "text-transform", "vertical-align", "padding", "padding-left",
              "padding-right", "padding-top", "padding-bottom"}


def test_sorters_only_shrink(js):
    found = set(re.findall(r"(\w+)\s*=\s*makeSorter\(", js))
    new = found - SORTERS
    gone = SORTERS - found
    assert not new, (f"{sorted(new)}: a new table with its own sorter; build "
                     f"it with the shared table (DESIGN 24)")
    assert not gone, (f"{sorted(gone)} moved to the shared table; take "
                      f"{'them' if len(gone) > 1 else 'it'} off SORTERS")


def select_selectors(css):
    out = set()
    for sel in re.findall(r"([^{}]+)\{", css):
        for part in sel.split(","):
            part = " ".join(part.split())
            if re.search(r"(^|[\s>+~])select\b", part) and "psel" not in part:
                out.add(part)
    return out


def split_top(selector):
    """Split a selector list on its own commas, not those inside `:is()`."""
    parts, depth, cur = [], 0, ""
    for ch in selector:
        depth += (ch == "(") - (ch == ")")
        if ch == "," and depth == 0:
            parts.append(cur)
            cur = ""
        else:
            cur += ch
    return [" ".join(p.split()) for p in parts + [cur]]


def last_compound(selector):
    """The part of a selector naming the element the rule styles."""
    depth, cut = 0, 0
    for i, ch in enumerate(selector):
        depth += (ch == "(") - (ch == ")")
        if depth == 0 and ch in " >+~":
            cut = i + 1
    return selector[cut:]


def cell_rules(css):
    """Selectors that style a cell's type or padding for one table."""
    out = set()
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", css):
        props = {d.split(":", 1)[0].strip() for d in m.group(2).split(";") if ":" in d}
        if not props & CELL_PROPS:
            continue
        for part in split_top(m.group(1)):
            if not re.match(r"(:is\([^)]*\b(td|th)\b|td\b|th\b)", last_compound(part)):
                continue
            if part in ("th", "td") or part.startswith("table.dtable") \
                    or "secband" in part:
                continue
            out.add(part)
    return out


def test_cell_type_only_shrinks(css):
    found = cell_rules(css)
    new = found - CELL_RULES
    gone = CELL_RULES - found
    assert not new, (f"{sorted(new)}: a table setting its own cell type or "
                     f"padding; every table's is `table.dtable`'s (DESIGN 26.1)")
    assert not gone, f"{sorted(gone)} is gone; take it off CELL_RULES"

"""The papers and the keys as PDFs of their own (DESIGN 30).

A built folder keeps `main.pdf` -- every paper, then the keys -- exactly
as it is. From it and `main.pages`, which TeX writes and which names
every page, printit makes two more: the papers, and the keys,
which may be laid out several to a sheet.

This file starts with the pure part, `layout`: given the key papers in
order and the slots on a sheet, which page goes in which slot. Nothing
in it opens a PDF, so every rule in DESIGN 30.3 is tested on its own.
"""

import dataclasses
import os

from . import pageindex

#: The slots on a sheet the keys PDF can be laid out with. 1 is a key
#: to a page, as `main.pdf` prints them; 2 is a landscape sheet, side
#: by side; 4 is portrait, two by two.
PER_PAGE = (1, 2, 4)


class SplitError(Exception):
    pass


@dataclasses.dataclass(frozen=True)
class KeyPaper:
    """One version's key: a skill, a seed, and the pages of `main.pdf`
    it covers, in order. FCP's run to two."""

    slug: str
    seed: str
    pages: tuple


def check_per_page(per_page):
    """Refuse a keys-per-page this module does not lay out."""
    if per_page not in PER_PAGE:
        raise SplitError(
            f"keys can be laid out {', '.join(map(str, PER_PAGE))} to a "
            f"page, not {per_page!r}.")


def key_papers(index):
    """The keys of one set, in the order `main.pdf` prints them, and how
    many sets there are.

    `main.pdf` prints `key_copies` sets one after another, each the same
    papers in the same order (`assemble.key_versions`). The first set is
    everything up to the first paper seen twice. Every later set is
    checked to be the same papers again, page for page in length, because
    laying out the first set and repeating it is only right if they are.

    Papers are found by `main.pages`, never by counting pages: a paper
    is a key page with `sheet` 1 (or 0, an index from before sheets were
    counted) and the pages after it that `Index.pages_of_paper` chains on.
    """
    papers = []
    for number in sorted(index.pages):
        page = index.pages[number]
        if page.kind != "key" or page.sheet > 1:
            continue
        papers.append(KeyPaper(slug=page.slug, seed=page.vseed,
                               pages=tuple(index.pages_of_paper(number))))
    if not papers:
        return [], 0

    seen, first = set(), []
    for paper in papers:
        if (paper.slug, paper.seed) in seen:
            break
        seen.add((paper.slug, paper.seed))
        first.append(paper)
    if len(papers) % len(first):
        raise SplitError(
            f"main.pdf has {len(papers)} key papers, which is not a whole "
            f"number of sets of {len(first)}, so the sets are not copies of "
            f"one another and cannot be laid out as one.")
    shape = [(p.slug, p.seed, len(p.pages)) for p in first]
    for start in range(len(first), len(papers), len(first)):
        again = [(p.slug, p.seed, len(p.pages))
                 for p in papers[start:start + len(first)]]
        if again != shape:
            raise SplitError(
                f"set {start // len(first) + 1} of the keys in main.pdf is "
                f"not the same papers as the first, so the sets cannot be "
                f"laid out as one.")
    return first, len(papers) // len(first)


def layout(papers, per_page):
    """Sheets for `papers` at `per_page` slots a sheet (DESIGN 30.3).

    Returns a list of sheets, each a list of `per_page` entries: a page
    number of `main.pdf`, or None for an empty slot. Slots run left to
    right, then top to bottom.

    The rules, most important first:

    1. The order never changes: the pages come out in the order they
       went in.
    2. A version that fits on one sheet is never split across two.
    3. A skill that fits on one sheet is never split across two.
    4. A skill too big for a sheet spreads over as few as it can.
    5. Then as few sheets as possible.

    1 and 2 are walls: no layout that breaks them is considered. 3 to 5
    are a cost, compared in order: first the sheet edges crossed inside
    a skill (a skill's spread is one more than its crossings, so fewest
    crossings is each skill on as few sheets as it can be), then the
    sheets in all. Rule 3 is the case of rule 4 where the least is one.

    **An exact search, not a greedy fill.** After each version the only
    thing that matters for what follows is how many slots of the current
    sheet are used, so a table over (versions placed, slots used) holds
    every layout worth considering. Each version is either placed
    *here*, after what is on the current sheet, or on a *new* sheet.
    Costs are pairs added together and compared crossings first; adding
    the same pair to two costs never changes which is smaller, which is
    what lets the table keep only the best way into each state.

    **Ties** are layouts that cost the same and differ in how the earlier
    sheets are filled -- [P P Q] [R R] against [P P] [Q R R]. Earlier
    states are visited fewest slots first and only a strictly cheaper way
    replaces one already held, so the layout kept is the one whose
    earlier sheets are fuller, which is what a person laying them out by
    hand would do. At the end, the same: of equal costs, the fewest slots
    used on the last sheet.
    """
    check_per_page(per_page)
    papers = list(papers)
    if not papers:
        return []
    for paper in papers:
        if not paper.pages:
            raise SplitError(f"the key for {paper.slug} seed {paper.seed} "
                             f"has no pages.")

    slots = per_page
    # best[i][used]: the cheapest (crossings, sheets) having placed the
    # first i versions with `used` slots of the current sheet filled,
    # and how it got there. One sheet is open before anything is placed.
    best = [dict() for _ in range(len(papers) + 1)]
    best[0][0] = ((0, 1), None)

    for i, paper in enumerate(papers):
        size = len(paper.pages)
        same_skill = i > 0 and papers[i - 1].slug == paper.slug
        for used, (cost, _) in sorted(best[i].items()):
            moves = []
            room = slots - used
            if room > 0 and size <= room:
                moves.append(("here", used + size, 0, 0))
            elif room > 0 and size > slots:
                # Bigger than any sheet, so it is split whatever happens
                # (rule 2 does not apply); it may start in what is left.
                over = size - room
                extra = -(-over // slots)
                moves.append(("here", over - (extra - 1) * slots, extra, extra))
            if used > 0:
                sheets = -(-size // slots)
                moves.append(("new", size - (sheets - 1) * slots,
                              (sheets - 1) + (1 if same_skill else 0), sheets))
            for choice, after, crossings, sheets in moves:
                new = (cost[0] + crossings, cost[1] + sheets)
                held = best[i + 1].get(after)
                if held is None or new < held[0]:
                    best[i + 1][after] = (new, (used, choice))

    # The cheapest end, then back through the table for the choices.
    used = min(best[-1], key=lambda u: (best[-1][u][0], u))
    choices = []
    for i in range(len(papers), 0, -1):
        _, (before, choice) = best[i][used]
        choices.append(choice)
        used = before
    choices.reverse()

    sheets = [[]]
    for paper, choice in zip(papers, choices):
        if choice == "new":
            sheets.append([])
        for page in paper.pages:
            if len(sheets[-1]) == slots:
                sheets.append([])
            sheets[-1].append(page)
    return [sheet + [None] * (slots - len(sheet)) for sheet in sheets]


# ------------------------------------------------------------- the files --

@dataclasses.dataclass
class Split:
    """What `split_folder` wrote."""

    #: What the students write on. Called "students" until 2026-12-05.
    papers: str
    #: None when the run printed no keys.
    keys: str | None
    per_page: int
    #: Sheets in the keys PDF, every set and its padding included.
    key_sheets: int
    #: Sets of keys, which is the run's `key_copies`.
    sets: int


def names_for(folder):
    """(papers, keys): the two files' paths, named after the folder.

    His answer (DESIGN 30.5): the run's name in front, so a viewer's tab
    and the print queue say which run each is. Taken from the folder
    rather than from the job, so a run moved or renamed by hand still
    splits under its own name.
    """
    folder = os.path.abspath(folder)
    base = os.path.basename(os.path.normpath(folder))
    return (os.path.join(folder, f"{base} papers.pdf"),
            os.path.join(folder, f"{base} keys.pdf"))


def _old_papers(folder):
    """Where a run split before 2026-12-05 keeps its papers: the file
    was "students" then (DESIGN 37.5). Read, never written."""
    folder = os.path.abspath(folder)
    base = os.path.basename(os.path.normpath(folder))
    return os.path.join(folder, f"{base} students.pdf")


#: What a run's files are called by the app, the CLI and the setting.
FILES = ("papers", "keys")


def files_in(folder):
    """{"papers": path, "keys": path}, for those of the two on disk.

    A run built before DESIGN 30, or with keys off, simply has fewer;
    a button for a file that is not there is not offered. A run split
    before 2026-12-05 has its papers under the old name, and they are
    found there: a run with marks is never renamed."""
    papers, keys = names_for(folder)
    if not os.path.isfile(papers):
        papers = _old_papers(folder)
    return {name: path for name, path in zip(FILES, (papers, keys))
            if os.path.isfile(path)}


def split_folder(folder, per_page=1):
    """Write the student PDF and the keys PDF beside `main.pdf`.

    From `main.pdf` and `main.pages` alone (DESIGN 30.2):

    - the students are `main.pdf` up to the first key page, exactly,
      so every footer code, page number and side is what it was;
    - the keys at 1 per page are the rest of `main.pdf`, exactly; at 2
      or 4, one set laid out by `layout` and repeated once per set, each
      set but the last padded to an even number of sheets so two-sided
      printing never puts two sets on one piece of paper.

    The old files go first: an old keys PDF beside a new `main.pdf` would
    be taken for this build's. Each file is written to a temporary name
    and moved into place whole, then opened again and its pages counted.
    """
    check_per_page(per_page)
    main = os.path.join(folder, "main.pdf")
    if not os.path.isfile(main):
        raise SplitError(f"there is no main.pdf in {folder} to split.")
    try:
        index = pageindex.load(folder)
    except pageindex.PageIndexError:
        raise SplitError(
            "this run has no page index (main.pages), which is what says "
            "which pages are keys -- a build with no course or with "
            "--no-record writes none. main.pdf has everything; it was not "
            "split.") from None

    papers_path, keys_path = names_for(folder)
    # The old name too, so a rebuilt old run is not left with both and
    # the old one taken for this build's.
    for path in (papers_path, keys_path, _old_papers(folder)):
        _remove(path)
    try:
        return _split(folder, main, index, per_page, papers_path, keys_path)
    except Exception:
        # Half a split is not this build's split: whatever was written
        # goes, and `main.pdf`, never touched, is what is left.
        for path in (papers_path, keys_path):
            if os.path.exists(path):
                os.remove(path)
        raise


def _split(folder, main, index, per_page, papers_path, keys_path):
    import pypdfium2 as pdfium

    src = pdfium.PdfDocument(main)
    try:
        total = len(src)
        keys = sorted(n for n, p in index.pages.items() if p.kind == "key")
        first_key = keys[0] if keys else total + 1
        late = sorted(n for n, p in index.pages.items()
                      if n >= first_key and p.kind != "key")
        if late:
            raise SplitError(
                f"main.pdf has student or spare pages after its first key "
                f"page (page {late[0]}), so the keys are not one block at "
                f"the end and cannot be cut off it.")
        if max(index.pages, default=0) > total:
            raise SplitError(
                f"main.pages names page {max(index.pages)}, and main.pdf "
                f"has {total}. They are not from the same build.")

        _write(pdfium, src, range(first_key - 1), papers_path,
               expect=first_key - 1)

        if not keys:
            return Split(papers_path, None, per_page, 0, 0)
        papers, sets = key_papers(index)
        if per_page == 1:
            _write(pdfium, src, range(first_key - 1, total), keys_path,
                   expect=total - first_key + 1)
            return Split(papers_path, keys_path, 1,
                         total - first_key + 1, sets)

        one_set = layout(papers, per_page)
        sheets = []
        for n in range(sets):
            sheets += one_set
            if n < sets - 1 and len(one_set) % 2:
                sheets.append([None] * per_page)
        _write_sheets(pdfium, src, sheets, per_page, keys_path)
        return Split(papers_path, keys_path, per_page, len(sheets), sets)
    finally:
        src.close()


def _remove(path):
    if not os.path.exists(path):
        return
    try:
        os.remove(path)
    except OSError as exc:
        # Open in a viewer, on Windows -- which happens as soon as a
        # build opens its own PDFs and the same run is built again.
        raise SplitError(
            f"{os.path.basename(path)} could not be replaced ({exc}). Close "
            f"it wherever it is open and build again.") from None


def _write(pdfium, src, pages, path, expect):
    """The pages of `src` given (0-based), copied whole into `path`."""
    out = pdfium.PdfDocument.new()
    try:
        out.import_pages(src, pages=list(pages))
        _save(out, path)
    finally:
        out.close()
    _check_count(pdfium, path, expect)


def _write_sheets(pdfium, src, sheets, per_page, path):
    """Each sheet's slots filled with the pages of `src` they name.

    Each page is placed as a form object -- the page itself, scaled and
    moved, so it stays vector -- fitted to its slot keeping its
    proportions and centred in it. 2 to a sheet is a landscape sheet,
    the two side by side; 4 is portrait, two by two; slots run left to
    right, then top to bottom. The sheet is the source's paper, turned
    for 2.
    """
    import pypdfium2.raw as raw

    width, height = src[0].get_size()
    cols, rows = (2, 1) if per_page == 2 else (2, 2)
    sheet_w, sheet_h = (height, width) if per_page == 2 else (width, height)
    slot_w, slot_h = sheet_w / cols, sheet_h / rows

    out = pdfium.PdfDocument.new()
    try:
        for slots in sheets:
            sheet = out.new_page(sheet_w, sheet_h)
            for i, number in enumerate(slots):
                if number is None:
                    continue
                w, h = src[number - 1].get_size()
                scale = min(slot_w / w, slot_h / h)
                col, row = i % cols, i // cols
                x = col * slot_w + (slot_w - w * scale) / 2
                y = sheet_h - (row + 1) * slot_h + (slot_h - h * scale) / 2
                xobject = raw.FPDF_NewXObjectFromPage(out.raw, src.raw,
                                                      number - 1)
                form = raw.FPDF_NewFormObjectFromXObject(xobject)
                raw.FPDFPageObj_Transform(form, scale, 0, 0, scale, x, y)
                raw.FPDFPage_InsertObject(sheet.raw, form)
                raw.FPDF_CloseXObject(xobject)
            if not raw.FPDFPage_GenerateContent(sheet.raw):
                raise SplitError("a sheet of keys could not be written.")
            sheet.close()
        _save(out, path)
    finally:
        out.close()
    _check_count(pdfium, path, len(sheets))


def _save(doc, path):
    part = path + ".part"
    doc.save(part)
    os.replace(part, path)


def _check_count(pdfium, path, expect):
    """Opened again and counted: what is on disk, not what was meant."""
    back = pdfium.PdfDocument(path)
    try:
        got = len(back)
    finally:
        back.close()
    if got != expect:
        raise SplitError(f"{os.path.basename(path)} has {got} pages where "
                         f"{expect} were written.")

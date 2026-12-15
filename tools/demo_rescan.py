r"""Build the Demo course, and show the scan review before and after.

Entirely invented people. The point of the course is to have a place
to exercise the tab that is not his class, and the point of the report
is to show what the re-scan filter changed, on data small enough to
read.

The story it sets up is his: a checkpoint graded a fortnight ago with
one "?" still outstanding, a fresh checkpoint being scanned for the
first time, and a pile that is mostly the fresh one plus the single
corrected paper from the old one that he fed back through.
"""
import csv
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "src"))

from checkit_printit import course as course_mod    # noqa: E402
from checkit_printit import gui as gui_mod          # noqa: E402
from checkit_printit import pageindex               # noqa: E402
from checkit_printit import record as record_mod    # noqa: E402
from checkit_printit import roster as roster_mod    # noqa: E402
from checkit_printit import scans                   # noqa: E402

HOME = os.path.expanduser("~/CheckItPrintIt")
COURSE = os.path.join(HOME, "courses", "Demo")
OUT = os.path.join(HOME, "Demo")

#: The bank MAT 106 prints from. A bank holds exercises, never students,
#: so sharing it costs nothing and gives Demo a real list of skills.
BANK = os.path.join(os.path.dirname(os.path.dirname(HERE)), "mat-106-checkit")

OLD, NEW = 1, 2

#: Invented, and deliberately not name-shaped like a real roster: every
#: surname is a tree and every given name is from a different place, so
#: nobody could mistake one of these for a student.
PEOPLE = [
    ("d01", "Alder, Nora", "820"),
    ("d02", "Birch, Omar", "820"),
    ("d03", "Cedar, Priya", "820"),
    ("d04", "Elm, Quentin", "820"),
    ("d05", "Hazel, Rosa", "830"),
    ("d06", "Linden, Sachi", "830"),
    ("d07", "Maple, Tomas", "830"),
    ("d08", "Rowan, Uma", "830"),
]

#: The old checkpoint: one skill, everybody. Page number = position.
OLD_PAPERS = [(n, sid, "N3") for n, (sid, _, _) in enumerate(PEOPLE, 1)]

#: The new one: two skills for the first four, one for the rest.
NEW_PAPERS = []
for n, (sid, _, _) in enumerate(PEOPLE, 1):
    NEW_PAPERS.append((len(NEW_PAPERS) + 1, sid, "N3"))
    if n <= 4:
        NEW_PAPERS.append((len(NEW_PAPERS) + 1, sid, "N4"))


def write_index(folder, run_no, papers):
    os.makedirs(folder, exist_ok=True)
    lines = [f"run*{run_no}"]
    for page, sid, slug in papers:
        lines.append(f"{page}*student*{sid}*{slug}*100*1")
    with open(os.path.join(folder, pageindex.FILENAME), "w",
              encoding="utf-8") as handle:
        handle.write("\n".join(lines) + "\n")
    return pageindex.load(folder)


def write_class_list(folder):
    """The registrar's export, as he downloads one: three name columns,
    an id, an email and a section (the Banner detail CSV in
    `classlist.py`). Invented people."""
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, "demo-classlist.csv")
    with open(path, "w", encoding="utf-8", newline="") as handle:
        out = csv.writer(handle)
        out.writerow(["Student ID", "Student Last Name", "Student First Name",
                      "Email", "Section"])
        for sid, name, section in PEOPLE:
            last, first = (part.strip() for part in name.split(",", 1))
            out.writerow([sid, last, first, f"{sid}@example.invalid", section])
    return path


def import_class_list(class_list, roster_path):
    """`checkit-printit roster import`, the command he runs: the same
    parsing, the same merge, the same writer. A roster written by hand
    had no `first` or `last`, so Seating guessed at the first space."""
    subprocess.run([sys.executable, "-m", "checkit_printit", "roster",
                    "import", class_list, "-o", roster_path],
                   check=True, stdout=subprocess.DEVNULL)


def build(home=HOME):
    """Demo, made the way an instructor makes a course (his rule,
    2026-12-15): `course init`, the details Settings saves, and a class
    list imported. Nothing here is written by hand that a person using
    the app would have had written for them."""
    courses = os.path.join(home, "courses")
    course_dir, out_dir = os.path.join(courses, "Demo"), os.path.join(home, "Demo")
    for folder in (course_dir, out_dir):
        shutil.rmtree(folder, ignore_errors=True)
    os.environ["CHECKIT_PRINTIT_HOME"] = home

    course_mod.init("Demo", bank=BANK, root=courses)
    course_mod.save_identity("Demo", {"code": "DEMO 101", "semester": "26FA",
                                      "professor": "A. Demonstrator"},
                             root=courses)
    roster_path = os.path.join(course_dir, "roster.toml")
    import_class_list(write_class_list(out_dir), roster_path)
    shown = {s.sid: s.display for s in roster_mod.load(roster_path)}

    path = os.path.join(course_dir, "record.db")
    folders = {OLD: os.path.join(out_dir, "Checkpoint A 2026-10-26"),
               NEW: os.path.join(out_dir, "Checkpoint B 2026-11-02")}
    indexes = {OLD: write_index(folders[OLD], OLD, OLD_PAPERS),
               NEW: write_index(folders[NEW], NEW, NEW_PAPERS)}

    names = shown
    sections = {sid: sec for sid, _, sec in PEOPLE}

    for run_no, run_id, title, date, papers in (
            (OLD, "chk-a", "Checkpoint A", "2026-10-26", OLD_PAPERS),
            (NEW, "chk-b", "Checkpoint B", "2026-11-02", NEW_PAPERS)):
        handouts = {}
        for _, sid, slug in papers:
            handouts.setdefault(sid, {
                "sid": sid, "name": names[sid],
                "section": sections[sid], "version": "A",
                "papers": []})["papers"].append((slug, 100))
        record_mod.write_run(
            path, run_id=run_id, title=title, date=date,
            built=f"{date}T09:00", seed=7, output=folders[run_no],
            handouts=list(handouts.values()), run_no=run_no)

    # Checkpoint A was graded a fortnight ago. Page 3 is the "?" he has
    # since turned into a tick. Page 8 was handed out and never came
    # back and never got marked by hand -- the paper that makes the
    # run-level half of the filter visible.
    record_mod.save_attempts(path, [
        {"run_id": "chk-a", "sid": sid, "slug": slug,
         "outcome": "queried" if page == 3 else "passed",
         "page": page, "reading": "ticked"}
        for page, sid, slug in OLD_PAPERS if page != 8])

    return path, indexes, names, sections


def sheet(run_no, index, page, scan_page):
    entry = index.get(page)
    return scans.Sheet(source="demo-stack.pdf", scan_page=scan_page,
                       status="placed", run_no=run_no,
                       run_page=page, entry=entry)


def report(path, indexes, names, sections):
    resolve = scans.index_reader(path)

    # The pile he actually put through: four papers of the new
    # checkpoint, and the one corrected "?" from the old one.
    pile = [sheet(NEW, indexes[NEW], p, n)
            for n, p in enumerate([1, 2, 3, 5], start=1)]
    pile.append(sheet(OLD, indexes[OLD], 3, 5))
    batch = scans.Batch(sheets=pile)

    print("=" * 70)
    print("THE PILE: 5 sheets")
    print("=" * 70)
    for s in batch.placed:
        who = names[s.entry.sid]
        print(f"  scan page {s.scan_page}: {s.entry.slug:<3} "
              f"{who:<16} from run {s.run_no} page {s.run_page}")
    print()

    print("=" * 70)
    print("BEFORE -- what the tab used to build the review table from")
    print("=" * 70)
    before = batch.missing(resolve)
    rows_before = len(batch.placed) + sum(len(v) for v in before.values())
    for run_no, pages in sorted(before.items()):
        index = indexes[run_no]
        print(f"  run {run_no}: {len(pages)} 'missing' papers -> "
              f"pages {pages}")
    print(f"\n  review table: {len(batch.placed)} scanned + "
          f"{sum(len(v) for v in before.values())} absent = "
          f"{rows_before} rows")
    print(f"  of which {len(before.get(OLD, []))} are Checkpoint A "
          f"papers graded a fortnight ago.")
    print()

    print("=" * 70)
    print("AFTER -- what it builds from now")
    print("=" * 70)
    keeper = gui_mod._Pile(batch, path)
    after = keeper.missing(resolve)
    held = keeper.held_back(resolve)
    print(f"  runs being scanned for the first time: "
          f"{sorted(keeper.first_time)}")
    print(f"  papers that came back having been graded already: "
          f"{sorted(keeper.rescanned)}")
    for run_no, pages in sorted(after.items()):
        print(f"  run {run_no}: {len(pages)} absentees worth asking "
              f"about -> pages {pages}")
    for run_no, n in sorted(held.items()):
        print(f"  run {run_no}: {n} absentees held back (already "
              f"answered for)")
    print()

    rows = gui_mod._review_rows(batch, path, names, sections)
    print("=" * 70)
    print(f"THE REVIEW TABLE: {rows_before} rows -> {len(rows)} rows")
    print("=" * 70)
    print(f"  {'Name':<16} {'Sec':<4} {'Assessment':<14} {'Skill':<6} "
          f"{'Scanned':<8} {'Re-scan':<8} {'On record':<10} Suggests")
    print("  " + "-" * 92)
    for row in rows:
        print(f"  {row['name']:<16} {row['section']:<4} "
              f"{row['assessment']:<14} {row['skill']:<6} "
              f"{'yes' if row['scanned'] else 'no':<8} "
              f"{'YES' if row['rescan'] else '-':<8} "
              f"{row['recorded'] or '-':<10} {row['outcome'] or '-'}")

    print()
    print("  Read the table against the pile:")
    print("   * 4 rows for the new checkpoint's scanned papers.")
    print("   * 1 row for the corrected '?', marked Re-scan, arriving")
    print("     with 'queried' already on the record so the change is")
    print("     visible as a correction rather than a fresh read.")
    print(f"   * {len(after.get(NEW, []))} rows for the new "
          f"checkpoint's papers that were not in the pile.")
    print("   * and NOTHING from Checkpoint A beyond the one sheet he")
    print(f"     actually fed in -- {len(before.get(OLD, []))} rows "
          f"that used to appear, including page 8, which was never")
    print("     graded at all and so could only be kept out by the")
    print("     run-level half of the rule.")

    print()
    print("=" * 70)
    print("AND THE CLASH FLAG")
    print("=" * 70)
    pairs = {}
    for row in rows:
        pairs.setdefault((row["sid"], row["skill"]), []).append(row)
    both = {k: v for k, v in pairs.items() if len(v) > 1}
    print(f"  (student, skill) pairs appearing twice: {len(both)}")
    for (sid, slug), group in both.items():
        runs = sorted(r["run"] for r in group)
        print(f"    {names[sid]} / {slug}: runs {runs}")
        print(f"      old key (student, skill)      -> flagged as a "
              f"clash")
        print(f"      new key (run, student, skill) -> not flagged; two "
              f"attempts, weeks apart")
    if not both:
        print("    none in this pile -- feed a second N3 paper in to see")
        print("    it, which is what the tests do.")


if __name__ == "__main__":
    path, indexes, names, sections = build()
    print(f"built the Demo course at {COURSE}")
    print(f"print output at {OUT}")
    print(f"serve it with: printit-demo (port 8768)\n")
    report(path, indexes, names, sections)

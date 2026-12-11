"""From a scanned stack to each student's inbox, in one chain (DESIGN 21).

`test_mailing.py` tests each link from input written by hand: record
rows typed in, pages told apart by made-up widths. A mistake where one
link hands its answer to the next passes all of those. This runs the
links together, through the handlers the buttons call:

    a real build  ->  a copier's stack  ->  Scans: read, decide, save
    ->  Settings: save a template  ->  Prior assessments: send
    ->  later, a "?" settled and saved  ->  send again

and judges every email by what a student would check on opening it:
is this my paper? Each attached page is matched to the scanned image it
was cut from, the test knows which printed page that image was rendered
from, and the name on that page is read as text from the PDF that TeX
wrote. Nothing the program worked out along the way is used to judge it.

One skill runs to two sheets, the way mat-106's FCP does, and the stack
loses or smudges a sheet of three of those papers (DESIGN 31).

Google is replaced where the request leaves the machine: `urlopen`,
which `form.call` looks up each time. The form's address is at
`example.invalid`, which cannot resolve, so even an unreplaced call
reaches nobody. Every student is invented, at `example.invalid`.
"""

import base64
import hashlib
import io
import json
import os
import random
import re
import shutil
import time
import urllib.request

import pytest

from checkit_printit import form as form_mod
from checkit_printit import pageindex, record
from checkit_printit import roster as roster_mod
from checkit_printit.compile import find_pdflatex

pdflatex = find_pdflatex()
pytestmark = pytest.mark.skipif(not pdflatex, reason="no pdflatex")

COURSE = "Mail"
URL = "https://script.example.invalid/exec"
SECRET = "not-a-real-secret"

#: The class. Vetch sat nothing; Tansy goes by Tee.
STUDENTS = [
    dict(first="Quill", last="Abacus", sid="806100001"),
    dict(first="Rune", last="Bellows", sid="806100002"),
    dict(first="Sable", last="Cogwheel", sid="806100003"),
    dict(first="Tansy", last="Dovetail", sid="806100004", pref_first="Tee"),
    dict(first="Vetch", last="Ferrule", sid="806100005"),
]


def _shown(s):
    return f"{s.get('pref_first') or s['first']} {s['last']}"


def _address(s):
    return f"{s['first'].lower()}.{s['last'].lower()}@example.invalid"


BY_SHOWN = {_shown(s): s for s in STUDENTS}

#: What happened, as he would see it holding the papers:
#: (name printed on the paper, skill) -> (whose it turned out to be, mark).
#: Quill and Rune swapped AD papers, so each wrote on the other's and he
#: re-matches both on Scans. Sable's SU is his "?", left out of the
#: email. All of Vetch's never came back.
WHAT_HAPPENED = {
    ("Quill Abacus", "AD"): ("Rune Bellows", "failed"),
    ("Rune Bellows", "AD"): ("Quill Abacus", "passed"),
    ("Quill Abacus", "SU"): ("Quill Abacus", "failed"),
    ("Rune Bellows", "SU"): ("Rune Bellows", "passed"),
    ("Sable Cogwheel", "AD"): ("Sable Cogwheel", "passed"),
    ("Sable Cogwheel", "SU"): ("Sable Cogwheel", "queried"),
    ("Tee Dovetail", "AD"): ("Tee Dovetail", "failed"),
    ("Tee Dovetail", "SU"): ("Tee Dovetail", "passed"),
}

#: Sheets of papers somebody sat that never came back: (name printed,
#: skill, which sheet of the paper). Rune's AD, which Quill wrote on,
#: lost its first sheet, the one with the box; Sable's AD lost its
#: second -- the case that once recorded her pass as "absent".
LOST = {("Rune Bellows", "AD", 1), ("Sable Cogwheel", "AD", 2)}

#: Sheets whose footer code is smudged, so he matches them by hand: a
#: one-sheet paper, and the second sheet of a two-sheet one.
SMUDGED = {("Quill Abacus", "SU", 1), ("Tee Dovetail", "AD", 2)}

#: Later, he settles Sable's "?" as a pass.
SETTLED = {("Sable Cogwheel", "SU"): ("Sable Cogwheel", "passed")}

#: Later still, he changes Rune's SU on Progress: the pass the scan
#: recorded becomes Not yet.
CHANGED = {("Rune Bellows", "SU"): ("Rune Bellows", "failed")}

#: What the plan warns about: papers short of a sheet, and whose email
#: goes without it.
SHORT = {"Quill Abacus": "AD has 1 of 2 pages",
         "Sable Cogwheel": "AD has 1 of 2 pages"}

#: The template saved on Settings, every field a student would notice.
SUBJECT = "{{assmt_title}} for {{name}}"
BODY = "Hi {{pref_first}},\n\n{{results}}\n\n{{instructor}}\n"

#: The course's two instructor names (DESIGN 33), invented and unlike:
#: a letter signed with the print name is the bug.
PRINT_NAME = "Quillfeather"
EMAIL_NAME = "Orla"

#: The run's skills in order, their titles, and printit's own words for
#: a mark (the course has no gradebook matching).
SKILLS = {"AD": "Adding", "SU": "Subtracting"}
WORDS = {"passed": "Pass", "failed": "Not yet"}

#: AD's print template, with a second sheet, broken the way mat-106's
#: FCP breaks its own: `\newpage`, then the continuation style, which
#: prints no grading box.
TWO_SHEETS = r"""\setvseed{\VAR{seed}}
\skillheader{AD}

Compute the following.

\begin{enumerate}
    \item $\VAR{a} + \VAR{b} = $ \fillinblank[1in]{\VAR{answer}}
\end{enumerate}

\newpage
\thispagestyle{skillcontinued}
SECOND SHEET OF AD
"""


# ------------------------------------------------------------ Google --

class Script:
    """The form's script as the network sees it, remembering every email.

    Answers `ping` with the version that can mail and `quota` with room
    for the class. Anything addressed elsewhere, or without the secret,
    fails the test: it would mean a request built from the wrong
    connection.
    """

    def __init__(self):
        self.mail = []

    def __call__(self, request, timeout=None):
        assert request.full_url == URL, request.full_url
        sent = json.loads(request.data.decode("utf-8"))
        assert sent["secret"] == SECRET
        op = sent["op"]
        if op == "ping":
            answer = {"ok": True, "version": 2}
        elif op == "quota":
            answer = {"ok": True, "remaining": 100}
        elif op == "mail":
            self.mail.append(sent["payload"])
            answer = {"ok": True}
        else:
            raise AssertionError(f"the script was asked to {op!r}")
        return io.BytesIO(json.dumps(answer).encode("utf-8"))


# ------------------------------------------------------ reading paper --

def _what_each_page_says(text):
    """`{page: (name, skill)}`, read as a person reads the paper.

    The name is in every page's header, followed by the course on the
    same row; the id, when there is one, is on a row of its own below
    (DESIGN 45), so it is not what ends the name. The skill code is in a first
    sheet's footer beside its version ("Quiz 5 11/30 v420 AD"); a
    continuation sheet prints the version alone ("v420 Quiz 5 11/30"),
    and is matched to its first sheet by name and version, which is
    what `skillcontinued` keeps them for.
    """
    seen, skill_of = {}, {}
    for page, words in text.items():
        name = re.search(r"Name: (.+?)\s+" + re.escape(COURSE) + r"\b",
                         words).group(1)
        footer = words.splitlines()[-1]
        version = re.search(r"\bv(\d+)\b", footer).group(1)
        code = re.search(r"\bv\d+ ([A-Z]{2})$", footer)
        seen[page] = (name, version)
        if code:
            assert (name, version) not in skill_of
            skill_of[(name, version)] = code.group(1)
    return {page: (name, skill_of[(name, version)])
            for page, (name, version) in seen.items()}


def _which_sheet(printed):
    """`{page: n}`: which sheet of its paper each printed page is."""
    out, count = {}, {}
    for page in sorted(printed):
        count[printed[page]] = count.get(printed[page], 0) + 1
        out[page] = count[printed[page]]
    return out


def _fingerprint(doc, n):
    """One page, drawn small: the same image gives the same bytes."""
    bitmap = doc[n - 1].render(scale=0.2).to_pil().convert("L")
    return hashlib.sha256(bitmap.tobytes()).hexdigest()


def _smudge_footer(image):
    """Paper over the bottom of a scanned page, where the code is."""
    from PIL import ImageDraw
    ImageDraw.Draw(image).rectangle(
        [0, int(image.height * 0.87), image.width, image.height],
        fill=(243, 243, 243))


def _base64(path):
    with open(path, "rb") as f:
        return base64.b64encode(f.read()).decode("ascii")


def _wait(worker, what, seconds=300):
    end = time.monotonic() + seconds
    while worker.running:
        if time.monotonic() > end:
            raise AssertionError(f"{what} took longer than {seconds}s")
        time.sleep(0.1)
    assert not worker.error, worker.error


def _as_the_page_sends(row, sid, outcome, joined=(), released=()):
    """One decision, shaped as `saveScans` in app.js shapes it."""
    return {"id": row["id"], "outcome": outcome, "sid": sid,
            "skill": row["skill"], "run": row["run"],
            "joined": list(joined), "released": list(released)}


# ---------------------------------------------------------- the chain --

@pytest.fixture(scope="module")
def chain(bank_dir, tmp_path_factory):
    """Run the whole thing once; the tests below read what came out."""
    pdfium = pytest.importorskip("pypdfium2")
    pytest.importorskip("numpy")
    from checkit_printit import course as course_mod
    from checkit_printit import gui as gui_mod
    from checkit_printit import printjob, runner
    from test_scans import blank_like, scanned_images, write_pdf

    home = tmp_path_factory.mktemp("home")
    bank = tmp_path_factory.mktemp("bank") / "bank"
    shutil.copytree(bank_dir, bank)
    (bank / "outcomes" / "AD" / "textemplate.tex").write_text(
        TWO_SHEETS, encoding="utf-8")

    with pytest.MonkeyPatch.context() as mp:
        mp.setenv("CHECKIT_PRINTIT_HOME", str(home))
        mp.setattr(gui_mod, "SCANNING", gui_mod.Scanning())
        mp.setattr(gui_mod, "MAILING", gui_mod.Mailing())
        script = Script()
        mp.setattr(urllib.request, "urlopen", script)

        # -- the course: a roster, a room, a connected form ------------
        course_mod.init(COURSE, bank=str(bank), adopt=None)
        course_mod.save_identity(COURSE, {"professor": PRINT_NAME,
                                          "email_name": EMAIL_NAME})
        folder = os.path.join(str(home), "courses", COURSE)
        roster = roster_mod.Roster([
            roster_mod.Student(name=f"{s['first']} {s['last']}", skills=[],
                               sid=s["sid"], first=s["first"],
                               last=s["last"],
                               pref_first=s.get("pref_first", ""),
                               email=_address(s))
            for s in STUDENTS])
        with open(os.path.join(folder, "roster.toml"), "w",
                  encoding="utf-8") as f:
            f.write(roster_mod.to_toml(roster, "test"))
        seats = ", ".join(f'"{s["first"]} {s["last"]}"' for s in STUDENTS)
        with open(os.path.join(folder, "seating.toml"), "w",
                  encoding="utf-8") as f:
            f.write(f'versions = ["A", "B"]\n\n[[group]]\nseats = [{seats}]\n')
        form_mod.save(folder, form_mod.Connection(url=URL, secret=SECRET))

        # -- print it, as the Print tab does ---------------------------
        draft = dict(printjob.load_draft(COURSE))
        draft.update(title="Quiz 5", date="2026-11-30", import_from="",
                     append_for_everyone=list(SKILLS), keys=False)
        job = printjob.write_job(COURSE, draft, course_name=COURSE,
                                 root=os.path.join(str(home), "jobs"))
        out = os.path.join(str(home), "out")
        built = runner.run(os.path.join(job, "publication.toml"), out=out,
                           install_theme=False, seed=7)
        assert built.compiled and built.record_path, built.record_error

        # -- what each printed page says, read off the page itself -----
        main = pdfium.PdfDocument(os.path.join(out, "main.pdf"))
        index = pageindex.load(out)
        printed = _what_each_page_says(
            {n: main[n - 1].get_textpage().get_text_range()
             for n in index.pages})
        main.close()
        sheet = _which_sheet(printed)

        # -- the stack that came back: shuffled, two files, a blank ----
        # Only the sheets of papers somebody sat, less the lost ones.
        # Which those are is decided from the words on the page, not
        # from the index.
        came_back = [n for n in sorted(printed)
                     if printed[n] in WHAT_HAPPENED
                     and (*printed[n], sheet[n]) not in LOST]
        rng = random.Random(5)
        rng.shuffle(came_back)
        images = scanned_images(os.path.join(out, "main.pdf"), came_back, rng)
        # Sheets whose footer is smudged, so the reader cannot place
        # them and he matches them by hand.
        smudged = [p for p in came_back if (*printed[p], sheet[p]) in SMUDGED]
        for p in smudged:
            _smudge_footer(images[came_back.index(p)])
        images.insert(4, blank_like(images[0], rng))
        came_back.insert(4, None)
        half = len(images) // 2
        stack = tmp_path_factory.mktemp("stack")
        uploaded = [write_pdf(images[:half], stack / "front.pdf"),
                    write_pdf(images[half:], stack / "back.pdf")]

        # -- Scans: hand over the files, as the file picker does -------
        course = gui_mod.Course(COURSE)
        started = gui_mod.api_scan_start(course, {"files": [
            {"name": os.path.basename(p), "data": _base64(p)}
            for p in uploaded]})
        _wait(gui_mod.SCANNING, "reading the stack")
        stored = started["files"]
        # Stored scan, page in it -> the printed page it was rendered
        # from. The test's own knowledge; the app never sees it.
        truth = {}
        for k, run_page in enumerate(came_back):
            name = stored[0] if k < half else stored[1]
            truth[(name, k + 1 if k < half else k - half + 1)] = run_page

        review = gui_mod.SCANNING.result["review"]
        unplaced = gui_mod.SCANNING.result["unplaced"]

        # -- the sheets he matches by hand, as `applyMatchTo` does -----
        # Skill, then student; the sheet joins that student's paper of
        # that skill, in the one page it is short of.
        joined = {}
        for loose in unplaced:
            page = truth[(loose["file"], loose["at"])]
            if page is None:
                continue                                  # the blank
            name, skill = printed[page]
            owner = BY_SHOWN[WHAT_HAPPENED[(name, skill)][0]]["sid"]
            (paper,) = [r for r in review if r["sid"] == owner
                        and r["skill"] == skill and r["lost"]]
            (n,) = paper["lost"]
            # The page it fills is the one he is holding.
            assert paper["pages"][n - 1]["runPage"] == page
            joined.setdefault(paper["id"], []).append(
                {"file": loose["file"], "page": loose["at"],
                 "runPage": page})

        # -- decide every paper as he would, holding it ----------------
        # Marked by what is on the paper in his hand (the test's own
        # knowledge), not by whose the reader said it was. A paper with
        # nothing in hand is absent, as the page has it already.
        decided = []
        for row in review:
            held = ([p["at"][0] for p in row["pages"] if p["at"]]
                    + joined.get(row["id"], []))
            if not held:
                decided.append(_as_the_page_sends(row, row["sid"], "absent"))
                continue
            seen = printed[truth[(held[0]["file"], held[0]["page"])]]
            owner, mark = WHAT_HAPPENED[seen]
            decided.append(_as_the_page_sends(
                row, BY_SHOWN[owner]["sid"], mark, joined.get(row["id"], [])))
        gui_mod.api_scan_save(course, {"decisions": decided})

        # -- Settings: the template; then the send ---------------------
        gui_mod.api_email_template_save(
            course, {"subject": SUBJECT, "body": BODY})
        runs = record.runs(course.file("record"))
        assert len(runs) == 1
        run_id = runs[0]["run_id"]
        plan = gui_mod.api_email_plan(course, {"id": run_id})
        gui_mod.api_email_send(course, {"id": run_id})
        _wait(gui_mod.MAILING, "sending")
        first_mail = list(script.mail)

        # -- later: he settles Sable's "?", saves, sends again ---------
        # The page sends only the rows that changed since the last save
        # (`unsavedReview` in app.js), so this save carries one row.
        sable = BY_SHOWN["Sable Cogwheel"]["sid"]
        gui_mod.api_scan_save(course, {"decisions": [
            _as_the_page_sends(row, sable, "passed") for row in review
            if row["sid"] == sable and row["skill"] == "SU"]})
        replan = gui_mod.api_email_plan(course, {"id": run_id})
        gui_mod.api_email_send(course, {"id": run_id})
        _wait(gui_mod.MAILING, "sending again")
        second_mail = len(script.mail)

        # -- another day: the stack opened again, as "Open again" does -
        gui_mod.api_scan_clear(course, {})
        gui_mod.api_scan_reopen(course, {"ids": stored})
        _wait(gui_mod.SCANNING, "reading the stack again")
        reread = gui_mod.SCANNING.result
        # What every page was stored as after both sends, for the tests
        # that judge the saves; the unmatch below changes one of them.
        stored_pages = {name: record.scan_corrections(
            course.file("record"), name) for name in stored}

        # -- he unmatches Tee's second AD sheet, saves, opens it again -
        # With the table still up, as "Open again" is pressed: no Start
        # over between, so what the server remembers of the last read
        # is in play.
        tee = BY_SHOWN["Tee Dovetail"]["sid"]
        (tee_ad,) = [r for r in reread["review"]
                     if r["sid"] == tee and r["skill"] == "AD"]
        (gone,) = tee_ad["pages"][1]["at"]
        assert gone.get("byHand"), "the read did not mark it as by hand"
        gui_mod.api_scan_save(course, {"decisions": [_as_the_page_sends(
            tee_ad, tee, "failed",
            released=[{"file": gone["file"], "page": gone["page"]}])]})
        gui_mod.api_scan_reopen(course, {"ids": stored})
        _wait(gui_mod.SCANNING, "reading the stack a third time")
        unmatched = dict(read=gui_mod.SCANNING.result,
                         sheet=(gone["file"], gone["page"]))

        # -- he changes a mark on Progress, then presses Send ---------
        # Through the handler the drill-in's track calls, not Scans: the
        # other place a result can be changed after the scan.
        for (shown, skill), (_, mark) in CHANGED.items():
            gui_mod.api_progress_set(course, {
                "runId": run_id, "sid": BY_SHOWN[shown]["sid"],
                "slug": skill, "outcome": mark})
        gui_mod.api_email_send(course, {"id": run_id})
        _wait(gui_mod.MAILING, "sending after Progress")

        # Every page of every stored scan, by how it looks.
        looks = {}
        for name in stored:
            doc = pdfium.PdfDocument(os.path.join(folder, "scans", name))
            for n in range(1, len(doc) + 1):
                looks[_fingerprint(doc, n)] = (name, n)
            doc.close()

        yield dict(printed=printed, sheet=sheet, truth=truth, looks=looks,
                   stored=stored, came_back=came_back, plan=plan,
                   review=review,
                   unplaced=[truth[(s["file"], s["at"])] for s in unplaced],
                   smudged=smudged,
                   mail=first_mail, replan=replan, reread=reread,
                   stored_pages=stored_pages, unmatched=unmatched,
                   remail=script.mail[len(first_mail):second_mail],
                   after_progress=script.mail[second_mail:],
                   record=course.file("record"), run_id=run_id,
                   pdfium=pdfium)


# ---------------------------------------------------- what to expect --

def _expected(chain, happened=WHAT_HAPPENED):
    """`{address: (subject, body, printed pages in order)}` for everyone
    who sat, worked out from what happened -- never from the record."""
    out = {}
    for shown, student in BY_SHOWN.items():
        lines, pages, sat = [], [], False
        for skill, title in SKILLS.items():
            marks = {mark for (_, s), (owner, mark) in happened.items()
                     if owner == shown and s == skill}
            if not marks:
                continue
            sat = True
            (mark,) = marks
            if mark == "queried":
                continue            # left out, with its pages (the default)
            lines.append(f"{skill} {title}: {WORDS[mark]}")
            pages += sorted(
                p for p in chain["came_back"] if p is not None
                and chain["printed"][p][1] == skill
                and happened[chain["printed"][p]][0] == shown)
        if sat:
            greet = student.get("pref_first") or student["first"]
            out[_address(student)] = (
                f"Quiz 5 for {shown}",
                f"Hi {greet},\n\n" + "\n".join(lines)
                + f"\n\n{EMAIL_NAME}\n", pages)
    return out


def _pages_in(chain, mail):
    """The printed pages in one email's attachment, in its order: each
    page found among the stored scans by how it looks, then traced to
    the printed page the test rendered it from."""
    (attached,) = mail["attachments"]
    pdf = chain["pdfium"].PdfDocument(base64.b64decode(attached["data"]))
    try:
        out = []
        for n in range(1, len(pdf) + 1):
            where = chain["looks"].get(_fingerprint(pdf, n))
            assert where, f"page {n} to {mail['to']} is from no stored scan"
            out.append(chain["truth"][where])
        return out
    finally:
        pdf.close()


def _row(chain, shown, skill):
    """The one Scans row for the paper printed with this name."""
    sid = BY_SHOWN[shown]["sid"]
    (row,) = [r for r in chain["review"]
              if r["sid"] == sid and r["skill"] == skill]
    return row


# -------------------------------------------------------- the premise --

def test_the_stack_is_as_a_copier_hands_it_back(chain):
    """Out of order, across two files, and one page number in both files
    holding two different students' papers -- so a page looked up by its
    number alone would be the wrong student's. Asserted, because every
    test below would pass on a tidy stack by luck."""
    came = [p for p in chain["came_back"] if p is not None]
    assert came != sorted(came)
    front, back = ({k: p for (name, k), p in chain["truth"].items()
                    if name == stored and p is not None}
                   for stored in chain["stored"])
    assert any(chain["printed"][front[k]][0] != chain["printed"][back[k]][0]
               for k in front.keys() & back.keys())


def test_the_smudged_sheets_and_the_blank_are_all_that_did_not_place(chain):
    """So exactly those went through the hand-matching path -- one of
    them the second sheet of a paper."""
    assert sorted(chain["unplaced"], key=str) == \
        sorted(chain["smudged"] + [None], key=str)
    assert {chain["sheet"][p] for p in chain["smudged"]} == {1, 2}


# --------------------------------------------- one row per paper (31) --

def test_every_paper_is_one_row_however_many_sheets(chain):
    """Five students, two skills, one of them on two sheets: ten rows.
    A second sheet was once a row of its own, and so was a second sheet
    that did not come back."""
    printed_pairs = {(BY_SHOWN[name]["sid"], skill)
                     for name, skill in chain["printed"].values()}
    got = [(r["sid"], r["skill"]) for r in chain["review"]]
    assert sorted(got) == sorted(printed_pairs)


def test_a_paper_short_of_a_sheet_says_which(chain):
    """As read, before anything is matched by hand: Tee's second sheet is
    the smudged one, still in the unplaced table."""
    short = {(r["sid"], r["skill"]): r["lost"] for r in chain["review"]
             if r["scanned"] and r["lost"]}
    assert short == {
        (BY_SHOWN["Rune Bellows"]["sid"], "AD"): [1],
        (BY_SHOWN["Sable Cogwheel"]["sid"], "AD"): [2],
        (BY_SHOWN["Tee Dovetail"]["sid"], "AD"): [2],
    }


def test_a_paper_without_its_first_sheet_is_marked_by_looking(chain):
    """The sheet with the box is lost, so nothing is read and nothing is
    suggested; the row shows the sheet that did come back."""
    row = _row(chain, "Rune Bellows", "AD")
    assert (row["scanned"], row["read"], row["outcome"], row["sure"]) == (
        True, "", "", None)
    assert row["look"] and not row["crops"]


def test_no_sheet_is_saved_over_its_paper(chain):
    """Every paper's result is the mark he gave the paper. A lost second
    sheet once came up as an absentee and was saved over the pass."""
    final = {**WHAT_HAPPENED, **SETTLED, **CHANGED}
    want = {(BY_SHOWN[owner]["sid"], skill): mark
            for (_, skill), (owner, mark) in final.items()}
    want.update({(BY_SHOWN["Vetch Ferrule"]["sid"], s): "absent"
                 for s in SKILLS})
    got = {(sid, skill): record.history(chain["record"], sid, skill)[0][
               "outcome"] for sid, skill in want}
    assert got == want


# ------------------------------------------------------ the first send --

def test_everyone_who_sat_gets_one_email_and_nobody_else(chain):
    assert sorted(m["to"] for m in chain["mail"]) == sorted(_expected(chain))


def test_every_attached_page_is_the_recipient_s_own_paper(chain):
    """The check a student makes: the name on each page is theirs --
    or, for the two papers he re-matched, the paper he gave them."""
    for mail in chain["mail"] + chain["remail"]:
        for page in _pages_in(chain, mail):
            assert page is not None, f"a blank page went to {mail['to']}"
            owner = WHAT_HAPPENED[chain["printed"][page]][0]
            assert _address(BY_SHOWN[owner]) == mail["to"], (
                f"printed page {page}, {chain['printed'][page]}, "
                f"went to {mail['to']}")


def test_every_page_they_wrote_is_attached_in_printed_order(chain):
    """Every sheet that came back, a smudged second sheet matched by hand
    among them, in its place; the "?" skill's page left out with it; a
    paper short of a sheet warned about, and nothing else."""
    got = {m["to"]: _pages_in(chain, m) for m in chain["mail"]}
    assert got == {to: pages for to, (_, _, pages) in _expected(chain).items()}
    warned = {l["sid"]: l["warning"] for l in chain["plan"]["letters"]}
    assert warned == {BY_SHOWN[shown]["sid"]: SHORT.get(shown, "")
                      for shown in BY_SHOWN if shown != "Vetch Ferrule"}


def test_each_email_is_the_saved_template_filled_for_its_student(chain):
    """Subject and body exactly: the name they go by, their own marks,
    in the run's order, in printit's words."""
    got = {m["to"]: (m["subject"], m["body"]) for m in chain["mail"]}
    assert got == {to: (subject, body)
                   for to, (subject, body, _) in _expected(chain).items()}


# ----------------------------------------------------- the second send --

def test_settling_a_question_mark_emails_that_student_alone_again(chain):
    """With the settled mark and every page of theirs, both sheets of
    the paper decided at the first save included."""
    later = _expected(chain, {**WHAT_HAPPENED, **SETTLED})
    sable = _address(BY_SHOWN["Sable Cogwheel"])
    assert [m["to"] for m in chain["remail"]] == [sable]
    (mail,) = chain["remail"]
    assert (mail["subject"], mail["body"], _pages_in(chain, mail)) == \
        later[sable]


def test_a_mark_changed_on_progress_is_what_the_next_email_says(chain):
    """After the scan was saved and emailed, he changed Rune's SU on
    Progress and pressed Send: Rune alone is emailed again, with the
    changed mark and every page of his, the rest as before."""
    later = _expected(chain, {**WHAT_HAPPENED, **SETTLED, **CHANGED})
    rune = _address(BY_SHOWN["Rune Bellows"])
    assert [m["to"] for m in chain["after_progress"]] == [rune]
    (mail,) = chain["after_progress"]
    assert (mail["subject"], mail["body"], _pages_in(chain, mail)) == \
        later[rune]
    assert "SU Subtracting: Not yet" in mail["body"]


def test_a_later_save_keeps_everyone_else_s_pages(chain):
    """A save sends only the rows that changed. The pages of every other
    paper in the stack must still be theirs afterwards -- the sheets
    matched by hand among them -- or the next email to any of them goes
    without its pages."""
    later = _expected(chain, {**WHAT_HAPPENED, **SETTLED})
    by_sid = {BY_SHOWN[shown]["sid"]: shown for shown in BY_SHOWN}
    got = {_address(BY_SHOWN[by_sid[l["sid"]]]): (l["pages"], l["warning"])
           for l in chain["replan"]["letters"]}
    assert got == {to: (len(pages), SHORT.get(shown, ""))
                   for shown in BY_SHOWN
                   for to, (_, _, pages) in later.items()
                   if to == _address(BY_SHOWN[shown])}


def test_every_scanned_page_is_stored_as_the_page_it_is(chain):
    """After both saves: each page of the stack is stored against the
    student whose paper it was and as the printed page it is -- a sheet
    matched by hand too, which has no printed page of its own to go by.
    That page is what puts it in order in every later email."""
    for scan_id in chain["stored"]:
        stored = chain["stored_pages"][scan_id]
        for (name, at), page in chain["truth"].items():
            if name != scan_id or page is None:
                continue
            owner = WHAT_HAPPENED[chain["printed"][page]][0]
            _, sid, _, run_page = stored[at]
            assert (sid, run_page) == (BY_SHOWN[owner]["sid"], page), (
                f"{scan_id} page {at}, printed page {page}")


def test_a_stack_read_again_is_as_he_left_it(chain):
    """Another day, the same stack opened again (DESIGN 31.6): every
    paper against the student he gave it to, every sheet in its own
    page -- the two he matched by hand among them, marked as such --
    and nothing left in Other pages but the blank."""
    reread = chain["reread"]
    assert [chain["truth"][(u["file"], u["at"])]
            for u in reread["unplaced"]] == [None]
    by_hand = []
    for row in reread["review"]:
        for slot in row["pages"]:
            for at in slot["at"]:
                page = chain["truth"][(at["file"], at["page"])]
                assert page == slot["runPage"], (row["id"], slot["n"])
                owner = WHAT_HAPPENED[chain["printed"][page]][0]
                assert row["sid"] == BY_SHOWN[owner]["sid"], row["id"]
                if at.get("byHand"):
                    by_hand.append(page)
    assert sorted(by_hand) == sorted(chain["smudged"])
    short = {(r["sid"], r["skill"]): r["lost"] for r in reread["review"]
             if r["scanned"] and r["lost"]}
    assert short == {(BY_SHOWN["Quill Abacus"]["sid"], "AD"): [1],
                     (BY_SHOWN["Sable Cogwheel"]["sid"], "AD"): [2]}


def test_an_unmatched_sheet_stays_unmatched_when_opened_again(chain):
    """He took Tee's second AD sheet back out of her paper and saved.
    Opened again, the sheet is in Other pages and her paper is short of
    it -- not put back by what an earlier read or save remembered."""
    read, sheet = chain["unmatched"]["read"], chain["unmatched"]["sheet"]
    assert sheet in [(u["file"], u["at"]) for u in read["unplaced"]]
    tee = BY_SHOWN["Tee Dovetail"]["sid"]
    (row,) = [r for r in read["review"]
              if r["sid"] == tee and r["skill"] == "AD"]
    assert row["lost"] == [2]
    assert sheet[1] not in record.scan_corrections(chain["record"], sheet[0])


def test_the_record_says_who_was_told_what(chain):
    told = {}
    for (_, skill), (owner, mark) in {**WHAT_HAPPENED, **SETTLED,
                                      **CHANGED}.items():
        told.setdefault(BY_SHOWN[owner]["sid"], {})[skill] = mark
    assert record.mailed_in(chain["record"], chain["run_id"]) == told

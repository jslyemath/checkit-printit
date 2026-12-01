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
#: email. Tansy's AD and all of Vetch's never came back.
WHAT_HAPPENED = {
    ("Quill Abacus", "AD"): ("Rune Bellows", "failed"),
    ("Rune Bellows", "AD"): ("Quill Abacus", "passed"),
    ("Quill Abacus", "SU"): ("Quill Abacus", "failed"),
    ("Rune Bellows", "SU"): ("Rune Bellows", "passed"),
    ("Sable Cogwheel", "AD"): ("Sable Cogwheel", "passed"),
    ("Sable Cogwheel", "SU"): ("Sable Cogwheel", "queried"),
    ("Tee Dovetail", "SU"): ("Tee Dovetail", "passed"),
}

#: The sheet whose footer code is smudged, so he matches it by hand.
SMUDGED = ("Quill Abacus", "SU")

#: Later, he settles Sable's "?" as a pass.
SETTLED = {("Sable Cogwheel", "SU"): ("Sable Cogwheel", "passed")}

#: The template saved on Settings, every field a student would notice.
SUBJECT = "{{assessment}} for {{name}}"
BODY = "Hi {{pref_first}},\n\n{{results}}\n"

#: The run's skills in order, their titles, and printit's own words for
#: a mark (the course has no gradebook matching).
SKILLS = {"AD": "Adding", "SU": "Subtracting"}
WORDS = {"passed": "Pass", "failed": "Not yet"}

#: AD's print template, with a second sheet, broken the way mat-106's
#: FCP breaks its own: `\newpage`, then the continuation style, which
#: prints no grading box. A paper that runs to two sheets is the case
#: that once lost its second page (DESIGN 21).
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

    The name is in every page's header. The skill code is in a first
    sheet's footer beside its version ("Quiz 5 11/30 v420 AD"); a
    continuation sheet prints the version alone ("v420 Quiz 5 11/30"),
    and is matched to its first sheet by name and version, which is
    what `skillcontinued` keeps them for.
    """
    seen, skill_of = {}, {}
    for page, words in text.items():
        name = re.search(r"Name: (.+?) ID:", words).group(1)
        footer = words.splitlines()[-1]
        version = re.search(r"\bv(\d+)\b", footer).group(1)
        code = re.search(r"\bv\d+ ([A-Z]{2})$", footer)
        seen[page] = (name, version)
        if code:
            assert (name, version) not in skill_of
            skill_of[(name, version)] = code.group(1)
    return {page: (name, skill_of[(name, version)])
            for page, (name, version) in seen.items()}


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


def _as_the_page_sends(row, sid, outcome):
    """One decision, shaped as `saveScans` in app.js shapes it."""
    return {"id": row["id"], "outcome": outcome, "sid": sid,
            "skill": row["skill"], "run": row["run"],
            "file": (row["at"][0]["file"] if row["at"] else ""),
            "page": (row["at"][0]["page"] if row["at"] else 0),
            "byHand": False}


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

        # -- the stack that came back: shuffled, two files, a blank ----
        # Only the papers somebody sat. Which ones those are is decided
        # from the words on the page, not from the index.
        came_back = [n for n in sorted(printed)
                     if printed[n] in WHAT_HAPPENED]
        rng = random.Random(5)
        rng.shuffle(came_back)
        images = scanned_images(os.path.join(out, "main.pdf"), came_back, rng)
        # One sheet whose footer is smudged, so the reader cannot place
        # it and he matches it by hand.
        smudged = next(p for p in came_back if printed[p] == SMUDGED)
        _smudge_footer(images[came_back.index(smudged)])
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

        # -- decide every paper as he would, holding it ----------------
        # Each row is marked by what is on the paper in his hand (the
        # test's own knowledge), not by whose the reader said it was.
        # A second sheet comes up as a row of its own with nothing
        # read, and Save waits until it is marked, so it is marked as
        # its paper is (ROADMAP, "A second sheet is a paper of its own").
        review = gui_mod.SCANNING.result["review"]
        decided = {}
        for row in review:
            if not row["scanned"]:
                decided[row["id"]] = (row["sid"], "absent")
                continue
            at = row["at"][0]
            seen = printed[truth[(at["file"], at["page"])]]
            owner, mark = WHAT_HAPPENED[seen]
            decided[row["id"]] = (BY_SHOWN[owner]["sid"], mark)
        # A sheet the reader could not place he matches by hand, as
        # `applyMatchTo` in app.js does: the run is the stack's.
        unplaced = gui_mod.SCANNING.result["unplaced"]
        stack_run = gui_mod.SCANNING.result["runs"][0]["no"]
        by_hand = []
        for sheet in unplaced:
            seen = printed.get(truth[(sheet["file"], sheet["at"])])
            if seen is None:
                continue                                  # the blank
            owner, mark = WHAT_HAPPENED[seen]
            by_hand.append({
                "id": f"hand-{sheet['file']}-{sheet['at']}",
                "outcome": mark, "sid": BY_SHOWN[owner]["sid"],
                "skill": seen[1], "run": sheet["run"] or stack_run,
                "file": sheet["file"], "page": sheet["at"], "byHand": True})
        gui_mod.api_scan_save(course, {"decisions": [
            _as_the_page_sends(row, *decided[row["id"]]) for row in review]
            + by_hand})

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
        sable = (BY_SHOWN["Sable Cogwheel"]["sid"], "queried")
        gui_mod.api_scan_save(course, {"decisions": [
            _as_the_page_sends(row, row["sid"], "passed")
            for row in review if decided[row["id"]] == sable]})
        replan = gui_mod.api_email_plan(course, {"id": run_id})
        gui_mod.api_email_send(course, {"id": run_id})
        _wait(gui_mod.MAILING, "sending again")

        # Every page of every stored scan, by how it looks.
        looks = {}
        for name in stored:
            doc = pdfium.PdfDocument(os.path.join(folder, "scans", name))
            for n in range(1, len(doc) + 1):
                looks[_fingerprint(doc, n)] = (name, n)
            doc.close()

        yield dict(printed=printed, truth=truth, looks=looks,
                   stored=stored, came_back=came_back, plan=plan,
                   unplaced=[truth[(s["file"], s["at"])] for s in unplaced],
                   smudged=smudged,
                   mail=first_mail, replan=replan,
                   remail=script.mail[len(first_mail):],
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
                f"Hi {greet},\n\n" + "\n".join(lines) + "\n", pages)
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


def test_the_smudged_sheet_and_the_blank_are_all_that_did_not_place(chain):
    """So exactly one sheet went through the hand-matching path."""
    assert sorted(chain["unplaced"], key=str) == \
        sorted([chain["smudged"], None], key=str)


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
    """Both sheets of a two-sheet paper; the "?" skill's page left out
    with it; nothing short, nothing warned about."""
    got = {m["to"]: _pages_in(chain, m) for m in chain["mail"]}
    assert got == {to: pages for to, (_, _, pages) in _expected(chain).items()}
    assert [l["warning"] for l in chain["plan"]["letters"]] == [""] * 4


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


def test_a_later_save_keeps_everyone_else_s_pages(chain):
    """A save sends only the rows that changed. The pages of every other
    paper in the stack must still be theirs afterwards, or the next
    email to any of them goes without its pages."""
    later = _expected(chain, {**WHAT_HAPPENED, **SETTLED})
    by_sid = {BY_SHOWN[shown]["sid"]: _address(BY_SHOWN[shown])
              for shown in BY_SHOWN}
    got = {by_sid[l["sid"]]: (l["pages"], l["warning"])
           for l in chain["replan"]["letters"]}
    assert got == {to: (len(pages), "")
                   for to, (_, _, pages) in later.items()}


def test_the_record_says_who_was_told_what(chain):
    told = {}
    for (_, skill), (owner, mark) in {**WHAT_HAPPENED, **SETTLED}.items():
        told.setdefault(BY_SHOWN[owner]["sid"], {})[skill] = mark
    assert record.mailed_in(chain["record"], chain["run_id"]) == told

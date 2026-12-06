"""What students chose, from the form's responses.

A form accumulates responses all term, and each one says which assessment
it is for: the "Confirm Skill Checkpoint Date" checkbox is the scoping key,
not a nudge. The retired Control Center used it to keep *one* date's
responses (`filterArrayBySingleDateCriterion(responses, 0, 2, GetDate)`).

Since DESIGN 23 a pull keeps **every** date: each response is placed on the
date its student confirmed and stored in the record, one answer per student
and date, and a print run imports whichever date it is for. Nothing a pull
does overwrites anything a person wrote -- the roster is no longer touched.

Two things changed in carrying the old script over, and still hold. It read
column 2 of a sheet, the positional fragility this design rejects
everywhere else; here the confirmation is found by its recorded item id.
And the date is read out of the student's own answer rather than a separate
column, because the answer is what says which assessment it was for.

Everything here is decided in Python rather than in the Apps Script, so it
can be tested without a network. The script returns what the form holds and
judges nothing.
"""

import collections
import dataclasses
import datetime
import os
import re

from . import availability as availability_mod
from . import record as record_mod
from . import roster as roster_mod


class ResponseError(Exception):
    pass


#: `Friday, 9/25` inside the confirmation sentence. Month and day only: that
#: is what the form says. The year comes from when the response was sent --
#: see `dated`.
_MONTH_DAY = re.compile(r"\b(\d{1,2})/(\d{1,2})\b")


def confirmed_date(answer):
    """The (month, day) a response says it is for, or None.

    `answer` is whatever the confirmation checkbox holds: a list with the one
    ticked option, a bare string, or nothing at all.
    """
    for text in _as_list(answer):
        found = _MONTH_DAY.search(str(text))
        if found:
            return int(found.group(1)), int(found.group(2))
    return None


def dated(month_day, sent):
    """The full date a (month, day) means, for a response sent at `sent`.

    The year that puts that day nearest the moment it was sent: a student
    answers for an assessment days ahead, so a December response for 1/8
    is next January's, and one in January for 12/18 last year's. None for
    a day no year has (13/40, or 2/29 three years in four).
    """
    month, day = month_day
    best = None
    for year in (sent.year - 1, sent.year, sent.year + 1):
        try:
            candidate = datetime.date(year, month, day)
        except ValueError:
            continue
        gap = abs((candidate - sent.date()).days)
        if best is None or gap < best[0]:
            best = (gap, candidate)
    return best[1] if best else None


def _as_list(answer):
    """A checkbox answers with a list, a text item with a string."""
    if answer is None:
        return []
    if isinstance(answer, (list, tuple)):
        return list(answer)
    return [answer]


def _timestamp(raw):
    text = str(raw or "").strip().replace("Z", "+00:00")
    try:
        when = datetime.datetime.fromisoformat(text)
    except ValueError:
        raise ResponseError(
            f"a response carries an unreadable timestamp: {raw!r}") from None
    # Google sends UTC; comparing aware and naive datetimes raises, and the
    # only uses here are ordering and finding the year, so strip the offset
    # rather than convert.
    return when.replace(tzinfo=None)


def slug_of(option, known=()):
    """`W1 - I can convert ...` -> `W1`.

    Split on the first ` - `, because a description may well contain another.
    `known` is checked when given, so a renamed or retired slug is reported
    rather than silently carried into a print run.
    """
    text = str(option).strip()
    if not text:
        return ""
    slug = text.split(" - ", 1)[0].strip()
    if known and slug not in known:
        return ""
    return slug


# ---------------------------------------------------------- every date --

@dataclasses.dataclass
class Collected:
    """Every response the form holds, placed on its date and its student.

    `rows` is keyed by (student key, ISO date), one per pair, the latest
    -- what `record.replace_responses` stores.
    """
    rows: dict = dataclasses.field(default_factory=dict)
    #: (address, ISO date): responded, and on nobody's roster.
    unknown_emails: list = dataclasses.field(default_factory=list)
    #: Ticked no date, or a day no year has; placed on no date.
    unconfirmed: int = 0
    #: Responses per ISO date, placed or not.
    per_date: collections.Counter = dataclasses.field(
        default_factory=collections.Counter)
    #: Replaced by a later one from the same student for the same date,
    #: per ISO date.
    superseded: collections.Counter = dataclasses.field(
        default_factory=collections.Counter)

    def dates(self):
        """`[(date, answers)]`, newest first."""
        count = collections.Counter(d for _, d in self.rows)
        return sorted(count.items(), reverse=True)

    def problems(self):
        """`{ISO date: {"unknown_emails": [address], "unrecognised":
        [(address, option)]}}`, for the dates that have any.

        Per date, so the app can warn about the date it imports from and
        no other (DESIGN 37.4). A response with no date ticked is on no
        date, and so in none of these."""
        out = {}

        def slot(iso):
            return out.setdefault(iso, {"unknown_emails": [], "unrecognised": []})

        for email, iso in self.unknown_emails:
            slot(iso)["unknown_emails"].append(email)
        for (_, iso), row in sorted(self.rows.items()):
            for option in row["unknown"]:
                slot(iso)["unrecognised"].append((row["email"], option))
        return out


def collect_all(raw_responses, roster, items, known_skills=()):
    """Join every response to a student and a date. Decides nothing it
    cannot explain.

    `items` is the recorded item id map, so the confirmation and the skill
    question are found by id and never by position -- the old script used
    `getItems(CHECKBOX)[1]`, and inserting one header above it silently
    retargeted every write.

    **Latest per student and date**, across every address the student has
    been seen under -- one real student appears under two in two same-day
    exports. "Latest wins" is the existing semantics: a student who changes
    their mind resubmits rather than editing.
    """
    confirm_id = (items or {}).get("confirm_date")
    choose_id = (items or {}).get("choose_skills")
    if not confirm_id or not choose_id:
        raise ResponseError(
            "this course does not know which form item is which. Run "
            "`checkit-printit form map` (or `form add-items`) first.")

    lookup = {}
    for student in roster:
        for address in student.all_emails():
            lookup.setdefault(address, student)

    out = Collected()
    for response in raw_responses:
        answers = response.get("answers") or {}
        said = confirmed_date(answers.get(str(confirm_id)))
        sent = _timestamp(response.get("timestamp"))
        day = dated(said, sent) if said else None
        if day is None:
            out.unconfirmed += 1
            continue
        iso = day.isoformat()
        out.per_date[iso] += 1
        email = str(response.get("email", "")).strip().lower()
        student = lookup.get(email)
        if student is None:
            if (email, iso) not in out.unknown_emails:
                out.unknown_emails.append((email, iso))
            continue
        picked, unknown = [], []
        for option in _as_list(answers.get(str(choose_id))):
            slug = slug_of(option, known_skills)
            if not slug:
                if str(option) not in unknown:
                    unknown.append(str(option))
            elif slug not in picked:
                picked.append(slug)
        key = roster_mod.key_of(student)
        slot = (key, iso)
        if slot in out.rows:
            out.superseded[iso] += 1
            if sent <= out.rows[slot]["sent"]:
                continue
        out.rows[slot] = {
            "sid": key, "date": iso, "skills": picked, "unknown": unknown,
            "submitted": sent.isoformat(timespec="seconds"),
            # In memory only, for the report: never stored.
            "sent": sent, "student": student, "email": email,
        }
    return out


# ------------------------------------------------------------- one date --

class Pull:
    """One date of a pull, in a shape the CLI and the app report."""

    def __init__(self):
        self.chosen = {}          # key -> [slug, ...]
        self.by_student = {}      # key -> (student, [slug, ...])
        self.unknown_emails = []  # responded for this date, not on the roster
        self.unrecognised = []    # (email, option) that is not a known skill
        self.unconfirmed = 0      # ticked no date, so on no date at all
        self.out_of_scope = 0     # for another date
        self.superseded = 0       # replaced by a later response
        self.silent = []          # on the roster, did not answer for it

    @property
    def answered(self):
        return len(self.by_student)


def summary(collected, roster, date):
    """What `collected` holds for one date, as a `Pull`."""
    day = availability_mod.as_date(date)
    if day is None:
        raise ResponseError(
            f"the assessment has no usable date ({date!r}), so responses "
            f"cannot be scoped to it. Set one on the Skills tab, or with "
            f"`skills set --date`.")
    iso = day.isoformat()
    out = Pull()
    for (key, when), row in sorted(collected.rows.items()):
        if when != iso:
            continue
        out.by_student[key] = (row["student"], row["skills"])
        out.chosen[key] = row["skills"]
        out.unrecognised += [(row["email"], option) for option in row["unknown"]]
    out.unknown_emails = [e for e, d in collected.unknown_emails if d == iso]
    out.unconfirmed = collected.unconfirmed
    out.out_of_scope = sum(n for d, n in collected.per_date.items()
                           if d != iso)
    out.superseded = collected.superseded[iso]
    answered = {id(s) for s, _ in out.by_student.values()}
    out.silent = [s for s in roster
                  if not s.dropped and id(s) not in answered]
    return out


def collect(raw_responses, roster, items, date, known_skills=()):
    """One date's answers: `collect_all`, then `summary`."""
    return summary(collect_all(raw_responses, roster, items, known_skills),
                   roster, date)


# ----------------------------------------------------------- the pull --

@dataclasses.dataclass
class PullOutcome:
    """What a pull found and what it did, so a caller only has to report.

    Every count the CLI used to compute inline lives here, because the web
    app needs the same ones and a second derivation of "how many were out
    of scope" is a second thing to get wrong.

    `pulled` is the course's assessment date; `dates` is every date.
    """

    pulled: "Pull"
    #: Responses the form holds in total, before any scoping.
    total: int
    assessment: str
    date: object
    #: False when the course names no bank, so only the open skills were
    #: recognised -- worth saying, because it changes what counts as an
    #: unrecognised answer.
    known_from_bank: bool
    written: bool = False
    record_path: str = ""
    #: `[(ISO date, answers)]`, newest first, for every date the form has.
    dates: list = dataclasses.field(default_factory=list)
    #: `Collected.problems()`: what is wrong, by date.
    problems: dict = dataclasses.field(default_factory=dict)

    @property
    def trouble(self):
        """Reasons a student might not get the paper they asked for.

        Reported, no longer a reason to refuse (DESIGN 23): a pull keeps
        every date, so one bad response from September would otherwise
        block every pull to the end of term. An unknown skill reaches the
        build as a refusal for that student instead.
        """
        return bool(self.pulled.unknown_emails or self.pulled.unrecognised)


def pull_for_course(space, *, write=True, force=False):
    """Read every response, and store them in the record by date.

    **A mirror of the form**: the stored answers are replaced whole by what
    the form holds now, so an answer deleted there leaves here too.

    `write=False` decides everything and stores nothing. `force` mirrors a
    form that returned no responses at all over a record that has some,
    which is otherwise refused: a form that suddenly holds nothing is
    likelier a fault than a fact.

    Everything it can go wrong with arrives as `ResponseError`, so a caller
    has one thing to catch and one message to show.
    """
    from . import course as course_mod
    from . import form as form_mod

    if not course_mod.exists(space):
        raise ResponseError(f"no course named {space!r}.")

    try:
        conn = form_mod.load(course_mod.path_for(space))
        av = availability_mod.load(course_mod.file_in(space, "availability"))
    except (availability_mod.AvailabilityError, form_mod.FormError) as exc:
        raise ResponseError(str(exc)) from None

    roster_path = course_mod.file_in(space, "roster")
    if not os.path.isfile(roster_path):
        raise ResponseError(
            f"{roster_path} does not exist, so there is nobody to match "
            f"responses to. Import a class list first.")
    try:
        people = roster_mod.load(roster_path)
    except (OSError, roster_mod.RosterError) as exc:
        raise ResponseError(str(exc)) from None

    try:
        answer = form_mod.call(conn, "responses")
    except form_mod.FormError as exc:
        raise ResponseError(str(exc)) from None
    raw = answer.get("responses") or []

    # A course with no bank still has an open list, and that is enough to
    # recognise an answer by.
    bank = course_mod.bank_for(space)
    known = tuple(bank.slugs()) if bank is not None else tuple(av.skills)

    collected = collect_all(raw, people, conn.items, known)
    record_path = course_mod.file_in(space, "record")
    out = PullOutcome(
        pulled=summary(collected, people, av.date),
        total=len(raw), assessment=av.name, date=av.date,
        known_from_bank=bank is not None, record_path=record_path,
        dates=collected.dates(), problems=collected.problems())

    if not write:
        return out
    held = record_mod.response_count(record_path)
    if not raw and held and not force:
        raise ResponseError(
            f"the form returned no responses at all, and the record holds "
            f"{held} answer(s) from earlier pulls. Pulling would erase them. "
            f"If the form really is empty now, pull with --force.")
    record_mod.replace_responses(record_path, [
        {k: row[k] for k in ("sid", "date", "skills", "unknown", "submitted")}
        for row in collected.rows.values()])
    out.written = True
    return out


# ---------------------------------------------------------- an import --

def answers_on(record_path, roster, date):
    """`{key: (skills, unknown)}`: every answer for one ISO date.

    The record's first. Then the roster's own `skills` / `chose_for`,
    written by pulls before DESIGN 23, for a student the record has none
    for -- one more dated set (principle 9). A roster answer counts for its
    own date only: one with no date is not provably for this one, and an
    old choice read as a current one is the 10/16 failure.
    """
    iso = str(date)
    out = {}
    if record_path:
        out = {key: (list(a["skills"]), list(a["unknown"]))
               for key, a in record_mod.responses_on(record_path, iso).items()}
    for student in roster:
        key = roster_mod.key_of(student)
        if (key not in out and student.skills and student.chose_for
                and student.chose_for.isoformat() == iso):
            out[key] = (list(student.skills), [])
    return out


def answered_dates(record_path, roster):
    """`[(ISO date, answers)]` for every date anyone answered, newest
    first: the record's, and the roster's old ones (as `answers_on`)."""
    count = collections.Counter(dict(
        record_mod.response_dates(record_path) if record_path else []))
    for date in {s.chose_for for s in roster if s.skills and s.chose_for}:
        iso = date.isoformat()
        count[iso] = len(answers_on(record_path, roster, iso))
    return sorted(count.items(), reverse=True)

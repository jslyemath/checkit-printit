"""Which skills are open for retake, and what the next assessment is.

One file, because the form push and the print job both need exactly this.
Descriptions are deliberately **not** here: they come from the bank's
`bank.xml`, which is already the single source for the printed skill headers
and for `Skill Descriptions.tex`. A second copy is how they drift apart.

The wording rules come from the Apps Script this replaces, kept at
`reference/control_center.gs` -- the number words, the three limiter modes,
and the unsubmittable state when nothing is open yet. They are reproduced
rather than reinvented so the form students see does not change character.
"""

import dataclasses
import datetime
import re

from . import fileio

#: 0 to 40, where 0 means "any". Straight from the Control Center script, so
#: the sentence students read is the one they have been reading all along.
NUMBER_WORDS = [
    "any", "one", "two", "three", "four", "five", "six", "seven", "eight",
    "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen",
    "sixteen", "seventeen", "eighteen", "nineteen", "twenty", "twenty one",
    "twenty two", "twenty three", "twenty four", "twenty five", "twenty six",
    "twenty seven", "twenty eight", "twenty nine", "thirty", "thirty one",
    "thirty two", "thirty three", "thirty four", "thirty five", "thirty six",
    "thirty seven", "thirty eight", "thirty nine", "forty",
]

LIMITS = ("at most", "at least", "exactly")

DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday",
        "Sunday"]


#: What `course init` writes, and what a course with no file reads as.
#: One copy, here, because `load` and the two setters start from it too.
TEMPLATE = '''# Which skills are open for retake, and what the next assessment is.
#
# Descriptions are not here -- they come from the bank's bank.xml, which is
# already the single source for the printed skill headers. A second copy is
# how they drift.
#
#   name    what it is called, e.g. "Skill Checkpoint Redo"
#   date    when it happens, 2026-09-18
#   due     when the form closes, 2026-09-17T23:59:00
#   choose  how many skills a student may pick; 0 means any number
#   limit   at most | at least | exactly
#   skills  the slugs open for retake
#
# Set them with `checkit-printit skills set` and `skills open`, or by hand.

[assessment]
name   = ""
date   = ""
due    = ""
choose = 0
limit  = "at most"

skills = []
'''


class AvailabilityError(Exception):
    pass


def _text(path):
    """The file, or the template when the course has none yet.

    `course init` writes the template, so a missing file is a course made
    before that, or one whose file was deleted: either way, nothing is
    open and no assessment is set, which is exactly what the template
    says. Reading it as the template gives the Skills view an empty page
    instead of a 400, and the first save writes the template out with the
    change in it. Any other failure to read is still an error.
    """
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except FileNotFoundError:
        return TEMPLATE
    except OSError as exc:
        raise AvailabilityError(str(exc)) from None


def number_word(count):
    """The word for a count, or the digits when it runs past the table."""
    try:
        count = int(count)
    except (TypeError, ValueError):
        return "any"
    if 0 <= count < len(NUMBER_WORDS):
        return NUMBER_WORDS[count]
    return str(count)


def as_date(value):
    """A date from a TOML date, a datetime, or an ISO-ish string."""
    if value in ("", None):
        return None
    if isinstance(value, datetime.datetime):
        return value.date()
    if isinstance(value, datetime.date):
        return value
    text = str(value).strip()
    for pattern in ("%Y-%m-%d", "%m/%d/%Y", "%m/%d/%y"):
        try:
            return datetime.datetime.strptime(text[:10], pattern).date()
        except ValueError:
            continue
    raise AvailabilityError(f"{value!r} is not a date I recognise. Use 2026-09-18.")


def as_datetime(value):
    if value in ("", None):
        return None
    if isinstance(value, datetime.datetime):
        return value
    if isinstance(value, datetime.date):
        return datetime.datetime.combine(value, datetime.time(23, 59))
    text = str(value).strip().replace(" ", "T")
    try:
        return datetime.datetime.fromisoformat(text)
    except ValueError:
        return datetime.datetime.combine(as_date(value), datetime.time(23, 59))


def spoken_date(value):
    """`Friday, 9/18` -- the form's own phrasing."""
    day = as_date(value)
    if day is None:
        return ""
    return f"{DAYS[day.weekday()]}, {day.month}/{day.day}"


def spoken_time(value):
    when = as_datetime(value)
    if when is None:
        return ""
    hour = when.hour % 12 or 12
    meridiem = "AM" if when.hour < 12 else "PM"
    return f"{hour}:{when.minute:02d} {meridiem}"


@dataclasses.dataclass
class Availability:
    """What is open for retake, and what the next assessment is.

    `nothing_to_say` is here rather than in either front end because
    both ask it and the rule is one sentence: a push writes the
    assessment's wording and its skill list into the form, so an
    assessment with no date and no skills has nothing to write and a
    push would replace real text with blanks.
    """

    name: str = ""
    date: object = None
    due: object = None
    choose: int = 0
    limit: str = "at most"
    skills: tuple = ()
    source_path: str = ""

    def nothing_to_say(self):
        """Why a push should be refused, or "" to go ahead.

        The date and the skills, not the name: the wording says when
        the assessment is and the question lists what may be chosen,
        and either of those being empty makes the form worse than it
        was. A missing name reads as a blank in one sentence; a
        missing skill list is a question nobody can answer.
        """
        missing = []
        if not self.date:
            missing.append("a date")
        if not self.skills:
            missing.append("any open skills")
        if not missing:
            return ""
        return ("the assessment has " + " and ".join(missing)
                + ", so a push would write blanks over what the form "
                  "says now. Set it with `checkit-printit skills set` "
                  "and `skills open` first")

    @property
    def unlimited(self):
        return not self.choose

    def question_title(self):
        """"Choose At Most THREE Skills", as the form shows it."""
        word = number_word(self.choose).upper()
        if self.unlimited:
            return f"Choose {word} Skills"
        return f"Choose {self.limit.title()} {word} Skills"

    def selecting_for(self):
        return (f"You are selecting {number_word(self.choose)} skill(s) you "
                f"would like to attempt on the {self.name} on "
                f"{spoken_date(self.date)}.")

    def due_notice(self):
        return (f"This form is due by {spoken_time(self.due)} on "
                f"{spoken_date(self.due)}. If you do not complete the form by "
                f"that time, then I cannot guarantee that I will have skills "
                f"printed for you to attempt.")

    def weekday(self):
        """Just "Friday".

        The skill question's help text names the day and not the date -- the
        script this replaces called dayOfDate() there and spoken_date()
        everywhere else, and the difference is visible to students.
        """
        day = as_date(self.date)
        return DAYS[day.weekday()] if day else ""

    def confirmation(self):
        return (f"I understand that I am selecting skills for "
                f"{spoken_date(self.date)}.")


def load(path):
    import tomllib
    try:
        raw = tomllib.loads(_text(path))
    except tomllib.TOMLDecodeError as exc:
        raise AvailabilityError(f"{path}: {exc}") from None
    block = raw.get("assessment", {})
    limit = str(block.get("limit", "at most")).strip().lower()
    if limit not in LIMITS:
        raise AvailabilityError(
            f"{path}: limit is {limit!r}; expected one of "
            + ", ".join(repr(x) for x in LIMITS)
        )
    return Availability(
        name=str(block.get("name", "")).strip(),
        date=block.get("date") or None,
        due=block.get("due") or None,
        choose=int(block.get("choose", 0) or 0),
        limit=limit,
        # `skills` sits under [assessment]: a TOML table runs to the next
        # header, so a key below one belongs to it however it is spaced. The
        # root is accepted too, for a file that puts it above.
        skills=tuple(str(s).strip()
                     for s in (block.get("skills") or raw.get("skills") or [])
                     if str(s).strip()),
        source_path=path,
    )


# ---------------------------------------------------------------- writing --

def _render(value):
    if isinstance(value, datetime.datetime):
        return value.isoformat()
    if isinstance(value, datetime.date):
        return value.isoformat()
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, (list, tuple)):
        return "[" + ", ".join(fileio.toml_string(v) for v in value) + "]"
    text = str(value)
    if not text:
        return '""'
    return fileio.toml_string(text)


def set_values(text, values):
    """Change keys in place, keeping comments and everything else.

    A line editor rather than a parse-and-rewrite for the same reason the
    seating file gets one: this file explains itself in comments, Python has
    no TOML writer, and a round trip would throw them away. A trailing comment
    on the line being changed survives too.
    """
    remaining = dict(values)
    out = []
    for line in text.splitlines(keepends=True):
        stripped = line.lstrip()
        if not stripped.startswith("#"):
            match = re.match(r"^(\s*)([A-Za-z_][\w-]*)(\s*=\s*)(.*?)(\s*)$",
                             line.rstrip("\n").rstrip("\r"))
            if match and match.group(2) in remaining:
                indent, key, equals, value, _ = match.groups()
                comment = ""
                hash_at = _comment_start(value)
                if hash_at is not None:
                    comment = "  " + value[hash_at:].strip()
                ending = line[len(line.rstrip("\r\n")):]
                out.append(f"{indent}{key}{equals}"
                           f"{_render(remaining.pop(key))}{comment}{ending}")
                continue
        out.append(line)
    if remaining:
        raise AvailabilityError(
            "no line to change for: " + ", ".join(sorted(remaining))
        )
    return "".join(out)


def _comment_start(value):
    """Where a trailing comment begins, ignoring hashes inside quotes."""
    quote = None
    for i, ch in enumerate(value):
        if quote:
            if ch == quote:
                quote = None
        elif ch in "\"'":
            quote = ch
        elif ch == "#":
            return i
    return None


def describe(av, descriptions=None):
    """What the form will say, so it can be read before it is pushed."""
    lines = [
        f"assessment  {av.name or '(unnamed)'}",
        f"date        {spoken_date(av.date) or '(not set)'}",
        f"due         {spoken_time(av.due)} {spoken_date(av.due)}".strip(),
        f"choose      {av.limit} {number_word(av.choose)}"
        if not av.unlimited else "choose      any number",
        "",
        f"open for retake ({len(av.skills)}):",
    ]
    if not av.skills:
        lines.append("  (none -- the form will say so and refuse submissions)")
    for slug in av.skills:
        text = (descriptions or {}).get(slug)
        lines.append(f"  {slug:6} {text}" if text else f"  {slug}")
    return "\n".join(lines)

# ------------------------------------------------------------- setting it --

def set_open(path, slugs, add=False, known=None):
    """Set which skills are open for retake. Returns the new list.

    `known` is the bank's slugs when there is a bank. A typo here reaches
    students as a missing option on the form and a missing paper in the pile,
    so an unrecognised slug is refused rather than written.

    Never prints: the CLI renders the returned list and the GUI serialises it.
    """
    current = load(path)
    if known is not None:
        unknown = [s for s in slugs if s not in known]
        if unknown:
            raise AvailabilityError(
                f"not in the bank: {', '.join(unknown)}. It has "
                f"{', '.join(sorted(known))}.")

    wanted = list(current.skills) if add else []
    for slug in slugs:
        if slug not in wanted:
            wanted.append(slug)

    text = _text(path)
    # Worked out in full before anything is written. `set_values` raises
    # when a key has no line, and used to do so after `open(path, "w")`
    # had already emptied the file (RV-10).
    fileio.atomic_write(path, set_values(text, {"skills": wanted}))
    return wanted


def set_assessment(path, name=None, date=None, due=None, choose=None,
                   limit=None):
    """Set the next assessment's name, dates and selection rule.

    Each argument is left alone when None, so a caller may set one field
    without knowing the others -- which is what a form with five inputs and
    one changed box needs.

    Returns the reloaded Availability. Raises rather than writing a partial
    change if any value is unusable.
    """
    values = {}
    if name is not None:
        values["name"] = name
    if date is not None:
        values["date"] = as_date(date) if date else ""
    if due is not None:
        values["due"] = as_datetime(due) if due else ""
    if choose is not None:
        values["choose"] = int(choose)
    if limit is not None:
        if limit not in LIMITS:
            raise AvailabilityError(
                f"{limit!r} is not a limit. Use one of: {', '.join(LIMITS)}.")
        values["limit"] = limit
    if not values:
        raise AvailabilityError("nothing to set.")

    text = _text(path)
    fileio.atomic_write(path, set_values(text, values))   # see set_open
    return load(path)

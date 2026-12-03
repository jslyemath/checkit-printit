"""Where a course's state lives between print jobs.

A job folder resolves its roster relative to itself, so every job used to
carry its own copy. Three copies of the same forty-eight students existed on
one machine, and a student who dropped had to be remembered and re-applied at
the next copy. Nothing detected the drift, because three files that disagree
are three valid files.

So the things that outlive a job -- who exists, where they sit, what is open
for retake, which form to talk to, what has been printed -- live in one place
and a job names it.

    ~/CheckItPrintIt/courses/MAT 106/
    |-- course.toml         identity, and the bank it prints from
    |-- roster.toml         every student, dropped ones included
    |-- seating.toml        groups and desks; the print list
    |-- availability.toml   skills open for retake, and the next assessment
    |-- form.toml           form id and item ids
    |-- record.db           what was printed, to whom, at which seed
    `-- secrets/            credentials, kept apart from configuration

**One course folder need not be one course.** An instructor may run both
sections of MAT 106 from a single folder, with one form and `section` as a
roster field. Another may make "MAT 106 820" and "MAT 106 830" and keep
them wholly apart -- a separate form, seating chart, availability list and
print record for each. Both are supported, neither is the default, and
nothing derives the directory name from the course code: it is named by
whoever makes it.

Outside every repository, always: these files carry names, student ids and
email addresses.
"""

import os
import shutil

from . import availability as availability_mod
from . import fileio

COURSES = "courses"
CONFIG = "course.toml"
SECRETS = "secrets"

#: Written by `init`, read by everything else.
FILENAMES = {
    "roster": "roster.toml",
    "seating": "seating.toml",
    "availability": "availability.toml",
    "form": "form.toml",
    "record": "record.db",
    "room": "room.json",
}


class CourseError(Exception):
    pass


def default_root():
    """Where courses live.

    Beside the job folders and the printed output, under one root that is
    deliberately not a repository. `CHECKIT_PRINTIT_HOME` moves all three
    together, which is what a second machine or a test needs.
    """
    home = os.environ.get("CHECKIT_PRINTIT_HOME")
    if home:
        return os.path.join(home, COURSES)
    return os.path.join(os.path.expanduser("~"), "CheckItPrintIt", COURSES)


def path_for(name, root=None):
    safe = str(name).strip().rstrip(". ")
    if not safe or safe in (".", "..") or os.path.sep in safe or "/" in safe:
        raise CourseError(
            f"{name!r} is not usable as a course name -- it becomes a "
            f"directory, so no slashes and no dots on their own."
        )
    return os.path.join(root or default_root(), safe)


def exists(name, root=None):
    return os.path.isfile(os.path.join(path_for(name, root), CONFIG))


def file_in(name, which, root=None):
    try:
        filename = FILENAMES[which]
    except KeyError:
        raise CourseError(f"a course has no {which!r}.") from None
    return os.path.join(path_for(name, root), filename)


CONFIG_TEMPLATE = '''# This course. Everything here outlives a single print job.
#
# A job's publication.toml points here from inside its own [course] table,
# rather than carrying its own copies of the roster and seating chart:
#
#     [course]
#     name   = "MAT 106"     # what prints in the header
#     folder = "{name}"      # this directory
#
# `folder` is a key in that table, not a table of its own, because a
# publication file already has a [course] table and TOML refuses a
# duplicate.
#
# Nothing forces one folder per course. Make one per section instead if
# you would rather keep two rosters, two forms and two records apart.

name      = "{name}"
code      = "{code}"
semester  = ""
professor = ""
email_name = ""

[bank]
path = "{bank}"

# How many passing checks each skill needs. Anything not listed needs
# one, which is the usual answer -- list a skill here only when it
# needs more.
#
# Here and not in the bank's bank.xml: that file is shared and
# published, and this is a decision about this semester's class.
#
#   [passing]
#   W4 = 2
[passing]
'''


def config(name, root=None):
    """`course.toml`, parsed. `{}` when the course has none.

    The one reader. There were five -- `thresholds`, `bank_for`,
    `identity`, `publication._course_bank` and the web app's
    `_course_identity` each opened and parsed the file themselves
    (review, 2026-11-16) -- and a TOML error came out of whichever ran
    first as the parser's own message, with no file name.
    """
    return config_at(path_for(name, root))


def config_at(folder):
    """`config`, for a course folder already in hand."""
    import tomllib
    path = os.path.join(folder, CONFIG)
    if not os.path.isfile(path):
        return {}
    try:
        with open(path, "rb") as f:
            return tomllib.load(f)
    except tomllib.TOMLDecodeError as exc:
        raise CourseError(f"{path} is not valid TOML: {exc}") from None


def bank_path(name, root=None):
    """Where the course's bank is, as an absolute path, or "" if unset."""
    declared = str((config(name, root).get("bank") or {}).get("path", "")).strip()
    if not declared:
        return ""
    return os.path.normpath(os.path.join(path_for(name, root), declared))


#: What a skill needs when nothing says otherwise.
DEFAULT_THRESHOLD = 1


def thresholds(name, root=None):
    """`{slug: passes needed}` for the skills that need more than the
    default. Everything absent needs `DEFAULT_THRESHOLD`.

    Only the exceptions are returned, rather than a row per skill,
    because the course does not know the bank's slug list and
    inventing one here would be a second copy of it that goes stale
    the moment an outcome is added.

    A value that is not a positive whole number is refused rather
    than rounded or ignored: `W4 = 0` would make a skill impossible
    to pass, and silently reading it as 1 would hide a typo in the
    one file a human edits by hand.
    """
    out = {}
    for slug, value in (config(name, root).get("passing") or {}).items():
        if not isinstance(value, int) or isinstance(value, bool) \
                or value < 1:
            raise CourseError(
                f"{os.path.join(path_for(name, root), CONFIG)}: [passing] "
                f"{slug} = {value!r}. A skill needs "
                f"a whole number of passes, at least one.")
        out[str(slug)] = value
    return out


def bank_for(name, root=None):
    """The bank this course prints from, or None.

    None is a normal state rather than a failure: a course can exist before
    it is pointed at a bank, and the views that do not need one still load.

    One function because there were two -- the CLI's `_bank_for` and the web
    app's `Course.bank` -- which is the shape of bug this codebase keeps
    finding late.
    """
    from .bank import Bank, BankError
    path = bank_path(name, root)
    if not path:
        return None
    try:
        return Bank(path)
    except BankError:
        return None


#: The scalars at the top of `course.toml`, in the order written. The
#: Settings tab's `IDENTITY_FIELDS` is a second copy, held to this one
#: by `test_course_identity.py`.
IDENTITY = ("name", "code", "semester", "professor", "email_name")


def identity(name, root=None):
    """The scalars at the top of `course.toml`, each defaulting to "".

    `semester` and `professor` print in the top right corner of every
    paper, via `\\date` and `\\author`, and the template creates them
    empty. `email_name` is the instructor in emails (DESIGN 33); see
    `email_name`.
    """
    raw = config(name, root)
    return {k: str(raw.get(k, "") or "") for k in IDENTITY}


def email_name(name, root=None):
    """The instructor's name as emails sign it: `email_name`, else
    `professor`.

    Two keys because one name did two jobs -- a surname in the printed
    corner, a first name at the foot of a letter (DESIGN 33). The
    fallback is the behaviour before `email_name` existed, so a course
    file written before it still signs its emails as it did.
    """
    ident = identity(name, root)
    return ident["email_name"].strip() or ident["professor"].strip()


def save_identity(name, fields, root=None):
    """Set the header scalars, leaving the rest of the file alone.

    A line rewrite rather than a dump, because `course.toml` is mostly a
    comment explaining itself, with `[bank]` underneath. Regenerating the
    file from its values would throw both away.

    This exists because there was no way to set these at all. The
    template writes `semester = ""` and `professor = ""`, nothing ever
    filled them, and the first run built entirely through the web app --
    2026-10-19 -- printed with an empty corner. The runs before it only
    had a semester and a professor because those were typed into a
    publication by hand.
    """
    config = os.path.join(path_for(name, root), CONFIG)
    if not os.path.isfile(config):
        raise CourseError(f"{config} does not exist.")
    with open(config, encoding="utf-8") as f:
        lines = f.read().splitlines()

    wanted = {k: str(fields.get(k, "")).strip()
              for k in IDENTITY if k in fields}
    if not wanted:
        return identity(name, root)

    seen = set()
    out = []
    for line in lines:
        key = line.split("=", 1)[0].strip() if "=" in line else ""
        # Column zero only, so a key sitting inside some other table is
        # left where it is: rewriting it would un-indent it and hand it
        # to whichever table it was under.
        #
        # A `#` test used to be here too and was dead -- a mutation pass
        # showed no test could tell whether it was there. The commented
        # example in the header is `#     name   = "MAT 106"`, whose key
        # splits as `#     name` and never matches anything in IDENTITY.
        if key in wanted and not line.startswith((" ", "\t")):
            out.append(f'{key:<9} = "{_escape(wanted[key])}"')
            seen.add(key)
        else:
            out.append(line)

    missing = [k for k in IDENTITY if k in wanted and k not in seen]
    if missing:
        # Nothing to rewrite, so insert after the last of these keys the
        # file has -- `email_name` beside `professor` in a file from
        # before it (DESIGN 33). With none, above `[bank]`, where the
        # template puts them; never at the end, underneath a table, where
        # they would belong to it. Directly above `[bank]` was the only
        # rule once, and put the key under the comment that heads the
        # table.
        own = [i for i, l in enumerate(out)
               if "=" in l and not l.startswith((" ", "\t"))
               and l.split("=", 1)[0].strip() in IDENTITY
               and not any(o.startswith("[") for o in out[:i])]
        at = own[-1] + 1 if own else next(
            (i for i, l in enumerate(out) if l.startswith("[bank]")),
            len(out))
        for k in reversed(missing):
            out.insert(at, f'{k:<9} = "{_escape(wanted[k])}"')

    fileio.atomic_write(config, "\n".join(out) + "\n")
    return identity(name, root)


def _escape(value):
    """The inside of a TOML string: `fileio.toml_string` without its
    quotes, for the places that write the quotes themselves."""
    return fileio.toml_string(value)[1:-1]


def init(name, bank="", root=None, adopt=None):
    """Create a course. Returns (path, notes).

    `adopt` names a job folder whose roster and seating are copied in, because
    a working course already has both and nobody should retype forty-eight
    students. What it copies is reported rather than assumed: an adopted
    roster carries display names and no ids, so the class list imported next
    has to reconcile against it.
    """
    path = path_for(name, root)
    if os.path.isfile(os.path.join(path, CONFIG)):
        raise CourseError(f"{path} already exists.")
    os.makedirs(os.path.join(path, SECRETS), exist_ok=True)
    notes = []

    # Escaped: a name with a double quote in it wrote a course.toml that
    # could not be read back (QB12 of the 2026-11-16 review).
    # `save_identity` already escaped; this was the second copy.
    fileio.atomic_write(os.path.join(path, CONFIG), CONFIG_TEMPLATE.format(
        name=_escape(name), code=_escape(name),
        bank=_escape(bank.replace("\\", "/"))))

    for which, source_name in (("roster", "roster.toml"),
                               ("seating", "seating.toml")):
        target = os.path.join(path, FILENAMES[which])
        source = os.path.join(adopt, source_name) if adopt else None
        if source and os.path.isfile(source):
            shutil.copy(source, target)
            notes.append(f"adopted {which} from {source}")
        elif adopt:
            notes.append(f"no {source_name} in {adopt}; left empty")

    if not os.path.exists(os.path.join(path, FILENAMES["availability"])):
        fileio.atomic_write(os.path.join(path, FILENAMES["availability"]),
                            availability_mod.TEMPLATE)

    adopted_roster = os.path.join(path, FILENAMES["roster"])
    if adopt and os.path.isfile(adopted_roster):
        # Asked, not assumed. This said every adopted roster carries
        # display names and no ids, which is true of one built from a
        # spreadsheet and false of one a class list has been imported
        # into -- and the first real course it ran against had a
        # Banner id and an email for all forty-five, so the advice was
        # to go and fix something that was not broken. Wrong
        # instructions in a tool's own output are worse than none: the
        # import it recommends would have been against a class list
        # older than the roster, which resurrects anybody who left.
        try:
            from .roster import load as _load_roster
            people = _load_roster(adopted_roster)
        except Exception:                            # noqa: BLE001
            people = None
        if people is not None:
            thin = [s for s in people if not (s.sid or s.alt_id or s.email)]
            if thin:
                notes.append(
                    f"{len(thin)} of {len(people)} adopted students have a "
                    f"name and no id -- import a class list to match on "
                    f"those names and fill the rest in")
    return path, notes


def newest_job(root=None):
    """The most recently modified job folder, to offer as the thing to adopt."""
    base = os.path.dirname(root or default_root())
    jobs = os.path.join(base, "jobs")
    if not os.path.isdir(jobs):
        return None
    candidates = [
        os.path.join(jobs, d) for d in os.listdir(jobs)
        if os.path.isfile(os.path.join(jobs, d, "roster.toml"))
    ]
    if not candidates:
        return None
    return max(candidates, key=os.path.getmtime)

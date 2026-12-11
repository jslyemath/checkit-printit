"""What *this* print run wants.

The settings that used to be named cells in a spreadsheet. Plain data, versioned
with the course, read by the tool and never executed.
"""

import dataclasses
import os
import tomllib

from . import course as course_mod


class PublicationError(Exception):
    pass


@dataclasses.dataclass
class Extra:
    """`[[extras]]`: one skill, N copies. Kept so a run written before
    `[[spare]]` replays as it built (DESIGN 23)."""
    skill: str
    copies: int = 1


@dataclasses.dataclass(frozen=True)
class Spare:
    """`[[spare]]`: one unnamed paper, made by the same rule as a
    student's (`roster.paper_skills`).

    `skills` are its own, as an override is a student's -- empty means
    "as a student who did not answer". `exclude` takes skills off Add for
    everyone for this paper. `version` empty means drawn.
    """
    skills: tuple = ()
    exclude: tuple = ()
    version: str = ""


@dataclasses.dataclass
class Publication:
    # course identity, straight into the LaTeX header
    course: str = ""
    semester: str = ""
    professor: str = ""
    title: str = ""
    date: str = ""

    # where this was read from, so a manifest can record its fingerprint
    source_path: str = ""

    #: the course folder this job belongs to, when it names one.
    #: `course` above is the printed header string, a different thing.
    course_folder: str = ""
    bank_path: str = ""
    roster_path: str = ""
    seating_path: str = ""

    # what to print
    keys: bool = True
    key_copies: int = 1
    #: Keys to a page in the keys PDF (DESIGN 30): 1, 2 or 4. `main.pdf`
    #: always has one; absent is 1, which is what every run before had.
    keys_per_page: int = 1
    names: bool = True

    #: Print IDs (DESIGN 45.4): a student's id printed on their paper,
    #: wherever the roster has one. Independent of `names`.
    print_ids: bool = True

    #: Write-in IDs: the grid to write an id into, on every paper whose id
    #: is not printed -- spares, papers with Print IDs off, students the
    #: roster has no id for. Both off is no id on any paper, which is what
    #: a run nobody will scan wants.
    writein_ids: bool = True

    #: The footer code. Off means a sheet carries no machine-readable
    #: mark at all and can only be sorted by reading it.
    codes: bool = True
    extras: tuple = ()

    #: One student moved to another version, for this run only. Keyed by
    #: student id. The seating chart still says what it said -- this is a
    #: property of the run, not of the room, which is why it lives here and
    #: not in seating.toml.
    student_versions: dict = dataclasses.field(default_factory=dict)

    #: One student's skills for this run, replacing what they chose. Keyed
    #: the same way as `student_versions`. The selection modes still
    #: compose on top, so `append_for_everyone` is added to an override and
    #: `simply_print` replaces it -- which is what the staging table shows.
    student_overrides: dict = dataclasses.field(default_factory=dict)

    #: Add-for-everyone skills taken off one student's paper, keyed the
    #: same way as `student_overrides`.
    student_excludes: dict = dataclasses.field(default_factory=dict)

    #: Unnamed papers, `Spare`s. `extras` above is the older form.
    spares: tuple = ()

    #: Whose answers the papers start from (DESIGN 23):
    #: - `None` -- the key is absent, so the file is from before it, and
    #:   every student's recorded choices are read whatever their date,
    #:   as such a run did (principle 9);
    #: - `""` -- nobody's: Import choices was None;
    #: - an ISO date -- the answers for that date, and no other.
    import_from: str = None

    #: How many version letters the run uses, or 0 for the seating
    #: chart's. Below the chart's count, a seat's letter wraps.
    version_count: int = 0

    # which versions
    #
    # `seeds` pins a letter across every skill in the run, which only means
    # something when there is one skill. `skill_seeds` pins per skill, which is
    # what naming one paper needs: two skills that went out as 755 and 821
    # cannot both be "version A is 755".
    seeds: dict = dataclasses.field(default_factory=dict)        # version -> seed
    skill_seeds: dict = dataclasses.field(default_factory=dict)  # slug -> {version: seed}
    variants: dict = dataclasses.field(default_factory=dict)     # slug -> variant

    #: Which students this run is for, or `None` for all of them.
    #:
    #: `None` and `()` are different answers and the difference is
    #: load-bearing: no filter at all, against a filter that has been
    #: turned on and nobody ticked. The second is a mistake and the
    #: build says so rather than printing the class.
    #:
    #: Not one of the selection modes below. Those decide *what* a
    #: student gets; this decides *whether* they are in the run, and
    #: it composes with all three.
    only_students: tuple = None

    # selection overrides
    simply_print: tuple = ()
    default_when_missing: tuple = ()
    append_for_everyone: tuple = ()

    @property
    def full_title(self):
        """Title and date, for naming a folder and a run.

        ISO, because this is what the output folder and the print
        record's `run_id` are called: it sorts, and a slash is not a
        character a folder may contain. What *prints* is
        `printed_title`.
        """
        return " ".join(p for p in (self.title, self.date) if p).strip()

    @property
    def short_date(self):
        """`2026-10-23` as `10/23`, for the page.

        Anything that is not an ISO date is handed back untouched --
        a job may carry "Week 4" or nothing, and a date field is not
        a promise of a format.
        """
        parts = str(self.date).split("-")
        if len(parts) == 3 and all(p.isdigit() for p in parts):
            _, month, day = parts
            return f"{int(month)}/{int(day)}"
        return str(self.date)

    @property
    def printed_title(self):
        """What goes on the paper: the title and `m/d`.

        Separate from `full_title` because the year is worth having
        in a folder name and is dead weight in a footer that also
        holds the code, the version and the skill -- the instructor
        had taken to typing "SC Redo 10/23" by hand to get it.
        """
        return " ".join(p for p in (self.title, self.short_date)
                        if p).strip()


def _course_bank(name):
    """The bank a course prints from, when the job does not say."""
    if not name:
        return ""
    return course_mod.bank_path(name)


def load(path):
    with open(path, "rb") as f:
        raw = tomllib.load(f)

    base = os.path.dirname(os.path.abspath(path))

    def resolve(value):
        """Paths are relative to the publication file, not the shell's cwd.

        A publication file lives beside the course it describes, and is meant to
        work whichever directory it is invoked from.
        """
        if not value:
            return ""
        return os.path.normpath(os.path.join(base, value))

    course = raw.get("course", {})
    bank = raw.get("bank", {})
    print_opts = raw.get("print", {})

    # A job may name a course instead of carrying copies of the roster and
    # the seating chart. An explicit path still wins, so every job folder
    # written before courses existed keeps working untouched.
    #
    # It is a `folder` key inside [course], not a [course] table of its
    # own: this file already has one, and TOML refuses a duplicate.
    space = str(course.get("folder", "")).strip()
    if space and not course_mod.exists(space):
        raise PublicationError(
            f"{path}: [course] folder = {space!r} does not exist at "
            f"{course_mod.path_for(space)}. Create it with "
            f"`checkit-printit course init {space!r}`."
        )

    def from_course(which):
        return course_mod.file_in(space, which) if space else ""

    def either(declared, which):
        """An explicit path, else the course's, else nothing."""
        if declared:
            return resolve(declared)
        return from_course(which)

    extras = tuple(
        Extra(skill=e["skill"], copies=int(e.get("copies", 1)))
        for e in raw.get("extras", [])
    )
    for extra in extras:
        if extra.copies < 1:
            raise PublicationError(
                f"extras for {extra.skill}: copies must be at least 1, got {extra.copies}."
            )

    spares = []
    for n, entry in enumerate(raw.get("spare") or [], 1):
        version = str(entry.get("version", "") or "")
        if version and not (len(version) == 1 and "A" <= version <= "Z"):
            raise PublicationError(
                f"{path}: spare {n} has version {version!r}. A version is "
                f"one capital letter, or empty to draw one.")
        spares.append(Spare(
            skills=tuple(str(s) for s in entry.get("skills") or ()),
            exclude=tuple(str(s) for s in entry.get("exclude") or ()),
            version=version))

    selection = raw.get("selection") or {}
    import_from = selection.get("import_from")
    if import_from is not None:
        import_from = str(import_from)
        # The two ways of saying where the skills come from cannot both
        # be in one file: which one wins would be a guess.
        if selection.get("simply_print"):
            raise PublicationError(
                f"{path}: [selection] has both import_from and simply_print. "
                f"simply_print is the older way of printing one list for "
                f"everyone; with import_from, that list is "
                f"append_for_everyone and import_from is \"\".")
        if import_from == "" and selection.get("default_when_missing"):
            raise PublicationError(
                f"{path}: [selection] imports no choices (import_from = \"\") "
                f"but sets default_when_missing, which is for a student with "
                f"no answer -- and with no import, nobody has one. Remove "
                f"it, or import a date.")

    try:
        version_count = int(print_opts.get("version_count", 0))
    except (TypeError, ValueError):
        raise PublicationError(
            f"{path}: [print] version_count should be a whole number, not "
            f"{print_opts.get('version_count')!r}.") from None
    if version_count < 0:
        raise PublicationError(
            f"{path}: [print] version_count is {version_count}; it is the "
            f"number of versions, or 0 for the seating chart's.")

    # [seeds] A = 451          -> {"A": 451}          values are ints
    # [seeds.W1] A = 451       -> {"W1": {"A": 451}}  values are tables
    # TOML tells the two apart for us, so both spellings read cleanly. Mixing
    # them in one file is refused rather than guessed at.
    raw_seeds = raw.get("seeds") or {}
    nested = {k: v for k, v in raw_seeds.items() if isinstance(v, dict)}
    flat = {k: v for k, v in raw_seeds.items() if not isinstance(v, dict)}
    if nested and flat:
        raise PublicationError(
            f"{path}: [seeds] mixes {sorted(flat)} pinned for every skill with "
            f"{sorted(nested)} pinned per skill. Pick one form."
        )
    flat_seeds = {str(k): int(v) for k, v in flat.items()}
    skill_seeds = {
        str(slug): {str(k): int(v) for k, v in table.items()}
        for slug, table in nested.items()
    }

    pub = Publication(
        source_path=os.path.abspath(path),
        course=course.get("name", ""),
        semester=course.get("semester", ""),
        professor=course.get("professor", ""),
        title=course.get("title", ""),
        date=str(course.get("date", "")),
        bank_path=resolve(bank.get("path", "")) or _course_bank(space),
        course_folder=space,
        roster_path=either(raw.get("roster", {}).get("path", ""), "roster"),
        seating_path=either(raw.get("seating", {}).get("path", ""), "seating"),
        keys=bool(print_opts.get("keys", True)),
        key_copies=int(print_opts.get("key_copies", 1)),
        keys_per_page=int(print_opts.get("keys_per_page", 1)),
        names=bool(print_opts.get("names", True)),
        # All default true: a publication written before these existed
        # describes a run that had them, and reading it as "off" would
        # quietly change what an old job reprints. A file from before
        # DESIGN 45 has one `ids` for both, which meant both: the number
        # where known and the grid elsewhere.
        print_ids=bool(print_opts.get(
            "print_ids", print_opts.get("ids", True))),
        writein_ids=bool(print_opts.get(
            "writein_ids", print_opts.get("ids", True))),
        codes=bool(print_opts.get("codes", True)),
        extras=extras,
        seeds=flat_seeds,
        skill_seeds=skill_seeds,
        variants={str(k): str(v) for k, v in (raw.get("variants") or {}).items()},
        student_versions={str(k): str(v) for k, v
                          in (raw.get("versions") or {}).items()},
        student_overrides={str(k): [str(s) for s in v] for k, v
                           in (raw.get("overrides") or {}).items()},
        student_excludes={str(k): [str(s) for s in v] for k, v
                          in (raw.get("exclude") or {}).items()},
        spares=tuple(spares),
        import_from=import_from,
        version_count=version_count,
        # Absent means no filter; present, even empty, means one.
        only_students=(tuple(selection["only_students"])
                       if "only_students" in selection else None),
        simply_print=tuple(selection.get("simply_print", [])),
        default_when_missing=tuple(selection.get("default_when_missing", [])),
        append_for_everyone=tuple(selection.get("append_for_everyone", [])),
    )

    if not pub.bank_path:
        raise PublicationError(f"{path}: [bank] path is required.")
    if not os.path.isdir(pub.bank_path):
        raise PublicationError(f"{path}: bank path {pub.bank_path!r} does not exist.")
    if pub.keys and pub.key_copies < 1:
        raise PublicationError(f"{path}: key_copies must be at least 1 when keys are on.")
    from .split import PER_PAGE
    if pub.keys_per_page not in PER_PAGE:
        raise PublicationError(
            f"{path}: keys_per_page is {pub.keys_per_page}; keys can be "
            f"laid out {', '.join(map(str, PER_PAGE))} to a page.")
    return pub


TEMPLATE = '''# What this print run wants. Paths are relative to this file.

[course]
name      = "MAT 106"
semester  = "Fall 2026"
professor = "Slye"
title     = "Skill Checkpoint"
date      = "2026-09-15"

[bank]
path = "../mat-106-checkit"

[roster]
path = "roster.toml"

[seating]
path = "seating.toml"

[print]
keys       = true   # answer keys after the student copies
key_copies = 1
keys_per_page = 1   # keys to a page in the keys PDF: 1, 2 or 4
names      = true   # false prints a ruled blank instead of each name
print_ids  = true   # each student's id printed, where the roster has one
writein_ids = true  # a grid to write an id in, on papers without one printed
codes      = true   # the scanning code in the footer
# version_count = 2  # use fewer of the chart's versions; seat letters wrap

# Force one version of one skill onto a chosen seed; everything unpinned is
# drawn as usual. To reproduce a whole run instead, re-run it with the seed it
# reported -- that is what the run seed is for.
# [seeds.W1]
# A = 451
# B = 802

# Ask for the case the course has reached, for outcomes declaring variants.
# [variants]
# D2 = "no_repeating"

# [selection]
# import_from          = "2026-09-15"  # that date's answers; "" for none
# default_when_missing = []   # for students with no answer (needs a date)
# append_for_everyone  = []   # added on top of whatever each student has

# Add-for-everyone skills left off one student's paper, by student id.
# [exclude]
# "806001" = ["W2"]

# A spare paper with a blank name line, made like a student's: its own
# skills (none means "did not answer"), then Add for everyone, less its
# exclude. An empty version is drawn.
# [[spare]]
# skills  = ["W1"]
# exclude = []
# version = ""
'''

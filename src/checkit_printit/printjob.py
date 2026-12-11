"""The draft of one print run, and turning it into a job folder.

The CLI's unit of work is a folder holding `publication.toml`. A GUI has no
folder: an instructor sets options in a form and presses Build. Rather than
giving `build` a second way in, the app **writes the folder and builds it**
-- so there is one entry point, one set of rules, and a folder left behind
that `--replay` can reproduce months later.

Two files, deliberately:

- `<course>/job.toml` is the **draft**. Edited freely, carried between
  visits, meaningless to anyone else.
- `<job folder>/publication.toml` is the **run**. Written at build time and
  never edited, because it is what the manifest's fingerprints refer to.

Copying the first into the second is the moment a draft becomes a record.
"""

import datetime
import os
import tomllib

from . import course as course_mod
from . import fileio

DRAFT = "job.toml"


class PrintJobError(Exception):
    pass


#: The two modes of the tab before DESIGN 23, kept only to read a draft
#: written then:
#: "chose" -- papers from what each student asked for;
#: "same"  -- one list for the whole class.
#: Both are now `import_from` plus `append_for_everyone` (`upgrade`).
MODES = ("chose", "same")

#: Who the run is for. Orthogonal to where the skills come from -- a run
#: for three students can still read their own form choices, and folding
#: the two together would have meant retyping those to print for one
#: person.
WHO = ("all", "these")

#: The keys a draft from before DESIGN 23 carries and a new one never
#: writes. Read from an old file by `upgrade`; refused in a request.
LEGACY_KEYS = ("mode", "simply_print", "extras")

DEFAULTS = {
    #: "all", or "these" with `only` naming them.
    "who": "all",
    "only": [],
    "title": "Skill Checkpoint",
    "date": "",
    "keys": True,
    "key_copies": 1,
    #: Keys to a page in the keys PDF: 1, 2 or 4 (DESIGN 30).
    "keys_per_page": 1,
    "names": True,
    #: DESIGN 45.4: the id printed where the roster has one, and a grid to
    #: write one in on every paper whose id is not printed.
    "print_ids": True,
    "writein_ids": True,
    "codes": True,
    #: Whose answers the papers start from: "" for nobody's (Import
    #: choices set to None), or the ISO date the answers are for.
    "import_from": "",
    "default_when_missing": [],
    "append_for_everyone": [],
    "variants": {},
    "overrides": {},
    "versions": {},
    #: Student key -> slugs of Add for everyone taken off that one paper.
    "exclude": {},
    #: Unnamed papers, one row each; see `spare`.
    "spares": [],
    #: How many version letters the run uses; 0 is the seating chart's.
    "version_count": 0,
}


def spare(skills=(), exclude=(), version="", on=True):
    """One spare paper, as the draft holds it.

    `skills` are its own, as an override is a student's: empty means "as
    a student who did not answer". `version` empty means drawn. `on` is
    the row's tick -- an unticked spare stays in the draft and is not in
    the run.
    """
    return {"skills": [str(s) for s in skills],
            "exclude": [str(s) for s in exclude],
            "version": str(version or ""), "on": bool(on)}


def draft_path(space):
    return os.path.join(course_mod.path_for(space), DRAFT)


#: Which table each key is written into, so reading and writing cannot
#: disagree about where something lives. Keys absent here are at the root,
#: except `spares`, which is the `[[spare]]` array.
#:
#: Paired deliberately: the first version of this had `save_draft` writing
#: `simply_print` under `[selection]` and `load_draft` looking for it at the
#: root, so a draft naming two skills built a run that printed neither.
IN_TABLE = {
    "only": "selection",
    "default_when_missing": "selection",
    "append_for_everyone": "selection",
    "variants": "variants",
    "overrides": "overrides",
    "versions": "versions",
    "exclude": "exclude",
}

#: Where the old keys lived, for reading a draft from before DESIGN 23.
_LEGACY_TABLE = {"simply_print": "selection"}


def fresh():
    """DEFAULTS, with containers of its own, so no caller can edit them."""
    out = dict(DEFAULTS)
    for key, value in out.items():
        if isinstance(value, (dict, list)):
            out[key] = type(value)()
    return out


def _read(raw):
    """Every key a draft file holds, old or new, in one flat dict.

    A wrong type is dropped rather than handed on: these files are
    hand-editable, and the view indexes the tables as dicts.
    """
    out = {}
    for key in list(DEFAULTS) + list(LEGACY_KEYS):
        table = IN_TABLE.get(key) or _LEGACY_TABLE.get(key)
        if key == "spares":
            if isinstance(raw.get("spare"), list):
                out["spares"] = [e for e in raw["spare"] if isinstance(e, dict)]
        elif key == "extras":
            if isinstance(raw.get("extras"), list):
                out["extras"] = [e for e in raw["extras"] if isinstance(e, dict)]
        elif table is None:
            if key in raw:
                out[key] = raw[key]
        elif table == key:
            # A whole table is the value: [variants], [overrides].
            if isinstance(raw.get(key), dict):
                out[key] = dict(raw[key])
        else:
            block = raw.get(table) or {}
            if key in block:
                out[key] = block[key]
    # Before DESIGN 45 one `ids` stood for both id switches and meant
    # both: the number where known, the grid elsewhere.
    if isinstance(raw.get("ids"), bool):
        for key in ("print_ids", "writein_ids"):
            out.setdefault(key, raw["ids"])
    return out


def _union(*lists):
    out = []
    for values in lists:
        for value in values or ():
            if value not in out:
                out.append(value)
    return out


def upgrade(old):
    """A draft in the shape before DESIGN 23, in the shape after.

    For a file written then, and for a request from the old tab, which
    still sends `mode`, `simply_print` and `extras` until step 6. Keys
    the old shape did not have are passed through untouched.

    - **"same"** printed one list for everyone, so it becomes Import
      choices None with that list in Add for everyone. Its overrides
      are dropped: "same" never printed them, and with no mode left to
      switch, keeping them would print them.
    - **"chose"** read each student's choices, and the old tab already
      called an answer for any day but the run's own stale -- so it
      becomes an import of the run's date.
    - **A draft with no mode** says which it was by whether
      `simply_print` has anything in it, as it always did.
    - **`[[extras]]`**, one skill and N copies, becomes N spare rows of
      that skill, version drawn, with every Add-for-everyone skill
      excluded: an extra never had them, so it prints what it did.
    """
    out = {k: v for k, v in old.items() if k not in LEGACY_KEYS}
    mode = old.get("mode")
    if mode not in MODES:
        mode = "same" if old.get("simply_print") else "chose"
    if mode == "same":
        out["import_from"] = ""
        out["append_for_everyone"] = _union(old.get("simply_print"),
                                            old.get("append_for_everyone"))
        out["overrides"] = {}
    else:
        out["import_from"] = str(old.get("date") or "")
    if "extras" in old or "spares" not in out:
        everyone = out.get("append_for_everyone") or []
        out["spares"] = [
            spare(skills=[e["skill"]], exclude=everyone)
            for e in (old.get("extras") or [])
            if isinstance(e, dict) and e.get("skill")
            for _ in range(max(int(e.get("copies", 1) or 0), 0))]
    return out


def _complete(draft):
    """Every key present, each of a type the view can index.

    A request still naming `ids` is refused: it is two settings now, and
    a key this does not know would otherwise vanish without a word. A
    file naming it is read by `_read`, which never passes it on.
    """
    if "ids" in draft:
        raise PrintJobError(
            "ids is no longer a setting of a print job: it is two, "
            "print_ids (each student's id printed) and writein_ids (a "
            "grid to write one in, on papers without one printed).")
    out = fresh()
    for key, default in DEFAULTS.items():
        if key not in draft:
            continue
        value = draft[key]
        if isinstance(default, dict) and not isinstance(value, dict):
            continue
        if isinstance(default, list) and not isinstance(value, list):
            continue
        out[key] = (dict(value) if isinstance(value, dict)
                    else list(value) if isinstance(value, list) else value)
    out["spares"] = [spare(skills=e.get("skills") or (),
                           exclude=e.get("exclude") or (),
                           version=e.get("version") or "",
                           on=e.get("on", True))
                     for e in out["spares"] if isinstance(e, dict)]
    out["import_from"] = str(out["import_from"] or "")
    try:
        out["version_count"] = max(int(out["version_count"] or 0), 0)
    except (TypeError, ValueError):
        out["version_count"] = 0
    # The view offers 1, 2 and 4 and nothing else; a hand-edited draft
    # saying otherwise shows as 1 rather than breaking the tab, and the
    # job file it builds from is checked strictly (`publication.load`).
    from .split import PER_PAGE
    if out["keys_per_page"] not in PER_PAGE:
        out["keys_per_page"] = 1
    # A draft from before the filter existed is a run for everybody,
    # which is what every run was then.
    if out.get("who") not in WHO:
        out["who"] = "all"
    return out


def load_draft(space):
    """The draft, with every key present and every table looked in."""
    return _load_file(draft_path(space))


def _load_file(path):
    """A draft file -- the working one or a named one, same format."""
    if not os.path.isfile(path):
        return fresh()
    with open(path, "rb") as f:
        raw = tomllib.load(f)
    found = _read(raw)
    # A draft from before DESIGN 23 has no `import_from`. Absence means
    # the old behaviour (principle 9), which `upgrade` spells out.
    if "import_from" not in found:
        return _complete(upgrade(found))
    # A `mode` beside `import_from` was the old tab's hint, written for a
    # few days in November 2026 while both tabs existed. Nothing reads it,
    # and the next save drops it.
    return _complete(found)


#: The parts of a finished run worth carrying into a new one. Not the
#: title, the date, the seeds, the per-student overrides, moves or
#: exclusions: those are what makes it *that* run, and copying them is
#: how a fresh run comes out as a quiet duplicate of an old one.
REUSED = ("default_when_missing", "append_for_everyone", "variants",
          "keys", "key_copies", "keys_per_page", "names", "version_count")


def reuse(publication, draft):
    """`draft`, with a finished run's settings carried in from its
    `Publication`. Saves nothing.

    Where the skills came from is carried as a kind, not a date: a run
    that imported answers imports this run's, for this run's date -- the
    old one's answers are for a paper already sat.
    """
    out = dict(draft)
    for key in REUSED:
        value = getattr(publication, key)
        out[key] = (dict(value) if isinstance(value, dict)
                    else list(value) if isinstance(value, (list, tuple))
                    else value)
    if publication.simply_print:
        # "same", before DESIGN 23: one list for everyone.
        out["import_from"] = ""
        out["append_for_everyone"] = _union(publication.simply_print,
                                            publication.append_for_everyone)
    elif publication.import_from == "":
        out["import_from"] = ""
    else:
        out["import_from"] = str(out.get("date") or "")
    everyone = out["append_for_everyone"]
    out["spares"] = (
        [spare(skills=s.skills, exclude=s.exclude, version=s.version)
         for s in publication.spares]
        + [spare(skills=[e.skill], exclude=everyone)
           for e in publication.extras for _ in range(e.copies)])
    return _complete(out)


_quote = fileio.toml_string


def _list(values):
    return "[" + ", ".join(_quote(v) for v in values) + "]"


def save_draft(space, draft):
    """Write the draft. Its own format; nothing else reads it.

    A request carrying `mode`, `simply_print` or `extras` is refused: the
    tab that sent them is gone (DESIGN 23), so they are a caller's bug,
    and keys this file does not have would otherwise vanish without a
    word. Old *files* are still read, by `upgrade`.
    """
    stale = sorted(k for k in LEGACY_KEYS if k in draft)
    if stale:
        raise PrintJobError(
            f"{', '.join(stale)} {'is' if len(stale) == 1 else 'are'} no "
            f"longer a setting of a print job: where the skills come from "
            f"is import_from, one list for everyone is append_for_everyone, "
            f"and spare papers are spares.")
    current = load_draft(space)
    merged = _complete({**current, **draft})
    path = draft_path(space)
    fileio.atomic_write(path, _draft_text(merged))
    return path


def _draft_text(merged, name=None):
    """A draft file's text: the working draft's, or a named copy's with
    its `draft_name`. One writer of the format (DESIGN 23)."""
    lines = [
        "# The print job being put together for this course.",
        "#",
        "# A draft, not a record: it is edited freely and carried between",
        "# visits. Building copies it into a job folder as publication.toml,",
        "# and that copy is what the manifest's fingerprints refer to.",
        "",
    ]
    if name is not None:
        # The name as typed. The file's own name is this made safe for
        # a folder, which can lose characters, so it is never read back.
        lines += [f"draft_name    = {_quote(name)}", ""]
    lines += [
        # Whose answers the papers start from: "" for nobody's, or the
        # date the answers are for. It replaced `mode` (DESIGN 23).
        f"import_from   = {_quote(merged['import_from'])}",
    ]
    lines += [
        # Beside the import because it is the other half of the shape
        # of the run: that one is what a student gets, this one is
        # whether they are in it. It went unwritten at first, so the
        # app forgot on every reload which of the two it was.
        f"who           = {_quote(merged['who'])}",
        f"title         = {_quote(merged['title'])}",
        f"date          = {_quote(merged['date'])}",
        f"keys          = {'true' if merged['keys'] else 'false'}",
        f"key_copies    = {int(merged['key_copies'])}",
        f"keys_per_page = {int(merged['keys_per_page'])}",
        f"names         = {'true' if merged['names'] else 'false'}",
        # Never written until 2026-11-17, though `load_draft` read them
        # and `publication_text` wrote them -- so the app's two boxes
        # reached nothing, because a build reads the draft back from here.
        f"print_ids     = {'true' if merged['print_ids'] else 'false'}",
        f"writein_ids   = {'true' if merged['writein_ids'] else 'false'}",
        f"codes         = {'true' if merged['codes'] else 'false'}",
        # 0 is the seating chart's count.
        f"version_count = {int(merged['version_count'])}",
        "",
    ]

    # Written even when empty: this file is edited by hand, and a key
    # that vanishes when you clear it is a key you cannot find again.
    #
    # The no-choice default is kept under None, though None does not
    # use it: the grid comes back into view with it the moment a date
    # is chosen, so it is never a setting nobody can see. That is the
    # difference from 2026-10-23, when a hidden `simply_print = ["N2"]`
    # was one click from printing N2 for all 43 students. The run
    # (`publication_text`) still carries only what it uses.
    #
    # `only` is cleared when the run is for everybody, so a list left
    # over from last week cannot be switched back on by one click on a
    # radio button -- the 10-23 mistake again, and worse: the wrong
    # answer prints one student instead of forty-three.
    wanted = [("default_when_missing", merged["default_when_missing"]),
              ("append_for_everyone", merged["append_for_everyone"]),
              ("only", merged["only"] if merged["who"] == "these" else [])]
    lines.append("[selection]")
    for key, value in wanted:
        lines.append(f"{key:<20} = {_list(value)}")
    lines.append("")
    if merged["variants"]:
        lines.append("[variants]")
        for slug, case in sorted(merged["variants"].items()):
            lines.append(f"{slug} = {_quote(case)}")
        lines.append("")
    if merged["overrides"]:
        lines += [
            "# One student's choices, set by hand, replacing whatever the",
            "# form recorded. Keyed by student id.",
            "[overrides]",
        ]
        for sid, slugs in sorted(merged["overrides"].items()):
            lines.append(f"{_quote(sid)} = {_list(slugs)}")
        lines.append("")
    if merged["versions"]:
        lines += [
            "# A student moved to another version for this run. The seating",
            "# chart is unchanged -- this is a property of the run.",
            "[versions]",
        ]
        for key, letter in sorted(merged["versions"].items()):
            lines.append(f"{_quote(key)} = {_quote(letter)}")
        lines.append("")
    if merged["exclude"]:
        lines += [
            "# Add-for-everyone skills taken off one student's paper.",
            "# Keyed by student id.",
            "[exclude]",
        ]
        for key, slugs in sorted(merged["exclude"].items()):
            lines.append(f"{_quote(key)} = {_list(slugs)}")
        lines.append("")
    lines += _spare_lines(merged["spares"], with_tick=True)
    return "\n".join(lines)


# --------------------------------------------------------- named drafts --

DRAFTS = "drafts"
#: Long enough for "Makeup for the 11/20 absentees, W only"; short enough
#: to sit in a menu.
NAME_MAX = 60


def drafts_path(space):
    return os.path.join(course_mod.path_for(space), DRAFTS)


def _named_file(space, name):
    from .runner import safe_name
    return os.path.join(drafts_path(space), safe_name(name) + ".toml")


def _stored_name(path):
    """The `draft_name` inside a named draft, or None if unreadable."""
    try:
        with open(path, "rb") as f:
            return str(tomllib.load(f).get("draft_name", "")) or None
    except (OSError, tomllib.TOMLDecodeError):
        return None


def save_named(space, name, replace=False):
    """Copy the working draft under `name`. Returns the file's path.

    The caller saves the working draft first; this copies what is on
    disk, so a named draft is exactly a working draft that was saved.
    Refused with a sentence: an empty or overlong name; a name already
    saved, unless `replace`; and a different name that makes the same
    file name, whatever `replace` says -- replacing it would silently
    destroy a draft called something else.
    """
    name = str(name or "").strip()
    if not name:
        raise PrintJobError("a draft needs a name.")
    if len(name) > NAME_MAX:
        raise PrintJobError(
            f"that name is {len(name)} characters; a draft's name is at "
            f"most {NAME_MAX}.")
    path = _named_file(space, name)
    if os.path.exists(path):
        there = _stored_name(path)
        if there != name:
            raise PrintJobError(
                f"a draft called {there or os.path.basename(path)!r} "
                f"already has that file name. Choose a name that differs "
                f"in more than punctuation.")
        if not replace:
            raise PrintJobError(f"there is already a draft called {name!r}.")
    current = load_draft(space)
    os.makedirs(drafts_path(space), exist_ok=True)
    fileio.atomic_write(path, _draft_text(current, name=name))
    return path


def named_drafts(space):
    """`[{"name", "saved", "title", "date"}]`, most recently saved first.

    `saved` is the file's modified time, ISO to the second. A file whose
    name cannot be read is listed by its file name rather than dropped:
    hidden, it could never be found to fix.
    """
    folder = drafts_path(space)
    if not os.path.isdir(folder):
        return []
    out = []
    for entry in os.listdir(folder):
        if not entry.endswith(".toml"):
            continue
        path = os.path.join(folder, entry)
        draft = None
        try:
            draft = _load_file(path)
        except (OSError, tomllib.TOMLDecodeError):
            pass
        stamp = os.path.getmtime(path)
        out.append({
            "name": _stored_name(path) or entry[:-len(".toml")],
            "saved": datetime.datetime.fromtimestamp(stamp).isoformat(
                timespec="seconds"),
            "title": draft["title"] if draft else "",
            "date": draft["date"] if draft else "",
            "_stamp": stamp,
        })
    out.sort(key=lambda d: d["_stamp"], reverse=True)
    for d in out:
        del d["_stamp"]
    return out


def open_named(space, name):
    """A named draft's whole contents, title and date included. Saves
    nothing: the tab shows them as unsaved changes, so Discard puts the
    working draft back."""
    name = str(name or "").strip()
    path = _named_file(space, name)
    # The file a name makes can hold a different name (see `save_named`);
    # that is not this draft. One with no name inside was made by hand,
    # and its file name is all there is to go by.
    there = _stored_name(path) if os.path.isfile(path) else name
    if not os.path.isfile(path) or there not in (None, name):
        raise PrintJobError(f"there is no draft called {name!r}.")
    try:
        return _load_file(path)
    except tomllib.TOMLDecodeError as exc:
        raise PrintJobError(f"{path} could not be read: {exc}") from None


def _spare_lines(spares, with_tick):
    """`[[spare]]` entries. The draft keeps the tick; the run carries
    only ticked rows, so it has none to keep."""
    lines = []
    for row in spares:
        if not with_tick and not row["on"]:
            continue
        lines.append("[[spare]]")
        if with_tick:
            lines.append(f"on      = {'true' if row['on'] else 'false'}")
        lines += [f"skills  = {_list(row['skills'])}",
                  f"exclude = {_list(row['exclude'])}",
                  f"version = {_quote(row['version'])}", ""]
    return lines


def publication_text(space, draft, course_name, semester="", professor=""):
    """The `publication.toml` a job folder gets.

    It names the course rather than carrying copies of the roster and the
    seating chart, so a student who drops is fixed in one place.

    Carries only what the run uses: a file with a setting the run did
    not use is a file that will be read back later and believed.
    """
    draft = _complete(upgrade(draft) if any(k in draft for k in LEGACY_KEYS)
                      else draft)
    importing = bool(draft["import_from"])
    lines = [
        "# Written by printit's web app. One run, as it was built.",
        "#",
        "# Names the course rather than carrying its own roster and seating,",
        "# so a drop is fixed in one place rather than remembered at the",
        "# next copy.",
        "",
        "[course]",
        f"name      = {_quote(course_name)}",
        f"folder    = {_quote(space)}",
    ]
    if semester:
        lines.append(f"semester  = {_quote(semester)}")
    if professor:
        lines.append(f"professor = {_quote(professor)}")
    lines += [
        f"title     = {_quote(draft['title'])}",
        f"date      = {_quote(draft['date'])}",
        "",
        "[print]",
        f"keys       = {'true' if draft['keys'] else 'false'}",
        f"key_copies = {int(draft['key_copies'])}",
        f"keys_per_page = {int(draft['keys_per_page'])}",
        f"names      = {'true' if draft['names'] else 'false'}",
        f"print_ids  = {'true' if draft['print_ids'] else 'false'}",
        f"writein_ids = {'true' if draft['writein_ids'] else 'false'}",
        f"codes      = {'true' if draft['codes'] else 'false'}",
    ]
    if draft["version_count"]:
        lines.append(f"version_count = {int(draft['version_count'])}")
    lines += [
        "",
        "[selection]",
        # Always written: "" is an answer (nobody's choices), and a file
        # without the key is one from before it, which read every
        # student's choices whatever their date.
        "# Whose answers the papers start from: none, or this date's.",
        f"import_from = {_quote(draft['import_from'])}",
    ]
    # Absent means every student; present, even empty, means the run
    # names its own list. An empty one is a mistake the build
    # refuses, which is the point of being able to say it at all.
    if draft["who"] == "these":
        lines.append("# This run is for these students only.")
        lines.append(f"only_students = {_list(draft['only'])}")
    # The default is for a student with no answer, so with no import
    # nothing is an answer and it does not apply.
    if importing and draft["default_when_missing"]:
        lines.append("default_when_missing = "
                     + _list(draft["default_when_missing"]))
    if draft["append_for_everyone"]:
        lines.append("append_for_everyone = "
                     + _list(draft["append_for_everyone"]))
    lines.append("")
    if draft["variants"]:
        lines.append("[variants]")
        for slug, case in sorted(draft["variants"].items()):
            lines.append(f"{slug} = {_quote(case)}")
        lines.append("")
    if draft["overrides"]:
        lines += [
            "# One student's skills for this run, replacing what they chose.",
            "# Keyed by whichever id the roster carries; Add for everyone",
            "# still composes on top.",
            "[overrides]",
        ]
        for key, slugs in sorted(draft["overrides"].items()):
            lines.append(f"{_quote(key)} = {_list(slugs)}")
        lines.append("")
    if draft["exclude"]:
        lines += [
            "# Add-for-everyone skills taken off one student's paper.",
            "[exclude]",
        ]
        for key, slugs in sorted(draft["exclude"].items()):
            lines.append(f"{_quote(key)} = {_list(slugs)}")
        lines.append("")
    if draft["versions"]:
        lines.append("[versions]")
        for key, letter in sorted(draft["versions"].items()):
            lines.append(f"{_quote(key)} = {_quote(letter)}")
        lines.append("")
    lines += _spare_lines(draft["spares"], with_tick=False)
    return "\n".join(lines)


def jobs_root(space):
    """Where a course's job folders go: inside the course (DESIGN 27)."""
    return os.path.join(course_mod.path_for(space), "jobs")


def shared_jobs_root():
    """Where every course's jobs went before DESIGN 27. Read by `find_job`
    for runs built then; never written."""
    from .runner import default_output_root
    return os.path.join(default_output_root(), "jobs")


def _stem(draft):
    return run_name(draft["title"], draft["date"])


def run_name(title, date):
    """What a run of this title and date is called: its job folder, its
    output folder, and its `run_id` in the record. The Print job tab
    asks by this whether a title and date are taken (DESIGN 36);
    `test_print_taken.py` holds it to the name a build records."""
    from .runner import safe_name
    return safe_name(f"{title} {date}".strip())


def folder_for(space, draft, root=None):
    """Where this run's job folder goes.

    Named for the title and date, so two runs on one day with different
    titles do not overwrite each other, and so a folder can be found again
    by what it was. Inside the course, so two courses' runs with the same
    title and date do not either (DESIGN 27).
    """
    return os.path.join(root or jobs_root(space), _stem(draft))


def find_job(space, title, date):
    """The `publication.toml` a finished run of this course was built from.

    The course's own job folder first. Then the shared folder every course
    wrote to before DESIGN 27 -- but only a job that is this course's: one
    whose `[course] folder` names it, or one that names no course, from
    before courses existed (absence means the old behaviour). A shared job
    naming another course was written over this run's by a later run with
    the same title and date; it is refused, never read as this one's.
    """
    draft = {"title": title, "date": date}
    own = folder_for(space, draft)
    path = os.path.join(own, "publication.toml")
    if os.path.isfile(path):
        return path
    shared = os.path.join(shared_jobs_root(), _stem(draft))
    path = os.path.join(shared, "publication.toml")
    if not os.path.isfile(path):
        raise PrintJobError(
            f"this run's settings are not on disk any more. Looked for a "
            f"publication.toml in {own} and in {shared}.")
    try:
        with open(path, "rb") as f:
            owner = str(tomllib.load(f).get("course", {})
                        .get("folder", "")).strip()
    except (OSError, tomllib.TOMLDecodeError) as exc:
        raise PrintJobError(
            f"{path} cannot be read, so it is not known whose job it is: "
            f"{exc}") from None
    if owner and owner != space:
        raise PrintJobError(
            f"the job folder this run was built from, {shared}, now holds "
            f"a job of the course {owner!r}: a run with the same title and "
            f"date was built there since, before job folders were kept per "
            f"course. It is not read as this run's.")
    return path


def write_job(space, draft, course_name, semester="", professor="",
              root=None):
    """Create the job folder and its publication.toml. Returns the folder."""
    if not str(draft.get("date", "")).strip():
        raise PrintJobError(
            "the run needs a date: it names the folder, prints on the paper, "
            "and is how a response is matched to an assessment.")
    folder = folder_for(space, draft, root)
    os.makedirs(folder, exist_ok=True)
    fileio.atomic_write(
        os.path.join(folder, "publication.toml"),
        publication_text(space, draft, course_name, semester, professor))
    return folder

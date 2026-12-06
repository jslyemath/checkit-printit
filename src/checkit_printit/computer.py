"""Settings of this computer, shared by every course (DESIGN 30).

The first of their kind. Everything else printit keeps belongs to a
course; this is about the machine -- which PDFs to open in its PDF app
as soon as a build finishes -- so one file in the home serves every
course (his answer, DESIGN 30.5).

TOML, because a person may read and edit it, and so edited by line,
never parsed and dumped again (principle 6): a comment he adds stays.
"""

import os
import re
import tomllib

from . import fileio
from .split import FILES

FILENAME = "settings.toml"

TEMPLATE = """\
# Settings for this computer, shared by every course. The app's
# Settings tab writes the lines below; anything else here is kept.

[after_build]
# Open these in this computer's PDF app as soon as a build finishes:
# "papers", "keys", both, or neither.
open = []
"""


class SettingsError(Exception):
    pass


def path():
    from .runner import default_output_root
    return os.path.join(default_output_root(), FILENAME)


def load():
    """{"open_after_build": [...]}. No file is every setting off.

    A value it does not know is refused, not dropped: a typo in the
    file that silently opened nothing would look like the setting
    working and the app not."""
    where = path()
    if not os.path.isfile(where):
        return {"open_after_build": []}
    try:
        with open(where, "rb") as f:
            raw = tomllib.load(f)
    except tomllib.TOMLDecodeError as exc:
        raise SettingsError(f"{where} could not be read: {exc}.") from None
    wanted = (raw.get("after_build") or {}).get("open", [])
    # Written before 2026-12-05, when the papers were "students"
    # (DESIGN 37.5; principle 9). Read as papers, never written.
    if isinstance(wanted, list):
        wanted = ["papers" if w == "students" else w for w in wanted]
    if not isinstance(wanted, list) or any(w not in FILES for w in wanted):
        raise SettingsError(
            f"{where}: [after_build] open is {wanted!r}; it may name "
            f"{' and '.join(repr(f) for f in FILES)}, or nothing.")
    return {"open_after_build": [f for f in FILES if f in wanted]}


_LINE = re.compile(r"^\s*open\s*=")


def set_open_after_build(which):
    """Write `[after_build] open`, editing that one line.

    The file is made from TEMPLATE the first time. After that only the
    `open = ...` line inside `[after_build]` is replaced -- added, with
    the section if need be -- and every other line is left as it was.
    """
    unknown = sorted(set(which) - set(FILES))
    if unknown:
        raise SettingsError(
            f"{', '.join(map(repr, unknown))} is not a file a build makes; "
            f"open after a build may name "
            f"{' and '.join(repr(f) for f in FILES)}.")
    which = [f for f in FILES if f in set(which)]
    line ="open = [" + ", ".join(fileio.toml_string(f) for f in which) + "]"
    where = path()
    if not os.path.isfile(where):
        text = TEMPLATE
    else:
        with open(where, encoding="utf-8") as f:
            text = f.read()

    lines = text.splitlines()
    section = None
    start = None
    for i, current in enumerate(lines):
        stripped = current.strip()
        if stripped.startswith("["):
            section = stripped
            if stripped == "[after_build]":
                start = i
            continue
        if section == "[after_build]" and _LINE.match(current):
            lines[i] = line
            break
    else:
        if start is None:
            lines += ["", "[after_build]", line]
        else:
            lines.insert(start + 1, line)
    fileio.atomic_write(where, "\n".join(lines) + "\n")
    return load()

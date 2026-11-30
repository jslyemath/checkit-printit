"""Pseudonyms for real students: stable across files, and reversible.

The instructor needs help with files that carry student names, ids and
email addresses. Those files must not be shown to an assistant, pasted
into a chat, or attached to a bug report. But a file with the names
stripped out is usually useless for the thing it was needed for --
column layouts, joins between two exports, a surname the splitter gets
wrong -- so stripping is not the answer either.

So: **a masked twin.** Every real person gets one fake person, and the
fake one is substituted wherever the real one appears. The twin has the
same number of rows, the same columns in the same order, the same
*shape* of value in every cell, and none of the content.

Four things this has to get right, each learned from a way the obvious
version fails.

**It maps people, not strings.** A class list says `Clifford, Matthew
C.`, a seating chart says `Matt Clifford`, and a grades export says only
`#1234567890`. Those are one person. A string-to-string table makes them
three pseudonyms, and every cross-file join -- which is most of what
goes wrong -- becomes unreproducible in the twin. So a cell is resolved
to a *person* first, on the id order `roster.py` already uses, and the
fake person is then rendered into whatever shape that cell wanted.

**It preserves shape, because the shape is where the bugs are.** A
surname of two words masks to two words; a 9-digit id to 9 digits; a
`#`-prefixed 10-digit id keeps the `#`; a student seen under two
different email domains keeps two different fake domains. One known open
bug in this tool is a student whose surname is two words and whose
splitter returns one. Masking that to a one-word surname would delete
the bug from the twin and the twin would then prove the bug fixed.

**It never guesses that something is safe.** A column the tool does not
recognise is not passed through. See `mask.py`, which does the
classifying; this module only ever masks what it is handed.

**It checks its own output.** `real_values()` exists so a caller can
re-read what it wrote and search it for every real string in the vault.
A masker that is merely believed to be correct is not enough.

Three limits, stated here because they are easier to read than to
discover:

* **The vault is the only way back.** There is no derivation key and no
  recovery. Lose the file and the twin can never be unmasked. The
  alternative -- a key that reconstructs the mapping -- is a secret that
  would have to be trusted to whoever holds it, which is the thing being
  avoided. Back the vault up somewhere the masked files are not.
* **Files only.** This masks tabular files and text. It does nothing for
  a screenshot, a traceback, a window title or a path under
  `~/CheckItPrintIt`.
* **Results come through unmasked**, because a twin with the marks
  removed cannot be used to debug a gradebook. A pass/fail pattern in a
  class of twenty-two is close to unique, but it is not *linkable* to a
  person by anyone who does not hold the vault.

Where it lives: `~/CheckItPrintIt/vaults/<course>.json`, a **sibling** of
`courses/`, never a child. That is deliberate and structural: masking a
whole course directory, when that is built, cannot physically walk into
the vault and copy it into the output. A rule saying "skip the vault"
would be one more rule to get wrong.
"""

import dataclasses
import datetime
import json
import os
import random
import re


class VaultError(Exception):
    pass


VAULTS = "vaults"

#: Schema version of the file on disk. Read, and refused if it is from a
#: later version -- a vault half-understood is worse than one not opened,
#: because unmasking would silently leave real values in place.
VERSION = 1

#: Fake given names. Historical mathematicians and scientists, which is
#: the list `roster.TEMPLATE` already uses for its examples.
#:
#: Recognisable dead scientists are chosen **on purpose**: masked data
#: should be impossible to mistake for real data at a glance. A twin
#: populated with plausible modern names invites exactly that mistake,
#: and the mistake it invites is treating a real file as a masked one.
FIRST_NAMES = (
    "Ada", "Alan", "Emmy", "Carl", "Sofia", "Blaise", "Hypatia",
    "Leonhard", "Maryam", "Srinivasa", "Grace", "Kurt", "Amalie",
    "Pierre", "Katherine", "David", "Julia", "Henri", "Mary", "Niels",
    "Rosalind", "Felix", "Olga", "John", "Lise", "Bernhard", "Cecilia",
    "George", "Nina", "Paul", "Dorothy", "Evariste", "Ruth", "Thomas",
    "Augustin", "Vera", "Edsger", "Hanna", "Marin", "Ingrid",
    "Gottfried", "Clara", "Jakob", "Annie", "Stefan", "Hertha", "Omar",
    "Mileva", "Rene", "Sophie", "Andrey", "Esther", "Georg", "Marjorie",
    "Tullio", "Elbert", "Yuri", "Fanny", "Alicia", "Bertrand",
)

#: Fake surnames, one word.
LAST_NAMES = (
    "Lovelace", "Turing", "Noether", "Gauss", "Kovalevskaya", "Pascal",
    "Euler", "Mirzakhani", "Ramanujan", "Hopper", "Godel", "Fermat",
    "Johnson", "Hilbert", "Robinson", "Poincare", "Somerville", "Abel",
    "Franklin", "Klein", "Ladyzhenskaya", "Nash", "Meitner", "Riemann",
    "Payne", "Boole", "Bari", "Erdos", "Vaughan", "Galois", "Moufang",
    "Bayes", "Cauchy", "Rubin", "Dijkstra", "Mersenne", "Daubechies",
    "Leibniz", "Immerwahr", "Bernoulli", "Cannon", "Banach", "Ayrton",
    "Khayyam", "Maric", "Descartes", "Germain", "Markov", "Lederberg",
    "Cantor", "Chern", "Rice", "Levi", "Frink", "Manin", "Mendel",
    "Agnesi", "Bassi", "Byron", "Hamilton",
)

#: Fake surnames of exactly two words, for a real surname that has two.
#:
#: Needed, not decorative: the surname splitter is known to mis-handle
#: these, and a twin that cannot reproduce that has lost the bug.
LAST_NAMES_TWO = (
    "del Ferro", "de Morgan", "von Neumann", "van Ceulen", "de Moivre",
    "da Vinci", "von Koch", "dos Santos", "al Khwarizmi", "le Verrier",
    "de Rham", "van Kampen", "di Bruno", "de Broglie", "von Mises",
)

#: Fake email domains. Every one sits under `example.org`, which RFC 2606
#: reserves, so a fake address can never be somebody's real one.
#:
#: Real domains are **mapped, not kept**. Mapping preserves the only
#: thing about a domain that matters here -- that two addresses for one
#: student may differ in domain, which is a live cause of unmatched form
#: responses -- while keeping the institution out of the twin as well.
FAKE_DOMAINS = (
    "example.org", "mail.example.org", "student.example.org",
    "alumni.example.org", "lists.example.org", "dept.example.org",
    "legacy.example.org", "sub.example.org",
)

#: Which kinds of value this module knows how to render a fake of.
#:
#: `handle` is a username or login: an opaque identifier like `sid` and
#: `alt_id`, and masked the same way. It has its own kind rather than
#: being folded into `alt_id` because a file may carry both, and because
#: a column that is blanked for want of a kind is a column that can no
#: longer be reasoned about -- the LMS class list carries `OrgDefinedId`
#: and `Username` side by side.
#:
#: `preferred` is a name the student goes by. Rendered like `first`, and
#: never used to work out who a row is: `resolve` reads no such field.
KINDS = ("full", "last", "first", "middle", "sid", "alt_id", "handle",
         "email", "preferred")

#: The kinds that are opaque identifiers, matched and rendered alike.
ID_KINDS = ("sid", "alt_id", "handle")

#: Where a substitution may start and end: not against a word character,
#: a dot, an `@`, a `+` or a `-`, so a surname is not replaced inside a
#: longer word or an address. The one copy, shared by `_apply` (which
#: masks and unmasks) and `carry` (which must judge "this pseudonym
#: already occurs in the file" exactly as unmasking will).
WORD_BEFORE = r"(?<![\w.@+-])"
WORD_AFTER = r"(?![\w.@+-])"


def default_root():
    """Where vaults live: a sibling of `courses/`, under the same home."""
    home = os.environ.get("CHECKIT_PRINTIT_HOME")
    if home:
        return os.path.join(home, VAULTS)
    return os.path.join(os.path.expanduser("~"), "CheckItPrintIt", VAULTS)


def path_for(course, root=None):
    """The vault file for a named course.

    Named after the course rather than after the file being masked, so
    that every file from one course shares one set of pseudonyms. Two
    files masked under two vaults would give the same student two fake
    identities, which is the failure this whole module is shaped around.
    """
    safe = str(course).strip().rstrip(". ")
    if not safe or safe in (".", "..") or os.path.basename(safe) != safe:
        raise VaultError(
            f"{course!r} is not usable as a course name. Use a plain name "
            "with no slashes, such as \"MAT 106\"."
        )
    return os.path.join(root or default_root(), safe + ".json")


def _norm(value):
    return " ".join((value or "").split()).lower()


# --------------------------------------------------------------- shaping --

def _like(value, rng, keep=0, tries=200):
    """A different string with the same punctuation, case and classes.

    Digits become digits, upper letters upper, lower lower, and
    everything else -- `#`, `-`, spaces -- stays exactly where it was. So
    `#1234567890` masks to `#5582910473` and `806-12-3456` keeps its
    dashes. That is what makes a twin useful for a column-width or a
    parsing bug.

    `keep` is a count of leading **alphanumeric** characters to carry
    over unchanged, for a prefix the caller has established is shared by
    every row in the file. A prefix every student has cannot distinguish
    one from another, so carrying it over leaks nothing and keeps the
    value realistic. Nothing is kept unless a caller says so.
    """
    if not value:
        return value
    for _ in range(tries):
        out, seen = [], 0
        for ch in value:
            if ch.isalnum():
                seen += 1
                if seen <= keep:
                    out.append(ch)
                elif ch.isdigit():
                    out.append(str(rng.randrange(10)))
                elif ch.isupper():
                    out.append(chr(ord("A") + rng.randrange(26)))
                else:
                    out.append(chr(ord("a") + rng.randrange(26)))
            else:
                out.append(ch)
        made = "".join(out)
        if made != value:
            return made
    raise VaultError(
        f"could not invent a value unlike {value!r} after {tries} tries. "
        "It is probably too short to mask -- check the column mapping."
    )


def _split_marker(value):
    """An id, and any trailing marker with no digits in it.

    Brightspace's grades export carries a retired enrolment as the same
    id with `-DoNotUse` after it, and §14.6 settled that printit must
    never write to such a row. A marker randomised into `-WqRtPzLm`
    takes that signal out of the twin, and the twin is exactly where the
    rule has to be got right.

    A trailing run containing no digits is a system marker, not a
    person. If that is ever wrong -- an id column with a surname in it --
    the output scan catches it, because a real surname surviving in a
    masked file is precisely what that scan looks for.
    """
    match = re.search(r"\d(?=\D*$)", value)
    if not match:
        return value, ""
    return value[:match.end()], value[match.end():]


def decompose(value):
    """An id split into `(template, core, marker)`.

    `core` is just the alphanumerics. `template` is the rest of the
    value with each alphanumeric replaced by a slot, so that punctuation
    keeps its position. `marker` is a trailing run with no digits, per
    `_split_marker`.

    This exists because **the same id is written differently by
    different exports.** A class list gives a Global ID as
    `1234567890`; the grades export gives the same number as
    `#1234567890`; a retired enrolment of the same student is
    `#1234567890-DoNotUse`. All three are one person, and a key that
    includes the punctuation makes them three.

    So the *core* is what identifies, and the template and marker are
    re-applied when rendering. The twin then shows one fake number worn
    three ways, which is what the real file does and what a reader of
    the twin has to be able to see.
    """
    body, marker = _split_marker(value)
    core = re.sub(r"[^0-9A-Za-z]", "", body)
    template = re.sub(r"[0-9A-Za-z]", "\0", body)
    return template, core, marker


def recompose(template, core, marker):
    """Put a fake core back into the shape the original cell had."""
    out, index = [], 0
    for ch in template:
        if ch == "\0":
            out.append(core[index] if index < len(core) else "0")
            index += 1
        else:
            out.append(ch)
    return "".join(out) + core[index:] + marker


def id_core(value):
    """The part of an id that identifies somebody, lower-cased for keying."""
    return decompose(value)[1].lower()


#: What a one-letter value is masked to. Every one of them, deliberately.
INITIAL = "X"


def _initial_like(value, rng):
    """A fake middle name of the same shape: an initial for an initial.

    **A single letter is not masked per person.** It gets `INITIAL`,
    always, and so it does not unmask. That is a deliberate hole, and
    the alternative was worse: there are twenty-six letters and more
    students than that, so a per-person mapping cannot be injective, and
    a text substitution of a lone letter would rewrite every standalone
    `T` in a sentence. Reversing it wrongly is the failure mode -- it
    restored `R` where the file said `T`, silently -- and a hole that is
    written down beats a reversal that is sometimes wrong.

    What survives is the *presence* and the *shape* of a middle initial,
    which is what the name-splitting bugs need. Which letter it was does
    not identify anybody on its own.
    """
    stripped = value.strip()
    if not stripped:
        return ""
    letters = re.sub(r"[^A-Za-z]", "", stripped)
    if len(letters) <= 1:
        # "C" or "C." -- keep the punctuation, fix the letter.
        return re.sub(r"[A-Za-z]", INITIAL, stripped)
    return rng.choice(LAST_NAMES)


# ----------------------------------------------------------------- people --

@dataclasses.dataclass
class Person:
    """One real student and the fake one standing in for them.

    `real` and `fake` hold the *structured* identity, and are what new
    fake values are generated from, so that every rendering of this
    person agrees with every other one.

    `strings` is the literal record: every real cell value ever masked
    for this person, mapped to what it was masked to. It is what makes
    masking idempotent and unmasking complete -- a value that has been
    masked once always masks the same way, and every fake string that
    has ever left the machine has a way back.
    """

    tag: str
    real: dict
    fake: dict
    strings: dict = dataclasses.field(default_factory=dict)

    def real_keys(self):
        """Every exact key this person can be recognised by in a file.

        Ids first, then addresses, then the name -- the order
        `roster.keys_of` uses, and for the same reason: a name an
        instructor can retype is not a key.

        Deliberately **exact**. `classlist.merge` matches a surname plus
        an initial because a human typed one of the two spellings and
        meant the other. Masking must not do that: a wrong guess here
        merges two real students into one pseudonym, and the twin then
        silently disagrees with the file it came from.
        """
        keys = []
        for field in ID_KINDS:
            if self.real.get(field):
                keys.append((field, self.real[field].lower()))
        for address in self.real.get("emails") or []:
            keys.append(("email", _norm(address)))
        name = _norm(f"{self.real.get('first', '')} "
                     f"{self.real.get('last', '')}")
        if name.strip():
            keys.append(("name", name))
        return keys


class Vault:
    """The pseudonym table for one course.

    Load it, mask with it, save it. It grows: a student seen for the
    first time gets a fake identity invented on the spot, and a student
    seen before gets the one they already had.
    """

    def __init__(self, course, people=None, domains=None, seed=None,
                 created=None, version=VERSION):
        self.course = course
        self.people = list(people or [])
        self.domains = dict(domains or {})
        self.seed = seed if seed is not None else random.randrange(1 << 30)
        self.created = created or datetime.date.today().isoformat()
        self.version = version

        #: How many leading alphanumerics of an id are shared by every row
        #: of the file being masked, and so carry no information about any
        #: one student. Set by `mask.py` after it has looked at the whole
        #: column; empty here, because a vault on its own cannot know.
        self.prefix_keep = {}

        #: Lower-cased names never to invent, because they are somebody
        #: real's. See `avoid`.
        self._avoid = set()

        #: Lower-cased text that a twin will carry, no pseudonym to occur
        #: in it. See `carry`.
        self._carried = []

        self._rng = random.Random(self.seed + len(self.people) * 7919)
        self._index = {}
        for person in self.people:
            for key in person.real_keys():
                self._index[key] = person

    # ------------------------------------------------------------- disk --

    @classmethod
    def load(cls, path):
        if not os.path.isfile(path):
            raise VaultError(
                f"no vault at {path}. Make one with `checkit-printit vault "
                "mask`, which creates it on first use."
            )
        with open(path, encoding="utf-8") as f:
            raw = json.load(f)
        version = raw.get("version", 0)
        if version > VERSION:
            raise VaultError(
                f"{path} is a version {version} vault and this printit reads "
                f"up to {VERSION}. Upgrade printit rather than opening it: a "
                "vault read with fields missing would unmask incompletely and "
                "leave real values in place."
            )
        people = [Person(tag=p["tag"], real=p["real"], fake=p["fake"],
                         strings=p.get("strings", {}))
                  for p in raw.get("people", [])]
        return cls(course=raw.get("course", ""), people=people,
                   domains=raw.get("domains", {}), seed=raw.get("seed"),
                   created=raw.get("created"), version=version)

    @classmethod
    def open_or_create(cls, path, course):
        if os.path.isfile(path):
            vault = cls.load(path)
            if course and vault.course and _norm(vault.course) != _norm(course):
                raise VaultError(
                    f"{path} is the vault for {vault.course!r}, not "
                    f"{course!r}. Masking two courses into one vault is "
                    "allowed but almost never meant -- pass --course "
                    f"{vault.course!r} to use it anyway."
                )
            return vault
        return cls(course=course)

    def save(self, path):
        """Write the vault, creating its directory.

        Written whole and replaced atomically, because a vault truncated
        half way through is a set of students who can no longer be
        unmasked.
        """
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        payload = {
            "version": VERSION,
            "course": self.course,
            "created": self.created,
            "seed": self.seed,
            "note": ("Real student data. Keep this file out of every "
                     "repository and away from the masked files it "
                     "explains. It is the only way to unmask them."),
            "domains": self.domains,
            "people": [{"tag": p.tag, "real": p.real, "fake": p.fake,
                        "strings": p.strings} for p in self.people],
        }
        temp = path + ".new"
        with open(temp, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=1, ensure_ascii=False, sort_keys=True)
            f.write("\n")
        os.replace(temp, path)

    # ----------------------------------------------------------- lookup --

    def resolve(self, fields):
        """Find or invent the person these cells describe.

        `fields` is whatever the row offered: any of `sid`, `alt_id`,
        `email`, `first`, `last`, `middle`, `full`. Returns
        `(person, created)`.

        **A row that matches two different people is refused, not
        resolved.** It happens for real: a gradebook row carrying an id
        that belongs to one roster entry and an address that belongs to
        another means one of the two files is wrong about somebody, and
        quietly picking a winner would bake that into the twin where it
        could never be seen again.
        """
        offered = self._keys_from(fields)
        hits = {id(self._index[k]): self._index[k]
                for k in offered if k in self._index}
        if len(hits) > 1:
            names = sorted(p.tag for p in hits.values())
            raise VaultError(
                "one row matches " + str(len(hits)) + " people already in the "
                "vault (" + ", ".join(names) + "). The keys it offered were "
                + ", ".join(f"{k}={v}" for k, v in offered) + ". Two files "
                "disagree about who somebody is; fix that before masking, "
                "because the twin cannot show it to you."
            )
        if hits:
            person = next(iter(hits.values()))
            self._absorb(person, fields)
            return person, False
        return self._invent(fields), True

    def holders_of(self, spelling):
        """Everybody this exact real text has been masked for.

        For a bare name (a seat), which `resolve` can only match on the
        name the vault was first taught -- not on a spelling learned
        since, such as a renamed student's new one (DESIGN 29). Exact,
        like every key here.
        """
        return [p for p in self.people if spelling in p.strings]

    def _keys_from(self, fields):
        keys = []
        for field in ID_KINDS:
            if fields.get(field):
                core = id_core(str(fields[field]))
                if core:
                    keys.append((field, core))
        for address in self._addresses(fields):
            keys.append(("email", address))
        first, last = self._name_parts(fields)
        name = _norm(f"{first} {last}")
        if name.strip():
            keys.append(("name", name))
        return keys

    @staticmethod
    def _addresses(fields):
        raw = fields.get("emails") or ([fields["email"]]
                                       if fields.get("email") else [])
        out = []
        for address in raw:
            address = _norm(address)
            if address and address not in out:
                out.append(address)
        return out

    @staticmethod
    def _name_parts(fields):
        """(first, last), splitting a single-column name when that is all.

        Uses the class list's own splitter, so the twin inherits whatever
        that splitter does -- including what it gets wrong, which is the
        point.
        """
        first = (fields.get("first") or "").strip()
        last = (fields.get("last") or "").strip()
        if first or last:
            return first, last
        from .classlist import split_full_name
        last, first, _ = split_full_name(fields.get("full") or "")
        return first, last

    def _absorb(self, person, fields):
        """Fold new facts about a known person into their entry.

        An id or an address seen for the first time becomes another way
        to recognise them next time. Nothing already recorded is
        replaced: the first file to name somebody is as good a witness as
        the second, and overwriting would make the twin depend on the
        order the files happened to be masked in.
        """
        for field in ID_KINDS:
            core = decompose(str(fields.get(field) or "").strip())[1]
            if core and not person.real.get(field):
                person.real[field] = core
                person.fake[field] = self._fake_id(field, core, person)
                self._index[(field, core.lower())] = person
        for address in self._addresses(fields):
            if address not in (person.real.get("emails") or []):
                person.real.setdefault("emails", []).append(address)
                person.fake.setdefault("emails", []).append(
                    self._fake_email(address, person))
                self._index[("email", address)] = person
        # A name, when the entry has none at all. A gradebook export has
        # ids and addresses and no name column, so a vault first taught by
        # one holds nameless entries; nothing could then find them by
        # name, and a seat holding the name invented a second person
        # (DESIGN 29). Filling a blank replaces nothing, so the first
        # witness still stands. The fake name was drawn when the entry
        # was made and is kept.
        if not (person.real.get("first") or person.real.get("last")):
            first, last = self._name_parts(fields)
            name = _norm(f"{first} {last}")
            if name.strip():
                person.real["first"], person.real["last"] = first, last
                self._index.setdefault(("name", name), person)

    def _invent(self, fields):
        """A brand new person, with a fake identity to match their shape."""
        first, last = self._name_parts(fields)
        middle = (fields.get("middle") or "").strip()
        tag = "p%02d" % (len(self.people) + 1)

        words = len(last.split())
        pool = LAST_NAMES_TWO if words >= 2 else LAST_NAMES
        # Nor a name already standing in for something of somebody's. A
        # preferred name's fresh draw (`_candidates`) is kept in that
        # person's `strings`, not in `fake`, so a student invented after
        # it could be drawn the same surname, and unmasking had one string
        # for two real values. One vault in forty on the test roster
        # (2026-11-28). Without case, as unmasking matches.
        standing = {v.lower() for p in self.people
                    for v in p.strings.values() if v}
        used_first = ({p.fake.get("first") for p in self.people}
                      | {w for w in FIRST_NAMES if w.lower() in standing})
        used_last = ({p.fake.get("last") for p in self.people}
                     | {w for w in pool if w.lower() in standing})
        person = Person(
            tag=tag,
            real=dict({"first": first, "last": last, "middle": middle,
                       "emails": []},
                      **{f: "" for f in ID_KINDS}),
            fake=dict({"first": self._pick(FIRST_NAMES, used_first),
                       "last": self._pick(pool, used_last),
                       "middle": _initial_like(middle, self._rng),
                       "emails": []},
                      **{f: "" for f in ID_KINDS}),
        )
        self.people.append(person)
        for key in person.real_keys():
            self._index[key] = person
        self._absorb(person, fields)
        return person

    def avoid(self, values):
        """Never invent a pseudonym equal to any of these.

        Called with every real name in a roster **before** any
        pseudonym is invented, because a fake name that is some *other*
        student's real name causes two separate problems.

        It used to corrupt the twin outright -- see `_apply`, where the
        single-pass rewrite now prevents that. What remains is that the
        output scan cannot tell the two apart: finding `Rosalind` in a
        twin is either a real name that leaked or a pseudonym doing its
        job, and the scan has to assume the worse one and delete a
        perfectly good twin.

        The fake pool is historical scientists and a roster of real
        students will contain Grace, Mary, John, Thomas, Julia and Paul
        soon enough, so this is the common case and not a corner.
        """
        self._avoid |= {str(v).strip().lower() for v in values
                        if str(v).strip()}

    def carry(self, text):
        """Never invent a pseudonym that already occurs in this text.

        Called with the whole of every file a twin is about to be made
        of, **before** any pseudonym is invented, for the same reason as
        `avoid` but a different failure. Unmasking is a text pass: it
        replaces every occurrence of a pseudonym, and it cannot tell one
        that masking put there from the same letters that were in the
        file all along. So a pseudonym that already occurs in the file
        makes its twin unmask wrongly.

        It happened, one twin in seventy-five, at random. A student's
        fake given name was `Ada`. Their preferred name `Chi` needed a
        pseudonym of its own and got the shortening `Ad`, and the roster
        holds `skills = ["AD"]`. Unmasking matches without case, so that
        skill code came back as the student's real preferred name
        (2026-11-27).

        "Occurs" is judged exactly as unmasking judges it: without case,
        and only where the text either side is not part of a word --
        `WORD_BEFORE` and `WORD_AFTER`, one copy shared with `_apply`.
        """
        if text:
            self._carried.append(str(text).lower())

    def _occurs_in_carried(self, candidate):
        """Whether unmasking would find `candidate` in carried text.

        Two characters and up only, because `pairs` never substitutes a
        shorter fake, so a shorter one cannot be unmasked wrongly.
        """
        low = (candidate or "").lower()
        if len(low.strip()) < 2:
            return False
        pattern = None
        for text in self._carried:
            if low not in text:
                continue
            pattern = pattern or re.compile(
                WORD_BEFORE + re.escape(low) + WORD_AFTER)
            if pattern.search(text):
                return True
        return False

    def _pick(self, pool, used):
        """A name not already taken, else a name with a number on it.

        Running out is possible -- sixty surnames against a large course
        -- and must not be silent, because a repeat would give two real
        students one fake identity. Numbering is ugly on purpose.
        """
        # Nor a name with a real one inside it: "Katherine" for somebody
        # when a real student is Kat. Not a leak, but the scan read it as
        # one and refused the twin (2026-11-17).
        names = self._real_names()
        # Nor one already in a file the twin carries: see `carry`.
        used = set(used) | {w for w in pool if w.lower() in self._avoid
                            or self._spells_a_real_name(w, names)
                            or self._occurs_in_carried(w)}
        free = [w for w in pool if w not in used]
        if free:
            return self._rng.choice(free)
        for n in range(2, 1000):
            for word in pool:
                candidate = f"{word}{n}"
                if candidate not in used:
                    return candidate
        raise VaultError("ran out of fake names, which should be impossible.")

    # ----------------------------------------------------------- masking --

    def _stem(self, person, length):
        """A lower-case handle built from this person's fake name.

        Used for both a username and an email's local part, so that the
        twin keeps the *relationship* between a student's name and their
        login -- `tbayes0` next to `Bayes, Thomas`. A random string of
        the right length would hide that, and whether a username can be
        derived from a name is the sort of thing a join question turns
        on.

        Lower case throughout: a real local part is, and a twin that
        capitalises one is wrong about the shape of the thing being
        reasoned about.
        """
        made = ((person.fake.get("first") or "x")[:1]
                + re.sub(r"[^a-z]", "",
                         (person.fake.get("last") or "y").lower())).lower()
        want = length or len(made)
        made = made[:want]
        counter = 1
        while len(made) < want:
            made += str(counter % 10)
            counter += 1
        # A stem can spell a real student's name by accident -- "b" +
        # "ramanujan" is "braman...", and somebody in the class is Bram.
        # The leak check reads the twin for real strings, so it refused
        # about one mask in thirty, at random, on an ordinary class list
        # (2026-11-17). Scramble the letters after the first until it
        # spells nobody; the relationship to the name is lost for that
        # one student, which is cheaper than a refusal nobody can explain.
        for _ in range(200):
            if not self._spells_a_real_name(made):
                return made
            made = _like(made, self._rng, keep=1)
        return made

    def _real_names(self):
        """Every real name word this vault knows or was told to avoid,
        three letters and up, as `leaks` reads them."""
        names = set(self._avoid)
        for person in self.people:
            for field in ("first", "last", "middle"):
                names.update(w.lower() for w in
                             (person.real.get(field) or "").split())
        return {n for n in names if len(n) >= 3}

    def _spells_a_real_name(self, text, names=None):
        """Whether `text` contains a real name. Pass `names` (from
        `_real_names`) when asking about many texts at once."""
        low = text.lower()
        return any(n in low for n in (self._real_names()
                                      if names is None else names))

    def _fake_id(self, field, core, person=None):
        """A fake *core* for an identifier: same length, same classes.

        Cores only. The punctuation an individual cell wore is re-applied
        by `_render`, so one person has one fake number however many
        shapes the real one is written in.

        A `handle` is built from the fake name instead of randomised,
        for the reason in `_stem`.
        """
        used = {p.fake.get(field) for p in self.people}
        if field == "handle" and person is not None:
            made = self._stem(person, len(core))
            bump = 1
            while made in used:
                tail = str(bump)
                made = made[:max(1, len(core) - len(tail))] + tail
                bump += 1
            return made

        keep = self.prefix_keep.get(field, 0)
        for _ in range(200):
            made = _like(core, self._rng, keep=keep)
            if made not in used and not self._occurs_in_carried(made):
                return made
        raise VaultError(f"could not invent an unused {field} like {core!r}.")

    def fake_domain(self, domain):
        """A stable fake for one real domain.

        Mapped rather than kept, and mapped *consistently*: two students
        on the same real domain land on the same fake one, and one
        student with two real domains keeps two different fake ones.
        """
        domain = domain.strip().lower()
        if not domain:
            return ""
        if domain not in self.domains:
            taken = set(self.domains.values())
            free = [d for d in FAKE_DOMAINS if d not in taken
                    and not self._occurs_in_carried(d)]
            self.domains[domain] = (
                free[0] if free
                else f"d{len(self.domains)}.example.org")
        return self.domains[domain]

    def _fake_email(self, address, person):
        """A fake address of the same length, on a mapped domain."""
        local, _, domain = address.rpartition("@")
        if not local:
            local, domain = address, ""
        want = len(local)
        made = self._stem(person, want)
        used = {a for p in self.people for a in (p.fake.get("emails") or [])}
        fake_domain = self.fake_domain(domain)
        candidate = f"{made}@{fake_domain}" if fake_domain else made
        bump = 1
        while candidate in used:
            tail = str(bump)
            base = (made[:max(1, want - len(tail))] + tail) if want else tail
            candidate = f"{base}@{fake_domain}" if fake_domain else base
            bump += 1
        return candidate

    def mask(self, kind, value, person):
        """The fake standing in for one real cell. Stable and recorded.

        Every literal that has ever been masked is kept on the person, so
        the same cell always masks the same way and every fake string
        that leaves the machine has a recorded way back.
        """
        value = "" if value is None else str(value)
        if not value.strip():
            return value
        if kind not in KINDS:
            raise VaultError(
                f"{kind!r} is not something this vault knows how to mask. "
                f"Expected one of {', '.join(KINDS)}."
            )
        if value in person.strings:
            return person.strings[value]

        # **Injective within a person, and checked rather than hoped
        # for.** A roster carries `name = "Chidi Okonkwo"` and
        # `preferred = "Chi Okonkwo"`, two different real strings for
        # one student, and both rendered to the same fake name because
        # the fake given name does not depend on which real spelling
        # was asked for. Unmasking then had to guess, and put the
        # roster spelling where the file said the preferred one. So
        # candidates are offered best-first and the first unused one
        # wins.
        #
        # **And across people.** A shortening of one student's fake name
        # can equal another student's fake -- Quinn masked as "Mar", and
        # a nickname of somebody else's masked as "Mar" too. Unmasking
        # then had one string and two real values, and gave one student
        # the other's name. Rare while every cell was a full name; about
        # one mask in twenty once nicknames were masked (2026-11-17).
        # Compared without case, because unmasking matches without case.
        # One-character fakes are exempt across people: every middle
        # initial is "X" on purpose, and `pairs` never substitutes a
        # string that short, so nothing can be unmasked wrongly by it.
        mine = {v.lower() for v in person.strings.values()}
        theirs = set()
        for other in self.people:
            if other is person:
                continue
            theirs |= {v.lower() for v in other.strings.values() if v}
            theirs |= {other.fake[f].lower() for f in ("first", "last")
                       if other.fake.get(f)}
        #
        # **And not already in the file** being twinned, for the reason in
        # `carry`: unmasking would rewrite that text as well.
        for candidate in self._candidates(kind, value, person):
            low = candidate.lower()
            if (low not in mine
                    and (len(low.strip()) < 2 or low not in theirs)
                    and not self._occurs_in_carried(candidate)):
                person.strings[value] = candidate
                return candidate
        raise VaultError(
            f"could not find a pseudonym for a {kind} that is not already "
            f"standing in for something else. Masking it anyway would make "
            "unmasking guess, which is the bug this check exists to stop.")

    def _candidates(self, kind, value, person):
        """Possible fakes for one cell, best first.

        Yielding rather than returning one, so that `mask` can keep the
        real-to-fake map injective. Ids and addresses are unique by
        construction and offer one each; names offer variants.
        """
        if kind in ID_KINDS or kind == "email" or kind == "middle":
            yield self._render(kind, value, person)
            return

        if kind in ("first", "preferred"):
            yield from self._given_names(person, len(value))
            # **When every spelling of the fake given name is refused** --
            # a three-letter fake has one shortening, and `carry` can rule
            # that out -- fresh draws, as for a second surname below.
            # Lazy, so a vault that never gets this far comes out exactly
            # as it did.
            taken = {p.fake.get("first") for p in self.people}
            for _ in range(100):
                drawn = self._pick(FIRST_NAMES, taken)
                taken.add(drawn)
                yield drawn
            return
        if kind == "last":
            yield person.fake["last"]
            # **A second surname for the same person** -- a preferred one,
            # hyphenated or married, beside the registrar's (DESIGN 22).
            # The fake surname is already standing in for the first, so
            # `mask` refuses it, and with nothing else on offer masking
            # stopped with a VaultError. Fresh draws instead, never one a
            # person already wears. Lazy, so the registrar's own surname
            # -- the case every vault so far has -- draws nothing and an
            # existing vault comes out exactly as it did.
            taken = {p.fake.get("last") for p in self.people}
            for _ in range(100):
                drawn = self._pick(LAST_NAMES, taken)
                taken.add(drawn)
                yield drawn
            return

        yield from self._full_names(value, person)

    def _given_names(self, person, want):
        """The fake given name, then shortenings of it, then lengthenings.

        A second spelling of somebody's given name is nearly always a
        shortening -- Chi for Chidi, Matt for Matthew -- so a shortened
        fake keeps that relationship visible in the twin. `classlist`
        matches a surname against a first initial for exactly this
        reason, and a twin that turned every spelling into one string
        could not be used to test it.
        """
        base = person.fake["first"]
        yield base
        for n in range(min(want, len(base)), 1, -1):
            if base[:n] != base:
                yield base[:n]
        for n in range(2, len(base)):
            yield base[:n]

    def _full_names(self, value, person):
        from .classlist import split_full_name
        _, first, middle = split_full_name(value)
        fake_middle = _initial_like(middle, self._rng) if middle else ""
        want = len(first) if first else len(person.fake["first"])
        for fake_first in self._given_names(person, want):
            yield self._compose(value, person, fake_first, fake_middle)

    def _compose(self, value, person, fake_first, fake_middle):
        """One whole name, in the shape the cell wrote it.

        `Last, First M.` comes back as `Last, First M.` and `First Last`
        as `First Last`, because which form a file uses is exactly the
        sort of thing a reader of the twin needs to see.
        """
        from .classlist import split_full_name
        _, first, middle = split_full_name(value)
        fake_last = person.fake["last"]
        if "," in value:
            right = " ".join(w for w in (fake_first, fake_middle) if w)
            return f"{fake_last}, {right}".strip().rstrip(",")
        if not first and not middle:
            # A single word. Which part it is cannot be known, so the
            # surname is used -- it is the one a one-word cell usually is.
            return fake_last
        return " ".join(w for w in (fake_first, fake_middle, fake_last) if w)

    def _render(self, kind, value, person):
        if kind in ID_KINDS:
            template, core, marker = decompose(value)
            if not person.real.get(kind):
                self._absorb(person, {kind: value})
            if (person.real.get(kind) or "").lower() == core.lower():
                fake_core = person.fake[kind]
            else:
                # A second, different id in the same field for one
                # person. Rare and probably a data error, but it is not
                # this module's job to decide that -- mask it as its own
                # number and leave the oddity visible in the twin.
                fake_core = self._fake_id(kind, core)
            return recompose(template, fake_core, marker)

        if kind == "email":
            address = _norm(value)
            reals = person.real.get("emails") or []
            if address not in reals:
                self._absorb(person, {"email": address})
                reals = person.real.get("emails") or []
            return (person.fake.get("emails") or [])[reals.index(address)]

        if kind == "first":
            return person.fake["first"]
        if kind == "last":
            return person.fake["last"]
        if kind == "middle":
            return _initial_like(value, self._rng)

        return next(iter(self._full_names(value, person)))

    # -------------------------------------------------------- unmasking --

    def pairs(self):
        """Every reversible (fake, real) literal, longest fake first.

        Longest first so that replacing never eats a shorter string that
        is a prefix of a longer one -- an address whose local part is
        also a surname, for instance.

        A fake of one character is left out. It cannot be reversed
        safely: see `_initial_like`. Leaving it out means a middle
        initial stays masked, which is a visible gap; including it meant
        restoring the wrong letter, which was not.
        """
        out = []
        for person in self.people:
            for real, fake in person.strings.items():
                out.append((fake, real))
            for real, fake in zip(person.real.get("emails") or [],
                                  person.fake.get("emails") or []):
                out.append((fake, real))
            for field in ("first", "last") + ID_KINDS:
                if person.real.get(field) and person.fake.get(field):
                    out.append((person.fake[field], person.real[field]))
        for real, fake in self.domains.items():
            out.append((fake, real))
        seen, unique = set(), []
        for fake, real in out:
            if len(fake.strip()) < 2:
                continue
            if fake not in seen:
                seen.add(fake)
                unique.append((fake, real))
        unique.sort(key=lambda pair: len(pair[0]), reverse=True)
        return unique

    def substitutions(self):
        """Every reversible (real, fake) literal, longest real first.

        The mirror of `pairs()`, for masking text rather than a table:
        a traceback, a log, a seating chart, a course folder. Longest
        real first so that a two-word surname is replaced before either
        of its words is.

        One-character values are left out, for the reason in
        `_initial_like`: substituting a lone letter would rewrite every
        standalone `T` in a sentence.
        """
        out, seen = [], set()
        for person in self.people:
            for real, fake in person.strings.items():
                if len(real.strip()) >= 2 and real not in seen:
                    seen.add(real)
                    out.append((real, fake))
            for real, fake in zip(person.real.get("emails") or [],
                                  person.fake.get("emails") or []):
                if real not in seen:
                    seen.add(real)
                    out.append((real, fake))
            for field in ("first", "last") + ID_KINDS:
                real, fake = person.real.get(field), person.fake.get(field)
                if real and fake and len(real) >= 2 and real not in seen:
                    seen.add(real)
                    out.append((real, fake))
        for real, fake in self.domains.items():
            if real not in seen:
                seen.add(real)
                out.append((real, fake))
        out.sort(key=lambda pair: len(pair[0]), reverse=True)
        return out

    def _apply(self, text, pairs, exact=()):
        """Replace any of `pairs`' keys. **One pass over the text.**

        One pass, not one pass per pair, and that is a correctness
        requirement rather than a speed one.

        Replacing pair by pair rescans text that has already been
        replaced, so a *fake* value that happens to equal some other
        student's *real* value gets masked a second time. It happened:
        one student's pseudonym was `Rosalind`, another student's real
        given name was `Rosalind`, and the second substitution rewrote
        the first student's masked name into the second student's
        pseudonym. Two people merged into one in the twin, and
        unmasking then returned the wrong student's name with complete
        confidence.

        A single alternation consumes each character of the input once
        and never looks at its own output, so that cannot happen.
        Alternatives are ordered longest-first, because Python's regex
        alternation takes the first that matches at a position and a
        two-word surname must win over either of its words.

        Case-insensitive: a roster lower-cases an address and a log may
        not, and a surname is capitalised in one file and upper-cased
        in another. The replacement is the stored spelling -- matching
        the original's case would mean inventing a case for a name that
        never had one.

        `exact` keys are the exception, matched in their own case only.
        """
        mapping = {}
        for key, value in pairs:
            if key and key.strip():
                mapping.setdefault(key.lower(), value)
        if not mapping:
            return text, 0
        keys = sorted(mapping, key=len, reverse=True)
        exact = {k.lower() for k in exact}

        def alternative(key):
            # A scoped flag: this one alternative is case-sensitive
            # inside a pattern that is not.
            return f"(?-i:{re.escape(key)})" if key in exact else re.escape(key)

        pattern = re.compile(
            WORD_BEFORE + "(?:" + "|".join(alternative(k) for k in keys)
            + ")" + WORD_AFTER, re.IGNORECASE)
        # A function as the replacement, so the pseudonym is inserted
        # literally: a backslash in it is not an escape.
        return pattern.subn(lambda m: mapping[m.group(0).lower()], text)

    def mask_text(self, text):
        """Replace every real value with its pseudonym. `(text, count)`.

        Used for anything that is not a table -- see `maskcourse.py`,
        where it is the whole strategy, since `roster.toml` is an
        authoritative list of who exists and everything else in the
        folder just names them.
        """
        return self._apply(text, self.substitutions())

    def unmask_text(self, text):
        """Put the real values back. Returns `(text, replacements)`.

        Works on any text, not only on a table: an answer, a diff, a
        patch, a column mapping. Matching is on word boundaries where
        the fake value is wordlike, so a surname cannot be replaced
        inside a longer word.

        The count is returned rather than printed so a caller can refuse
        a zero. A silent zero is the failure that matters here -- it
        reads as "nothing needed unmasking" and means "the vault does not
        describe this file".

        One pass, for the reason in `_apply`. The person tags go in the
        same pass rather than a second one, so that a tag cannot be
        rewritten by a name substitution or the other way round.

        **Tags are matched in lower case only**, as they are issued.
        Matched like names, a `P01` column header or a "p01" in an
        LMS's own text became a student's real name -- inserting a real
        name where none was asked for (review, 2026-11-16).
        """
        pairs = list(self.pairs())
        tags = []
        for person in self.people:
            name = " ".join(w for w in (person.real.get("first"),
                                        person.real.get("last")) if w)
            if name:
                pairs.append((person.tag, name))
                tags.append(person.tag)
        return self._apply(text, pairs, exact=tags)

    def short_cell_leaks(self, rows):
        """Real values of two characters that are a whole cell. Sorted.

        `leaks` never looks for a value this short -- Li, Ng, Wu, Vo --
        because inside running text two letters are in every other word
        and the check would cry wolf (`real_values`, `min_length`). The
        review counted that as a blind spot (2026-11-16), and it is one.

        A *cell* holding exactly `Wu` is a different thing: no ordinary
        word fills a cell by itself by accident, so for a table this
        closes the hole where it can be closed. Running text, which
        `vault mask-course` produces, still has it.
        """
        shorts = {v.strip().lower(): v for v in self.real_values(min_length=2)
                  if len(v.strip()) == 2}
        found = {shorts[cell.strip().lower()] for row in rows for cell in row
                 if cell.strip().lower() in shorts}
        return sorted(found)

    # ------------------------------------------------------- the check --

    def real_values(self, min_length=3):
        """Every real string that must not appear in a masked file.

        The post-condition. A caller writes a twin, reads it back, and
        looks for any of these in it; if one is there, the twin is not a
        twin and must be destroyed rather than handed over.

        Short values are skipped because a two-letter surname or a
        one-digit section would match inside ordinary words and make the
        check useless by crying wolf. `min_length` is therefore a real
        hole in the check, and is named so it can be seen.
        """
        out = set()
        for person in self.people:
            for real in person.strings:
                out.add(real)
            for field in ("first", "last", "middle") + ID_KINDS:
                if person.real.get(field):
                    out.add(person.real[field])
            for address in person.real.get("emails") or []:
                out.add(address)
        out.update(self.domains)

        # A value that is *also* somebody's pseudonym cannot be
        # evidence. If `Rosalind` is one student's real given name and
        # another's fake one, finding it in a twin says nothing, and
        # treating it as a leak would destroy a correct twin. `avoid`
        # stops this arising in the first place where the real names
        # are known up front; this is the fallback for where they are
        # not, and it is a genuine narrowing of the check -- the full
        # name, the ids and the address are all longer values and are
        # still looked for.
        fakes = {v.lower() for v in self.fake_values()}
        return {v for v in out
                if len(v.strip()) >= min_length and v.lower() not in fakes}

    def fake_values(self):
        """Every pseudonym this vault has issued."""
        out = set()
        for person in self.people:
            out |= {v for v in person.strings.values() if v}
            for field in ("first", "last", "middle") + ID_KINDS:
                if person.fake.get(field):
                    out.add(person.fake[field])
            out |= {a for a in (person.fake.get("emails") or []) if a}
        out |= {d for d in self.domains.values() if d}
        return out

    def leaks(self, text, min_length=3, original=None):
        """Which real values survive in this text. Empty is the good case.

        Matched as letters, and then each occurrence is asked whether it
        is really a value or only letters inside some other word. Two
        kinds of other word are let off, and nothing else:

        * a word of a pseudonym this vault issued -- "Kat" inside the
          fake "Katherine" says nothing about anybody;
        * a word that `original` (the file before masking) already held,
          when the value sits strictly **inside** it -- a surname in the
          middle of the course's own wording.

        A value at either end of a word always counts, original or not:
        `jsmith` and `smith42` are how usernames leak. A value that is
        not one plain word -- an address, a full name -- always counts.
        Without `original`, only the first exemption applies.

        Both were found when `vault mask-course` refused every attempt
        at his real course folder, and every value it named was one of
        the two (2026-11-17).
        """
        low = text.lower()
        reals = self.real_values(min_length)
        real_low = {v.lower() for v in reals}
        fake_words = {w for f in self.fake_values()
                      for w in re.findall(r"\w+", f.lower())}
        orig_words = (set(re.findall(r"\w+", original.lower()))
                      if original is not None else set())

        def counts(value, start, end):
            if not re.fullmatch(r"\w+", value):
                return True
            a, b = start, end
            while a > 0 and (low[a - 1].isalnum() or low[a - 1] == "_"):
                a -= 1
            while b < len(low) and (low[b].isalnum() or low[b] == "_"):
                b += 1
            host = low[a:b]
            if host == value or host in real_low:
                return True
            if host in fake_words:
                return False
            inside = a < start and end < b
            return not (inside and host in orig_words)

        found = []
        for v in reals:
            lv = v.lower()
            if lv in low and any(counts(lv, m.start(), m.end())
                                 for m in re.finditer(re.escape(lv), low)):
                found.append(v)
        return sorted(found)

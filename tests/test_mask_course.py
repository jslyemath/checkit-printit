"""A masked twin of a whole course folder.

Every name here is invented. The folder is built by hand rather than
through `course init` so these tests do not need the session's bank.
"""

import json
import os
import sqlite3

import pytest

from checkit_printit import course as course_mod
from checkit_printit import maskcourse
from checkit_printit import record
from checkit_printit.maskcourse import CourseMaskError
from checkit_printit.vault import Vault

ROSTER = '''
[[student]]
name    = "Marguerite Vanterpool Reyes"
last    = "Vanterpool Reyes"
first   = "Marguerite"
pref_last = "Vanterpool"
sid     = "806000111"
alt_id  = "2041000001"
email   = "mvanter3@institute.edu"
emails  = ["m.vanterpool@clasnet.institute.edu"]
section = "820"
skills  = ["AD"]

[[student]]
name      = "Chidi Okonkwo"
last      = "Okonkwo"
first     = "Chidi"
pref_first = "Chi"
sid       = "806000222"
alt_id    = "2041000002"
email     = "cokonkwo@institute.edu"
section   = "830"
skills    = ["SU"]

[[student]]
name    = "Benedict Fairweather"
last    = "Fairweather"
first   = "Benedict"
sid     = "806000333"
email   = "bfairwea@institute.edu"
section = "820"
dropped = true
skills  = []
'''

SEATING = '''
[[group]]
desks = ["Marguerite Vanterpool Reyes", "Chi Okonkwo"]
'''

ROOM = {"seats": [{"key": "806000111", "name": "Marguerite Vanterpool Reyes"},
                  {"key": "806000222", "name": "Chidi Okonkwo"}]}

COURSE = '''
title = "Test Course"
bank  = "../bank"
'''


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("CHECKIT_PRINTIT_HOME", str(tmp_path))
    return tmp_path


@pytest.fixture
def folder(home):
    """A course folder with every kind of file in it."""
    path = course_mod.path_for("Test")
    os.makedirs(path, exist_ok=True)
    write(os.path.join(path, "course.toml"), COURSE)
    write(os.path.join(path, "roster.toml"), ROSTER)
    write(os.path.join(path, "seating.toml"), SEATING)
    with open(os.path.join(path, "room.json"), "w", encoding="utf-8") as f:
        json.dump(ROOM, f)

    os.makedirs(os.path.join(path, "secrets"), exist_ok=True)
    write(os.path.join(path, "secrets", "token.json"),
          '{"refresh_token": "1//abcdef", "client_id": "x"}')
    os.makedirs(os.path.join(path, "scans"), exist_ok=True)
    write(os.path.join(path, "scans", "stack.pdf"), "%PDF-1.4 not really")
    write(os.path.join(path, "notes.rtf"), "Marguerite needs a retake")

    db = os.path.join(path, "record.db")
    record.write_run(
        db, run_id="first", title="Checkpoint", date="2026-10-01",
        built="2026-10-01T09:00:00", seed=1, output="/out/1", run_no=1,
        handouts=[{"sid": "806000111", "name": "Marguerite Vanterpool Reyes",
                   "section": "820", "version": "A",
                   "papers": [("AD", 401)]},
                  {"sid": "806000222", "name": "Chidi Okonkwo",
                   "section": "830", "version": "B",
                   "papers": [("SU", 402)]}])
    return path


def write(path, text):
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


def read(path):
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read()


def every_text(root):
    """Everything written, as one string, databases dumped to SQL."""
    out = []
    for name in sorted(os.listdir(root)):
        path = os.path.join(root, name)
        if os.path.splitext(name)[1].lower() in maskcourse.DB_EXT:
            out.append(maskcourse.database_text(path))
        elif os.path.isfile(path):
            out.append(read(path))
    return "\n".join(out)


REAL = ["Vanterpool Reyes", "Marguerite", "Okonkwo", "Chidi", "Fairweather",
        "Benedict", "806000111", "806000222", "806000333", "2041000001",
        "mvanter3", "cokonkwo", "bfairwea", "institute.edu"]


# ------------------------------------------------------------ learning --

def test_it_learns_every_student_including_the_dropped_one(home, folder):
    """A dropped student is still in the record, so still needs a name."""
    vault = Vault(course="Test")
    count = maskcourse.learn(vault, os.path.join(folder, "roster.toml"))
    assert count == 3
    assert len(vault.people) == 3


def test_a_preferred_name_is_learned_too(home, folder):
    """`Chi Okonkwo` is what the chart says, and it is not the roster name.

    Since 2026-11-20 it is worked out from `pref_first = "Chi"` (DESIGN
    22), so the vault has to learn the parts and the whole spellings the
    app can show from them -- either order, since the Roster shows the
    parts either way round.
    """
    vault = Vault(course="Test")
    maskcourse.learn(vault, os.path.join(folder, "roster.toml"))
    reals = {r for p in vault.people for r in p.strings}
    assert "Chi Okonkwo" in reals
    assert "Chidi Okonkwo" in reals
    assert "Okonkwo, Chidi" in reals
    assert "Okonkwo, Chi" in reals
    assert "Chi" in reals
    # And a preferred surname, on its own and in both whole spellings.
    assert "Vanterpool" in reals
    assert "Marguerite Vanterpool" in reals
    assert "Vanterpool, Marguerite" in reals


def test_a_preferred_surname_gets_its_own_fake(home, folder):
    """A second surname for one person is not refused (DESIGN 22).

    The vault gave a person one fake surname and offered nothing else,
    so a preferred surname beside the registrar's found it taken and
    stopped masking with a VaultError. It gets a fresh one instead --
    not the registrar surname's fake, and not anybody else's.
    """
    vault = Vault(course="Test")
    maskcourse.learn(vault, os.path.join(folder, "roster.toml"))
    person = [p for p in vault.people
              if p.real["last"] == "Vanterpool Reyes"][0]
    mine = person.strings["Vanterpool"]
    assert mine != person.strings["Vanterpool Reyes"]
    others = {p.fake["last"] for p in vault.people if p is not person}
    assert mine not in others
    assert "Vanterpool" not in mine and "Reyes" not in mine


def test_no_fake_stands_for_two_people_whatever_the_seed(home, folder):
    """The test above passed or failed with the vault's random seed: one
    vault in forty drew a later student the surname already standing in
    for an earlier one's preferred surname, so unmasking had one string
    for two real values (2026-11-28). Fixed seeds, so it cannot pass by
    luck; seeds 48, 120 and 125 were among those that failed."""
    for seed in range(200):
        vault = Vault(course="Test", seed=seed)
        maskcourse.learn(vault, os.path.join(folder, "roster.toml"))
        owner = {}
        for person in vault.people:
            fakes = set(person.strings.values()) | {
                person.fake[f] for f in ("first", "last") if person.fake.get(f)}
            for fake in fakes:
                low = fake.lower()
                if len(low.strip()) < 2:
                    continue        # every middle initial is "X" on purpose
                assert owner.setdefault(low, person.tag) == person.tag, \
                    f"seed {seed}: one pseudonym for two people"


# ----------------------------------------------------------- the twin --

def test_nothing_real_survives_anywhere(home, folder, tmp_path):
    out = str(tmp_path / "twin")
    vault = Vault(course="Test")
    maskcourse.mask_course(folder, out, vault)

    text = every_text(out)
    assert vault.leaks(text) == []
    for value in REAL:
        assert value not in text, f"{value!r} survived"


def test_secrets_and_scans_are_never_copied(home, folder, tmp_path):
    out = str(tmp_path / "twin")
    vault = Vault(course="Test")
    report = maskcourse.mask_course(folder, out, vault)

    assert not os.path.exists(os.path.join(out, "secrets"))
    assert not os.path.exists(os.path.join(out, "scans"))
    skipped = dict(report.skipped)
    assert "credentials" in skipped["secrets/"]
    assert "handwriting" in skipped["scans/"]


def test_an_unrecognised_file_is_skipped_not_copied(home, folder, tmp_path):
    """`.rtf` is not a type this masks, and it holds a first name."""
    out = str(tmp_path / "twin")
    vault = Vault(course="Test")
    report = maskcourse.mask_course(folder, out, vault)

    assert not os.path.exists(os.path.join(out, "notes.rtf"))
    assert any(name == "notes.rtf" for name, _ in report.skipped)


def test_the_record_database_is_masked(home, folder, tmp_path):
    out = str(tmp_path / "twin")
    vault = Vault(course="Test")
    maskcourse.mask_course(folder, out, vault)

    with sqlite3.connect(os.path.join(out, "record.db")) as db:
        rows = db.execute("SELECT sid, name, section FROM printed").fetchall()
    assert len(rows) == 2
    for sid, name, section in rows:
        assert sid not in ("806000111", "806000222")
        assert "Okonkwo" not in name and "Vanterpool" not in name
        assert section in ("820", "830"), "a section was masked away"


def test_nothing_real_is_in_the_database_file_s_bytes(home, folder, tmp_path):
    """RV-4 of the 2026-11-16 review.

    The twin was a copy of `record.db` with its text cells updated in
    place. SQLite does not scrub the space an update leaves behind, so
    real names and ids were still in the file -- readable by anybody
    running `strings` on it -- while the logical dump, which is what the
    check read, held none of them.

    Thirty papers a student, because slack only appears when an updated
    row no longer fits where it was and moves; two rows rarely do.
    """
    skills = [(f"S{n:02d}", 400 + n) for n in range(30)]
    record.write_run(
        os.path.join(folder, "record.db"), run_id="second",
        title="Checkpoint", date="2026-10-08", built="2026-10-08T09:00:00",
        seed=2, output="/out/2", run_no=2,
        handouts=[{"sid": "806000111", "name": "Marguerite Vanterpool Reyes",
                   "section": "820", "version": "A", "papers": skills},
                  {"sid": "806000222", "name": "Chidi Okonkwo",
                   "section": "830", "version": "B", "papers": skills},
                  {"sid": "806000333", "name": "Benedict Fairweather",
                   "section": "820", "version": "A", "papers": skills}])
    out = str(tmp_path / "twin")
    maskcourse.mask_course(folder, out, Vault(course="Test", seed=1))
    raw = open(os.path.join(out, "record.db"), "rb").read()
    found = [value for value in REAL if value.encode("utf-8") in raw]
    assert found == []


def test_the_check_reads_the_bytes_too(home, folder, tmp_path, monkeypatch):
    """The second half: if a database twin ever does carry a real value
    in its bytes, the check must refuse it, not read past it."""
    real_mask = maskcourse.mask_database

    def leaky(source, destination, vault):
        # A properly masked twin, and then a real surname in its bytes
        # where no stored value accounts for it -- which is what free
        # space left by an in-place update looked like.
        hits = real_mask(source, destination, vault)
        with open(destination, "ab") as f:
            f.write(b"\0" * 64 + "Okonkwo".encode("utf-8") + b"\0" * 64)
        return hits
    monkeypatch.setattr(maskcourse, "mask_database", leaky)
    with pytest.raises(CourseMaskError, match="record.db"):
        maskcourse.mask_course(folder, str(tmp_path / "twin"),
                               Vault(course="Test"))


def test_the_database_twin_keeps_its_schema(home, folder, tmp_path):
    """Built fresh rather than copied, so the shape has to be carried
    across on purpose: every table, index and trigger."""
    out = str(tmp_path / "twin")
    maskcourse.mask_course(folder, out, Vault(course="Test"))

    def shape(path):
        with sqlite3.connect(path) as db:
            return sorted(db.execute(
                "SELECT type, name, sql FROM sqlite_master "
                "WHERE name NOT LIKE 'sqlite_%'").fetchall())
    assert shape(os.path.join(out, "record.db")) == shape(
        os.path.join(folder, "record.db"))
    with sqlite3.connect(os.path.join(out, "record.db")) as db:
        assert db.execute("SELECT COUNT(*) FROM printed").fetchone()[0] == 2
        assert db.execute("SELECT run_no FROM run").fetchone()[0] == 1


def test_the_database_masking_is_schema_agnostic(home, folder, tmp_path):
    """A table nobody listed still gets masked.

    The alternative was naming `printed.name`, `printed.sid`,
    `attempt.sid` and `scan_page.sid` -- a list that goes stale the next
    time the schema grows, silently.
    """
    db_path = os.path.join(folder, "record.db")
    with sqlite3.connect(db_path) as db:
        db.execute("CREATE TABLE note (note_id INTEGER PRIMARY KEY, "
                   "who TEXT, body TEXT)")
        db.execute("INSERT INTO note (who, body) VALUES (?, ?)",
                   ("Chidi Okonkwo", "spoke to Marguerite about the retake"))
        db.commit()

    out = str(tmp_path / "twin")
    vault = Vault(course="Test")
    maskcourse.mask_course(folder, out, vault)

    with sqlite3.connect(os.path.join(out, "record.db")) as db:
        who, body = db.execute("SELECT who, body FROM note").fetchone()
    assert "Okonkwo" not in who
    assert "Marguerite" not in body
    assert "about the retake" in body, "the prose around the name was lost"


def test_a_preferred_name_gets_a_different_fake(home, folder):
    """Two real spellings of one student must not share one pseudonym.

    `name = "Chidi Okonkwo"` and the preferred "Chi Okonkwo" (then a
    `preferred` key, now `pref_first = "Chi"`) both
    rendered to the same fake name at first, because the fake given name
    does not depend on which real spelling was asked for. Unmasking then
    had to guess and put the roster spelling where the file said the
    preferred one.
    """
    vault = Vault(course="Test")
    maskcourse.learn(vault, os.path.join(folder, "roster.toml"))
    person = [p for p in vault.people if p.real["last"] == "Okonkwo"][0]
    assert person.strings["Chidi Okonkwo"] != person.strings["Chi Okonkwo"]

    # And the shortening is still visible as a shortening.
    long_one = person.strings["Chidi Okonkwo"].split()[0]
    short_one = person.strings["Chi Okonkwo"].split()[0]
    assert len(short_one) < len(long_one)
    assert long_one.startswith(short_one)


def test_the_real_to_fake_map_is_injective_for_every_person(home, folder):
    """The invariant behind unmasking, asserted rather than assumed.

    If one person's two real values share a pseudonym, unmasking cannot
    tell which was meant. Nothing checked this until it broke.
    """
    vault = Vault(course="Test")
    maskcourse.learn(vault, os.path.join(folder, "roster.toml"))
    for person in vault.people:
        fakes = list(person.strings.values())
        assert len(fakes) == len(set(fakes)), (
            f"{person.tag} has two real values sharing one pseudonym")


def test_the_twin_unmasks_back_to_the_original_roster(home, folder, tmp_path):
    out = str(tmp_path / "twin")
    vault = Vault(course="Test")
    maskcourse.mask_course(folder, out, vault)

    masked = read(os.path.join(out, "roster.toml"))
    back, hits = vault.unmask_text(masked)
    assert hits > 0
    assert back == read(os.path.join(folder, "roster.toml"))


@pytest.mark.parametrize("ending", ["\n", "\r\n"])
def test_line_endings_survive_the_round_trip(home, folder, tmp_path, ending):
    """Byte for byte, both ways.

    This was wrong, and quietly: reading with universal newlines turned
    a CRLF file into LF and the write emitted LF, so the twin differed
    from the original on every line. A diff between a twin and the file
    it came from was then worthless -- which is most of what a twin is
    for. The earlier test compared strings read back through universal
    newlines, so it could not see this at all.
    """
    import re
    from checkit_printit import mask as mask_mod

    source = os.path.join(folder, "roster.toml")
    body = re.sub(r"\r?\n", ending, ROSTER)
    with open(source, "w", encoding="utf-8", newline="") as f:
        f.write(body)

    out = str(tmp_path / "twin")
    vault = Vault(course="Test")
    maskcourse.mask_course(folder, out, vault)

    twin = os.path.join(out, "roster.toml")
    with open(twin, "rb") as f:
        raw = f.read()
    assert raw.count(ending.encode()) == body.count(ending)
    if ending == "\r\n":
        assert raw.count(b"\n") == raw.count(b"\r\n"), "a bare LF crept in"

    back = str(tmp_path / "back.toml")
    mask_mod.unmask_file(twin, back, vault)
    assert mask_mod.unmask_bytes_identical(source, back)


@pytest.mark.parametrize("seed", [1, 133, 2026])
def test_no_pseudonym_is_invented_that_the_folder_already_holds(
        home, folder, tmp_path, seed):
    """A pseudonym that is already ordinary text in a file unmasks wrongly.

    The test above failed about one run in seventy-five: a preferred
    name `Chi` was given the pseudonym `Ad`, the roster holds `skills =
    ["AD"]`, and unmasking -- which matches without case -- turned the
    skill code into the student's real name (2026-11-27).

    Waiting for an unlucky draw makes a flaky test, so this makes every
    draw unlucky: a dry run finds what this seed would invent, those
    exact strings are written into the roster as a comment, and then the
    real run has to invent something else. Before `Vault.carry` it
    invented the same ones -- a comment changes nothing a roster load
    sees -- and the twin unmasked wrongly on every seed.
    """
    from checkit_printit import mask as mask_mod

    source = os.path.join(folder, "roster.toml")
    dry = Vault(course="Test", seed=seed)
    maskcourse.learn(dry, source)
    # Names and domains only. An id or an address that is no longer
    # anybody's pseudonym is refused by the residue check, rightly, and
    # that is a different test.
    trap = "# " + "; ".join(fake for fake, _ in dry.pairs()
                            if "@" not in fake
                            and not any(c.isdigit() for c in fake)) + "\n"
    # The trap is armed: the dry run's own vault would unmask it.
    assert dry.unmask_text(trap)[0] != trap
    with open(source, "a", encoding="utf-8", newline="") as f:
        f.write(trap)

    out = str(tmp_path / "twin")
    vault = Vault(course="Test", seed=seed)
    maskcourse.mask_course(folder, out, vault)
    back = str(tmp_path / "back.toml")
    mask_mod.unmask_file(os.path.join(out, "roster.toml"), back, vault)
    assert mask_mod.unmask_bytes_identical(source, back)


def test_a_twin_that_would_unmask_wrongly_is_refused(home, folder, tmp_path):
    """And a vault that already holds such a pseudonym is refused.

    `carry` steers only what is invented now. A course's own vault is
    mostly filled by `privacy`, which never sees the folder's other
    files, so its pseudonyms can already collide -- and then the check
    of the round trip is all there is.
    """
    vault = Vault(course="Test", seed=1)
    maskcourse.learn(vault, os.path.join(folder, "roster.toml"))
    fake = [p for p in vault.people
            if p.real["last"] == "Okonkwo"][0].fake["last"]
    write(os.path.join(folder, "notes.txt"),
          f"Room 4\nAsk the {fake} family about the key\n")

    out = str(tmp_path / "twin")
    with pytest.raises(CourseMaskError,
                       match="already occurs as ordinary text") as caught:
        maskcourse.mask_course(folder, out, vault)
    message = str(caught.value)
    assert "notes.txt" in message and "line(s) 2" in message
    assert fake not in message and "Okonkwo" not in message
    assert not os.path.exists(out)


def test_a_database_twin_that_would_unmask_wrongly_is_refused(
        home, folder, tmp_path):
    """The same check, for a database: cell by cell as it is written."""
    vault = Vault(course="Test", seed=1)
    maskcourse.learn(vault, os.path.join(folder, "roster.toml"))
    fake = [p for p in vault.people
            if p.real["last"] == "Okonkwo"][0].fake["last"]
    db = sqlite3.connect(os.path.join(folder, "record.db"))
    try:
        db.execute("CREATE TABLE remark (body TEXT)")
        db.execute("INSERT INTO remark VALUES (?)", (f"{fake} family",))
        db.commit()
    finally:
        db.close()

    out = str(tmp_path / "twin")
    with pytest.raises(CourseMaskError,
                       match="already occurs as ordinary text") as caught:
        maskcourse.mask_course(folder, out, vault)
    message = str(caught.value)
    assert "remark.body" in message
    assert fake not in message and "Okonkwo" not in message
    assert not os.path.exists(out)


# -------------------------------------------------------- the refusals --

def test_it_refuses_to_write_inside_the_course_folder(home, folder):
    vault = Vault(course="Test")
    with pytest.raises(CourseMaskError, match="inside the course folder"):
        maskcourse.mask_course(folder, os.path.join(folder, "twin"), vault)


def test_it_refuses_to_write_under_the_courses_root(home, folder):
    vault = Vault(course="Test")
    target = os.path.join(course_mod.default_root(), "Twin")
    with pytest.raises(CourseMaskError, match="where the courses live"):
        maskcourse.mask_course(folder, target, vault)


def test_it_refuses_a_folder_with_no_roster(home, tmp_path):
    bare = tmp_path / "bare"
    bare.mkdir()
    write(str(bare / "course.toml"), COURSE)
    vault = Vault(course="Test")
    with pytest.raises(CourseMaskError, match="no roster.toml"):
        maskcourse.mask_course(str(bare), str(tmp_path / "twin"), vault)


def test_it_refuses_a_destination_that_is_not_empty(home, folder, tmp_path):
    out = tmp_path / "twin"
    out.mkdir()
    write(str(out / "something"), "x")
    vault = Vault(course="Test")
    with pytest.raises(CourseMaskError, match="not empty"):
        maskcourse.mask_course(folder, str(out), vault)


# ------------------------------------------------------- the sniffer --

def test_a_stray_address_fails_and_the_output_is_removed(home, folder,
                                                         tmp_path):
    """An address the roster never carried cannot be substituted.

    Substitution only replaces what `learn` learned, so this is exactly
    the hole the sniffer exists to cover.
    """
    write(os.path.join(folder, "course.toml"),
          COURSE + '\ncontact = "a.lecturer@institute.edu"\n')
    out = str(tmp_path / "twin")
    vault = Vault(course="Test")
    with pytest.raises(CourseMaskError, match="address-shaped"):
        maskcourse.mask_course(folder, out, vault)
    assert not os.path.exists(out), "a half-masked folder was left behind"


def test_a_long_number_fails_until_it_is_allowed(home, folder, tmp_path):
    write(os.path.join(folder, "course.toml"),
          COURSE + "\nseed = 1234567890123\n")
    vault = Vault(course="Test")
    with pytest.raises(CourseMaskError, match="9\\+ digit"):
        maskcourse.mask_course(folder, str(tmp_path / "a"), vault)

    vault = Vault(course="Test")
    report = maskcourse.mask_course(folder, str(tmp_path / "b"), vault,
                                    allow_digits=True)
    assert os.path.isdir(report.out_path)


def test_a_twin_that_cannot_be_deleted_is_reported(home, folder, tmp_path,
                                                   monkeypatch):
    """The clean-up used `ignore_errors=True`, and that was a lie.

    A SQLite connection left open -- `with sqlite3.connect(...)` commits
    but does not close -- locked the file on Windows, the removal failed,
    and the call returned quietly, leaving a half-masked course folder
    on disk under a message saying it had been destroyed. The
    connections are closed now; this asserts the other half, that a
    removal which still fails is not swallowed.
    """
    write(os.path.join(folder, "course.toml"),
          COURSE + '\ncontact = "a.lecturer@institute.edu"\n')

    def refuse(path):
        raise OSError("in use by another process")

    monkeypatch.setattr(maskcourse.shutil, "rmtree", refuse)
    vault = Vault(course="Test")
    with pytest.raises(CourseMaskError, match="could not be deleted"):
        maskcourse.mask_course(folder, str(tmp_path / "twin"), vault)


def test_a_fake_id_does_not_trip_the_digit_sniffer(home, folder, tmp_path):
    """The pseudonyms are 9 and 10 digits long themselves."""
    out = str(tmp_path / "twin")
    vault = Vault(course="Test")
    maskcourse.mask_course(folder, out, vault)
    addresses, digits = maskcourse.residual(every_text(out), vault)
    assert addresses == []
    assert digits == []


def test_the_failure_names_files_and_lines_but_no_values(home, folder,
                                                         tmp_path):
    write(os.path.join(folder, "course.toml"),
          COURSE + '\ncontact = "a.lecturer@institute.edu"\n')
    vault = Vault(course="Test")
    with pytest.raises(CourseMaskError) as caught:
        maskcourse.mask_course(folder, str(tmp_path / "twin"), vault)
    message = str(caught.value)
    assert "course.toml" in message
    assert "line" in message
    assert "a.lecturer" not in message
    assert "institute.edu" not in message


# --------------------------------------------------------- masking text --

def test_prose_is_masked(home, folder, tmp_path):
    vault = Vault(course="Test")
    maskcourse.learn(vault, os.path.join(folder, "roster.toml"))
    source = str(tmp_path / "trace.txt")
    write(source, "KeyError: 'Chidi Okonkwo' while seating 806000222\n")
    out = str(tmp_path / "trace-masked.txt")
    hits = maskcourse.mask_text_file(source, out, vault)

    text = read(out)
    assert hits >= 2
    assert "Okonkwo" not in text
    assert "806000222" not in text
    assert text.startswith("KeyError: '")


def test_masking_text_is_case_insensitive(home, folder):
    """A roster lower-cases an address; a log may not."""
    vault = Vault(course="Test")
    maskcourse.learn(vault, os.path.join(folder, "roster.toml"))
    out, hits = vault.mask_text("sent to COKONKWO@INSTITUTE.EDU")
    assert hits >= 1
    assert "COKONKWO" not in out.upper().replace("EXAMPLE.ORG", "")


def test_masking_text_does_not_match_inside_a_longer_word(home, folder):
    vault = Vault(course="Test")
    maskcourse.learn(vault, os.path.join(folder, "roster.toml"))
    out, hits = vault.mask_text("the Okonkwonian conjecture")
    assert hits == 0
    assert out == "the Okonkwonian conjecture"


def test_the_longest_name_is_replaced_before_its_parts(home, folder):
    """`Vanterpool Reyes` must not be masked as `Reyes` twice over."""
    vault = Vault(course="Test")
    maskcourse.learn(vault, os.path.join(folder, "roster.toml"))
    person = [p for p in vault.people
              if p.real["last"] == "Vanterpool Reyes"][0]
    out, _ = vault.mask_text("seating Marguerite Vanterpool Reyes now")
    assert person.fake["last"] in out
    assert len(person.fake["last"].split()) == 2

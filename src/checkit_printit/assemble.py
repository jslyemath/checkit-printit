"""Turn a bank, a roster and a seating chart into a folder that compiles.

The output is the point. It must build with `pdflatex main.tex` and nothing
else -- no tool, no bank, no network -- so it can be archived, audited, and
fixed by hand the night before a quiz.
"""

import dataclasses
import os
import random
import re
import shutil

from . import manifest
from .compile import progress_mark
from . import roster as roster_mod
from . import seating as seating_mod
from . import spatext
from . import theme as theme_mod
from .bank import Bank, BankError
from .jinja import make_env

# Re-exported from theme.py, so a caller writing the file into a
# build folder does not need a second import to learn its name.
THEME_FILENAME = theme_mod.THEME_FILENAME
DESCRIPTIONS_FILENAME = "Skill Descriptions.tex"


class AssemblyError(Exception):
    pass


class FolderInUse(AssemblyError):
    """This folder already holds a different run.

    Its own class because the web app has to offer a way through --
    rename, or replace on purpose -- and catching the general
    `AssemblyError` to do that would also catch "no variant chosen".
    """

    def __init__(self, message, out_dir, was, now):
        super().__init__(message)
        self.out_dir = out_dir
        #: `{(sid, slug)}` for the run already recorded, and for the
        #: one that was about to replace it. The caller shows the
        #: difference; the message states the size of it.
        self.was = was
        self.now = now


@dataclasses.dataclass
class Handout:
    """One student's packet: who, and which version of which skills."""
    name: str
    section: str
    versions: list          # (slug, seed) in the order they print
    blank_name: bool = False

    #: Carried so the print record can attribute the paper without joining
    #: back on a name. Names change and repeat; ids do not.
    sid: str = ""

    #: The letter this packet was dealt, kept for the record.
    version: str = ""


def as_roster(people):
    """A `Roster`, whichever of the two shapes came in.

    Tests and older callers pass a plain list of students, which is
    why the filtering steps below were each written to tolerate one.
    Tolerating it per-call is how `only` came to be skippable: miss
    the guard on one site and that site quietly prints everybody.
    So it happens once, here, and every step after it has the whole
    interface. Anything that is not a list is returned untouched --
    a fake missing a method should raise, not be worked around.
    """
    if isinstance(people, (list, tuple)):
        return roster_mod.Roster(list(people))
    return people


def variant_for(publication, slug):
    """The variant chosen for one skill, or None if none was.

    A blank is not a choice. TOML has no way to say "unset" but leaving the
    key out, and the refusal below hands over a template with blanks in it,
    so `W5 = ""` arrives as a matter of course -- and reached
    `seeds_with_variant`, which answered that the bank has no variant named
    `''`. True, and no help at all.
    """
    return (publication.variants.get(slug) or "").strip() or None


def pins_for(publication, slug):
    """The seed pins that apply to one skill.

    A per-skill table wins; the flat form is the single-skill shorthand.
    Shared so the draw and `check_variants_chosen` cannot disagree about
    which papers were named outright and which were dealt.
    """
    return publication.skill_seeds.get(slug) or publication.seeds


def check_variants_chosen(bank, publication, handouts, extras):
    """Refuse a run that prints a dealt paper from an unchosen variant.

    `seeds_with_variant(slug, None)` returns the whole printable tier, so
    a skill with two variants and four letters deals roughly two of each.
    That is harmless where the variants are interchangeable and wrong
    here, because a variant is how far the course has got.

    The 2026-10-12 Extravaganza is why this exists. The instructor had
    set `W5 = "multiplication"` and `W7 = "terminating"` in the draft,
    the run was built by hand from a publication that carried neither,
    and ten students got a W5 with no multiplication on it. Nothing
    failed; `manifest.toml` recorded `variant = "no_multiplication"` and
    was not read.

    Scoped to papers that actually print and were actually drawn, so a
    replay (every seed pinned) and a skill nobody received both pass:
    asking for a choice that could not change a paper is noise, and a
    refusal nobody can act on gets worked around.
    """
    unchosen = {}
    for handout in list(handouts) + list(extras):
        for slug, seed in handout.versions:
            if slug in unchosen or variant_for(publication, slug):
                continue
            if seed in set(pins_for(publication, slug).values()):
                continue
            labels = bank.variant_labels(slug)
            if labels:
                unchosen[slug] = labels
    if not unchosen:
        return

    # Left blank rather than pre-filled with a suggestion. The first label
    # alphabetically is `no_terminating` for W7 and `multiplication` for W5,
    # so a filled-in template would be right by luck half the time and
    # pasted without reading all of it.
    width = max(len(slug) for slug in unchosen)
    table = "\n".join(
        f'{slug:<{width}} = ""    # {", ".join(labels)}'
        for slug, labels in sorted(unchosen.items()))
    raise AssemblyError(
        f"{len(unchosen)} skill(s) in this run have variants and none was "
        f"chosen, so every version letter would draw at random from all of "
        f"them -- half the papers at the wrong level, silently. Fill in the "
        f"one the course has reached; a blank is not a choice:\n\n"
        f"[variants]\n" + table)


def choose_seeds(bank, versions, publication, rng, needed=None):
    """One seed per (version, skill).

    A version letter means "everyone holding this letter gets the same paper",
    so the seed is chosen per letter and reused across every student holding it.
    That is what makes two neighbours differ and two rows apart match.

    `[seeds.<skill>]` pins a letter for one skill, which is how a single paper
    is forced onto a chosen version. Reproducing a whole run is a different
    job: that belongs to the run seed, not to a table of pins one per skill.

    Within one skill the letters draw *without replacement*, so two versions
    are never the same paper. Drawing each independently looked fine and was
    not: with ten versions out of six hundred printable seeds, about one run in
    fourteen handed two letters the same exercise -- and a report of "10
    versions" while two neighbours hold identical sheets is the one failure
    versioning exists to prevent.

    **Every skill in the bank is drawn, in bank order, whatever this run
    prints** -- that is what lets a run seed deal the same papers again.
    `needed` is the skills this run actually prints; a skill outside it
    that *cannot* be drawn (never generated, too few printable seeds, a
    variant that no longer exists) is skipped rather than refusing the
    run. It used to refuse, so a half-written outcome added to bank.xml
    stopped all printing until it was generated (RV-13, 2026-11-16).
    Nothing is drawn for a skipped skill, and every run that ever
    succeeded had none, so no past run seed deals differently. `None`
    means every skill is needed.
    """
    chosen = {}
    for slug in publication_skills(publication, bank):
        try:
            wanted = variant_for(publication, slug)
            available = bank.seeds_with_variant(slug, wanted)
            pins = pins_for(publication, slug)

            pinned = {}
            for version in versions:
                seed = pins.get(version)
                if seed is None:
                    continue
                if seed not in available:
                    raise AssemblyError(
                        f"version {version} is pinned to seed {seed}, but "
                        f"{slug} has no printable version at that seed"
                        + (f" with variant {wanted!r}" if wanted else "")
                        + (f". Printable seeds start at {available[0]}."
                           if available else "."))
                pinned[version] = seed

            free = [v for v in versions if v not in pinned]
            # A pinned seed is out of the pool, so an unpinned letter
            # cannot accidentally reproduce it.
            pool = [s for s in available if s not in set(pinned.values())]
            if len(pool) < len(free):
                raise AssemblyError(
                    f"{slug} has {len(pool)} printable version(s) left to "
                    f"draw from"
                    + (f" with variant {wanted!r}" if wanted else "")
                    + f", but {len(free)} version letter(s) need a distinct "
                    "one. Generate more seeds, or ask for fewer versions in "
                    "seating.toml.")
        except (BankError, AssemblyError):
            # Raised before anything is drawn, so skipping consumes
            # nothing from `rng` and the skills after it draw as before.
            if needed is None or slug in needed:
                raise
            continue
        drawn = rng.sample(pool, len(free))

        for version in versions:
            chosen[(version, slug)] = (
                pinned[version] if version in pinned else drawn[free.index(version)]
            )
    return chosen


def publication_skills(publication, bank):
    """Every skill this run could need, so seeds are chosen once."""
    return bank.slugs()


def in_bank_order(papers, order):
    """A paper's (skill, seed) pairs in the order of bank.xml (DESIGN 28).

    `order` is the bank's slugs, `Bank.slugs()`. Every skill that reaches
    here has a seed, so it is in the bank; one missing from `order` means
    the caller passed the wrong list, and is refused rather than put last.
    The sort is stable, so pairs of one skill keep the order they came in.
    """
    rank = {slug: i for i, slug in enumerate(order)}
    stray = sorted({slug for slug, _ in papers if slug not in rank})
    if stray:
        raise AssemblyError(
            f"{', '.join(stray)} is on a paper but not in the bank's order "
            f"({', '.join(order) or 'empty'}), so the paper cannot be put "
            f"in bank order.")
    return sorted(papers, key=lambda p: rank[p[0]])


def build_handouts(roster, chart, publication, seeds, *, order):
    """Students in seating order, each with their versions resolved.

    `order` is the bank's slugs: each student's skills print in it, not in
    the order they were collected (DESIGN 28). Required, so a caller
    cannot leave it out and get the old order.

    Dropped students are not students in a run. `assemble` filters them
    too, and this is the deliberate second copy: this is the function
    that decides what prints, and it is public and called directly by
    tests and by anything added later. The usual "is there a second
    copy?" rule yields here, because the cost of the two disagreeing is
    a paper in a departed student's hands.
    """
    roster = as_roster(roster).live()
    # And then only the students this run is for. The deliberate
    # second copy, for the same reason `live()` is doubled: this is
    # the function that decides what prints, and it is public.
    if publication.only_students is not None:
        roster, _ = roster.only(publication.only_students)
    ordered, unseated = chart.order(roster) if chart else (list(roster), [])
    handouts = []
    pinned = publication.student_versions or {}
    count = getattr(publication, "version_count", 0)
    for student in ordered + unseated:
        # A student with no skills on this run gets no paper, and is not a
        # handout: not every student needs a skill for a print job (his
        # point, 2026-11-27). The theme would print nothing for them
        # anyway; leaving them out keeps the record and the count honest.
        if not student.skills:
            continue
        version = wrapped(student.version or (chart.versions[0] if chart
                                              else "A"), chart, count)
        # A version set for this run wins over the seat's. The collision
        # check still runs afterwards, so moving someone onto their
        # neighbour's version is reported rather than silently printed.
        for key in roster_mod.keys_of(student):
            if key in pinned:
                version = pinned[key]
                break
        versions = []
        for slug in student.skills:
            seed = seeds.get((version, slug))
            if seed is None:
                # Two very different faults reach here, and saying the wrong
                # one sends the instructor to the bank when the problem is a
                # pin. Measured: a student pinned to an undrawn letter was
                # reported as asking for a skill that is in the bank.
                drawn = {v for v, _ in seeds}
                if version not in drawn:
                    raise AssemblyError(
                        f"{student.display} is pinned to version {version!r}, "
                        f"which this run drew no papers for (it has "
                        f"{', '.join(sorted(drawn)) or 'none'})."
                    )
                raise AssemblyError(
                    f"{student.display} asked for {slug!r}, which is "
                    f"not in the bank."
                )
            versions.append((slug, seed))
        versions = in_bank_order(versions, order)
        handouts.append(Handout(
            sid=student.sid,
            version=version,
            # What prints. `sid` above is what identifies; see
            # `Student.display`.
            name=student.display,
            section=student.section,
            versions=versions,
            blank_name=not publication.names,
        ))
    return handouts, unseated


def wrapped(letter, chart, count):
    """A seat's letter in a run using `count` of the chart's versions.

    His ruling (DESIGN 23, 2026-11-27): below the chart's count, the
    letters past it wrap -- A B C D with 2 is A B A B. Above it, or at 0,
    the seat's letter stands; letters past the chart's only ever come
    from moving a student by hand. Neighbours who now share a letter are
    reported by `printed_collisions`, which reads what was printed.
    """
    versions = list(chart.versions) if chart else []
    if not count or count >= len(versions) or letter not in versions:
        return letter
    return versions[versions.index(letter) % count]


def build_spares(publication, seeds, versions, rng, *, order):
    """`[[spare]]`: unnamed papers, each made by the student rule, and
    stacked in the bank's `order` like a student's (DESIGN 28).

    A spare with no skills of its own is a student who did not answer, so
    it gets the no-choice default; then Add for everyone, less its own
    exclusions -- `roster.paper_skills`, the same function as a student's.

    A spare with no version is drawn: one shuffle for all of them, cycled,
    so three drawn spares are three different papers where the run has
    three versions -- what `[[extras]]` always did.
    """
    drawn = list(versions)
    rng.shuffle(drawn)
    out, n_drawn = [], 0
    for n, spare in enumerate(publication.spares, 1):
        skills = roster_mod.paper_skills(
            spare.skills, publication.default_when_missing,
            publication.append_for_everyone, spare.exclude,
            publication.simply_print)
        if not skills:
            raise AssemblyError(
                f"spare {n} has no skills: none of its own, no no-choice "
                f"default, and nothing added for everyone. Give it a skill "
                f"or remove it.")
        version = spare.version
        if not version:
            version = drawn[n_drawn % len(drawn)]
            n_drawn += 1
        papers = []
        for slug in skills:
            seed = seeds.get((version, slug))
            if seed is None:
                raise AssemblyError(
                    f"spare {n} asks for {slug!r}, which is not in the bank."
                    if any(v == version for v, _ in seeds) else
                    f"spare {n} is version {version!r}, which this run drew "
                    f"no papers for.")
            papers.append((slug, seed))
        out.append(Handout(name="", section="",
                           versions=in_bank_order(papers, order),
                           blank_name=True, version=version))
    return out


def spare_skills(publication):
    """Every skill a spare could put on paper, for the draw to cover."""
    out = set()
    for spare in getattr(publication, "spares", ()):
        out |= set(roster_mod.paper_skills(
            spare.skills, publication.default_when_missing,
            publication.append_for_everyone, spare.exclude,
            publication.simply_print))
    return out


def build_extras(publication, seeds, versions, rng):
    """Spare copies, appended at the end with a blank name line.

    The `[[extras]]` of a run written before `[[spare]]`, kept so it
    replays as it built.

    Versions are shuffled among those available rather than cycled, so three
    extras of one skill are three different papers where possible.
    """
    extras = []
    for extra in publication.extras:
        pool = list(versions)
        rng.shuffle(pool)
        for i in range(extra.copies):
            version = pool[i % len(pool)]
            seed = seeds.get((version, extra.skill))
            if seed is None:
                raise AssemblyError(
                    f"extras ask for {extra.skill!r}, which is not in the bank."
                )
            extras.append(Handout(
                name="", section="", versions=[(extra.skill, seed)], blank_name=True,
            ))
    return extras


#: Each LaTeX special character, and what prints it as itself. One pass,
#: so the braces a replacement adds are not themselves replaced.
_TEX_SPECIAL = {
    "\\": r"\textbackslash{}", "&": r"\&", "%": r"\%", "$": r"\$",
    "#": r"\#", "_": r"\_", "{": r"\{", "}": r"\}",
    "~": r"\textasciitilde{}", "^": r"\textasciicircum{}",
}


def tex_escape(text):
    """Plain text, made safe to put inside a LaTeX argument.

    `main.tex` and `Skill Descriptions.tex` are built with f-strings, and
    nothing escaped what went into them (RV-12, 2026-11-16): a `&` in a
    course title was a compile error, and a `%` silently swallowed the
    closing brace and the rest of its line. For text, not for LaTeX -- a
    value meant to carry markup must not come through here.
    """
    return "".join(_TEX_SPECIAL.get(ch, ch) for ch in str(text))


#: `Exercise.latex()` prefixes a block defining \stxKnowl and friends, and
#: ending with a rule of percent signs. We define those ourselves in main.tex,
#: pointed at the theme's answer machinery, so the per-file copy is dropped.
#: spatext's constant, not a second spelling of it (review, 2026-11-16).
_SPATEXT_PREAMBLE_END = spatext._PREAMBLE_END


def render_skill(bank, slug, seed, env):
    r"""One skill, one version, as a LaTeX file body.

    Two routes, and the first wins:

    1. `textemplate.tex` -- a LaTeX template using `\VAR{key}`. The escape
       hatch for layout no vocabulary would capture: true/false rows, blanks in
       a second column, figures with answers marked on them.
    2. Its SpaTeXt, rendered through `latex.xsl`. No second template to write,
       and the intended default for a new outcome.

    Either way the result is a skill file in the theme's own vocabulary --
    `\setvseed`, `\skillheader` -- so a generated file and a hand-written one
    are the same kind of thing.
    """
    template = bank.print_template(slug)
    if template is not None:
        # Fields carrying inline SpaTeXt go through latex.xsl first. Without
        # this a template pastes `<m>91</m>` into the document as those nine
        # characters, which is how a hieroglyph once reached pdflatex.
        data = spatext.render_fields(bank.data(slug, seed), slug)
        data["seed"] = seed
        return env.from_string(template).render(data)
    return render_from_spatext(bank, slug, seed)


def render_from_spatext(bank, slug, seed):
    """A skill file built from the outcome's SpaTeXt.

    Rendered here rather than read from `derived.json`, because that stops at
    BUNDLE_UNTIL and printable seeds start there. Rendering also means a
    stylesheet fix reaches print without regenerating the bank.
    """
    latex = bank.exercise(slug, seed).latex()
    if _SPATEXT_PREAMBLE_END in latex:
        latex = latex.split(_SPATEXT_PREAMBLE_END, 1)[1]
    return (
        f"\\setvseed{{{seed}}}\n"
        f"\\skillheader{{{slug}}}\n\n"
        + latex.strip() + "\n"
    )


def descriptions_tex(bank, slugs):
    """`Skill Descriptions.tex`, kept in step with bank.xml.

    The theme's `\\skillheader` looks a slug up in this dictionary. Generating it
    from the manifest is what keeps a printed header honest; a hand-authored
    bank writes the same file itself.
    """
    lines = ["% Generated from bank.xml. Do not edit -- edit the bank.", ""]
    for slug in slugs:
        desc = tex_escape(bank.description(slug).replace("\n", " "))
        # The optional argument is the box color, from the bank's <color_map>.
        # Omitting it left every printed skill in the theme's default blue,
        # which is not what a bank declaring a color map is asking for.
        color = bank.color(slug)
        prefix = f"\\setskilldesc[{color}]" if color else "\\setskilldesc"
        lines.append(f"{prefix}{{{slug}}}{{{desc}}}")
    return "\n".join(lines) + "\n"


def main_tex(publication, handouts, extras, keys, load_helpers=False,
             run_id=None):
    r"""The document that pulls the skill files together.

    `run_id` is the number the print record gave this run, and it is
    what the footer code carries. **Not the draw seed**: a replay
    carries the replayed run's seed on purpose, so two runs routinely
    share one and a seed cannot say which run a sheet came from.

    None means there is no record to key into -- no course, or
    `--no-record` -- and then `\setrunid` is not written at all. The
    theme takes that as "this is not a printit run": no page index,
    no footer code, and none of the per-page work that goes with
    them. A code naming a run that was never recorded would be worse
    than no code, because it looks readable.
    """
    out = [
        r"\documentclass[12pt,twoside]{article}",
        r"\usepackage[utf8]{inputenc}",
        r"\usepackage{printit}",
        # The bank's own macros, after the theme so they may build on it.
        *([r"\usepackage{bank_helpers}"] if load_helpers else []),
        "",
        "% Skills rendered from SpaTeXt arrive wrapped in these.",
        "%",
        "% stxOuttro uses \\color inside a group rather than the theme's",
        "% \\ans, which wraps its argument in \\textcolor -- and \\textcolor is not",
        "% long, so an answer ending in a blank line ends the paragraph before",
        "% the command completes. Rendered outtros routinely do.",
        "%",
        "% \\providecommand throughout, so a theme defining these wins.",
        r"\providecommand{\stxKnowl}[1]{#1}",
        r"\providecommand{\stxTitle}[1]{#1}",
        r"\providecommand{\stxOuttro}[1]{\ifanstoggle{\color{scCOLOR}#1}\fi}",
        "",
        "% A theme old enough not to have heard of paper kinds still has to",
        "% compile. The bank's copy of printit.sty is only replaced by",
        "% `install --force`, so the instructor's next build may well be",
        "% running one -- and \\providecommand loses to a real definition,",
        "% so this is a no-op wherever the theme is current.",
        "%",
        "% What an old theme costs is the page index, which Scans reports",
        "% when it is asked to read the run. That is a better place to find",
        "% out than halfway through a print job.",
        r"\providecommand{\setkind}[1]{}",
        "",
        # Escaped, all four, and the name and section below (RV-12).
        f"\\acadclass{{{tex_escape(publication.course)}}}",
        f"\\date{{{tex_escape(publication.semester)}}}",
        f"\\author{{{tex_escape(publication.professor)}}}",
        # `printed_title`, not `full_title`: m/d on the page,
        # ISO in the folder name and the print record.
        f"\\title{{{tex_escape(publication.printed_title)}}}",
        "",
        r"\begin{document}",
        "",
        # Design 14.5/14.12. The one line that tells the theme this
        # is a printit run. Left out when there is no record to key
        # into, which switches the whole mechanism off -- see the
        # docstring.
        *([f"\\setrunid{{{int(run_id)}}}"] if run_id is not None else []),
        # Stated only when off. The theme defaults both on, so a run
        # that wants them writes nothing -- and an older theme that
        # has never heard of these still compiles a document from a
        # newer printit, which it would not if the document switched
        # them on explicitly.
        *([] if publication.ids else [r"\cipidfalse"]),
        *([] if publication.codes else [r"\cipcodeonfalse"]),
        "",
        "% ---- student copies",
    ]

    def emit(handout, kind):
        name = ("Blank" if handout.blank_name or not handout.name
                else tex_escape(handout.name))
        out.append(f"\\setname{{{name}}}")
        section = tex_escape(handout.section) if handout.section else "Blank"
        out.append(f"\\setsect{{{section}}}")
        # The id is NOT escaped: the theme writes it verbatim into the
        # page index, which Scans reads back, and it is digits.
        # Empty on a run that prints no names, and on a spare: the
        # header then draws empty boxes to write an id into, which is
        # the only thing that lets an unnamed paper be graded.
        sid = "" if handout.blank_name else (handout.sid or "")
        out.append(f"\\setsid{{{sid}}}")
        # Goes into the page index, which is how a scanned stack tells
        # a student's paper from a spare or a key. Nothing on the page
        # itself distinguishes them, and the three are graded
        # differently: a key must never become an attempt, and a spare
        # belongs to nobody until somebody writes an id on it.
        out.append(f"\\setkind{{{kind}}}")
        for slug, seed in handout.versions:
            out.append(f"\\skillpage{{{slug}/{slug} v{seed}}}")
            # A spare is one-sided (DESIGN 40): each of its skills on a
            # sheet of its own, with nothing on the back, so each can go
            # to whoever turns up. Two-sided, a second skill was on the
            # back of the first, and two name-and-id boxes on one sheet.
            if kind == "spare":
                out.append(r"\preparefornextstudent")
        if kind != "spare":
            out.append(r"\preparefornextstudent")
        out.append("")

    for handout in handouts:
        emit(handout, "student")

    if extras:
        out.append("% ---- extras")
        for handout in extras:
            emit(handout, "spare")

    if keys:
        out.append("% ---- answer keys")
        out.append(r"\setboolean{anstoggle}{true}")
        out.append(r"\setname{Key}")
        out.append(r"\setsect{Blank}")
        out.append(r"\setsid{}")
        out.append(r"\setkind{key}")
        for _ in range(keys["copies"]):
            for slug, seed in keys["versions"]:
                out.append(f"\\skillpage{{{slug}/{slug} v{seed}}}")
            out.append(r"\preparefornextstudent")
        out.append("")

    out.append(r"\end{document}")
    return "\n".join(_with_marks(out)) + "\n"


def _with_marks(lines):
    """A mark before every skill page, numbered through the document,
    so the app can say how far pdflatex has got (DESIGN 37.6). Added
    once the document is whole, since only then is the total known --
    the keys' copies are counted, not reckoned."""
    total = sum(1 for line in lines if line.startswith("\\skillpage{"))
    marked, n = [], 0
    for line in lines:
        if line.startswith("\\skillpage{"):
            n += 1
            marked.append(progress_mark(n, total))
        marked.append(line)
    return marked


def key_versions(handouts, extras, bank):
    """Every distinct version actually handed out, in bank order.

    Deduplicated, because printing one key per student would be a stack of
    duplicates; ordered by the bank so a key can be checked against a handout
    without hunting.
    """
    used = {v for h in list(handouts) + list(extras) for v in h.versions}
    # By seed first, then the one bank-order rule; the sort is stable, so
    # within a skill the seeds stay ascending.
    return in_bank_order(sorted(used, key=lambda v: v[1]), bank.slugs())


def check_flat_pins(publication, roster):
    """`[seeds]` names a letter but no skill, so it means every skill at once.

    Across more than one that is silently wrong: pinning A = 755 to reproduce
    one paper gives every other skill seed 755 as well, and the seeds are all
    printable, so nothing complains. Refuse it where it cannot mean what it
    says, and point at the per-skill form.
    """
    if not publication.seeds:
        return
    printed = {slug for student in roster for slug in student.skills}
    printed |= {extra.skill for extra in publication.extras}
    printed |= spare_skills(publication)
    if len(printed) > 1:
        letter, seed = next(iter(publication.seeds.items()))
        names = ", ".join(sorted(printed))
        raise AssemblyError(
            f"[seeds] pins a letter across every skill, so {letter} = {seed} "
            f"asks all {len(printed)} of {names} for seed {seed}. Write one "
            f"table per skill instead: [seeds.{sorted(printed)[0]}]"
        )


def check_dropped_are_unseated(roster, chart):
    """A dropped student must not still hold a seat.

    Printing works off the seating chart, so there is deliberately no filter
    at print time -- dropping a student empties their seat, and what you see
    in the chart is what comes out of the printer. That only holds if the two
    files agree, and hand-editing `dropped = true` without touching the chart
    would quietly put a paper in a departed student's hands. So it is checked
    rather than filtered: a filter would hide the divergence, a check names it.
    """
    if chart is None:
        return
    # Either spelling counts as seated, because `Chart.order` accepts
    # either. Checking only one would call a seat empty that still prints.
    seated = {seat.name for seat in chart}
    still = sorted(s.display for s in roster
                   if s.dropped and {s.name, s.display} & seated)
    if still:
        raise AssemblyError(
            f"{len(still)} student(s) marked dropped are still in the seating "
            f"chart: {', '.join(still)}. Dropping is meant to empty the seat "
            f"as well -- run `checkit-printit roster drop <name>`, or restore "
            f"them."
        )


def versions_for(chart, publication):
    """Every version letter this run needs seeds for.

    The chart's, plus any letter a per-run pin names -- which is how a
    version is added from the app. Without this the pin reaches
    `build_handouts`, finds no seed, and is reported as a skill missing
    from the bank.

    Appended rather than sorted in, because `versions[0]` is what an
    unseated student gets and reordering it would move them silently.

    Below the chart's count, only the first `version_count` of its
    letters (see `wrapped`) -- and still any letter a pin or a spare
    names, which is how a version is added by hand.
    """
    versions = list(chart.versions) if chart else ["A"]
    count = getattr(publication, "version_count", 0)
    if count and count < len(versions):
        versions = versions[:count]
    named = set((publication.student_versions or {}).values())
    named |= {s.version for s in getattr(publication, "spares", ())}
    for letter in sorted(named):
        if letter and letter not in versions:
            versions.append(letter)
    return versions


def papers_of(handouts):
    """`{(sid, slug)}` -- what a run hands to whom.

    The identity of a run, for the purpose of asking "is this the
    same run again, or a different one wearing its folder?". Seeds
    are deliberately not in it: redrawing the same papers for the
    same people is a rebuild, not a different run.
    """
    return {(h.sid, slug) for h in handouts for slug, _ in h.versions
            if h.sid}


def assemble(publication, roster, chart, out_dir, theme, rng=None,
             dry_run=False, run_seed=None, run_id=None, already=None):
    """Write a complete, compilable folder. Returns a short report."""
    rng = rng or random.Random()
    bank = Bank(publication.bank_path)
    # Order matters. `check_dropped_are_unseated` needs the *whole* roster,
    # because what it looks for is a dropped student who still holds a
    # seat -- filter first and it has nothing left to find.
    check_dropped_are_unseated(roster, chart)
    # Then out they go, for every step after this one. Dropping was only
    # ever enforced by emptying the seat, and `build_handouts` prints the
    # seated *plus* everyone unseated, so an emptied seat put the student
    # in the second group instead of removing them. On 2026-10-23 that
    # shipped a three-page packet, built from the previous week's
    # choices, for a student who had been dropped.
    roster = as_roster(roster).live()
    # Then down to the students this run is for, if it names any.
    # Before the pin check, so a pin for somebody not in the run is
    # not reported as a problem with the run.
    if publication.only_students is not None:
        roster, missing_students = roster.only(publication.only_students)
        if not len(roster):
            raise AssemblyError(
                "this run is set to print for particular students and none "
                "of them is in the roster"
                + (f" -- it names {', '.join(missing_students)}."
                   if missing_students else "."))
    check_flat_pins(publication, roster)
    missing = {}
    env_misses = set()
    env = make_env(missing=env_misses)

    versions = versions_for(chart, publication)
    # What this run prints, so a skill it does not print cannot refuse it
    # (RV-13). The draw itself still covers every skill -- see choose_seeds.
    needed = {slug for student in roster for slug in student.skills}
    needed |= {extra.skill for extra in publication.extras}
    needed |= spare_skills(publication)
    seeds = choose_seeds(bank, versions, publication, rng, needed=needed)

    order = bank.slugs()
    handouts, unseated = build_handouts(roster, chart, publication, seeds,
                                        order=order)
    # Old extras first, so a run written with them draws as it did; a run
    # has one or the other, since the app writes only `[[spare]]`. An
    # extra is one skill, so it has no order to keep.
    extras = build_extras(publication, seeds, versions, rng)
    if publication.spares:
        extras = extras + build_spares(publication, seeds, versions, rng,
                                       order=order)
    # Before the dry-run return, so a preview that passes and a build that
    # refuses is not a thing that can happen.
    check_variants_chosen(bank, publication, handouts, extras)

    # Before anything is written, and before the dry-run return, so a
    # preview warns about the same collision a build refuses.
    #
    # `already` is what the record says this folder produced, or None
    # when there is nothing to compare against. Equal sets mean the
    # same run built again, which is ordinary. Different sets mean a
    # second job has been given the first one's name, and going ahead
    # would destroy the only record of who held which paper.
    if already is not None:
        now = papers_of(handouts)
        if now != already:
            gone = len(already - now)
            raise FolderInUse(
                f"{out_dir} already holds a different run: "
                f"{len(already)} paper(s) for "
                f"{len({s for s, _ in already})} student(s), against "
                f"{len(now)} for {len({s for s, _ in now})} here. "
                f"Building would erase it"
                + (f", losing the only record of who held {gone} "
                   f"printed paper(s)." if gone else ".")
                + " Change the title or the date to give this run its "
                  "own folder, or replace that run on purpose.",
                out_dir, already, now)

    keys = None
    if publication.keys:
        keys = {"copies": publication.key_copies,
                "versions": key_versions(handouts, extras, bank)}

    written = set()
    if dry_run:
        # Everything the report needs is already decided; writing is all that
        # is left. Return before touching the filesystem -- a preview that
        # leaves a folder behind is a preview that lied.
        for handout in list(handouts) + list(extras):
            written.update(handout.versions)
        return _report_dict(handouts, extras, keys, written, unseated, chart,
                            seeds, {}, roster, publication)

    # -- write ------------------------------------------------------------
    os.makedirs(out_dir, exist_ok=True)
    # Skill files sit beside main.tex, one folder per slug, because the theme's
    # \skillpage does a plain \input relative to the main document. Putting
    # them under skills/ would need TEXINPUTS set, and the folder is supposed to
    # build with `pdflatex main.tex` and nothing else.
    skills_dir = out_dir

    for handout in list(handouts) + list(extras):
        for slug, seed in handout.versions:
            if (slug, seed) in written:
                continue
            before = set(env_misses)
            body = render_skill(bank, slug, seed, env)
            new = env_misses - before
            if new:
                missing.setdefault(slug, set()).update(new)
            d = os.path.join(skills_dir, slug)
            os.makedirs(d, exist_ok=True)
            with open(os.path.join(d, f"{slug} v{seed}.tex"), "w", encoding="utf-8") as f:
                f.write(body)
            written.add((slug, seed))

    with open(os.path.join(out_dir, THEME_FILENAME), "w", encoding="utf-8") as f:
        f.write(theme)

    # printit.sty requires this, so the folder does not compile without it.
    # Resolved here rather than passed in: it is a dependency of the theme, not
    # a second choice the caller makes.
    figures, _origin = theme_mod.figures_source(bank.path)
    with open(os.path.join(out_dir, theme_mod.FIGURES_FILENAME), "w",
              encoding="utf-8") as f:
        f.write(figures)

    helper = bank.helper_sty()
    if helper:
        with open(os.path.join(out_dir, "bank_helpers.sty"), "w", encoding="utf-8") as f:
            f.write(helper)

    slugs_used = sorted({slug for slug, _ in written})
    with open(os.path.join(out_dir, DESCRIPTIONS_FILENAME), "w", encoding="utf-8") as f:
        f.write(descriptions_tex(bank, slugs_used))

    with open(os.path.join(out_dir, "main.tex"), "w", encoding="utf-8") as f:
        f.write(main_tex(publication, handouts, extras, keys,
                         load_helpers=helper is not None,
                         run_id=run_id))

    _copy_assets(bank, out_dir, written)

    # Written last, so a folder only claims to be reproducible once it is
    # complete. A run with no seed recorded cannot be replayed, so the caller
    # has to supply one rather than have a default invented here.
    if run_seed is not None:
        manifest.write(out_dir, publication, run_seed, seeds, bank, slugs_used)

    return _report_dict(handouts, extras, keys, written, unseated, chart,
                        seeds, missing, roster, publication)


def printed_collisions(chart, roster, handouts):
    """Adjacent students who were actually handed the same version.

    `Chart.collisions` compares the letters in the chart, which is what the
    room was arranged for. `[versions]` moves one student for one run and
    leaves the chart alone, so the two disagree exactly when it matters: a
    build asking the chart reports no collisions while two neighbours hold
    the same questions. Measured on a real 48-student run -- the build said
    none, the compiled PDF had one.

    Returns `(seat, seat, version)`, so a caller can name the letter that
    was printed rather than the one the seat was assigned.
    """
    if chart is None:
        return []
    people = list(roster)
    index = seating_mod.index_by_name(people)
    by_sid = {h.sid: h.version for h in handouts if h.sid}
    by_name = {h.name: h.version for h in handouts}

    def printed(seat):
        hits = index.get(seat.name)
        if not hits or len(hits) > 1:
            return None            # unseated, or ambiguous and already refused
        student = people[hits[0]]
        if student.sid and student.sid in by_sid:
            return by_sid[student.sid]
        return by_name.get(student.display)

    # `Chart.neighbours` and not a walk down `chart.seats`: the seats
    # come back in the order the papers print, which crosses tables once
    # the stack does, and consecutive entries would then be two people
    # who cannot see each other. One definition of "beside", read twice.
    found = []
    for a, b in chart.neighbours():
        version = printed(a)
        if version is not None and version == printed(b):
            found.append((a, b, version))
    return found


def header_gaps(publication):
    """Header fields that will print as nothing.

    `\\date` and `\\author` take whatever the publication carries, so an
    unset one is a blank top-right corner on every page of the run. The
    course template creates both empty and there was nowhere to fill them
    in, so the first run built entirely in the web app printed without
    either and the only way to notice was to look at the paper.

    Reported, not refused: a course that genuinely wants no semester in
    the corner is allowed to have one.
    """
    gaps = []
    if not str(getattr(publication, "semester", "") or "").strip():
        gaps.append("semester")
    if not str(getattr(publication, "professor", "") or "").strip():
        gaps.append("instructor")
    return gaps


def _report_dict(handouts, extras, keys, written, unseated, chart, seeds,
                 missing, roster, publication):
    return {
        "students": len(handouts),
        "extras": len(extras),
        "skills": sorted({slug for slug, _ in written}),
        "versions": len(written),
        "keys": len(keys["versions"]) * keys["copies"] if keys else 0,
        "unseated": [s.display for s in unseated],
        # What was printed, not what the chart says. See
        # `printed_collisions`.
        "collisions": printed_collisions(chart, roster, handouts),
        "seeds": seeds,
        "missing_fields": {k: sorted(v) for k, v in sorted(missing.items())},
        # Which header fields will print blank. `\date` and `\author` take
        # whatever the publication carries, so an unset one is an empty
        # corner on every page and nothing says so -- which is how the
        # 2026-10-19 run shipped without a semester or an instructor.
        "header_gaps": header_gaps(publication),
        # Enough for the print record, which is written by the caller rather
        # than here: assemble does not know which course it is serving, and
        # a build that also wrote to a database would be two jobs in one.
        "handouts": [
            {"sid": h.sid, "name": h.name, "section": h.section,
             "version": h.version, "papers": list(h.versions)}
            for h in handouts
        ],
    }


#: How latex.xsl emits a figure: `\includegraphics{path}` for a bitmap,
#: `\input{path.tikz}` for a TikZ picture. Both take the path verbatim from the
#: template's `source` attribute, which is relative to the bank root.
_FIGURE_RE = re.compile(
    r"\\includegraphics\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}"
    r"|\\input\s*\{([^}]+\.tikz)\}"
)

#: `\includegraphics{x}` compiles when `x.png` exists, so a template may leave
#: the extension off. Try what LaTeX would try before calling a figure missing.
_FIGURE_EXTENSIONS = ("", ".png", ".pdf", ".jpg", ".jpeg")


def _copy_assets(bank, out_dir, written):
    """Copy every figure the written skill files actually reference.

    Scanning the files beats copying `assets/` wholesale twice over. The output
    folder stays small: mat-106's R1 holds 38 hand-drawn PNGs and one quiz needs
    two of them. And a reference the bank cannot satisfy is caught here, by
    name, rather than as a pdflatex log that says `using draft setting` and then
    fails a thousand lines further down.

    Copied rather than linked, because the folder has to survive the bank moving
    or the tool being uninstalled.
    """
    missing = {}
    for slug, seed in sorted(written):
        path = os.path.join(out_dir, slug, f"{slug} v{seed}.tex")
        with open(path, encoding="utf-8") as f:
            body = f.read()
        for match in _FIGURE_RE.finditer(body):
            ref = (match.group(1) or match.group(2)).strip()
            found = _resolve_figure(bank.path, ref)
            if found is None:
                missing.setdefault(ref, []).append(f"{slug} v{seed}")
                continue
            src, rel = found
            dst = os.path.join(out_dir, rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            if not os.path.exists(dst):
                shutil.copy2(src, dst)

    if missing:
        raise AssemblyError(
            "These figures are referenced but not in the bank:\n"
            + "\n".join(f"  {ref}  (used by {', '.join(where)})"
                        for ref, where in sorted(missing.items()))
            + f"\n\nLooked under {bank.path}. Fix the source path in the "
              "outcome's template, or generate the images, then build again."
        )


def _resolve_figure(bank_root, ref):
    """(file to copy, path relative to the bank root), or None if absent.

    A path leading outside the bank counts as absent: copying it would land the
    figure outside the output folder, and the folder has to stand alone.
    """
    if os.path.isabs(ref) or ref.startswith(".."):
        return None
    for ext in _FIGURE_EXTENSIONS:
        candidate = os.path.join(bank_root, ref + ext)
        if os.path.isfile(candidate):
            return candidate, ref + ext
    return None

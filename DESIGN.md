# checkit-printit — design record

**Moved here from `checkit/PRINT_TOOL_DESIGN.md` on 2026-11-17**, into the
repo it describes. Its history before that date is in the checkit repo's
git log. Section numbers are unchanged, so every "DESIGN 12.6" or
"PRINT_TOOL_DESIGN.md 12.6" in the code and the notes still finds its
section. What is still to do is not here: `../checkit/ROADMAP.md`.

**Status: stages 1-5 are built** (2026-09-20). Written 2026-09-01 from reading
`pdfgenerator.py`, `skillcheckpoints.sty`, `main_template.tex` and the 30
`textemplate.tex` files in mat-106, plus the requirements given in
conversation. Sections 1-11 are that original draft, still accurate except
where **section 12** revises them; 12 covers stages 6 and 7 and the GUI, and
is the current plan.

Companion to the "The print tool" sections of `CODEBASE_NOTES.md`, which this
supersedes where they disagree.

---

## 1. What it is

A separate installable package that turns a CheckIt bank plus a roster into a
printable PDF: many versions of many skills, distributed across students,
optionally with answer keys.

It is **not** CheckIt's built-in assessment builder, which produces one
anonymous assessment. This produces a class set.

Its own repo, depending on `checkit-dashboard`. Not in the platform (rosters
and Google OAuth are not platform concerns, and it would worsen upstream
merges) and not in a bank (there are two, and the pipeline is currently copied
between them by hand).

---

## 2. The constraint that shapes everything

**`skillcheckpoints.sty` is a working by-hand system, and must remain one.**

MAT 206's skills are currently hand-written `.tex` files using that package,
with no CheckIt involved at all. That is not a temporary state to be migrated
away from — it is a supported way to use the system, and it is why the package
looks the way it does.

Three consequences, and they decide the architecture:

1. **The unit of exchange is a skill `.tex` file**, not anything CheckIt-shaped.
   A hand-written skill file and a generated one must be indistinguishable to
   the assembler, so a single document can mix them.
2. **The `.sty` vocabulary is the interface.** `\skillheader`, `\tfleft`,
   `\fillinblank`, `\minicol`, `\ans`, `ansenv`, `\setvseed`, `\setname`,
   `\setsect` are a public API. The print tool *targets* them; it does not
   replace them.
3. **The `.sty` must not require CheckIt.** No generated file it depends on, no
   import path, no assumption that `bank.xml` exists.

An earlier draft in `CODEBASE_NOTES.md` proposed making `latex.xsl` emit
semantic `\stxKnowl` / `\stxTask` commands and having a theme redefine them.
**That is now the wrong direction.** It would create a second vocabulary that
hand-authors do not use, and split the system in two. The existing commands
already are the semantic layer.

---

## 3. Architecture

```
     BANK                              PRINT TOOL                    LATEX
┌──────────────┐            ┌────────────────────────────┐      ┌────────────┐
│ seeds.json   │──seeds──▶  │ render                     │      │            │
│ (400-999)    │            │   textemplate.tex + data   │──▶   │ skill .tex │
│              │            │   or SpaTeXt → .tex        │      │  per       │
│ bank.xml     │──slug,     │                            │      │  version   │
│              │  desc      │ assemble                   │      └─────┬──────┘
│ textemplate  │──layout──▶ │   roster × seating × skills│            │
│   .tex       │            │   keys, extras, ordering   │            ▼
│ bank_helpers │            │                            │      ┌────────────┐
│   .sty       │──macros──▶ │ emit                       │──▶   │ main .tex  │
└──────────────┘            │   one folder, recompilable │      │  + .sty    │
                            └────────────────────────────┘      └─────┬──────┘
     ROSTER                                                           │
┌──────────────┐                                                      ▼
│ names,       │──────────────────────▶                          ┌────────┐
│ selections,  │                                                 │  PDF   │
│ seating      │                                                 └────────┘
└──────────────┘
```

### Layers, and what each owns

| | owns | lives in |
|---|---|---|
| **bank** | what an exercise says; the macros its content needs | the bank repo |
| **skill `.tex`** | one version of one skill, laid out | generated, or hand-written |
| **theme (`.sty`)** | how everything looks | print tool default; a bank or course may replace it |
| **publication** | what *this run* wants | a file in the course repo |
| **roster** | who gets what, and in what order | Google Sheet today; local file always possible |

---

## 4. Inputs

### 4.1 Publication file

The settings that describe a run. Plain data, versioned with the course, no
code. TOML proposed.

```toml
[course]
name       = "MAT 106"
semester   = "Fall 2026"
professor  = "J. Slye"
title      = "Skill Checkpoint 4"
date       = "2026-09-15"

[bank]
path = "../mat-106-checkit"

[print]
keys          = true      # print answer keys at the end
key_copies    = 2
names         = true      # false prints a blank rule instead
double_sided  = true
seed_override = 0         # 0 = pick per the seating chart

[[extras]]
skill  = "W1"
copies = 3                # blank name line; versions shuffled if > 1
```

Replaces the named cells currently read from the sheet.

`PDF Location:` is genuinely used and should stay: "Default Folder" or a save
dialog. An earlier draft of this document said it was ignored; that was wrong —
it drives `filedialog.asksaveasfilename` at `pdfgenerator.py:165`.

`Include Names:` is dead *in Python*, but only because the Apps Script already
applied it, writing the literal `Blank` into the name column before the CSV is
exported. That is the split-brain problem in miniature: one setting, two
implementations, and the second one looks broken when read alone.
`Submission Cutoff:` is read and unused on both sides.

### 4.2 Roster

Who exists, what each student selected, and which section they are in.

**The tool's own format is structured data it defines** — TOML or JSON with real
fields:

```toml
[[student]]
name    = "Ada Lovelace"
email   = "kstellat@oswego.edu"
sid     = "806510955"
section = "800"
skills  = ["G2-E", "G4", "A2"]
```

**Getting Google responses into that shape is an import step, not the format.**
The current pipeline treats a CSV export *as* the data model: magic headers
(`Full Name:`, `Sec:`, `Var:`, `1:`) located by string-searching a grid, in a
format never intended for structured records. Reproducing that would be
inheriting the hack rather than replacing it.

Two importers, either of which writes the structured file:

- **Forms/Sheets API** — the eventual path, and the only reason Google is
  involved at all (university-controlled accounts, no good alternative for
  polling students).
- **A CSV import step** — map columns once, interactively, eyeball the result.
  Useful as a fallback when the API is down or scopes lapse.

Either way nothing downstream ever sees a magic header.

### 4.2b Skill selection modes

Three overrides, all in the current Apps Script, all wanted:

| mode | behaviour |
|---|---|
| **Simply Print** | everyone gets the same listed skills; responses ignored entirely |
| **No Submission? Default to…** | fallback skills for students who did not respond |
| **Append for Everyone** | these skills are added on top of whatever each student chose |

They compose: Append applies on top of both of the others.

#### Who the run is for (2026-10-26)

A fourth axis, deliberately **not** a fourth mode. The three above
answer "what does this student get". This one answers "is this
student in the run at all", and they compose.

The case that asked for it: print two skills for one student who
missed the session. With only the modes, that was either a class set
thrown away, or switching to Simply Print and retyping the list for
one person -- and Simply Print would then have been left in the draft
for the next run.

| | |
|---|---|
| in the app | a second segmented row, `Printing for: the whole class / just the ones I tick`, with a tick column that appears only in the second state |
| in the job file | `[selection] only_students`, absent for the class |
| on the command line | `--only KEY`, repeatable |

Three decisions worth keeping:

- **Switching it on ticks everybody.** The switch by itself never
  changes what prints; you then untick. The alternative -- switching
  on to an empty list -- makes the control's first click destructive.
- **Switching it off clears the list.** A list left from last week is
  one click away from printing a class set as a single sheet. Same
  argument as the draft's mode keys, and worse here, because the
  wrong answer is one paper instead of forty-three.
- **Empty is refused, absent is everybody.** Which is why the key is
  written even when empty: the mistake has to be visible in the file
  to be refusable.

Still to come: a shorthand for "only the students I list", typed
rather than ticked. The filter is the half that was needed first.

### 4.3 Seating chart

Currently a set of sheets (one per section) with columns
`Group | Variant | Students | N`. Students sit in groups of four; the Variant
column alternates `A, B, A, B` within a group, typed by hand.

It determines the **order** students print in, so a stack of paper matches the
room, and which version each gets.

**The rule, stated plainly: two versions, and no two immediately adjacent
students share one.** Not "everyone at a table differs" — immediate neighbours.
That is why two versions suffice for a table of four.

Sections currently share the pool: `A`/`B` across both 800 and 810. A later
seating chart could use `E`/`F`/`G`/`H` to make a section disjoint, but nothing
needs that today.

**Long term** this becomes a GUI: drag seats into position, mark each with a
version letter, and the tool derives everything. That is the target.

**In the interim**, the smallest thing that removes the hand-typing: a seating
file listing groups in order, with the tool alternating versions along each
group and warning when two adjacent seats collide. A seat may be pinned to a
version explicitly, so the tool never overrules a deliberate choice.

```toml
[[group]]
seats = ["Ada Lovelace", "Alan Turing", "Grace Hopper", "Katherine Johnson"]

[[group]]
seats = ["Emmy Noether", "Srinivasa Ramanujan", "David Blackwell", "Mary Cartwright"]
```

The interim format should be whatever the GUI will eventually read and write,
so the GUI is a front end for it rather than a replacement.

## 5. Where versions come from

**Seeds 400–999 of the bank's `seeds.json`.** Pregenerated, reproducible, and
published nowhere — `checkit viewer` excludes `seeds.json` from `docs/`, so
those versions exist only in the bank.

This replaces the current approach of seeding `random` with a 5-digit number and
running the generator directly. Two gains: printing needs no working generator
environment, and a printed sheet can be reproduced exactly from its seed.

Do **not** use seeds 50–399: `derived.json` publishes those *with their answers*.

Variants are selected here too. An outcome declaring
`variants = ["no_repeating", "repeating"]` records the label per seed, so a
publication can ask for the case the course has reached:

```toml
[variants]
D2 = "no_repeating"
W7 = "terminating"
```

Without an entry, any variant is acceptable.

**Seed overrides** let the user choose the seeds *and* how they map onto the
seating versions — not just "use seed 509", but "version A is seed 509, version
B is seed 662". That makes a reprint exact, and it makes "give me the same quiz
as last section" a one-line change.

```toml
[seeds]
A = 509
B = 662
```

---

## 6. Output

### 6.1 The skill `.tex` file — the unit

One file per (skill, version):

```
out/
├── main.tex                  the assembled document
├── skillcheckpoints.sty      the theme, copied in
├── bank_helpers.sty          the bank's macros, copied in
├── skills/
│   ├── W1/
│   │   ├── W1 v451.tex
│   │   └── W1 v802.tex
│   └── N3/
│       └── N3 v451.tex
└── assets/                   figures the skills reference
```

**Requirement: this folder must compile with `pdflatex main.tex` and nothing
else.** No absolute paths, no reference back to the bank, no tool required. That
is what makes the output auditable, archivable, and fixable by hand at 11pm the
night before a quiz.

A hand-written skill file dropped into `skills/` is indistinguishable from a
generated one, which is the property §2 demands.

### 6.2 How a skill `.tex` is produced

Two paths, in priority order:

1. **The outcome has a `textemplate.tex`** — render it with the version's data,
   exactly as today. This is how every mat-106 outcome works, and it is how
   layout that no vocabulary will capture stays possible.
2. **It does not** — render the SpaTeXt through `latex.xsl` and wrap it in the
   theme's commands.

Path 2 means new outcomes cost one template instead of two, and path 1 means
nothing has to migrate. `textemplate.tex` is a permanent escape hatch, not a
transitional state.

### 6.3 Skill descriptions

`\skillheader{W1}` already opens a skill with its slug and description, looked
up from a `\setskilldesc` dictionary that `pdfgenerator.py` writes out of
`bank.xml`. That flow is correct and should survive unchanged.

For hand-written banks with no `bank.xml`, the descriptions file is written by
hand — which is exactly how MAT 206 works today.

---

---

## 6b. The assessment builder should converge on this

The viewer already has an assessment builder: pick outcomes, get one random
version of each as LaTeX, copy it or push it to Overleaf. **The goal is for it
to be the same thing as a print run with one student, a blank name, and one
seed.**

That is closer than it looks, because the mechanism already exists.

### What is already there

`viewer/src/templates/assessmentTemplate.tex` is a **self-contained** document —
its own `\documentclass`, its own `\usepackage` list, a Mustache loop over the
exercises. It is **already user-editable in the UI**, stored per browser, with a
reset-to-default button. It already POSTs to Overleaf.

So "carry the theme in the header" is not a new capability. It is a different
default template.

### Inlining the theme

LaTeX has a feature for exactly this, and Overleaf supports it:

```latex
\begin{filecontents*}[overwrite]{skillcheckpoints.sty}
... the whole theme ...
\end{filecontents*}

\begin{filecontents*}[overwrite]{Skill Descriptions.tex}
\setskilldesc[Blue]{G1}{I can identify lines of symmetry...}
\end{filecontents*}

\documentclass[12pt]{article}
\usepackage{skillcheckpoints}
\begin{document}
\setname{Blank}\setsect{Blank}
\skillheader{G1}
... exercise body ...
\end{document}
```

`filecontents` writes those files at compile time, so one pasteable block
carries the theme *and* the `\input{Skill Descriptions.tex}` the theme depends
on. No attachments, no folder.

**The exported assessment carries answers** — it is an instructor artefact, so
`\setboolean{anstoggle}{true}`.

### The obstacle: figures

`latex.xsl` renders `<image>` as `\includegraphics{assets/<slug>/generated/<seed>/<name>.png}`
— a **relative path**. Pasted into Overleaf there is no `assets/` folder, so the
figure is missing.

And there is a live bug behind it (found 2026-09-01, see `CODEBASE_NOTES.md`):
the assessment builder draws seeds from `[PUBLIC_SEEDS, BUNDLE_UNTIL)` = 50–399,
but `--image-seeds 50` rasterises PNGs only for seeds 0–49. **Every assessment
containing `F2` or `F2-E` currently references a PNG that was never rendered.**
Browsing looks fine because the viewer only ever shows seeds 0–49; print is fine
because it uses `textemplate.tex` with TikZ written inline and never touches the
PNGs.

Three ways to close it:

1. **Raise `--image-seeds` to `BUNDLE_UNTIL`.** Fixes the broken images. Does
   not fix copy-paste, and multiplies rasterisation time and `docs/` size by
   about eight.
2. **Publish `.tikz` and have `<image>`-style figures `\input` the source.**
   `build_viewer` currently excludes `*.tikz`. With the source published,
   `filecontents` can inline the figure too, and a pasted document draws its own
   figures with no image files at all. **This is the only option that actually
   yields one self-contained file**, and it matches what print already does.
3. **Base64 the PNGs into the document.** Works; bloats the paste enormously.

Recommended: (2), with (1) as an immediate stopgap if assessments are needed
before the tool exists.

### How close the two get

| | print | assessment builder |
|---|---|---|
| theme | `\usepackage{skillcheckpoints}` from a file | same, via `filecontents` |
| skill body | `\input{W1/W1 v451.tex}` | inlined |
| name | `\setname{Teddy Quill}` | `\setname{Blank}` |
| answers | off for students, on for keys | on |
| seeds | one per seating version | one, random from 50–399 |
| assembly | loop over students | no loop |

Everything but the last two rows is identical. **If the print tool's theme
becomes the assessment builder's default template, the two differ by a loop.**

---

## 6c. Print tracking

The tool records what was printed for whom, and lets the instructor mark what
happened afterwards.

```
printed 2026-05-06 "Skill Checkpoint" :
  Ada Lovelace  G2-E seed 509   → passed
  Ada Lovelace  G4   seed 509   → did not pass
  Ada Lovelace  A2   seed 509   → did not take
```

**For instructor record-keeping only.** It does *not* feed back into printing —
no "skip skills already passed", no "prioritise repeated failures". That keeps
the print path a pure function of its inputs.

Lives **in the tool**, not a spreadsheet. That means a table-style editor in the
eventual GUI, which is a later bridge; until then the store is a local file the
tool reads and writes.

Its shape matters more than its editor. It should answer:

- what did this student receive, on what date, at which seed?
- what happened with it?

which also makes exact reprints a lookup rather than a re-derivation. That is
why **byte-for-byte reproducibility is not a requirement**: recording the seed
is cheaper and more honest than making the whole run deterministic, and it does
not cost the freedom to reshuffle.

---

## 6d. Where output goes

A canonical location on the local machine, so the same PDF can be rebuilt later:

```
~/CheckItPrint/MAT 206/2026-05-06 Skill Checkpoint/
├── main.tex
├── skillcheckpoints.sty
├── bank_helpers.sty
├── skills/…
└── assets/…
```

`pdflatex main.tex` works there, forever, with no tool and no bank. **Not
committed to a repository** — it is a local record, not a published artefact.


## 7. Google integration

> **Revised by section 12.5 (2026-09-20)**, which settles form ownership, the
> question-id map, and how to find out whether the Google Cloud path is even
> open on a university account. The sketch below still holds in outline.


Two directions, and they are different problems.

**Reading responses** replaces the CSV export step. Google Forms API or Sheets
API; needs OAuth, a client secret, and a token cache. Contained: one adapter
behind the interface in §4.2.

**Writing the form** — updating the week's available skills so students can
select them — is the more valuable half and the harder one. It needs the Forms
API with edit scope, and it needs to know which skills are "available this
week", which is a fact the tool does not currently have anywhere.

Proposed: the publication file names them.

```toml
[form]
id     = "1FAIpQLSc..."
skills = ["W1", "W2", "N3", "F2"]
```

**Suggestion: build the CSV path first and the Forms path second.** The CSV path
is the whole pipeline minus one adapter; adding OAuth to a tool that already
works is easier than debugging both at once.

---

## 8. Feature inventory

Everything the current tool does, plus what is wanted. Marked by state.

**Swept 2026-11-05.** This table was written against the pre-port Apps
Script and not revisited after the port, so twelve rows still said
"not built" about things that had been in for weeks. Each cell now
names the call that does it, so the next sweep can check rather than
remember.

| feature | today | proposed |
|---|---|---|
| Per-student skill selection | ✅ roster columns `1:`, `2:`… | keep |
| Variant → seed mapping | ✅ **done** — `choose_seeds` draws from `bank.seeds_with_variant`, the print-only range, without replacement | |
| Seed override | ✅ | keep, in the publication file |
| Sections in header | ✅ `\setsect` | keep |
| Key packets, N copies | ✅ `Key Amount:` | keep |
| Key deduplication, bank order | ✅ | keep |
| Double-sided safety | ✅ `\preparefornextstudent` | keep |
| Course / semester / professor | ✅ four `\VAR{}`s | move to publication file |
| Skill headers with descriptions | ✅ from `bank.xml` | keep |
| Version stamp in footer | ✅ `\setvseed` | keep |
| LaTeX error log to file | ✅ | keep |
| PDF location: default folder or choose | ✅ `pdf_location_raw` drives a save dialog | keep |
| **Names on/off** | ✅ **done** — `Publication.names`, one place; false draws the ruled blank and the id grid | |
| **Submission cutoff** | ❌ **dropped** — never ported. Only in `reference/control_center.gs`; neither side reads it | |
| **Seating-chart ordering** | ✅ **done** — the chart is passed to `assemble`; `section.print_by` picks group or seat order | |
| **Version count from seating** | ✅ **done** — `versions = list(chart.versions)`, falling back to one | |
| **Extras with blank names** | ✅ **done** — `build_extras` sets `blank_name=True` | |
| **Shuffled extras** | ✅ **done** — `build_extras` shuffles the pool, so three extras of one skill are three different papers | |
| **Keys optional** | ✅ **done** — `Publication.keys`, separate from `key_copies` | |
| **Recompilable output folder** | ✅ **done** — a run folder carries `main.tex`, both `.sty` files, `Skill Descriptions.tex`, the per-skill sources and `manifest.toml` | |
| **Google Forms read** | ✅ **done** — stage 7b, `form pull`, and the Print tab's first card | |
| **Google Forms write** | ✅ **done** — stage 7a, create/attach/map/add-items/push, from the app | |
| **Selecting variants** | ✅ **done** — `[variants]` in the publication file; an unchosen variant is refused | |
| Simply Print / No-Sub default / Append | ✅ in Apps Script | keep all three |
| Available-skills list drives the Form | ✅ Apps Script | keep |
| Form validation (at most / least / exactly N) | ✅ Apps Script | keep |
| Email students who did not respond | ✅ Apps Script | **eventually**, in the tool — still not started, roadmap item 7 |
| Printed log | ✅ a sheet | becomes tracking, §6c |
| **Attempt outcomes (took / passed / failed)** | ✅ **done** — `record.save_attempts`, written by Scans, read by Progress | |
| Per-skill print counts, page estimate | ✅ Apps Script | keep as a preview |
| Reset settings after a run | ✅ `printAndReset` | keep |
| **Auto-attached explanation skills** | ✅ Apps Script | **deprecated** — explanations are standalone outcomes now |

---

## 9. Staging

Each stage ends with something that works.

**1 — Package the existing tool.** `pdfgenerator.py` cleaned up, importable,
tested, driven by a structured roster file rather than a magic-header CSV. Same
output. Establishes the repo, the theme's home, and a golden-PDF comparison to
protect everything after.

**2 — Pregenerated seeds.** Swap generator-at-print-time for seeds 400–999, with
seed overrides mapping to seating versions. First point at which printing needs
no generator environment.

**3 — Publication file.** Replace the named cells. Skill selection modes
(Simply Print / No-Submission default / Append) move here.

**4 — Seating, extras, keys.** Group-based ordering with A/B alternation and a
collision warning; extras appended at the end with blank names and shuffled
versions; keys optional.

**5 — Output guarantee.** The canonical folder compiles standalone; a test
asserts it.

**6 — Tracking.** Record what each student received; a way to mark outcomes
afterwards. Storage first, editor later.

**7 — Google.** Read responses, then write the form.

**8 — Assessment-builder convergence.** The theme becomes the viewer's default
assessment template, inlined with `filecontents`. Depends on the figure decision
in §6b.

**9 — SpaTeXt fallback.** Skills with no `textemplate.tex` render through
`latex.xsl`. Last, because nothing needs it until a bank is authored without
print templates.

**Not staged: the seating GUI.** It is the eventual target, and the interim
seating file should be the format it will read and write, so the GUI is a front
end rather than a rewrite.

## 10. Decisions taken

Settled in review, recorded so they are not relitigated.

| | |
|---|---|
| Theme location | ships in the print package; a bank may replace it, same convention as `bank_helpers.sty` |
| Versions needed | **two**, avoiding *immediate* neighbours — not everyone at a table |
| Sections | share the A/B pool today; a seating chart may use other letters later |
| One folder, one run | the folder name `{title} {date}` **is** the run's identity. A build whose papers differ from the ones that folder recorded is refused, because `main.pages` is the only record of which printed page was whose. Decided 2026-10-29, after it cost a live run of 86 papers |
| A recovered index says so | `--rebuilt` brings the page map back from the roster and the chart, which are enough. The seeds are not recoverable, so the run carries a `rebuilt` mark and nothing prints a seed from it as though it were the one handed out |
| Seed overrides | user picks the seeds **and** their mapping onto seating versions |
| Extras | appended at the end, blank name line, versions shuffled among those available |
| Roster format | the tool's own structured file; CSV is an import step, never the model |
| Skill selection modes | all three kept, and they compose |
| Assessment export | carries answers |
| Tracking | in the tool, instructor-only, does **not** feed back into printing |
| Reproducibility | not a requirement — the tracking log records seeds instead |
| Output folder | canonical local path, rebuildable, never committed |
| Auto-attach | deprecated; explanations are standalone outcomes |
| Email missing students | in the tool, but far out |

## 11. Still open

1. ~~Whether the interim seating file and the eventual GUI share a format from
   the start.~~ **Settled 2026-09-02: yes.** The GUI is a local web app that
   edits `seating.toml` in place, so there is only ever one format. Desk x/y
   positions go in the same file. See "Where we paused" in `CODEBASE_NOTES.md`
   for the full architecture.
2. Which figure route to take for self-contained assessments (§6b): raise
   `--image-seeds`, publish `.tikz`, or base64. Recommended: publish `.tikz`.
3. ~~Whether the two banks' identical `skillcheckpoints.sty` copies are deleted
   in favour of the package default.~~ **Overtaken by events 2026-09-02.** They
   are no longer identical: mat-106 and the printit package carry a color fix
   that mat-206 does not, and mat-206 is to be rebuilt from scratch rather than
   kept in step. Revisit once that rebuild happens.
4. What a hand-authored bank's `bank.xml` looks like, given the tool should keep
   `Skill Descriptions.tex` in step with it — MAT 206 has a real `bank.xml`
   already, so possibly nothing special is needed.
5. ~~Whether `Submission Cutoff:` is implemented or dropped.~~
   **Dropped by not being ported.** It survives only in
   `reference/control_center.gs`, the pre-port script kept for
   reference; neither printit nor the live Apps Script reads it. The
   "grade cutoffs" that do appear in `form.py` and `provision.py` are
   a different thing -- the banner on the form.

---

## 12. Local state, Google Forms, and the GUI (2026-09-20)

Stages 1-5 are built and in use: a real class set of 48 students printed on
2026-09-18 from form responses. This section is stages 6 and 7 plus the GUI,
and revises 7, 10 and 11 where they disagree.

### 12.1 The course

**The problem, concretely.** A job folder is self-contained: `publication.py`
resolves `[roster] path` relative to the publication file, so every job carries
its own copy of the roster and the seating chart. The 2026-09-13 run got its
seating by copying the 2026-09-10 run's file. Three copies of the same 48
students now exist on disk.

A student drops. Which file is edited? The next job is made by copying the last
one, so the fix has to be remembered and reapplied at copy time. Miss it and
they get a paper. Nothing detects the drift, because three files that disagree
are three valid files.

**A course folder is the home for state that outlives a job.**

```
~/CheckItPrintIt/
├── courses/
│   └── MAT 106/
│       ├── course.toml         name, code, semester, professor, bank path
│       ├── roster.toml         last, first, preferred, sid, email, section, dropped
│       ├── seating.toml        groups + desk x/y -- the GUI's file
│       ├── availability.toml   skills open for retake + the next assessment
│       ├── form.toml           form id, item ids, last pushed state
│       ├── record.db           SQLite: what was printed, to whom, at which seed
│       └── secrets/            OAuth client + token cache
├── jobs/<job>/                 publication.toml only
└── MAT 106/<title>/            output, unchanged
```

**One course folder need not be one course.** An instructor may run both
sections of MAT 106 from a single folder with one form and `section` as a
roster field. Another may make "MAT 106 820" and "MAT 106 830" and keep
them wholly apart, each with its own roster, seating chart, form,
availability list and print record. Both are supported and neither is the
default. The directory is named by the instructor; nothing derives it from
the course code, and `course init` will make as many as you like.

**Resolution order in `publication.load()`:**

1. an explicit `[roster] path` -- use it, so every existing job folder keeps
   working unchanged;
2. else `[course] folder` -> `~/CheckItPrintIt/courses/<name>/roster.toml`;
3. else an error naming both options.

**Not a symlink.** `viewer/public/assets/bank.json` is a git symlink that
Windows checks out as a 35-byte text file containing its own target, which is
why the viewer dev server cannot load a bank on this machine. Resolution in the
loader is explicit, cross-platform and greppable.

Once roster and seating are shared, the manifest's existing `[inputs]` hashes
start meaning "the course roster as it stood that day", which is worth more
than a hash of a copy.

### 12.2 Roster, and importing from Banner

```toml
[[student]]
last      = "Quill"
first     = "Theodore"
preferred = "Teddy Quill"   # what prints; falls back to first
sid       = "806510955"
email     = "tquill12@example.org"
section   = "830"
dropped   = false
```

**Legal and preferred names are different fields.** The seating chart says
"Teddy Quill", "John Erdos", "Sofia Cantor". A Banner export will not.
Without both, every re-import overwrites the name on the printed page.

**SID is the join key. Email is the fallback. Name is never a key.** SIDs do
not change; emails and names do. The Google Form collects email, so the roster
must carry both and a response maps email -> SID -> student.

**`dropped` is a flag, never a deletion.** The print record has to survive.
A dropped student is excluded from printing, from seating auto-fill and from
form pushes, and stays in every query.

**Importing is a merge, and absence is not deletion.** A student present in the
course but missing from a fresh Banner export is marked `dropped = true`,
not removed. A re-import must not clobber `preferred`, `section` overrides, or
anything the seating chart references.

The importer has to be forgiving, because Banner exports are not a format:

- find the header row rather than assuming row 1 -- scan for the row where the
  most known labels appear;
- map columns by matching against a synonym table, e.g. `sid` from
  `ID / Student ID / SID / Banner ID`, `last` from `Last Name / Last / Surname`,
  `email` from `Email / Email Address / E-mail`;
- print the mapping it chose and stop for confirmation before writing, with
  flags to override any column;
- accept `.csv` and `.xlsx`, because the exports that arrive are both.

Report adds, drops and field changes as three counts. Never a silent merge.

### 12.3 Availability

Which skills are open for retake, and what the next assessment is. One file,
because the form push and the print job both need exactly this:

```toml
[assessment]
name   = "Skill Checkpoint Redo"
date   = 2026-09-18
due    = 2026-09-17T23:59:00
choose = 3                       # at most N

skills = ["W1", "W1-E", "D1", "D1-E"]
```

Descriptions are **not** stored here -- they come from `bank.xml`, which is
already the single source for the printed skill headers and for
`Skill Descriptions.tex`. Copying them into a second file is how they drift.

Availability is **global, not per student**. The form shows one list to
everyone; a student who has already passed W1 still sees W1. Per-student forms
are not possible in Google Forms without one form per student.

### 12.4 The print record

**The rule: if a human is the author, TOML. If the tool is the author, SQLite.**

Roster, seating, availability, course config, form config and publication are all
hand-edited or GUI-edited, bounded in size, and read by eye. The print record
is none of those things:

- it never stops growing -- 48 students times three papers times fifteen
  assessments is about 2,000 rows a term;
- every question asked of it is a query ("how many times has this student
  attempted W1", "what did she get on 9/17", "which skills has nobody passed"),
  which is one line of SQL or a hand-rolled index over TOML;
- two processes write it -- the CLI at build time, the GUI when marking the
  gradebook. SQLite takes a lock; two writers rewriting a TOML file race and
  the loser's write vanishes silently;
- `sqlite3` is in the standard library.

```sql
CREATE TABLE run (
    run_id  TEXT PRIMARY KEY,      -- the output folder name
    title   TEXT NOT NULL,
    date    TEXT NOT NULL,
    built   TEXT NOT NULL,
    seed    INTEGER NOT NULL,      -- so a replay is findable from the record
    output  TEXT NOT NULL
);

CREATE TABLE printed (
    printed_id INTEGER PRIMARY KEY,
    run_id     TEXT NOT NULL REFERENCES run(run_id),
    sid        TEXT NOT NULL,      -- never the name
    slug       TEXT NOT NULL,
    seed       INTEGER NOT NULL,
    version    TEXT NOT NULL,
    variant    TEXT
);
CREATE INDEX printed_by_student ON printed(sid, slug);
```

Written at build time from the manifest, which already records seed, version
and variant per paper -- the record is a second reader of a file that exists.

**Printed is not attempted.** The build cannot know who was in the room.
`SELECT COUNT(*) FROM printed WHERE sid=? AND slug=?` counts papers handed out,
which over-counts anyone absent. The **gradebook** -- pass, no pass, absent --
is a separate table added in a later stage, and until it exists the tool must
say "printed N times", never "attempted N times".

Tracking still does **not** feed back into printing (section 10). There is no
retake cap to enforce.

### 12.5 Google Forms

**printit owns the slots it can derive, and nothing else.**

| item in the form | owner |
|---|---|
| banner image, theme, title, description | instructor |
| email collection, response receipt | instructor |
| "You are selecting *three* skill(s)... on *NAME* on *DATE*" | **printit** |
| "I understand that I am selecting skills for *DATE*" | **printit** |
| "This form is due by *DUE*" | **printit** |
| "How do I decide what to choose?" -- grade cutoffs, syllabus links | instructor |
| "Choose At Most *THREE* Skills" and its options and validation | **printit** |

The "How do I decide" block holds grade cutoffs, a link to the skill list and a
link to the syllabus. No field in printit knows any of it, and it changes on the
instructor's schedule. A push that regenerated the form would delete it every
week.

If a slot printit owns has been deleted from the form, push **stops and says
so** rather than recreating it -- because recreating changes an id.

**Responses are stored against `questionId`.** That single fact drives the rest:

- recreating the *form* changes the `formId`, so the URL dies and every response
  already collected is stranded on a form nobody can reach, along with the
  banner image and every per-form setting;
- deleting and recreating a *question* changes its `questionId`, so answers
  already given stay attached to the old question. The skills question changes
  its options every week; recreating it weekly would leave fifteen half-empty
  columns in the export by December.

So the ids are recorded once and patched forever after:

```toml
[form]
id  = "1FAIpQLSc..."
url = "https://docs.google.com/forms/d/e/.../viewform"

[items]
selecting_for = "3f8a1b2c"
confirm_date  = "7d2e4a91"
due_notice    = "1a9c3e70"
choose_skills = "5b6f8d22"   # options rewritten weekly, id never
```

A push is one `batchUpdate` of `updateItem` requests. No creates, no deletes.

**Two entry paths.** *Adopt* reads an existing form, lists its items and asks
once which is which -- that is how an instructor's banner and wording survive.
*Create* builds one when there is no form yet and records the ids it gets back.

**To verify against the API reference before implementing**, rather than guess:
the exact shape of `updateItem` and its `updateMask`; whether `forms.create`
accepts only `info.title` at creation with everything else needing a follow-up
`batchUpdate`; and how "at most N" validation on a checkbox question is
expressed.

**Whether the Google Cloud path is open at all** is a university question, and
worth answering before writing any of it. Signed in on the institutional
account: create a project at `console.cloud.google.com`; then under
APIs & Services -> OAuth consent screen, check whether **Internal** is offered
as a user type. Internal apps in a Workspace skip Google's verification review
entirely, which is the difference between an afternoon and a fortnight. Then
enable the Google Forms API in the Library, and create an OAuth client ID of
type **Desktop app**.

A Workspace admin can also restrict third-party app access domain-wide, which
only shows up at the first token request.

**Settled 2026-09-20: the institutional account cannot create Cloud projects,
so Apps Script is the primary path and the Forms API is the alternative.** The
existing Control Center is already an Apps Script that writes this form, which
is proof the permission exists and that the approach works.

A **script bound to the form**, deployed as a web app executing as the
instructor, needs no Cloud project, no OAuth client, no consent screen and no
token. printit calls it over HTTPS.

**Correcting a claim made while reaching that conclusion:** a CLI *can* do an
interactive browser login. The OAuth installed-application flow opens the
system browser and catches the redirect on `http://localhost:<port>`;
`InstalledAppFlow.run_local_server()` is a dozen lines. What a CLI cannot do
without a Cloud project is *have an OAuth client to log in with*. So the web
app authenticates with a shared secret not because interactive login is
impossible, but because the alternative needs the unavailable thing. If the
access situation ever changes, this reverses.

A web app that can rewrite the form is a capability URL. It must require a long
shared secret in the request body and reject anything without it; the secret
lives in the course's `secrets/` directory.

**Deployment is not copy-and-paste.** `clasp`, Google's Apps Script CLI, clones
a script to local files and pushes them back:

```
clasp clone <scriptId>   # once
clasp push               # after every edit
clasp deploy             # publish a new version of the web app
```

The script source then lives in the printit repository as ordinary files, in
git and reviewable in a diff. `clasp login` uses clasp's own OAuth client, so
it needs no Cloud project -- but it does need the Apps Script API switched on
at `script.google.com/home/usersettings`, a per-user toggle an admin can lock.

**The CSV fallback survives the Sheet.** Google Forms exports responses to CSV
from the form itself, so the import path in 4.2 keeps working with no
spreadsheet in the picture.

**The CSV import path stays permanently.** Scopes lapse and admins change
policy; the CSV path is the whole pipeline minus one adapter and it works
today.

### 12.6 The GUI

**Written 2026-09-02 as "the seating chart", and not revisited while the CLI
grew to 22 commands.** The instructor's question on 2026-09-21 -- why is none
of this recorded -- was fair. What follows is derived from two sources rather
than from imagination: the CLI as it now stands, and the menu the retired
Control Center actually offered.

#### It is the front end for the whole tool, not a seating widget

The Control Center was a Google Sheet an instructor sat in front of all term.
Replacing it with a CLI plus one drag-and-drop page replaces the seating menu
and nothing else. Every other thing that used to be two clicks is now a
command line with a `-c` flag.

<!-- audit-ignore -->

**Load-bearing rule: the GUI calls the same functions the CLI calls.** No
second implementation of anything -- not the roster join, not the selection
modes, not the push payload. On 2026-09-21 the same fix had to be applied
three times in one day because three code paths did the same job (`"-w"` in
option definitions vs ` -w ` in messages vs `` `-w` `` in a table;
`_deploy_and_record` vs `form attach`'s own copy; `form connect` missing both).
A GUI that reimplements any rule doubles that problem permanently. The CLI
command bodies should be thin wrappers over functions the web handlers also
call, and anything currently living inside a `@click.command` body that the
GUI will need has to move out first.

#### The views

Derived from the CLI surface and the Control Center's menu. "CLI" names the
command that already does the work.

| view | what the instructor does | CLI |
|---|---|---|
| **Roster** | an editable table: the name, what it prints as, section, email, ids; mark dropped and undo it; import a class list and see the merge before it lands | `roster import`, `roster drop`, `roster restore` |
| **Skills** | toggle which skills are open for retake; set the assessment's name, date, due time, and the choose/limit rule; see the exact wording the form will show; push it | `skills open`, `skills set`, `skills preview`, `form push` |
| **Responses** | who has answered, who has not, what they chose; the addresses that matched nobody; pull into the roster | `form pull` |
| **Seating** | drag students between seats; randomise; swap two; see version letters and empty seats | *(none -- see below)* |
| **Print job** | the staging area for one sitting: each student's choices with a manual override, skills appended for everyone, defaults for non-responders, per-skill variant, title and date, extras, keys, names; preview the draw; build; open the PDF | `build`, `build --preview` |
| **Runs** | past runs: when, which seeds, drill in, reprint, delist | `record runs` |
| **Progress** | each student against each skill: passed, passes, attempts | -- |
| **Scans** | read marked papers back in and grade them | -- |
| **Cold call** | pick a random student, pick several, refresh the call list with its skip flags | *(none)* |
| **Setup** | create or attach the form, map items, course settings, bank path | `course init`, `form create`, `form attach`, `form map`, `form add-items`, `form connect` |

The last column is the useful part of this table: most of the GUI is a face on
code that exists and is tested. The two rows with no CLI are the genuinely new
work, and **seating is one of them** -- `randomizeSeating` and
`shuffleSelectedStudents` were Control Center features that have no printit
equivalent at all. That is worth knowing before estimating.

#### One name per view

Kept in one place because it has already drifted twice. The staging table
said **Skills** after the tab became **Update form**, and **Assessment**
after the app had settled on **Print job** -- both because a view was renamed
in the plan and not in the nav, or the reverse.

`Print job` beats `Assessment` for 8d on a collision: Update form already has
a panel headed "The next assessment", and `availability.toml` an
`[assessment]` table, and those are a different thing. "Print job" names what
comes out of it.

**The nav is the authority. When a view is renamed, this table is renamed in
the same commit.**

#### Settled, and what each one cost

All three decisions are closed.

**The preferred name prints, everywhere** (2026-10-01). Above.

**Responses is not a tab** (2026-10-01, built). The pull is Print job's
first card, so the weekly flow reads top to bottom on one page: pull, see
the choices, override, build. The failure modes the pull has of its own -- an
address matching nobody, a skill no longer in the bank, a response for
another day -- are reported in that card rather than given a view. "Who has
not answered" comes back as its own thing when *email missing students*
exists, which is the part of responses that is genuinely not about
assembling a print job.

The card reports counts and every reason a student might not get the paper
they asked for, and deliberately does not list who chose what -- the table
two cards down is the view of that, and two views of one set of facts is
the reason this is not a tab.

**Simply-print is a mode** (2026-10-01). A segmented control at the top of
the tab, chosen over radios, a dropdown-in-a-sentence and a checkbox by
rendering all four in the app's stylesheet and looking at them.

Segmented wins because the app already contains that control -- the view
nav is one -- so it adds no vocabulary, and switching mode changes which
cards exist, which is what a nav-shaped control is for. It is deliberately
smaller than the real nav, with "This run:" in front of it.

The layout half was only half the problem. `simply_print` replaced each
student's choices and killed `default_when_missing`, while the job folder
carried all three keys regardless -- so a saved `publication.toml` could say
one thing and hold settings for the other. `publication_text` now writes
only the half the mode uses, and a draft written before the mode existed
says which it is by whether `simply_print` has anything in it.

#### What the Print job table has to say for itself

Settled 2026-10-01, from six reports against the first build of the view.
Each is a case of the screen having to state a rule rather than the
instructor having to hold it.

**A default is shown by being selected, not by being listed twice.** The
version dropdown had a nameless first option carrying the seat's letter and
then the letters themselves, so a student at A saw "A" twice. The outline
already says when a row is off its default. A `↺` beside the control --
`U+21BA`, the glyph in common use -- appears only when it is, with one of
the same at the head of the column. Choosing the seat's own letter clears
the pin rather than recording one that changes nothing, so "off default"
and "has a pin" cannot drift apart.

**A new version is added where versions are chosen.** Each dropdown offers
the letter after the highest in play: `+ E`, and once E is taken, `+ F`.
Next-after-highest rather than first-unused, because a chart of A, B, D
would otherwise offer C, which reads as a mistake rather than as a new
version. Both ends had to agree -- the save stopped requiring a letter the
chart already had, and `assemble.versions_for` draws seeds for whatever the
pins name.

**Reset is an edit, not a command.** "Reset this print job" fills the draft
with the server's defaults and leaves saving to Save, so Discard puts the
old job back. A button that wrote the file directly would be a way to lose
a job in one click.

**A view that caches has to say when it has stopped.** Print job loaded
once per page load, so a name saved in Roster never reached it. It reloads
on every visit now, keeps any unsaved draft, and names what changed. The
original request was for a note saying the changes would merge at the next
Save; there was never a merge to wait for -- saving was simply the only
code path that re-fetched.

#### The roster is the course; choices belong to one sitting

Decided 2026-09-22, on seeing the first roster table. It had a "Chose" column
showing each student's current selections, which was wrong twice over: what a
student picked belongs to *one assessment*, and the roster outlives every
assessment. A column that changes meaning each week does not belong in the
table that holds who is enrolled.

So the **Roster** view is the course overall -- who exists, what they are
called, which section, who has left -- and never mentions an assessment.

Choices live in the **Print job** view instead, which is a staging area for
one sitting rather than a form with a Build button on it: each student's
choices shown with a manual override, skills appended for everyone, defaults
for whoever did not respond, the per-skill variant, the title and date, the
extras. It is where an instructor assembles the paper before printing it,
which is what `importStudentChoices` did in the Control Center.

#### What the GUI needs that the CLI does not

1. **Variants, per skill, in the print job view.** Eight of mat-106's
   twenty-nine outcomes declare variants, and the labels are not guessable:

   | skill | variants |
   |---|---|
   | `R2` | `beginning`, `add_sub_frac`, `mult_div_whole`, `int_pemdas` |
   | `W4`, `W4-E`, `W5` | `multiplication`, `no_multiplication` |
   | `W7` | `terminating`, `no_terminating` |
   | `N3`, `N4` | `any_method`, `listing_only` |
   | `D2` | `repeating`, `no_repeating` |

   On the command line this is `[variants] D2 = "no_repeating"` in
   `publication.toml`, typed from memory. In a GUI it is a dropdown that has
   to be **populated from the bank**, which means enumerating
   `Bank.variant(slug, seed)` across the print tier and caching it -- there is
   no declaration to read, the label is written into each version's data by
   the generator wrapper. `Bank.seeds_with_variant` already refuses a variant
   with no printable version; the GUI should never offer one.

2. **A job is currently a folder.** `build` reads `publication.toml` from a
   directory. A GUI has no directory -- the instructor sets options in a form
   and presses Build. Either the GUI writes a job folder and calls `build`
   on it (keeping one code path and leaving a folder to inspect, which is
   also what `--replay` needs), or `build` grows a non-folder entry point.
   **The first.** The folder is the artifact that makes a run reproducible,
   and inventing a second way in is exactly the duplication the rule above
   forbids.

3. **Long operations.** `build` compiles LaTeX and `form pull` crosses the
   network. Both need progress and a readable failure, not a spinner that
   ends in "something went wrong". The CLI's own messages are already written
   for a human; they should be streamed rather than rewritten.

4. **Confirmation before anything outward-facing.** `form push` rewrites what
   students see. The CLI has `--dry-run`; the GUI needs the equivalent as a
   visible diff, not a checkbox.

#### The form's fixed wording, and who owns it

Decided 2026-09-29. printit creates the form, so **printit is the source of
truth for every word on it** -- not whatever an instructor last typed into
Google. The alternative loses the wording the first time a form is rebuilt,
silently.

`src/checkit_printit/boilerplate.py` holds it: the form's title and
description, the heading above each item, and any section that stays the same
all term. The wording that changes weekly -- which assessment, which date,
which skills -- is still derived in `form.payload_for` and rewritten on every
push.

**Two items are required and appear on every instructor's form:**

| | why it cannot be left out |
|---|---|
| `confirm_date` | the scoping key. `form pull` decides which assessment a response belongs to by reading the date a student confirmed. A form without it cannot be read back at all |
| `choose_skills` | the question itself |

Their *wording* is editable; their *presence* is not. Everything else -- the
form description, "What am I selecting skills for?", "When is this form
due?", "How do I decide what to choose?" -- is optional, and an instructor
may reword it or leave it out.

The item titles used to live in `appsscript/Code.gs`, where `addItems_`
created them. They are in `boilerplate.py` now and passed across in the
payload, because a title in two places is a title that will disagree with
itself.

**Not yet supplied:** the text of "How do I decide what to choose?". It is on
the live MAT 106 form, added by hand, and printit has never had it. The
preview shows the section with a dashed border saying so, rather than
rendering it empty, which would read as "this section is blank on the form".

#### Still to build, in this area

**A boilerplate editor.** Change the fixed wording, and choose which optional
sections to include. Touched at the start of a semester or in an emergency,
which is the whole problem with placing it -- see below.

**Creating a form from the app.** `form create` exists on the command line
and does the whole job: form, bound script, deploy, items, recorded ids. The
GUI should offer it rather than sending an instructor to a terminal, with
somewhere to say which Drive folder it goes in.

#### Where the boilerplate editor goes

The question is real: it is edited perhaps twice a year, so a tab of its own
overstates it, and a sub-tab inside Update form buries a rare thing inside a
weekly one.

**Recommendation: it lives in Setup, with a door from the preview.**

Setup already exists on this roadmap for the things done once -- `course
init`, `form create`, `form attach`, `form map`, the bank path. The
boilerplate has exactly that cadence, and grouping by *how often you touch
it* is what keeps the weekly views uncluttered.

The second half matters as much. An instructor notices the wording is wrong
**while looking at the preview**, not while thinking "I should visit Setup",
so the Form preview panel carries an `edit wording` link that opens it. Put
it where the cadence says; provide a door where the need arises.

The tempting alternative -- make the preview itself editable, click a
sentence and change it -- is worth naming and rejecting. The preview is
consulted every week before a push, and making it editable invites an
accidental edit to something meant to be stable. Worse, it erases the
distinction the design is built on: some of that text is rewritten by every
push and some is not, and a preview where everything looks equally editable
teaches the opposite.

#### Architecture, unchanged

A local web app with a Python backend, bound to `127.0.0.1` and never
`0.0.0.0`, editing the same TOML files the CLI reads. It carries names, SIDs
and email addresses, so it lives outside every repository along with
everything else in `~/CheckItPrintIt/`.

Correcting the 2026-09-02 note again: it said "everything stays in git", which
is wrong for exactly that reason.

#### Staging within 8

Ordered so that the riskiest unknown is not last, and so each slice is usable
on its own:

| | slice | why here |
|---|---|---|
| 8a | **done** -- the shell: serve a course, switch views, read-only everywhere | proves the backend reads what the CLI reads |
| 8b | **done** -- **Roster** table, editable, with drop and restore | the most-wanted, and write-round-trip is the thing to get right early |
| 8c | **done** -- **Update form**: the open skills, the assessment, the wording preview, the push | replaces the most tedious CLI sequence |
| 8d | **done** -- **Print job**: choices with overrides, defaults, variants, then build | the first view that needs the bank, not just the course |
| 8e | ~~**Record**~~ -- became Runs, Progress and Scans; **see section 14**. The response pull landed inside the Print tab instead of becoming one | |
| 8f | **Seating**, drag and drop, plus randomise and swap | genuinely new code; the interaction needs prototyping rather than specifying |
| 8g | **Cold call** | new, and the smallest |
| 8h | **Setup**: create or attach a form from the app -- **done**; the boilerplate editor still to come | both are start-of-semester work, and the editor needs somewhere the weekly views do not |

Seating is deliberately not first. It was the whole of this section for three
weeks, it is the only view whose *feel* cannot be settled in writing, and it
is the one an instructor can most easily do by hand in the meantime.

#### Open

1. **Does the roster table edit in place, or stage a diff?** Editing in place
   is nicer; `roster import` already shows a merge before it lands, and a
   table that silently rewrites `roster.toml` on every keystroke removes the
   one moment where a bad import is catchable.
2. **How is a print job's history surfaced?** `record.db` knows every run, and
   the job folders are on disk. The GUI could list past runs and offer
   `--replay` on any of them, which would make reproducibility a button
   rather than a documented procedure.
3. **Multiple courses at once**, or one at a time with a switcher. An
   instructor running 820 and 830 as separate courses will want to see both.
4. **Email missing students** was a Control Center feature with a templated
   body and `$FIRSTNAME`-style substitutions. Deferred, but it is the obvious
   home for it once Responses exists, and the variable set is recorded in
   12.10.

### 12.7 Staging

| stage | state | ends with |
|---|---|---|
| 6a course + roster | **done** | one roster, jobs resolving it, class lists merging on id |
| 6b availability | **done** | a list the form push and the print job both read |
| 6c print record | **done** | SQLite written from the manifest; queries read-only |
| 7a form write | **done, verified** | create-or-attach, then push the derived slots |
| 7b form read | **done, verified** | responses pulled to the day's skills; CSV kept |
| 8 GUI | | a front end for the whole tool: roster, skills, responses, print job, record, seating, cold call. See 12.6 |
| 9 gradebook | | pass / no pass / absent, and the table editor for it |

### 7a ran against a real account on 2026-09-21

`form attach`, `form add-items`, `form push --dry-run` and `form push` all
work end to end against a scratch form on the institutional account. Seven
bugs were found, in code that had 220 passing tests. Full account in
`CODEBASE_NOTES.md`, "Stage 7a, against a real Google account".

**The largest open risk in this design is now closed.** An anonymous POST
from a terminal holding no Google credential is accepted, so the
open-with-a-secret transport works on this domain. The 403 that suggested
otherwise was an unauthorized script, not a policy block.

Neither predicted failure happened. `_deployment_id` parsed correctly first
time, and `.clasp.json` landed where `script_id()` expects. What actually
broke was elsewhere:

- `--type form` is not a type; it is `forms`. And `push-files` is not a
  command; it is `push`. Untestable at the old seam, because the tests
  assert on what the deployment replies and never on the argv.
- **clasp exits 0 on a refusal**, so `check=True` passed an invalid `--type`
  straight through.
- **`clasp create-script` overwrites `appsscript.json` in `--rootDir`**,
  dropping the `webapp` block, so the deployment had no entry point. `attach`
  was already immune because it re-stages over the cloned files.
- **Apps Script 404s a live deployment at random** -- measured at one in
  three. `call()` retries 404 and timeout, never 401/403.
- `--title` names the script project, not the form. A `rename` op fixes it at
  creation only; a push must never touch the title.

**Still to do in 7a:** `form create` has not been run to completion, only
`form attach`. A newly created form needs **one browser visit to authorize
the script** before any call succeeds -- the manual path gets this free from
the editor's deploy flow, and the clasp path does not. `form create` should
print the URL and wait.

### 7b read a real response on 2026-09-21

Checkbox answers are arrays, `getRespondentEmail()` is populated, and the
option text round trips as `SLUG - description`. Matching, date scoping and
the refusal-to-write were all exercised against that one live response, not
only against fixtures. See "7b against a real response" in the notes --
including the submission whose three dates (submitted 9/21 Eastern, recorded
9/22 UTC, for the assessment on 9/25) make the case for confirmation-based
scoping better than this document did.

### What 7b needed

Responses are scoped to an assessment **by the date the student confirms**,
not by a timestamp window -- see 12.10. The confirmation checkbox exists for
that. Latest response per student wins. Both behaviours come from the retired
script and are already matched by hand in the 2026-09-18 run.

The script needs a `responses` op returning email, timestamp and choices;
printit maps email to a student through `Student.all_emails()`, which is why
addresses accumulate rather than replace.

### 12.11 The seating tab, specified (2026-10-04)

Four ways of *rendering* a chart were drawn and all four rejected. What is
wanted is a way of **drawing a classroom** -- a seating-chart tool that
would work for any class anywhere, not a view of `seating.toml`.

#### What it is

A canvas per section, seen from above, showing an empty classroom before
anybody is placed in it.

* **Background shapes** are dragged on to match the real room: 2x2 tables,
  1x2, 1x3, single desks, hexagons, trapezoids, circles, ovals. A single
  desk is a 1x1 rectangle with one seat.
* **Each shape carries default seat positions**, and there is a mode for
  dragging those positions around, because a real table has a side against
  a wall.
* **Name cards** drop onto seats. First name on the top line, surname
  below, so the card is squarish rather than a long strip -- which is what
  sets the spacing of the whole room.
* **Group designators** -- a table number, a color, a letter -- sit in the
  middle of a table, or float in the gap for a room of loose desks. A shape
  can carry a label and a standalone label can be dropped anywhere.
* **Version letters toggle**, because this goes on the projector.
* **Sections are separate charts**, chosen from a picker, and the
  instructor says which section's papers print first.

#### Who owns what

The division is the instructor's, and it is the whole model:

| | owns |
|---|---|
| a desk or table | the seat positions on it |
| a group | its label, the version letters of its seats, and where it comes in the print order |
| a seat in no group | behaves as a group of one, in every one of those rules |

That last line is what makes a room of loose desks in rows work without a
second code path.

#### Versions are chosen here

The seating tab decides the version letters and writes them down.
`alternate()` stays only as the fallback for a chart this tool did not
write. Within a group the letters are dealt without repeats; where a group
is larger than the bag of letters, the repeat is placed as far away as it
can be. There is **one bag of letters for the whole course**, across
sections: a group of six with six available gets one of each, a pair gets
two of the six.

This is graph coloring -- see the notes of 2026-10-04 for the algorithm
and the measurements behind each part of it.

#### Print order is a mode

A mode that brings up the print order, in which the instructor clicks the
groups one at a time in the order they will hand papers out; in an
ungrouped room, individual students. Sections are ordered too, and the
stack is all of one section and then all of the next.

A group left unplaced is a **warning, not a refusal**: the instructor may
go ahead knowing that anyone unmarked will probably be printed out of
order.

#### Two files, and why

`seating.toml` stays exactly as it is, for CLI users and for the build.
The seating tab produces it. The app's own data -- geometry, shapes, seat
anchors, groups, the canvas size -- lives beside it in `room.json`.

JSON because it is deeply nested and nothing hand-edits it. Not SQLite,
despite the rule that tool-authored state goes there: that rule is for
something unbounded, queried, and written by two processes at once, and
this is one small document read whole and written whole, worth diffing
when a room changes.

A room holds each student's **id**; names appear only in the generated
chart. `seating.toml` is the last name-keyed join in the tool, and a room
cannot be broken by a rename.

**No migration.** The live 106 charts are being redrawn by hand, which the
instructor preferred to a converter nobody would run twice.

#### Staging

| | | |
|---|---|---|
| 1 | the model, the coloring, the chart writer | **done** 2026-10-04 |
| 2 | the canvas, read-only: shapes, cards, labels, section picker, toggles, zoom | **done** 2026-10-05 |
| 3 | dragging -- cards between seats, shapes around the room | **done** 2026-10-05 |
| 3b | the sizing pass: fit to content, a projector mode, click-to-place | **done** 2026-10-05 |
| 4 | the shape palette, and dragging seat anchors | next |
| 5 | the print-order mode | |
| 6 | randomise, and swap two | |

Stage 1 was invisible and decided everything after it. Stage 2 is
projectable on its own.

Stage 3 settled two things the plan had left open.

**The tab is three modes, not one canvas with handles.** *View* moves
nothing and is what goes on the projector; *People* drags names between
chairs; *Desks* drags the furniture, with the name cards inert so a table
can be grabbed through the people sitting at it. The mode is named on the
canvas element, so "cards are not targets while desks are being moved" is
one line of CSS rather than a condition at every handler.

**Save writes the chart as well, when that is safe.** A room nothing
reads is a toy -- `seating.toml` is what the build opens. So saving the
tab rewrites it, under two conditions: somebody has to be seated, so an
untouched course cannot replace a term's chart with an empty one; and the
chart on disk has to be one this tab wrote, which `to_toml` marks and
`seating.was_generated` reads. A chart that came from an import or a text
editor is left exactly alone and the save bar says so **before** the
button is pressed. That is the 10-02 lesson made structural.

**Three modes, and a fourth that is not a mode.** View, People and
Desks are what the canvas lets you move. *Present* is not one of them:
it is the same View on the whole screen with every toolbar gone,
because the limit on how large a name can be drawn is pixels of screen
and the chrome was a third of them. Escape leaves; the arrows change
section while presenting.

Sizing is the thing that nearly sank the tab and it was three separate
faults, not one: fit scaled a declared canvas twice the size of the
furniture in it, the card's type filled under half the card, and the
banner took a quarter of a short window. All three are measured in the
notes of 2026-10-05, along with why counting characters is not the same
as measuring text.

This also opened a hole that had been harmless until now: `set_dropped`
cleared the chart and knew nothing about `room.json`, so the next save of
this tab would have walked a dropped student back onto the printed list.
A drop now empties their chair in the room too. See the notes of
2026-10-05.

### 12.12 The seating app: a shell of its own (2026-10-06)

Everything in 12.11 assumed the seating tab was a page with controls
arranged around a canvas. It is not going to be that. The instructor's
framing, which settles the whole design:

> The fullscreen version **is** the regular version, except without
> checkit-printit's header bar stuff.

So the seating tab is **an application that happens to be embedded in
checkit-printit**. Its canvas runs edge to edge, its own controls float
over that canvas, and Present does exactly one thing: hide the host's
header. Nothing else moves, nothing else changes size, nothing appears
or disappears.

That is also what makes the eventual spin-off cheap. Seating and
Up Next are to become their own application; if every control already
lives inside the seating component, extracting it is deleting the host
header rather than rebuilding a UI.

#### Where this came from

Two canvas editors were read closely, because they have solved this:

* **Excalidraw** -- tools top centre, zoom bottom left, and a
  **contextual property island** that appears only when something is
  selected. The lesson taken: properties are about the selection and
  nothing else. There is no settings panel.
* **tldraw** -- tool strip **bottom centre**, style panel to one side,
  zoom bottom left, app menu top left. The lesson taken: the overall
  placement, and that every panel is a small floating "island" over a
  full-bleed canvas rather than a region docked into a page.

**Radix Colors** supplied the color model, and the classroom tools
surveyed in the notes of 2026-10-05 supplied click-to-place.

#### The islands, and what each one is for

Five fixed positions. Each answers one question, and nothing lands in a
position because there was room for it there.

| where | question it answers | holds |
|---|---|---|
| top left | *which room am I in, and is it saved* | the section switcher, and -- only when there are unsaved changes -- **Save** and **Discard** |
| top right | *how is the room being shown* | version letters, group labels, **Up Next**, **Projector mode** |
| bottom left | *what am I looking at* | zoom out, the percentage (click to fit), zoom in, **fullscreen** |
| bottom centre | *what am I doing* | the mode rail, which furls to the current mode below ~760 |
| just above the rail | *what is selected* | one thin strip, described below |
| bottom right | *one more of these* | the plus: a group in Groups, a seat in Seats |
| the right edge | *who is not seated yet* | the unseated rail, in People mode |

Three corrections to the first draft of this table, each from using it.

**The hamburger is gone.** It hid two switches, and two switches are
cheaper to show than to hide.

**Top right is not Present alone.** Getting the chrome out of the way
and putting the room on a wall are the same question, so the display
switches live there with it -- and fullscreen does not, because that is
a question about the view and belongs with the zoom, which is where
tldraw and Miro both keep theirs.

**No unsaved-changes dot.** It announced a state that the presence of
Save and Discard already announces.

**Up Next is not a mode.** The rail's test for belonging is whether an
entry changes what a click on the canvas means; Up Next never did, it
changes what the room is *showing*. It is a switch in the top right
with the other two, and it works while projecting because that island
is the one that survives.

**The accent color means one thing: the state you are in.** Not "look
at me". A switch that is lit while unused has nothing left to say when
it is used. The plus is the one exception, because it is the only
control that makes something that was not there.

#### The camera

The canvas does not scroll. There are no scrollbars at any size: the
room is panned by taking hold of the paper, and zoomed with the zoom
island. Two numbers say where the view is -- a scale, and a pan offset
in screen pixels from where Fit would put the room -- and one function,
`freeBand`, returns the rectangle the room is both **fitted into and
centred in**. Those must be the same rectangle or the room is neither.

Fit resets both. Zoom holds the middle of the window rather than the
room's centre, so what you were looking at stays in front of you.

**Save sits with the document, not with Present.** What is saved is this
room, and the room's identity -- the menu, which section -- is top left.
Figma puts the file name and the file's own menu in the same corner for
the same reason. Save is also **absent until there is something to
save**, which is the real answer to "why is that button there": most of
the time it should not be.

**Zoom is bottom left and Present is top right, at every width.** An
earlier draft moved zoom into the top right when the window got narrow,
so the same two controls were in two different places depending on the
window. The fix is not to move the control, it is to make the rail
narrower: below 760px the rail drops its words and keeps its icons,
which leaves the bottom edge wide enough for both.

#### The mode rail

Six modes, all of them visible at once, because the point of a rail is
that the whole verb list is the rail:

| | |
|---|---|
| **View** | nothing moves. The projector |
| **People** | names between chairs |
| **Groups** | the furniture: add, move, resize, turn |
| **Seats** | where the seats sit on a group, how many, and which group they belong to |
| **Order** | the order papers are handed out in |
| **Up Next** | pick somebody |

Modes only. **Shuffle is not on the rail** -- it is an action, and an
action among modes is a category error; it moves to the menu. The same
test keeps the rail honest as features arrive: if it does not change
what a click on the canvas means, it is not a mode.

#### A desk is a frame, and rotation lives in the chairs

A desk on the canvas is a wrapper carrying its position, its size and
its angle, with its silhouette, its eight resize grips, its rotation
handle and its nine label anchors inside it. They move and turn
together because they are one element's children -- the alternative,
a list of things to also update when a desk moves, is a list that
gets missed, which is how the anchors came to stay behind.

`shape.w`, `shape.h` and `shape.angle` are all optional and all
additive, so `room.VERSION` does not move.

**Rotating rewrites the chairs' own offsets** rather than storing an
angle for everything downstream to apply. `room.seats_of`, the
neighbour distances, the coloring and `seating.toml` therefore need
to know nothing about rotation: a seat is always simply where it says
it is. `angle` is kept only for the silhouette and for the next turn.

Resizing scales the chair offsets by the same factor, so a widened
table spreads its people out. It does not add chairs; adding one is a
button, and finding two new ones after dragging for room is a
surprise.

#### Bare, which is not the same as presenting

The top right holds two buttons, not one: an eye that hides every
control, and Present. They belong together because both are about how
the room is being shown rather than what is in it -- and it means
Present is not alone in an island of one.

The two states are separate. Presenting turns bare on; turning bare
off while still presenting is how every mode stays reachable on a
projector. **The top-right island is the one thing bare does not
hide**, because a mode with no visible way out is a trap. It rests at
low opacity when nothing is happening and returns on any movement.

The stage bar shows only while bare: with the islands back it is a
second answer to the same question.

#### Up Next, which used to be Cold call

The Cold call tab is **deleted**, not moved. Folded in as a mode it
stops being a list of names beside the room and becomes what it
actually is: **the room, with one chair lit up**. The chart is already
on the projector; picking somebody should light a chair, not replace
the screen with a different view.

Renamed because the students are looking at it. "Cold call" names the
teaching technique from the instructor's side and reads, to the person
whose name is on the board, as being put on the spot. **Up Next** is
the default -- it describes a state rather than pointing at somebody,
and it is short enough for the rail. "Who's Up" is the alternative and
is a one-word change.

#### The selection strip

The contextual panel in the first mockup was a tall island on the right
with four labelled sections, and it was wrong in both sizes. Most of it
was not needed:

* **The label-position picker is deleted.** Selecting a group already
  reveals the anchor points on its shape. Dragging the label pill onto
  one is the control; a nine-cell grid that does the same thing is a
  second way to say it.
* **Six color swatches in a row are deleted.** One filled dot showing
  the group's color, which opens the swatches when clicked.
* **The label does not need a text field and a heading.** The heading
  *is* the label; click it to edit it.
* **The print position does not need the words "Prints 2nd of 7".**
  `2/7`.

What is left is one thin strip above the rail, in both sizes, with no
expanded state:

```
  ●  Table 2            4 seats    2/7
  ^  ^                  ^          ^
  |  click to rename    read-only  print position
  color
```

Nothing in it needs opening, so there is no sheet to pull up and no
panel to collapse, which is what made it awkward at 515px.

#### The unseated are students, not a status line

They were a strip along the bottom labelled "2 standing". Two faults.
The strip said in words -- in slightly odd words -- what the design
should carry; and the cards in it were a different shape from the cards
in the room, so nothing about them suggested that one could be dragged
into a chair.

The rule: **an unseated student is the same object as a seated one.**
Same card, same size, same two lines. The only difference is that it
has no group, so it is drawn in the grey of the palette -- the same
three roles at zero chroma. Being grey *is* the status; no sentence is
needed.

It moves to **the right edge**, as a vertical rail, because a class
list is a list and because the left corners are already spoken for by
the document island and the zoom. The rail **has no header**, and
**hides itself when everybody is seated** -- except while a name is
being dragged, when it reappears as a drop target, because that is
exactly when somewhere to put a person is needed.

#### Under the menu

Everything that is neither a mode nor frequent:

* **Paper** -- the canvas color
* **Show** -- version letters, group labels
* **Deal the version letters again** -- the shuffle
* **Write the chart now** -- `seating.toml`, for when Save left it alone
* **Discard changes**
* **Room size**
* **Keyboard shortcuts**

The rule for the menu is the inverse of the rule for the rail: if it
changes what the canvas *is* rather than what a click *does*, and it is
not done every few minutes, it belongs here.

#### Color: one hue, three jobs

A group owns a hue. Three shades are derived from it, and they are
derived rather than chosen so that every group is the same design in a
different color. Radix Colors' twelve-step scale gives each shade a
job; the three the room needs are:

| drawn thing | job | step |
|---|---|---|
| the table or desk | the largest area, so it must recede | **3** surface, **6** border |
| a name card | sits *on* the table, so it must lift off it | **1-2** surface, **7** border |
| the group's pill | smallest, must be found instantly | **9** solid, white text |

Generated in OKLCH with lightness and chroma fixed per role and only
the hue varying -- `oklch(0.935 0.048 var(--hue))` and so on -- which is
about ten lines of custom properties and holds up on a light or a dark
canvas. An ungrouped seat uses the same three roles at **zero chroma**,
which is what makes the unseated rail consistent for free.

Color is never the only carrier: the pill still says "Table 2".

#### The canvas is a document; the chrome is a tool

The canvas gets its own light paper -- a very pale grey by default,
with other papers in the menu -- while the islands stay dark. That is
Figma's split, and it earns itself here twice over: it separates the
thing being made from the thing making it, and a light room is what a
projector wants.

It does mean **two visual languages inside checkit-printit**: Seating is
a canvas tool, the other tabs are forms and tables. That is deliberate,
and it is also the seam the spin-off will be cut along.

#### The label pill

Its silhouette is the point. Everything else in the room is a rounded
rectangle, so the one thing that is not reads as a label rather than as
another object: a full pill radius, solid, uppercase, and about 16 room
units rather than 11. Nine anchors per shape -- eight around the
perimeter and the centre -- shown as dots when the group is selected,
set by dragging the pill onto one. A group with no anchor set keeps the
present behaviour and floats at the middle of its seats, which is what
a room of loose desks needs.

#### What is narrow, and what changes

One breakpoint, at 760px. Below it:

* the rail keeps its icons and drops its words;
* the section switcher folds into the menu;
* the unseated rail narrows to one card wide;
* **nothing moves to a different corner.**

Zoom and pan is the accepted answer for a small pane, confirmed by the
instructor: the room is worked on zoomed in and read at Present. The
canvas does not try to show twenty-five legible names in 515px, because
it cannot.

#### What has to exist first

**There is no selection model.** Nothing in the app can currently say
"this group is selected", and the selection strip, the color dot, the
label anchors and the print position all hang off it. It is the
backbone and it comes before any of the features that need it.

#### Model changes, all additive

`group.hue`, `group.chroma`, `group.label_at`, `section.canvas.paper`.
Old rooms load with sensible defaults, so `room.VERSION` does not move
-- a version bump is for a change that would make an old file read
wrongly, not for one that makes it read incompletely.

**A color is two numbers and never three.** `hue` says which color,
`chroma` says how vivid, and lightness is not stored at all. The three
shades a group draws are built at fixed lightnesses chosen so a name
is readable on the card and the card is visible against the paper, on
a screen and on a projector and in print. Let the instructor set
lightness and the first dark color anybody picks makes a table whose
names cannot be read from the back of the room. The custom-color slot
therefore opens the platform's own `input type="color"` -- a visual
field, hex, RGB and an eyedropper, none of it to maintain -- and keeps
the hue and the chroma of whatever comes back.

#### Staging

| | | leaves it working |
|---|---|---|
| **A** | the shell: islands, mode rail, Present = host header off | **done** 2026-10-06 |
| **B** | selection, and the thin strip | **done** 2026-10-06 |
| **C** | the paper: light canvas, menu | **done** 2026-10-06; the choice of papers is still to come |
| **D** | group hue, three roles, grey for ungrouped | **done** 2026-10-06 |
| **E** | the pill and its anchors | **done** 2026-10-06 |
| **F** | the unseated rail moves right and becomes cards | **done** 2026-10-06 |
| **G** | Up Next folded in, the Cold call tab deleted | **done** 2026-10-06 |
| **H** | the camera: grab-to-pan, no scrollbars, one free band | **done** 2026-10-06 |
| **I** | Duplicate a group, with its seats, letters and label | **done** 2026-10-06 |
| **J** | the rail furls; hover to open; one motion vocabulary | **done** 2026-10-07 |
| **K** | nine hues and a custom one; `group.chroma` | **done** 2026-10-07 |
| **L** | Up Next out of the rail: one, a group, or one per group | **done** 2026-10-07 |
| **M** | Printing: the mode, seat letters split from print versions | **done** 2026-10-08 |
| **N** | the strip's two states: a group, or a seat | **done** 2026-10-08 |
| **O** | order numbers on the canvas, dragged or typed | **done** 2026-10-09 |
| **P** | versions: swap, shuffle, set the count | **done** 2026-10-09 |
| **Q** | click in order, and draw the route | **done** 2026-10-09 |
| **R** | per-section save and per-section print plan | **done** 2026-10-10 |
| **S** | band-select, move and delete; pan onto space and two fingers | **done** 2026-10-10 |
| then | 12.11's stages 4-6 land into the shell rather than beside it | |

#### What is actually left, 2026-10-10

In the order they would matter:

1. ~~By-seat ordering does not reach the paper.~~ **Done 2026-10-10**,
   with a format decision rather than a patch -- see 12.14 below and the
   notes of the same day. Everything in Printing now reaches the paper,
   verified against the written text and against the real room.
2. ~~The color swatches are the last unconverted disclosure.~~
   **Done 2026-10-10.** All four are now `.isle.drop`, built once and
   opened by a class, and `closeDrawers()` is the one place that knows
   what "everything is shut" means.
3. ~~12.11's stage 6.~~ **Done 2026-10-10**, as a shuffle and a pin --
   see 12.15. Swap-two was dropped: People mode already swaps two by
   clicking one and then the other, which is the gesture it would have
   duplicated. Stages 4 and 5 were already built: the palette and seat
   dragging, and the print-order mode is Printing.
4. ~~The paper color choice.~~ **Done 2026-10-10**, as
   `section.canvas.background` -- four named light values in the
   top-right island. Not called paper: in this tool that word is the
   sheet in the printer. See the notes of the same day.

Nothing on this list is open. What is left is whatever the next round
of use turns up.

A first because everything after it needs somewhere to live, C before D
because the colors have to be designed against the paper they sit on,
and G last because it is the only one that removes a tab.

Written as a self-contained `seating/` module with its own stylesheet
from the start. That is the difference between the spin-off being a
move and being a rewrite.

### 12.13 One disclosure, one behaviour

Written down because the inconsistency keeps coming back. By the time
anybody counted, this window had **four** ways of opening a thing that
holds other things, and no two of them agreed:

| | opened by | closed by | motion |
|---|---|---|---|
| mode rail | hover | leaving | 0.28s in, 0.2s out |
| furniture drawer | click | click, or outside | 0.28s / 0.2s |
| save menu | click | outside **only** | none |
| color swatches | click | outside | none |

Three of those are defensible on their own. Together they are a window
that has to be learned four times, and the save menu's missing
press-again-to-close was a bug nobody would have written if it had
been the same code as the drawer.

**The rule.** Anything that opens to reveal more:

* **opens on a press, never on hover.** There is no hover on a touch
  screen, which is the same argument that ruled out a right-click
  menu for the Printing commands. Hover-open also fires when somebody
  is on their way somewhere else, and the usual patch for that -- an
  intent delay -- is a timer that makes the interface feel slow in
  exactly the case it was added for.
* **closes on a second press of the same control**, on a press
  outside it, and on Escape. All three, always.
* **uses `--in-time` / `--in-curve` arriving and `--out-time` /
  `--out-curve` leaving.** Those exist so that nothing has to choose
  a duration, and anything that chooses its own is wrong twice: once
  for being different, and again the next time the pair is tuned.
* **is built once and shown by a class**, not created on demand. A
  popup made at the moment it is needed has nothing to animate from,
  and -- the save menu's actual bug -- a second press builds a second
  one on top of the first instead of closing it.
* **is one at a time.** Opening any of them shuts the others.

**And the enforcement, which matters more than the rule:** these
should share an implementation, not a convention. Four places
independently deciding to behave the same way is four places that can
independently stop. The CSS is now one `.drop` / `.palette` pair of
rules over shared tokens; the open state is a boolean per surface
cleared in one place.

Where this bites next: the color swatches (`openHues`) are still the
fourth way -- created on demand, no motion, outside-press only. They
should become a `.drop` like the rest.

**A second rule, learned the hard way on 2026-10-10.** Sharing the CSS
was not enough: the rail still snapped open where the others eased,
because pressing it called `renderSeating`, which *rebuilds the rows* --
and a brand new element has no previous value to transition from.
Opening something is not a change to the document. `showOpen` sets the
three open-states on the live elements and redraws nothing. Anything
that animates must be told, not rebuilt.

### 12.8 Decisions taken

| | |
|---|---|
| Persistent state lives in a course folder outside every repo | student data must never enter a repository, and copies drift |
| A course folder is named by the instructor, not derived from the course code | one instructor wants both sections together, another wants them apart, and `course init` will make as many as they like |
| A job names a course; an explicit path still wins | one place to fix a name, and no existing job folder breaks |
| The job's pointer is `[course] folder`, a key, not a `[course]` table | a publication file already has a `[course]` table for the printed header, and TOML refuses a duplicate. `name` prints, `folder` resolves |
| TOML for human-authored state, SQLite for the print record | unbounded, machine-written, queried, and written by two processes |
| Legal name and preferred name are separate fields | the seating chart uses preferred names; Banner will not |
| SID joins, email is the fallback, name is never a key | SIDs do not change |
| `dropped` is a flag; a missing row in an import sets it | the print record has to survive |
| Availability is global, not per student | one form for everyone; per-student would mean per-student forms |
| printit owns only the form slots it can derive | the rest is pedagogy the tool cannot regenerate |
| Patch recorded item ids; never recreate form or question | responses are keyed to `questionId` |
| Printed and attempted are different facts | the build cannot know who was in the room |
| No retake cap | none exists in the course |
| Courses live in `~/CheckItPrintIt/courses/<name>/` | beside the job folders and the output, all outside every repo; configurable later if anyone needs it |
| `course init` offers to adopt the newest job's roster and seating | there are already three copies on disk and none of them should be retyped; it prints which files it read |
| `openpyxl` is added as a dependency | Banner and the seating charts both arrive as `.xlsx`, and requiring a save-as-CSV first defeats an importer whose purpose is removing manual steps |
| Responses stay scoped by the confirmed date | it is what the current system does, it survives a late submission that a timestamp window would miss, and the confirmation question already exists |
| The cold-call system waits for the seating GUI | it belongs at the top of that window, and it is far down the road |

### 12.9 Still open

0. ~~Nothing in stage 7 has run against a real Google account.~~
   **Settled 2026-09-21: 7a works.** One thing remains open --
   `form create` needs to prompt for the one-time browser authorization that
   the editor's deploy flow does automatically. See the staging table.

1. ~~Whether the Google Cloud path is open on the institutional account.~~
   **Settled 2026-09-20: it is not.** No Cloud projects on that account, so
   Apps Script is the path. See 12.5.
2. ~~The exact Banner export shape.~~ **Settled 2026-09-20 against three real
   exports**, and it changed the model. There are *two* id systems -- a Banner
   student id (`806...`) and a Global id the LMS calls OrgDefinedId (`20...`)
   -- and an export carries one, the other, or both, so a student record keeps
   both and a merge matches on whichever it has. An LMS export also contains
   an instructor and a mentor row, so role filtering is not optional. A Banner
   summary workbook puts its header on row fifteen under a course-information
   block. And **email is only a weak key**: one student appears under two
   different addresses in two exports downloaded the same day, and the Google
   Form only ever saw the first -- so addresses accumulate rather than
   replace. Implemented in `classlist.py`.
3. ~~Whether `.xlsx` support is worth a dependency.~~ **Settled 2026-09-20:
   yes, `openpyxl`.** Banner and the seating charts both arrive as `.xlsx`.
4. ~~Whether `availability.toml` should carry the "how many skills" wording, or
   derive it.~~ **Settled 2026-09-20: derive it**, reusing the Control Center's
   own number-word table (0-40, where 0 means "any"). See 12.10.
5. ~~Whether the Apps Script API toggle is available on the institutional
   account.~~ **Settled 2026-09-20: it is, and it is now on.** `clasp` is the
   deployment path; the script lives in this repo and pushes from the command
   line.

### 12.10 The Control Center, and what replaces it

The existing system is a Google Sheet with a bound Apps Script. **It is being
retired.** Going forward there is a Google Form with a script attached to it,
and printit does everything else the Sheet was doing.

The script is the specification for the half that stays with Google, and a
useful record of behaviour that exists nowhere else.

| Apps Script function | what it does | where it goes |
|---|---|---|
| `coreCallSystem`, `refreshCallList` | rotating cold-call list with a per-student skip flag, re-inserting unchecked students at random positions | **GUI** -- a feature not previously on any list here |
| `randomizeSeating` | shuffle the roster into seats, filtered by section and by dropped | GUI, writing `seating.toml` |
| `shuffleSelectedStudents` | swap two selected seats, or shuffle more than two | GUI |
| `importStudentChoices` | join seating + roster + responses + the three selection modes + extras | printit, built -- minus the response join |
| `generateTexFile` | build `main.tex` | printit, built |
| `printAndReset` | append the run to a Printed sheet, then clear the settings | printit: the manifest and `record.db`; "reset" becomes "a job is one-shot" |
| `updateSelectionsForm` | push the week's slots into the form | the form-bound script, driven by printit |
| `emailMissingStudents` | templated mail to non-responders, substituting `$FIRSTNAME`, `$ASSESSMENT`, `$DUEDATE` and friends | later; the variable set is the spec |

**What `updateSelectionsForm` establishes:**

1. **It locates items by type and index** -- `getItems(CHECKBOX)[0]` and `[1]`,
   `getItems(SECTION_HEADER)[0]` and `[1]`. Inserting one section header above
   them silently retargets every write. This is the concrete argument for
   recording ids in `form.toml`; `FormApp` items expose `getId()`.

2. **Number words 0-40, where 0 means "any"**, in both lower case (body text)
   and upper case (the question title).

3. **Three limiter modes, not one** -- "At Most", "At Least", and exactly --
   each with a matching `requireSelectAtMost` / `AtLeast` / `Exactly`
   validation and its own help text. So `availability.toml` carries a `limit`
   alongside `choose`:

   ```toml
   [assessment]
   choose = 3
   limit  = "at most"     # at most | at least | exactly
   ```

4. **The no-skills-available state is deliberate.** One option reading "(No
   skills are available yet. Check back later!)" plus
   `requireSelectAtLeast(100)`, which makes the form unsubmittable. Preserve
   it rather than rediscovering it.

5. **The auto-attached explanation suffix is dead.** The script appends
   "(X will be included on the back side automatically.)" to a skill with an
   associated explanation. Section 10 deprecated that -- explanations are
   standalone outcomes now -- so it is not carried forward.

**What `importStudentChoices` establishes:**

6. **Responses are scoped to an assessment by date, not by a time window.**
   `filterArrayBySingleDateCriterion(responses, 0, 2, GetDate)` matches the
   month and day of the response's date column against the assessment date.
   That is what the "Confirm Skill Checkpoint Date" checkbox is *for*: it is
   the scoping key, not merely a nudge. A form accumulates responses all term,
   so `form pull` has to scope the same way.

7. **Latest response wins** -- sorted by timestamp descending, first match per
   student. This is what the 2026-09-18 run did by hand, so the tool inherits
   existing semantics rather than inventing them.

8. **Extras cycle through the version letters** (`allVariants[i % length]`).
   printit shuffles instead, which is what section 10 chose. Noted so the
   difference reads as intentional.

**Two more things the script settles, which were open questions here:**

9. **Response validation is already on.** `updateSelectionsForm` builds a
   `requireSelectAtMost(n)` validation and attaches it, so students cannot
   over-select today. The push must keep setting it, since the limit and the
   skill list change together.

10. **Nothing caps a response on the way back in.** `importStudentChoices`
    takes every choice in the response, appends the "append for everyone"
    skills, de-duplicates, and prints the lot. If a response somehow carries
    more than the limit -- a stale submission from a week when the limit was
    higher, say -- the existing behaviour is to print all of it. Keep that,
    and let the preview show the count rather than silently truncating.

**The script is kept verbatim** at `reference/control_center.gs` in the
`checkit-printit` repository, with a README saying what it is. It carries no
student data; that was checked rather than assumed.

**The Sheet also held state that now belongs to the course**: the roster
with dropped flags, the seating charts, the available-skills list with its
tick boxes, the Printed log, the email templates, and the run settings
(title, date, key count, extras count, the three selection modes). Those map
onto `roster.toml`, `seating.toml`, `availability.toml`, `record.db` and the
job's `publication.toml` respectively -- which is what 12.1 through 12.4
describe.

### 12.14 What the chart says about order (2026-10-10)

`seating.toml` is a flat sequence of `[[group]]` tables, each holding a
list of seats, and that list was being asked to mean three things at
once: the order the papers print, who is sitting next to whom, and
which chair at the table a seat is. One list can only do one of those
honestly.

It did not matter until the print order could differ from the seating
order. Then it contradicted itself in both directions at once: a table
seated A B A B round its four sides is fine, but printed 1 3 2 4 the
file reads A A B B, so the check reported two clashes nobody in that
room can see -- and the real pairs, the ones along the sides, were no
longer written down anywhere to check.

**The decision.** A `[[group]]` is the *table*. Its seats are listed in
the order they sit, which is the clockwise sweep from the top left, and
that order is never touched for printing. The stack is a separate thing
each seat carries:

```toml
[[group]]
seats = [{name = "Ada Lovelace", version = "A", at = 1},
         {name = "Alan Turing", version = "B", at = 3}]

[[group]]
seats = [{name = "Grace Hopper", version = "A", at = 2},
         {name = "Katherine Johnson", version = "B", at = 4}]
```

Ada still sits with Alan; the stack still alternates tables.

Three properties were wanted and all three hold:

* **An untouched room writes the file it always did.** `at` appears only
  where the stack is not the order the file already reads in. Handing
  out table by table with nothing reordered, those are the same list.
* **Every hand-written chart still loads unchanged.** The sort is
  skipped entirely when no seat claims a place, so the key is not merely
  handled but absent from the code path.
* **`print_by = "seat"` reaches the paper.** It means one walk round the
  room, which crosses tables, and no ordering of `[[group]]` blocks can
  express that.

Rejected: flattening every seat into one `[[group]]`. It would encode
the order and destroy the meaning, since `group` is what `collisions`
reads, and one group of twenty-five would call every neighbour a clash.

Two rules fall out of it. **The numbering is one sequence for the whole
file**, because a chart has no sections in it, only a comment saying
where one begins -- and all-or-nothing, because a seat with no number
prints last and a bare section ahead of a numbered one would be dragged
behind it. And **a seat with no `at` among seats that have one prints
last**, which is the rule an unplaced group and an unspotted seat
already follow.

### 12.15 The pin, and the shuffle (2026-10-10)

Two halves of one thing. A shuffle is only usable if some people can
be exempt from it: students with accommodations sit where they sit,
and a button that threw them across the room would be a button nobody
dared press.

**The pin is on the seat, not the student.** `seat.pinned`, optional
and boolean. What it means is "whoever is in this chair stays in it",
which is the thing an accommodation is actually about -- a place, not
a person. It is not the same word as `seating.Seat.pinned` in the
chart, which says a version letter was written down rather than
worked out.

**Where it lives on screen.** The bottom-right corner of the name
card, opposite the version letter and in the same `--solid` color:
both corners are the room having decided something about that card.
Only People mode draws one, because no other mode moves people. It
shows when set, on hover, and on the card currently in hand -- the
last of those being the one a finger can reach, since a touch screen
has no hover. Twenty-five permanently visible grey pins would be
noise nobody is looking for.

**One refusal, not four.** A person can be moved by dragging a card,
dropping onto a card, clicking a name, or clicking a chair. All four
reach `movePerson`, so that is where a pinned seat is refused; the
affordances are also turned off at each gesture, so the move never
looks available in the first place. A pinned card simply does not
drag, rather than springing back -- springing back looks like a
missed drop, and the point is that the drop was never on.

**What a shuffle touches.** The people already sitting down, into the
chairs nobody has pinned. Not the unseated rail, which is somewhere a
person was put on purpose. Empty chairs shuffle like anybody, or
every gap collects at one table. The version letters stay on the
chairs, because the coloring is of the room -- so the arrangement is
still legal afterwards and nothing needs re-coloring.

It runs on the server for the same reason the coloring does: a button
calls the function a command would, and these rules are worth a test.
Nothing is written -- the room comes back changed and unsaved, so an
instructor who dislikes the result presses Discard.

**Randomising only a selection was considered and is not needed.** It
is pinning everybody else, which already exists, inverted. Swap-two
was dropped for the same kind of reason: People mode already swaps two
people by clicking one and then the other.

**Where they live.** Both are rows in the corner button's drawer,
which People mode now has like Groups and Printing -- the same
contextual surface with different contents, which is what 12.13
asked for. The wand rather than a plus, because the rule is that a
wand means "asking the room to work something out", and that is what
a shuffle is.

**That last sentence is wrong as of 2026-10-11, and the wand is
gone.** See 12.17: the corner button is a `+` where the mode has one
primary action and a `⋯` where it has a list, and People has a
list. The wand was a symbol for a category -- "the room works
something out" -- which is a thing a reader has to be taught, and the
two apps anybody compares this to teach the opposite.

### 12.16 Say it in two words (2026-10-11)

**A control is labelled with a verb and its object, and nothing
else.** "Seat all". "Unseat all". "Shuffle room". "Unpin all". Not
"Seat all 6 standing", not "Clear every chair", and never a sentence.

Written down because it has now been asked for three times, each time
after a round of new controls arrived carrying explanations in their
labels. The pull is understandable -- a label is the only place the
writer is sure the reader will look -- and it is wrong, because a
menu of five rows is read as a shape before it is read as words, and
five sentences have no shape.

The rules that follow from it:

* **No counts in a label.** "Seat all", not "Seat all 6 standing".
  The count belongs in the tooltip, where it answers "all of how
  many?" for somebody who wondered.
* **No grammatical variation on a count.** A label that is "Unpin the
  one pinned seat" at one and "Unpin all 3 seats" at three is two
  labels, and the row appears to change identity as the room does.
* **A tooltip is a fragment, not a sentence.** "3 pinned stay put".
  It is a footnote to the label, so it says the thing the label left
  out and stops.
* **The house word wins over the plain one, once there is a house
  word.** The rail "unseats"; so does the menu, and so does the drop
  target. "Clear every chair" was a third way of saying it.
* **A caption on a drop target is one word** -- "Unseat" -- because it
  is read in the half second while something is held over it.

The test: read the menu as a column with the icons covered. If any
row takes longer than a glance, it is too long.

### 12.17 The canvas obeys canvas conventions (2026-10-11)

A fortnight of use found one kind of complaint over and over: the
canvas was *nearly* like every other canvas, and the gap was where
the friction lived. These are the decisions that closed it. The
common thread is that a design canvas is a genre with conventions
already, and inventing inside it is a cost paid by the reader.

#### The canvas has no edges

It used to be fenced to a box a little larger than the content, which
could not be dragged out of. The reason was good and the effect was
not: a room could not be laid out across the width of a screen,
because the fence arrived first.

**So: coordinates may be negative, and nothing clamps.** The model
never minded. Fitting and centring measure the content's own box, so
they work the same at any offset, and `section.canvas` is a record of
how far the room reaches rather than a limit on it.

What makes that safe is that **fit is the recovery, not a wall.** A
drag that throws a table somewhere surprising is undone by the thing
the user already knows -- press fit, see everything, drag it back.
A fence prevents the surprise at the cost of making the surface feel
small all of the time, which is the worse trade, and "I can't even
place things fully from one side of the screen to the other" is what
it sounds like from the outside.

#### The wheel zooms, about the pointer

Scroll up is in, scroll down is out, and the point under the cursor
stays under the cursor. Ctrl-click (cmd on a Mac) adds to a selection.
Neither of these is a feature so much as **the absence of a defect**:
a canvas without them reads as a prototype, because every tool the
user has ever zoomed in does it this way.

Holding the point under the cursor is worth one note, because the
obvious implementation is wrong in a way that only shows up after ten
clicks. Solving for the new pan in closed form requires being right
about every rectangle in the chain, and being an eighth of a pixel
wrong each time walks the subject visibly off the cursor. **Measuring
where the point actually landed and correcting by the gap is a fixed
point**, converges in one or two passes, and does not care which of
the measurements was the inaccurate one. See the notes of 2026-10-11.

#### One grey for everything the canvas marks

`--mark`. The accent color belongs to the chrome, where it means "the
state you are in"; on the paper it is just another color, landing
beside whatever the groups happen to be. Five things were wearing it
there -- a band, the desk a dragged seat would move to, the two hover
marks in the click-in-order quasimode, the badge a version would
trade with -- and each had invented its own inset, radius and dash
along the way, so there were four selection rectangles that looked
like four different ideas.

**One geometry as well as one color**, `--pick-out` and `--pick-line`
on `.deskwrap`. A reparent target is now visibly the same gesture as
a selection, asking a question.

#### Selection color answers "which one", and only when there is one

* **A single selected group wears its own color.** That is the
  question a selection answers -- which of these have I got hold of --
  and the group's color is the only thing on screen that already
  means that group.
* **A multiselection is grey**, and the members lose their handles and
  their own selection styling entirely. With more than one there is no
  "which one", so the question changes to "what is in the set", and a
  set is one shape with one ring. `isSelected` returns false while
  more than one thing is banded, which is what makes the handles
  disappear in one place rather than eight.
* **The ring is feathered**, tapering out the same distance a seat's
  selection does, because the two now had to look like one idea.

#### Glue and unglue

A group is **a set of seats**, not a shape. That was already true and
merging is the first feature that makes it obvious: `merge_groups`
folds two seat lists together, `split_group` regroups by desk, and
**nothing moves either way**. Two tables merged while apart stay
apart; they are one group that happens to span two desks.

What follows without any new code:

* one label, one color, one strip, one set of grips
* a drag moves the whole thing; a rotation turns it about the common
  middle
* **the seat letters need no special case.** A letter is swept
  clockwise from its *group*, so a merged group sweeps its whole
  arrangement as one ring and the lettering is already right

The strip carries the merge icon when more than one group is selected
and the split icon when the selection is a merged group. Drawn as the
two inner edges of adjacent tables with a filled arrow pushing in or
pulling out, after `]  [` and `}  {` -- because the first drawing was
legible at full zoom and a smudge at arm's length, and a strip is
read at arm's length.

#### A control exists only where the thing it edits exists

The by-seat print plan made this concrete. Ordering by seat, **a group
has no place in the stack** -- the stack crosses tables, and a
group's position in it is not a number that exists -- so that control
is simply absent from the group strip in that mode. A seat gains one
instead, because by seat a single seat is exactly the thing that has
a place.

The general rule, which is cheaper than it sounds: a control that
would edit something nothing reads should not be drawn. Greying it out
says "not now"; absence says "not a thing", which is the truth.

#### A strip field is editable exactly when it is stored

* `seat.version` is stored, so it is typable, and validated against
  the room's own version list -- a letter nothing prints would put a
  version in the chart that the build has never heard of.
* The **seat letter is derived** and is therefore not editable, and
  should not become so. It is swept from where the seat sits, which is
  the whole reason "re-letter when a seat moves" needs no bookkeeping.
  Making it typable would mean storing an override, and the room would
  have two answers to the same question.

Both are regular weight now rather than bold. Two bold characters
side by side shout at each other and say nothing about which is
which; the chair and the printer icons beside them already say that.

#### The corner button is two controls in one place

A `+`, accent filled, where the mode has one primary action, which is
always adding a thing. A quiet `⋯` where it has a short list
instead. This is Material's own rule -- a floating button carries one
action, and overflow belongs in a menu -- and it resolves the thing
that looked like a conflict: People wants an "add person" *and* a
menu, so add person is the first row of the menu. In this app it
redirects to the Roster tab, because adding a person is roster work.

#### What is actually left, 2026-10-11

The four items on the 2026-10-10 list are all struck through above;
this replaces it.

1. ~~Pinch zoom does not anchor the way the wheel now does.~~
   **Done 2026-10-11**, and it was three faults rather than one. The
   guess that it needed real hardware to confirm was wrong: synthetic
   touch pointers drive the handler, and measuring first found that
   neither `panPaper` nor `bandPaper` filtered `pointermove` by
   `pointerId`, and that nothing called off the one-finger gesture
   when a second finger landed. The anchoring is now one named
   function, `holdPoint`, which both the wheel and the pinch call.
   117 pixels of drift before, 0.03 after. See the notes of the same
   day.
2. **Nothing in Seating has been used on a phone.** Two-finger pan and
   pinch are written and have never been under a thumb. The layout was
   checked at 530px in a desktop browser, which is not the same test.
3. **Record** was the one view still entirely unstarted. It is now
   three -- Runs, Progress and Scans -- and is specified in section
   14. **Setup**
   still wants its boilerplate editor.
4. **The TOMLs want a pass.** They were designed before the GUI, in
   preparation for it; now that the GUI has settled there is almost
   certainly shape in them that no longer earns its place. The
   instructor's own words: more there needs reconsidering than the one
   `at` key that 12.14 added.
5. ~~One unexplained measurement.~~ **Explained 2026-10-11, and
   there was nothing wrong with the room.** `MouseEvent.clientX` is a
   `long`, so the browser truncates wheel coordinates to whole pixels;
   the harness was measuring a point up to a pixel away from the one
   the zoom anchored on, and such a point is *supposed* to move when
   the picture scales. Rounding the measuring point gives 0.03 pixels
   over fifteen clicks. The clue was the thing recorded as the puzzle:
   **a number that does not change when you change what it measures is
   measuring something else.**

## 13. The look of the app (2026-10-13)

**Status: in force.** Stages 1 to 3 are built and every tab now shares
one structure; stage 4 is the remainder. What is marked *settled* has
been decided by the instructor and should not be relitigated. What is
marked *open* is still a judgement call and belongs to him, not to
whoever is editing this file.

Section 14 is written against these rules and assumes them.

### 13.1 The problem this exists to fix

The GUI was designed end to end by Claude, and it reads that way. The
diagnosis is not that it breaks rules -- it mostly does not. It is that
**uniform treatment was applied where a designer would have made
judgements.**

Every section is a card. Every card is the same weight. Every
explanation is the same size as every other piece of text. Nothing is
emphasised, because nothing was *chosen* to be emphasised. The giveaway
on the old Overview tab was eight identical boxes in which the largest
word on screen was "yes".

Three secondary tells, all of the same kind: native OS form controls
left unstyled in a custom dark theme; explanatory prose everywhere a
human would have trusted the reader and cut; a three-column grid
holding eight items.

**The through-line of the instructor's own reactions to a dozen
reference applications**: everything he liked was row-based with
comfortable spacing (Linear, Things 3, TrueNAS). Everything he disliked
was either boxes-with-gaps (Sonarr, Sublime Merge, Home Assistant, our
Overview) or crushed rows (TablePlus). The target is **rows with air.**

### 13.2 What we take from Material and Fluent, and what we refuse

Both frameworks were consulted. They converge on five structural
points, and those are worth having:

1. Navigation placement follows destination count and window width.
2. Layout should change *shape* at breakpoints, not merely reflow.
3. Elevation is a ladder of surfaces, not a binary.
4. One accent-filled action per view.
5. Density is a named global setting, not improvised per screen.

**We take their structure and refuse their surfaces.** Their visual
defaults are precisely what makes software look like everyone else's --
boxy and dated in Fluent's case, spartan in stock Material's. Adopting
the reasoning without the skin is the whole point.

### 13.3 Settled

**The rail.** Navigation moves from a centred top bar to a left
navigation rail, with icons, collapsible to icons only. This is not a
preference: with seven destinations at desktop width it is what both
frameworks specify, and Material 3 Expressive has since dropped the
navigation drawer in favour of exactly this collapsible rail.

**No top navigation at all.** What survives at the top of a page is the
page's own title.

**No dashboard.** The Overview tab is removed. Its contents are
redistributed by *where you would act on them*: counts go in the
relevant page's header, configuration facts go to Setup, and anything
wrong becomes a warning -- a dot on the rail, and a strip at the top of
the page that owns the problem.

**Rows, not cards.** Cards are for a group that genuinely needs a
boundary. Lists are bordered rows. Nothing gets a card merely for being
a section.

**Filled checkboxes**, not outlines. Outline checkboxes read as too
much negative space at this density.

**Save state is a bar that appears only when dirty** (option c of three
tried). Absent when there is nothing to save.

**The page title is the editable field.** The Print tab had the job's
name and date rendered twice -- once as uneditable page furniture, once
as form fields further down, with a button between them that depends on
the date. One editable title carrying name and date removes the
duplication and puts the date above the control that needs it. The
section heading "This run" dies with it: every setting on that tab is
about this run.

**A second hue, with one meaning.** Amber means *something needs your
attention* -- the rail dot, the page-top strip, the unsaved badge. It
is not used decoratively. Green stays the accent.

**No jet black in dark mode**, and more grey steps than the two the app
has now.

**The greys are warm.** Measurably: the first drafts came out violet --
`#a6a2ac` is R166 G162 B172, blue highest and green lowest, and the
whole ladder carried that cast. The light theme has always been warm
(`#fbfaf8`), so a warm dark ladder makes the two modes siblings rather
than strangers. Neutral was the alternative and is still defensible;
violet was nobody's choice, it was an accident.

**Figtree**, over Inter, Source Sans 3, Atkinson Hyperlegible and IBM
Plex Sans. It is the roundest of the candidates without being a
consumer-app face, and it is the one that answers "inviting" -- the
numerals in particular soften a dense grid at no cost to legibility.

**The gutter is for settings-shaped sections only.** Not a layout for
the whole app. See 13.5.

**Glyphs are judged at their rendered size, by rasterising and
magnifying** -- not by looking at a screenshot, which the pane
downscales. The recipe is in `checkit-printit/tools/mockups/README.md`.
The first thing it overturned was the Settings gear: the comment in
`app.js` claimed a toothed outline could not survive 21px, which was
an assumption written as a finding. Five survive. The constraint that
is real is the white left in a valley, and it is bought by moving the
root circle out rather than by cutting teeth. See `CODEBASE_NOTES.md`,
"The Settings gear, and a claim nobody had tested".

### 13.4 Writing, which is where the character is

§12.16 already governs control labels: a verb and its object, nothing
else. It extends to the whole GUI.

**Never run facts together with separators.** `45 students · 22 in 820
· 23 in 830` is the single most recognisable tic in this codebase, and
it is the writer reaching for a separator because no layout was
designed. Three facts in a row with dots between them is a sentence
pretending to be an interface.

What to reach for instead, roughly in order: **an icon with a number**,
which costs no words at all; **small grouped pills** where the facts
are peers; **colour or weight** where one of them is the one that
matters and the others are context; and **putting the fact next to the
thing it describes** rather than collecting facts into a strip at the
top. A count that belongs to a section belongs in that section's
header row, not in a run-on with two other counts.

The run-on is occasionally right -- for genuinely equal, genuinely
minor metadata, three items at most. It is not the default, and it
must never be the first thing reached for.

**Plain underlined text is not how a function looks.** The
instructor's rule, and a standing one: an underline says *this
navigates*, and every control in this app does something instead. A
column of underlined words reads as a paragraph that has been marked
up rather than as a set of controls. Quiet buttons -- no border at
rest, a surface on hover -- and for an action that repeats down every
row, an icon: grey at rest so the column stays quiet, the accent only
on the row under the pointer. `tests/test_gui_markup.py` enforces it.

**An action outranks reference data.** When a table runs out of width
the instinct is to protect the data, because data is what a table
looks like it is for. It is not: Email and SID are reference, and
dropping a student is the one thing the Roster *does*. Columns carry a
`rank` that says what survives a squeeze, and the actions sit second,
below only the name.

**Skill names come from the bank.** Each outcome in `bank.xml` carries
*two* strings: a short `<title>` ("Divisibility Statements") and a long
`<description>`, the "I can..." statement. **Titles belong in tables
and headers; descriptions belong in tooltips.** Nothing in the GUI
should invent, abbreviate or paraphrase either. `bank.description()` is
currently the only accessor printit has, which is why the long form
leaks into places that wanted the short one -- that is a gap to close,
not a style to follow.

**Explanations do not sit in the open.** The long paragraphs on the
Print tab were an AI's instinct to over-explain. An explanation belongs
behind a `?`. A short subtitle is permitted where the section genuinely
needs one; a paragraph is not.

**Say the consequence, not the event.** "17 will take the default" is
worth more than "17 did not answer", because what the reader needs is
what will print. Where two numbers are a pair, make the grammar
parallel: *28 answered / 17 didn't*.

**Empty states are the one place a utility may have a voice**, and the
cheapest source of the warmth this app lacks. "Inviting" here means
microcopy, empty states and the typeface -- not colour, not rounder
corners, not illustration scattered about. Those read as decoration,
which is the opposite of charm.

### 13.5 Structure

**Settings-shaped sections are annotated**: the section's name and its
`?` sit in a left gutter, the controls to the right. This is Polaris's
settings layout, and it works because the header is distinguished by
*position* rather than by shouting. **At narrow widths the gutter
collapses and the header moves above its controls.**

**Table-shaped tabs get no gutter.** Roster, Runs, Progress and Scans
are not settings
and must not pretend to be. The gutter costs about 120px of width
permanently, which a form does not miss and a table does: drawn both
ways, the same Roster column went from carrying a real skill name to
carrying a bare digit.

So the consistency this app keeps is **consistency of rule, not of
appearance**: a section whose content does not want horizontal space
gets a gutter; a section whose content does, does not. Two structures,
one reason, stated here so neither looks like an oversight later.

**Counters never live inside a heading.** "Open for retake — 0 to 29"
jammed three ideas into one line. The name goes in the heading, the
count sits right-aligned on the same row, the range belongs to the
control it governs.

**A long table scrolls inside the window, not the page.** With 45
rows the Roster's scroller was 2158px tall, which put its horizontal
scrollbar 1362px below the fold: sideways movement was shift-and-wheel
only, and the rightmost column -- the drop button -- could not be
reached at all. The table gets the window and scrolls within it, so
both bars are on screen and the headings stay put.

**Name and the actions are pinned**, left and right. Those are the two
a row cannot do without: which student this is, and the thing you came
to press. Everything between them scrolls.

**Spare width goes into the table.** A 1100px header above an 867px
table looked like the table had failed to load. Columns marked `grow`
take the slack up to their own maximum; Section does not, because a
300px Section is a worse table and not a bigger one.

**An empty column is sized for its heading.** `min` is what a column
wants when it holds something; `floor` is what it may be squeezed to,
and a column with no values anywhere starts there. `Prints as` is
empty on every roster here and was reserving 200px -- a fifth of the
table -- while Email was clipped.

**Slow work starts at boot, not at the click.** Measured on the real
course: `/api/skills` is ~700ms warm and 1.2s cold, `/api/google` is
**six seconds** the first time because it shells out to clasp. Both
now start when the app opens, behind the Roster, so the tab that needs
them usually finds the answer already there -- a warm switch to Update
form went from about a second to **3ms**. A request is kept as a
promise, not as data, so a second caller joins the first one instead
of making its own.

**Where a wait is unavoidable, show the shape of what is coming.**
Placeholder rows the height of real ones and as many as the list will
have, so the page has its layout before it has its content and nothing
jumps when the answer lands. Never a spinner, which says only that
something is happening somewhere.

**And they move.** 13.4's line about decoration names colour, rounder
corners and scattered illustration; a loading shimmer is none of
those, and it is not decoration, because it is carrying the one
distinction that matters here. A still grey bar is indistinguishable
from a real empty row -- "nothing is open for retake" reads exactly
like "this has not arrived yet", and on this tab the first is a
plausible state. The movement is what says which. Slow, low-contrast,
and off under `prefers-reduced-motion`.

Recorded because the opposite was briefly written here, as though the
instructor had ruled against animation. He had not: he had ruled
against underlined text for functions, and against decoration meaning
colour and corners and illustration. **Do not generalise one of his
rules into a neighbouring one he did not make.**

**A table's header row has its own surface**, so it reads as a header
without extra spacing.

**Columns collapse rather than disappear.** The variant column shows a
real editable control at full width and folds to a single icon when the
table is narrow.

**Numerals are tabular** everywhere a number sits in a column.

### 13.6 What Seats gives us, and what it does not

Seats is a canvas sandbox. The rest of the app is text and tables.
Importing its look wholesale would be a category error -- and the
instructor's own reaction proves it: Seats's floating islands are cards
with space around them, which is exactly what he disliked in Home
Assistant. They work over a canvas because the room must stay visible
underneath. In a text view there is nothing underneath.

| from Seats | verdict |
|---|---|
| two-word labels; tooltip carries the rest | **take** |
| a control exists only where the thing it edits exists | **take** |
| editable exactly when stored; derived things are not | **take** |
| an empty state is a door, not a sign | **take** |
| one neutral for what the system marks; accent reserved | **take, translated** -- accent marks the primary action and current location, never decoration |
| a ladder of surfaces | **take, translated** -- no canvas to float over, but one `--panel` is not enough |
| floating islands | **refuse** -- nothing to see through to |
| modes | **refuse** -- tabs are different data, not different verbs on one object |
| the corner plus | **refuse** -- a form has a natural home for its primary action |
| the geometric icon set | **refuse** -- those glyphs depict spatial operations; "Pull responses" has no picture |

### 13.7 The stages, and where they stopped

The work is staged so that payoff comes early and risk late. Direct
on `main`: the instructor is the only user, and asks for the usual
branch-and-merge procedure to be skipped.

| stage | what | state |
|---|---|---|
| 1 | token layer: surfaces, spacing, radius, type, font, native controls | **done** |
| 2 | the shell: left rail, no top nav, no Overview | **done** |
| 3a | a skill shows its `<title>`, not its description | **done** |
| 3b | Print tab: editable page title, `This run` dies, annotated sections, prose behind `?` | **done** |
| 3c | Roster: the counts question, and the `colgroup` arithmetic | **done**, with comments outstanding |
| 3d | Form, Setup | **done** |
| 3e | Record | **superseded by section 14** -- it became three tabs |
| 4 | save bar, warning strips, empty states, a microcopy pass | **done** |

**Settled in 3b:** an annotated section is a `.annot` grid -- a 200px
gutter holding the name and its `?`, the controls to the right, a
hairline between sections and no card. `annot-full` drops the gutter
for content that wants the width, which on this tab is the table and
nothing else; it buys the table 220px. The `?` toggles a `.hint-text`
and is wired by one delegated listener, so a section added later gets
the behaviour without being remembered. Below 860px the gutter
collapses and the header goes back above its controls.

**Settled in 3c:** the page header carries only the whole-table
total (`Roster` left, `45 students` right); the per-section counts
ride **section bands** inside the table, a thin full-width row
reading `820` with `22` right-aligned above that section's rows.
Bands are drawn only while the rows are actually grouped by section,
tested on the sorted rows rather than on `sorts[0].key`, so they
survive a descending sort and vanish when a sort interleaves the
sections. The table scrolls inside the window rather than making the
page tall, with the heading row, the Name column and the actions
column all pinned; columns carry a `rank` that decides what survives
a squeeze, and **an action outranks reference data**.

**Settled in 4:**

* **One save bar per tab, absent when there is nothing to save.** Four
  tabs had grown three arrangements of the same two buttons, one of
  them with no Discard at all, and the Print tab's bar sat there
  permanently with both buttons greyed. A disabled Save cannot say why
  it is disabled; an absent bar needs no explanation. The bar names
  its own scope -- "unsaved changes to this run", "to this course" --
  because the scope was the thing the old placements got wrong: the
  Update form's Save lived inside one section and wrote two.
* **A warning draws its own mark.** `.warnline::before`, not a `⚠`
  typed into the sentence -- two of eight had one, so warnings in the
  same report did not look alike.
* **An empty state is a door.** "This roster is empty" restated the
  blank screen. Each one now says what is missing and offers the way
  out: the import command with the course already in the `-c` flag,
  or a button that ticks "show dropped" for you.
* **Sentence case on every control.** Quiet actions were lowercase
  and prominent ones were not, which encoded the hierarchy twice --
  once in the case and once in the button style. The style keeps it.

**Settled in 3d:** Setup's "needs your attention" panel stays a card
while everything around it became an annotated section -- a boundary
is what says something is blocking you. The rule between sections is
visibility-aware, because Setup and Print both hide sections
depending on state.

**Settled during the build, beyond 13.3:** Figtree is vendored, not
linked. The greys are OKLCH 260, Seating's own hue, several steps
lifted unchanged. The rail is `.navrail` and carries the course name
at body size, matched to Seating's section toggle; its labels are
body size and its glyphs 21px. The count has left the rail.

### 13.8 Still open

* **The Roster's remaining comments.** The counts question is
  answered -- see "Settled in 3c" above -- and the instructor has
  further notes on that tab which he has parked in order to get all
  the tabs looking alike first. They are not written down here
  because they have not been given yet.
* **Section header treatment.** Six have now been tried across two
  rounds and all six were rejected. Parked deliberately: the
  instructor wants to judge it with a whole tab on screen, not in
  isolation, and it may turn out to need nothing at all.
* **Exact density**: row height and padding. `--t-base` is still 15px
  because turning it reflows every view; the midground target is
  roughly 36-40px rows, untested against 45 students.
* **The rail's collapse threshold.** It folds to icons below 900px,
  which on a narrow window means the labels are never seen. Right
  number unknown until it is used at a real window size.
* **A top strip, or none.** The top bar is gone and nothing replaced
  it. Whether the app wants a thin one for global state is open;
  three save-state placements were shown and (c), a bar that appears
  only when dirty, was chosen, which may be all that is needed.

---

## 14. Runs, Progress and Scans (2026-10-22)

Three new tabs, agreed with the instructor in a design round on
2026-10-21/22. His answers are recorded as decisions; what he did not
decide is in 14.8 and should not be guessed at.

This is the realisation of **6c**, which anticipated "a table-style
editor in the eventual GUI" and is otherwise unchanged -- including its
rule that the record **does not feed back into printing**. Progress
tells the instructor what has happened. It does not skip a skill
somebody has passed, and it does not prioritise one they keep failing.

### 14.1 Why three, and the order they depend on

They are three questions with three shapes, which is why the single
"Record" tab never got drawn:

* **Runs** -- what was printed, when, with which seeds.
* **Progress** -- where each student stands against each skill.
* **Scans** -- read the marked papers back in.

The dependency runs one way. Scans needs Runs, to know what a paper
should be. Progress needs Scans, because of the decision below.

**An attempt is logged when a paper is graded, never when it is
printed.** A printed paper for an absent student is not an attempt.
*Taken* means *present in the scan*, and it is the instructor's job to
pull absentees' and empty papers out of the stack before scanning.
That is a deliberate division: the app does not guess at attendance,
and the person holding the stack already knows.

So Progress shows nothing real until Scans works. The instructor has
his own system for this semester and is content to wait.

### 14.2 Runs

The old "Record" tab, renamed. It is about past runs.

**The data already exists.** `record.db`'s `run` table stores
`built` -- the real timestamp, which genuinely differs from the date
printed on the paper (the 10-19 run is dated the 19th and was built at
10:43:37) -- plus the run seed, the title, the date and the output
folder. Per-skill version seeds come out of the `printed` table; the
Extravaganza has 57 distinct skill/version/seed combinations. Two new
columns are needed and nothing else: **delisted** and **graded**.

**The list** is every run, newest first, showing title, date, build
time, run seed, papers, students, and whether it has been graded.

**Drilling in replaces the list with that run's page**, with a back
link, and previous/next so a run can be stepped through without going
back each time. Not an expanding row -- the detail is 50+ rows of
seeds and would push the list a screen and a half down. Not a side
panel -- the content column is about 900px and a split leaves too
little for the seed table. The same drill-in serves a single student
in Progress, so it is one pattern used twice.

The detail shows which skills were in the run, how many papers of
each, how many versions, and the version seeds per skill.

**Two actions, deliberately separate**, because merging them is how
somebody reprints last month's papers by accident:

* **Reprint exactly** -- the existing `build --replay`. Same students,
  same seeds.
* **Start a new run from these settings** -- the selection, variants
  and extras, drawn fresh against today's roster. **Warns** if the
  Print tab has unsaved work.

**Delisting** moves a run into a collapsed group at the bottom of the
list rather than hiding or deleting it. **A graded run cannot be
delisted** -- the option is not offered at all, rather than offered
and refused.

A graded run also offers **open in Scans**, to review what was read.

### 14.3 Progress

Students down the left, **all of the bank's skills** across the top --
not only the ones offered so far. Both sections together for now; an
app-wide section filter, shared with Roster, is a later job.

**Up to three facts per cell**: passed or not, how many passes, how
many attempts. 45 students by 29 skills is about 1,300 cells, so a
number in every one is a wall. Two rules cut it down:

* **A pass count only appears where the threshold is above 1.** Where
  one check passes a skill, "how many passes" says nothing that
  "passed" does not. This semester that is every skill, so the third
  fact disappears entirely -- and the design still holds next
  semester, when some skills need two.
* **An attempt count only appears when it is surprising.** Passed
  first time needs no number. Four attempts and still not passed is
  the thing worth seeing from across the room.

| state | the cell |
|---|---|
| never taken | empty |
| passed, first attempt | a tick, quiet |
| passed after several | a tick with a small count |
| not passed, one attempt | an empty box |
| **not passed, several** | **an empty box with the count, and the loudest thing on screen** |
| threshold 2, one so far | a half state and `1/2` |

**Passing is quiet.** The instructor's call, and the right one: a
gradebook is scanned for trouble, and 1,300 green cells would drown
it. **With an option to highlight recently passed skills** in the
accent, for the pass that has just come back from a grading run.
**Recent means the last two grading sets**, and the highlight can be
switched off.

**Thresholds live with the course, not the bank.** They change from
semester to semester and `bank.xml` is the shared, published file.
Default 1, overridable per skill.

**A single student drills in**, the same way a run does: their
history, when each skill was attempted, at which seed, with a link to
the scan.

#### What it became (2026-10-27)

Built as described, with four decisions that the sketch above did
not reach.

**A query is a corner dot, not a state.** The table above predates
the Query outcome. The instructor's call: it reads as not passed --
which it is -- and carries a small mark so the fact that he flagged
it for a second look does not vanish into the same box as an
ordinary blank. Offered as its own loud state and declined; a
seventh thing to learn costs more than the state is worth.

**An absence dashes the box.** Same restraint. "Did not sit it" and
"sat it and did not pass" both end in "offer it again", so they are
not separate states -- but the box drawn is the box on a paper, and
for an absence there was no paper. The tooltip says which it was,
because "not passed, 1 attempt" about somebody who never saw the
paper is simply a false sentence.

**The grid edits.** Clicking a cell opens every printing of that
skill for that student and lets him set any of them. His own
argument for it, made about scanning: "if it doesn't make it through
the scanning process for some reason, but I still have it in front
of me, I would want to be able to still input the result" -- which
is just as true in March about a run from October, when there is no
stack left to re-read. Driven off `printed`, so a run that was handed
out and never scanned is in the list with nothing against it.

**Recent is `graded`, not dates.** "The last two grading sets" is
answered by which runs have been read back, which the record already
records. Two runs sharing a date would have broken a date-based
answer, and dates are shared every time a redo is printed the same
day.

What is deliberately still missing: the section filter shared with
Roster, which 14.3 already called a later job.

### 14.4 Scans

The largest of the three and the one with real risk in it.

#### What arrives

Not a tidy stack. From the instructor:

* **Several PDFs**, because one is too large for the printer to email.
* **Both sides**, but not always -- **fronts and backs may land in
  different batches**.
* **Blank pages may be included.**
* **The papers are all mixed up.**

So page order carries no information whatsoever, and the two halves of
one sheet may not even be in the same file. **Every page has to
identify itself on its own.** That is what 14.5 is for, and it is why
the print change is on the critical path rather than being a nicety.

#### What a page already says

`printit.sty` prints, today: the student's name at the top left, `v`
and the version seed at the bottom centre, and -- **on the first page
of a skill only** -- the skill slug and the rounded box in the outer
bottom corner. The continuation style deliberately omits the box, with
a comment saying one skill should be ticked once. The box swaps
corners between left and right according to the page's side.

Two consequences:

* **Identity does not need handwriting recognition.** It needs a
  printed slug and seed read from a known corner, in a known font.
* **The mark does not need finding.** Its position is known, so the
  job is to crop a known region and classify it, which is far smaller
  than reading a page.

But a name printed at the top is not enough on its own, for two
reasons the instructor raised: a run can be printed with **blank name
lines**, and **a student can sit a skill without being in the run's
manifest** -- they pick up a spare. Both are handled in 14.5.

Blank padding pages use `\pagestyle{empty}` and so carry no footer at
all, which makes them identifiable by what they lack.

#### Reviewing

A grid of students against the skills in that sitting, which is close
enough to the Progress grid to share its parts. Each cell shows **the
cropped image of the actual box** beside the reading, so the
instructor confirms against the paper rather than against the
classifier's confidence. (This was already in the prototype; it is
recorded here because it is the thing that decides whether the tab is
trusted.)

#### Marks

The instructor uses exactly two: **a check whose tail comes out past
the box**, and **a `?` beside the box**. `?` is its own state, not a
note on a failure.

Other instructors will use other marks, so **states are configurable
per course** and a mark maps to a state. Whatever states exist,
**only the pass mark exports as a pass** -- see 14.6. Every correction the
instructor makes during review is a labelled example, which is where
training data comes from without anyone being asked to produce any.

Starting simple is fine: a tick against an empty box, inside a known
rectangle, is close to a pixel-density question. Store the crops from
day one so a classifier can be trained later on real marks rather than
synthetic ones.

#### Saving

One action, with the rest following from it:

1. Attempts recorded for each student and skill.
2. Passes recorded, against the course's threshold.
3. The runs involved marked **graded**, which also makes them
   undeletable and gives them the "open in Scans" action.
4. *(stretch)* Per-student PDFs into their own shared Drive folder,
   set up once a semester.
5. *(stretch)* An email to each student with the results and a link.

#### Storage

The original PDFs are kept untouched. Per-student output is **PDF**,
not images, because that is what gets shared and what a student can
read; images are a working step for the classifier and belong beside
the crops, not in front of the instructor.

### 14.5 What a printed page must carry

The print-side change this all rests on, and **the one piece that must
land before the first run of next semester** -- a paper printed
without it can only be scanned by reading text.

* **A machine-readable code in the footer**, carrying the run seed,
  the skill, the version seed and the page's index within that skill,
  plus the student id when the run has names. Splitting then needs no
  OCR at all, and a double-feed or a missing page is **detected**
  rather than silently filed under the wrong student.
* **The run seed, visible**, as a dashed suffix on the version in the
  bottom centre -- `v617-398621586`. The instructor's idea, and it
  means a loose sheet can be traced to its run by eye.
* **A student id field at the top**, beside the name: filled
  automatically when the run is named, and left blank to be written in
  when it is not. Printing it as one box per digit is worth doing;
  separated digits are the most reliable handwriting there is, and
  this is the only handwriting the system has to read.

That last one is what lets an unnamed spare be graded at all, and it
is why the manifest cannot be the only source of truth about who sat
what.

### 14.10 What was actually built for 14.5 (2026-10-24)

All three marks, with two deviations worth recording.

**The payload** is `C1-<runid>-<page>`, drawn 9mm square at error
correction level M. A format tag leads it, because Scans will meet
codes printed by a theme that no longer exists and a reader that
cannot tell which layout it holds has to guess.

It took three goes:

| | payload | size | level |
|---|---|---|---|
| first | `CIP1*<runseed>*<SLUG>*<vseed>*<sheet>*<page>*<sid>` | 15mm | L |
| then | `C1-<runseed>-<page>`, 17 characters | 11mm | L |
| now | `C1-<runid>-<page>`, at most 12 | **9mm** | **M** |

The second cut rested on run plus page being a unique key, everything
else being a lookup in the run's record. The argument was sound and
the lookup table did not exist -- see 14.11. The third fixed two
further things: a seed does not identify a run (14.12), and 11mm had
been carried over from a 33-module symbol without being revisited
after the payload shrank it to 21.

**9mm was measured, not reasoned.** Real pages at 200dpi -- the low
end of the instructor's copier -- blurred, skewed, noised and JPEGed,
with the decoder given the whole sheet to search:

| size | straight | skewed 4deg | photocopy of a photocopy | upside down |
|---|---|---|---|---|
| 11mm | 36/36 | 36/36 | 36/36 | 36/36 |
| **9mm** | **36/36** | **36/36** | **36/36** | **36/36** |
| 8mm | 36/36 | 36/36 | 30/36 | 36/36 |
| 7mm | 36/36 | 36/36 | 34/36 | 36/36 |
| 6mm | 36/36 | 36/36 | 0/36 | 35/36 |

Then 150 trials on the only condition that fails: 9mm reads 150/150,
8mm 134/150. The cliff is between 9 and 8, and what finds it is a
photocopy of a photocopy -- which is how a student who needs a blank
copy gets one.

**Error correction does not buy size.** At 8mm, level L reads
134/150, M 135/150 and Q 137/150. The failure is not bit errors; the
decoder either resolves the modules or it does not. The shorter
payload therefore went into *damage tolerance* rather than
millimetres: level M at the same 9mm, 15% of the symbol recoverable
instead of 7%, which is what a staple through the corner costs.

**A version-1 symbol holds 14 bytes at level M.** Past that the
encoder moves to version 2 silently, the modules shrink, and 9mm
stops reading. `test_the_symbol_is_still_one_version_1` counts the
modules off a render to hold that line.

**Installed into `mat-106-checkit` on 2026-10-25.** `theme.install`
will not overwrite a bank's own `printit.sty` without `--force`, by
design, so this waited on the instructor. Before forcing, both files
in the bank were checked against every packaged version in printit's
history and found byte-for-byte identical to one -- nothing of his
was lost.

Verified by building his real 10/23 job from the bank's own copy:
58 pages, every code read at 200dpi and resolving to the right page.
Committed in the bank, not pushed, and `checkit generate` not run.

Runs printed before this have `run_no` NULL and cannot be scanned by
code. They were printed without codes, so there is nothing to
recover.

### 14.11 The table the code keys into (2026-10-24)

The short payload rests on one claim: that run plus page is a unique
key, and the skill, the version, the sheet and the student are "every
one of them a lookup in that run's manifest".

**They were not.** `manifest.toml` records which `(skill, version,
seed)` were *drawn* -- four `[[paper]]` blocks and a `[[skill]]`
block, no students and no page numbers anywhere in it. The print
record's `printed` table has a row per student per paper, also with no
page. So a scanned code resolved to a run and a page number and then
stopped, and Scans could not have been started on top of it.

This was found by reading `manifest.py` before writing any of Scans,
and it is the third time this project has shipped a key whose index
was assumed rather than checked.

**Who knows which page a paper landed on.** Not Python: a skill can
run to two sheets, so page numbers do not exist until TeX has broken
the pages. The document therefore writes the table itself, as
`main.pages` beside the PDF:

    run*7
    1*student*806230254*W5*803*1
    mark*1*box*34926110*1819429*1780112*963539*399609
    2*key**N2*840*1

One line per page -- page, kind, student id, skill, version seed,
sheet within the skill -- and a `mark` line for each thing on it that
Scans has to cut out and look at. `*` separates because `-` occurs in
slugs.

**The marks** are `box`, `id` and `name`, recorded by `\cipmark` from
`\pdfsavepos` in scaled points from the page's bottom-left. The id
and the name are there for the blank-copy case: on a run printed
without names the student writes both, and review shows the two crops
side by side so the instructor has two independent reads of whose
paper it is.

The skill slug and the version are deliberately **not** recorded.
Both are already known from the page index once the code has been
read, and if the code cannot be read there is no page number to look
any position up by. A position only available when it is not needed
is not worth a line in the file.

**Written from the footer, not from a shipout hook**, and that is the
whole trick for padding pages. `\preparefornextstudent` pads under
`\pagestyle{empty}`, which has no footer, so a blank page writes no
line. Nothing detects a blank; the absence *is* the detection, and the
gaps in the sequence are the padding.

**`\setkind` is new**, and says `student`, `spare` or `key`. Nothing
on a printed page distinguishes the three and they are graded
differently: a key must never become an attempt, and a spare belongs
to nobody until someone writes an id on it. `main.tex` emits
`\providecommand{\setkind}[1]{}` so a bank still running an older
`printit.sty` compiles -- it then produces no index, and Scans says so
when asked to read the run, which is a better place to find out than
halfway through a print job.

**Proved on a real build, not in the markup.** A 58-page run against
mat-106, rasterised at 200dpi -- the low end of the instructor's
copier -- and every code decoded and compared to the index: 58 of 58.
Then a student was cut to one skill to force a padding sheet, and the
index came back with a gap at page 2, that page confirmed empty, and
page 3 belonging to the next student rather than to the shifted
remains of the first.

#### What this changes about the deadline

14.5's deadline is met when the bank is updated, and the file that has
to reach it is now this one, not the version committed earlier today.
**Running `install --force` before this landed would have printed a
term's worth of codes that resolve to nothing** -- which looks exactly
like a working code until the first scan.

### 14.12 The code names a run, not a seed (2026-10-25)

Raised by the instructor: *"technically the run number is the seed
and not the actual run. We may rerun that seed with a few
corrections."* He was right, and it was worse than he framed it.

`choose_run_seed` carries a replayed run's seed **on purpose** -- a
replay draws nothing, so inventing a fresh number would be a lie
about what was chosen, and the comment in the code says so. A replay
also writes into a new folder, which is a new `run_id` and so a new
row. **Every reprint therefore produced two runs sharing one seed.**
Not hypothetical: the real record had two such pairs when this was
found.

Ambiguity is the mild reading. A replay exists to *fix* something --
a misspelt name, a dropped student -- and that can change how many
pages each student gets. Two runs, one seed, **different
page-to-student mappings**. Resolving a scanned code by seed would
not fail; it would quietly attribute papers to the wrong students.

**The decision.** The record allocates a `run_no` per course, the
code carries that, and `meta.last_run_no` is a high-water mark so a
deleted run's number is never issued again. Rebuilding into the same
folder keeps its number, because one folder is one printing event.

Two things fall out of it:

* **The code got shorter.** A run number is 1 to 3 digits where a
  seed is 10, which is what made level M affordable at 9mm.
* **No record, no code.** A build with no course, or
  `build --no-record`, allocates no number -- and then `\setrunid` is
  not written at all, which switches off the index and the symbol
  together. A code naming a run that was never recorded would be
  worse than no code, because it looks readable right up until the
  scanner.

**What is still open:** a run number is unique within a course, not
across courses, because the record is per course and Scans is
course-scoped. If Scans ever reads a stack spanning two courses it
will need the course as well.

**His direction, 2026-12-18** (not yet a design): the leading `C1` is
a format tag (14.10), and he does not want a code's layout ever to need
reworking mid-semester. A course should carry the version of printit
that made its codes, so Scans knows how to read them, with older
layouts kept as a legacy translation in the app; and the code's leading
slots should name the course or bank the paper came from. Roadmap 12.

### 14.6 Brightspace

Rewritten 2026-10-22 against a real export from the live course
(`MAT106-820`, 60 columns, 22 rows). Most of what general research
suggested was wrong for this course, so **the file is the
specification, not the documentation.**

#### What the real file looks like

* The identifying column is **`OrgDefinedId`**, first. There is **no
  `Username` column and no name column of any kind** in a grades
  export.
* Skills are **`<slug> Grade Symbol <Selectbox MaxPoints:1
  Category:...>`** -- *Grade Symbol*, not the *Points Grade* the
  guides describe, because these are selectbox items.
* The two values in use are **`🏆Pass`** and **`💭Not Yet`**, emoji
  included.
* Last column **`End-of-Line Indicator`**, `#` in every row.
* UTF-8, no BOM, LF line endings.
* Three categories: Core Skills Progress (22), Explanation Skills
  Progress (7), Modeling Math Videos Progress (8).

#### A blank cell is not missing data

**The subtotals count the cells that are filled in.** Verified on all
22 rows: `Core Skills Progress Subtotal Denominator` equals the number
of non-blank core cells, and the Numerator equals the number of
passes.

So writing `💭Not Yet` into a blank cell **raises that student's
denominator and lowers their grade.** A blank means the skill does not
count for them yet.

**The export must only write a cell where the student has actually
attempted that skill, and must leave every other cell exactly as it
found it.** This is the single most dangerous thing in the feature.

#### Rows and columns printit must not touch

* **`-DoNotUse` rows.** The export contains one: the same base id as a
  live row, a retired enrolment. More generally, **printit never adds
  or removes a row** -- it fills cells in rows that are already there.
* **Columns it does not own**: the videos `V1`-`V8`, the formula
  totals, the subtotal numerator/denominator pairs, Final Course
  Grade, Midterm Grade Estimate, Final Exam Percentage, PAHW, Tokens,
  the Calculated and Adjusted Final Grade pairs, and the grading
  scheme reminder. An unrecognised column is left alone, always.

#### The two lists do not match, and will not

Comparing the bank with this export:

* 28 slugs match exactly.
* **`FCP` is `Fundamentals Checkpoint` in Brightspace**, spelled out,
  and sits outside any category. It needs a mapping.
* **`F5-E` exists in Brightspace and not in the bank** -- the outcome
  folder is there but the slug is not published in `bank.xml`.
* The eight videos are not printit's business at all.

**Settled: match on slug, then ask.** Where a slug matches a column,
use it. Where one does not -- `FCP` against `Fundamentals Checkpoint`
-- **ask the instructor whether a column already exists, and let him
pick it from the columns that went unmatched.** The answer is
remembered.

That is better than a hardcoded table of exceptions, because the
exceptions belong to a course rather than to the tool: another
instructor's bank and another institution's gradebook will disagree
in their own way. Anything still unmatched after that is left
untouched.

#### There is no way to identify a student yet

**This is the blocker.** Brightspace uses a 10-digit `OrgDefinedId`
prefixed with `#`. The roster carries a 9-digit SID. **The overlap is
zero**, `alt_id` is empty for all 45 students, and the grades export
carries no names to fall back on.

**Settled: a classlist import.** A CSV from the LMS is imported once
a term, the id is stored on the roster, and the Roster tab shows it in
a column called **LMS ID** -- named for the job it does rather than
for Brightspace, since the next institution will call it something
else.

Matching the import's rows to the roster is the same reconciliation
problem a class list import already has, and should use it.

#### What export therefore is

Not "generate a CSV". It is: **take the file he exported, fill in the
cells we have a graded result for, change nothing else, hand it
back.** Same column order, same rows, same untouched values, UTF-8
out.

#### What counts as a pass

The instructor's rule: **the pass symbol passes, and everything else
does not.** A `?`, a blank, and any mark another instructor invents
all export as `💭Not Yet`. Nothing exports as "partial".

### 14.9 Matching a student to Brightspace (decided 2026-10-24)

The blocker that had held 14.6 since 10-21, and the answer is neither
of the two options that had been written down.

**The instructor imports a CSV with two useful columns**: the LMS id,
and something this tool already holds -- an email address or a SID.
The join is on the second, and the first is what gets stored.

Why this and not the alternatives:

* *A classlist import once a term* assumed the LMS id arrives with the
  registrar's data. It does not have to, and tying the id to a
  whole-roster import makes a fifteen-second correction into a
  re-import.
* *`Username` from the grades export* assumed one particular column of
  one particular export would always be there and would always be the
  join. Reading a real export on 10-22 is what put that in doubt.

What it needs:

* The import names its own columns. Which column is the id and which
  is the join key are **chosen by the instructor at import time**, from
  the headers actually in the file, rather than matched against a list
  of names the tool hopes to see. The same rule `form map` already
  follows: ids, not positions, and nothing guessed.
* A join on email is case-insensitive and tries every address the
  roster has seen, which is `Student.all_emails()` and already exists
  for exactly this reason.
* A row that matches nobody, and a roster student no row matches, are
  both **reported rather than dropped**. That is the `form pull`
  pattern, and the same reasoning: a silent near-miss is how a student
  goes missing from an export.
* Where it is stored: `Student.alt_id` already exists and is
  documented as "the other id system, when an export carries it". No
  new field.

Still to decide, and smaller than the thing it unblocks: whether a
second import updates ids in place or refuses when it disagrees with
one already held.

### 14.7 Build order

1. ~~**Runs.**~~ **Done 2026-10-24.** The list, the detail page,
   delist/graded, reprint and reuse.
2. ~~**The page marks (14.5).**~~ **Done 2026-10-25**; see 14.10.
   **Installed in mat-106 and pushed 2026-11-05**, so every paper
   printed from that bank from now on carries them. What Scans can
   rely on:

   * every page carries `C1-<runid>-<page>`, 9mm, level M;
   * `main.pages` in the run folder maps page -> kind, student,
     skill, version, sheet;
   * the same file gives the rectangle of the grading box, the id
     field and the name, for cropping out of a scan;
   * the run number resolves to exactly one run, even across
     reprints that share a seed;
   * `pypdfium2` renders a scanned PDF and `zxing-cpp` reads the
     codes off it; both are already dependencies.

3. ~~**Scans.**~~ **Done 2026-10-27**, and rebuilt 2026-11-02/03
   into the shape section 16 describes: two sortable tables instead
   of three stacked lists, re-matching, a mark track, and a save that
   refuses an undecided row. Cropping, classifying, the review grid
   and saving are all in. A paper printed without a name finds its
   own student from the id grid.
4. ~~**Progress.**~~ **Done 2026-10-27.** The grid, thresholds, the
   recent highlight, and a drill-in that edits. No section filter --
   that was always a later job.

### 14.8 Still open

Three of the five that were here on 10-21 are now answered and have
moved into the sections above: what "recently" means (the last two
grading sets, toggleable), how a custom mark exports (only the pass
mark passes), and what Brightspace actually wants (14.6, rewritten
against a real file).

What remains:

* ~~**How a student is matched to Brightspace.**~~ **Decided
  2026-10-24.** Neither of the two that were on the table. The
  instructor supplies a CSV holding the LMS id in one column and
  something printit already knows in another -- an email address or a
  SID -- and the import joins on that. See 14.9.
* ~~**Where thresholds are stored**~~ -- a new course file, or a table
  in an existing one. **Settled, 2026-12-15.** The passes each skill
  needs are in the course's own `course.toml`, under `[passing]`, as
  built: a decision about one semester's class. Asked, he read the
  question as the scan's own thresholds (what counts as a mark, a
  blank, a readable code) and said those belong to the app itself; they
  are, as constants in `scans.py` and `digits.py`. If they are ever made
  adjustable, that is a printit preference, where his overall settings
  are, not a course's.
* ~~**How much classifier to build.**~~ **Decided, and it fell in
  two different places for the two readings.** The grading box is
  geometric and always will be: what separates a tick from the
  printed form is that the instructor's pen is *coloured* and
  everything else in the crop is grey, which no model is needed for.
  The handwritten id is a trained one -- 372KB of numbers in
  `digits.npz`, trained by `tools/train_digits.py`, inference in
  numpy so nothing new installs. He chose that on 2026-11-03 over
  installing a model runner or writing shape rules by hand.
* ~~**Whether Scans can place a page whose run is unknown**~~
  **Decided 2026-12-15, his words:** a page with no code goes where a
  blank page or an unreadable code already goes, and needs nothing
  else. -- an old
  paper with no code, from before 14.5 ships. Everything printed to
  date is such a paper, so this is not a corner case for the first
  term that uses Scans.
* **Whether a run number needs its course.** It is unique within a
  course and Scans is course-scoped, so today it does not. A stack
  spanning two courses would need one. See 14.12.
* ~~**What the Scans tab does with a spare.**~~ **Read
  automatically, 2026-11-03.** The grid is found by its own top rule,
  the nine cells are read, and the result is matched against the
  roster rather than looked up as a number -- so the name lands in
  the name column the way a printed code's would, with the section
  filled in. The handwriting beside it is ringed in warning yellow,
  on those rows and no others, because they are the only ones where
  it is the sole check. A grid that cannot be read clearly enough
  leaves the row blank for him rather than guessing.

  Spares also *appear* on the tab now. `_review_rows` grouped on
  `kind == "student"`, so a spare -- printed with an empty name for
  exactly this purpose -- was dropped and could not be recorded at
  all.
* **`F5-E` is to be added to the bank.** Still open, and sharper
  than it was. `outcomes/F5-E/` exists, and `bank.xml` *does* mention
  the slug -- but inside an `<associates>` block, pointing at
  `outcomes/F5`, and **nothing reads `<associates>`**: the word does
  not appear in `dashboard/checkit/` or in printit outside a doc
  test. So it generates nothing and publishes nothing, and
  `assets/F5-E/` has never existed. It needs a real `<outcome>` entry
  with `<path>outcomes/F5-E</path>`, the way F2-E has. A
  `mat-106-checkit` job, before the export is written.

---

## 15. Roadmap (2026-10-22)

**Moved to `../checkit/ROADMAP.md` on 2026-11-17**, which is now the one
list of what is left in every repo. The section as it stood is kept
word for word in `CODEBASE_NOTES.md`, "The design document's section 15,
as it stood before 2026-11-17".

## 17. The Progress tab (2026-11-05)

Read before changing anything on that tab. What is here was settled
after driving it on a 24-student, 29-skill course built for the
purpose -- the only course with real data has real names in it, and
no demo course on the machine had a single attempt recorded.

### What was found

**The record behind it is sound.** Audited against the live MAT 106
file: no attempt without a run, no printed row without a run, no run
number used twice, `meta.last_run_no` and the highest `run_no` agree,
and no run marked ungraded while holding marks. `write_run` keys on
the output folder, so building into one twice is a single event.
`save_attempts` upserts on (run, student, skill), refuses an unknown
outcome, marks the run graded in the same transaction, and reports a
pair missing from `printed` rather than dropping the decision.

**The grid has no sorting at all.** `makeSorter` -- the stacked
machinery the Roster and both Scans tables share -- is not wired to
it; `renderProgress` builds its head and body by hand. No section
bands either, and no name-order swap, so Progress and the Roster can
show names in two different orders at once.

> **Closed.** `progressSort` is a `makeSorter` over
> `progressColumns`, which now holds the name column (with the
> Roster's `swapby` control in its heading), the section column and
> one column per skill, each sorting worst-first by `cellSortKey`.
> Checked on 2026-11-08 by clicking the Section heading **with a
> real pointer**: the headings came back `Sec` with priority 1 and
> `last name` with priority 2, and two section bands appeared.
>
> `element.click()` reported the opposite -- nothing moved -- which
> is the footgun this repository already has written down: it runs
> a handler without hit testing or any ancestor's listeners, so it
> can report either answer regardless of the truth. It was believed
> for one round here before the real click was tried.

**Six of the seven cell states draw no glyph.** Only `passed` has
one, a tick. The rest are told apart by CSS: a 13px outlined box, a
dashed one for "never sat", an amber border and background for
"stuck", a 5px corner dot for a query. Two consequences worth fixing:
"never printed" and "printed, not passed" differ only by whether that
box is drawn at all; and **the number beside a tick means two
different things** -- `2` is "passed on the second attempt", `2/2` is
"two of the two passes needed", same place, same styling.

**The name column and the header already stick** while the grid
scrolls, both measured. Nothing to do there.

### Decided: columns stay as they are, for now

At 29 skills the grid is mostly blank -- in the demo, 596 of 696 cells
are `none`. The obvious answers are hiding skills nobody has been
printed, or a skill picker in the toolbar.

**Neither, yet.** Which skills are live is moving out of the Update
form tab to somewhere of its own, and the grid's columns will come
from that when it does. Building a second way to choose them now
would be the thing this codebase keeps doing: two mechanisms for one
decision, and the one nobody looks at drifts.

### The drill-in: what it has to lay out (2026-11-07)

Blocked until now on content that was not settled. It is settled.

Per paper, oldest first, for one student and one skill:

| | |
|---|---|
| when | the run's date |
| which job | title, and the run number |
| which paper | version and seed, so the sheet can be found |
| what the reader said | `reading` -- beside what he decided |
| what he decided | the outcome, set here and saved on the click |
| the picture | `scan` and `scanPage`, when the stack is still here |
| flags | `rebuilt` (the seed is not what was printed), `delisted` |

Papers printed and never scanned are in the list -- `history` is
driven off `printed` -- which is the point: that is a sheet he may
be holding.

**What it must not do**, from section 13 and from the current one
breaking all three: run facts together with separators
(`Checkpoint 1, version A, seed 998` is the banned tic verbatim);
say with a sentence what a layout can say (`scanner read it as
empty`); or put an explanation in the open rather than behind a `?`.

Three layouts were drawn against the real stylesheet -- rows with
air, a table, and a timeline -- and the timeline is the one to
build: it is the only one that shows the *shape* of a student's
attempts, which is what he opens this to see. Still open: whether it
stays a modal or becomes a side panel with next/previous, which
changes the width the layout gets.

### Three fly-out timelines, drawn (2026-11-07)

A panel, not a modal. The grid stays visible behind it and the cell
it came from stays lit, so working down a column after a scan does
not mean closing and reopening one dialog per student. That costs
width -- about 400px against the dialog's 620 -- and the width is
most of what separates the three.

Two fields were dropped before drawing:

* the **version letter**. It tells one paper from the other versions
  of a run. In a list of one student's own papers there is nothing
  to tell apart.
* **what the scanner read**. The final mark is the answer; the
  reading is how it was arrived at, and belongs where a disagreement
  is being looked into, not in every row for ever.

The code is `tools/mockups/drillin.js` in checkit-printit, and it
draws inside the running app with the app's own stylesheet, so these
are the real marks at the real sizes. All three share a header
(name, section, skill pill, the grid's own verdict) and a footer
that steps to the student above or below.

| | shape | per paper | holds |
|---|---|---|---|
| **A** node and card | dot on a rail, card beside it | date / run and number / a labelled `SEED` row with *see the paper* beside it / the mark track | 4 attempts |
| **B** tight | same rail, two lines a paper | date and seed on line one, run and the mark track on line two; the paper is an icon | 8-9 attempts |
| **C** the work itself | the scanned page is the node | thumbnail with the mark as a corner badge, then date / run / seed / mark track | 4 attempts |

**A** is the most legible and the least dense. Nothing is run
together with commas, which is the tic section 13 bans, and the seed
gets a key above a value rather than a `seed: 998`.

**B** fits a whole term without scrolling, which matters for a skill
a student has attempted eight times. It is also the one with no
slack: at 400px the right-hand group (paper icon plus four marks)
wants about 210px and leaves 190 for the date and the run, so a
longer run title will crowd it.

**C** is the only one that answers what he said the paper is *for* --
seeing how the working changed -- without opening anything. It costs
the most vertical room per attempt and needs a real page render
behind it, not a cutout.

### Built: the drill-in is a panel (2026-11-08)

C, with the header of H3. Drawn in `tools/mockups/drillin-c.js`
before it was built, which is why the sizes below are measured
rather than guessed.

Four things came out of the panel after it was drawn:

* **the seed.** It is how an exercise is found again, which is a
  thing to look up when a question is wrong, not a thing to read
  down a list of four attempts.
* **the version letter.** It tells one paper from the other versions
  of a run. Among one student's own papers there is nothing to tell
  apart.
* **the attempt number.** `#1`, `#2` counted out loud what the
  timeline had already said by putting them in order.
* **the scanner's own reading.** The final mark is the answer; the
  reading is how it was arrived at, and belongs where a disagreement
  is being looked into.

What is left per attempt is the page, the date, the run, and the
mark -- and with the seed and the number gone the mark track comes
up directly under the run with nothing between.

**The page is the control.** Not the words "see the paper": a
control standing in for a thing should look like the thing, and a
phrase where a control belongs is the tic section 13 bans. Clicking
one opens the whole page in the viewer the Scans tab already uses.
Where nothing was scanned there is no picture to click, and the
empty dashed frame says so without a sentence.

**The page has no height of its own.** It is a grid item, so it
stretches to the row, which means it ends exactly where the track
ends -- the bottoms line up without a number being chosen. The row
comes out 76px for a 54px-wide page, a ratio of 0.71, which is about
what a letter page is, so it keeps looking like a page without being
told to.

**The track is one size down from the Scans table's**, 28x22 against
34x26. In the table it is the widest thing in a row of plain text
and carries the column; in the panel it sits under two short lines
beside a small page, and at the table's size it was the loudest
thing there.

**Headers considered.** The awkwardness of the first draft was two
separate things: the name and section were stacked, making a tall
row with little in it, and the right-hand half was empty. H1
(tightened) fixed only the first. H2 put the cell's verdict in the
empty half as a stat -- shortest, but it made the verdict compete
with the name for what the panel is about, and the verdict is
already visible in the cell that was clicked to get here. H3 won:
the name on its own line, then a tinted strip carrying slug, title
and verdict. It is the tallest, and the only one where the student
is plainly the subject and the skill is plainly context. Said with
the layout, not with a label.

**It takes width rather than floating over.** The first build fixed
the panel to the right edge, over the grid. That was wrong, and the
reason it was wrong is the reason the drill-in is a panel at all:
the cell it came from stays lit so you can work down a column, and
an overlay hides exactly the right-hand columns. Measured on a 24 by
29 grid at 1400px: a cell at x 1015 sat under a panel starting at
1000, and the grid lost about two columns across every visible row
with no way to reach them but to close the panel.

`body` was already a flex row -- nav rail, then `main` at
`flex: 1 1 auto; min-width: 0` -- so the panel became a third item
beside them. No margin on `main`, no JavaScript. `main` is capped at
`max-width: 1100px`, so above about 1690px of window the panel costs
the grid nothing at all; below that the grid narrows and keeps every
column reachable by scrolling sideways, which it already did.

Below 900px there is no width to share, so the panel goes back to
covering. Material's side sheets and Liferay's sidebar both switch
at about there, for the same reason.

What the field does is split, but split by purpose rather than
fashion. Overlay is the default for a temporary, focused, mostly-read
task -- Material's modal side sheet, Carbon's shell right panel.
Push is what gets recommended where both halves are worked at once,
and Workday says the case almost exactly: where the panel edits
content within the page, keeping it open and resizing the page
content may be ideal. That is this panel -- it sets a mark, and the
grid behind it is what shows the mark.

**One thing push brought with it.** Narrowing the grid can scroll
the lit cell off the right edge -- losing sight of it by scrolling
rather than by covering, which is the same failure wearing a
different hat. The panel scrolls it back into view on open, and
again after the grid is redrawn by a saved mark.

**240px.** It was 400 from the mockup, where the panel was drawn
against a 620px dialog to show what the narrower shape cost, then
320, and both were read off the wrong thing.

The width should come from whatever cannot give way, and only one
thing here cannot: the mark track is 117 when it carries four
stops. The page beside it is 58, the gap 12 and the padding 32, so
219 is the floor and 240 is that with a little air. Measured across
fourteen students, the widest date is 99 and the widest student
name 93, both inside it, and a run title wraps.

320 came from the strip, which wanted 295 at the time. But the
strip holds the skill's title, which wants 434 for a long one and
has an ellipsis -- so it would have asked for any width it was
given. A part that can give way should not set the width. Both the
title and the student's name ellipsize now, with tooltips, so the
grid never pays for a long one.

**The header shows the cell, not a sentence about it.** It said
"1/2 passed" or "passed" or "no passes yet". It now draws the same
glyph or the same bare fraction the grid drew, wearing the same
state and tone classes, so an amber cell is amber in the header and
a red one red. A cell with nothing recorded shows nothing, which is
what the grid does too. The words moved to the tooltip, which is
`describeCell` -- the same sentence the cell itself says when
pointed at.

That is one declaration per colour, not two: the drill-in's class is
named beside each `td` in the grid's own rules rather than given a
copy of the values.

### Decided: the cell vocabulary (2026-11-07)

Seven states drawn as outlined boxes became five marks, agreed cell
by cell. **No box, plain or dashed, anywhere.** The two glyphs that
are not a tick come from the app's existing icon set -- `fail` and
`query`, the same ones the drill-in's mark track uses -- so a cell and
the control that sets it show the same shape.

**A sitting is an attempt that is not an absence.** "Did not sit" is
still recorded and still shown in the drill-in and the tooltip, and is
invisible to everything else: it changes no glyph, no highlight and no
sort. A cell whose only attempts were absences is a blank cell.

The glyph, first match wins:

| | |
|---|---|
| no sittings | nothing at all |
| `passes >= threshold` | a tick, and no number |
| `passes > 0` | the fraction `passes/threshold`, and no glyph |
| the most recent sitting was a query | `?` |
| otherwise | `✗` |

**A tick never carries a number.** `✓2` meaning "passed at the second
go" and `✓2/2` meaning "two of the two passes needed" were the same
shape in the same place saying different things. With counts gone from
the tick, a fraction is the only number on the grid and can only mean
one thing. How many goes it took is in the drill-in.

**A query only replaces what there was nothing else to say.** It takes
the place of the `✗`, never of a fraction and never of a tick: a cell
part way through has a number worth more than the fact that the last
paper is in question, and a skill already passed is settled. The amber
background is what carries an open question in those two cases.

The background, at most one:

| | |
|---|---|
| green | passed, and passed in one of the last **N** graded runs |
| amber | not fully passed, and some sitting was a query |
| red | no passes at all, and **R** sittings or more |

**Amber beats red** where both apply. A query means the cell is not
decided yet, and "this student is stuck" is a judgement the query may
overturn. One line to flip if that reads wrong in use.

Green cannot collide with either: it needs a pass, and both the others
need the skill unpassed.

**N and R are the person's, not the course's.** Kept in
`localStorage` beside `filedNames`, for the reason already written
against the old "light up what just came back" switch: how the grid is
lit is a preference of whoever is reading it, and two people looking
at one course should not fight over it. Nothing is written to the
record, so the tab stays read-only and needs no save bar.

`N = 0` is off, which is what the switch it replaces did by default.

**The toolbar is the legend and the legend is the control.** A tick
box, a sentence explaining it, and a muted note saying "the last 2
grading sets" were three things saying one thing -- and `#progress-key`
was an empty span that nothing ever filled. One strip now: each mark
beside its own short label, with the two numbers editable where they
are read.

### Decided: the grid stays about results

`record.progress()` reads `FROM attempt`, so a student-and-skill that
was printed and never graded has no cell and reads exactly like a
skill never offered. On the live record that is **456 of 542 pairs**.

The data is there -- `printed` holds it, and `history()` already uses
it, which is why the drill-in knows and the grid does not.

**It stays out of the grid.** The grid is about results; the drill-in
is where a paper printed and never marked is visible. Making it a
cell state would put a mark on 84% of the grid, and a mark on 84% of
anything is a background.

## 16. What the Scans tab shows after a read (2026-11-02)

**Written down because it was lost.** This was agreed from three
mockups over a couple of messages, built a day later from a one-line
description of it, and came out wrong in four ways at once -- no
glyphs, chips in the page header instead of on the job, a card that
was not a card, and wordier than what it replaced. The design lived
only in the conversation, and a conversation is not a place to keep a
decision. It lives here now.

**The rule this leaves behind: a mockup that is agreed gets written
into this document before it is built.** Not into the commit, not into
the notes -- here, where the next piece of work reads it.

### The job header

One card per print job the stack came from.

    +---------------------------------------------------------------+
    |  Skill Checkpoint   10/26                                      |
    |                                                                |
    |  62 matched   1 blank        [(x) 24 missing]  [(?) 2 unmatched]|
    +---------------------------------------------------------------+

* **A card**: panel background, hairline border, `--r-md`.
* **Title** at `--t-lg`, then the date **`m/d`** in `--muted`. Not the
  long spoken form -- that belongs on Update form, where it matches
  the wording a student ticked.
* **Settled facts, plain text, left**: `62 matched`, then `1 blank` in
  `--muted`. Matched counts **papers, not sheets**: a double feed puts
  one paper through twice.
* **Work, as chips, right**: `--warn` on `--warn-soft`, filled rather
  than outlined, because the outlined `.chip` is how the app says "a
  small fact" and this is the opposite. Each carries the mark he would
  make on the paper himself -- the struck-through sheet (`absent`) for
  one that never came back, the `?` (`query`) for one that could not
  be placed. **Absent at zero**, never "0 missing".
* **A chip never wraps.** A card two rows tall with one word on the
  end of it is the thing this layout exists to avoid. When the words
  stop fitting, the chips drop to **glyph and number** -- the number
  stays, because a glyph alone says which problem and not how much of
  it -- and the words come back when the room does.
* **All the cards change together.** If one card's line is short of
  room, every chip on the tab collapses, so two cards side by side
  never disagree about how a count is written. `fitChips()` always
  measures in the roomy state and a `ResizeObserver` on the container
  re-runs it; measuring in whichever state happens to be current is
  how a fitter ends up flapping between two answers.
* **No totals, no bar, no run badge.** The page total is on the drop
  strip already; `matched + missing` is the job.

`unmatched` is the three statuses marked `chase` -- no code, a code
naming a job this course has not got, a page past the end of the job
it names. **Not `foreign`**: a barcode from something else is a cover
sheet, and chasing it is chasing the copier.

Blank and unmatched belong to the *pile*, not to a job -- the pages
carrying them name no job. With one job, which is the ordinary case
and what the mockup shows, they go on its card. With several they
would be a guess, so they get a card of their own.

### The drop area

Built, and still as agreed: one control, three states. Idle is a
dashed rectangle with the seating app's filled accent `+` circle.
Dropping reads straight away -- there is no second decision to
confirm, and no button beside it, ever. While reading it folds to a
one-line strip that **is its own progress bar**, filling left to right
in `--accent-soft` as the pages are read, with `n / total` as the only
words. When it finishes the fill goes grey over 700ms and the strip
reads `13 pages . 2 files`.

### Still to build

The collapsible **"Everything in the stack"** goes. Two tables stand
in its place: the matched papers, then the pages that could not be
placed. The duplicates section goes with it -- it still reads in the
old voice, a five-word heading over a three-line muted paragraph.

#### The matched table

Not sure / unsure / the rest. **One table of every matched paper**,
sortable. Taken from the mockup, left to right:

| column | what is in it |
|---|---|
| Last name | `Lovelace, Ada`. Carries the roster's own last/first swap control |
| Paper name | **the cropped name image** off the paper |
| Section | `820` |
| Skill | `N3` |
| Confidence | the dial: a ring with a number in it |
| Paper mark | **the cropped box area** -- the photograph of his own tick |
| Mark | the four marks, the current one filled |

One row height, everything side by side.

The last two are **Paper mark** then **Mark**: the picture of what is on
the paper, then the decision. The mockup labelled them `Paper box` and
`Paper mark`, which was the older naming.

`Confidence`, not `Sure`. It is the longer word by about 30px beside a
34px dial -- measured, not guessed -- and that is cheap on a table this
wide. If it reads fat in place, `Sure` is a one-word revert.

* **Sortable on every column**, with the header showing direction and
  **priority number**: the default is `Sure` descending (1), then
  `Section` ascending (2), then `Last name` ascending (3).
* **Nothing-scanned rows sink to the bottom** when sorting by
  confidence: muted name, `--` for the paper name and the paper box,
  `n/a` in a grey dial, and `absent` already chosen in Paper mark.
* **Paper mark** uses the app's existing `GLYPH` marks -- `pass`,
  `query`, `fail`, `absent` -- and colours the **background** of the
  chosen one, never the glyph alone.
* **The dial already exists** -- `sureDial()` in `app.js`, `.suredial`
  in the stylesheet, built for the old review grid and lifted as it
  is. Out of ten, `Math.round(sure * 10)`, never a percent, because a
  percent reads as a measurement and this is a judgement about a
  judgement. The ring is a conic gradient drawn from the **rounded**
  tenth so the ring and the number can never disagree. `>= 8` is
  `--accent`, `>= 6` is `--midway`, below that `--warn`; a paper that
  never came back gets `n/a` in `--dim` and no ring at all.

The sort machinery is the roster's and must be **lifted, not copied**
-- `sorts`, `SORT_DEPTH`, `DEFAULT_SORT`, `cycleOf`, `columnOwning`,
`rankOf`, `sortBy`, `clearSort`, `sortRoster`, `renderHeader` are
welded to the `COLUMNS` global and to `renderRoster()`. All the name
options come too, last/first swap included.

Its student dropdown guesses from the box slug and the name crop, but
**not exclusively**: guesses at the top, then every other name in
roster order, by surname within section.

#### The unplaceable table

| column | what is in it |
|---|---|
| Preview | a thumbnail of the page |
| File | `copier-2.pdf` |
| Page | `7` |
| Description | `Blank`, `No code found` |
| Match | `--`, or a **"Match to..."** control |

The action is **"Match to..."**, not "Assign to". A blank page gets
`--`: there is nothing to match it to. Pick the skill first, then the
student -- from anyone in that job who took that skill, read from the
`printed` table, because not everyone takes the same skills in a run.

#### Built, and what it came out as

All of section 16 is built. What changed on the way, so the next
reader is not working from the sketch:

**The columns** are `Name`, `Paper name`, `Sec`, `Skill`, `Conf`,
`Box`, `Mark`. `Name` rather than `Last name`, because the heading is
rendered as `<note> <label>` and follows the name-order switch beside
it -- `Last name` produced "last last name". `Sec` and `Conf` because
`Section` and `Confidence` were wider than the things under them, and
`Box` then `Mark` is the crop of his tick followed by the decision.

**One row height**, 36px, set by the line box rather than by the
content: a cell's `height` is only a floor, so a row of dashes came
out shorter than a row holding a crop. The crops are the row's height
too, which is also what made the marks readable without squinting.

**The Mark column is a track** -- one pill with the verdict filled in
place -- chosen over three squares and over a segmented box because
the filled spot then sits somewhere different in each row, so the
column's shape says the shape of the marking before any of it is
read. Honest here only because the three marks are an order he reads
in; it would be a lie for an unordered set.

**Re-matching** is option B: click the name, a `rematch` button
appears, click that for the picker. The glyph is his -- a person, an
arrow, a person -- drawn at **21px**, not the 18 the rest of
`.iconbtn` uses, because two figures and an arrow is more ink than
the rest of the set and at 18 the arrow closes up. The button is
pinned to the right edge of the name column rather than following the
end of the name, which landed it somewhere different on every row.

**Two papers can claim one student for one skill**, and both a
re-match and a hand match can cause it. Every row in such a pair wears
a `warn` triangle at its left -- at the left so that a different sort
can throw the pair apart and both ends still carry it. Computed on
every draw, so it travels with a row and clears itself the moment the
clash is resolved; a flag stored on the row would outlive the clash
that earned it.

**The unplaceable table** is `Preview | File | Page | Description |
Match`, and the preview is the point of it. The thumbnail is cut in
`read_page` while the page is still in hand, at 150px, and **only for
the pages that failed** -- `Sheet.cuts` exists because the full render
is thrown away immediately, and a thumbnail of every page would walk
back into the memory problem it was built to avoid. A blank page gets
no Match control, there being nobody to match it to.

**Match to...** asks the skill first and the student second, because
the skill narrows the field: on a redo each student takes one or two
of fourteen skills, so "who took N3" is a far shorter question than
the other way round. A hand-matched page joins the matched table with
no box crop and no confidence -- the reader found no anchor, which is
why it was unplaceable -- so Box shows a dash, the dial says `n/a`,
and the mark is made from the preview.

**Gone with it**: the fold-away listing of the whole stack, which was
94 rows to find 4 in, and the duplicates table, which said what the
matched table already says as two crops in one row.

#### Still open

* **Saving is built**, and this list said twice that it was not --
  from a stale comment in the old review code, `"the saving is one
  action at the end, and it is not built yet"`, which predates the
  implementation and was repeated without being checked.

  What it does: Save posts the decisions to `/api/scan/save`, which
  matches each one against `SCANNING.result` -- the server's own copy
  of the read, never the page's -- and calls
  `record.save_attempts()`. That writes one attempt row per paper
  into the course's `record.db` and marks the run graded. The
  Progress tab has no storage of its own; `api_progress` reads
  `record.progress()` out of the same file, so saving a stack is what
  puts marks on that grid.

  The one real limit: `SCANNING.result` lives in memory for the life
  of the process, so a restart between reading and saving loses the
  stack. The handler says so rather than taking the page's word for
  whose paper was whose.

* **A re-match or a hand match does not reach the record.** Found by
  asking what Save actually writes, and it is a real fault in the work
  above rather than something left for later.

  The browser sends `{id, outcome}` and nothing else. The server
  builds its rows from `SCANNING.result`, taking `sid` from its own
  copy of the read -- so a paper re-matched on screen **saves against
  the student the code originally named**. A hand-matched page is
  worse: its id is `hand-<file>-<at>`, which matches no row in the
  server's review list, so it is skipped and nothing is written at
  all. In both cases `saveScans` then sets `row.saved`, so the page
  reports success.

  The server is right not to take the page's word for whose paper is
  whose -- that rule is why a restart refuses rather than guesses.
  The fix is to widen the contract rather than drop it: send `sid`
  and `skill` with the decision, and have the server accept them only
  when the `printed` table says that student was handed that skill in
  that run. That is the same test `rematchPool` applies in the
  browser, enforced where it counts.

  **Fixed, that same day.** `owner()` in `api_scan_save` does exactly
  that, and a hand-matched page is now found by the file and page it
  came out of rather than by an id the server has never seen.
* **A clash is warned about and not prevented.** Two papers may still
  be saved against one student and one skill if he ignores the flag.
  Whether the Save should refuse that is undecided.

### The handwritten id (2026-11-03)

On a run printed with `names = false` the header draws a ruled blank
for a name and a grid of nine cells for the student's id. Nothing on
such a sheet says whose paper it is: `assemble` writes no student into
the index for a blank-name handout, so the footer code places the page
and says nothing about its owner.

The grid exists so the program can work that out. It reads the nine
digits, finds the student, and puts the **name** in the name column --
the same column a printed code fills. The check is the handwritten
name in the column beside it, which is ringed in warning yellow on
these rows and only on these rows: every other row has a printed name
to agree with, and a highlight that is always on is not a highlight.

#### Finding the cells

The grid's position is arithmetic off `\cipidgrid`'s own lengths --
nine 4.4mm cells with a 0.4pt rule between each pair -- and
`\cipmark{id}` records the framebox exactly, to within a pixel at
200dpi on the original PDF.

On a *scan* that rectangle lands about a millimetre out. The transform
is fitted from the footer code and its scale pinned by the footer's
grading box, and the header is nine inches from both, so a fraction of
a degree down there is a millimetre up here. A millimetre is nothing to
a padded name crop and a quarter of a 4.4mm cell.

So the grid is found rather than predicted, by its own top rule: 40mm
of straight line in a header that holds no other. Its ends give the
left and right edges and so a width, which is checked against the
prediction -- past 3% the find is thrown away and the grid is reported
as unplaceable rather than cut from the wrong place. That check is also
what answers "does this work on another scanner": a differently scaled
scan either works or says it could not place the grid.

The nine *vertical* rules are the obvious landmark and the wrong one.
They print at 0.4pt in 30% black, paler than anybody's pen, so a comb
fitted to them locks onto a digit's downstroke -- which it did, on two
of the first four real pages, half a cell out and confident about it.

#### Reading them

Not by reading nine digits and looking the number up. The question is
which of the students on the roster wrote them, and in MAT 106 that is
forty-five people whose ids differ in at least two places and usually
three or four, with the first three digits the same on every one. So
each candidate is scored on how likely its own digits are, and one
misread digit costs the right student a little and the wrong ones a
lot.

The recogniser is one hidden layer, 372KB of numbers in
`data/digits.npz`, trained by `tools/train_digits.py` on MNIST with the
strokes thickened and thinned. Inference is a matrix multiply, so this
adds no dependency: numpy was already needed to read a scan at all --
indeed it was needed and undeclared, and is now declared along with
Pillow.

The effort went into *presenting* a cell, not into the model. MNIST's
digits are scaled to a 20x20 box and centred on their centre of mass in
a 28x28 field, and a cell handed over as it comes off the page is a
different shape from anything the recogniser has seen. Same recipe, and
a one-layer net then reads all thirty-six real digits.

#### How it knows it is unsure

The usual signal is how far the winner leads the runner-up, and here it
is useless. With the true student removed from the pool the lead stayed
at 9.2, 9.0 and 9.2 on three pages out of four -- as wide as when the
answer was there -- because the *least bad* candidate still beats the
next one easily. The lead measures how spread out the pool is.

The winner's own score is the signal: between -0.15 and -1.23 with the
writer in the pool, and between -8.59 and -10.20 with that student
taken out. The threshold sits at -4.5, between the two groups rather
than at the edge of either, and a page that cannot clear it is left
blank for him to match by hand. An invented student he has to catch is
worse than a blank row, because the blank row is the one he looks at.

**This is one stack**: four pages, one scanner, two pens, thirty-six
digits. A clean sweep of thirty-six would still happen one time in six
at a true accuracy of 95%, so it is encouragement and not proof. The
thirty-six are kept as a fixture in `tests/data/real_digits.npz`.

#### Still open there

* **No second scanner has been tried.** The rules came back at 205 to
  235 against paper at 250 to 255 on his copier. A machine that runs
  darker or lighter would move both the rule-finding and the ink level,
  and the 3% width check is the only thing standing behind it.
* **A spare still has to be matched by hand** unless its writer filled
  the grid in, which is the same situation as before for anybody who
  leaves it blank.


## 18. Sharing a file without sharing the students (2026-11-08)

The instructor's requirement, in his words: *"I need you to come up
with a way, such as some sort of script, that will mask the student
data before you see it, then unmask it before I use it."* Not a
preference -- real student data must not reach an assistant at all.

That is also the thing standing in front of the gradebook work, since
§14.6 settled that export means round-tripping **his own exported
file** and nobody can write that round-trip against a file they are not
allowed to look at. So this came first, and it unblocks rather than
delays.

### Built: `checkit-printit vault`

One fake person per real person, in a vault outside every repository,
substituted wherever the real one appears. `vault mask` writes the
twin, `vault unmask` turns whatever comes back into the real thing,
`vault columns` shows what would happen without writing, `vault check`
scans any file, `vault show` lists who is in there.

### Four things the obvious version gets wrong

**It must map people, not strings.** A class list says `Quill,
Theodore J.`, a seating chart says `Teddy Quill`, and a grades export
says only `#1234567890`. One person. A string-to-string table makes
them three pseudonyms, and every cross-file join -- which is most of
what goes wrong -- stops being reproducible in the twins. So a row is
resolved to a *person* on the id order `roster.py` already uses, and
the fake person is then rendered into whatever shape the cell wanted.

Matching is **exact**, unlike `classlist.merge`, which pairs a surname
with an initial because a human typed one spelling and meant the other.
A wrong guess here merges two real students into one pseudonym and the
twin then silently disagrees with the file it came from. A row matching
two different people is **refused**, because that means two files
disagree about who somebody is and quietly picking a winner would bake
it in where it could never be seen.

**It must preserve shape, because the shape is where the bugs are.** A
two-word surname masks to a two-word surname; a 9-digit id to 9 digits;
a `#`-prefixed 10-digit id keeps the `#`; a student on two email
domains keeps two *different* fake domains. One open bug in the Roster
list is a student whose surname is two words and whose splitter returns
one. Masking that to one word would delete the bug from the twin, and
the twin would then prove it fixed.

**It must fail closed.** A column that is recognised is masked; a
column positively shown to be harmless is kept; **anything else is
blanked** -- header and column kept, cells emptied. Blanking rather
than dropping keeps the file's shape, which is what makes a twin usable
for working out a round-trip. `--keep` promotes a column once a human
has looked at it, and there is no option that promotes one silently.

How a column is shown harmless, in order, and the order is the point:
a known label; anything holding an `@`; **anything holding a run of
five or more digits**, which is blanked as a possible id; all values
numeric, which is a points column; at most twelve distinct values none
longer than 24 characters, which is a grade vocabulary. Low cardinality
is the test that separates a category from prose. The digit rule runs
*before* the numeric rule, which is the whole reason a 9-digit student
number in an unlabelled column does not sail through as "just a
number".

**It must check its own output.** After writing, the twin is read back
and searched for every real string the vault knows; if one survives the
twin is **deleted**. A masker believed to be correct is not the
standard. This earned its place immediately: a column headed `Advisor`
holding surnames is few enough and short enough to read as a category
by the cardinality rule, the classifier keeps it, and only the scan
catches it. That is a test in the suite.

The failure message carries counts and column numbers, never the values
-- the point of the exercise is that they do not travel, and a terminal
is somewhere they would.

### Decided: where the vault lives, and why it is a sibling

`~/CheckItPrintIt/vaults/<course>.json`, beside `courses/` and never
inside it. Structural, not a rule: masking a whole course folder --
`roster.toml` and `record.db`, when that is built -- physically cannot
walk into the vault. A rule saying "skip the vault" is one more rule to
get wrong.

Named after the **course**, not the file, so every file from one course
shares one set of pseudonyms. Two vaults would give one student two
fake identities, which is the failure the whole module is shaped
around.

### Decided: no recovery key

The vault is the only way back. The alternative is a key that
reconstructs the mapping, and that key is a secret somebody would have
to be trusted with -- which is the thing being avoided. So: back it up,
and the CLI says so on every mask.

### Two deliberate holes

* **A one-letter value does not unmask.** A middle initial is masked to
  `X`, always. There are twenty-six letters and more students than
  that, so a per-person mapping cannot be injective, and substituting a
  lone letter in text would rewrite every standalone `T` in a sentence.
  The first version did map them per person and restored `R` where the
  file said `T`. A hole that is written down beats a reversal that is
  sometimes wrong. What survives is the *presence* and shape of an
  initial, which is what the name-splitting bugs need.
* **A blanked column cannot be restored.** It never left the machine.

Everything else round-trips exactly. Measured on three invented
exports: the LMS class list came back **identical**, 24 rows by 6
columns; the registrar's list differed only in its 17 middle initials;
the 55-column grades export differed only in the 5 cells of its
blanked `Instructor comment` column -- which, in the sample, held a
student's first name, and was blanked by the cardinality rule with no
help from any label.

### How the gradebook work now goes

1. He runs `vault columns` on his real export and reads the table.
2. He runs `vault mask` and sends the twin.
3. The round-trip is built against the twin.
4. He runs it on the real file. Nothing of his ever moved.

### Built, 2026-11-08: a whole course folder

`vault mask-course`, plus `vault learn` and `vault mask-text`. The
strategy **inverts** from the file masker, and for a good reason:
`mask.py` has to work out which columns of an unfamiliar file are a
person, whereas a course folder contains `roster.toml`, which is an
authoritative structured list of everybody in it.

So: learn the people properly from the roster through `roster.load`;
substitute those known values through every other file; then check
everything written, twice. A seating chart, a room, an availability
list and the record database all name the same people, and none of them
has to be understood in order to be masked.

**The record database is masked schema-agnostically** -- every text
column of every table goes through the same substitution, rather than a
list naming `printed.name`, `printed.sid`, `attempt.sid` and
`scan_page.sid`. A column holding a slug matches nothing; a column
added next term is covered without anybody remembering. The named list
is the thing that goes stale silently.

**`secrets/` and `scans/` are never copied, and it is not an option.**
Credentials cannot be masked. Scans are images of handwriting with
names written on them, and no text substitution touches an image.

**The second check is the point.** Substitution can only replace what
the roster taught, so every written file is sniffed for anything that
still looks personal: an address whose domain is not one of the vault's
fakes (a hard failure), and a run of nine or more digits that is not a
known pseudonym (a failure `--allow-digits` overrides, since a seed or
a hash can look like that and only he can tell). On any failure **the
whole output directory is removed** -- a half-masked course folder is
worse than none, because it looks like a twin.

Measured against an invented 45-student course at the real one's scale,
two sections and two print runs: 45 students learned, 650
substitutions across five files, `secrets/` and `scans/` absent, and
`roster.toml`, `seating.toml` and `room.json` each unmasking **byte for
byte** back to the original. Checked a second time by a script that
reads the original roster with `tomllib` and searches the twin for all
276 of its distinct strings, so the verification does not go through
the vault whose correctness is in question.

### What his real export turned out to hold (2026-11-08)

He ran `vault columns` on the live MAT 106 gradebook. 60 columns, and
the structure is worth writing down because the profile has to be
written against it.

**Only one column identifies a student**: `OrgDefinedId`. No name
column, no email column, no username -- which confirms what 14.6
recorded from the 10-22 export and means masking this file changes
exactly one column out of sixty. It also means the twin cannot be tied
to a student by itself; the class list has to be masked into the same
vault for the ids to join up.

**The skills, as the gradebook names them:**

* **22 core**: `R1`, `R2`, `W1`-`W7`, `N1`-`N4`, `F1`-`F5`, `D1`-`D4`
* **7 explanation**, with an `-E` suffix: `W1-E`, `W4-E`, `N1-E`,
  `F2-E`, `F3-E`, `F5-E`, `D1-E`
* **8 videos**, `V1`-`V8`, which are not printit's business
* **`Fundamentals Checkpoint`** and **`My Base Project`**, spelled out
  with no slug, which are the two that will need pairing by hand

So the skill code is the **first whitespace-separated word** of the
header, and everything after it is `Grade Symbol <Selectbox
MaxPoints:1 Category:...>`. That is what the profile's column rule can
key on.

**`F5-E` is in the gradebook**, which is the other half of the item
already on the list: the slug is in mat-106's `<associates>` and not
published as a real `<outcome>`, so the bank generates nothing for it
while Brightspace has a column waiting.

### Two things the real file broke that the invented ones did not

**A points column was blanked.** Brightspace writes points to five
decimal places, so `Participation Attendance and Homework` holds
`10.00000`. The rule that treats a run of five or more digits as
possibly a student id fired on the five zeros *after the decimal
point*, and emptied an ordinary grade column. The test now looks only
at the part before the point, because a student id is a whole number.
Every invented fixture had used `1`, `0.5` and `2.25`, none of which
has a long run anywhere.

**The report was unreadable at his terminal width.** The header column
was a fixed 46 characters and his column names run to seventy, so every
row wrapped and the console redrew the halves on top of each other --
whole rows repeating down the screen. He could not tell the report from
the corruption, and said so. It now measures the terminal and sizes the
header field to fit.

### Built: the gradebook profile and `gradebook map` (2026-11-09)

The five facts, as a readable file per course, and a command that works
out as many of them as it can from the file in front of it.

**What is in it, and what is deliberately not.** Which column holds the
student and which roster field it joins to; the two mark strings;
whether a blank cell counts; the slugs that needed pairing by hand; the
rows and columns never to write to. **Not** the file's byte-order-mark
or line endings -- those are read off whatever file is handed over on
the day, by `mask.sniff`, because storing them would give them a chance
to go stale.

**The profile carries no student data**, which is a property worth
naming because it is what makes the whole arrangement work: the profile
derived from a masked twin is identical to the one derived from the
real export, so the mapping can be worked out by somebody who may not
see the file. There is a test asserting it against a vault, checking
for pseudonyms as well as real values.

**Matching needed almost no configuration.** The rule that works is
"the skill's code is the first word of the header", which places 28 of
the 29 published slugs on the real export. Two looser rules follow for
anything it misses, and all three refuse to resolve an ambiguity:
a slug matching more than one free column is reported and left. `FCP`
is the only hand pairing, and only hand pairings are saved -- the rest
is re-matched every run so a renamed column is noticed.

The `W1` against `W1-E` collision is handled by a hyphen guard in the
looser rules' patterns rather than by the pass ordering, and there is a
test with headers like `Skill W1 ...` that actually reaches those
rules. The first version of that test did not, because the exact rule
placed everything on the real file and the fallbacks never ran.

**The mark strings are read from the file.** `guess_marks` takes the
distinct values in the matched columns, refuses if there are more than
six of them, and picks the pass by looking for `pass` in it. If that
does not settle it, both come back and the instructor is asked. On the
real export it found `U+1F3C6 Pass` and `U+1F4AD Not Yet` -- with no
space after either emoji, which an invented fixture had got wrong.

**Whether a blank counts is proved, not configured.** `blank_evidence`
groups the matched columns by the `Category:` the exporter writes into
the header, then looks for a numeric column equal to the number of
*filled* cells in a group across every row. On the real export that is
column 36, the Core Skills denominator, and it holds for all 20 rows. A
column equal to the *passes* is rejected: that is a numerator. With no
evidence the cautious answer stands, because filling a blank is the
destructive direction.

**The retired enrolment is found by grouping ids that differ only by a
trailing marker**, and reported rather than acted on -- and only the
*marker* is suggested as an ignore rule, never the id, so nothing
student-shaped reaches the profile.

### Built: `gradebook export` (2026-11-09)

Not "generate a CSV": take the file the instructor exported, fill in
the cells there is a recorded result for, change nothing else, hand it
back -- same columns, same rows, same untouched values, and the same
line endings and byte-order-mark, which is what `mask.sniff` was built
for.

**The three rules**, and the third is the one that matters: ever passed
takes the profile's pass value; attempted and not passed takes its
non-pass value; **never attempted, or only ever absent, is left exactly
as found**. An absence is not an attempt at the skill, and where the
subtotals count filled cells, writing a non-pass into that blank raises
the student's denominator for a paper they never sat. A query counts as
an attempt that did not pass, which is his own rule.

**Two guards.** Nothing is written without `-o`, so the dry run is the
default. And a cell that already says passed is **not** replaced unless
`--allow-downgrades` is given: a pass in the gradebook may have come
from outside printit, and destroying it is the one irreversible thing
this does. Those cells are counted apart and listed individually.

**Ambiguity is refused, never resolved.** A row whose id matches two
roster entries, or a second row for a student already matched on an
earlier row, stops the export rather than picking one. The second is
exactly the `-DoNotUse` case with its ignore rule missing.

Measured against the masked twin of the real export, with an invented
roster built around its pseudonyms and 57 invented decisions: 19 of 20
rows matched, 1 skipped by the ignore rule, 16 cells to fill, 19
already right, 508 left alone for want of a result, and 8 downgrades
held back. The written file was then compared cell by cell against the
input: **16 cells changed, in the 6 columns the report named, and
nothing else** across 21 rows and 60 columns.

### Decided, 2026-11-09: no new command for the LMS ids

Checked before building one. `roster import` already reads
`OrgDefinedId` as `alt_id`, and `classlist.merge` already matches an
incoming row on any identifier a student answers to, including an
email address -- which all 45 MAT 106 students have and none of whose
`alt_id` is set. So the prerequisite is a `roster import` away.

**With `--covers`.** A Brightspace class list carries no section
column, and a file naming no section is taken to cover everybody, so
importing one section's list marks the other section dropped and their
papers stop printing. The option exists; it has to be passed, because
the file cannot say. `test_lms_ids.py` pins both the protection and the
danger.

### What the real export settled (2026-11-09)

Run against the masked twin of the live MAT 106 gradebook, 60 columns
and 20 rows:

* **29 of 29 skills matched** once `FCP` was paired with column 9.
* **30 columns belong to nothing in the bank** and are listed as never
  to write to -- the formula totals, the final and midterm grades, the
  eight videos, PAHW, Tokens, the subtotal pairs, `My Base Project`,
  the grading-scheme reminder, the end-of-line indicator, and `F5-E`,
  whose column exists while the bank does not publish the skill.
* **A blank is not counted**, shown by the denominator column in all 20
  rows.
* **One retired enrolment**, `-DoNotUse`, sharing its base id with a
  live row -- and it holds six real marks and its own subtotals, so it
  is a record with history and not an empty husk.

### Rewritten against his own script (2026-11-09)

He mentioned, in passing, that there are two sections and so two
files. Looking at the folder to see what shape they were in turned up
`apply_to_brightspace.py` -- **his own Brightspace writer, in
production since October** -- and its `README.txt`.

The export had been built without knowing it existed, and it disagreed
with it in five places, every one in the direction of writing more than
he wanted:

1. **A non-pass was written for any attempted-and-not-passed skill.**
   His rule: only for skills named on the command line, and only into
   an empty cell. Writing one raises the denominator, so it is a
   deliberate act for the skills in play.
2. **Replacing a pass was a flag.** His rule, confirmed in his own
   words: never. So the flag is gone -- a default can be overridden and
   a rule that takes no argument cannot -- and a test asserts the flag
   does not exist.
3. **A cell holding something unrecognised was overwritten.** His rule:
   stop. Overwriting a value the tool does not understand is guessing.
4. **A student on two rows was refused.** His rule: the row with more
   grades wins, and only a tie is refused.
5. **One file at a time.** A course exports one per section, and the
   check that a student appears in exactly one of them cannot be made
   by a tool holding one file.

And one thing his script does that is simply better: **untouched lines
are copied byte for byte.** It splices the changed lines rather than
re-serialising, because a CSV writer normalises quoting -- so a cell
the LMS quoted unnecessarily would come back bare and the uploaded file
would no longer be the downloaded one. `splice` now does the same, and
refuses a line with a quote character rather than splitting it on
commas.

Two further checks adopted from it: a cell that has changed since the
plan was made stops the export, and a student in the file for the wrong
section is noted (the section being guessed from a three-digit group in
the file name, so a wrong guess is a false note and never a wrong
write).

**What his script does that this still does not** is build a second,
independent plan and compare the two. `verify_export` and the re-read
of the written file are the cheaper half of the same idea -- they catch
a write that strayed from a correct plan, not a plan that was wrong.
Worth doing if this is ever trusted unattended.

### The first run on the real files (2026-11-09)

He gave the two paths rather than keep copying output back, having
checked that the commands would not open the files. He was nearly
right: `gradebook map` prints only structure, but the export's report
had two lines that identified a student by id. Those were fixed first,
and the fix was watched failing, before anything was run.

**Both files, 62 columns each, identical headers.** `OSW_ID` is column
61, `Fundamentals Checkpoint` column 10, and there is **no `Last Name`
column** -- which his own script requires, so these were exported with
different options than it expects.

**The result is the quiet one: nothing to do.** 43 students, 86 graded
(student, skill) pairs, and with every skill named for non-passes --
the most it could possibly write -- **0 cells to write, 61 already
right**. Brightspace is already current with everything printit has
recorded.

Two things the run surfaced that are worth keeping:

* **One real disagreement**: the 830 file, row 12, skill `N3`.
  Brightspace says passed, the record does not. Not written, per his
  rule, and reported so he can look at it.
* **The `-DoNotUse` row was skipped** -- but only after a bug was
  fixed. See below.

### Two bugs only the real files could find (2026-11-09)

**The ignore marker is on the wrong column.** Brightspace appends
`-DoNotUse` to `OrgDefinedId`; he matches on `OSW_ID`. The rule was
checked against the student column alone, so the moment the match moved
to the other id it **silently stopped firing**. Both rows then looked
clean, became a duplicate pair, and were separated by their grade
counts -- which picks the live row here only because the retired one
holds fewer marks. `ignored_by` now scans every cell and says which
column it matched in.

**The section inference read the course code.** `(?<!\d)(\d{3})(?!\d)`
takes `106` out of `MAT106-820`, so all 42 rows looked misfiled: 42
near-identical notes, burying everything else. Now `[-_](\d{3})(?!\d)`,
the general form of the `MAT\d+-(\d{3})` his script anchors on, and the
note is one line per file.

Neither could have been found on the masked twin: the first needs the
marker and the matched id to be in different columns, which only
happened once he said to match on `OSW_ID`, and the second needs a real
file name.

### Decided, 2026-11-09: match on the student id, not an email

His reason, and it is specific rather than general: **an email that
reaches Brightspace from another institution is often stale**, so the
address in the LMS can disagree with the roster's for a student who is
perfectly well enrolled. Matching on the address reports them as
missing while their paper is on the desk.

So `OSW_ID` -- Oswego's own 9-digit id, which he has included in the
export -- is the column, and `osw_id` is now in
`classlist.SYNONYMS["sid"]` beside the vendor-specific `banner id`.
Without it the column was unrecognised, which meant the masker blanked
it and the importer ignored it: safe but useless.

**This closes 1a entirely.** The export matches the gradebook to a
student on the student id, which every one of the 45 MAT 106 students
already has, so no LMS id has to be imported at all.

### Decided, 2026-11-08: three answers, and the order

The general gradebook system is the other half of the request: *"The
grades import/export needs to work for a variety of LMSs, not just
mine."* Three questions were put to him, and all three are answered.

**Import means marks as well, one way.** Not only the LMS-id import of
§14.9. A gradebook can be read to seed printit's record -- for a skill
passed outside printit, or for a term that began before printit did --
and it stays one-way. Nothing reconciles in both directions, because
two systems that both claim authority over a mark need a rule for which
wins, and he did not ask for that rule. **What still needs deciding is
what a mark with no scanned paper behind it looks like in Progress**,
since every mark there currently traces to a printed page and a run.

**Masking extends to a whole course folder, and that is next.**
`roster.toml` and `record.db`, not only the files handed over -- which
is what makes the live 106 state safe to debug rather than just the
CSVs chosen for a question. The vault core already supports it; it
needs a TOML adapter and a SQLite one. Taken before the gradebook,
which is his sequencing, not a technical constraint.

**The column-to-skill pairing is a CLI command first.** A `gradebook
map`, shaped like `form map`: ids not positions, nothing guessed, the
answer written to the profile. The GUI reads that profile afterwards.
Fastest to build and to test against fifty columns, and it keeps the
profile as the single truth rather than something a screen holds.

### What §19 therefore has to settle

* The **profile**: the five facts that are Brightspace-specific in
  §14.6 -- the id column, the skill-column pattern, the two mark
  strings, whether blank means "not attempted", and which rows and
  columns are untouchable -- written as data per course.
* **What a seeded mark looks like** where Progress expects a paper.

## 20. No real student in a commit (2026-11-17)

A commit is public the moment it is pushed, and a house rule saying
"never commit them" is not enforcement (principle 3). This section
is what enforces it.

### The rule

A commit or push that **adds** a real student's name word, id or address
to any of the three repos is refused, before it lands. "Real" means: in
any roster, seating chart or vault under `~/CheckItPrintIt` that does not
belong to an invented course.

### Where it runs

* **git hooks**, `pre-commit` (the staged lines) and `pre-push` (every
  commit being pushed, so a value added and then removed inside the push
  is still caught). git runs them whoever commits -- the instructor, an
  agent, a script. They live in `checkit-printit/githooks/`, and each
  repo points at them with `core.hooksPath` (local config, not
  committed). mat-206 is frozen and is not touched.
* **The agent's shell hook** refuses `--no-verify` and any change to
  `core.hooksPath`, which are the two ways past a git hook.
* `checkit-printit names check --all` reads the whole history, and
  `--tree` the current files, for an audit.

### What counts, and what does not

Matching is on whole words, a set lookup per word -- never a substring,
so a four-letter name inside a longer word is not a hit.

* **Ids and addresses always count.** Nothing makes them fine.
* **A name word counts** when it is 3+ letters, written as the roster
  writes it or in capitals. Lower case is ordinary English.
* **The allowlist** is `~/CheckItPrintIt/name-guard.toml`, next to the
  data and never committed, since its entries are real roster words:
  * `invented_courses` -- courses whose rosters are made up (`Demo`).
    Every other course counts, so a new real course is guarded the day
    it appears; forgetting to list a *real* one cannot happen.
  * `fine_words` -- words a student happens to share that are fine
    anywhere: a month, an algorithm's name, a common nickname. Which
    words they are is itself about real students, which is one more
    reason the file stays out of every repo.
  * `names_fine_in` -- files where a name word is fine because the file
    is a list of common names (the word problems' name list and the
    exercises drawn from it). Ids and addresses still count there.

### What a refusal says

The file, line and column, the kind (name, id, address), and the value
as its vault pseudonym, or `####` when the vault has none -- never the
value. The person at the keyboard opens the line to see it. The output
is read by agents, whose transcripts leave the machine.

### Fails closed

No roster found, a roster or vault that cannot be read, or a guard that
cannot start (the hook's Python missing) all refuse the commit. A guard
that quietly passes because it had nothing to check against is the
failure this section exists to prevent.

### Not covered

Images and PDFs are not read. Real data can only enter them through a
scan or a printed paper, and none is tracked; if one ever is, this
section needs a rule for binary files.

## 21. Emailing students their papers (2026-11-19)

**His request, in his words where possible:** a button in Prior
assessments "for any entry that has been graded. It sends an email to
any student that actually sat for that assessment, containing the
results of how they did for each skill, as well as attaching PDF pages
from that assessment that belong to them. The email comes from the
Google email account logged into the app." A template "editable from the
settings", and after pressing the button "the option to modify the
template for this particular instance". Later it should be offered from
Scans and elsewhere too; for now, Prior assessments only.

**Status (paused 2026-11-19, mid-build).** His answers of 2026-11-19
settle every *open* item below and override the proposals where they
differ:

* **"?" is a toggle per send**: either reported like any mark (as "?"
  until the gradebook matching has a phrase for it), or the skill left
  out of the results *and* its pages out of the PDF, as if never sat.
* **The words are his gradebook matching's** (`gradebook.toml`
  `[marks] passed / not_passed`, emoji included). With no matching,
  printit's "Pass" / "Not yet", and the page says which it is using.
* **A second press sends only to those not yet told**, per skill: a
  mark changed since (a "?" settled, a correction) makes the student
  due again; "send again" is a box per student.
* **One template for every course**, `~/CheckItPrintIt/email.toml`.
* Decided while building: the template takes Mustache *field* tags
  only (`{{first}}`), read by `mailing.render`, not pystache -- which
  renders an unclosed section as text even in strict mode. `{{name}}`
  is first name first.

**Update 2026-11-19, later: built and checked, uncommitted.** The
`_note_pages` test is written and break-checked; `tools/check.py` all
clear (1821 + 220); the page was driven in the browser on an invented
course in a scratch home, including a whole send to a local imitation
of the script (notes, "Emailing students their papers"). The map and
notes are written. **What is left is his:** the live send on `Demo`
(see "Testing without emailing anyone") with his own address, which is
also the first run of
`update-deployment`, the new permission and a real attachment against
Google; and his eye on the mail glyph.

**Built, uncommitted, in `checkit-printit`:** `mailing.py`; `record.py`
(`mailed` table; `scan_page.run_page`; `ADDED` is now per table);
`pageindex.Index.first_page_of` / `pages_of_paper`; the Scans save
(`gui._note_pages`) now gives a paper's later pages to its student;
`form.FormTimeout`; `clasp.update_deployment`;
`provision.update_script`; `Code.gs` v2 (`mail`, `quota`, `version`);
the GUI routes `/api/email/*` and `/api/setup/update-script`; the
Prior assessments mail button and email page; the Settings card and
"Update the script". `tests/test_mailing.py`: 46 pass, ten rules
break-checked. Full suite passed (1774) before the front end.

**Still to do, in order:** a test of `_note_pages` giving a second
sheet to its student (needs a run folder with a real `main.pages`);
the full suite and `tools/check.py`; drive the page in the browser on
`Demo` / `Scratch 48` (Prior assessments -> mail button -> page;
Settings card and save bar), never a real course; the map
(`CLAUDE.md`), the notes section, the roadmap; then a live send only
on `Demo` to his own address, after he says so. **Not yet
run against Google at all**: `update-deployment`, MailApp's new
permission, and the size a web app accepts in one POST.

**Update 2026-12-01.** The live send was made on 2026-11-20 and both
emails arrived (notes, "Emailing students their papers"). The chain from
a scanned stack to each email is now one test,
`tests/test_mail_from_scan.py`, which judges every email by the names
printed on its pages. It found two ways a page was left out of an email,
both fixed in `_note_pages` (notes, "Scanned to emailed, in one test").
Left: his eye on the mail glyph.

### What one email is

* **To** the student's primary address in the roster (`Student.email`).
  Not the other addresses in `emails`: those accumulate (email is a
  weak key) and some are from other institutions. A student with no
  primary address is listed as not getting one and is not guessed at.
* **From** the Google account that owns the form's script -- the one
  signed in on Settings. Nothing else in printit is a Google identity.
* **Subject and body** from the template, filled per student.
* **One PDF attached**: that student's scanned pages from this run.
  The pages are the `scan_page` rows with this `run_id` and `sid` --
  what he confirmed on Scans, not what the reader guessed -- cut out of
  the stored stacks in `scans/` and put in printed order (`run_page`
  from `main.pages`). Named after the assessment and date, never the
  student, since the name is on the page already.

**Who "sat"**: the definition already decided in 17 -- an attempt
that is not an absence. A student whose every attempt in the run is
`absent` gets nothing. A skill marked absent is left out of an
email.

### The results

One line per skill sat, in the skill order of the run: the skill's
code and title (`Bank.skill_title`), then a word for the mark.

| outcome | the word |
|---|---|
| `passed` | *open* -- "passed" proposed |
| `failed` | *open* -- "not yet" proposed, his gradebook word |
| `queried` | *open* -- see below |

**A query is undecided.** It is his "?" beside the box: not a pass and
not a refusal. Mailing a student a result he has not reached yet is
the kind of wrong guess that rule 1 is about. *Open:* hold those
students back and say so in the dialog (proposed), or send them with
the skill shown as "still being looked at", or refuse the whole send
until no query is left.

### The template

* **Per course**, in `email.toml` in the course folder. He writes it,
  so TOML (rule 6), edited by line like every other course file. A
  course with no file uses the default that ships with printit, so
  nothing has to be set up before the first send.
* **Mustache**, the syntax his bank templates already use (pystache is
  installed), so there is no fourth templating system. The fields:
  `{{first}}`, `{{name}}`, `{{assessment}}`, `{{date}}`, `{{results}}`
  (the lines above, already formatted), `{{instructor}}`. (The two
  in the middle are `assmt_title` and `assmt_date` since 35.)
* **An unknown field refuses the send**, naming the field -- a typo
  must not quietly send forty emails with a hole in them. The list of
  fields lives behind the card's `?`, never inside the default
  template: a template that documents its own syntax has the
  documentation parsed as syntax (it broke both kinds here once).
* **Plain text.** No HTML to get wrong in a mail client.
* **On Settings**: a card "Emails to students" with Subject and Body,
  joining the tab's existing save bar -- one save bar per tab.

### The press

The button is a mail glyph in the row's action cell, shown on graded
runs only (that cell is empty on a graded row today, since a graded run
cannot be delisted). Pressing it opens a panel, never a native dialog:

1. **Subject and body**, filled from the course template and editable
   for this send only. Nothing typed here is saved to Settings.
2. **A preview** of one student's email as it will arrive, rendered
   from what is in the boxes now, with the previous and next student.
3. **Who gets it**: everyone who sat, each with the reason when they do
   not -- no address, no scanned pages, a query, already sent.
4. **Send to N**, the count in the button. Then progress, one student
   at a time, and a list of anyone it failed for, with the reason.

### Sending

* **One request per student**, to a new `mail` operation on the form's
  web app, carrying the address, the subject, the body and the PDF as
  base64. The script calls `MailApp.sendEmail` with the PDF as an
  attachment. One student at a time keeps a failure to one student,
  and keeps every request well under the 25 MB a message may carry.
* **`MailApp`, not `GmailApp`**: it asks only to send mail as him.
  `GmailApp` asks to read, change and delete all of it.
* **Google's daily limit** (100 recipients on a personal account, 1,500
  on a school one). The script reports what is left
  (`MailApp.getRemainingDailyQuota`), and a send that would run past it
  is refused before the first email, rather than stopping half way
  through a class.
* **The record**: a new `mailed` table in `record.db` -- run, student,
  address, when -- written as each email goes. It is the tool's, so
  SQLite. *Open:* pressing the button a second time sends only to the
  students not yet emailed (proposed: so a failure or a late grade can
  be finished without emailing the class twice), or to everyone again.

### The permission, once

Sending mail is a new permission for the script. Every course's script
has to be pushed again and its existing deployment updated -- updated
rather than replaced, so its URL, which is in `secrets/`, stays the
same -- and then authorized once, signed in as the form's owner. The
authorize panel on Settings already exists for exactly this. The script
reports a version from `ping`; until it reports the version that can
mail, the button explains that one step is left and the link goes to
Settings, rather than failing on the first student.

**Corrected 2026-12-01, on his own course.** The update does not stop
every call. Google ran MAT 106's updated script for `ping`, push and
pull, and refused only `MailApp` ("You do not have permission to call
MailApp.getRemainingDailyQuota"). So the update reported success, the
grant card never showed, and the email panel sent him to a card that
was not there. Now `provision.reach` asks a script new enough to mail
for its allowance (`quota`, which sends nothing) and treats a refusal
as "needs authorizing": Update the script ends on the card, and the
card's own check waits until mail is allowed. Opening the web app may
not ask for a permission the rest of the script runs without, so the
card also says the sure way: the script editor, `doPost`, Run, Allow.

### Testing without emailing anyone

No test sends mail: `form.call` is replaced, or `urlopen` beneath it
in the end-to-end test, at an `example.invalid` address. The live
check is on
`Demo`, the one invented course (2026-11-20: `Scratch` was retired on
purpose, so that there is one test course, not two). Demo has no form,
and the sender is a form's script, so the check borrows one and gives
it back:

1. Back up Demo's `record.db` and `roster.toml`.
2. Settings, Create: a throwaway form and script in his Drive.
3. Point one student's address at his own. The other seven stay at
   `example.invalid`, which cannot deliver.
4. Send from Prior assessments, after he says so.
5. Put both files back, remove Demo's connection to the form, and he
   trashes the form in Drive.

Nothing about the borrowed form is written into the map. Demo's
students all have `example.invalid` addresses, so a send that went
wider than meant would reach no one.

### Not covered

* **Writing on the blank back of a sheet.** Blank padding carries no
  footer code, so a back with working on it reads as blank or
  unreadable and is never placed -- and so it is not attached. Fixing
  that means printing a code on every back.
* **Scans and other places.** The send takes a run and a list of
  students, so a second button elsewhere calls the same function.

## 22. Preferred first and last names (2026-11-20)

**Status: built and checked 2026-11-20, uncommitted.**
- Tests: 1851 passing, 13 break-checks caught, `tools/check.py` all clear.
- The Roster was operated in the browser on Demo.
- MAT 106's roster was read with counts only.

**Settled the same day: no re-import.** He chose a one-time split of the
names already there: First is the first word, Last the rest. All 45
rebuild exactly, so no printed name changed. The eight nicknames are now
their First, as he accepted. The section's last part records the
question and the counts. This is his Sheets
proof of concept, which is the specification (principle 7). There, a
nickname was stored apart from the surname, and the printed name was
made from the two.

### What was there

- `Student.preferred` is one string holding the whole printed name
  ("Print as" on the Roster). It was made a whole name on 2026-10-01,
  so that a lone "Matt" could not replace a printed name. With the
  printed name now worked out from parts, that risk is gone.
- `first` and `last` (the registrar's) exist and are kept by the import.
  The importer fills them from separate columns, or by splitting a
  "Last, First" full name, and a re-import fills them on students
  already on the roster (`classlist.merge`).
- **On MAT 106 (counted 2026-11-20): `name` is filled for all 45, and
  `first`, `last` and `preferred` for none.** The roster has not been
  through an import since those fields existed. The class lists in his
  Downloads carry the columns: two have separate Last/First, and two
  have a full name the importer splits.
- The email's `{{first}}` (DESIGN 21) took `first` ahead of the
  preferred name. That is backwards, and this section fixes it.

### The decisions

1. **Two stored fields, `pref_first` and `pref_last`**, both optional.
   They replace `preferred` (his naming, 2026-11-20).
2. **The printed name is worked out, never stored:**
   (`pref_first` or `first`) + " " + (`pref_last` or `last`). Where
   `first` and `last` are both empty, it is `name`, as today. So
   setting `pref_first = "Matt"` alone prints "Matt Clifford".
   `Student.display` is the one place this rule lives.
3. **Each falls back to the registrar's**: `pref_first` to `first`,
   `pref_last` to `last`. That is how printing behaves, and so is
   everything else that shows a name (his answer, 2026-11-20).
4. **The Roster tab**:
   - "Print as" becomes two columns, preferred first and preferred
     last. A blank shows the registrar's name greyed, as a placeholder.
   - **The name-order switch orders them too.** With Last, First on,
     preferred last comes before preferred first, so the two pairs read
     the same way round (his request, 2026-11-20). One switch, one
     preference per table, as now (`nameFormatSwitch`, `NAME_TABLES`).
5. **Email template fields**:
   - `{{first}}` and `{{last}}` are the registrar's, with the same
     fallbacks `first_name` uses today when they are empty.
   - `{{pref_first}}` and `{{pref_last}}` are the preferred ones, each
     with the fallback in 3.
   - `{{name}}` is the printed name, first name first.
   - The default greeting becomes `Hi {{pref_first}},`.
6. **Every copy of the name list learns both fields.** That covers
   matching (`classlist._index`), and the four privacy paths:
   - pseudonyms (`privacy`, `vault`);
   - masking a file (`mask`);
   - masking a course (`maskcourse`);
   - the commit guard (`nameguard`).

   A field one of them misses is a real name leaking past it, so a test
   puts a preferred name through each.
7. **Migration: none, and an old key is refused.** None of the 14
   roster files under the home (counted 2026-11-20, `jobs/` copies
   included) holds a `preferred` value. A roster that does is refused,
   with a sentence naming the student and the two keys to use instead.
   A conversion path for files that do not exist would be code nobody
   runs (principle 1).
8. **Filling `first` / `last` on MAT 106** is a re-import of his class
   lists. Until he does it, the printed name and the email's names fall
   back to `name` and its split, as today. It is his data and his step.
9. **The registrar's name splits too** (his decision, 2026-11-20).
   - The Roster's one Name column becomes **First** and **Last**,
     editable.
   - The switch orders both pairs: Last, First, Pref last, Pref first,
     or the reverse of each.
   - Every name column now sorts like any other column, ascending then
     descending. The Name column's four-state cycle (`sortKeys`: last
     each way, then first each way) goes from the Roster.
   - The order is the column order and not a reformatted string, so
     `unfileName` and the comma rule go too.
   - A blank First or Last shows the split guess greyed, as a
     placeholder, never as a value.
   - **Both registrar columns are frozen**, whichever way round, and the
     switch sits on the far right of the second, clear of the heading's
     text and sort arrows by `--s3` (his corrections, 2026-11-20). The
     second sticks at `--pin2`, the first's width, which `sizeColumns`
     sets.

### What stays, and why

- **`name` is still stored, and is still the weakest key.**
  - `seating.toml` matches a seat by sid, else by `name` or the printed
    name (`index_by_name`).
  - `roster.find` and `keys_of` try it last.
  - A class-list re-import matches on it.

  So it is not dropped. An edit to First or Last on the Roster rewrites
  `name` as "First Last", exactly as an edit to Name does today, so the
  stored identity and the shown one never disagree.
- **An edit that would leave half a name is refused.** That covers
  First without Last, Last without First, and a preferred name on a row
  with neither. Each is refused with a sentence; the remedy is typing
  the other part or re-importing the class list. A guessed half is never
  saved (principle 1).
- **The printed name is unchanged until parts exist.** `display` is
  composed only when `first` and `last` are both stored. Otherwise it
  is `name`, as now. MAT 106 prints exactly what it prints today until
  the re-import.

### Every other surface

- **Progress**: one name column, its own switch, the four-state cycle.
  It sorts on the shown parts, the preferred else the registrar's,
  instead of splitting `display`. That is no guess once parts exist.
  Its layout is not split; ask him before changing it.
- **Scans' review**: shows the name the record says was printed on that
  paper, which is history and must not follow a later edit.
  Unchanged.
- **Print's "who gets what"**, **Seating**, **the email**: all read
  `display`, which carries the new rule with no change of their own.
- **The privacy paths** (decision 6):
  - `maskcourse.learn_students` masks `pref_first` as a given name,
    `pref_last` as a surname, and the shown name in both orders;
  - `nameguard` collects both fields' words;
  - `privacy.saw` goes through `learn_students`, so it follows;
  - `mask` (spreadsheet columns) is about files, not the roster, and is
    unchanged.
- **The vault and a second surname.** A person has one fake surname, and
  `_candidates("last")` offered only that. A `pref_last` that differs
  from `last` (a hyphenated or married name) would find every candidate
  taken and stop masking with a `VaultError`. That is safe, but it
  blocks the work. So a different surname for the same person is
  offered fresh draws from the surname pool, kept injective like every
  other spelling. Existing vaults are unaffected: the new path only runs
  for a second spelling.
- **The column sizer** measured a heading as its bare label. That was
  harmless under the old Name column's 150px floor. A 90px Last column
  put "LAST ↑ 2" on top of the switch, and a click on the switch sorted
  the column; the browser run found it. The column carrying the switch
  is now measured with its arrow, rank and switch; others are unchanged.

### The re-import and the eight (counted 2026-11-20, not decided)

A re-import was run against his roster in memory, never written, using
the two class lists in Downloads (`class-list.csv`, `class-list2.csv`).
It gives all 45 students First and Last. **Eight printed names would
then change**:

- In every one of the eight, only the given name differs. The roster
  name is "X Surname", where X is not the registrar's first name and the
  surname matches exactly: names he typed as the student goes by.
- Composing from the parts would print the registrar's given name
  instead.
- The older of the two files would also add two students the roster
  does not have. They are likely stale; his current exports are the ones
  to import.

The options, his to choose:

1. **The import keeps today's printed name.** A student getting First
   and Last for the first time, whose `name` is exactly "X Last" with X
   other than `first`, gets `pref_first = X`. That is string arithmetic
   on two known strings, not a guess. Anything that does not line up
   that way is listed (by row, not by name) for him to set by hand.
   Recommended: principle 9, absence means the old behaviour, so a paper
   prints tomorrow what it printed yesterday.
2. **He sets the eight by hand** on the Roster after importing. Until he
   does, those papers print the registrar's given name.

## 23. The Print job tab, redesigned (2026-11-21 to 11-27)

**Status: agreed through five rounds of a clickable prototype, and
built 2026-11-27** (steps 1 to 6; "as built" subsections below record
where the build decided what the prototype left open). The prototype is
the reference for look and behaviour:
https://claude.ai/artifact/PNb6psYVL2SgiFCBkdKmq2 (version 5, plus the
corrections in "His last round" below). The options page that started
it is https://claude.ai/artifact/6mBvA3aNuFDNhaiTFrrNZY. Each decision
below is his unless marked as a proposal.

### What was wrong

- The tab was 1,600px tall: eight stacked panels, with Build at the
  bottom.
- Words did the work of controls: a sentence under every control, a
  subtitle under every list.
- There was no type scale.
- There were two 30-row checklists, each scrolling inside the page.
- Variants were raw code names, in a panel far from their skill.
- Save and Build were separate steps, and the "Save first" toast landed
  on Save.

### Layout

- **Header**, fixed to the top of the window:
  - the title (editable in place) and the date, pinned left;
  - **Open** and reset, pinned right.

  The date is an 8px rounded box like the buttons beside it, not a
  pill: a pill reads as a tag or a status, and nothing else in the tab
  has one. All three controls share one height (32px), one border
  weight and one font weight, so the header is one row of one material.
- **The class table** fills the middle and scrolls on its own, both
  ways.
- **Settings** sit in a docked panel on the **right**, about 276px, in
  the material of Progress's flyout (`--surface-1`, a border on the
  edge it meets the table):
  - Material puts a side sheet opposite the navigation, which here is
    the left rail;
  - Apple presents an inspector as the trailing column;
  - it puts Progress and Print on one rule: left is where you go, right
    is settings for what is in the middle.
- **The action bar**, fixed across the bottom like the Save bar, and
  always present on this tab, because Build always applies:
  - counts on the left, number then word with space between and no
    separator characters: "8 students 24 papers 14 keys 2 spares";
  - "Unsaved" and Discard when something has changed;
  - the **Build PDF** split button, pinned bottom-right.

  Microsoft's layout guidance puts commit buttons in the lower-right,
  and this is where Save already lives in the app.
- **Nothing important leaves the window.** The page height is the
  window's (one grid row of `minmax(0, 1fr)`), so the panel and the
  table scroll inside it. In prototype v4 the tall panel had stretched
  the page and pushed Build below the bottom edge.

### The panel, top to bottom

1. **Import choices.** One box, holding the import and the setting that
   depends on it:
   - a label, with Pull as a small download button at its right;
   - a dropdown: **None** first, then every date the form has responses
     for, newest first, defaulting to the newest;
   - a line underneath, numbers in bold: "**5** answered **4** ticked
     didn't" -- answers for that date, and ticked students without
     one;
   - **No-choice default**, a grid shown only when a date is chosen.

   **Answers for any other date are simply not answers** (his ruling).
   The "chose for another day" warnings are gone; there is nothing
   left to be stale. The "Check without writing" dry run is gone: it
   existed because a pull overwrote the roster's choices, and per-date
   storage (below) overwrites nothing.
2. **Add for everyone.** A grid, always shown. It is the same thing the
   old "Same for all" / `simply_print` did: with Import choices on None,
   every paper is exactly this list. So the mode toggle is gone, and
   nothing resets when the import changes.
3. **Variants.** One row per skill in play that has variants: the slug,
   then a dropdown of friendly names. A row with nothing chosen is
   outlined amber. The row appears only while its skill is in play.
4. **Versions.** A − [n] + stepper, the middle box typed into, like the
   seating chart's zoom. The minimum is 1, and it defaults to the
   seating chart's count. **Above the chart's count**, the control is
   highlighted and a short note appears, only while that is true,
   saying the letters past the chart's last one are assigned by hand in
   the table.
5. **Include.** Three toggles, each an icon and a word: Names, ID field,
   Scan code.
6. **Answer keys.** A segmented None · 1 · 2 · 3, then a plain text box
   (no spinner, since 1 to 3 are already buttons) for any other number.

The grids:
- six columns, slug tiles in the app's own face (Figtree), the title on
  hover;
- no marker for "has variants": the Variants rows say that;
- no icons on these labels, and no explanatory text under any control.

### The table

- **Columns:** a tick, Name, Sec, Ver, and **Skills**. All sortable with
  the app's existing sorter.
- **Section bands**, each with a checkbox that ticks or unticks the
  whole section and shows the partial state.
- **Skills is one clickable box spanning two sub-columns**:
  - "chose or default" -- one column, because the two are mutually
    exclusive;
  - "for everyone".

  Clicking anywhere in the box opens the editor.
- **Chip styles match the grid each skill came from**, so the source is
  shown by shape and fill, never colour alone (WCAG 1.4.1):
  - chose, or an override: a raised neutral chip with an ink border;
  - no-choice default: a green outline on a light fill, as that grid's
    selected tiles;
  - added for everyone: solid green, as that grid's selected tiles;
  - excluded for this student: dashed and crossed through, never
    simply missing.
- **The editor** is a popover with one grid:
  - this paper's own skills, styled by their source; changing them
    makes an override;
  - Add-for-everyone skills solid; clicking one excludes it for this
    paper only;
  - "Undo changes" and "Apply".
- **Spares are rows**, in their own band at the bottom. Each has a
  tick, a version and skills, edited with the same popover, and starts
  as a no-answer student's paper would. "Add a spare" is the band's
  last line. Nothing about spares stays in the panel.
- **Draw is dropped**:
  - the table already shows each paper's version;
  - the seeds a run used are recorded, and shown in Prior assessments,
    for the one case that needs them (a reprint).

### Build

- **It saves first.** One click both saves and builds. The job file
  still records exactly what was built.
- **It is never disabled** when something blocks it (Smashing;
  Roselli; Basis). Instead:
  - an amber outline and a count badge;
  - hovering lists the blockers;
  - clicking opens a short list above the button, each item jumping to
    and flashing the control that fixes it;
  - the amber stays on that control too.

  The server still refuses a bad build: the page's check is a
  courtesy, never the rule.
- **The split button** (NN/g, Fluent): Build PDF with a document icon,
  and a chevron for **Save as draft**. The primary action is not
  repeated in the menu. One shared outline; the chevron is rounded on
  its outer edge only.
- **Open** in the header lists named drafts, then recent prior runs.
  Opening one loads its settings as unsaved changes, so Discard still
  works.

### What changes underneath

1. **Friendly variant names**: `printit/variants.toml` in the bank, one
   table per skill mapping the code name to a label (option V1). A code
   name with no entry is tidied automatically (`listing_only` becomes
   "Listing only") and never shown raw. Nothing is regenerated; the
   labels never reach the platform.
2. **Responses per date.**
   - A pull stores every response in `record.db` (tool-written, so
     SQLite: principle 6): one row per student and confirmed date, the
     latest for that pair winning, as now.
   - It no longer writes choices into `roster.toml`.
   - The job names `import_from` (an ISO date, or empty for None).
   - The build reads that date's choices from the record into the
     same `skills` the selection modes already compose
     (`apply_selection_modes`), so the composition rule is unchanged.
   - A roster still carrying `skills` / `chose_for` from before is read
     as one more dated set of answers (principle 9).
3. **Exclusions.** A new `[exclude]` table in the job and the
   publication: student key to slugs removed from `append_for_everyone`
   for that student only. `apply_selection_modes` takes it.
4. **Spare rows.** `[[spare]]` entries, each with `skills` and
   `version`, replacing `[[extras]]` (one skill, N copies, versions
   shuffled).
   - An old `[[extras]]` entry is read as N spare rows of that skill
     with the shuffled versions it always had.
   - `build_extras` becomes a build of named-less papers, the same as
     a student's.
5. **Version count.** `versions` in the job: the number of letters
   this run uses.
   - It defaults to the chart's count, and letters past it only ever
     come from per-student moves.
   - **His ruling (2026-11-27): below the chart's count, seat letters
     past the count wrap** (A B C D with 2 becomes A B A B). The
     existing collision check reports any neighbours that then share
     one.
6. **Named drafts**, in `courses/<course>/drafts/<name>.toml`, in
   `job.toml`'s own format. `job.toml` stays the working draft.
7. **The mode keys go.** `mode` and `simply_print` become `import_from`
   plus `append_for_everyone`. An old draft with `mode = "same"` is
   read as None plus its list.

### Order of work

Each step is tested and break-checked before the next.

1. Friendly variant names.
2. The job model: `import_from`, `exclude`, `spare` and `versions`,
   with old drafts read as before.
3. The build: exclusions, spare rows, the version count.
4. Responses per date: pull, store, the import.
5. Named drafts and Open.
6. The tab itself, rebuilt to the prototype, then operated in the
   browser on Demo.

### His last round (2026-11-27), applied to the build, not the prototype

- No explanatory text under Versions; the stepper replaces the
  segmented control.
- Skills as one box over two sub-columns, as above. The prototype's
  popover did not open in its column layout, which the build must not
  repeat.
- Counts as number then word.
- The split button's chevron was rounded on the wrong side with a
  thinner outline.
- The answer-keys box has no spinner.
- The date is a box, not a pill.
- The header controls are made uniform.

### The job model, as built (steps 2 and 3, 2026-11-27)

Steps 2 and 3 are built together. A run file in the new shape, read by
the old build, would quietly print the wrong papers -- an `import_from`
of None that the build did not know would have read every student's
choices -- and this is a live course.

**One rule for every paper.** A student's paper and a spare's are made
by the same function (`roster.paper_skills`), in this order:

1. **Own skills.** An override if there is one; else, when importing,
   the student's answer for that date; else nothing.
2. **No-choice default**, when own is empty and a date is imported.
   Under None there is no default: the grid is hidden then, so a value
   left in it must not reach paper.
3. **Add for everyone**, each skill not already there and not excluded
   for this paper.

**The draft** (`job.toml`) gains, and loses:

| key | value | old draft read as |
|---|---|---|
| `import_from` | `""` for None, or an ISO date | `mode = "same"`: `""`. `mode = "chose"`: the draft's own date -- the old tab already called any other day's answer stale |
| `[exclude]` | student key = slugs taken off Add for everyone | nothing excluded |
| `[[spare]]` | `on`, `skills`, `exclude`, `version` | each `[[extras]]` entry as `copies` rows of its one skill, version drawn, every Add-for-everyone skill excluded -- so it prints what it did |
| `version_count` | letters this run uses; 0 is the chart's count | 0 |
| `mode`, `simply_print` | no longer written | `simply_print` joins the front of `append_for_everyone`; overrides are dropped, because "same" never printed them |

A spare row's `skills` are its own, as an override is a student's:
empty means "as a student who did not answer". `version` empty means
drawn, shuffled among the run's versions as extras always were.
`on` is the row's tick; an unticked spare stays in the draft and is not
in the run.

**The old tab keeps working** until step 6 replaces it.
`printjob.legacy_view` adds `mode`, `simply_print` and `extras` to what
the tab is sent, and `save_draft` upgrades what it sends back by the
same rule as an old file. Both go in step 6.

**The run** (`publication.toml`), as the app writes it:

- `[selection] import_from` is always written -- `""` is an answer,
  and absence means a file from before it (principle 9), which reads
  every student's choices whatever their date, as such a run did.
- `default_when_missing` is written only when importing.
- `[exclude]` and `[[spare]]` (ticked rows only) are new.
- `[print] version_count` is written only when it is not the chart's.
- Old keys still read: `simply_print` and `[[extras]]` replay exactly
  as they built. A file mixing `simply_print` with `import_from`, or
  carrying a default under None, is refused with a sentence.

**The version count.** Named `version_count`, not the `versions` of
item 5, because `[versions]` already holds the per-student moves. Below
the chart's count, a seat's letter wraps (his ruling); above it,
nothing changes until a student is moved by hand. A move or a spare
naming a letter past the count still draws that letter.
`printed_collisions` reads the wrapped letters, so neighbours who now
share one are reported.

### Responses per date, as built (step 4, 2026-11-27)

**Where they live.** A `response` table in `record.db`, one row per
student and confirmed date: the student's roster key, the ISO date, the
skills in the order chosen, any options that named no skill, and the
form's own timestamp. No address: the key is what joins (principle 5),
and nothing needs the address once it has been matched (principle 8).

This is the one place the record feeds a build, and `record.py`'s
opening says why it may. The rest of the record is what printing did;
this table is what students asked for, an input like the roster, kept
in SQLite because the tool writes it (principle 6).

**A pull mirrors the form.** Every row is replaced, in one transaction,
by what the form holds now:

- An answer deleted from the form leaves the record too. An answer
  that lingered after its response was deleted would be a wrong paper.
- **Refused** when the form returns no responses and the record holds
  some: a form that suddenly holds nothing is likelier a fault than a
  fact. `--force` mirrors it anyway.
- Nothing else refuses a pull now. The old refusal for an unknown
  address or skill would, under a mirror of every date, block every
  pull for the rest of term over one bad response from September.
  Both are still reported on every pull, for every date.

**Which date.** The confirmation says month and day ("Friday, 9/25").
The year is the one that puts that day nearest the response's own
timestamp, so a December answer for 1/8 is January of the next year.

**Which answer.** The latest per student and date, across every address
the student has. Before, the latest won per address, so a student
answering once from each of two addresses counted twice.

**An option naming no skill** is stored on the row, beside the skills
it did name. A build whose imported answers include one, for a student
in the run, is **refused**, naming the student and the option. An
override for that student fixes it. Better than a paper quietly short
of a skill the student asked for.

**The roster's old answers** (`skills`, `chose_for`), written by pulls
before this, are read as one more dated set (principle 9). They count
for their own date only, and a record row for the same student and date
wins.

**An answer with no date counts for no date.** In step 3, an undated
answer counted for any date, as "from before dates were". That is the
10/16 failure, an old choice read as a current one, and his ruling says
an answer for another day is not an answer. MAT 106's roster has one.
A run file with no `import_from` still reads every roster choice
whatever its date, as such a run did.

**A pull no longer writes `roster.toml`.**

**The old tab, until step 6:**

- Its staging table shows each student's answer for the draft's import
  date, or the run's date.
- Its "Check without writing" still works: a pull with `write=False`.
- The pull report keeps its shape for the course's assessment date.
  `stale` is gone, because a pull clears nothing now.

**For step 6's dropdown:** `responses.answered_dates` lists every date
with answers, newest first, with a count.

### Named drafts and Open, as built (step 5, 2026-11-27)

**A named draft is a copy of the working draft.** "Save as draft" first
saves the working draft (`job.toml`), as every edit does, then copies
it under a name to `courses/<course>/drafts/<file>.toml`.

- It is in `job.toml`'s own format, written by the same code, so there
  is one writer of the format.
- The name a person typed is kept inside the file (`draft_name`). The
  file's own name is that name made safe for a folder, which can lose
  characters, so it is never read back as the name.

**Saving over a name.**

- A name already saved is refused unless the request says to replace
  it; the tab asks first.
- Two different names that make the same file name (`W1/W2` and
  `W1_W2`) are refused outright, naming the draft already there. Saying
  "replace" does not override this.
- A name must have something in it, and is at most 60 characters.

**Open** lists:

1. the named drafts, most recently saved first;
2. the course's runs, newest first, leaving out delisted ones.

What the tab calls "recent" is the tab's to cut.

- **Opening a draft** sends back its whole contents, title and date
  included -- it is that draft -- and saves nothing. The tab shows them
  as unsaved changes, so Discard puts the working draft back.
- **Opening a run** is the existing reuse (`printjob.reuse`): its
  settings, never its title, date, seeds or per-student edits.

**Not built: deleting a named draft.** It was not in what he agreed,
and the list only grows by his own saves. A file in `drafts/` can be
deleted by hand meanwhile. Proposed for step 6 if he wants it.

### The tab, as built (step 6, 2026-11-27)

**Save as draft names the draft by its title**, as the prototype did
("Saved *title* as a draft"). It saves the working draft and files a
copy under that title. If a draft with that title exists, the tab asks
before replacing it. So there is no separate Save: an edit is kept by
Build or by Save as draft. Leaving the page with unsaved changes asks
first, as Roster does.

**Ticks are `who` and `only`.**

- Every live student ticked is `who = "all"`.
- Anything less is `"these"`, with the ticked keys in `only`.
- None ticked is a blocker, and the build refuses it too.

**Versions.**

- The stepper shows `version_count`, or the chart's count when it is 0.
- Setting it back to the chart's count stores 0, so a later change to
  the chart is followed.
- A student's Ver menu offers the run's letters. A spare's adds
  "Drawn", the empty version, so an old extras row says truthfully what
  it does.
- **A second copy of the wrap rule** (`assemble.wrapped`) lives in the
  page, because the table has to show the letters as the stepper moves.
  It is one line of modulo, and a test holds the two together.

**Build** sends the draft with the request. The server saves it through
`api_print_save`, so it is checked the same way, then builds. One click,
one request: no window in which a draft is saved and not built.

**The result card** sits above the table, as the prototype placed it:

- "Built", with Open PDF and Folder;
- below it, every warning the old tab printed, each its own line:
  collisions, unseated students, header gaps, an anonymous run,
  overrides that matched nobody, a record that could not be written,
  and template fields nobody sets.

A pull's report uses the same card.

**Notices** that had banners keep them, above the table: no roster or
no bank, the roster changed since the tab was last open, and the form
connection.

**His first look (2026-11-27), applied:**

- **A student with no skills is not a blocker.** Not every student needs
  a skill for a print job. The build gives such a student no handout
  (no paper, no record row, not in the count), and the bar counts
  students who get a paper.
- **The blocker count is inside Build**, after its label. It was a
  corner badge, and on a split button a corner belongs to neither half.
- **Import choices reads "17 answered 21 didn't"**, out of the whole
  class, with no mention of ticks.
- **Unsaved is a dot**, the rail's mark, with the words on hover and
  for a screen reader.
- **The bar is in the tab's flow, not floating**, so it cannot cover the
  table however tall it gets. **Build never wraps**: the counts give way
  first.
- **The header's three controls share one material**, and the dead
  space under the header (three stacked gaps) is one 12px gap.
- **The table's scroller has no top padding.** The rows scrolled
  through that strip, above the sticky headings.

**His second look (2026-11-27), applied:**

- **The date is a button that opens the browser's picker**
  (`showPicker()`). It was a label over an invisible date input, and a
  click there focused part of the date and opened nothing.
- **The bar's counts become glyph and number** (person, page, key,
  spare) when the words would wrap. Decided from the words' own layout
  every time, so it cannot flap. The word stays as hover and accessible
  name.
- **The button that opened a float closes it**: Build and its blockers,
  the chevron and its menu, Open and its menu.
- **A band's count is at its right end, in words** ("4 students"), as on
  the Roster, and sticks to the visible edge as the Roster's does.
- **Every control in the panel is 32px in `--t-md` at 600.** The keys
  are one control in one border: None, 1, 2, 3, then the box for any
  other number as the last segment.
- **The panel's selects draw their own arrow** a padding's width from
  the edge. The app has no standard select: five places style a native
  one each (`.fields`, `.picker`, `.vpick`, `.psel`, `.pver`). Making one
  is a roadmap item.
- **The settings panel collapses**, from a button at the header's right
  end that stays put; remembered per browser. It and the Progress
  drill-in **slide** (`.slide`, `slidePanel`: one copy for both). The
  app honours "reduce motion", which switches the slide off.
- **The heading's checkbox matches the rows'.** The app's `td input`
  made the rows' 20px wide and the heading's stayed 13.
- **The Skills heading is one line**: "Skills" over the paper's own part,
  "For everyone" over the second. The second line of sublabels made the
  whole header twice as tall.
- **printit stopping says so.** "Failed to fetch" on every tab switch
  was the Demo server stopped under an open page. A failed request now
  puts up the same lasting bar as a restart, naming the cause.

**His picks from the options (2026-11-28), applied:** the count is one
fraction, "17 of 38 answered", its number amber while anyone is
missing. The verb may still change; options offered. Pull is a 32px
button beside the box, the box's own height and border, and hidden
with no form. It stays a button rather than pulling on its own,
"for now".

**His third look (2026-11-28), applied:**

- The count reads "17 of 38 responded" (his word), its number in the
  ink colour, not amber.
- The dropdowns' arrow is the app's own `chev` glyph, turned down, laid
  over the select by `selectArrow` (not two gradients).
- The skills column is "Per student", beside "For everyone".
- **The table is the Roster's, where the Roster has the piece.** The
  sort was already shared (`makeSorter`). The bands are now the
  Roster's `sectionBand`, with the group's tick as a first cell, so
  the section name and the count both hold still when the table
  scrolls sideways; before, Print had its own band, whose name
  scrolled away. The frozen columns are the Roster's rules and its
  `pinOffsets`: tick, #, and Name stay. The bands follow the Roster's
  rule too: drawn from runs of one section in the sorted rows, so a
  sort that interleaves sections removes them. Spares are their own
  band at the bottom, as Dropped is on the Roster.
- **A # column: the place in the stack.** It shows the ticked students
  in seating order, which is print order, then the ticked spares,
  which `assemble` puts last. A row that will not print shows a dash.
  It sorts by seating place, so ticking a box never moves a row. It
  is the default sort, and the reset says "Back to print order".

**Not yet one table.** He asked for one table for every tab, modified
per tab. What is shared today: the sorter (five tables) and the
section bands (Roster, Progress, Print). What is not: column sizing
and the drag-to-resize grip (`sizeColumns`, `addColumnGrip`, Roster
only, hard-wired to `#roster` and `COLUMNS`), and how a row is drawn.
The roadmap carries the rest.

**Still open: collapsing a side panel.** He likes one button in one
place, but sees two problems: Progress has no natural spot for it,
and on Print the header button is far from the panel it opens. The
proposal in front of him puts the button on the panel and leaves a
rail when it is shut, for both tabs (notes, "His third look").

**The bridge to the old tab goes**: `legacy_view`, `tab_mode`, and the
upgrade of a request. A request still carrying `mode`, `simply_print`
or `extras` is a caller bug and is **refused**. `upgrade` stays,
because it reads old files.

## 24. One table for every tab (proposed 2026-11-28)

**His request:** one table, built once and adjusted for each tab's
needs, rather than a table per tab. It is belief 2, "one copy of each
rule", applied to the place it has failed most visibly: the Print tab
grew its own band, which drifted from the Roster's (the name scrolled
away, the count did not), and its own column freezing, which slipped a
pixel the Roster's does not.

### 24.1 What there is today

Six tables. One piece is shared by all of them; the rest are
written up to three times.

| | sort | bands | frozen columns | widths | rows drawn by |
|---|---|---|---|---|---|
| Roster | `makeSorter` | `sectionBand`, plus Dropped | `pinleft`, `pinleft2`, `pinright`, offsets from `pinOffsets` | `sizeColumns` (measured, squeezed by `rank`), drag grip on the frozen names | its own loop, a branch per kind of column |
| Print | `makeSorter` | `sectionBand` with a tick cell, plus Spares | `pinleft` to `pinleft3`, the Roster's rules | the browser's (`table-layout: auto`) | `studentRow`, `spareRow` |
| Progress | `makeSorter` | `sectionBand`, but static | its own CSS: Name at a fixed 190px, Sec at 54px | `evenSkillColumns` | its own loop |
| Scans, matched | `makeSorter` | none | none | none: its columns carry `min` and `grow`, which nothing reads | a generic loop over `column.cell(row)` |
| Scans, unplaced | `makeSorter` | none | none | none | the same generic loop |
| Scans, imported stacks | `makeSorter` | none | a `pinright` class with no rule behind it | none | the same generic loop |

So there are **three ways of freezing a column** (the Roster's
classes, Progress's fixed widths, and a class on the stacks table that
does nothing), **two of drawing a row** (a loop that knows each column,
and Scans' loop that asks the column), and **one way of sizing**, which
only the Roster has.

### 24.2 The shape

One function, `makeTable(spec)`, that owns everything a table does and
nothing a tab means. A tab hands it a description; it hands back
`render()`.

```
makeTable({
  table,        the <table> element
  key,          names it in saved widths and shut bands ("roster", "print")
  columns,      as today, plus the fields below
  defaults,     the default sort, as today
  resetTitle,   as today
  rows,         () => the rows to show
  groups,       optional: how rows fall into banded groups
  rowClass,     optional: row => a class for its <tr> ("dropped", "poff")
})
```

**A column** keeps every field `makeSorter` reads now, and gains the
ones that are today scattered:

- `cell(row)`: what goes in the cell. Scans' convention, which every
  table adopts. The Roster's editable inputs, Progress's coloured
  marks and Print's skill box each become a `cell` function, kept in
  the tab that owns them.
- `pin: "left" | "right"`: frozen. The frozen columns at the left are
  numbered by the table in order, so a tab never writes `left2` or
  `left3` again, and `pinOffsets` places them.
- `resize: true`: carries the drag grip. Today only the Roster's
  frozen names do.
- `min`, `max`, `floor`, `grow`, `rank`: the Roster's sizing hints,
  read by one `sizeColumns` that takes the table instead of reaching
  for `#roster`. A table that gives none is left to the browser, as
  Print's is now.

**Groups** are the bands. `groups` says what to group by and what to
put at the bottom:

```
groups: {
  by: "section",                          bands from runs of one section
  lead: (members) => a cell,              optional, Print's tick
  tail: [{ label, noun, rows, key }],     Roster's Dropped, Print's Spares
}
```

The rule stays the Roster's: a band is drawn only while the sorted rows
run one section after another, so a sort that interleaves them removes
the bands. A tail group never mixes with the rest and is sorted inside
itself.

**What stays in the tab:** the columns and their cells, what a click
on a row does, and anything drawn around the table: Progress's legend,
the Roster's count, Print's tally.

### 24.3 In what order

Each step is a move with no visible change, so each is checked by
measuring before and after: every column's width, every frozen cell's
position across a scroll, and every band. That is how the pin slip was
found.

1. **The Roster becomes the first `makeTable`.** Most of the code
   comes from it, so this is mostly a move. Checked on Demo and
   Scratch 48, whose 48 rows are the size that shows a width problem.
2. **Print**, dropping `studentRow`, `spareRow` and its own loop.
3. **Progress**: its fixed-width freezing goes. Its band stays static
   if he still wants it that way (the reasoning is in `style.css`, above
   `#progress-grid tr.secband td`).
4. **The three Scans tables**: their loop is already the target shape.
   The `pinright` that does nothing either gets the rule or goes.

### 24.4 His answers (2026-11-28)

- **Only frozen columns can be dragged wider**, as on the Roster now.
  So `resize` is not a column option: every frozen column at the left
  carries the grip, and no other.
- **The bands behave the same on all three tables already.** The
  question was wrong: Progress's band *cell* is static in its CSS, but
  the name and count inside it stick, as on the Roster and Print. He
  checked and saw no difference.
- **Scans gets section bands** whenever its rows run by section, by
  the same rule as everywhere else. Under its usual sort, by
  confidence, they will not show.

### 24.5 One way of showing and sorting a name

There are two today. The Roster's is the one he has worked on most
(DESIGN 22): First and Last are columns of their own, each sorting
ascending then descending, frozen together, with the switch on the
second that turns both pairs round. Progress and the Scans matched
table have one Name column whose heading cycles four ways (surname
each way, then given name each way). Print has one Name column that
sorts on the whole printed name.

**The Roster's way, everywhere.** Every table that lists students has
two frozen columns for the name, in the order the switch says, each
sorting ascending then descending, and the grip on both. The switch
stays one per table, so turning the Roster round does not turn
Progress round (his ruling of 2026-11-20). What the two columns hold
is the name the table is about: the registrar's on the Roster, which
also has the Pref pair, and on the other tables the name that prints,
`Student.display` in its parts. The server sends the parts; the
browser does not split a name.

### 24.6 One roominess

Measured on Demo, 2026-11-28, the same way on each tab:

| table | text | row | heading |
|---|---|---|---|
| Roster | 15px, in an edit box | 45px | 32px |
| Progress | 15px | 31px | 35px |
| Print | 13px | 39px, set by its 26px select and 30px skills box | 35px |
| Prior assessments | 15px | 35px | 31px |

He finds the Roster too roomy, in both text and padding. **One set of
measures for every table**, as tokens that the shared table's CSS
reads and no tab overrides:

- text `--t-md` (13px); a name in weight 600 where it is the row's
  subject;
- every row 34px, from 4px of padding above and below and **every
  control in a cell 26px tall**: the Roster's edit boxes, the version
  select, the skills box, the action buttons;
- headings 32px, `--t-xs` upper case, as now;
- bands 32px.

The Roster shrinks most: 45px rows become 34. Print's rows shrink when
its skills box comes down from 30px to 26. Progress gains 3px a row.
**Checked on `Scratch 48`** before and after, since a 48-row tab is
where row height shows.

### 24.7 Already done (2026-11-28)

- **One scrollbar.** The Roster drew its own (no arrows, and a white
  square where its two bars met), the Seating palette had a thin one,
  and the rest were the browser's. Now every scroller is the browser's
  bar, arrows included, coloured by one `scrollbar-color` on `:root`,
  which also colours the corner. A table frame clips its bars to its
  rounded corners with `clip-path` (`.scroller`, `.roundclip`). The
  Seating palette is the exception to the clipping, because a clip
  would cut off its shadow.
- **The rule, enforced.** WORKING_RULES belief 2 now names the
  interface, printit's map lists the one piece for each job, and
  `tests/test_one_copy.py` fails on a second copy. It also lists the
  copies not yet folded in (six tables' sorters, eleven select rules)
  and fails if that list grows or goes stale. Watched failing on a
  planted scrollbar rule and a planted sorter.

### 24.8 Built (2026-11-28)

All six tables are `makeTable`s, in the order of 24.3: Roster, Print,
the three on Scans, Progress. The sorter ratchet is down to
`makeTable`'s own. Where the build differs from the plan above, the
build is what holds:

- **Rows are 35px, not 34.** A 26px control with 4px above and below
  is 34, and the 1px rule under each row makes 35. Every table was
  measured at 35, with 32px headings and bands a row tall. The Roster
  needed its edit boxes and its drop button made blocks: inline, they
  sat on the text baseline and made its rows a pixel taller.
- **Print's frozen columns are not draggable.** Only a table that
  sizes its own columns (`size`, the Roster) carries the grip. Print,
  Progress and Scans are laid out by the browser.
- **The name switch in a browser-laid-out table** sits at its
  heading's right edge with room kept for it. A float, as on the
  Roster, takes no width there, and it lay on "FIRST".
- **A guessed part of a name** (the roster has no First and Last for
  that student yet) is greyed, with the whole name and where to fix it
  on hover. `name_guessed` comes from the server alongside the parts.
- **Progress's frozen columns** are the shared rule now; its own
  fixed-width sticky CSS for Name and Sec is gone. Its two name
  columns are 118px each.

## 25. A side panel shuts to a rail (proposed 2026-11-28)

He wants one collapse button in one place on every tab, and named two
problems with what is built. Progress has no natural spot for one, and
on Print the button in the page header is far from the panel it opens.
Nothing in other apps settled it (notes, "His picks, and what other
apps do with a side panel").

**The proposal.** The button belongs to the panel, at its top-right
corner. A shut panel does not vanish: it leaves a rail, 28px wide, at
the window's right edge, with the button in the same place. So:

- **It is found where the panel is.** It sits on the panel, not in
  the header across the page.
- **It never moves.** Open or shut, the button is at the same
  top-right spot, because the rail is at the same right edge (the
  Zotero request).
- **Progress gets it by the same rule.** Its drill-in is the same
  panel. A click on a cell opens it as now; the button shuts it to
  the rail, which holds the last cell picked.

**The cost** is 28px of table on every tab with a panel, whether or
not it is open. Shown to him on Progress before anything is built;
**he accepted it** (2026-11-28).

**One symbol, both tabs.** The button is `»` while the panel is open
(it goes toward the edge) and `«` on the rail (it comes back out), on
Print and Progress alike. The Print header's `sidepanel` toggle goes,
and so does the drill-in's `×`.

**One width, both tabs: 280px.** Print's panel is 276px today and
Progress's 240px. The design systems looked at give one default width
for a side panel and a few fixed sizes when more are needed, never a
width per screen: SAP Fiori's side panel opens at 320px, and Material's
side sheet runs from 256px to 400px. Ours become one token, 280px:
Print's six skill tiles across still fit, and Progress's skill title,
cut off at 240px ("Greatest Common Di..."), gains 40px. Neither panel
can be dragged wider: restraint, and his answer on columns.

**Leaving the tab.** The panel lives outside its tab's section, so
hiding the tab left Progress's open over every other tab (his report,
2026-11-28; fixed the same day: `show()` shuts it at once, without the
slide). Under the rail, leaving a tab leaves that tab's rail behind
with it.

**Built (2026-11-28).** `setDock(box, rail, open)` and `dockButton` are
the one way either panel opens and shuts; the Print header's toggle and
the drill-in's `×` are gone. Measured, both panels 280px, and each
button at the same spot open and shut: Print's 4px from the window's
edge and 80px down, Progress's 19px in (left of the page's own
scrollbar) and 8px down. Two things the plan did not say:

- **The button is in a head that does not scroll.** On Print it was
  first put inside the settings, which scroll, so it sat inside their
  scrollbar, 15px from where the rail's would be. Print's panel is now
  a non-scrolling `.sidepane` holding a "Settings" head and the
  scrolling settings. Progress's panel does not scroll as a whole.
- **Progress's rail before any cell is picked** says "Click a cell in
  the grid and it opens here." rather than opening an empty panel.
  After that it reopens the last cell, lit.

Print remembers whether its panel is out (`printSideShut`), as before.
Progress's opens on a click and is shut on every visit.

## 26. One table, second pass: type, dropdowns, choices (2026-11-28)

His look at the build of 24 and 25, the same day. Six asks and a
question.

### 26.1 One look for every table's text

**What he saw.** Print's table "still isn't in alignment with the
others": the names bold, the heading cut off at the bottom, the fonts
mismatched. Measured on Demo:

| | heading | aligned | name |
|---|---|---|---|
| Roster | 12px, weight 600, spacing .04em | middle | 400 |
| Print | 11px, weight 700, spacing .07em | bottom | 600 |
| Progress | 12px, 600; skill headings 12px at .02em | middle | 400 |

24 shared the heights (24.6) and left each tab's own type on top of
them: `#p-who th`, `#progress-grid th.skillcol`, `table.matched th`.
Bottom alignment with no padding is the "cut off": the letters sat on
the heading's bottom rule. And the bold name was 24.6's own words, "a
name in weight 600 where it is the row's subject", which no other
table did.

**The rule.** One heading and one cell, set once on `table.dtable`:

- heading: 12px, weight 600, upper case, spacing .04em, muted,
  centred top to bottom, 8px each side;
- cell: 13px, weight 400, the ink colour, 4px above and below and 8px
  each side. **A name is weight 400** on every table.

A tab may still colour a column (muted counts) and align it (numbers
to the right). It may not set a size, weight, case, spacing or padding
on its cells or headings. `tests/test_one_copy.py` fails on a rule that
does, outside a list of the exceptions that hold pictures (the matched
and unplaced pages, 24.6).

### 26.2 Every table, Prior assessments included

Five tables were left out of 24: the run list, the delisted runs, a
run's skills, the email page's class list (21), and the column match
in the gradebook settings. All become `makeTable`s.

- **Delisted is the run list's last band**, shut until opened, as the
  Roster's Dropped is. It was a second table under its own heading;
  the sentence under that heading ("Out of the way, not deleted...")
  becomes the band's tooltip.
- **The email list's names are the two name columns** (24.5). The
  server sends the parts with each letter, as it does for Print.

### 26.3 The print order leaves the frozen block

Frozen on Print: the tick, Last and First. `#` becomes an ordinary
column straight after First.

### 26.4 How wide a frozen block may be (both chosen; 26.10)

He agrees the frozen part may be too wide, and asked what apps that
are not spreadsheets do. What was found:

- **NN/g** ("Data Tables: Four Major User Tasks", 2022): freeze the
  heading row and the first column, which should be the row's
  human-readable identifier. Nothing more is named.
- **Canvas and Brightspace gradebooks** freeze the student's name.
  Split into Last and First, both are frozen. Canvas offers the
  section and ids as optional secondary information in the name's
  own cell, not as frozen columns of their own.
- **Airtable** allows at most three frozen fields. **Notion** lets the
  reader pick "freeze up to this column".
- **AG Grid** never lets the pinned columns take more than the grid's
  width less 50px, and unpins columns by itself when they would.
- **Elastic's EUI**: scroll sideways "rather than compressing columns
  into illegibility". **GitHub's Primer** lists three ways to fit a
  narrow screen: set column widths, drop less important columns, or
  scroll sideways.

**Proposed, for him to choose:**

1. **A cap.** The frozen block never takes more than about a third of
   the table's visible width. Past that, columns stop being frozen
   from the right, Sec first and then First, and are frozen again when
   the window widens. This is AG Grid's rule, made gentler. Nothing
   on screen changes at a wide window.
2. **A width limit on a name part.** Each name column is at most about
   140px, cut off with "..." and the whole name on hover. Long names
   stop widening every frozen block.

Either can be built without the other. Both keep the frozen block to
the identifier, as NN/g and the gradebooks do.

### 26.5 Per student never wraps

The skills box stays on one line however narrow the window, and the
table scrolls sideways instead. Rows stay one height (24.6). EUI says
the same about short values: they never wrap or truncate. Built.

### 26.6 One choice control: the track

"Pick one of a few" was drawn four ways: the Scans Mark column and the
Progress drill-in (one pill, the choice filled in place, which he
likes), Answer keys (a box of hairline-divided cells), and the Seating
section switch (separate buttons). Two of the four were the same
track, built twice (`matchedMarkCell` and `cellTrack`).

**The track is the one.** `makeTrack` builds it, once, with:

- segments that are glyphs (the marks) or words (None, 1, 2, 3);
- a size: the table's, `tight` for the drill-in, or `fill`, where the
  segments share the width (the Print panel);
- an optional number box as its last segment, lit when it holds the
  choice (Answer keys' "any other number").

Not tracks: the Versions stepper (a count, with minus and plus), the
Include switches (each one is on or off by itself), and the nav.

### 26.7 One dropdown

Every `<select>` is `psel`, in the box `selectArrow` makes. In a table
row it is the row's control height (`--ctl-h`); elsewhere 32px. The
Print version cell keeps its one state, the accent when a version was
moved by hand, as a state of `psel`. The rules for `select.picker`,
`.extra select` and `select.vpick` style nothing any more and go,
with `.seg` and `.segmented`.

### 26.8 When the accent is filled and when it is a tint

His question: why are the Include switches a dark green tint with
green letters, and not the green itself with dark letters? There was
no recorded reason. The two looks grew up separately. The rule, so
there is one, follows what Material 3 does (a filled button for the
main action, a tint for a selected chip or the current nav item):

- **Filled** (the accent, dark letters) says **"this one"**: the chosen
  segment of a track, the screen's one main action, and Print's
  "for everyone" skill tiles, the stronger of its two levels.
- **Tint** (dark green, green letters) says **"on"**: a switch where
  any number may be on (Include, the default skill tiles), where you
  are (the nav), and hover.
- **Letters only**: a sorted heading.

By this rule Include stays a tint, and Answer keys' chosen number
becomes filled, because it is now a track.

### 26.9 Built (2026-11-28)

26.1, 26.2, 26.3, 26.5, 26.6 and 26.7, the same day; 26.4 waits for
his choice. Verified on Demo with real clicks. Where the build adds to
the plan:

- **The frozen block's edge is the table's.** The hairline down its
  right side was drawn three ways (`#roster .pinleft2`, `#p-who
  .pinleft4`, Progress's own borders), so moving `#` would have left
  Print's on the wrong column. `makeTable` marks the last frozen column
  `.pinedge` and one rule draws it.
- **A heading carrying the reset is right-aligned only when it has no
  words.** The rule meant for the Roster's actions strip also pushed
  Progress's "Last" and a run's "Seeds" to the right of their columns.
- **Per student's two parts are each at least as wide as the widest
  row's** (`fitSkillParts`, measured from the chips themselves), so the
  heading's two labels still sit over their parts with nothing wrapping.
- **Form boxes are 32px**, the dropdown's height and corners, so "How
  many" lines up with Name and Date on Update form.
- **Row links are weight 400** (the email list's names are row links).
- **Found on the way, fixed:** the email list put `.warnline`, which is
  `display: flex`, on a `<td>`, so the Pages column collapsed to its
  16px warning sign and the row lines broke. The warning is a span in
  the cell now. And the shared heading could not take a column with two
  classes (`ro seedcell`); the run list drew nothing until it could.
- **Seating's section switch** is the track in the island's colours: the
  island points the track's colour tokens at its own, and draws nothing
  of its own.

### 26.10 His choices, and what he saw next (2026-11-28)

**Both parts of 26.4.**

- **The cap.** The frozen block is at most a third of the width its
  scroller shows. Past that, frozen columns thaw from the right: Sec
  first on Progress, then First. **The leading name never thaws**, nor
  anything before it (Print's tick), so the row always says whose it
  is, even when that alone is wider than the third. A thawed column
  scrolls like any other and freezes again when the window widens.
  `makeTable` measures the headings after drawing and watches its
  scroller; the columns still say `pin: "left"` (the wish) and the
  table decides what is frozen now. A hidden table measures nothing and
  changes nothing.
- **A name part is at most 140px**, on every table that shows one: the
  name cuts off with "..." and the whole name shows on hover, only when
  it is cut, so a cell's own hover text (the Scans re-match hint) is
  not hidden behind it. On the Roster, where the names are edit boxes,
  140px is the four name columns' widest, and a width he drags still
  wins. Progress's name column is narrower (118px) and keeps its own.

**The track is a rounded rectangle, not a pill.** He asked whether a
pill beside rounded rectangles is acceptable. The app already had a
rule, unwritten: a pill is a label or a status (chips, badges, the
unsaved dot), and anything pressed is an 8px rectangle (buttons,
dropdowns, boxes, skill tiles). Design systems give a segmented
control their own button's shape: Apple's and Primer's are rounded
rectangles beside rounded-rectangle buttons, and Material 3's is a pill
because every Material 3 button is. So the track takes the button's
8px, and each segment the radius that keeps it concentric inside
(8px less the 2px padding and 1px border).

**Individual and Everyone.** Print's skills heading says "Individual"
over the paper's own part and "Everyone" over the rest (was "Per
student" and "For everyone"). The panel's "Add for everyone" is a
different thing, an action, and keeps its words.

**The frozen cells' seam: not reproduced, not fixed.** He saw a gap
between the tick and the name that broke the row rules and showed the
columns sliding underneath. On Demo in the pane (pixel ratio 1.5),
at 607, 800, 1000 and 1280px, scrolled by whole and fractional amounts,
the cells meet exactly when measured and nothing shows through when
the scrolling columns are painted red. Tried and taken out: a 1px strip
of each frozen cell's background past its right and bottom edges. It
changed nothing that could be seen here, and it covered the band's own
row rule, because a positioned child's `top: 100%` is the cell's inner
edge, above its border. The likeliest difference is his zoom: at a
page zoom that makes the tick's 36px a fraction of a screen pixel, the
browser smooths each sticky cell's edge separately. Waiting on his
zoom level or a picture.


## 27. A job folder belongs to its course (2026-11-28)

### What is wrong

`printjob.folder_for` names a job `jobs/<title> <date>/` under the home,
with no course in the name, and every course writes there. Two courses
that build "Skill Checkpoint" on the same date write one
`publication.toml`, the second over the first. Prior assessments finds a
finished run's job again by rebuilding that name
(`_job_folder_for_run`), so Reprint exactly and "Start a new run from
these settings" on the first course's run would then read the second
course's job. Nothing has collided -- only MAT 106 builds -- but Demo's
run is titled "Skill Checkpoint" too, and was one date away from it on
2026-11-28 (ROADMAP 18).

The runs themselves are already apart: `runner` writes each to
`<home>/<course>/<title>/`.

What is there now (2026-11-28, counted): 24 job folders. 14 name
MAT 106 with `[course] folder`; 10 are from before courses existed, carry
their own `roster.toml`, and name no course.

### The decision

1. **A new job is written inside its course**:
   `courses/<name>/jobs/<title> <date>/`. `folder_for` takes the course.
   Nothing else about a job changes: the file names the course rather
   than paths relative to itself, so where it sits does not change what
   it says.
2. **Finding a run's job** looks in the course first, then in the old
   shared folder -- and takes the shared one **only if it is this
   course's**: its `[course] folder` names this course, or it names none
   (a job from before courses; absence means the old behaviour). A shared
   job naming another course is refused in a sentence that says so,
   never read.
3. **Nothing is moved.** The old folders are what those runs were built
   from. Moving 24 real folders to tidy up buys nothing the fallback
   does not, and risks the record of what was printed.
4. **One function finds a job** (`printjob.find_job`), used by Reprint
   exactly and by reuse alike, so the rule cannot drift between them.
5. `course.newest_job`, which offers an old job's `roster.toml` to adopt
   when a course is created, keeps reading the shared folder: only the
   pre-course jobs have a roster in them.

6. **A twin does not copy `jobs/`**: `vault mask-course` skips every
   subfolder, and `jobs` joins `secrets` and `scans` in `NEVER_COPY`
   with its reason, so the report says why rather than calling it
   unclassified. It never copied the shared folder either.

## 28. A paper's skills print in bank order (2026-11-29)

### What was wrong

A student's stack printed its skills in the order they were collected,
not the bank's. `roster.paper_skills` builds the list as its own skills
(an answer or an override, in the order they were written), then the
no-choice default, then each Add-for-everyone skill appended to the
end. Nothing put that list in order afterwards. So R1 and R2, added for
everyone, came after the skills a student chose, and a student who chose
in a different order than the bank got a different stack from their
neighbour. Only the answer keys were ordered (`key_versions`, section 8).

It was an oversight, never a decision: no section here says a paper
keeps the order it was asked for.

### The decision

**Every paper -- a student's, a spare's, an old extra's -- prints its
skills in the order of `bank.xml`.** His ruling, 2026-11-29: "The order
should always be dictated by the order of the bank."

1. The order is applied where a paper is made: `build_handouts` and
   `build_spares` sort what they put on the paper. Everything after reads
   `Handout.versions` -- `main.tex`, the page index, the record, the
   report -- so it all follows, and nothing downstream sorts again.
2. Both take the bank's order as a required argument, so a new caller
   cannot forget it and get the old behaviour quietly (principle 3).
3. Which skills a paper carries does not change, and neither does the
   draw: seeds are drawn per skill in bank order already (`choose_seeds`),
   so a run seed deals the same papers, now stacked in bank order.
4. A run rebuilt from an old job prints in bank order too. Runs with
   marks are never rebuilt, and a rebuild writes its own page index, so
   no scanned page is read against the wrong order.

## 29. A seat's name is somebody the vault already knows (2026-11-29)

### What was wrong

A seating chart holds bare names, so `privacy.saw_names` could only
look a seat up by name (`Vault.resolve({"full": ...})`). The vault's
name key is built from the **first** name and surname it was taught
for that person, and `_absorb` never replaces it (the first witness is
as good as the second). So when the name the vault learned for a
student is not the name the roster now gives -- a student renamed
mid-term, or an entry with **no name at all** -- the roster still finds
them by id, and records the new spelling on them, but a seat holding
that spelling finds nobody. The nameless kind is the one that happened:
a gradebook export has ids and addresses and no name column, the MAT 106
vault was first taught by one (2026-11-08), and 42 of its 45 entries
were nameless until 2026-11-29. A three-word name fails the same way
whatever the vault holds, since a bare name is split into a first word
and a last word. `resolve` then invents a second person with
the name alone. From then on every read of the roster is refused, since
each of those rows matches two people by two keys. It failed closed, as
it should, but it stopped the course.

### The decision

1. **A bare name that exactly one person has been masked under is that
   person.** `saw_names` asks the vault who holds that exact spelling
   (`Vault.holders_of`) before resolving. The roster is read before the
   chart in every build, so every name a roster gives is there.
2. **Two holders is refused**, in a sentence naming the vault's tags,
   never the name: picking one would give a seat the wrong pseudonym.
3. **No holder** resolves as before, so a seat naming somebody no roster
   has still gets a pseudonym of its own.
4. Exact, like every other key in the vault: no case folding, no
   initials. A wrong guess here merges two students.
5. **A nameless entry takes the first name a file gives it**
   (`Vault._absorb`), the way it already took a first id or address.
   Filling a blank replaces nothing, so the first witness still stands;
   an entry that has a name keeps it. Its fake name was drawn when it
   was made and does not change.

## 30. Students and keys as separate PDFs; keys several to a page (agreed 2026-11-30)

His ask, 2026-11-30. By hand he likes the key inside the LaTeX file; for
the app it makes more sense apart. So a built folder keeps `main.pdf` and
everything it needs, **and** printit makes two more PDFs from it -- the
student copies and the keys -- in the same folder. Only the keys PDF may
put several keys on a page: 1 (as now), 2 (landscape, side by side) or 4
(portrait). And the folder button is not the point: opening and printing
the PDFs is. So a button for each PDF, and a setting to open the
student copies and/or the keys in the computer's own PDF app as soon as
a build finishes.

### 30.1 What is there

- `main.pdf` is every student's papers, then the spares, then the keys:
  `key_copies` rounds, each in bank order and seed order
  (`key_versions`), each round ended by `\preparefornextstudent`.
- `main.pages` (section 14.11) is written by TeX and names every page
  with a footer: its kind (`student`, `spare`, `key`), skill, seed and
  `sheet` -- its place within its paper, so a two-page FCP key is two
  lines, sheet 1 and sheet 2 (`Index.pages_of_paper`). Padding pages have
  no line.
- The card after a build has **Open PDF** (`main.pdf`) and **Folder**,
  through `/api/print/reveal`, which takes a path from the page and
  checks it is under the home. Prior assessments' run page has neither,
  so once the card is dismissed nothing opens a run's files.
- `pypdfium2` is already a dependency (Scans renders with it). It can
  copy pages into a new PDF and place any page on a sheet at any scale
  and position, as vectors (`FPDF_NewXObjectFromPage`). Tried
  2026-11-30: four letter pages onto one letter sheet, one slot left
  empty, the render sampled per slot -- right in all four. So **no new
  dependency and no second TeX run.**

### 30.2 The decisions

1. **`main.pdf` does not change**, nor does anything that reads it.
   Scans takes its reference marks off `main.pdf` and every footer code
   names a page of it.
2. **The student PDF is `main.pdf` up to the first key page, exactly.**
   The same pages, so every footer code, page number and odd/even side is
   what it was, and the padding between students for two-sided printing
   comes along. With keys off it is all of `main.pdf`; it is written
   anyway, so the button is always the same button.
3. **The keys PDF at 1 per page is `main.pdf` from the first key page to
   the end, exactly** -- what prints today. At 2 or 4 it is laid out
   by 30.3, from the first round's key pages (each found by `main.pages`,
   never by counting), and repeated once per `key_copies`: **that many
   sets inside the file** (his answer), so printing it once gives what
   the Print tab says, as `main.pdf` does. Each set starts on an odd page,
   padded as `\preparefornextstudent` pads, so two-sided printing never
   puts two sets on one sheet of paper.
4. **Made from `main.pdf` and `main.pages` alone**, after a clean
   compile, in one function that the build calls (`runner`, so the CLI
   and the app get it the same way). A function of the folder, so it can
   be run again on an old run or at another per-page setting without
   rebuilding -- which matters, because a run with marks is never rebuilt
   (principle 4).
5. **Checked before it is kept**: student pages plus key pages equal
   `main.pdf`'s; every key slot's source page is a `key` page in the
   index; the sheets are the plan's. A split that fails is reported in a
   sentence and leaves `main.pdf` untouched; it does not pass as a build
   with no keys.
6. **The old split files are removed before a new one is written**, as
   `compile_pdf` does for `main.pdf`: an old `keys.pdf` beside a new
   `main.pdf` is the RV-5 failure again. A file open in a viewer on
   Windows cannot be removed; the build says to close it, as for
   `main.pdf`. **This will happen** once a build opens its own PDFs: a
   rebuild of the same run, with the PDF still open, refuses until it is
   closed.
7. **The per-page setting belongs to the job**: `[print] keys_per_page`,
   1, 2 or 4, in the draft and in `publication.toml`. Absent is 1, so
   every run written before reads as it built (principle 9).
8. **Opening is by run, never by path.** One endpoint takes a run and
   which file -- `students`, `keys`, `main`, or the folder -- finds the
   folder from the record, and opens it with the one opener there is
   (`os.startfile`, `open`, `xdg-open`, as `api_print_reveal` does now).
   `/api/print/reveal`, which takes a path from the page, goes.
9. **One set of buttons**, used by the card after a build and by the run
   page in Prior assessments: **Students and Keys**, and the folder,
   quieter than the two (his answer). `main.pdf` has no button of its
   own; it is in the folder. A file that is not there (a run from before this, keys
   off) has no button rather than a broken one.
10. **Opening after a build is a setting of this computer**, not of a
    course (his answer): it is about the PDF app, so one setting serves
    every course. It lives in `settings.toml` in the home, the first file
    of its kind, edited by line like every TOML here (principle 6), and is
    shown in Settings under "This computer". Students and Keys, each on
    or off, both off by default. It opens only after a clean compile and a
    clean split. A file that will not open is a line on the card; the
    build still succeeded.
11. **The CLI**: `build --keys-per-page N` overrides the job, as `--ids`
    does; `build` prints each file it wrote; `build --open students,keys`
    opens them. And `checkit-printit split FOLDER [--keys-per-page N]`
    makes the two from an existing folder -- for runs built before this,
    and for changing the per-page choice after printing.

### 30.3 Laying out keys several to a page

A **slot** is one key page shrunk onto a sheet: two to a landscape sheet,
side by side; four to a portrait one, two by two. Slots fill left to
right, then top to bottom. Each page is scaled to fit its slot, keeping
its proportions, and centred in it. The sheet is the source's own paper
size, turned for 2.

What is laid out is a list, fixed in order: skills in bank order, each
skill's versions in seed order, each version's pages in order. A version
is the run of key pages `main.pages` gives one (skill, seed); FCP's are
two pages.

The rules, most important first:

1. **The order never changes.** Paper is not saved by moving a skill.
2. **A version is never split across sheets if it fits on one.**
3. **A skill is never split across sheets if it fits on one.** Its
   versions are compared against each other, so they belong on one page.
4. **A skill too big for a sheet spreads over as few sheets as it
   can**: never more than its pages divided by the slots, rounded up. It
   may start partway down a sheet when that costs it no extra sheet.
5. **Then as few sheets as possible.** A skill that fits in what is left
   of a sheet goes there.

Rules 3 and 4 outrank rule 5 because he said so ("even more
importantly"). The price, at 4 per page: skills of 3, 2 and 3 pages make
three sheets, where splitting the middle one would make two.

Worked, at 4 per page:

- R1 with one version and R2 with three: one sheet.
- A with two versions, then B with three: A is sheet 1; B does not fit in
  the two slots left, so it starts sheet 2.
- FCP, two versions of two pages: one sheet. Three versions: two sheets,
  versions whole -- [v1 v2] [v3, and two slots for the next skill].
- Five one-page versions of one skill: two sheets, the fewest possible.

At 2 per page, a two-page FCP version is one sheet: its pages side by
side, like an open booklet.

**How**: the rules are an exact search, not a greedy fill -- the list
is short and a sheet has at most four slots, so a dynamic program over
"how many versions placed, how many slots used on the current sheet" is
instant. It minimises, in order, the sheets each skill spreads beyond
its least (rules 3 and 4), then the sheets in all (rule 5), with rules 1
and 2 as walls. It is a pure function from the index to a list of
sheets, each a list of slots holding a page number or nothing, and is
tested on its own, before any PDF is involved.

### 30.4 Order of work

1. This section, agreed.
2. The layout (30.3): the pure function and its tests -- every worked
   example above, a version bigger than a sheet, more versions than
   slots, and a check that rules 1 and 2 hold on random input.
3. The split (30.2 items 2 to 6): writing the two PDFs; tests that render
   the sheets and check what is in each slot; then on Demo, compiled for
   real, page counts checked and the sheets looked at.
4. `keys_per_page` through the draft, the job file and the publication;
   the CLI's three changes.
5. Opening: the endpoint by run, the one opener, the buttons on both
   surfaces, the setting, opening after a build. Each button clicked on
   Demo.
6. The notes, the map, the roadmap.

### 30.5 His answers (2026-11-30)

- The open-after-build setting is for **this computer** (item 10).
- `key_copies` is **that many sets inside the keys PDF** (item 3).
- **Students and Keys** have buttons; `main.pdf` is reached through the
  folder (item 9).
- The files carry **the run's name in front**: in the folder
  `Checkpoint A 2026-10-26`, they are `Checkpoint A 2026-10-26
  students.pdf` and `Checkpoint A 2026-10-26 keys.pdf`, so a viewer's tab
  and the print queue say which run each is. The name comes from the
  folder, so a run moved or renamed by hand still splits under its own
  name.

### 30.6 As built (2026-11-30)

- `split.py`: `layout` and `key_papers` (pure), `split_folder` (the
  files), `names_for` and `files_in`. `runner._split` calls it after a
  clean compile. A build with no run number writes no page index, so it
  is not split: `split_note` says so, and the build is not failed --
  those builds are ordinary. Any other split that fails fails the build
  in a sentence saying `main.pdf` is complete. A split that fails part
  way removes what it wrote.
- `openfile.py`: the one opener, for the buttons, the setting and the
  CLI. `/api/print/reveal`, which took a path from the page, is gone;
  `/api/run/open` takes a run and `students`, `keys` or `folder`.
- `computer.py`: `settings.toml` in the home, `[after_build] open`. Made
  from a template the first time, then that one line edited. A name it
  does not know is refused both reading and writing.
- `checkit-printit split DIR` defaults to 1 to a page: a run's folder
  holds no `publication.toml` to read the job's setting from (the job
  folder does).
- On the page: "Per page" under Answer keys, the same track, shown while
  keys are on; `fileButtons`, one component, on the card after a build
  and on the run page; "This computer" in Settings, two toggles.
- Checked on a copy of Demo in a scratch home, compiled by pdflatex: 8
  students, FCP and N1 for everyone, 4 to a page -- students 32 pages,
  `main.pdf` 42, keys 3 sheets; every control clicked; Keys opened in the
  PDF app from the card; the setting saved one line; a rebuild opened the
  keys by itself. His PDF app does not lock an open file, so the "close
  it" refusal was not met live; it has a test.

## 31. A paper of several sheets is one row (agreed 2026-12-01)

Roadmap item 18. **His words, 2026-12-01:** on Scans and in the Progress
panel the first page alone is fine for the small picture, but the
viewer opened from it has to show every page the student wrote. If a
page of a paper of several sheets does not come back, the table warns;
if that page is the first, the small picture is the next page that did
come back. A sheet of such a paper matched by hand leaves the table of
unplaced pages and goes where it belongs. He preferred scrolling to
stepping between pages, if it was not hard to build.

### 31.1 What is wrong

- **A second sheet is a row of its own on Scans**, with nothing read and
  no suggestion. Save waits until it is marked, and its mark is saved as
  the skill's result through the same `ON CONFLICT` as the first
  sheet's, so whichever of the two rows comes later wins.
- **A second sheet that did not come back is an absentee row**, with
  "absent" already chosen, and absentee rows come after scanned ones.
  Proved on 2026-12-01 with the end-to-end test's chain, Sable's second
  AD sheet left out of the stack: her first sheet was marked passed, and
  the record said **absent**. That is what her email would have said.
- **A sheet matched by hand makes a second row** for a paper that
  already has one: the match offers only students with a row for that
  skill, so the paper's own row (scanned or absent) is always there too.
  The two clash, and the later one wins.
- **The viewer shows one page.** Progress chooses its page by stack
  order, which for a paper of two sheets can be the second.

### 31.2 The decisions

1. **One row per paper**, keyed by its first page whichever of its
   sheets came back. The row carries every printed page of the paper in
   printed order, each with where it is in the stack, or nothing.
2. **The pictures on the row come from the first sheet**: the box, the
   printed name, the id. When the first sheet did not come back, the
   Box column shows the first sheet that did, small, and there is no
   reading and no suggestion: he marks it by looking.
3. **A missing sheet is a warning on the row**: the warning glyph in the
   Box cell, "Page 2 of 2 did not come back" behind it. It does not stop
   Save.
4. **An absentee row is a paper none of whose sheets came back.** No
   sheet is ever a row of its own.
5. **The viewer scrolls.** It opens in a box that already scrolls inside
   one page, so the pages go one under another, in printed order, each
   headed by which page it is and where it was found. A page that did
   not come back is a line saying so, in its place. Opened from the box,
   the name or the id on Scans, and from the small page on Progress.
6. **A sheet matched by hand joins its paper.** The panel offers the same
   students as now. Picking one puts the sheet in that paper's missing
   page and takes it out of the unplaced table; the row's warning
   follows. When the paper is missing more than one page, the panel asks
   which page it is -- one more step, only then. When the paper already
   has every page, the match is refused in a sentence: if the other
   sheet is the wrong one, re-match it first. A paper that was absent
   becomes scanned and its "absent" is cleared, so it waits for a mark.
   The row counts as unsaved, so the sheet is written even when the mark
   has not changed.
7. **Saving.** The decision is the paper's. A sheet joined by hand
   travels with it as its file, its page in the file, and which page of
   the paper it is; the server refuses a sheet that placed itself, and a
   page that is not one of that paper's. The sheet is stored against its
   printed page, so the email puts it in order.
8. **Progress.** The small page is the paper's first page that came
   back, in printed order, and opens the viewer with all of them.

### 31.3 Not changed

- The email already attaches every page of a paper in printed order and
  warns of a short paper (`mailing._page_warning`).
- A sheet fed through twice is still one row with both box crops.

### 31.4 Order of work

1. This section.
2. Rows and absentees by paper, with tests on a paper of two sheets,
   each watched failing first.
3. Saving a sheet joined by hand, with tests.
4. The viewer, the Scans table and Progress, clicked on Demo, whose FCP
   runs to two sheets.
5. The end-to-end test extended: a second sheet lost, a first sheet
   lost, a second sheet smudged and joined by hand.
6. The notes, the map, the roadmap.

### 31.5 As built (2026-12-01)

As 31.2, with these names: `_papers_gone` and `_review_rows` (rows),
`applyMatchTo` and the third step in `drawMatchTo` (joining), `joined`
on a decision and `joined_to` in `api_scan_save` (saving), `openPages`,
`opensPaper` and `rowFlag` (the page), `scan_pages_of` and
`_paper_pages` (Progress). Two additions: a decision about a paper the
read does not have is now refused rather than dropped, and
`scan_corrections` carries the printed page, so a later save keeps a
joined sheet in its place. "Match to..." now scrolls its panel into
view. Not covered: undoing a join before saving (Start over does it),
and a stack read again asks for its smudged sheets to be matched again
(roadmap, small).

### 31.6 The two gaps of 31.5, closed (agreed 2026-12-01)

**His words:** "Take care of what you can" of the two left open.

1. **A stack read again keeps its sheets matched by hand.** The save
   already stores each one as its printed page against its student
   (`scan_corrections`). A read now uses that: such a sheet is put back
   in its paper as though it had placed itself, so it is not in Other
   pages and its paper shows no warning for it. It is marked as matched
   by hand, because no code on it says so and he may want to undo it.
   A record from before the printed page was stored has none to go by,
   and its sheet stays in Other pages, as before.
2. **A sheet matched by hand can be unmatched.** In the viewer, opened
   from Scans, a page matched by hand -- this session or restored by a
   read -- is captioned "matched by hand" with an **Unmatch** button. It
   takes the sheet out of the paper, back into Other pages with its
   picture, and the paper's warning returns. A paper left with no page
   at all is absent again, as a read would have it. The paper counts as
   unsaved.
3. **Saving an unmatch.** The paper's decision carries the sheet as
   `released`. It is stored against nobody, so a later save does not
   restore it from the earlier one -- the quiet undo that would
   otherwise follow. Matched to another paper in the same save, the
   match wins. Without this, item 1 would have taken away the only way
   to correct a wrong match after saving: reading the stack again and
   matching the sheet afresh.
4. **Not on Progress.** The viewer there shows pages; it changes none.

### 31.7 As built (2026-12-01)

As 31.6: `_restore_hand_matches` (first in `_batch_json`), `byHand` on a
page's place, `openRowPages` and `unmatchSheet`, `released` on a
decision, `_note_pages(..., released)`. One more change, found live: a
stack read again replaces what the server remembered of it
(`Scanning`'s corrections) instead of adding to it, or an unmatched
sheet came back from memory. Not covered: a paper saved as absent is not
offered for a sheet matched by hand on a later read (roadmap, small).

## 32. Connecting to Google, calmly (agreed 2026-12-02)

**His words:** make every part of connecting to Google that printit
controls as seamless and professional as possible. "One of the steps
literally reads as 'Error'. Another just sends them to text saying they
logged in and can close it."

### 32.1 What he meets today

- **Signing in** (`Sign in to Google`): clasp opens Google's consent for
  clasp, then a bare page, "Logged in! You may close this page." Settings
  says a paragraph about clasp's sign-in whatever the state.
- **Granting the script** (after Create, Attach or Update the script):
  the card opens Google at once, before he has read it. Google warns
  "Google hasn't verified this app", lists the permissions with a box
  each, and ends on a page headed **Error**: "Script function not found:
  doGet". printit's own note calls that page the success.
- **Afterwards** the card checks for two minutes, then stops without a
  word; "I have authorised it" asks him to report what printit can find
  out for itself.

### 32.2 The decisions

1. **The script has a page of its own.** `doGet` serves `Done.html`: a
   plain page in printit's look, "printit can use this form. You can
   close this tab." It names nothing -- no form, no course, nobody --
   because anyone with the address can open it. Google puts its own line
   above it ("created by another user, not by Google"), which nothing
   can remove. No new permission; each course needs one Update the
   script to have it.
2. **Before each trip to Google, the page says what Google will show.**
   The card lists the steps, numbered, and he goes when he has read them
   with **Continue to Google**:
   - signing in: choose the account that owns the course's form; allow
     clasp, Google's own tool for Apps Script; close the tab when it says
     you are logged in;
   - granting: choose the same account; at "Google hasn't verified this
     app", Advanced, then "Go to ... (unsafe)" -- it is your own script;
     tick Select all, then Continue; close the tab at "printit can use
     this form".
   The editor route (doPost, Run) stays, behind "Did that not work?".
   The terminal prints the same steps: one list, `provision.py`.
3. **printit notices each step itself.** While he is in Google the card
   says "Waiting for Google". Done, the card goes and a line says so:
   "Signed in as ...", "Connected. Email allowed." "I have authorised
   it" goes. The wait lasts ten minutes; if it runs out the card says so
   and offers **Check again** -- never a silent stop.
4. **The Google section says who is signed in**: "Signed in as ..."
   (`clasp show-authorized-user`), so the account Google asks for can be
   checked against the one printit uses -- the wrong account was one of
   the three reasons the grant failed to take on 2026-12-01. The
   paragraph about clasp moves behind the section's ?.

### 32.3 Not changed, and why

Google's "unverified" warning, clasp's "Logged in!" page and the
permission checkboxes are Google's. Removing the warning needs Google's
app review or Oswego's administrators trusting the script; replacing
clasp's page means replacing clasp's sign-in. Neither was asked for.

### 32.4 Order of work

1. This section.
2. `Done.html` and `doGet`; staged and packaged with the script.
3. The steps in `provision.py`; `prompt` from them.
4. The account in `/api/google`.
5. The Google section and the card, on Settings.
6. Tests; the page and the card looked at in the browser pane on Demo
   (Demo has no form, so the card is drawn from a stated state, not
   reached through Google); the notes, the map, the roadmap.

### 32.5 As built (2026-12-02)

As 32.2. The page is `appsscript/Done.html`, served by `doGet` and staged
with the script (`provision.STAGED`); the steps are `GRANT_STEPS`,
`GRANT_FALLBACK` and `SIGN_IN_STEPS` in `provision.py`, which the card,
the Google section and the terminal all show; the account is
`clasp.authorized_user`, carried on `/api/google`. On Settings,
`renderGoogle`, `fillSteps` and `statusLine` (with the Print tab's
spinner, `.pspin`); the card opens Google only on Continue to Google and
watches ten minutes, then says so with Check again. A course's existing
script has the page after one Update the script.

## 33. Pulled on opening; a name for papers and one for emails (agreed 2026-12-02)

**His words:** "Auto-pull when the Print job tab opens. Change that
symbol to a refresh style symbol, so it looks like it is meant to
refresh the list." And: his last name in the printed corner, his first
name in emails; "for other users, they might want some combination of
first and last in each" -- a field for each, on Settings.

### 33.1 What is wrong

- **Import choices lists only what was pulled.** On 2026-12-02 the form
  held 25 answers for that day and the dropdown did not offer it,
  because nothing had been pulled since the tab was rebuilt (DESIGN 23).
  The button that pulls is a bare download arrow, read as something
  else.
- **One name does two jobs.** `professor` in `course.toml` prints in
  the corner (`\author`) and is the email's `{{instructor}}`.

### 33.2 The decisions

1. **Opening Print job pulls**, every time, when the course has a form
   -- as the tab already reloads every time (DESIGN 23). The tab draws
   from what is stored first and pulls after, so nothing waits on
   Google. It is the same pull as the button: never `force`, so a form
   that comes back empty over stored answers is refused as before.
2. **What it says.** Quiet when all is well: the dropdown changes and
   nothing else. The Pulled card appears when the pull has something to
   warn about (an email nobody on the roster has, a choice that is not a
   skill) and the warnings are not the ones already shown this session,
   so one unknown address is not a card on every visit. A pull that
   fails says so on the card every time: the dropdown may be stale, and
   that is the thing to know.
3. **The button is a refresh**: two arrows chasing round, distinct from
   Empty's one arrow (`reset`) on the same tab. It turns while a pull
   runs, whichever started it (under reduced motion it stays still and
   the button's disabled look is the sign). Label: "Refresh responses from the form". The Pulled card
   uses the same glyph; the download arrow (`pull`) goes.
4. **Two names.** `professor` stays what prints, so every course file
   already written means what it meant. A new key, `email_name`, is
   `{{instructor}}` in emails. Empty, emails use `professor` -- the
   behaviour before the key existed -- and the field's placeholder
   shows that name, so the fallback is on screen.
5. **Settings, This course:** "Instructor (print)" and "Instructor
   (email)", in place of "Instructor". The ? says which goes where. The
   email card's list of fields says `instructor` is the email name.

### 33.3 Not changed

The pull itself, the record, `force`, and the Form tab's own pull. A
run's printed corner is the job's `publication.toml`, written at build
from `professor`, as before.

### 33.4 Order of work

1. This section.
2. `course.IDENTITY` gains `email_name`; `course.email_name` is the one
   rule for the fallback, used by the email path.
3. Settings: the two fields; the JS list of fields held to `IDENTITY`
   by a test.
4. The glyph, the button's spin, the pull on opening.
5. Tests watched failing; Demo in the browser pane (Demo has no form:
   the pull on opening is driven from a stated state); notes, map,
   roadmap.

### 33.5 As built (2026-12-02)

As 33.2. `course.IDENTITY` ends in `email_name`, which the template
writes empty; `course.email_name` is the fallback rule, and
`_email_inputs` its one caller. `save_identity` now inserts a missing
key after the last identity line rather than directly above `[bank]`,
where on Demo it landed under the comment heading that table. On the
page: `IDENTITY_FIELDS` (held to `IDENTITY` by
`test_course_identity.py`), `showEmailFallback`; `pullResponses(auto)`,
one at a time (`pulling`), quiet on opening unless its warnings are new
(`pullWarningsShown`), and loading again when the tab loaded while it
ran (`printLoads`); the `refresh` glyph, turning with `.busy`.

## 34. One email template per course (agreed 2026-12-02)

**His words:** the template "is bleeding across both the 106 course and
the demo course". It was shared on purpose (DESIGN 21, his answer of
2026-11-19), and only the card's `?` said so; it surprised him "because
I wasn't thinking of demo as one of my courses. But either way, I guess
let's do it per course."

### 34.1 The decisions

1. **Each course keeps its own `email.toml`, in its folder**, beside
   `course.toml`. Settings edits that course's, and a send reads that
   course's. No course's save reaches another.
2. **A course without one starts from the old shared file**,
   `~/CheckItPrintIt/email.toml`, if it is there, else printit's
   default. That file is read and never written again, so his MAT 106
   wording is not lost and nothing is moved for him. The first Save on
   a course writes the course's own copy. The card says so in one line
   while a course is still on the shared one: "From the template your
   courses shared. Your first change here is saved for this course
   alone." (Save appears only once something is edited, so the line
   cannot point at it.)
3. **The card's `?`** says the template is this course's. The `{{...}}`
   field list stays behind it until the field table (to be agreed from
   a mockup) replaces it.

### 34.2 Not changed

The fields, the checks a template must pass, Send's edit-for-this-send,
and what a send records. Removing the shared file once no course reads
it is on the roadmap (tidy the home folder).

### 34.3 Order of work

1. This section.
2. `mailing.load_template` / `save_template` / `template_path` take the
   course folder; `Template.source` says which file it came from.
3. The two template routes and `_email_inputs` pass the course; the card
   shows the one line.
4. Tests watched failing, including a save on one course read from
   another; Demo in the browser pane; notes, map, roadmap.

### 34.4 As built (2026-12-02)

As 34.1. `mailing.template_path(course_folder)` is the course's file;
`shared_template_path(home)` the old one, read by `load_template` as
the fallback and written by nothing; `Template.source` is "course",
"shared" or "default", and `saved` means "course". The routes pass
`course.path`; the card's line is `#tpl-source`. On 2026-12-02 no
course had its own file yet, so MAT 106 and Demo both start from the
shared wording, last written that morning.

## 35. The email card: fields as chips, a preview, date formats (agreed 2026-12-02)

**His words**, on the two mockups (`tools/mockups/fieldpreview.js`):
"Neither option, though closer to B. Clickable chips on the left.
Editable subject and body on the right, but in a pane that you can swap
to a preview subject and body instead of the editable areas." The
preview is not a real run: "populate with Alex Rivera every time, along
with the current date, and just 'Example Assessment.' The results can
just be the first two skills in the bank, along with the currently set
up pass and fail naming scheme. If any of those haven't been set up
yet, you can have a placeholder." Prior assessments already previews a
real send. And: `assessment` and `date` become `assmt_title` and
`assmt_date`; dates take modifiers -- the four proposed "plus :day".

### 35.1 The decisions

1. **Left, the fields as chips**, one per field, in `FIELDS` order. A
   click puts the field at the cursor of Subject or Body, whichever was
   last in use (Body at first). Hovering shows what it is; `assmt_date`
   lists its formats. One function, `fieldChips`, so the send panel can
   take it later.
2. **Right, one pane: Edit or Preview**, a `makeTrack`. Edit is the
   subject and body. Preview is the same space filled in by the server
   (`/api/email/preview`), through `mailing.render` -- the code a send
   uses -- in the send panel's look (`pre.mailpreview`). Saving, the
   bar and Discard are unchanged; Preview shows unsaved text.
3. **The preview's student and run**, always: Alex Rivera (`first`,
   `pref_first` Alex; `last`, `pref_last` Rivera; `name` Alex Rivera),
   `assmt_title` "Example Assessment", `assmt_date` today, `results` the
   bank's first two skills, the first marked with the pass word and the
   second with the not-pass word, `instructor` from This course.
   **Placeholders**, in brackets, where something is not set up:
   - no gradebook matching: the word printit would send, then
     `[printit's word; set yours on Progress]`;
   - a matching without both words: `[no pass word: Progress]` (a send
     refuses then, so the preview must not look sendable);
   - no bank: `[this course has no bank]` as the results;
   - no instructor name: `[no instructor name: This course, above]`.
4. **`assmt_title` and `assmt_date`** replace `assessment` and `date`.
   A template saved before reads with the old tags turned into the new
   ones (`mailing.load_template`), so nothing stops working and the next
   save writes the new names; the file is not rewritten until then. An
   old name typed now is refused, naming the new one.
5. **Date formats**: a named modifier after a colon, from a closed list;
   any other is refused with the list. Only a date field takes one.
   For Wednesday 2 December 2026:

   | tag | gives |
   |---|---|
   | `{{assmt_date}}` | Wednesday, 12/2 |
   | `{{assmt_date:short}}` | 12/2 |
   | `{{assmt_date:long}}` | Wednesday, December 2 |
   | `{{assmt_date:full}}` | Wednesday, December 2, 2026 |
   | `{{assmt_date:day}}` | Wednesday |

   Mustache has no formatting of its own (it is logic-less); this is the
   Mailchimp / Liquid idea, kept to names so a typo cannot quietly
   print a wrong date. A colon is legal inside a Mustache tag name.
6. **No spell-checking** in the template boxes: it underlined
   `pref_first`.

### 35.2 Not changed

What a send does, the send panel, the rules a template must pass
(fields only, no sections), and DESIGN 34's per-course files.

### 35.3 Order of work

1. This section.
2. `mailing`: the renames, the modifiers, `preview`; tests watched
   failing.
3. `/api/email/preview`; the template route carries the formats.
4. The card: chips, the track, the preview pane.
5. Demo in the browser pane; notes, map, roadmap.

### 35.4 As built (2026-12-02)

- **`mailing`**: `DATED`, `DATE_FORMATS`, `RENAMED`, `date_as`,
  `renamed`, `preview`. `render` refuses, in this order: an old name
  ("{{date}} is now {{assmt_date}}."), an unknown field, a colon on a
  field that is not a date, and a format not on the list -- **an empty
  one too** (`{{assmt_date:}}`), which would otherwise have printed the
  plain date and hidden the typo.
- **A template saved before the rename** reads with the new names, and
  its file is not touched until the next save. Demo, still on the
  shared file, showed `{{assmt_title}}` in the box while the shared
  file kept `{{assessment}}` and its date.
- **`/api/email/preview` answers a bad template with `error`**, not a
  refusal: the card says it where a save's refusal is said
  (`#tpl-error`), marked `data-from="preview"` so going back to Edit
  clears only its own. The template route carries `dated` and
  `formats` (each format as today prints), which the chips' hover and
  the `?` draw.
- **The chips are `button.act.chip`**, the outlined chip the app
  already had, in the Body's monospace face -- in the sans face beside
  the boxes they read as empty inputs. A chip inserts at the cursor of
  the box last used; **with the cursor inside a tag, just after that
  tag**. Found by clicking: a cursor left inside `{{assmt_date:day}}`
  put `{{instructor}}` inside it. A chip clicked on the preview goes
  back to Edit first. Discard redraws a preview that is showing.
- **The `?`**: the fields, the four formats with today's values, and
  what Preview is.
- **Tests**: `test_mailing.py`, `TestTheRenameAndTheFormats`,
  `TestThePreview`, `TestThePreviewRoute` and one per format; thirteen
  breaks of the code, each caught. On Demo in the browser pane, by
  clicking: a chip into Subject, `:day` typed, Preview, the old tag
  refused, Discard. Demo has its own words ("1", "0"), so the
  placeholders were seen only in the tests.
- **Not built**: chips in the send panel. `fieldChips` takes a host and
  a callback so it can go there.

### 35.5 Tabs, words in pills, a menu of formats (agreed 2026-12-11)

**His look**, 2026-12-06: "The edit/preview switch looks unprofessional.
A tabbed container should read as such"; Preview in the default font,
not monospace; a date that fans out to its formats on a long press,
with the same from the keyboard; fields that say clearly what they
are; and "the token design is ugly". Drawn as options in
`tools/mockups/emailcard.js`. **His pick**, 2026-12-11: "T1, C1, Menu
below", and: "The hover text is terribly 'Claude loves writing text'.
I'd say just have the mustache name in the hover text, and that's it."
"Don't put 'Write the date as'. It is already popping out under Date.
Hovering over each option should give the mustache colon name."

1. **Folder tabs, Template and Preview**, on top of the box that holds
   Subject and Body; the chosen one is open into the box. Tabs as
   WAI-ARIA has them: a tablist, Left and Right between tabs, only the
   chosen one a tab stop. They replace the Edit / Preview track. A new
   piece, **`makeTabs`**, the app's one set of tabs.
2. **The fields as words in pills**, grouped Student, Assessment,
   Instructor, each with a faint `+`, in the app's sans face. The word
   and its group are the server's, **`mailing.CHIPS`**, beside `FIELDS`:
   the same keys in the same order, which a test holds. The template
   route carries them. **`{{name}}` has no pill** (`mailing.NO_PILL`):
   "It can already be reconstructed" from the other name fields, his
   words of 2026-12-11. It still fills in, for a template that has it.
   His words too: "Instructor and Instructor name", not "You" and "Your
   name".
3. **A hover is the tag and nothing else.** A pill's is `{{pref_first}}`.
   No sentence above the pills; what a field means stays behind the `?`.
4. **The date's formats, as a menu under the Date pill.** Opened by
   holding the pill (450 ms), by its arrow, or by Down, Alt+Down or Up
   with the pill focused; arrows, Home and End move, Enter writes,
   Escape closes back to the pill, Tab closes. Held, sliding onto a
   format and letting go writes it. A plain click writes
   `{{assmt_date}}`. Each row is how it prints today with its name small
   on the right (Standard, Short, Long, Full, Day only,
   **`mailing.FORMAT_NAMES`**); **no heading**; a row's hover is its tag,
   `{{assmt_date:short}}`. The highlight follows the pointer moving, not
   entering: a menu opening under a resting mouse took the keyboard's
   first Down in the mockup (2026-12-06).
5. **The menu is the app's one menu.** Print's `#p-menu` and
   `openPrintMenu` become `#menu`, at the page's level, and **`showMenu`**,
   with the keyboard of 4; Print's Open and Build's arrow get it too.
6. **Preview in the app's face**: To (the invented student) and Subject
   over the body, in `--font`, its line breaks kept. One piece,
   **`fillMailPreview`**, so Prior assessments' "As it arrives" -- the
   same box, monospace too -- changes with it; its To stays on the line
   above, where it says why a student is not being sent to.

**Not changed**: what a send does; the send panel (still no pills, and
`fieldChips` still takes a host so they can go there); the `?`, but
for its first line.

**Order of work**: this section; `CHIPS` and `FORMAT_NAMES`, the route,
tests watched failing; `showMenu`, with Print moved onto it; `makeTabs`;
the card; Demo in the browser pane, by clicking and by keyboard; notes,
map, roadmap.

**Built 2026-12-11**, as above, with one rule found while building: a
hold let go off the menu leaves it open. The browser sends that release
a click on whatever holds both the pill and where it ended, and the
menu's click-elsewhere rule ignores that one click.

## 36. A title and date already used (agreed 2026-12-02)

**What happened.** He built a MAT 106 run, saw a mistake, fixed it and
pressed Build PDF again. Nothing printed and, as far as he could see,
nothing was said. The build had been refused (`FolderInUse`): the fixed
job held one paper for a different student or skill than the one
printed, under the same title and date, so building would have erased
the record of who held the first paper. The refusal's way out, "replace
that run on purpose", exists only on the command line (`build
--replace`). He got through by discarding the old run on Prior
assessments and building again.

**His words:** "having an existing name and date matching an existing
job should already turn the build PDF button into the warning gray
outlined version. If the job hasn't been graded yet, you should get a
confirmation that you want to overwrite the existing job. If it is
graded, it should tell you that you need to choose a different name for
that date."

### 36.1 The decisions

1. **The tab knows, before Build, whether the title and date are
   taken.** Whenever the title or the date changes, and when the tab
   loads, it asks the server whether this course's record has a run of
   that name. The server names the run with the build's own function,
   so the tab never works out a folder name itself.
2. **Taken and not graded: Build PDF wears the blocked outline**, with
   no count badge, since nothing needs fixing. Its hover says it
   replaces that run. A click asks first: "Replace Fundamentals
   Checkpoint, Wed 2 Dec?", with when it was built and how many papers
   for how many students, and that if any of those papers was handed
   out the answer is to cancel and change the title or the date.
   "Replace it" builds with `replace`, which is the command line's
   `--replace`. Same papers or different, the question is asked: the
   name being taken is the thing he wants to hear about.
3. **Taken and graded: a blocker**, in the list Build already shows
   ("Set the date", "Tick at least one student"): "Graded under this
   title and date: change one", which points at the title. It counts in
   the badge, and Build does not run. The server refuses it anyway.
4. **"Graded" is one rule**: the run is flagged graded, or anything has
   been read back from it. Discarding a run already used both; the
   build's own refusal used only the second, so a run marked graded by
   hand on Prior assessments could be built over. One function in
   `record` answers it for discard, for the build, and for the tab.
5. **The result card is brought into view whenever it changes.** It
   sits at the top of the table, and the table scrolls; with the table
   scrolled down, a "Building" or "Not built" card is above what can be
   seen. (Thought to be why he saw nothing; checked while building.)
6. **The server still decides.** `replace` is sent only after the
   question is answered. A tab that is out of date -- another window
   built under that name since -- still gets the refusal on the card.

### 36.2 Not changed

The command line. A replaced run keeps its run number (the code on a
sheet of the old paper finds the new run's page) and keeps a delisting
if it had one, as an ordinary rebuild does now. A folder built with
`--no-record` is not in the record, so the tab cannot see it; such a
build was a throwaway and is overwritten as before.

### 36.3 Order of work

1. This section.
2. `record.run_state` and the one graded rule; `runner` and
   `discard_run` use it. Tests watched failing.
3. `/api/print/taken`; `replace` through `/api/print/build`.
4. The tab: the lookup, the outline, the question, the blocker, the
   card brought into view.
5. Demo in the browser pane, by clicking; notes, map, roadmap.

### 36.4 As built (2026-12-02)

- **`record.run_state(path, run_id)`**: None, or the run's title, date,
  built, papers, students, delisted, `graded` and `marks`. Its row and
  counts are `run_detail`'s -- the first version had copied that query,
  and a break script whose anchor matched twice is what showed it.
  `_graded_in` is the one rule; `discard_run` and `runner.run` call it.
  The runner's refusal now says "marked graded" for a flag with no marks.
- **`printjob.run_name(title, date)`**: the name, which `_stem` and the
  route both use. Not stripped by the route: "Checkpoint " (a trailing
  space) is a different run from "Checkpoint", because the build names
  it so. A test builds four awkward titles and asks for each.
- **`/api/print/taken`** `{title, date}` -> `{run}`. `/api/print/build`
  takes `replace`, passed on only when it is exactly `true`.
- **The tab**: `printTaken` holds an answer and the title and date it is
  for. It asks after a 250 ms pause in typing, on every load of the tab,
  and again **at every click of Build** -- the run may have been graded
  on Scans since, and the question says "not graded". A failed lookup is
  a blocker that says so, not a quiet "free"; seen when the check server
  predated the route ("no such endpoint").
- **The card**: `showResult` / `revealResult` scroll it into view when it
  changes (`block: "nearest"`), and not on ordinary redraws.
- **Seen on a scratch copy of Demo** (its own home folder, so nothing of
  his was written and no PDF opened), at 800 x 420 with the table
  scrolled to the bottom: built "Taken Test"; Build went outlined;
  unticked a student; Build asked "Replace Taken Test, Wed 12/2?";
  Cancel left the change unsaved; Replace it scrolled the table up to
  "Building", then "Built 7 students", and the record held one run of 7
  papers. Flagged graded: a badge of 1, "Graded under this title and
  date: change one"; typing " B" on the title turned Build green.
- **Demo's record does not use build names**: its two runs are `chk-a`
  and `chk-b`, seeded by hand, so "Checkpoint A, 10/26" reads as free.
  Correct by the build's naming; a build under it would overwrite the
  folder of that name, as before.

## 37. The Print tab, his look of 2026-12-03

**His words**, in order: the settings panel "overlaps the table in a
sense. The table doesn't have a right margin with the scrollbars native
to the table. Rather the entire page container is what is being
scrolled. I like the one from progress better." The frozen headings are
"a different color for some reason". Individual should be hidden "if
Import Choices is set to None" -- but shown for an import whose answers
are all none. The version box has "ever so slightly too much padding in
the middle". The result card "doesn't look like it should belong above
the table"; options wanted. A long build gave "no indicator of if it
failed or was just taking awhile"; options wanted, researched.

### 37.1 The decisions

1. **The table is the shared card** (`.scroller`), as on the Roster and
   Progress: the card has its own border, and its own scrollbars inside
   that border. It sits in `.ptable` with a margin all round, so a gap
   separates it from the settings panel. `.ptable` no longer scrolls.
   Measured before: the scrolling box was `.ptable`, 533px of a 560px
   card at a 900px window, so the card's right edge ran under the panel
   and the scrollbar sat against it. The workarounds that box needed go
   with it: the card's missing left border, drawn instead by a shadow on
   the frozen tick column, and the rounded corners on two cells.
2. **Frozen headings take the heading colour, once for every table.**
   The shared frozen-column rule paints frozen cells `--panel`,
   headings included, and outranks each table's heading rule. The
   Roster and Progress each won it back with a rule of their own;
   Print had none (measured: 0.255 against 0.300 lightness), and the
   matched table on Scans had none either. One rule beside the shared
   one now colours every frozen heading, and Progress's copy goes.
3. **Individual is hidden when there is nothing individual to show**:
   Import choices is None, and no paper has skills of its own -- no
   hand-set skills, no spare's. The heading then reads "Everyone",
   sorting as before, and the box is one part. A skill set by hand on
   one paper brings the column back, because hiding it would hide
   something that prints. An import whose answers are all "none" still
   shows it, with its "none" chips.
4. **The version box is 55px, not 60.** Measured: about 10px of space
   before the letter, 16 between letter and chevron, 11 after. At
   55px the middle is 11.

### 37.2 Open: where the result card goes

Drafted as mockups in the running app (`tools/mockups/
printstatus.js`); his pick decides. Not built.

### 37.3 Open: what a long build shows

**What can be known while it runs.** The build is: check and draw the
papers (`assemble`, about a second), write the record, `pdflatex` twice
(`compile.PASSES`, for "Page 3 of 12"), then split the PDF into the
student and key files. pdflatex prints `[n` as it finishes each page,
and through a pipe that arrives as it happens: on a scratch copy of
Demo, 16 pages, the first pass took 3.7s with page 1 at 2.3s (packages
and fonts loading) and page 16 at 3.5s; the second pass 2.3s. The first
pass does not know how many pages there will be; the second does,
exactly, from the first. The app's build is one request that waits;
the server answers other requests meanwhile (Scans already polls a read
this way, `/api/scan/status`).

**The guidance** (Nielsen Norman Group): a wait of a few seconds wants
a looping indicator; past about ten seconds, when attention leaves, a
percent-done one. A build of a whole class is the second kind.

**The app's precedent**: the Scans drop box *is* its progress bar,
filling as pages are read, with "12 / 40" in its words -- "the control
never went anywhere".

Options drafted alongside 37.2.

### 37.4 His second look (2026-12-03)

1. **No floor under the table.** The skills column was wide in a
   narrow window, and brought a scrollbar with it, because the table
   had a 560px minimum and that column took what the others left. Each
   column holds its own minimum; the floor is gone.
2. **One part, "Skills".** With Individual hidden the heading reads
   "Skills"; with two parts, "Individual" and "Everyone" as before.
3. **A pull says how it went on its own button**, in Import choices,
   and nowhere else; no card, no "Pulled" and a time. His words: "Less
   text, always." The button turns while it runs (as now), shows a tick
   for a moment when it worked, and stays in the warning colour when it
   did not, with the reason under the box until a pull works.
4. **"17 of 38 responded" is unchanged**, and is the only count: the
   form's total across every date is not shown.
5. **A warning belongs to its date.** An address on nobody's roster, or
   a choice that is not a skill, is shown under the box only while that
   date is the one imported from. A response with no date ticked belongs
   to no date and is not shown. The pull reports its problems per date
   (`problems`) so the tab can pick; it used to report them for the
   course's current assessment date only.
6. **A long build: Build fills, with the page count** (37.3, option 1).
   The fill is the Scans box's own; the mockup's dim one was wrong. Its
   look, and what Build says before page 1, go back to him as a mockup
   first.
7. **The built result: still open.** He likes it in the bar, with the
   files to hand right after a build, but not far from Build, not with
   a cross, and not with Open and Reset left alone in the header.
   Redrawn as mockups.

### 37.5 His third look (2026-12-05)

Drawn as one board on the real app (`tools/mockups/softcolor.js`).

1. **The soft fill, no gradient.** No sweep while it waits.
2. **A percent, from the first second, across both passes.** The first
   pass is not a moment: on a copy of the 12/2 job (436 pages) it took
   26s and the second 24s, page 1 appearing at 4.9s. So the bar does
   not wait for the second pass to know a total. `assemble` knows how
   many papers it drew, and writes a marker before each into
   `main.tex` (not into `printit.sty`, so no bank needs reinstalling);
   the bar runs 0 to 50% over the first pass and 50 to 100% over the
   second, by papers. Before the first paper, while LaTeX loads (about
   5s), Build says "Building" with no fill. **The words are the
   percent alone**, "43%", in the main text colour. **No leading
   edge.**
3. **Build becomes the files.** When the build is done, Build's place
   holds Students and Keys, in Build's own green, joined as Build and
   its chevron are. Open and Reset stay in the header.
   **Rebuild (his word and his design, 2026-12-05).** As soon as
   anything that would make the PDFs different changes, the button
   says **Rebuild**. That covers the job's own settings and also what
   the job draws from without being part of it: the bank's exercises,
   the roster, the theme. The tool notices those by fingerprint, as
   figures already are (`figure-keys.json`). For a change it cannot
   see, Rebuild is also in the chevron's menu, above "Save as draft".
   Rebuild goes through 36's "Replace X?" and is refused once graded.
   A rebuild draws the papers afresh, so it is never how to get more
   copies of papers already handed out: that is opening Students
   again. While the face says Rebuild, the last build's files move
   into the menu as "Last Papers" and "Last Keys", so the menu
   always holds what the face
   does not. The word says what will happen: **Build** when the
   title or date is new, which makes a second run and leaves the old
   one alone; **Rebuild** only when it would replace a run (his yes
   to both, 2026-12-05).
4. **The soft accent: halfway between A and B**, oklch(0.400 0.0825
   165), #04553C, in dark mode; light mode is unchanged. He chose it
   2026-12-05. Dark mode's was #1D3D30, 1.32:1 against
   the panel -- fainter than a border line (1.58:1) -- and between the
   two grey surfaces in lightness, so it reads as a stained panel
   rather than a choice. Drawn at four strengths; the last he asked
   for is halfway between A and B, oklch(0.400 0.0825 165), #04553C:
   1.79:1 against the panel. Text on it: the accent green 5.30:1 and
   the main text 7.74:1, both over the 4.5:1 WCAG asks of ordinary
   text. **The Scans box's words while reading are the muted grey,
   which fails on every candidate (3.30:1 here) and already fails
   today (4.48:1)**: those words go to the main text colour, 7.74:1
   (his yes, 2026-12-05). The fill against its surroundings is
   under 3:1 at every strength, which matters only where the fill
   alone says something: tiles, chips, the moved version box, a
   hovered icon and a file over the drop box also carry the accent
   border (9.47:1); the progress fills carry their numbers; the rail
   and the Include toggles say it with the fill and the green text.
5. **The Scans box says "Drop scans here"**, at the body size (15px,
   was 12px), from "Drop the copier's PDFs here". The other upload
   boxes looked at say both ways in, "drag here or browse"; this one
   does not, because the filled plus is already the button and the
   whole box is the control. The words live in the HTML only;
   `scanIdle` reads them back from there.
6. **"Students" becomes "Papers"** (his yes, 2026-12-05). "Students"
   named the people, not the file: beside a count of students and a
   Students column it read as a list of them. "Papers" is the word the
   record, Scans and this document already use for what a student
   writes on, fits a quiz, an exam or the Extravaganza alike, and pairs
   with Keys. Not "Assessments" (long, and the viewer's assessment
   builder is something else), not "Skills" (a paper holds several),
   not "Handouts" (reads as something to read). One name everywhere,
   not a label over an old name:
   - the button, the "Open after a build" toggle, and the file's key
     in the app, the CLI (`--open papers`) and `settings.toml`;
   - a build writes `<run> papers.pdf`.
   Older things keep working (principle 9): a run built before this
   has `<run> students.pdf`, which is still found and opened, and never
   renamed, since a run with marks is not touched; a `settings.toml`
   that says "students" means papers. A split removes the old name as
   well as the new before writing, so a rebuilt old run is not left
   with both. The CLI refuses `--open students` with its list of
   choices rather than guessing. Counts of students stay "students":
   they count people.

### 37.6 How 37.5 is built (2026-12-05)

**The percent.**

1. `main.tex` says where it is. Before every `\skillpage` -- each
   skill of each paper, spare and key set -- `assemble` writes
   `\typeout{printit-progress N/T}`. Finer than a mark per paper: a
   class of eight is a dozen steps by papers and forty by skill pages.
   Nothing prints; the line goes to pdflatex's terminal output only.
   The text of the line is one function in `compile.py`, which reads
   it back, so the two cannot drift.
2. `compile_pdf` takes `progress`, a function of a fraction. Each pass
   runs under `Popen` and its output is read as it comes; a mark N of T
   in pass k (from 0) is `(k + N/T) / PASSES`. The log is kept as
   before, and a pass still stops at `TIMEOUT`.
3. The app keeps one build's progress (`BUILDING`, as `SCANNING` keeps
   a read) and answers `/api/print/progress`. The tab asks every 300ms
   while its build request is open.
4. **Build while building**: its own grey, its line, the soft fill under
   the words, as on Scans; the words in the main text colour. Before
   the first mark it says "Building" with no fill; then "43%". The
   chevron goes grey with it. No card over the table while it builds.

**The face.**

5. Three faces, in Build's place, joined to the chevron:
   - **Papers | Keys** when the saved job has a run, nothing is unsaved,
     and the run is current (below). The menu: Rebuild, Save as draft.
     Keys only if the run has a keys PDF.
   - **Rebuild** when the title and date typed name a run, and either
     something is unsaved or the run is not current. The menu: Last
     Papers, Last Keys, Save as draft.
   - **Build** when the title and date are new. The menu as Rebuild's;
     "Last" is the run of the job as saved, if it has one.
   The icon stays the PDF glyph. "Build PDF" becomes "Build", to stand
   beside "Rebuild".
6. **Current** means a build now would write the same folder. The app
   draws the saved job again, into a scratch folder, with the run's own
   seed and run number, writing no record and no theme, and compares
   every file it wrote with the run's: the exercises, `main.tex`, the
   theme and figures `.sty`, the bank's helpers, the descriptions, the
   pictures. `manifest.toml` is left out (it carries the time it was
   built), and so are the progress marks in `main.tex` (they print
   nothing, and a run built before them would otherwise never be
   current). So a fixed exercise, a roster change, a new pull of
   choices, a moved seat or an updated theme each bring Rebuild back,
   and a setting that changes nothing printed does not. Keys to a page
   changes only the keys PDF, which this comparison cannot see, so the
   manifest now records `keys_per_page`; a run built before it is
   taken to match (principle 9). A draw that fails is not current: the
   face says Rebuild, and pressing it says why.
7. Asked on every load of the tab and after every save, as
   `/api/print/fresh`; after a build the tab knows without asking.
   Until the answer comes, the face is never the files: a stale PDF
   must not look current for even a second. (It was Build or Rebuild
   while asking; 37.7 makes it "Checking".)
8. Rebuild goes through 36's question; DESIGN 36's warning outline
   on a taken name stays until he says otherwise.

**The card.** Gone while building, and gone after a clean build: the
files are on the face. It stays for "Not built", with its reasons, and
after a build with something to say (a gap in the header, two
neighbours on one version, unseated students, an override for nobody,
a record that could not be written, a file that would not open); its
head is then "Built" alone. The "Seed N" line goes: the run's page has
the seed.

### 37.7 Checking (agreed 2026-12-06)

Seen on Demo: opening the Print tab, the button said Rebuild, in 36's
warning outline, for about a second, and then turned into Papers |
Keys. That was 37.6's rule 7 working as written -- not the files until
the answer comes -- but it claimed something it had not checked, in
the other direction: that the run was out of date. On a job the size
of MAT 106's, redrawing takes longer, and it would happen on every
visit to the tab.

1. **While the answer is being asked, the face says "Checking"**,
   greyed and not pressable, without the warning outline. Only when
   the files could be the answer: nothing unsaved, and the title and
   date name a run. A new title is Build at once, and anything unsaved
   is Build or Rebuild at once, as before.
2. The chevron's menu meanwhile holds Save as draft alone.
3. **A check that fails says so.** It used to be quietly treated as
   "not current". Now the face is Rebuild, as before, and a toast
   says the check could not be made and why; the button's tooltip
   repeats it (principle 1).

## 38. A paper that is no one's (agreed 2026-12-03)

**His words:** "I have papers that were extras. Printit is forcing me to
assign them to a student before I can save. I need a way to tell it that
it should be assigned to no one, and just sit in Other pages."

A paper printed without a name -- a spare, or any paper of a run printed
blank -- is a row of the Papers table with no student, and Save waits
until it has one (`unnamedReview`). An extra nobody wrote on has no one to
have. The server's refusal already said "Match it to somebody, or set it
aside", and there was no way to set it aside.

1. **"No one" in "Whose paper is this?"**, first, above the names, and
   only on a paper printed without a name: a printed name is somebody's.
2. **Picked, the paper leaves the Papers table** and each of its sheets
   goes to Other pages, described "No one's", with its picture. Save no
   longer waits for it. Nothing is recorded for it: no result, no
   absence.
3. **Put back.** That Other pages row has **Put back** where Match is.
   It returns the paper to the table as it was, without a student.
4. **Saving.** The save stores every page of the stack, and a sheet
   with no student is stored against nobody -- as now.
5. **Opened again**, a paper printed without a name whose every sheet
   an earlier save stored against nobody comes back already in Other
   pages, with Put back. That was not possible before: Save refused a
   stack while such a paper had no student. (A stack saved before spares
   were rows at all also stored them against nobody, and they too come
   back in Other pages, which is where they were.)
6. **Not covered.** Setting one aside is not by itself something to
   save: on a stack with nothing else to save, it is forgotten when the
   stack is opened again, and asked about again.

## 39. Any student can be a paper's owner (agreed 2026-12-03)

**His words:** "Sometimes I give someone else's paper to a different
student. Or, more commonly, someone uses one of the extras. When I try
to change the student to the new student, they aren't available to
select because it 'wasn't printed for them'. I need to be able to select
any student. There can still be suggestions based on who we know it was
printed for, but the full roster should still be available."

Until now "Whose paper is this?" offered only the students the job
printed that skill for, and the save refused anyone else ("this course
did not print ... for that student"). That guarded against a stale page
inventing an owner; it also refused the ordinary case of a paper handed
to somebody else.

1. **The panel offers everyone on the roster** who is still enrolled,
   in two bands: "Printed this skill" (as before), then "Everyone else",
   each by section then surname. Typing still puts the likely names
   first, from either band.
2. **The save takes any student on the roster.** Refused, with a
   sentence: a student who is not on the roster, and a decision that
   changes a paper's skill -- the skill is printed on the paper, and
   changing whose it is does not change what it is.
3. **Not reported as strange.** The save's "the print record has no
   trace of printing" line was for the index and the record disagreeing.
   A paper he moved to somebody on purpose is not that, and is left out
   of it.
4. **Unchanged.** Two papers matched to one student for one skill are
   still flagged on both rows. The student it was printed for gets no
   result from this paper. "Match to..." in Other pages, which puts a
   stray sheet into a paper that is missing it, still offers the papers
   the job printed.
5. **One list of people.** The roster as the Scans tab offers it is the
   one Progress already builds (`_people`), not a second copy.

## 40. A spare is one-sided (agreed 2026-12-03)

**His words:** "Extras (where students fill in the name and ID) need to
always be one-sided, not two-sided."

A paper prints two-sided, its skills one after another, so a spare of
two skills put the second on the back of the first: one sheet, two
name-and-id boxes, and it could only go to one student. Now each skill of
a spare starts a fresh sheet, and the back of a one-page skill is blank:
`\preparefornextstudent` after every skill of a spare, the padding a
paper already ends with. A blank written that way has no footer, so it
writes no line to the page index and Scans counts it as padding, as it
does now.

A skill that runs to more than one page keeps its pages together, front
and back, as on a student's paper: only its first page has a name and an
id. Students' papers and keys are unchanged.

## 41. What never came back (agreed 2026-12-03)

**His words:** "I'm missing pages. I'm trying to review all the things
I'm missing. But reloading the scans in the scans page doesn't tell me
what's missing from the original print job."

A job's papers that never came back are rows on Scans only while the job
is being scanned for the first time, and only until a result is saved
for them -- usually "Did not sit it", which is what such a row arrives
with (`_Pile`, after the stray sheet that brought up eighty-five). Opened
again, the job card said "N already settled" and listed none of them.
On MAT 106 on this day, 61 of the 245 papers of 12/2 are saved absent
with no page: real absences and lost scans, and nothing on the tab told
him which.

1. **"N not back" on the job card**, a quiet chip, for the papers of
   that job that came back in no stack: none of their sheets is in the
   pile, and the record holds no page for them (`attempt.run_page`). A
   paper scanned in another stack is back, so opening one stack of
   several does not call the rest missing. Those already rows (the
   absentees of a first-time job) are not counted again. It replaces
   "N already settled", which counted papers in other stacks as well.
2. **Clicked, they are rows of the Papers table**, with what was saved
   for them, as an absentee row looks; clicked again, they go. The
   table's bands, sorts and filters apply.
3. **Reading, not asking.** Shown, they hold up nothing: they count
   toward Save only once one is changed -- a paper found, matched or
   marked -- and then it is saved as any other.
4. **Not changed.** A first-time job still lists its absentees as
   questions. A paper short of a page still says so on its own row.

## 42. Headings without capitals (agreed 2026-12-06)

**His words:** the all-caps headings "really go against my professional
but welcoming vibe". He chose Figtree for the same reason.

**What the guides say.** Current design systems (Carbon, Siemens iX,
the WFP's) set table and section headings in sentence case: the first
word capitalised, and names and abbreviations as always, so "Import
choices", not "Import Choices" or "IMPORT CHOICES". Capitals read as
shouting, and they are harder to read: every word becomes the same
rectangle, and some screen readers spell them out as acronyms. Without
capitals, weight, colour and size have to say "heading".

**The options** were drawn on Demo (`tools/mockups/headings.js`): today's,
and six without capitals -- A darker, B quiet, C green, D ruled, E two
sizes, F tinted. Green text (C) and a green row (F) were out because
green already means a sorted column. He chose **A at the larger size of
each**: A's 13px for column headings, E's 14px for settings and menu
headings.

1. **Every heading is sentence case, semibold (600), in `--ink-2`**, a
   step dimmer than body text, with no letter spacing.
2. **Two sizes, by job.** A column heading labels the cells under it
   and is the cells' size, `--t-md` (13px); the grey heading row and
   the weight set it apart. A heading over a group -- the settings on
   Print, a heading inside a menu, a band in the "Whose paper is this?"
   list -- starts something, and is `--t-head`, a new token, 14px.
3. **The same four rules as before** carry it, so every tab changes
   at once: `table.dtable thead th` (and plain `th`), `.plabel`,
   `.pmenu-head`, `.rematch-band`. A section band's name loses its
   letter spacing. The overrides that existed only to undo the
   capitals -- a row heading's, the sort button's, a heading's reset
   button's, a banner's button's -- go.
4. **"required" on an Update form card is a tag, not a heading**: 12px
   semibold grey, written "Required".
5. **The words are written in sentence case** in the code. With the
   capitals gone, a label typed in title case would show; every
   heading is checked on Demo, tab by tab.
6. Light and dark both.

## 43. The rail, and text that can be read (agreed 2026-12-06)

**His words:** "The gray of the icons and the tab names look too muted to
be the main options of the app." And: does the muted grey text in the
tables meet accessibility requirements?

**The standard.** WCAG 2.2 AA: text 4.5:1 against what is behind it,
large text and icons 3:1. Text on a disabled control is exempt.

**Measured on Demo, both themes:**

| | dark | light |
|---|---|---|
| `--muted` (the SID column, band counts, the rail) on the page, a panel, the heading row | 5.1 to 6.7 | 4.8 to 5.5 |
| `--muted` on `--surface-3`, the hover grey | 4.36 | 4.36 |
| `--dim`, the faintest grey | 2.7 to 4.2 | 2.7 to 3.4 |
| the Roster's guessed names (no colour of their own: the browser's placeholder grey) | 3.4 | 4.0 to 4.6 |
| a Print row switched off (opacity .45): names; number and section | 3.7; 2.3 | |

`--dim` was the colour of "Name this run", the slashes in a date, "None
saved yet", a skill struck out on Print, "n/a" in the confidence ring,
and the names on a row switched off.

1. **The rail is `--ink-2`**, the headings' colour (10.1:1 dark): the way
   around the app is not drawn as a side note. Hover is `--ink`; the
   current tab stays green on its tint. Chosen from three drawn on Demo
   (now, `--ink-2`, `--ink`): `--ink-2` reads as clearly as white and
   leaves hover somewhere to go.
2. **No text fainter than `--muted`.** `--dim` goes; what used it uses
   `--muted`. There is no room between 4.5:1 and `--muted` for a third
   grey, so something "off" says so another way -- struck through,
   dashed, unticked -- not by being fainter.
3. **`--muted` moves a step** so it passes on the hover grey too: dark
   0.700 to 0.715, light 0.520 to 0.510. A difference of about 1% in
   lightness; nothing else changes.
4. **Every placeholder is `--muted`**, by one rule on `::placeholder`
   (with `opacity: 1`, since Firefox fades placeholders by default).
   The guessed names are information, and the `.guess` text elsewhere
   was already `--muted`: the placeholders were a second copy that had
   drifted.
5. **A Print row switched off is not faded.** Its words are `--muted`;
   its skill chips lose their fill and are outlined in the muted grey;
   the tick, unticked, says the rest.
6. **`tests/test_contrast.py` holds it**: it reads both themes' tokens
   from `style.css`, converts them from OKLCH, and fails if `--ink`,
   `--ink-2` or `--muted` is under 4.5:1 on any surface, if `--dim`
   returns, if the rail or the placeholder rule changes colour, or if
   a switched-off row is faded by opacity.
7. Not changed: disabled buttons (exempt, and faded so they read as
   unavailable); Seating's canvas, which has its own palette.

## 44. One left edge in a table (agreed 2026-12-06)

**His words:** "The chevron and section numbers seem wonkily placed
compared to the header and name contents. Can we make the left
alignment more purposeful looking?"

**Measured on Demo.** A cell's text starts 8px into it. A section band
started 12px in, and its chevron's stroke starts 3.25px inside its 13px
box (the path begins at x = 6 of 24), so on Print and Progress the
chevron sat 7px right of the names and the section number 25px right.
On the Roster the names are edit boxes, whose 6px padding and 1px
border put them 6.6px right of their own heading, "Last".

1. **One edge: `--cell-x`, 8px**, the cell padding every table already
   used, now a token. The heading's text, the cells' text and the
   band's chevron all start on it.
2. **The chevron's stroke starts on the edge** (his choice, A of two
   drawn): the band's left padding is `--band-x`, `--cell-x` less the
   chevron's own inset, and the label sticks at the same distance, so
   it stays put when the table scrolls sideways. The section number
   follows the chevron. B, the number on the edge and the chevron
   after it, was not chosen: an arrow after its label is easy to miss.
3. **An edit box reaches into its cell's padding.** Its padding and
   border are taken back as negative margin, so its text sits on the
   edge and the box -- the outline on hover and focus -- stays 3px
   inside the cell. Every `td input` gets it, so a box right-aligned in
   its cell lands on the right edge too.
4. Held by a test of the rules' numbers, and measured on Demo on
   Print, Progress and the Roster.

## 45. The top of a printed page: two header rows, a shorter skill header (agreed 2026-12-11)

**His words:** "It shouldn't be on the keys, ever." And: "the
instructor's name can cause the top righthand stuff to bleed into the
ID field ... I don't want to lose the info of the semester, class, or
instructor. And I don't like how two lines above the skill header
causes the boilerplate to take up so much space on the paper." And,
choosing the switches: "my original latex setup for all of this was
meant to be easily usable without printit. It was very readable to a
human when they chose the name or typed blank for the name ... we need
to make sure that this doesn't lose any of the readable elegance of the
main latex file where the names and skills are put in."

### 45.1 What is wrong

The page header is one row of three slots. The left holds "Name:" in a
2.5in box; the centre holds the id (a grid of nine cells on a blank
paper, the printed number on a named one); the right holds course and
section, term and instructor, **with no width limit**. A long
instructor name pushes the right slot left until it prints over the
id. "Slye" never showed it; a 22-letter name (invented, mocked
2026-12-11) prints "MAT 106-820" across the id number and over the
grid.

The name has the same problem from the other side: a printed name
longer than its 2.1in budget is shrunk to fit, and the blank for a
handwritten name is about 42mm, which a long name does not fit in.

### 45.2 What was ruled out, and why

- **Shrinking the course line to fit**, as the name already is. With a
  22-letter instructor name it comes out at 7.6pt (6.2pt in the
  footer). Clear-print guidance puts the floor at 12pt, ideally 14,
  for every element, footers included (UKAAF; Sensory Trust); RNIB
  calls 16 to 18 large print; APH calls nothing under 18 large print.
  Shrinking stops the overlap by making the text unreadable to some of
  the people reading it. The printed student name already shrinks this
  way (9.5pt for a 22-letter name); this design ends that too.
- **Dropping the course, term or instructor.** His call: all three
  stay.
- **The course line in the skill banner.** The banner is the skill's;
  what goes in it is about the skill.
- **The course line in the footer, or up the margin.** The footer is
  full (code, title, version, skill, grading box), so it would have to
  shrink; rotated margin text reads as odd and sits near where printers
  stop printing.
- **Fewer id cells**, printing the digits every student shares. True
  of MAT 106's roster, not something every instructor can count on.
- **Two header rows on top of today's banner.** The boilerplate grows
  by a row. Ruled out by his words above -- which is what makes 45.3
  work: the room for the second row comes out of the skill header.

### 45.3 What a paper says, in `main.tex`

Three commands, one rule. Each paper in `main.tex` stays four lines a
person can write by hand:

```latex
\setname{Ottoline Thistlewaite-Pemberton}   % or Blank, or nothing
\setsect{820}
\setsid{800123456}
\skillpage{W2/W2 v496}
```

| | a value | `Blank` | empty, or never called |
|---|---|---|---|
| `\setname` | printed | a line to write on | no "Name:" at all |
| `\setsect` | MAT 106-820 | two rows: MAT 106 • Section: ____; one row: MAT 106 | MAT 106 |
| `\setsid` | printed | the write-in grid | no id field |

1. **`Blank` is matched by one helper** that all three call: the
   argument lowercased, spaces at either end ignored, compared with
   `blank`. Today `\setname` and `\setsect` each test the two spellings
   `Blank` and `blank` themselves, so `BLANK` printed as a name.
2. **Empty means none**, as `\date{}` does in LaTeX itself. A command
   never called is empty, so a document written by hand that never
   mentions an id has none -- as before ids existed. Until now it got
   the grid, because the field defaulted on.
3. **Why a word in the argument**, not `\setname[blank]{}` or
   `\setname*`. An optional argument modifies the required one
   (`\section[short]{long}`); here it would leave the required one empty
   and pointless. A star is idiomatic for a variant, but a reader has
   to know what it means. A value standing for a meaning has the
   kernel's own precedent in `\date{}`, and `Blank` cannot collide: a
   full name is never only "Blank", an id is digits, a section a
   number.
4. **What printit writes.** Spares: `\setsect{Blank}`. Keys, and a
   student the roster has no section for: `\setsect{}` -- a student is
   not asked to write a section the roster does not know. Until now
   all three wrote `Blank`, which meant "drop it".

### 45.4 The switches on Print

| switch | on | off |
|---|---|---|
| **Print names** | the student's name | `\setname{Blank}` |
| **Print IDs** | `\setsid{<id>}` on every paper whose student has one | not printed |
| **Write-in IDs** | `\setsid{Blank}` on every paper whose id is not printed: spares, papers with Print IDs off, students the roster has no id for | `\setsid{}` |
| **Scan code** | the code | `\usepackage[noqrcode]{printit}` |

"Names" becomes "Print names" and "ID field" splits in two; his
choice of labels, 2026-12-11. Two switches rather than one of three
states, because "printed where known" and "written in elsewhere" are
independent: on together, a student's paper prints the id and a spare
asks for it.

**The package options.** `noqrcode` replaces `nocode`, which did not
say what it turned off. `noid` goes: `\setsid{}` on each paper says
it. An option the theme does not know **stops the compile** with a
message. Until now `\DeclareOption*{}` ignored it, so a misspelt
`noqrcod` printed the code. The whole-document `\cipidfalse` and
`\cipcodeonfalse` lines leave `main.tex`.

**Older printit is not supported** (his words, 2026-12-11: the MAT 106
semester has concluded and nothing from it will be reprinted). The
`\providecommand` block in `main.tex`'s preamble, kept so an older
theme could compile a newer `main.tex`, moves into the theme.
`main.tex` is then the class line, the package line, the course
details and the papers.

**printit refuses to build against an older theme** (agreed
2026-12-11). Each bank keeps its own copy of `printit.sty`, replaced
only by `install --force`, so a bank installed before this change
still has the old one. The build stops before compiling and says so,
naming the command, rather than failing halfway through LaTeX or
printing papers in the old layout.

### 45.5 The header

Chosen from five skill-header designs drawn as whole pages
(2026-12-11): a block beside the description (chosen), a tab in the
margin, a chip with a rule, a folder tab, the slug in the page header.

1. **Two rows on a paper's first sheet that has an id field** -- a
   number or the grid. Left: "Name:" over "ID:". Right: course and
   section over term • instructor. Bottom-aligned, nothing in the
   centre. The name gets the width the right column does not use: in
   the mock, 4in for a printed name and a 3.55in line for a written
   one, so a 22-letter name prints at full size and a handwritten one
   fits.
2. **One row everywhere else** -- a first sheet with no id field, and
   every later sheet of a skill, whatever the first had (his words:
   "Headers beyond the first page can always default to the
   single-line setup"). The row is today's, with the centre slot gone.
   A printed name too long for what the course line leaves is shrunk
   to fit, as today (his call, 2026-12-11: "The course name shouldn't
   ever be long enough for anyone to force the name to be THAT
   small"). With the id gone from the centre the name has the whole
   width the course line does not use, so shrinking is rarer than it
   was.
3. **One size.** Every word of both rows is the body size; only a
   printed student name is larger (`\large`), as today. Measured on
   the mock's PDF: 11.96pt for "Name:", "ID:", the course, the
   section, the term and the instructor; 14.35pt for the printed name.
   Nothing in the header is shrunk below that.
4. **The second row is set at the top of the body**, by
   `\skillheader`, not in the running header. LaTeX's header height is
   one number for the whole document, so a header that is sometimes two
   rows would reserve two rows on every page. In the body it costs only
   the pages that have it, and since `\skillheader` runs once per
   skill, "first sheet only" comes with it. It looks the same as a
   header row.
5. **The skill header is one row.** The slug, white and bold, sits in
   a block of the skill's colour at the left; the description sits
   beside it on the skill's tint, ragged right, in the same frame. The
   block is exactly as wide as the slug: `\sbox` measures the slug as
   it prints and the left half of the box is set to `\wd` of it. The
   same with one header row or two.
6. **One length sets the space either side of the slug**, `\skPad`,
   3.5mm, whatever the slug's width. Left: the frame and the box's
   left padding add up to it. Right: half the gap between the halves,
   because the colour changes in the gap's middle; the description
   starts the same distance past the seam. `boxsep` is 0, because
   tcolorbox otherwise adds it inside the frame on every side, unseen;
   the top, bottom and right padding carry that millimetre by hand.
   Measured on the rendered page: 3.89 / 3.89mm for FCP, 4.11 / 3.81mm
   for W2 (the 0.3mm is the letters' own side bearings, which TeX does
   not see).
7. **A skill's long title leads its description**, bold, in the
   description's own grey: "**Fundamentals Checkpoint:** I can ...".
   The block holds the slug, so every block is small and the same
   height. Until now FCP's banner held the title instead. First built in
   the skill's colour; bold Red on Red's tint measured 3.1:1, under the
   4.5:1 bold text this size needs, and he chose the grey (2026-12-11),
   6.4:1 or better on every tint.
8. **The total does not grow.** Two header rows and the one-row skill
   header: W2's first line of instructions starts 2.13in from the top
   of the page, against 2.20in today. With one header row it starts
   higher still.
9. **Never an id on a key** (built 2026-12-11, uncommitted). A key
   belongs to nobody. `\scheadid` tests `anstoggle`, the switch that
   makes a page a key, so it holds for a key written by hand as well as
   printit's. `test_a_key_has_no_id_field` reads the PDF and the page
   index: a key page has neither the text nor an id mark; a student
   page has both. With 45.3, printit writes `\setsid{}` for keys
   anyway; the test in the theme stays for the key written by hand.

### 45.6 Not changed

The footer; the grid's cells and lengths (`\cipidgrid`); how a page
records where its marks are (`\cipmark`); the scan reader, which reads
the grid only on a paper with no student in the page index and only
when the code was read (`scans._cuts`) -- a printed id is for people,
and there is no fallback to it when the code is unreadable.

### 45.7 To check when built

- **The scan reader still finds the grid.** `scans.id_grid` searches
  about 2mm above and below where the grid is predicted, and takes the
  long rule nearest the prediction. The name's line is now a row
  above, about 8mm away, and no longer meets the grid's bottom rule, so
  the search should not reach it -- to be shown on a printed and
  scanned page, not assumed. The grid is in the body now, not the
  header; `\cipmark` records where it is either way.
- **The assessment builder** (section 6b) uses `\skillheader`; it
  changes with the theme.
- **Every colour a bank uses** for a skill, white on its block and
  dark text on its tint, measured for contrast before it ships.
- **`main.tex` read as a person would**, for every combination of the
  four switches: each paper four lines, nothing in the preamble a hand
  writer would not write.
- **A theme written by hand against** -- `\setname{Blank}` with no
  `\setsid`, as his own documents were -- compiles to the one-row
  header with no id.

### 45.8 Built (2026-12-11), and what is left

Built as written, uncommitted; the theme is `v45`. One number was
settled by measuring: an 8pt gap under the second row, without which
it sat 21pt above the skill box against 31pt under a one-row header.
With it the instructions start 2.13in down, as in the mock.

Left: the grid on a printed and scanned page (45.7's first check),
a roadmap row.

## 46. A table its own height; weight; the track (2026-12-11)

Four things he saw on Demo's Print tab.

### 46.1 A table is as tall as its rows (agreed 2026-12-11)

**What he saw.** With Demo's eight rows, the table's frame ran to the
bottom of the window, with 330px of empty frame under the last row; a
collapsed section did the same. And a blank strip down the right of
the frame, where a scrollbar would go, with nothing to scroll.

**Measured.** Print's frame was 789px tall around 458px of rows
(`body.tall .scroller { flex: 1 1 auto }`), and 17px of its width was
kept empty for a vertical bar (`scrollbar-gutter: stable`) while the
rows fitted.

**Why it was that way.** The frame took the window so that a long
table scrolls inside it: the Roster's 45 rows once put its sideways
scrollbar 1362px below the screen (section 13). The strip came later,
its comment saying it kept the bars from being the overlay kind.
Taking the strip away on Demo and shortening the window showed that
it does no such thing: the rows overflowed and a 15px bar was drawn
in the usual way, taking its room. The strip only reserves the room
in advance.

**The rule.** A table's frame is as tall as its rows, and no taller
than the room there is; past that it scrolls, as now, so a long
table's bars stay on screen. No room is kept for a bar that is not
there, on any table (Scans' matched table had the same strip).

**The cost.** When a table grows past the room (a section opened, the
window made shorter), the bar arrives and takes 15px of the width
from the columns, and gives it back when the table fits again. Every
app that draws its bars in the page does this.

### 46.2 The version letters are centred

His question: are the A and B in the version dropdowns centred top to
bottom? Measured at six times the size, with a line through each box's
middle: the letter's middle is within a fifth of a pixel of the box's,
and the box sits 4px from the row's top and 4px from the line under
it. The skill chips, the tiles, the variant dropdowns and the track's
numbers are centred the same way. Nothing to change.

### 46.3 Weight (agreed 2026-12-15)

**What he saw.** The skill chips in the table are bold and the same
skills on the tiles in the settings are not; the version letters and
the variant dropdowns are bold and other values are not. Which should
be?

**Measured.** Four weights are in use on the one tab:

| weight | where |
|---|---|
| 400 | the table's cells (26.1) |
| 600 | headings (42), the tiles, the Include switches, the track's segments, **and the value in every dropdown** (version letter, variant, Import choices) |
| 700 | **the table's skill chips**, the variant panel's slugs, the Versions number, a sorted column's heading, the footer counts |

There was never a rule for controls. 26.1 decided the cells and 42
the headings; each control took what looked right on the day. The
chips are meant to copy the tiles' look (the comment over
`.ptiles` says so), and the copy missed the weight.

**What design systems do.** Primer, Fluent, Material and Apple agree
on the main line: the value in a field or dropdown is the text's
ordinary weight, because it is something you read; a heading and the
words on a button are heavier, because they name something or are
pressed. Bold (700) is for emphasis inside a sentence.

**The rule**, as recommended and agreed:

1. **400 for what you read**: cells, and the value a dropdown or box
   holds (A, "Any method", "None", the Versions number).
2. **600 for what names or is pressed**: headings, buttons, switches,
   the track's segments, and a skill's slug wherever it appears
   (tile, chip, the variant panel's slug), because a slug is a name.
3. **700 only inside a sentence**, for the number that matters (the
   footer's counts). A sorted heading is told by its colour and arrow.

**Swept, not read**: every visible button, dropdown and box on every
tab of Demo, with its weight. Beyond the Print tab's, the sweep found
the buttons split: Print's own (`pbtn`, `ptoggle`, Build) are 600 and
the plain `button` (Update form's "Push it", Settings' buttons, "Open
Settings") is 400, because the base rule sets no weight. Under the rule
a button is 600, so the base rule says so. What is a list rather than a
button keeps the reading weight: a row link (26, "row links are weight
400"), a menu's items, a section band's toggle. Each of those already
sets `font: inherit`, which takes the text's 400, so no exception is
written. Every weight the rule moves:

| | was | now |
|---|---|---|
| the base `button` | 400 | 600 |
| a dropdown's value (`select.psel`) | 600 | 400 |
| the Versions number (`.pstepper input`) | 700 | 400 |
| a skill chip (`.pchip`), a variant's slug (`.pvarslug`) | 700 | 600 |
| a count badge (`.pbadge`) | 700 | 600 |
| a sorted heading | 700 | 600, a heading's |
| the email card's field pills (`.mailpill`), Seating's "Start a room" | 500 | 600 |
| the page title's placeholder | 500 | 600, the title's |

**Not under the rule**: Seating's room (seat cards, their letters, the
group tags, the desk shapes) is a picture of the room, like a printed
chart, and keeps its own type, as 26.1 lets a picture do. The `+` in
the two round add buttons is a glyph, drawn with a character.

**Found and not changed**: the base button's corners are 6px
(`--r-sm`); Print's buttons, the dropdowns and the track are 8px,
which 26.10 says anything pressed is. A roadmap row.

### 46.4 The track (agreed 2026-12-15: A)

**What he saw.** The rounding of the Answer keys and Per page tracks,
and the room around them, look off.

**Measured.** The corners follow 26.10: the track's 8px, each segment
8 less the 1px border and 2px padding, so the two curves run parallel.
That part is ordinary. Six libraries' source, read for this:

| | track corner | gap inside | selected corner | border on the track |
|---|---|---|---|---|
| Ant Design | 6 | 2 | 4 (6 - 2) | none |
| shadcn/ui | 10 | 3 | 8 | none |
| Mantine | its radius | 4 | its radius - 4 | none |
| Radix Themes | the theme's | 1 | the track's - 1 | an inset shadow |
| Primer | 6 | 0, the knob covers the border | 6 | yes |
| Chakra | 4 | -- | the track's | an inset shadow |
| ours | 8 | 2 | 5 | yes, and a gap |

Ours is the one that has both a border and a gap. The libraries with a
gap draw no border; Primer, which draws one, leaves no gap. Ours shows
three edges in 3px: the light border, a 2px band of the track, then
the green, and the band reads as a misregistration.

And **Per page sits 4px under its heading** where every other section
on the panel has 8px (`.pdependent`'s own gap). No reason was
recorded. It becomes 8px whichever look is chosen.

**The options**, drawn on Demo from copies of the real control:

- **A**: no border, 3px gap, the segment's corner 5. The track is a
  recess, as in Ant, shadcn, Mantine and Apple. It would be the panel's
  one control without a border.
- **B**: the border, no gap, the segment's corner 7 (8 less the
  border). The chosen segment fills to the border, as in Primer.
- **C**: the border and a 3px gap, the segment's corner 4: today's
  look with a wider band.

**He chose A.** The track is a recess: no border, 3px padding, still
32px tall, each segment's corner the track's 8 less the 3. The
padding, the segment's height and the corner become the track's own
three settings (`--track-pad`, `--track-seg`, `--track-r`), so a size
of it is those three set differently and not its rules drawn again:
`tight` (the Progress drill-in) is a 22px segment, and the island
below is another. A Scans row still waiting for a mark kept its amber
by outlining the track's border; with no border, the amber line is
drawn inside the edge (an inset shadow), the same width.

### 46.6 Seating's section switch, and every other "pick one"

**What he saw.** The section switch in Seating's top-left island has
looked wrong for a while; his guess, a different parent.

**Measured.** It is the one track already (`makeTrack`, 26.6); what is
wrong is where it sits. Seating draws its controls on islands, floating
cards with a 12px corner, 5px padding and a border, whose buttons are
34px with 8px corners. The track went onto an island as it is drawn in
a panel, so:

- **two frames**: the island's border and, 5px inside it, the track's
  own, the curves 12px and 8px and not parallel;
- **no recess**: Seating points the track's colours at the island's,
  so the recess was the island's own colour and only its border showed;
- **the wrong size**: the island is 44px tall where the two other
  corner islands are 46px, and the chosen section is 26px with 5px
  corners, 9px from the island's edge, where every other island's
  chosen button is 34px, 8px corners, 6px in.

**The rule.** On an island the island is the track's frame. The track
draws no recess (no padding, no fill of its own) and its segments are
the island's buttons' size: 34px, 8px corners. By the three settings
of 46.4, not rules of its own. Seating's colours stay pointed at the
island's.

**The inventory**, every control that picks one of several:

| control | built with | verdict |
|---|---|---|
| Scans' and Progress's marks | the track | right |
| Answer keys, Per page | the track | right |
| Seating's section switch | the track | right control, wrong frame: above |
| the email card's Template / Preview | `makeTabs` | separate on purpose (his: a switch there "looks unprofessional") |
| Seating's mode rail (People, Groups, Seats, Printing) | the island's buttons | navigation: it changes which tools are on screen and folds on a narrow window. 26.6 keeps the nav off the track |
| Seating's backgrounds and group colours | swatches | a palette painted in what it offers; not a choice of words |
| every `<select>` | `psel` (26.7) | right |

Nothing else picks one of several by hand: every `role="radio"` and
`radiogroup` in the app comes from `makeTrack`.

### 46.5 Built, and what is left

46.1 built 2026-12-11: `body.tall .scroller` is `flex: 0 1 auto`, and
`scrollbar-gutter` is gone from the stylesheet (the full-window tables
and Scans' matched table). `test_a_table_is_as_tall_as_its_rows`; each
of its two checks failed with the old rule put back. On Demo: Print's
frame 460px around 458px of rows, 320px with 820 collapsed (clicked),
Roster and Progress their rows plus the sideways bar; a 480px window
stopped Print's frame above the footer, scrolling, with a 15px bar.
`Scratch 48` is no longer in the courses folder, so the overflow was
made by shortening the window instead.

46.3, 46.4 and 46.6 built 2026-12-15: `test_weight_follows_one_rule`
and `test_the_track_is_a_recess`, each watched failing first. On Demo,
the sweep of every tab again: every button 600 but the list-like ones
(row links, band toggles, menu items, the `?`), every dropdown's value
and box's number 400, no 500 or 700 left in the interface. The sweep
also caught `button.act` ("Clear all", "Discard", "Open Settings") at
400, its `font: inherit` undoing the base rule; it is 600 now. Print's
track measured 32px, no border, the chosen segment 26px, 5px corner,
3px in; Per page 8px under its heading. Seating's three corner islands
all 46px, the chosen control 34px, 8px corners, 6px in; 830 clicked and
back. The first build had the island's `--track-pad: 0`, and the chosen
section came out square: `calc(8px - 0)` is invalid CSS, a bare 0 not
being a length, so the browser dropped the corner. `0px`, and the test
now asks for it.

Left: the base button's 6px corners against 8px everywhere else that
is pressed (roadmap).

## 47. One button, one corner, and the flat look (2026-12-15)

He asked for three things after seeing the buttons side by side: one
button size everywhere, 8px on every corner, and the two stray text
sizes fixed. He also asked whether a flat look without borders, and
our text sizes, are in line with usual practice and accessible
(47.4, 47.5).

### 47.1 One button (agreed 2026-12-15)

**Measured on Demo, every tab, before.** The plain buttons (Settings'
Sign in, Create, Inspect, Attach; the Update form's Push) were 36.5px
tall with 15px text and 6px corners. Print's buttons (Open, the date)
were 32px with 13px text and 8px corners. Build was 34px with 15px
text. So there were three buttons, and the first two sat on different
tabs, where the difference was easy to miss.

**The rule.** A button is 32px tall, with 13px text (`--t-md`) at
weight 600, 12px of room either side, and 8px corners. It is one
rule in the stylesheet. It applies to a plain button (no class), a
primary one, and Print's `.pbtn` and `.pdate`, which now keep only
their colours. Build and its arrow take it too.

**What it does not cover**, because they are other kinds of thing and
size themselves:
- buttons that read as a list: row links, band toggles, menu items,
  the column sorts, the `?`;
- icon buttons in a table row (30px, and 20px in a heading);
- the skill tiles (30px) and chips (22px);
- the segments of a track;
- Seating's island controls, which are 34px inside a 46px island
  (46.6).

### 47.2 8px on every corner (agreed 2026-12-15)

Every control has 8px corners (`--r-md`): the base button, the quiet
`.act`, icon buttons, the skill tiles and the chips that copy them,
menu items, table inputs, the page title field, the email textarea,
the rematch search and pick, the name buttons, and the side buttons.
6px (`--r-sm`) is now only for things that are not pressed: a
picture's corner, a code sample, the brand mark.

### 47.3 The two stray sizes

- **The plain buttons' 15px.** They are 13px now, by 47.1.
- **"LMS export" on Progress**, 17.55px at weight 700. Nothing styled
  a bare `h3`, so the browser's own default was used: 1.17 times the
  page's 15px, in bold. Every other `h3` in the app (eleven on Demo)
  is 15px at 600 with no margin, each set by its own section's rule.
  So that becomes the rule for every `h3`, written once. A section
  that wants a different heading still says so (`.panel h3` 14px,
  `.ask h3` 17px).

### 47.4 The flat look: what usual practice says

He asked whether removing borders is in line with usual design, with
contrast, and with ease of use. The plan he agreed (2026-12-15): no
border around a control or a box, keep the lines that divide, keep
the borders that signal something (Rebuild's amber, the dashed card
that needs text, the warning banner), and make fills a step stronger.

**What the sources say.**
- **WCAG 1.4.11 (non-text contrast)** asks for 3:1 against the
  surroundings for whatever is needed to see that a control is there.
  A button whose word shows does not need a boundary at all: the word
  is enough. A box that only groups things is not a control, so it
  has no requirement. A text field is different. When it is empty,
  its outline is the only thing that shows it is there. So that
  outline, or some other mark, needs 3:1. W3C's own passing example
  is a #787878 border on white.
- **Nielsen Norman Group** ran an eye-tracking study with 71 people
  and nine pages. Each page had two versions: one where it was
  clearly marked what you could click, and one where it was barely
  marked. On the barely marked versions, people took 22% longer and
  looked at 25% more places before finding their target. NN/g's
  conclusion is that a flat look is fine and weak marks are the
  problem. Flat works best when the page is not dense, the layout is
  the expected one, and controls stand out from what is around them.
- **Material 3** fills a text field rather than outlining it, and
  then draws a line along its bottom (the "active indicator") in a
  strong grey. That line thickens to the accent colour when the field
  is in use. A filled button has no outline.

**Our numbers** (the contrast test's own conversion):
- Today's outlines are 1.41:1 (light) and 1.58:1 (dark) against a
  panel. That is already under 3:1, so a text field's outline does
  not pass now.
- Taking it away therefore loses nothing on paper. But nothing would
  then mark an empty field at all.
- A fill strong enough to equal the old outline runs into the 4.5:1
  rule for text. The grey `--muted` text, which placeholders use,
  must stay 4.5:1 on every surface (43). Light-theme fills at the
  outline's strength bring it to about 4.1:1.
- So fills can go about as far as `--surface-3`, and no further,
  unless placeholders change colour.

**So:** borderless buttons and boxes are in line with usual practice,
and with WCAG. The question is text fields, which need a mark of
their own at 3:1. That question is for him (47.6).

### 47.5 Text sizes against usual practice

**The sizes in use, measured.**
- The tokens: 11, 12, 13, 14, 15, 17 and 20px.
- Seating's own sheet adds 9, 10, 16, 18, 20, 21 and 24px. Some of
  those are glyphs, such as the 24px plus sign, and are not text.
- 17.55px came from the stray heading (47.3).

**Against the published scales.**
- **Apple (macOS):** body text 13pt, and nothing under 10pt. Its text
  styles use eight sizes: 26, 22, 17, 15, 13, 12, 11 and 10.
- **Microsoft Fluent 2 (web):** body 14px, captions 12px, the
  smallest caption 10px.
- **IBM Carbon (product screens):** compact body 14px. Its 12px label
  style is for labels, errors and captions, and never for body text.
- **WCAG** sets no smallest size. It asks that text can be doubled
  (1.4.4); browser zoom does this here, since the app is a web page.

**What that means for us.**
- Seven token sizes is in line with these scales (Apple uses eight,
  Fluent about ten).
- 13px matches Apple's desktop body and is one under Fluent's and
  Carbon's. 15px is a size Apple uses for a sub-title.
- 11px and 12px sit where every scale puts captions and labels: in
  range, and only for short text.
- What falls outside is Seating's 9px (a seat card's bottom line),
  which is under Apple's 10pt floor, and the extra raw sizes in its
  sheet, which are not on the scale.

### 47.6 Open, for him

1. A text field without its outline needs a mark of its own, at 3:1
   (47.4). There are two usual answers:
   - a Material-style line along the bottom of a filled field;
   - keeping a full outline, but in a grey dark enough to pass.
2. Fills can go as far as `--surface-3`, or further only if
   placeholders get darker than `--muted`.
3. Seating's 9px, and its sizes that are not on the scale.

### 47.7 Built (2026-12-15)

47.1 to 47.3 are built. The tests are `test_there_is_one_button`,
`test_every_control_has_8px_corners` and
`test_every_h3_is_a_section_heading`, each watched failing on the old
stylesheet. The first was also watched failing with `.pdate`'s
`font: inherit` put back: that one line outweighs the one rule and
would return its text to 15px.

On Demo, every control on all eight tabs was swept before and after
(212 of them). There were 143 changes, and each is one of two kinds:
- a corner going from 6 to 8px;
- one of the six plain and primary buttons going to 32px and 13px.

The stepper's arrows held their 30px, and nothing grew.

That sweep left out the rail, and he found the gap on Demo: the rail's
buttons have no class, so the rule reached them, and they came out
centred and 32px a row. Print's menu items had the same problem. A
classless button styled by its container (the rail, the stepper, a
menu) is not a plain button. The one rule now names each of these, and
`test_a_button_its_container_sizes_is_not_the_plain_one` fails if a
stylesheet adds another without naming it. Measured after the fix: the
rail is left-aligned at 38.5px a row, the stepper's arrows are 30px,
and the Open menu's items are left-aligned at 33.5px. Every heading
was also swept: "LMS export" is now 15px at 600, and Settings'
headings sit 5px higher, under the shorter buttons. Build is 32px and
keeps its split corners. There were no console errors. The full suite
passed (2272).

47.4 to 47.6 are not built: they wait on his answers (roadmap 34).

### 47.8 His answers (2026-12-15)

He was shown the options at real size, in both themes.

- **Fills: `--surface-3`.** A borderless control is filled with
  `--surface-3`. Inside a grey box, a control takes the panel's colour
  instead, so it still stands apart from the box.
- **Seating's smallest names: a 10px floor.** The pen's second line
  is the first line's size less 3px, as now, but never under 10px.
  That is Apple's smallest size for the Mac. With an 11px floor, a
  long name was cut short ("Bartholome...").
- **Text fields: still open.** He asked how Google manages without
  outlines. The answer is that it doesn't. Material 3 has two text
  fields, and both carry a mark:
  - a filled one, with a line along its bottom;
  - an outlined one, which Google suggests where many fields sit
    together, because it is the quieter of the two.

**Found while answering.** The pen picture showed the surname on top.
That is Demo's roster, not a change in the rule. Seating puts the first
name on top when the roster stores first and last apart, and all 31 of
MAT 106's students are stored that way. Demo's eight are stored only as
"Alder, Nora", so the fallback cuts at the first space and the surname
lands on top.

### 47.9 Text fields: an outline at 3:1 (agreed 2026-12-15: C)

He chose C. Of the four options shown, it is the one that keeps the
shape (8px corners on every control).

**The rule.** A text field keeps a 1px outline in a new grey,
`--field-line`. That grey is 3:1 against the panel in each theme:
`oklch(0.665 0.012 260)` in light and `oklch(0.535 0.012 260)` in
dark. The outline turns to the accent while the field is being typed
in, as now.

**Why only text fields.** Everything else loses its outline: buttons,
dropdowns, the stepper, the date and the boxes. A field is the one
control with nothing else to show it is there when it is empty, so
it is the one place a border is a signal and not a frame. Google's
outlined text field is the same choice.

**Fills: `--surface-3`.** A borderless control is filled with
`--surface-3` (47.8). Inside a grey box it takes the panel's colour
instead.

### 47.10 Demo is made the way an instructor makes a course (his rule, 2026-12-15)

His words: "demo should be storing everything, including names, the
same way an instructor would in a real use case."

**What was wrong.** `tools/demo_rescan.py` wrote Demo's files by hand:
- `course.toml` as a string;
- a roster with four keys (`name`, `sid`, `email`, `section`), and
  no `first` or `last`;
- the name "Alder, Nora" into the record.

A real course is made differently:
- `course init` makes it, and also writes `availability.toml`;
- Settings saves its details;
- a class list is imported (`roster import`), which stores `first`,
  `last` and `skills`;
- a build records `student.display` ("Nora Alder").

So Seating, finding no `first` or `last`, cut "Alder, Nora" at the
first space and put the surname on top. Every real course puts the
first name there.

**The rule.** The builder does what an instructor does:
- `course init`;
- `save_identity`, as Settings does;
- an invented class list, written in the shape of the registrar's
  export, and imported with `checkit-printit roster import`;
- the record holds what a build would write.

Nothing an instructor's tool writes is written by hand. The existing
Demo was brought up to date the same way an instructor would: the
class list imported into it (a merge, which keeps everything else),
and the `availability.toml` that `course init` writes.

### 47.11 Built: the flat look, the floor, Demo (2026-12-15)

**Two tokens.** `--control` is `--surface-3`, the fill of every
control; `--control-hover` is one step past it (the old `--line`
grey), the fill under the mouse. Both are defined once, on the root,
and each theme's own greys come through. `--field-line` is the 3:1
grey of 47.9.

**Controls.** Every button, icon button, dropdown, stepper, chip,
`?`, run chip, toggle and the pull button is a fill with a
transparent 1px edge. The edge stays, transparent, so that what
signals with a border still has one to colour: Rebuild's amber, a
tile's chosen state, a result's verdict, the dashed card that needs
text. Hover changes the fill, not the edge. Inside the grey Import
box the dropdown is the panel's colour (47.8); that rule sits before
the dropdown's hover rule, which has the same weight and must win.

**Boxes.** The card, the table frame (`.scroller`), the panel, the
skill list, the form preview's ground and cards and header, the
email tabs' box, a scan job, the review rows, the LMS file, the
Import box, an empty state's command, the plain banner (now a light
fill; its warning and waiting kinds keep their coloured edge), and
the chosen email tab. Each is told from the page by its fill.

**What keeps a grey border, and why.** The test that holds this
(`test_no_thin_border_but_the_kept_ones`) names each one:
- text fields, at 3:1 (47.9);
- what floats over the page (the confirm box, Print's floating
  panel, the peek): in the dark theme a shadow does not show;
- pictures: scanned pages are white, and so is the light panel; and
  Seating's room, drawn in a colour he picks, whose light default is
  near-white on a near-white page;
- dashed signals: drop here, nothing here yet, and a left-out
  skill's chip, which copies the tile by shape rather than colour;
- what is drawn by its border: the spinner and the verdict badge.

Seating's floating panels draw with their own `--isle-line` and are
unchanged. Lines that divide (table rows, section rules, the rail's
edge) are unchanged.

**The floor.** `NAME_SECOND_SMALLEST = 10` in `seating.js`; the pen's
second line is `max(10, min(13, size - 3))`. The two dead sizes in
`seating.css` (12px and 9px, always overridden by `fillCard`) are
gone.

**Demo.** `tools/demo_rescan.py` does 47.10, and
`tests/test_demo_builder.py` holds it: the names come in through
`roster import`, the course through `course init`, and the record
holds `student.display`.

**Checked.** Each new test was watched failing on the old sheet, and
each kept-list entry was break-checked by removing it. Every tab of
Demo was looked at in both themes, the rail included. A real mouse
over a button and over the Import dropdown changed their fills; a
real click in an empty text field turned its outline to the accent.
No console errors.

## 48. Seating, read from across a room (2026-12-15)

He looked at Seating after the flat look and asked for six things.
Each was measured on Demo before anything was decided.

### 48.1 Names on a card: semibold

His words: since the names are meant to be projected, "they should
be some sort of semibold". Measured: the first line is 700 (bold) and
the second, the surname, is 400 in the faint grey -- on a projector,
the thin one. **The surname is 600; the first name stays 700.** Built
first with both at 600, he answered: "don't change the big name. I
liked it bold like it was." So the line that was thin is semibold and
the line that read well is untouched.

46.3 left the room's type to itself, as a picture; this is his rule
for that picture, written into Seating's sheet.

### 48.2 The mode bar: 13px, 600

He asked whether its words were under our smallest size and lighter
than before. Measured: 11px, and every mode but the chosen one 400
(`.ibtn` resets its font to the page's). Neither has changed in
weeks; what changed is that every other button in the app became 13px
at 600 (47.1, 46.3), so the bar is now the one small, thin thing on
screen. A mode is a button: **13px (`--t-md`) and 600, every mode.**
The chosen one is told by its fill, as it is now.

### 48.3 The `...` button: centred

Measured: its dots sit 2px above the button's centre. The round
button is `display: block`, so its icon rides the baseline of a 24px
line, as a letter would. **`display: grid; place-items: center`** on
the round button, which also centres the `+` it holds in other modes.

### 48.4 A dropped card slides from where it was let go

His words: it "should flow from the let go position, not from where
the student used to be". The cause: on release the ghost is removed,
and the tween (`flipPeople`) then reads each card's starting place from
the real card -- which never left its old chair. A card dragged from
the unseated column had no starting place at all, and appeared.
**The ghost's box at release is the dragged student's starting place.**
The person displaced by the drop still slides from the chair they are
leaving. A click-then-click move is unchanged: there is no ghost, and
the old chair is where the eye was.

### 48.5 Icons: one size in every corner, one way of drawing

Measured, every icon in Seating: each is drawn on a 24-unit grid with
a 1.7 stroke, so its line on screen is set by the size it is drawn at.
- **Save was 17px.** The 22px size, set so an icon balances the text
  beside it, was written for the top-right and bottom-left panels and
  not the top-left, where Save sits beside "820". So the floppy was
  smaller and its line thinner (1.2px against 1.56px). **One rule sizes
  an icon in any corner panel.**
- **The fullscreen corners and the floppy are square-cornered**, and
  the corners run to the very edge of the box. Their neighbours (the
  card, the bubble, the camera) have rounded corners and sit inside.
  **Both are redrawn with rounded corners**: fullscreen and its
  "leave" twin inset to the box the others use, and the floppy (and
  its Save-all twin) as a rounded body with a cut corner.
- **`-` and `+` beside the fullscreen icon are text**, and their lines
  are thinner than an icon's. **They become icons**, in the same stroke.

### 48.6 Built (2026-12-15)

All five, as written above, in `seating.css`, `seating.js` and
`index.html`. The round button's typed `+` in Groups and Seats became
the same plus icon as the zoom island's, for the reason 48.5 gives;
its glyph-only declarations (a 24px size, a 500 weight) went with it.
The short window's 10px for the mode bar went too.

**Measured after, on Demo** (a table added and Nora dragged in, then
dropped unsaved by a reload):
- names 700 over 600, in the room and in the column;
- the mode bar 13px at 600 on every mode, and in a 600px-tall window
  every word inside its 44px button and clear of its icon;
- the `...` button's dots, and Groups' plus, 0px from centre;
- Save, zoom out, zoom in, fullscreen and the top-right icons all 22px
  with a 1.56px line;
- a drag from chair A to C: first frame (630, 525), exactly where the
  ghost was let go, where before it was (317, 281), chair A. A drag in
  from the column: first frame at the ghost, where before the card
  appeared with no slide.

Six tests, each watched failing on the old code
(`test_a_name_on_a_card_is_semibold`, `test_the_mode_bar_reads_as_buttons`,
`test_the_round_button_centres_what_it_holds`,
`test_an_icon_in_any_corner_is_one_size`,
`test_seating_icons_are_drawn_one_way`,
`test_a_dropped_card_starts_where_it_was_let_go`).

**Seen and not changed**: a scroll of the whole window on choosing a
mode. Withdrawn in 48.10: it was the browser tool, not the app.

### 48.7 The bar's icons: 22px (agreed 2026-12-15)

Measured: 19px, a 1.35px line, the smallest and thinnest icons in
Seating, sized when the words under them were 11px. Shown at 19 and
22 beside 13px semibold words, he chose 22: **the bar's icons are the
corner icons' size**, 22px (19px in a short window, as the corners'
are), and so the same 1.56px line.

### 48.8 The first name has a ceiling (his ask, 2026-12-15)

His words: cap the first name "around the size of what a 6-7
character name currently is", so a name like "Lil" is not huge beside
the average. Measured with the app's own `nameSize` on invented names:
six and seven letters land between 20 and 32 by letter width, and in
the middle at **26** (Nathan, Gideon, Juliana, Harriet). Three- and
four-letter names took 32. **The sizes start at 26**: 32 and 29 are
taken off the list, so a short name takes 26 and a long one still
shrinks as it did.

### 48.9 One grey for a control at rest (his observation, 2026-12-15)

He saw the bar's words and icons darker than the sidebar's, and the
`...` menu's words much brighter than both. Measured, dark theme:
- the sidebar's words and icons, at rest: 0.855 (`--ink-2`);
- Seating's island buttons (the bar, the corners, 820/830, the zoom
  readout) and the furniture menu's tiles: 0.700 (`--isle-dim`),
  which is the app's caption grey, not a control's;
- the `...` menu's words 0.955 (`--isle-ink`), its icons 0.700.

**The rule, the sidebar's:** a control at rest, its word and its
icon, is `--ink-2`'s grey; under the pointer or chosen, full ink.
The islands are dark in both themes and carry the dark theme's own
greys, so the island gets `--isle-ink-2`, the dark `--ink-2`, and a
test holds the two equal. `--isle-dim` stays for what is read rather
than pressed: counts, captions, hints.

### 48.10 The scroll was the browser tool's (withdrawn 2026-12-15)

48.6 reported that choosing a mode scrolled the window 46px. He could
not see it. Clicked by position instead of by reference, Groups
changed mode and the window did not move. The browser tool scrolls a
button into view before a click by reference, and the bar sits at the
window's bottom edge. What is real underneath: on Seating the main
area is 46px taller than the window, which is why the tool could
scroll at all; a wheel over the sidebar likely can too. A roadmap
item, smaller than the one it replaces.

### 48.11 Built: 48.7-48.9 (2026-12-15)

Measured after, on Demo, dark theme, the pointer on empty canvas:
- the bar's icons 22px, its words and icons 0.855;
- the corner buttons and the zoom readout 0.855; a chosen switch keeps
  its dark ink on the green;
- the `...` menu's words and icons both 0.855;
- the sidebar 0.855;
- under the pointer, a mode's word 0.955;
- `nameSize`: "Lil" 26 (was 32), "Nathan" 26, "Matthew" 20.

Three tests, each watched failing on the code before:
`test_the_bars_icons_are_the_corners_size`,
`test_a_first_name_is_at_most_26px`,
`test_a_control_at_rest_is_the_sidebars_grey` (which also holds
`--isle-ink-2` equal to the dark `--ink-2`).

### 48.12 The page ends at the window's edge (2026-12-15)

What 48.10 found under the withdrawn scroll: `sizeSeating` stopped
the room 14px above the window's bottom, and the page's own 60px of
bottom padding sat under that, so the page was 46px taller than the
window (995 against 949 on Demo). **The gap is one number**: the page's
bottom padding is 14px while Seating shows (`main:has(...)` in
`seating.css`), and `sizeSeating` reads it rather than carrying its own
14. Measured after on Demo: 949 against 949, the room 14px off the
bottom as before, other tabs still 60px.

## 49. The send panel's fields in pills (agreed 2026-12-15)

**His word**, to "pills in the send panel too?": "yes". 35.5 left the
send panel without them and `fieldChips` taking a host so they could
go there.

1. **"This email" takes the email card's layout**: the pills on the
   left, grouped and worded as on Settings, Subject and Body on the
   right. The same `.mailcard`, the same `fieldChips`, fed by the
   `/api/email/template` the panel already fetches. **No tabs**: the
   panel's preview is its own section below, "As it arrives".
2. **A pill writes its tag at the cursor** in whichever of Subject and
   Body was last in use, Body if neither, the date's formats as on
   Settings. **One function puts a tag into a box**, `insertTag(input,
   tag)`, taken out of Settings' `insertField`; each place then does its
   own follow-up (Settings marks itself unsaved, the send panel redraws
   what arrives).
3. Include ? marks stays under Body.

**Not changed**: what a send does; edits here are for this send only.

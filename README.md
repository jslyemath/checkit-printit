# checkit-printit

Prints a class set of [CheckIt](https://github.com/jslyemath/checkit) skill
checkpoints. Give it a bank, a roster, and a seating chart. You get a PDF where
each student has their own version of the skills they picked, ordered to match
the room so neighbours never share a paper, with answer keys at the back.

CheckIt's built-in assessment builder makes one anonymous quiz. This makes a
stack of paper for a room full of students.

## Install

Neither package is on PyPI, so both come from GitHub. One command gets both:

```bash
pipx install git+https://github.com/jslyemath/checkit-printit
```

`pipx` puts the tool in its own environment and makes `checkit-printit` a
command you can type anywhere. It asks you to run `pipx ensurepath` once, the
first time you use it, and then never again. Plain `pip install` works too, but
you have to be inside the environment you installed into every time you run it.

The name `checkit-dashboard` does exist on PyPI, but it belongs to the upstream
project and is different code, so this package names the fork's wheel by URL
rather than by name. That is why it installs from GitHub and not from PyPI.

### LaTeX

You also need `pdflatex`: TeX Live, MiKTeX, or MacTeX. That is a much larger
install than this tool, and it is the only hard requirement here.

**You can skip it.** `checkit-printit build --no-compile` writes a folder that
compiles anywhere -- upload it to Overleaf and press the button. Nothing about
the output depends on having TeX locally; only the convenience of getting a PDF
without leaving the terminal.

## A first run

Set up a folder for one quiz:

```bash
checkit-printit init ~/quizzes/2026-09-15 -b ~/Projects/mat-106-checkit
```

```
created ~/quizzes/2026-09-15/
  publication.toml
  roster.toml
  seating.toml

Next: fill in the roster and seating, then
  cd ~/quizzes/2026-09-15 && checkit-printit build --preview
```

The three files arrive with commented examples in them. Fill them in, then look
before you print:

```bash
checkit-printit build --preview
```

```
bank    /home/slye/Projects/mat-106-checkit
theme   /home/slye/Projects/mat-106-checkit/printit/printit.sty
out     /home/slye/CheckItPrintIt/MAT 106/Skill Checkpoint 2026-09-15

  students 24
  extras   6
  skills   4: W1, W1-E, N3, D2
  versions 8 distinct
  key pages 30
  seeds
    A  W1     v414
    A  N3     v407
    B  W1     v417
    B  N3     v433
```

Preview also reports the problems worth knowing about before you waste toner:
neighbours who ended up with the same version, students missing from the seating
chart, and template fields the generator never sets. When it reads right, drop
the flag:

```bash
checkit-printit build
```

That writes the folder and runs `pdflatex`.

## The three files

### `publication.toml` — this run

Where the bank is, what the header says, whether to print keys.

```toml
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
names      = true   # false prints a ruled blank instead of each name

[selection]
# Absent means the whole class. Present means these students only,
# matched on id, alternate id or email -- and present-but-empty is a
# mistake the build refuses rather than reading as "everybody".
only_students = ["806001234"]
```

Commented-out sections handle the rest: pinning a version to a known seed for an
exact reprint, choosing which variant of an outcome to ask for, the three skill
selection modes, and spare copies.

### `roster.toml` — who exists, and what they chose

```toml
[[student]]
name    = "Ada Lovelace"
section = "800"
skills  = ["W1", "N3"]
```

A `[selection]` table in `publication.toml` adjusts these choices, and its three
settings stack:

```toml
[selection]
simply_print         = []   # everyone gets exactly these; choices ignored
default_when_missing = []   # for students who chose nothing
append_for_everyone  = []   # added on top of whatever each student chose
```

Already keeping this in a spreadsheet? Import it once:

```bash
checkit-printit import "Control Center.csv" -o roster.toml
```

The import runs one way only. Read what it produced and fix anything it got
wrong, and after that nothing depends on a column staying where it is.

### `seating.toml` — where they sit

```toml
versions = ["A", "B"]

[[group]]
seats = ["Ada Lovelace", "Alan Turing", "Grace Hopper", "Katherine Johnson"]
```

One `[[group]]` per table. Versions alternate along each group so immediate
neighbours differ, and the pattern restarts at each table, since two tables
aren't adjacent. Papers print in this order, so the stack comes out matching the
room.

A seat can pin its version:

```toml
seats = [{name = "Ada Lovelace", version = "B"}, "Alan Turing"]
```

Everything else alternates around the pin. If a pin puts two neighbours on the
same version, you get a warning rather than an error, since you probably had a
reason.

## Flags

| | |
|---|---|
| `--preview` | report what would be printed, write nothing |
| `--no-compile` | write the folder, skip `pdflatex` |
| `--seed N` | reproduce an earlier run's version choices |
| `--replay DIR` | reprint a finished run exactly, from the manifest in its folder |
| `-o DIR` | write somewhere other than the default folder |
| `-p FILE` | use a publication file other than `publication.toml` |
| `--no-print-ids` | do not print each student's id on their paper |
| `--no-writein-ids` | no grid to write an id in, on papers without one printed |
| `--no-codes` | leave the scanning code out of the footer |
| `--no-record` | do not note this run in the course's print record |
| `--only KEY` | print for these students only. Repeatable |
| `--replace` | build into a folder that already holds a different run |
| `--rebuilt` | recover a lost page index, and mark the run as rebuilt |
| `--keys-per-page N` | keys to a page in the keys PDF: 1, 2 or 4. Overrides `[print] keys_per_page` |
| `--open FILE` | open `students` or `keys` in this computer's PDF app once built. Repeatable |

Beside `main.pdf`, a build writes the papers and the keys as
PDFs of their own, named after the run: `<run> papers.pdf` and
`<run> keys.pdf`. `main.pdf` is unchanged. `checkit-printit split DIR`
makes the two from a run already built, at any `--keys-per-page`.

Each of `--no-print-ids`, `--no-writein-ids`, `--no-codes` and
`--no-record` has an on-form too — `--print-ids`, `--writein-ids`,
`--codes`, `--record` — for forcing one back on when the publication
turns it off. `-o` and `-p` are also spelled `--out` and `--publication`, and
`--no-compile` is `--compile`'s other half.

The id and code flags override the publication for one build and
do not rewrite it; `[print] print_ids`, `writein_ids` and `codes` set
the default. All are **on** unless something says otherwise, so a job
file written before they existed still prints what it always did; an
older file's single `ids` sets both id switches.

`--no-record` is for a throwaway build. It also leaves the scanning
code off the page: the code is a key into the print record, and there
would be nothing to look it up in.

`--only` takes a student id, alternate id or email address, and can be
given more than once. It decides **who** is in the run, and nothing
about what they get -- a run for one student still reads that
student's own skill choices, or whatever `[overrides]` names for them.
That is why it is not a fourth selection mode: printing one student a
list you type is an override plus `--only`, not a new way of choosing
skills.

A key that matches nobody is reported and the build goes on, so a
stale address does not cost you the paper you meant to print. The
report says which kind of miss it was, because the two have different
fixes:

```
  students 1   (this run is for 1 of 42; the rest of the class is not in it)
  WARNING  nothing printed for 806001234 -- dropped
  WARNING  nothing printed for old@x.edu -- not in the roster
```

A run where *no* key matches is refused rather than built empty, and
the refusal says which it was -- dropped, not in the roster, or no
student named at all.

## One folder, one run

The output folder is named `{title} {date}`, and that name *is* the
run's identity. Build a second job without changing the title or the
date and it lands on the first one's folder, which would rewrite
`main.pages` -- the only record of which printed page belonged to
whom -- and delete the first run's rows. The run number survives,
because the folder already had one, so papers already handed out go
on resolving: to the new index, confidently and wrongly.

So a build whose papers differ from the ones the record says that
folder produced is refused:

```
.../Skill Checkpoint 2026-10-26 already holds a different run:
86 paper(s) for 43 student(s), against 3 for 1 here. Building would
erase it, losing the only record of who held 86 printed paper(s).
Change the title or the date to give this run its own folder, or
replace that run on purpose.
```

Rebuilding the *same* run is not refused -- after a failed compile,
or to pick up a theme change. `--replace` is the way through on
purpose, and `--replay` is exempt, because reprinting a finished run
into its own folder is the one case where replacing what is there is
the whole point.

### Recovering an index that was lost

If it has already happened, `--rebuilt` builds into the folder again
and marks the run. Who held which page comes back exactly: the page
order is the seating chart, the roster and each student's skills, and
students are laid out before extras and keys, so nothing after them
can shift their page numbers.

The **seeds do not come back**. They lived in the manifest the
overwriting build replaced, and a rebuild draws fresh ones. That is
what the mark is for: the run is recorded as rebuilt, and anything
that would otherwise print a seed from it says that the seed printed
is not known.

Check the page count afterwards. If a paper now runs to two pages
where it did not before, the mapping has drifted and the rebuild is
not usable.

## Scan in colour

The reading looks for **coloured** ink. The printed box, the printed
question and a pencil mark are grey whatever their darkness; a pen
is not, and that difference is the whole of how a check is told from
the box it sits in.

A greyscale scan has nothing in it to find, and every page will come
back empty. 200dpi or better, in colour.

## Marks for scanning, and how to turn them off

A run printed through `build` carries two things a scanner uses:

* a **QR code** in the footer, 9mm, saying which run and which page;
* a `main.pages` file beside the PDF, mapping each page to the
  student, skill and version that landed on it, and giving the
  position of the grading box, the id field and the name.

Between them a marked paper can be matched back to its student
without anybody reading the page, which is what lets a shuffled,
double-sided, partly blank stack of scans be sorted automatically.

**A document you wrote by hand gets none of this, and pays nothing
for it.** The whole mechanism is switched on by `\setrunid`, which
only `build` writes. Without it no file is opened, no code is drawn,
and the compile is faster than it would have been before any of this
existed.

To leave the code off a run `build` made:

```latex
\usepackage[noqrcode]{printit}
```

An option the theme does not know stops the compile, so a misspelling
is found at once rather than on the printed page.

Each paper says for itself what its header shows, the same way for
all three:

| | a value | `Blank` (any case) | empty, or never called |
|---|---|---|---|
| `\setname` | printed | a line to write on | no "Name:" at all |
| `\setsect` | MAT 106-820 | two rows: MAT 106 • Section: ____; one row: MAT 106 | MAT 106 |
| `\setsid` | printed | a grid to write it in | no id field |

A paper with an id field gets a second header row on its first sheet
of each skill: "ID:" under the name, term and instructor under the
course. Every other sheet has one row.

## How a skill becomes a page

Most skills need nothing. The outcome's `template.xml` renders through CheckIt's
`latex.xsl`, the same source the website uses, and that is the page.

When a layout can't be said in SpaTeXt (true/false rows, blanks in a second
column, a figure with the answer marked on it) put a `textemplate.tex` beside the
generator. It's a LaTeX template using `\VAR{key}` for the generator's data, and
it wins over the SpaTeXt route for that outcome.

Either way you end up with a skill file written in the theme's commands, so a
generated skill and a hand-written one are interchangeable and one document can
hold both.

## The output folder

Builds land in `~/CheckItPrintIt/<course>/<title>/`, or wherever `-o` says. Set
`CHECKIT_PRINTIT_HOME` to move the root.

```
main.tex                 the assembled document
main.pdf                 and what it compiled to
main.pages               what landed on each page, written by TeX
manifest.toml            what this run drew, so it can be reprinted exactly
printit.sty              the theme
Skill Descriptions.tex   generated from bank.xml
W1/W1 v451.tex           one file per skill per version
assets/                  figures
```

`main.pages` is the one a scanner needs. A skill can run to two
sheets, so which page a paper landed on is not known until TeX has
broken the pages -- TeX writes it as it ships them. Keep it with the
PDF.

Everything the document needs is in there. `pdflatex main.tex` builds it with no
tool, no bank, and no `TEXINPUTS`, which means you can archive it, audit it, or
fix a typo by hand the night before a quiz. It's a local record, not repository
content, so don't commit it.

## The theme

`printit.sty` decides how the pages look, and it works on its own: you can write
skills as plain `.tex` files against it with no CheckIt involved, which is how
one of the two courses using it works today. So this tool targets the theme's
commands instead of replacing them.

It lives in your bank, at `printit/printit.sty`, and it is yours to edit. The
first `build` puts the default there, or you can do it yourself:

```bash
checkit-printit install -b path/to/bank
```

That one file decides two things: how these handouts look, and how the CheckIt
viewer's Assessment tab exports LaTeX. Edit it, run `checkit generate`, and both
change together.

Installing also adds a line to the bank's `bank.xml`:

```xml
<latex-support>
    <file path="printit/printit.sty" role="theme"/>
</latex-support>
```

CheckIt publishes LaTeX files a bank declares there. It has no idea this tool
exists -- a constant in CheckIt naming `printit.sty` would be a hook for
something that may never be installed -- so writing the declaration is this
tool's job.

A bank without one still prints -- it falls back to the copy shipped inside this
package, and the Assessment tab falls back to CheckIt's plain template.

The file used to sit at the bank root as `skillcheckpoints.sty`. A bank still
arranged that way stops with move instructions rather than quietly reverting to
the default.

## Where versions come from

Seeds at or above `BUNDLE_UNTIL` (400) in the bank's `seeds.json`.

Those seeds are pregenerated, so a printed sheet can be traced back from its
seed, and they're published nowhere: `checkit viewer` copies `assets/` into
`docs/` and leaves `seeds.json` behind. Seeds 50 to 399 are off limits for
printing because `derived.json` publishes them together with their answers, so a
quiz drawn from that range is a quiz whose answers are one fetch away.

If you need more versions than the bank has, raise `--amount` when generating.

## Status

Early, but the whole path works: bank and roster in, compiled PDF out, with
seating, keys, extras, selection modes, variants, and pinned seeds.

Still to come: Google Forms, print tracking, and a seating GUI. Design notes live
in `DESIGN.md`.

## Development

```bash
pip install -e ".[test]" && pytest
```

The tests build a real CheckIt bank on disk and print from it, rather than
mocking one. One test copies the finished output folder somewhere unrelated and
compiles it there, which is the only honest check of the self-contained promise
above; it skips itself if `pdflatex` is missing.

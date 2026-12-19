"use strict";

// The browser holds edits until Save. Deliberate: `roster import` already
// shows a merge before it lands, and a table that rewrote roster.toml on every
// keystroke would remove the one moment a bad edit is catchable.

const TOKEN = window.PRINTIT_TOKEN;

/* `short` is what the tab is called when the window is narrow. Shorter
   labels rather than a menu or a scrolling strip: at 515px the full set
   wraps to two rows and costs about 35 vertical pixels, and both of the
   usual fixes hide tabs behind a gesture. Nothing here is hidden; the
   words just get smaller. */
const VIEWS = [
  // No Overview. It was eight identical boxes in which the largest word
  // on screen was "yes" -- a dashboard for a tool nobody opens to read
  // statistics. Its counts belong beside the thing they count, and
  // anything actually wrong belongs on the rail and at the top of the
  // page that owns it.
  { id: "roster", label: "Roster", short: "Roster", icon: "roster" },
  { id: "form", label: "Update form", short: "Form", icon: "form" },
  { id: "print", label: "Print job", short: "Print", icon: "print" },
  /* "Prior assessments", not "Runs". A run is what the code calls a
     print job and what the record keys on, and the instructor does
     not call them that -- he calls them assessments, by title and
     date. `short` is what the rail shows when it folds, and the rail
     has room for one word. The id stays `runs`: it is in the URL
     fragment, in `localStorage`, and in every test. */
  { id: "runs", label: "Prior assessments", short: "Prior",
    icon: "record" },
  { id: "scans", label: "Scans", short: "Scans", icon: "scan" },
  { id: "progress", label: "Progress", short: "Progress",
    icon: "grid" },
  { id: "seating", label: "Seating", short: "Seats", icon: "seating" },
  { id: "setup", label: "Settings", short: "Settings", icon: "setup",
    foot: true },
  // No Cold call tab. It is Seating's Up Next mode: the chart is
  // already on the projector, so picking somebody should light a chair
  // rather than replace the screen with a list of names.
];

// One definition per column, used to build the header AND the cells. They
// used to be two lists that could drift, and did: a rule hid the SID cell on
// a narrow window but not its heading, so every column after it read one
// place to the left.
// `min` and `max` are the column's width in pixels. Content decides the width
// between them: an <input> reports its own default width (about twenty
// characters) whatever it contains, so a column of short values comes out as
// wide as a column of long emails unless the values are measured.
// Minimums measured against the real MAT 106 roster rather than guessed: the
// longest name there is 22 characters (~167px in this font) and the longest
// address 19. A minimum below that clips the common case, which is what the
// first pass did -- it was set from a two-row scratch roster whose longest
// name was "Test Student".
// `sortKeys` lets one column offer more than one order. Name offers surname
// and given name, because the roster holds a single full name -- splitting it
// into two editable columns would put a guessed surname in the file beside
// the name that actually prints, and the two could then disagree. The server
// derives the keys; nothing is stored. See `_sort_names`.
/* ---- sorting a table ---------------------------------------------------
 *
 * One `makeSorter` per table. It owns that table's stack of sort keys,
 * draws its header, and orders its rows; it knows nothing about what
 * the rows are.
 *
 * This was the Roster's, welded to the `COLUMNS` global and calling
 * `renderRoster()` by name from four places. Scans wants the same
 * behaviour over a different shape of row, and the way to get that is
 * not a second copy: two sort implementations drift, and the one
 * nobody is looking at is the one that drifts.
 *
 * A column is a plain object. What this reads off it:
 *
 *   key            its field, and its sort key unless `sortKeys` says more
 *   label          the heading
 *   sortable       `false` for a column with no sort button
 *   sortKeys       `[[key, note], ...]` for a column with more than one
 *                  order -- Name cycles surname and given name
 *   value(row)     the text to sort on, when it is not `row[key]`
 *   absent(row)    truthy for a row with no value for this key; those
 *                  sort last whichever way the column points
 *   pin            "left" or "right", added to the `th` as a class
 *   cls            any other class for the `th`
 *   resetHere      put the "back to the default order" button in this `th`
 *   headExtra(th)  a control this column wants in its own heading
 */

// Index 0 is primary. Four is plenty; beyond that nobody can predict
// the result, and an unbounded stack would quietly keep a key you set
// minutes ago and have forgotten.
const SORT_DEPTH = 4;

function makeSorter({ columns, defaults, redraw, resetTitle }) {
  // Sorts stack, the way a spreadsheet's do: the most recent click is
  // the primary key and the ones before it survive as tiebreakers.
  // Sorting by surname and then by section gives 820 A-Z, then 830 A-Z.
  let sorts = defaults.map(s => ({ ...s }));

  function cycleOf(column) {
    /* Every (key, direction) this heading steps through, in order. */
    const keys = column.sortKeys || [[column.key, null]];
    const out = [];
    for (const [key, note] of keys) out.push([key, false, note], [key, true, note]);
    return out;
  }

  function columnOwning(key) {
    return columns.find(c => c.key === key)
      || columns.find(c => (c.sortKeys || []).some(([k]) => k === key));
  }

  function rankOf(key) {
    const at = sorts.findIndex(s => s.key === key);
    return at < 0 ? null : at + 1;
  }

  function isDefault() {
    return sorts.length === defaults.length
      && sorts.every((s, i) => s.key === defaults[i].key
                            && s.desc === defaults[i].desc);
  }

  function by(column) {
    const cycle = cycleOf(column);
    const primary = sorts[0];
    const isPrimary = primary && cycle.some(([k]) => k === primary.key);

    let key, desc;
    if (isPrimary) {
      // Already the primary key, so step this heading's own cycle:
      // ascending, descending, and for Name on to the given-name order.
      const at = cycle.findIndex(([k, d]) => k === primary.key && d === primary.desc);
      [key, desc] = cycle[(at + 1) % cycle.length];
    } else {
      // A new primary. Everything already in the stack drops one place
      // and keeps working as a tiebreaker.
      [key, desc] = cycle[0];
    }

    // One entry per key: re-sorting by section must not leave an older
    // section entry further down, where it would do nothing but take
    // up a slot.
    const owned = new Set(cycle.map(([k]) => k));
    sorts = [{ key, desc },
             ...sorts.filter(s => !owned.has(s.key))].slice(0, SORT_DEPTH);
    redraw();
  }

  function clear() {
    sorts = defaults.map(s => ({ ...s }));
    redraw();
  }

  function valueOf(key, column, row) {
    // `key` may be a derived one the column offers (sort_last,
    // sort_first) rather than the field the column displays.
    if (key !== column.key && key in row) return String(row[key]).toLowerCase();
    const raw = column.value ? column.value(row) : (row[column.key] || "");
    return String(raw).toLowerCase();
  }

  function apply(rows) {
    if (!sorts.length) return rows;
    const keys = sorts
      .map(s => ({ ...s, column: columnOwning(s.key) }))
      .filter(s => s.column);
    if (!keys.length) return rows;
    return [...rows].sort((a, b) => {
      for (const { key, desc, column } of keys) {
        // A row with nothing to compare goes last, whichever way the
        // column is pointing. Sorting Scans by confidence puts the
        // least certain readings at the top, and a paper that never
        // arrived has no reading at all -- it is not the most
        // doubtful one, it is not one of them. Flipping to ascending
        // must not drag the whole absent block to the front either,
        // so this is decided before `desc` is applied.
        if (column.absent) {
          const gone = column.absent(a) - column.absent(b);
          if (gone) return gone;
        }
        const cmp = valueOf(key, column, a).localeCompare(
          valueOf(key, column, b), undefined, { numeric: true });
        if (cmp) return desc ? -cmp : cmp;
      }
      return 0;
    });
  }

  function header(row) {
    row.textContent = "";
    for (const column of columns) {
      const th = document.createElement("th");
      if (pinOf(column)) th.classList.add("pin" + pinOf(column));
      if (column.edge) th.classList.add("pinedge");
      // Split: a column may carry several classes ("ro seedcell"), and
      // `classList.add` throws on a token with a space in it.
      if (column.cls) th.classList.add(...column.cls.split(/\s+/).filter(Boolean));

      if (column.resetHere) {
        // The reset lives over the column it belongs beside rather
        // than in a toolbar next to controls it has nothing to do
        // with. Right-aligned so it does not read as a heading for
        // whatever is beneath it.
        th.classList.add("actions-head");
        const reset = document.createElement("button");
        // `tiny`, matching the name-format switch in the Name heading:
        // two controls in the same header row, so the same size.
        reset.className = "iconbtn tiny undo";
        reset.id = "reset-sort";
        reset.appendChild(icon("reset"));
        reset.title = resetTitle || "Back to the default order.";
        reset.setAttribute("aria-label", reset.title);
        reset.hidden = isDefault();
        reset.onclick = clear;
        th.appendChild(reset);
      }
      if (column.headExtra) column.headExtra(th);

      if (column.sortable === false) {
        // Still a heading. The Roster's one unsortable column is the
        // actions strip, whose label is empty, so nothing noticed
        // until Scans gave two unsortable columns real names and got
        // two blank headings.
        if (column.label) {
          const plain = document.createElement("span");
          plain.className = "nosort";
          plain.textContent = column.label;
          th.appendChild(plain);
        }
        row.appendChild(th);
        continue;
      }

      const cycle = cycleOf(column);
      const entry = sorts.find(s => cycle.some(([k]) => k === s.key));
      const note = entry && (cycle.find(([k]) => k === entry.key) || [])[2];
      const rank = entry ? rankOf(entry.key) : null;

      const b = document.createElement("button");
      b.className = "sort";
      // A column with two orders has to say which one it is on: "Name"
      // alone would not tell you whether it sorted by surname or given
      // name. The rank appears only when more than one key is in play,
      // because a lone "1" would be noise.
      //
      // The note names the key rather than being bolted on with a dot:
      // "LAST NAME" says the same thing as "NAME - LAST" in the same
      // room and without the separator this codebase keeps reaching for.
      b.textContent = (note ? note + " " + column.label.toLowerCase()
                            : column.label)
        + (entry ? (entry.desc ? " ↓" : " ↑") : "")
        + (entry && sorts.length > 1 ? " " + rank : "");
      if (entry) b.classList.add("sorted");
      if (rank === 1) b.classList.add("primary-sort");
      // Per state, not one string for all of them: the primary column
      // was being told it was a tiebreaker.
      b.title = (rank === 1 ? "Primary sort column."
               : rank ? `Tier ${rank} tiebreaker.`
               : "Sort by this column.")
        + (column.sortKeys ? " Cycles last and first name, each way." : "");
      b.onclick = () => by(column);
      th.appendChild(b);
      row.appendChild(th);
    }
  }

  return { get keys() { return sorts; }, isDefault, apply, header, clear, by };
}

/* `rank` is what survives a squeeze, lowest dropped first. It is not the
 * reading order and it is not width: it is "if only one column could be
 * on screen, which".
 *
 * The thing this gets wrong by default is that **data outranks
 * controls**, because data is what a table looks like it is for. It
 * isn't: Email and SID are reference, and dropping a student is the one
 * thing this tab does. So the actions rank above everything but the
 * name, and `pin` keeps both on screen however far you scroll sideways.
 *
 * `grow` marks the columns that may take spare width when the window is
 * wider than the table needs. A fixed-width Section stretched to 300px
 * is a worse table, not a bigger one.
 */
/* **The four name columns** (DESIGN 22): the registrar's First and Last,
 * then the name the student goes by, Pref first and Pref last.
 *
 * Each is an ordinary column -- it sorts ascending then descending like
 * Section does. The single Name column cycled through four states
 * (surname each way, then given name each way) because one column held
 * both parts; with the parts in columns of their own the cycle has
 * nothing left to do.
 *
 * A blank box is not missing data. A blank First or Last means the
 * roster only has a whole name so far -- the greyed placeholder is the
 * split guess, which is never saved. A blank Pref means the registrar's
 * name is used, and the placeholder shows which. Each column sorts by
 * what it shows, placeholder included, so a blank does not sink to the
 * end of the table. */
/* A name part's widest, every table (DESIGN 26.10). One number: the
   Roster's measured boxes read it here, and `.namepart`, on the tables
   the browser lays out, reads it as `--name-max`. */
const NAME_MAX = 140;
document.documentElement.style.setProperty("--name-max", `${NAME_MAX}px`);

const NAME_COLUMNS = {
  first: { key: "first", label: "First", edit: true, cell: editCell, min: 110, max: NAME_MAX,
           floor: 90, rank: 1, grow: true,
           value: s => s.first || s.sort_first,
           placeholder: s => s.sort_first },
  last: { key: "last", label: "Last", edit: true, cell: editCell, min: 110, max: NAME_MAX,
          floor: 90, rank: 1, grow: true,
          value: s => s.last || s.sort_last,
          placeholder: s => s.sort_last },
  pref_first: { key: "pref_first", label: "Pref first", edit: true, cell: editCell,
                min: 110, max: NAME_MAX, floor: 96, rank: 3, grow: true,
                value: s => s.pref_first || s.first || s.sort_first,
                placeholder: s => s.first || s.sort_first },
  pref_last: { key: "pref_last", label: "Pref last", edit: true, cell: editCell,
               min: 110, max: NAME_MAX, floor: 96, rank: 3, grow: true,
               value: s => s.pref_last || s.last || s.sort_last,
               placeholder: s => s.last || s.sort_last },
};

/* Put the name columns in the order the switch says, **in place**.
 *
 * In place because `COLUMNS` is one array read by the sorter, the
 * renderer and `sizeColumns` alike; a fresh array would leave the
 * sorter holding the old one. Both pairs turn round together -- Last,
 * First, Pref last, Pref first -- so the two pairs read the same way
 * (his request, 2026-11-20).
 *
 * **Both registrar columns are frozen**, whichever way round: together
 * they say which row you are on, as Name alone did. The first sticks at
 * the left edge (`pinleft`); the second sticks just past it
 * (`pinleft2`, at `--pin2`, the first's width, which `sizeColumns`
 * sets). The switch goes on the far right of the second -- the right
 * edge of the frozen pair -- which is his placement (2026-11-20). */
function orderRosterColumns() {
  const filed = filedNames("roster");
  const names = filed
    ? ["last", "first", "pref_last", "pref_first"]
    : ["first", "last", "pref_first", "pref_last"];
  for (const key of Object.keys(NAME_COLUMNS)) {
    delete NAME_COLUMNS[key].pin;
    delete NAME_COLUMNS[key].headExtra;
  }
  NAME_COLUMNS[names[0]].pin = "left";
  const second = NAME_COLUMNS[names[1]];
  // "left" for both: `makeTable` numbers frozen columns in order.
  second.pin = "left";
  // Seating's "two ways round" arrows, because that is exactly what it
  // does. Nothing else in a name heading may wear `swapby`.
  second.headExtra = (th) => nameFormatSwitch(th, "roster");
  const rest = COLUMNS.filter(c => !(c.key in NAME_COLUMNS));
  COLUMNS.splice(0, COLUMNS.length,
                 ...names.map(k => NAME_COLUMNS[k]), ...rest);
}

const COLUMNS = [
  NAME_COLUMNS.first, NAME_COLUMNS.last,
  NAME_COLUMNS.pref_first, NAME_COLUMNS.pref_last,
  { key: "section",   label: "Section",  edit: true, cell: editCell, min: 74,  max: 110,
    floor: 74, rank: 4 },
  { key: "email",     label: "Email",    edit: true, cell: editCell, min: 215, max: 360,
    floor: 150, rank: 5, grow: true },
  { key: "sid",       label: "SID",      cls: "ro",  min: 86,  max: 140,
    floor: 76, rank: 6,
    text: s => s.sid || s.alt_id || "—",
    value: s => s.sid || s.alt_id || "" },
  // Wide enough for a 30px chip plus the cell's own 8px either side,
  // or the button is clipped by `td { overflow: hidden }`.
  { key: "_actions",  label: "",         sortable: false, min: 54, max: 54,
    floor: 54, rank: 2, pin: "right", resetHere: true, cell: dropCell },
];

let students = [];
let edits = new Map();          // "index:field" -> value
/* Drops waiting for Save, as index -> the state you asked for.
 *
 * Dropping used to write the file the moment you pressed it, which made
 * it the one control on the tab that did not wait for Save -- and the
 * one with the largest consequence, since it empties a seat. It is a
 * pending change like any other now: the student moves to the Dropped
 * band, the save bar comes up, and Discard puts them back. */
let pendingDrops = new Map();

/* What the table should show, which is not always what the file says. */
function isDropped(student) {
  return pendingDrops.has(student.index)
    ? pendingDrops.get(student.index)
    : Boolean(student.dropped);
}

function pendingCount() { return edits.size + pendingDrops.size; }
// What the roster opens on: grouped by section, alphabetical by
// surname within each. That is the order an instructor reads one in.
const DEFAULT_SORT = [
  { key: "section", desc: false },
  { key: "last", desc: false },
];

/* An editable cell: the student's value in a box, saved with Save. */
function editCell(student, td, column) {
  td.classList.add("cell-" + column.key);
  const input = cellInput(student, column.key, column);
  // Clamped columns clip. The full value is a hover away rather than
  // gone, which matters most for an email.
  input.title = student[column.key] || "";
  return input;
}

/* Drop, or put back. An icon, not the word: 45 rows of "drop" is 45
   words of the same instruction, and the column it needed was wider
   than the window had to spare. Grey until you point at it, so the
   column is quiet and the accent says which row you are on. */
function dropCell(student) {
  const b = document.createElement("button");
  b.className = "iconbtn" + (isDropped(student) ? " undo" : "");
  b.appendChild(icon(isDropped(student) ? "restore" : "drop"));
  b.title = isDropped(student)
    ? "Put this student back on the roster."
    : "Drop this student. They stay on the roster, greyed out, and "
      + "print nothing.";
  b.setAttribute("aria-label", b.title);
  b.onclick = () => drop(student, !isDropped(student));
  return b;
}

/* The Roster: the first `makeTable` (DESIGN 24), and the source of most
   of it. Dropped students are their own band at the bottom, sorted
   inside itself by the same keys, and never mixed with the class. */
const rosterTable = makeTable({
  key: "roster",
  el: () => document.getElementById("roster"),
  columns: COLUMNS,
  defaults: DEFAULT_SORT,
  resetTitle: "Back to section, then surname.",
  size: true,
  bands: true,
  // First, because the header, the rows and `sizeColumns` all read
  // `COLUMNS`, and the name switch redraws through here.
  before: orderRosterColumns,
  rows: () => students.filter(s => !isDropped(s)),
  tail: () => [{ section: "Dropped", key: DROPPED_BAND,
                 rows: students.filter(s => isDropped(s)) }],
  rowClass: s => (isDropped(s) ? "dropped" : ""),
  redraw: () => renderRoster(),
});

// ------------------------------------------------------------------ api --

async function api(path, body) {
  let res;
  try {
    res = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "X-Printit-Token": TOKEN, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    /* Nothing answered at all: printit has stopped while this page was
       open. The browser's own words for that are "Failed to fetch",
       which he saw on every tab switch and could not place
       (2026-11-27) -- the Demo server had been stopped under him. Say
       what happened, and keep saying it, as for a restart. */
    staleToken("printit has stopped, so this page cannot reach it. Start it "
               + "again, then reload.");
    throw new Error("printit is not running");
  }
  /* A restarted server has a new token, and this page is holding the
     old one. Every call then fails, the page goes on showing whatever
     it last drew, and the toast saying so fades after nine seconds --
     which is how an afternoon gets spent wondering why a new button is
     missing when the answer is that the script is yesterday's.

     So this one does not fade, and it offers the fix rather than
     describing it. */
  if (res.status === 403) { staleToken(); throw new Error("reload needed"); }
  let payload;
  try { payload = await res.json(); }
  catch { throw new Error(`the server answered ${res.status} with no JSON`); }
  if (!res.ok || payload.error) throw new Error(payload.error || `HTTP ${res.status}`);
  return payload.data;
}

function staleToken(said) {
  if (document.getElementById("stale")) return;
  const bar = document.createElement("div");
  bar.id = "stale";
  bar.className = "stale";
  bar.append((said || "printit restarted, so this page is out of date — "
                      + "nothing here will save until it is reloaded.") + " ");
  const go = document.createElement("button");
  go.type = "button";
  go.className = "primary";
  go.textContent = "Reload";
  go.onclick = () => location.reload();
  bar.appendChild(go);
  document.body.appendChild(bar);
}

let toastTimer = null;
function toast(message, bad) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.classList.toggle("bad", Boolean(bad));
  el.hidden = false;
  clearTimeout(toastTimer);
  // Errors stay long enough to read; a rule saying no is the useful output.
  toastTimer = setTimeout(() => { el.hidden = true; }, bad ? 9000 : 3000);
}

/* ---- asking, and cross-tab fallout ---------------------------------
 *
 * `ask()` is the app's confirmation. `window.confirm` is browser
 * chrome and the desktop pane suppresses it, so a `<dialog>` does the
 * job instead -- it is an element on the page.
 *
 * Returns a promise for true or false, and never blocks.
 */
function askBox({ title, body, yes, no, value }) {
  /* One dialog, two questions. `value === null` is the yes/no form and
     resolves true/false; anything else shows the field and resolves to
     the text, or null if cancelled -- the same shape `window.prompt`
     had, so a caller reads the same way.

     Both exist because the pane suppresses `confirm` *and* `prompt`,
     and a suppressed one returns falsy without drawing anything. Two
     controls shipped dead that way: Push it, and the Seating tab's
     "how many versions". */
  const box = document.getElementById("ask");
  document.getElementById("ask-title").textContent = title;
  const where = document.getElementById("ask-body");
  where.textContent = "";
  for (const line of [].concat(body || [])) {
    const p = document.createElement("p");
    p.textContent = line;
    where.appendChild(p);
  }
  const field = document.getElementById("ask-input");
  const wants = value !== null;
  field.hidden = !wants;
  if (wants) field.value = String(value);
  const ok = document.getElementById("ask-yes");
  const cancel = document.getElementById("ask-no");
  ok.textContent = yes;
  cancel.textContent = no;
  return new Promise(resolve => {
    const done = (answer) => {
      ok.onclick = cancel.onclick = box.onclose = field.onkeydown = null;
      if (box.open) box.close();
      resolve(answer);
    };
    ok.onclick = () => done(wants ? field.value : true);
    cancel.onclick = () => done(wants ? null : false);
    // Escape closes it, which is a cancel.
    box.onclose = () => done(wants ? null : false);
    if (wants) {
      field.onkeydown = (e) => {
        if (e.key === "Enter") { e.preventDefault(); done(field.value); }
      };
    }
    box.showModal();
    if (wants) { field.focus(); field.select(); }
  });
}

function ask({ title, body, yes = "Go ahead", no = "Cancel" }) {
  return askBox({ title, body, yes, no, value: null });
}

function askFor({ title, body, value = "", yes = "Set", no = "Cancel" }) {
  return askBox({ title, body, yes, no, value });
}

/* Unsaved work held on a tab other than the one being saved.
 *
 * Saving one tab can invalidate another's pending work -- a seating
 * save renumbers the versions a print draft has overrides against --
 * and the only honest moment to say so is before it happens.
 *
 * `saving` is the tab doing the saving, so its own pending work is not
 * reported back to it.
 */
function pendingElsewhere(saving) {
  const held = [];
  const add = (view, label, what) => {
    if (saving !== view && what) held.push(`${label}: ${what}`);
  };
  const n = pendingCount();
  add("roster", "Roster",
      n ? `${n} unsaved change${n === 1 ? "" : "s"}` : "");
  add("print", "Print job", printDirty() ? "an unsaved print job" : "");
  add("form", "Update form",
      skills && skillsDirty() ? "unsaved assessment settings" : "");
  return held;
}

/* Ask before a save knocks over work held elsewhere -- and **only**
 * then. A warning that fires when nothing is at stake is one that gets
 * clicked through without reading. */
async function okDespitePending(saving, consequence) {
  const held = pendingElsewhere(saving);
  if (!held.length) return true;
  return ask({
    title: "Unsaved work on another tab",
    body: [consequence, ...held],
    yes: "Save anyway",
    no: "Go back",
  });
}

// ----------------------------------------------------------------- nav --

/* The rail's icons.

   Its own set, deliberately: `seating.js` has a richer one, and the
   shell must not depend on the sub-app -- Seating is written to be
   liftable out, which it would not be if the chrome imported from it.
   The direction to unify these, when they are unified, is the other
   way round: the shell owns the builder and Seating takes it. */
/* One glyph set for the shell, not one per place that wants a picture.
   It started as the rail's and grew a row action; a second table of
   paths would be the "is there a second copy" failure in picture form.

   `GLYPH`, not `ICON`: seating.js already declares a top-level `ICON`,
   and the two scripts share one global scope, so the second `const` of
   that name is a SyntaxError that stops the *other* file loading. Same
   collision as `.rail` and `.band`, in JavaScript rather than CSS. */
const GLYPH = {
  // A bin: lid, handle, body, two ribs. Drawn rather than borrowed
  // from `drop`, which is the delist arrow -- one shape for two
  // meanings is what the grid's old outlined box was.
  trash: "M3.6 6.4h16.8"
    + "M9.6 6.4V4.3a1.3 1.3 0 0 1 1.3-1.3h2.2a1.3 1.3 0 0 1 1.3 1.3v2.1"
    + "M5.9 6.4l.9 13.1a1.9 1.9 0 0 0 1.9 1.8h6.6a1.9 1.9 0 0 0 1.9-1.8"
    + "l.9-13.1"
    + "M10.1 10.3v7.2M13.9 10.3v7.2",
  roster: "M9 11.5a3.6 3.6 0 1 1 0-7.2 3.6 3.6 0 0 1 0 7.2"
    + "M2.5 20c0-3.4 2.9-5.8 6.5-5.8s6.5 2.4 6.5 5.8"
    + "M16.2 4.7a3.6 3.6 0 0 1 0 6.6M17.4 14.6c2.5.6 4.1 2.5 4.1 5.4",
  form: "M9.2 4.2h5.6v2.6H9.2zM7.6 5.4H6.2A1.7 1.7 0 0 0 4.5 7.1v11.4"
    + "A1.7 1.7 0 0 0 6.2 20.2h11.6a1.7 1.7 0 0 0 1.7-1.7V7.1"
    + "a1.7 1.7 0 0 0-1.7-1.7h-1.4M8.4 11.2h7.2M8.4 15.1h4.3",
  print: "M7.2 9.4V4.2h9.6v5.2M7.2 17.8H5.6a1.6 1.6 0 0 1-1.6-1.6v-4.8"
    + "a1.6 1.6 0 0 1 1.6-1.6h12.8a1.6 1.6 0 0 1 1.6 1.6v4.8"
    + "a1.6 1.6 0 0 1-1.6 1.6h-1.6M7.2 14.2h9.6v5.6H7.2z",
  /* A stack of printed papers with a re-run arrow beside it. Runs
     is the list of print jobs that have been built, and the tab can
     start a new one from an old one's settings -- so the arrow turns
     **clockwise**, which is re-run. Anticlockwise would be history,
     and was the other candidate.

     It was a clock with a history arrow, twice over, and neither
     worked. The first had an arrowhead that was a right-angle corner
     aimed nowhere. The second fixed that and was still, in his
     words, "incredibly imbalanced and awkward" -- a quarter of the
     circle missing from one side while the hands weighed the other.

     **Everything here is measured, not placed by eye.** The harness
     is in `tools/mockups/clock.js`: it samples every stroke into
     points and asks how close two parts that should not touch
     actually get. At 21px -- the rail, and the only size this glyph
     is drawn at -- the stroke is 1.714 units wide, so two centrelines
     need about 2.55 between them before any white survives.

     **Why the arrow is the bigger object.** A wing drawn at angle
     psi off the backward tangent ends at hypot(r + h*sin psi,
     h*cos psi) from the circle's centre, so the inner wing finishes
     that far *inside* the arc. At r=4.8, h=2.5, psi=34 -- which is
     what every circular arrow in this app used to be -- that is 0.82,
     less than half a stroke, and the wing merges into the arc. He
     spotted it and named the cause exactly.

     Widening the splay symmetrically gives a bow rather than a head.
     An asymmetric head works: inner wing at -70 degrees so it dives
     away from the arc, outer at +45. A search over r, h and both
     angles, holding the opening between 75 and 115 degrees so it
     still reads as a head, **found nothing below r = 5.8**. A stroked
     circular arrow smaller than that cannot carry an arrowhead at
     21px; it has to be a corner, a filled triangle, or bigger. So the
     badge is 5.8 and is the larger of the two shapes. That is forced.

     **The page is knocked out, not shrunk.** Its bottom edge stops at
     x=8.71 and its right edge at y=10.99, and the gap reads as the
     page passing behind the badge. Those two numbers are solved on
     the circle of radius 5.8 + 2.55, **not** on the badge itself:
     stopping an edge where its distance measured along that edge
     reaches the gap leaves the corner far nearer, because the badge
     is round. That error claimed 2.55 and measured 0.05.

     **The sheet behind is offset 3.6, not 2.6.** Two rounded corners
     facing each other pinch much tighter than the offset between
     them -- at 3.0, with radii 1.6 and 1.7, the corners are 1.08
     apart.

     Measured on what shipped: 2.61 to the sheet behind, 3.27 from
     badge to that sheet, and the page keeps 45% of its right edge and
     77% of its bottom. */
  record: [{ d: "M5.6 1.0h7.6a1.6 1.6 0 0 1 1.6 1.6v3.4" },
           { d: "M8.71 18H3.7A1.7 1.7 0 0 1 2 16.3V6.3"
                + "A1.7 1.7 0 0 1 3.7 4.6H9.5A1.7 1.7 0 0 1 11.2 6.3V10.99" },
           { d: "M22.45 15.02A5.8 5.8 0 1 1 18.98 11.55"
                + "M16.8 14.15L18.98 11.55L17.55 8.47" }],
  /* Seating's own chair, front on, lifted from `seating.js`. It was
     three rectangles -- the Groups glyph -- which is a picture of one
     mode inside the tab rather than of the tab, and too nondescript to
     read as anything at 21px. */
  seating: [{ r: [7.5, 2.5, 9, 7, 2] },
            { r: [4, 11, 16, 3.2, 1.6] },
            { d: "M7 21v-6.8M17 21v-6.8" }],
  /* A gear, drawn as a gear. It was two sliders -- a picture of
     *adjusting* things, which read as an equaliser -- and then two
     circles with eight radial sticks, on the belief that "a toothed
     outline drawn as one path is unreadable at 21px". That belief was
     never tested. Five toothed outlines were rasterised at 21px and
     magnified, and all five read as gears; the sticks version is the
     one that reads as a sun.

     The number that decides it is not the tooth count, it is how much
     white is left in a valley. At 21px the stroke is 24*1.5/21 = 1.71
     user units wide, so a valley arc narrower than that has no white
     in it at all and the teeth close up into a plain circle. Valley
     arc is root*angle, so the fix is to push the *root* circle out,
     not to cut teeth: at root 7.5 the first attempt left 0.51 of
     white, at root 8.1 this one leaves 1.40.

     8 teeth, outer 10.5, root 8.1, hub 3.6, tooth 23 degrees at the
     root narrowing to 18 at the tip. Arcs across the tips and the
     valleys, not chords: a gear with flat valleys reads as a star.
     Ink reaches 11.36 of the 12 the box allows. */
  setup: [
          { d: "M10.39 4.06L10.36 1.63A10.5 10.5 0 0 1 13.64 1.63L13.61 4.06A8.1 8.1 0 0 1 16.47 5.25"
               + "L18.17 3.51A10.5 10.5 0 0 1 20.49 5.83L18.75 7.53A8.1 8.1 0 0 1 19.94 10.39"
               + "L22.37 10.36A10.5 10.5 0 0 1 22.37 13.64L19.94 13.61A8.1 8.1 0 0 1 18.75 16.47"
               + "L20.49 18.17A10.5 10.5 0 0 1 18.17 20.49L16.47 18.75A8.1 8.1 0 0 1 13.61 19.94"
               + "L13.64 22.37A10.5 10.5 0 0 1 10.36 22.37L10.39 19.94A8.1 8.1 0 0 1 7.53 18.75"
               + "L5.83 20.49A10.5 10.5 0 0 1 3.51 18.17L5.25 16.47A8.1 8.1 0 0 1 4.06 13.61"
               + "L1.63 13.64A10.5 10.5 0 0 1 1.63 10.36L4.06 10.39A8.1 8.1 0 0 1 5.25 7.53"
               + "L3.51 5.83A10.5 10.5 0 0 1 5.83 3.51L7.53 5.25A8.1 8.1 0 0 1 10.39 4.06"
               + "Z" },
          { o: [12, 12, 3.6] }],
  /* Corner brackets with a line across them -- the reticle every
     scanner app draws. A flatbed, which is the literal object, is a
     shallow box with a lid and reads as a drawer at 21px; this says
     *scanning* rather than *scanner*, and the tab is an action. It
     also happens to be a picture of what the tab does: find a code
     inside a rectangle.

     `record`, the clock, stays with Runs, which is about things that
     already happened. The two tabs had the same glyph. */
  scan: [{ d: "M4 9V6.2A2.2 2.2 0 0 1 6.2 4H9" },
         { d: "M15 4h2.8A2.2 2.2 0 0 1 20 6.2V9" },
         { d: "M20 15v2.8a2.2 2.2 0 0 1-2.2 2.2H15" },
         { d: "M9 20H6.2A2.2 2.2 0 0 1 4 17.8V15" },
         { d: "M3.4 12h17.2" }],
  /* A grid with a tick in the first cell. The conventional picture
     of "progress" is a rising bar chart, which would be a lie about
     what opens: this tab is a table of marks, 45 rows by 29
     columns, and nothing in it is a trend. Two dividers rather than
     a 3x3, because lines every five pixels at 21px is a smudge. */
  grid: [{ r: [3.5, 3.5, 17, 17, 2.2] },
         { d: "M12 3.5v17M3.5 12h17" },
         { d: "M5.9 8.1l1.6 1.7 3-3.3" }],
  /* The four marks he makes on a paper, drawn as the marks rather
     than named in words alone. The chair is Seating's, struck
     through: "did not sit it" is the same object that means a seat
     everywhere else, with the obvious thing done to it. */
  pass: "M5 12.6l4.6 4.6L19 6.8",
  fail: "M6.5 6.5l11 11M17.5 6.5l-11 11",
  /* Shifted up half a unit so its ink centres on 12, which is where
     `pass`, `fail` and `absent` all centre. It used to centre on
     12.53 -- the only one of the four that did not -- and a light
     glyph sitting low is far more obvious than a heavy one, so it
     read as dropped wherever it stood beside text. */
  query: [{ d: "M8.8 8.5a3.2 3.2 0 1 1 3.2 3.2V13.9" },
          { o: [12, 17.7, 1.05] }],
  absent: [{ r: [7.5, 3.5, 9, 6.4, 1.9] },
           { r: [4.2, 11.2, 15.6, 2.9, 1.5] },
           { d: "M7 19.8v-5.7M17 19.8v-5.7" },
           { d: "M3.4 20.6L20.6 3.4" }],
  /* Re-matching a paper to a different student: this person, then
     that one. His picture, and the right one -- it says the whole
     action without a word.

     Deliberately not `swapby`. The Last name heading already wears
     that for the name-order switch, so the same glyph in a cell of
     that column would read as the same action.

     **Draw this one at 21px, not 18.** Two figures and an arrow is
     more ink than the rest of this set carries, and at 18px the
     arrow -- which is the half that means anything -- closes up into
     the shoulder beside it. 21px is the rail's size, so it is not a
     new one. Four layouts were drawn and looked at from 64px down to
     16px: side by side turned to mush, two bare heads lost the
     people, and a fat diagonal pair crowded its own arrow. This one
     shrinks the figures and spends what it saves on the arrowhead,
     because the arrow is what carries the meaning.

     Everything then dropped 1.3 units, so the ink centres on 12 the
     way `pass`, `fail` and `absent` all do. Before that it centred
     on 13.3 and sat visibly low against the text beside it. */
  rematch: [{ o: [5.8, 3.9, 2.6] },
            { d: "M1.8 10.5a4.0 4.0 0 0 1 8.0 0" },
            // 17.4, not 18.4: the head has to clear its own
            // shoulders by the same margin the first one does. The
            // shoulder baseline is centre + 6.6 on both of them now,
            // and at 18.4 this head sat a unit inside the arc, which
            // is the squashing he saw.
            { o: [18.2, 16.1, 2.6] },
            { d: "M14.2 22.7a4.0 4.0 0 0 1 8.0 0" },
            // The drop lands on 18.2, which is the second head's own
            // centre, so the arrow points at the person rather than
            // past their ear. The horizontal sits at 3.4 and the turn
            // has a 2-unit radius under it: at 4.6 the corner was
            // folded into the descent and read as a kink.
            //
            // It stops at 9.6 rather than 11.4. Raising the head cost
            // the arrow the room it had, and an arrowhead landing on
            // a scalp is worse than a short arrow.
            { d: "M12.6 2.1h3.6a2 2 0 0 1 2 2v4.2" },
            { d: "M15.4 7.5l2.8 2.8 2.8-2.8" }],
  /* Two papers claiming one student for one skill. A triangle, which
     is what a warning is everywhere, and the only glyph here that is
     a sign rather than a picture of a thing. */
  warn: [{ d: "M12 3.4L22.2 20.6H1.8Z" },
         { d: "M12 10.2v4.2" },
         { o: [12, 17.6, 0.95] }],
  collapse: "M14.5 7.5 9.5 12l5 4.5",
  // Points up while a group is open; CSS turns it when it closes.
  chev: "M6 14.5l6-6 6 6",
  // Two chevrons, pointing right: a side panel going to the edge. The
  // rail's button wears it turned round (DESIGN 25).
  dchev: "M6.5 7l5 5-5 5M12.5 7l5 5-5 5",
  // Two ways round, from Seating, where it already means exactly this.
  swapby: "M4 8h13l-3-3M20 16H7l3 3",

  /* A doorway with the door standing open in it, and an arrow going
     in to drop, back out to restore. **Only the arrow turns.** A
     mirrored frame would put the doorway on the other side, which
     says the room moved rather than the person.

     Not a bin, ever: dropping deletes nobody, and it is an unkind
     picture of a person.

     Third drawing. The first was a bare panel with a knob and an
     arrowhead drawn *inside* the panel's wall -- the head ended at
     x=10.4 and the wall was at x=9. The second kept the arrow clear
     but got two things wrong that he had actually asked for:

     * **the frame was not suggested around the arrow.** It was an
       open-sided rectangle, so the arrow arrived at a box rather
       than through a doorway. The frame is now two corner returns
       at the left -- a short upright and a short horizontal at each
       of the top and bottom -- with the gap between them exactly
       where the arrow passes. That is the part of a door frame you
       actually see beside someone walking through it.
     * **the leaf was one leaning line**, which reads as a divider.
       It is a closed quadrilateral now: **vertical sides, slanted
       top and bottom.** The slant has to be on the top and bottom,
       not the sides -- a leaning side is a door falling over, where
       a slanted head and foot is a door turned toward you.

     And it is a **parallelogram**, which was the third correction.
     The drawing in between had the hinge edge taller than the free
     edge, so the top and bottom were not parallel -- a trapezoid,
     and he said so. Both sides are 18.0 long now and the top and
     bottom are both sheared 2.2 up to the right: free edge x=14.6
     from y=4.0 to 22.0, hinge edge x=21 from 1.8 to 19.8. That is
     what the icon he pointed at actually draws, measured off it --
     its two sides are within two per cent of each other in height,
     which is a parallelogram with drawing slop, not a taper.

     Worth knowing why the trapezoid was tempting and is still
     wrong here: a door swinging toward you brings its free edge
     nearer, and nearer is bigger, so true perspective *would* taper
     it. A shear is the orthographic reading -- the door turned,
     with no vanishing point -- and it is what the rest of this
     glyph set does, none of which has perspective in it. The
     tapered version is kept in the mockup as `free taller` and
     `returns`.

     **The binding size is 13px, not 18.** The Roster draws these at
     `.iconbtn` (18) and the Runs tab at `.iconbtn.tiny` (13), beside
     a tiny bin, so it cannot simply be made bigger. At 13 the stroke
     is 24 * 1.5 / 13 = 2.77 units wide in a 24-unit box, and every
     gap here was checked there as well as at 18, by rasterising and
     magnifying -- see `tools/mockups/README.md`. Checking only the
     Roster is the "a fix applied to one path is not applied to the
     others" failure in a third form: not a second copy of the code,
     a second *size* of the same copy.

     What that budget rules out is drawing the frame's lintel and
     threshold as well. Five horizontal things up the middle -- leaf
     top, lintel, arrow, threshold, leaf bottom -- is 13.9 units of
     ink at 13px in a box 24 tall, so there is no white anywhere. It
     is drawn as `faithful` in the mockup and it is a blob. The
     corner returns carry the frame instead, for a quarter of the
     ink.

     The arrow's tip stops at 11.4, 3.2 short of the leaf's free
     edge. Any closer and the head dissolves into it at 13px.

     The old panel's knob is gone. It was a zero-length segment
     rather than a circle -- `M18.4 12h0.01` under `stroke-linecap:
     round` is exactly one stroke-width across, where a stroked
     r=0.6 circle thinned away -- and it was the set's last user of
     that trick, which printit's CLAUDE.md now says. */
  drop: [{ d: "M6.2 8.6V4.8A1.8 1.8 0 0 1 8 3H11.6" },
         { d: "M6.2 15.4V19.2A1.8 1.8 0 0 0 8 21H11.6" },
         { d: "M14.6 4L21 1.8V19.8L14.6 22Z" },
         { d: "M1.6 12H11.4M8.4 9L11.4 12L8.4 15" }],
  restore: [{ d: "M6.2 8.6V4.8A1.8 1.8 0 0 1 8 3H11.6" },
            { d: "M6.2 15.4V19.2A1.8 1.8 0 0 0 8 21H11.6" },
            { d: "M14.6 4L21 1.8V19.8L14.6 22Z" },
            { d: "M11.4 12H1.6M4.6 9L1.6 12L4.6 15" }],
  /* An arrow coming back round to where it started. */
  reset: "M19.4 12a7.4 7.4 0 1 1-2.2-5.3M19.6 4.4v4.2h-4.2",
  /* An envelope: the body, and the flap meeting at its middle. For
     emailing a graded run's students (DESIGN 21). Drawn at 13 on the
     Runs row beside nothing else; not yet looked at by his eye. */
  mail: [{ r: [3, 5.5, 18, 13, 2] },
         { d: "M3.9 7.4L12 13.2L20.1 7.4" }],
  back: "M14.5 5.5 8 12l6.5 6.5",
  forward: "M9.5 5.5 16 12l-6.5 6.5",
  /* The Print tab's (DESIGN 23), from the prototype he agreed: plain
     strokes in the 24 box, at the app's one weight. Not yet looked at
     by his eye at their real size. */
  calendar: [{ r: [3.5, 5, 17, 15.5, 2] },
             { d: "M3.5 9.5h17M8 3v4M16 3v4" }],
  folder: "M3.5 7a1.7 1.7 0 0 1 1.7-1.7h4l2 2h7.6a1.7 1.7 0 0 1 1.7 1.7"
    + "v8.8a1.7 1.7 0 0 1-1.7 1.7H5.2a1.7 1.7 0 0 1-1.7-1.7z",
  /* Two arrows chasing round: refresh, for pulling the form's answers
     again (DESIGN 33). `reset`'s arc and head, twice, turned half a
     circle, so it cannot be mistaken for Empty's one arrow on the same
     tab. */
  refresh: "M4.6 12a7.4 7.4 0 0 1 12.6-5.3M19.6 4.4v4.2h-4.2"
    + "M19.4 12a7.4 7.4 0 0 1-12.6 5.3M4.4 19.6v-4.2h4.2",
  person: [{ o: [12, 8, 3.8] }, { d: "M4.5 20.5a7.5 7.5 0 0 1 15 0" }],
  idcard: [{ r: [3, 5.5, 18, 13, 2] }, { d: "M7 10.5h3.5M7 14.5h6M15 10.5h2" }],
  /* A strip of cells: the grid a paper prints for an id to be written
     into (Write-in IDs, DESIGN 45.4). */
  cells: [{ r: [2.5, 8, 19, 8, 1] }, { d: "M8.8 8v8M15.2 8v8" }],
  code: [{ r: [3.5, 3.5, 6.5, 6.5, 1] }, { r: [14, 3.5, 6.5, 6.5, 1] },
         { r: [3.5, 14, 6.5, 6.5, 1] }, { d: "M14 14h3v3M20.5 20.5h-3.5M20.5 17v3.5" }],
  pdf: [{ d: "M6 2.5h8.5l4.5 4.5v14.5H6z" }, { d: "M14 2.5V7.5h5M9 13h6M9 17h4" }],
  draft: [{ d: "M13 21H6V2.5h8.5l4.5 4.5v5.5" }, { d: "M14 2.5V7.5h5" },
          { d: "M18.5 15.2a1.6 1.6 0 0 1 2.3 2.3L16.2 22l-2.8.4.4-2.8z" }],
  plus: "M12 5.5v13M5.5 12h13",
  cross: "M6.5 6.5l11 11M17.5 6.5l-11 11",
  tick: "M5.5 12.5l4.2 4.2 8.8-9.4",
  minus: "M5.5 12h13",
  /* The bar's counts when it is too narrow for words (2026-11-27):
     students are `person`; a paper is a sheet with its corner turned; a
     key is a key; a spare is a sheet with a second behind it. Not yet
     looked at by his eye. */
  page: [{ d: "M6 2.5h8.5l4.5 4.5v14.5H6z" }, { d: "M14 2.5V7.5h5" }],
  key: [{ o: [7.5, 12, 4] }, { d: "M11.5 12H21.5M18.5 12v3.5M15.5 12v2.5" }],
  spare: [{ d: "M8.5 2.5h7l4 4v12.5H8.5z" }, { d: "M15 2.5V7h4.5" },
          { d: "M5 6.5V22h10.5" }],
};

/* A side panel in or out, moving rather than appearing (his ask,
   2026-11-27). One copy, for the Progress drill-in and the Print tab's
   settings.

   The box is `.slide`: its width goes to 0 and back, and its contents
   keep their own width, so the panel moves instead of reflowing.
   `hidden` comes on once it is shut, so nothing in it can be tabbed to;
   it has to come off a frame before the width opens, or there is no
   transition to see. The timer is the end when there is no transition
   at all -- reduced motion -- and both ends check the box is still
   shutting, because a reopen inside the 220ms must not be hidden by
   the close it interrupted. */
function slidePanel(box, open) {
  if (open) {
    if (!box.hidden && !box.classList.contains("out")) return;
    if (box.hidden) {
      box.classList.add("out");
      box.hidden = false;
      void box.offsetWidth;
    }
    box.classList.remove("out");
    return;
  }
  if (box.hidden) return;
  box.classList.add("out");
  // Its own transition only: a button inside finishing a hover fade
  // bubbles a `transitionend` here too, and would hide it mid-slide.
  const done = (e) => {
    if (e && e.target !== box) return;
    box.removeEventListener("transitionend", done);
    if (box.classList.contains("out")) box.hidden = true;
  };
  box.addEventListener("transitionend", done);
  setTimeout(done, 260);
}

function icon(name) {
  /* A glyph is a path string, or a list of parts. A part is either a
     path (`{d}`) or a rounded rect (`{r: [x, y, w, h, radius]}`),
     because a square drawn as path data is unreadable and a square
     with sharp corners does not belong beside the rest of these. */
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  // Carries its own class, so "these are drawn as strokes, not fills"
  // is stated once. It used to live on `.navrail button svg`, and the
  // first glyph used outside the rail came out as a solid black blob --
  // an SVG path with no `fill: none` is filled, and `currentColor` was
  // never reaching the stroke.
  svg.setAttribute("class", "glyph");
  const spec = GLYPH[name];
  for (const part of (Array.isArray(spec) ? spec : [{ d: spec || "" }])) {
    if (part.o) {
      // A circle, because one drawn as two arcs in path data is
      // unreadable to the next person editing it.
      const [cx, cy, radius] = part.o;
      const c = document.createElementNS(ns, "circle");
      c.setAttribute("cx", cx);
      c.setAttribute("cy", cy);
      c.setAttribute("r", radius);
      svg.appendChild(c);
    } else if (part.r) {
      const [x, y, w, h, radius] = part.r;
      const rect = document.createElementNS(ns, "rect");
      rect.setAttribute("x", x);
      rect.setAttribute("y", y);
      rect.setAttribute("width", w);
      rect.setAttribute("height", h);
      rect.setAttribute("rx", radius);
      svg.appendChild(rect);
    } else {
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", part.d);
      svg.appendChild(path);
    }
  }
  return svg;
}

/* How a name reads in the first column.
 *
 * A display choice, not a sort: the Name heading already cycles last
 * and first each way, which is four states, and a fifth meaning
 * something else entirely would make the one control answer two
 * questions. It sits with "show dropped" instead -- both are about how
 * this view is drawn rather than about the data.
 *
 * Remembered, like the rail: a statement about how this person reads a
 * roster, not about this visit.
 *
 * **Per table.** This was one shared preference, on the argument that
 * a name reads one way for one person and a tab left showing the
 * other form disagrees with itself. In use that is wrong: these are
 * three tables read for three different jobs, and setting the Roster
 * to `First Last` to check an enrolment should not reformat Progress
 * behind you. The instructor asked for them separated.
 *
 * Two things follow from the old shape and are fixed with it. The
 * stored key was `filedNames`, which is now the Roster's; reading it
 * for all three is what tied them together. And `setFiledNames`
 * redrew the Roster and Progress but never the matched table, so that
 * one silently kept the old form until something else redrew it --
 * which is why the switch is now one function that knows its own
 * table and redraws exactly that.
 */
const NAME_TABLES = {
  roster: { key: "filedNames", redraw: () => renderRoster() },
  progress: { key: "filedNames.progress",
              redraw: () => { if (progressData) renderProgress(); } },
  matched: { key: "filedNames.matched",
             redraw: () => { if (reviewRows.length) renderMatched(); } },
  print: { key: "filedNames.print",
           redraw: () => { if (printState) renderPrint(); } },
  mail: { key: "filedNames.mail",
          redraw: () => { if (mailPlan) mailTable.redraw(); } },
};

/* **Filed by default**, which it was not.
 *
 * It was off on the argument that the surname split is a guess and
 * showing a wrong one as the name is worse than sorting a row into an
 * odd place. The guard that makes it safe was written at the same
 * time and is still here: `displayName` shows the stored name
 * whenever the two parts do not add up to the whole of it, so a
 * compound surname is never silently shortened. With that in place,
 * off by default only meant that a class list came up in a form
 * nobody reads a class list in.
 *
 * Unset is filed, so an existing browser with no stored choice gets
 * the new default; an explicit "0" is still honoured.
 */
function filedNames(table = "roster") {
  const where = NAME_TABLES[table] || NAME_TABLES.roster;
  try {
    const stored = localStorage.getItem(where.key);
    return stored === null ? true : stored === "1";
  } catch (err) { return true; }
}

function setFiledNames(on, table = "roster") {
  const where = NAME_TABLES[table] || NAME_TABLES.roster;
  try { localStorage.setItem(where.key, on ? "1" : "0"); }
  catch (err) { /* a private window still gets a working roster */ }
  where.redraw();
}

/* "Crane, Tamsin", from the server's split and never from one done here.
 *
 * **The split is a guess on most rosters, and it is sometimes wrong.**
 * `_sort_names` says so: the roster carries one full name, because that
 * is what prints; `last` and `first` are empty on every real roster
 * here. From the `First Last` form the splitter guesses, and it gets a
 * compound surname wrong by taking only its last word -- this class has
 * one such student.
 *
 * That guess was deliberately confined to *sorting*, where being wrong
 * puts a row in an odd place, which you can see. Showing it as the name
 * raises the stakes, so: the stored name stays in the cell's tooltip,
 * and the choice is off by default. Making a wrong split correctable is
 * a roster feature, not a display toggle, and is not built.
 */
function displayName(student, table = "roster") {
  const full = student.name || "";
  if (!filedNames(table)) return full;
  const last = (student.sort_last || student.last || "").trim();
  const first = (student.sort_first || student.first || "").trim();
  if (!last || !first) return full;
  // **The two parts must add up to the whole name, or they are not it.**
  // This class's one compound surname is three words, and the splitter
  // returns one word for the surname and one for the given name -- so
  // the filed form would have dropped a word of a student's name
  // without saying so. A sort put in an odd place is recoverable; a name
  // shown wrong in front of the class is not. When the parts do not
  // reconstruct the name, the name is what gets shown.
  const asWords = s => s.toLowerCase().split(/\s+/).filter(Boolean).sort();
  const parts = asWords(`${last} ${first}`);
  const whole = asWords(full);
  if (parts.length !== whole.length
      || parts.some((w, i) => w !== whole[i])) return full;
  return `${last}, ${first}`;
}

/* **The two name columns** every table that lists students shows
 * (DESIGN 24.5): the Roster's way, everywhere. Last and First, each
 * sorting up then down, both frozen, in the order the table's own
 * switch says, with the switch on the second. The Roster keeps its four
 * (`NAME_COLUMNS`), which add the Pref pair it edits.
 *
 * What they hold is the name the table is about, in the server's parts
 * (`sort_last`, `sort_first`): the stored parts in ink, and a guess
 * from the whole name greyed, as the Roster's placeholders are, with
 * the whole name on hover. The browser never splits a name.
 *
 * `opts.leadCell(row, td, column)` draws the *leading* column's cell
 * when a table needs more there than the name: Print's spare label,
 * the matched table's clash flag and re-match button.
 */
function nameColumns(table, opts = {}) {
  const part = (which) => ({
    key: which === "last" ? "sort_last" : "sort_first",
    label: which === "last" ? "Last" : "First",
    namePart: which,
    nameTable: table,
    pin: "left",
    cls: opts.cls || "",
    rowHead: Boolean(opts.rowHead),
    wantsReset: Boolean(opts.resetHere),
    cell: (row, td, column) => (column.leads && opts.leadCell
      ? opts.leadCell(row, td, column)
      : namePartText(row, column)),
  });
  return [part("last"), part("first")];
}

function namePartText(row, column) {
  const span = document.createElement("span");
  span.className = "namepart";
  span.textContent = row[column.key] || "";
  if (row.name_guessed) {
    span.classList.add("guess");
    span.title = `A guess from "${row.name || row.display || ""}". `
      + "First and Last on the Roster make it certain.";
  } else {
    // At most 140px (DESIGN 26.10). The whole name on hover, only when
    // it was cut: the cell may have hover text of its own (Scans).
    span.addEventListener("mouseenter", () => {
      if (span.scrollWidth > span.clientWidth) span.title = row.name || row.display || "";
      else span.removeAttribute("title");
    });
  }
  return span;
}

/* Put a table's name pair in the order its switch says, **in place**
   (the sorter holds the array). Called by every `makeTable` render, so
   no tab orders its own; a table with no pair is untouched. */
function placeNameColumns(columns) {
  const at = columns.findIndex(c => c.namePart);
  if (at < 0) return;
  const pair = columns.slice(at, at + 2);
  const last = pair.find(c => c.namePart === "last");
  const first = pair.find(c => c.namePart === "first");
  const table = last.nameTable;
  const ordered = filedNames(table) ? [last, first] : [first, last];
  ordered[0].leads = true;
  ordered[1].leads = false;
  ordered[0].resetHere = last.wantsReset;
  ordered[1].resetHere = false;
  delete ordered[0].headExtra;
  // Seating's "two ways round" arrows, as on the Roster.
  ordered[1].headExtra = (th) => nameFormatSwitch(th, table);
  columns.splice(at, 2, ...ordered);
}

/* Collapsed is remembered, because it is a statement about this
   screen rather than about this visit. */
function railCollapsed() {
  try { return localStorage.getItem("railCollapsed") === "1"; }
  catch (err) { return false; }
}

/* The rail is narrow for two unrelated reasons -- you folded it, or the
 * window is too small for it -- and they used to be decided in two
 * places: a class for the first, a CSS media query for the second.
 * Anything keyed to only one of them was right half the time. The
 * unsaved dot was: it moved to the glyph's corner when the rail was
 * folded by hand and stayed on the row's edge when the window did it.
 *
 * So JavaScript owns the question. The media query is read here rather
 * than acted on in the stylesheet, and `tight` / `body.railtight` are
 * the one answer everything else keys to.
 */
const NARROW_RAIL = window.matchMedia("(max-width: 900px)");

function railIsTight() { return railCollapsed() || NARROW_RAIL.matches; }

function applyRail() {
  const tight = railIsTight();
  document.getElementById("navrail").classList.toggle("tight", tight);
  // The save bar is fixed and has to start where the rail ends, and it
  // is not inside the rail to read the class from there.
  document.body.classList.toggle("railtight", tight);
}

function setRailCollapsed(on) {
  try { localStorage.setItem("railCollapsed", on ? "1" : "0"); }
  catch (err) { /* a private window still gets a working rail */ }
  applyRail();
}

function buildNav() {
  const rail = document.getElementById("navrail");
  rail.textContent = "";
  applyRail();

  /* The course, where the product name used to be. A tool is opened
     to work on one course and the name of the program is the least
     useful thing on screen; the mark keeps it identifiable. */
  const brand = document.createElement("div");
  brand.className = "brand";
  const mark = document.createElement("span");
  mark.className = "mark";
  mark.title = "checkit-printit";
  const who = document.createElement("span");
  who.className = "who";
  who.id = "course-name";
  who.textContent = "loading\u2026";
  brand.append(mark, who);
  rail.appendChild(brand);

  const list = document.createElement("nav");
  list.id = "views";
  const foot = document.createElement("nav");
  foot.className = "railfoot";

  for (const view of VIEWS) {
    const b = document.createElement("button");
    b.type = "button";
    b.appendChild(icon(view.icon));
    const label = document.createElement("span");
    label.className = "label";
    label.textContent = view.label;
    b.appendChild(label);
    // The title is the whole label, so a collapsed rail is never the
    // only place a name exists.
    b.title = view.label;
    if (view.soon) b.classList.add("soon");
    b.onclick = () => show(view.id);
    b.dataset.view = view.id;
    (view.foot ? foot : list).appendChild(b);
  }

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "railtoggle";
  toggle.appendChild(icon("collapse"));
  const tlabel = document.createElement("span");
  tlabel.className = "label";
  tlabel.textContent = "Collapse";
  toggle.appendChild(tlabel);
  toggle.title = "Narrow the rail to icons";
  toggle.onclick = () => setRailCollapsed(
    !document.getElementById("navrail").classList.contains("tight"));
  foot.appendChild(toggle);

  rail.append(list, foot);
}

/* Which view `show` last drew. Only `hashchange` reads it, and only to
   ignore the hash `show` just wrote itself: setting `location.hash`
   fires `hashchange`, which called `show` again -- so **every tab
   switch ran its loader twice**. Two `/api/setup` calls for one click
   on Setup, two renders of a 45-row table for one click on Roster.
   Back and forward still work: those change the hash to something this
   is not already showing. */
let shownView = null;

function show(id) {
  const view = VIEWS.find(v => v.id === id);
  for (const b of document.querySelectorAll("nav button")) {
    if (b.dataset.view === id) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
  for (const s of document.querySelectorAll(".view")) s.hidden = true;
  // Progress's panel and rail sit outside its view, so they follow it
  // by hand: gone on every other tab, the rail back on Progress.
  if (id !== "progress") closeCell(true);
  else if (document.getElementById("cellside").hidden) {
    document.getElementById("cellrail").hidden = false;
  }
  // A tab whose job is one long table gives the table the window and
  // scrolls inside it, instead of making the page 2158px tall and
  // parking the horizontal scrollbar below the fold. Set before the
  // branch below, which returns early for a not-yet-built tab and would
  // have left the class on from the previous view.
  // Print too: its table and its panel scroll inside the window, and its
  // bar never leaves the bottom (DESIGN 23). It also takes the window's
  // whole width, because its settings panel is docked to the right edge.
  document.body.classList.toggle("tall", id === "roster" || id === "print");
  document.body.classList.toggle("wide", id === "print");
  if (view.soon) {
    document.getElementById("soon-title").textContent = view.label;
    document.getElementById("soon-body").textContent = view.soon;
    document.getElementById("view-soon").hidden = false;
  } else {
    document.getElementById("view-" + id).hidden = false;
    // Column widths depend on how much room there is, and there is none
    // to measure until the tab is on screen.
    if (id === "roster" && students.length) renderRoster();
    // Fetching starts at boot; *drawing* happens the first time the tab
    // is opened. The two were one thing when the condition was `skills
    // === null`, and prefetching made that condition false before the
    // tab had ever been drawn, so it came up empty.
    if (id === "form" && !skillsDrawn) loadSkills();
    // Reloaded every time, not only the first. It used to load once, so a
    // name edited in Roster and saved never reached this table until the
    // print job itself was saved -- which read as the table being stale.
    // And pulled, when there is a form (DESIGN 33): drawn from what is
    // stored first, so nothing waits on Google, then refreshed. The
    // dropdown listed only what had been pulled, and on 2026-12-02 the
    // day's 25 answers were on the form and not in it.
    if (id === "print") loadPrint().then(() => {
      if (printState && printState.hasForm) pullResponses();
    });
    if (id === "setup") loadSetup();
    if (id === "scans") scanSetup();
    if (id === "seating") loadSeating();
    // Every visit, like Print: a build made since the last look is the
    // whole reason to open this tab.
    if (id === "runs") loadRuns();
    // Every visit: a stack saved in Scans is the reason to look.
    if (id === "progress") loadProgress();
    // Every visit too: a stack imported since the last look belongs
    // in the list, and the list is what this tab shows before
    // anything has been dropped on it.
    if (id === "scans") loadStore();
  }
  measureBar();
  shownView = id;
  location.hash = id;
}

// ------------------------------------------------------------- progress --

let progressData = null;

/* Kept in the browser, not the course: how the grid is lit is a
   preference of the person looking, not a fact about the class, and
   two people reading the same course should not fight over it.

   `stuckAt` is how many sittings without a single pass before a cell
   goes red. `recentSets` is how many of the most recent graded runs
   count as "just came back" for the green; 0 is off, which is what
   the tick box it replaces did by default. */
const LIT_DEFAULTS = { stuckAt: 2, recentSets: 0 };

function litSetting(name) {
  try {
    const raw = localStorage.getItem("progress." + name);
    if (raw === null) return LIT_DEFAULTS[name];
    const n = parseInt(raw, 10);
    return Number.isFinite(n) && n >= 0 && n <= 99 ? n : LIT_DEFAULTS[name];
  } catch (err) {
    // A private window still gets a working grid, on the defaults.
    return LIT_DEFAULTS[name];
  }
}

function setLitSetting(name, value) {
  try { localStorage.setItem("progress." + name, String(value)); }
  catch (err) { /* see above */ }
  renderProgress();
}

async function loadProgress() {
  const out = await api("/api/progress", {});
  if (!out) return;
  progressData = out;
  renderProgress();
  // The LMS panel under the grid. Wired once -- `wireGradebook` guards
  // itself, because this runs on every visit to the tab and a second
  // drop handler would upload the same file twice.
  wireGradebook();
  try { await gbLoad(); }
  catch (err) { /* the grid is the page; the panel can say so itself */ }
}

/* --- pure: progress ---

   Everything from here to the end marker is arithmetic over a record
   row: no DOM, no fetch, no globals beyond what is declared inside.
   `tests/test_gui_markup.py` lifts it and runs it under node, which is
   the only way a line of it is ever executed by the suite -- `node
   --check` parses this file and runs none of it. */

/* What one cell is, from what the record says about it.

   Returned rather than drawn, so the rules are in one readable place
   and the drawing below is only ever "put this mark in that box".

   `mark` is the glyph's name or "" for a number or nothing; `count`
   is the fraction, and only ever a fraction. `tone` is the
   background. See DESIGN.md 17 for why each is what it is.

   **A sitting is an attempt that was not an absence.** Did-not-sit is
   recorded, and shown in the drill-in and the tooltip, and reaches
   nothing here: not the glyph, not the background, not the sort. A
   cell whose attempts were all absences is a blank cell, exactly as
   if the paper had never been printed. */
function cellState(cell, threshold, lit) {
  const sat = cell ? (cell.attempts || 0) - (cell.absents || 0) : 0;
  if (sat <= 0) return { kind: "none", mark: "", sat: 0 };

  const passes = cell.passes || 0;
  const state = { sat, passes, mark: "", count: "", tone: "" };
  const recent = lit && lit.recent;
  const stuckAt = (lit && lit.stuckAt) || 0;

  if (passes >= threshold) {
    // A tick, and never a number beside it. "Passed at the second
    // go" and "two of the two passes needed" used to be the same
    // shape in the same place; the count went to the drill-in and
    // the fraction is now the only number on the grid.
    state.kind = "passed";
    state.mark = "pass";
    if (recent && recent.has(cell.passedIn)) state.tone = "justin";
    return state;
  }

  if (passes > 0) {
    // Part way. The fraction instead of a glyph, not as well as one.
    state.kind = "part";
    state.count = `${passes}/${threshold}`;
  } else if (cell.lastSat === "queried") {
    // Nothing passed and the last paper is in question. The `?`
    // stands in for the `✗` and for nothing else -- see the note in
    // the design on why it never replaces a fraction or a tick.
    state.kind = "query";
    state.mark = "query";
  } else {
    state.kind = "none-passed";
    state.mark = "fail";
  }

  // Amber before red where both fit. A query means the cell is not
  // decided, and "this one is stuck" is a judgement the query may
  // overturn.
  if (cell.queries) state.tone = "open";
  else if (!passes && sat >= stuckAt && stuckAt > 0) state.tone = "stuck";
  return state;
}

/* How a cell sorts, worst first.

   A grid is read for trouble, so one click on a skill should bring
   the people who need that skill to the top. The order is the order
   of concern and not alphabetical by state name, which would put
   "none" in the middle of it.

   Sorted as a string because that is what `makeSorter` compares. */
const CELL_RANK = { "none-passed": "0", query: "1", part: "2",
                    passed: "3", none: "4" };

function cellSortKey(cell, threshold) {
  const state = cellState(cell, threshold);
  // Within a rank, more sittings first: four goes without a pass
  // wants looking at before two.
  //
  // Counting *down* from 1000 is what makes that work as a string
  // comparison, and it is also what keeps the width fixed: every real
  // count lands between 900 and 999, so ten sittings give "990" and
  // two give "998" and the three digits line up.
  return CELL_RANK[state.kind] + String(1000 - (state.sat || 0));
}

/* How wide each skill column should be, given what its heading needs.
 *
 * **The problem.** The headings are slugs of different lengths -- N3,
 * W1-E, FCP -- and a column sized to its own heading makes the grid a
 * picket fence: 34px next to 41px next to 36px, so a row of cells
 * reads as though it has gaps in it. The cells themselves are squares
 * by design; it was only the headings pushing their columns around.
 *
 * **The rule, which is his.** Where the headings are all much of a
 * muchness, take the widest and give that width to everyone. A bank
 * with one or two unusually long slugs should not drag all
 * twenty-nine columns out to match, so those are left out of the
 * reckoning and given a width of their own, a little wider than the
 * shared one. Anything longer still is cut off with an ellipsis,
 * because a heading is not worth a column you cannot see past.
 *
 * `wants` are the natural widths in px, measured from the real
 * headings. Returns one width per column.
 *
 * **An outlier is about four characters longer than typical, measured
 * absolutely and not as a ratio.** The first version of this asked
 * for half again the median width, and on his own bank that called
 * `W4-E` an outlier against `N3`: slugs are two to four characters,
 * so the ratio between the shortest and the longest is close to 2x
 * while the real difference is three characters and three pixels of
 * column. Ratios only mean something once the text is long enough for
 * the fixed overhead to stop dominating, and a slug never is.
 *
 * Against the median rather than the mean, though -- with 29 columns
 * and two long ones the mean is already dragged by the things it is
 * meant to detect. `step` is the width of one wide capital, passed in
 * because only the caller has measured the font.
 *
 * The cap is twice the shared width, which is what the ellipsis is
 * for.
 */
function skillColumnWidths(wants, floor = 34, step = 7) {
  if (!wants.length) return [];
  const sorted = [...wants].sort((a, b) => a - b);
  const mid = sorted.length % 2
    ? sorted[(sorted.length - 1) / 2]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  const outlier = mid + step * 4;

  const ordinary = wants.filter(w => w <= outlier);
  // Every column an outlier -- one heading, or all of them equally
  // long -- leaves nothing to average against, and then the honest
  // answer is that none of them is unusual.
  const shared = Math.max(floor, ...(ordinary.length ? ordinary : wants));
  const cap = shared * 2;

  return wants.map(w => (w <= outlier
    ? shared
    : Math.max(shared, Math.min(cap, w))));
}

/* --- end pure: progress --- */

/* Measure the skill headings, then give the columns their widths.
 *
 * The measuring is the awkward half. The table is `table-layout:
 * fixed`, so a heading's rendered width is already whatever the
 * layout gave it and tells us nothing about what the text wants. So
 * the text is measured in a throwaway span carrying the heading's own
 * font, letter-spacing and transform -- copied from a real heading
 * rather than restated here, because a second copy of the type scale
 * is a second thing to keep in step with the stylesheet.
 *
 * `skillColumnWidths` decides; this only measures and applies.
 */
function evenSkillColumns(head) {
  const heads = [...head.querySelectorAll("th.skillcol")];
  if (!heads.length) return;

  const style = getComputedStyle(heads[0]);
  const ruler = document.createElement("span");
  ruler.style.cssText = "position:absolute;visibility:hidden;"
    + "white-space:nowrap;top:-9999px;left:-9999px";
  for (const property of ["font", "fontSize", "fontFamily", "fontWeight",
                          "letterSpacing", "textTransform"]) {
    ruler.style[property] = style[property];
  }
  document.body.appendChild(ruler);

  // The padding and the 1px column rule come off the heading's own
  // box, so the number is "what this column must be", not "how wide
  // these letters are".
  const around = parseFloat(style.paddingLeft)
    + parseFloat(style.paddingRight) + 1;

  const wants = heads.map(th => {
    const label = th.querySelector(".sort") || th;
    ruler.textContent = (label.textContent || "").trim();
    return Math.ceil(ruler.getBoundingClientRect().width + around);
  });
  // One wide capital, so "four characters longer" is a real distance
  // in this font rather than a number guessed here.
  ruler.textContent = "W";
  const step = Math.ceil(ruler.getBoundingClientRect().width) || 7;
  ruler.remove();

  const widths = skillColumnWidths(wants, 34, step);
  heads.forEach((th, i) => {
    const px = `${widths[i]}px`;
    th.style.width = px;
    th.style.minWidth = px;
    th.style.maxWidth = px;
    // Only the ones that had to be cut need the ellipsis, and saying
    // so on the element rather than in the stylesheet keeps it tied
    // to the measurement that caused it.
    if (widths[i] < wants[i]) {
      th.classList.add("clipped");
      // The heading is now the only place the full slug is not
      // readable, so it has to be recoverable by pointing. Appended
      // to the title the caller already set, which is the skill's
      // own sentence.
      const label = th.querySelector(".sort") || th;
      const slug = (label.textContent || "").trim();
      if (th.title && !th.title.startsWith(slug)) {
        th.title = `${slug} — ${th.title}`;
      }
    } else {
      th.classList.remove("clipped");
    }
  });
}

/* Rebuilt on each load; see this file's note above `progressSort`. */
const progressColumns = [];

function fillProgressColumns(data) {
  progressColumns.length = 0;
  // Last and First, the Roster's way (DESIGN 24.5); the order is this
  // grid's own, set by its switch.
  progressColumns.push(...nameColumns("progress",
    { cls: "who", rowHead: true, resetHere: true }));
  progressColumns.push({
    key: "section", label: "Sec", cls: "seccol", pin: "left",
    value: s => s.section || "",
    text: s => s.section || "",
  });
  for (const skill of data.skills) {
    progressColumns.push({
      key: "skill:" + skill.slug,
      label: skill.slug,
      cls: "skillcol",
      skill,
      value: (s) => cellSortKey(
        (progressData.cells[s.sid] || {})[skill.slug], skill.threshold),
      // `progressCell` fills the cell it is given and returns it, so
      // nothing is handed back to be appended to itself.
      cell: (s, td) => {
        progressCell(s, skill, (progressData.cells[s.sid] || {})[skill.slug],
                     progressLit, td);
        return null;
      },
    });
  }
}

/* What lights the grid this render: set by `renderProgress` before the
   table draws, read by every skill cell. */
let progressLit = { stuckAt: 0, recent: new Set() };

/* Section, then surname -- the Roster's order, so one student is in the
   same place on both tabs -- by the key this grid's surname column has. */
const PROGRESS_SORT = [
  { key: "section", desc: false },
  { key: "sort_last", desc: false },
];

const progressTable = makeTable({
  key: "progress",
  el: () => document.getElementById("progress-grid"),
  columns: progressColumns,
  bands: true,
  rows: () => progressData.students,
  // The slug is what is printed on the paper and what he says out
  // loud; the title is the sentence, and 29 sentences across the top
  // is a wall. So the slug shows and the title is the tooltip. Put on
  // after `header` draws, because the sorter owns the button inside.
  headDone: (head) => {
    head.querySelectorAll("th.skillcol").forEach((th, i) => {
      const skill = progressData.skills[i];
      if (!skill) return;
      th.title = skill.threshold > 1
        ? `${skill.title} \u2014 needs ${skill.threshold} passes`
        : skill.title;
    });
    evenSkillColumns(head);
  },
  /* Section, then surname within it -- the same `DEFAULT_SORT` the
     Roster opens on, so one student is in the same place on both
     tabs.

     The comment here used to say "surname, then section: the same
     default the Roster opens on", and the list under it held one key.
     Neither half was true: the Roster opens on section *then*
     surname, and with only `sort_last` the sections interleaved, so
     this grid came up with no section bands at all -- the bands are
     drawn from runs of rows that share a section, so an interleaved
     sort produces none. */
  defaults: PROGRESS_SORT,
  redraw: () => renderProgress(),
  resetTitle: "Back to section, then surname.",
});

function renderProgress() {
  const data = progressData;
  const any = Object.keys(data.cells).length > 0;
  document.getElementById("progress-empty").hidden = any;
  document.getElementById("progress-body").hidden = !any;
  document.getElementById("progress-count").textContent = any
    ? `${data.students.length} students, ${data.skills.length} skills`
    : "";
  if (!any) return;

  // What lights the grid: the reader's two numbers, and the runs
  // that the second of them picks out. The server sends every graded
  // run newest first and the browser takes as many as were asked for.
  const graded = data.graded || [];
  const wanted = litSetting("recentSets");
  const lit = {
    stuckAt: litSetting("stuckAt"),
    recent: new Set(graded.slice(0, wanted)),
  };
  drawProgressLegend(lit, graded.length);

  fillProgressColumns(data);
  progressLit = lit;
  progressTable.render();
}

/* The legend, which is also the two controls.

   What it replaces: a tick box, a sentence explaining the tick box, a
   muted note saying "the last 2 grading sets", and `#progress-key` --
   an empty span nothing ever filled. Four things for one idea.

   Each mark sits beside its own short label, and the two numbers are
   edited where they are read rather than in a box somewhere above.
   An `input` styled down to look like the number it holds: it is a
   number, so it is a number field, and a stepper or a nine-item menu
   would be more furniture than the thing it sets. */
function litNumber(name, value, title) {
  const box = document.createElement("input");
  box.type = "number";
  box.className = "litnum";
  box.min = "0";
  box.max = "99";
  box.value = String(value);
  box.title = title;
  box.setAttribute("aria-label", title);
  box.onchange = () => {
    const n = parseInt(box.value, 10);
    setLitSetting(name, Number.isFinite(n) && n >= 0 ? Math.min(n, 99) : 0);
  };
  return box;
}

function legendEntry(parts) {
  const span = document.createElement("span");
  span.className = "legend-item";
  for (const part of parts) span.append(part);
  return span;
}

/* A swatch wearing the same class the grid's own cell wears, so the
   two cannot drift: the colour is stated once, in the stylesheet,
   against the name of the thing rather than against its position in
   the strip. */
function legendMark(kind, name, tone) {
  const span = document.createElement("span");
  span.className = "legend-mark"
    + (kind ? " " + kind : "") + (tone ? " tone-" + tone : "");
  if (name) span.appendChild(icon(name));
  return span;
}

function words(s) {
  return document.createTextNode(s);
}

function drawProgressLegend(lit, graded) {
  const bar = document.getElementById("progress-legend");
  bar.textContent = "";
  const fraction = legendMark("part", null);
  // Drawn as itself rather than as a glyph, because that is what the
  // cell shows: the fraction *is* the mark there.
  fraction.textContent = "1/2";
  bar.append(
    legendEntry([legendMark("passed", "pass"), words("passed")]),
    legendEntry([fraction, words("part way")]),
    legendEntry([legendMark("none-passed", "fail"), words("none yet")]),
    legendEntry([legendMark("query", "query"), words("in question")]),
  );

  const red = legendEntry([
    legendMark(null, "fail", "stuck"), words("red after "),
    litNumber("stuckAt", lit.stuckAt,
              "How many sittings without a pass before a cell goes red. "
              + "0 turns it off."),
    words(" goes"),
  ]);
  const amber = legendEntry([legendMark(null, "query", "open"),
                             words("amber: open question")]);
  const green = legendEntry([
    legendMark(null, "pass", "justin"),
    words("green: passed in the last "),
    litNumber("recentSets", lit.recent.size,
              `How many of the ${graded} graded run(s) count as just `
              + "come back. 0 turns the green off."),
    words(" of " + graded),
  ]);
  bar.append(red, amber, green);
}

/* What a cell shows: a glyph, or the fraction, or nothing.

   The drill-in's header shows the same thing for the cell it was
   opened from, so this is drawn once and used in both places. The
   colour is not set here -- it is on the cell, and the glyph and
   the fraction both take `currentColor` -- so whatever carries this
   also carries the state's own classes. */
function cellFace(state) {
  if (state.mark) {
    // The glyph, from the app's own set -- `pass`, `fail` and `query`
    // are the same three the drill-in's mark track draws, so a cell
    // and the control that sets it are the same shape.
    const wrap = document.createElement("span");
    wrap.className = "cellmark";
    wrap.appendChild(icon(state.mark));
    return wrap;
  }
  if (state.count) {
    const n = document.createElement("span");
    n.className = "cellcount";
    n.textContent = state.count;
    return n;
  }
  return null;
}

function progressCell(student, skill, cell, lit, td = document.createElement("td")) {
  const state = cellState(cell, skill.threshold, lit);
  td.className = "cell " + state.kind;
  if (state.tone) td.classList.add("tone-" + state.tone);

  const face = cellFace(state);
  if (face) td.appendChild(face);
  if (state.kind !== "none") {
    td.title = describeCell(student, skill, cell, state);
  }

  // Every cell opens, taken or not: a skill he never offered this
  // student still has runs it could be recorded against, and an
  // empty cell is the most likely one to need filling in by hand.
  td.tabIndex = 0;
  td.setAttribute("role", "button");
  td.onclick = () => openCell(student, skill, cell, state, td);
  td.onkeydown = (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openCell(student, skill, cell, state, td);
    }
  };
  return td;
}

/* Hover a crop and the whole of it floats over the page, larger.

   One element on `<body>`, not one per row and not the row's own
   image grown in place: growing it in place can only show what
   fits in the row, which is what the row then clipped. Nothing
   inside a box escapes the box, so the popover is not inside one.

   Positioned beside the thing it belongs to, flipped to whichever
   side has room, and clamped to the window -- a popover that runs
   off the screen is the same bug in a different direction. */
let peekHold = null;

function peekBox() {
  let box = document.getElementById("peek");
  if (!box) {
    box = document.createElement("div");
    box.id = "peek";
    box.hidden = true;
    const img = document.createElement("img");
    img.id = "peek-image";
    img.alt = "";
    const say = document.createElement("div");
    say.id = "peek-say";
    say.className = "muted";
    box.append(img, say);
    document.body.appendChild(box);
  }
  return box;
}

function peekable(element, source, say) {
  element.classList.add("peekable");
  element.title = say;
  const show = () => showPeek(element, source, say);
  element.addEventListener("mouseenter", show);
  element.addEventListener("focus", show);
  element.addEventListener("mouseleave", hidePeek);
  element.addEventListener("blur", hidePeek);
  element.tabIndex = 0;
}

function showPeek(element, source, say) {
  clearTimeout(peekHold);
  const box = peekBox();
  document.getElementById("peek-image").src = source;
  document.getElementById("peek-say").textContent = say;
  box.hidden = false;
  // Measured after it is shown: its size depends on the picture,
  // and a position worked out before the picture is in it is a
  // position for the previous one.
  const at = element.getBoundingClientRect();
  const mine = box.getBoundingClientRect();
  const gap = 10;
  let left = at.right + gap;
  if (left + mine.width > window.innerWidth - gap) {
    left = at.left - gap - mine.width;
  }
  left = Math.max(gap, Math.min(left, window.innerWidth - mine.width - gap));
  let top = at.top + at.height / 2 - mine.height / 2;
  top = Math.max(gap, Math.min(top, window.innerHeight - mine.height - gap));
  box.style.left = `${left}px`;
  box.style.top = `${top}px`;
}

function hidePeek() {
  // A moment's grace, so crossing between two crops does not
  // flicker the popover off and on again.
  clearTimeout(peekHold);
  peekHold = setTimeout(() => {
    const box = document.getElementById("peek");
    if (box) box.hidden = true;
  }, 80);
}

/* Every page of a paper, whole, one under another (DESIGN 31).

   `pages` is `[{n, at: [{file, page}]}]` in printed order -- the shape
   Scans' rows and Progress's papers both carry. The box it opens in
   already scrolled inside one page, so a paper of two sheets is the
   second page below the first, and he scrolls down to it as he would
   in a PDF. A page that did not come back is a line saying so, in its
   place. A page fed through twice shows both copies.

   One request per page, and no caching: he opens one or two papers in
   a stack of sixty, and a cache of full-page JPEGs is memory spent on
   pages nobody came back to.

   `unmatch(where, n)`, given only from Scans: a page matched by hand
   says so and has an Unmatch button (DESIGN 31.6). Progress shows
   pages and changes none. */
function openPages(row, pages, { unmatch } = {}) {
  const box = document.getElementById("sheet");
  const who = row.name || row.sid;
  document.getElementById("sheet-title").textContent =
    `${who} \u2014 ${row.skill}`;
  const lost = pages.filter(p => !(p.at || []).length).length;
  const one = pages.length === 1 && (pages[0].at || []).length === 1;
  // One page: where it is, as this line has always said. More: how
  // many, and how many of them are not here; each says where it is.
  document.getElementById("sheet-where").textContent = one
    ? `${pages[0].at[0].file}, page ${pages[0].at[0].page} of that file`
    : `${pages.length} pages` + (lost ? `, ${lost} did not come back` : "");
  const holder = document.getElementById("sheet-holder");
  holder.textContent = "";
  for (const p of pages) {
    const copies = p.at || [];
    if (!copies.length) {
      const gone = document.createElement("div");
      gone.className = "sheet-page lost muted";
      gone.textContent = `Page ${p.n} did not come back`;
      holder.appendChild(gone);
      continue;
    }
    copies.forEach((where, i) => {
      const figure = document.createElement("figure");
      figure.className = "sheet-page";
      // A page matched by hand says so even alone: no code on it does,
      // and he may want to take it back.
      if (!one || where.byHand) {
        const say = document.createElement("figcaption");
        say.className = "muted";
        say.textContent = `Page ${p.n} \u00b7 ${where.file}, page ${where.page}`
          + (copies.length > 1 ? ` (copy ${i + 1})` : "")
          + (where.byHand ? " \u00b7 matched by hand" : "");
        if (where.byHand && unmatch) {
          const undo = document.createElement("button");
          undo.type = "button";
          undo.className = "act";
          undo.textContent = "Unmatch";
          undo.title = "Not this paper's: put the sheet back in Other pages";
          undo.onclick = () => unmatch(where, p.n);
          say.append(" ", undo);
        }
        figure.appendChild(say);
      }
      const img = document.createElement("img");
      img.alt = `page ${p.n} of ${who}'s ${row.skill}`;
      figure.appendChild(img);
      holder.appendChild(figure);
      api("/api/scan/sheet", where).then(out => {
        if (out) img.src = out.image;
        else img.replaceWith(document.createTextNode(
          "that page could not be opened."));
      });
    });
  }
  holder.scrollTop = 0;
  if (!box.open) box.showModal();
}

/* A Scans row's pages, for `openPages`. Every row carries them now; a
   row from a read made before 2026-12-01 had only its sheet's copies. */
function rowPages(row) {
  return row.pages || [{ n: 1, at: row.at || [] }];
}

/* Whether a row has anything to open. A paper that never came back
   has no page to show, so its pictures are not buttons. */
function hasPages(row) {
  return rowPages(row).some(p => (p.at || []).length);
}

// --------------------------------------------------------- the drill-in --

let cellOpen = null;
/* The cell last opened, as `openCell`'s arguments: what the rail's
   button brings back. */
let lastCell = null;

/* Which cell the panel is showing. `td` is kept so it can be lit
   while the panel is open and so stepping to the next student can
   walk the grid rather than re-sort it -- the grid already knows
   what order it is in and which rows are collapsed behind a band,
   and a second copy of that would be a second thing to get wrong. */
async function openCell(student, skill, cell, state, td) {
  litCell(null);
  cellOpen = { student, skill, td };
  litCell(td);

  const who = displayName(student, "progress") || student.sid;
  const whoEl = document.getElementById("cell-who");
  whoEl.textContent = who;
  // Allowed to be cut at this width, so recoverable by pointing.
  whoEl.title = who;
  document.getElementById("cell-where").textContent = student.section || "";
  document.getElementById("cell-slug").textContent = skill.slug;
  // A bank whose skill is titled with its own slug would otherwise
  // say "W5 W5". The pill is the slug, so the title only earns its
  // place when it says something the pill did not.
  const title = document.getElementById("cell-skill");
  title.textContent = skill.title === skill.slug ? "" : skill.title;
  // It is the one thing here allowed to be cut, so it has to be
  // recoverable by pointing at it.
  title.title = title.textContent;
  document.getElementById("cell-footsay").textContent = who;

  // The cell itself, repeated. Not a description of it: the same
  // glyph or fraction the grid drew, wearing the same state and tone
  // classes so it takes the same colour and the same highlight. A
  // cell that is amber in the grid is amber here, and a cell with no
  // mark shows nothing rather than a sentence saying so.
  const verdict = document.getElementById("cell-verdict");
  verdict.textContent = "";
  verdict.className = "flyout-verdict";
  if (state && state.kind !== "none") {
    verdict.classList.add(state.kind);
    if (state.tone) verdict.classList.add("tone-" + state.tone);
    const face = cellFace(state);
    if (face) verdict.appendChild(face);
    verdict.title = describeCell(student, skill, cell, state);
  }

  document.getElementById("cell-papers").textContent = "";
  document.getElementById("cell-none").hidden = true;
  lastCell = [student, skill, cell, state, td];
  setDock("cellside", "cellrail", true);
  keepCellInView();
  stepButtons();
  await drawCell();
}

/* Opening the panel takes 400px off the grid, so a cell near the
   right edge can fall outside it -- which would lose sight of the
   lit cell just as the overlay did by covering it, only by scrolling
   instead. `nearest` on both axes, so a cell already on screen does
   not move and the grid does not jump under him.

   Two frames, not one. Revealing the panel narrows the grid, and the
   browser then adjusts the scroller's own `scrollLeft` to keep it in
   range -- that adjustment lands after the first frame, so scrolling
   on the first frame is undone by it. Measured: one frame left the
   cell at x 1015 in a scroller ending at 984, and the same call by
   hand a moment later moved it to 934. */
function keepCellInView() {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (cellOpen && cellOpen.td && cellOpen.td.isConnected) {
      cellOpen.td.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }));
}

/* `now`: shut without the slide. Leaving the tab uses it -- the panel
   sits outside `#view-progress`, so hiding the view left it open over
   every other tab (his report, 2026-11-28), and sliding it out over
   the next tab would be the same bug for a fifth of a second. */
function closeCell(now = false) {
  litCell(null);
  cellOpen = null;
  if (now) {
    const side = document.getElementById("cellside");
    side.classList.add("out");
    side.hidden = true;
    document.getElementById("cellrail").hidden = true;
    return;
  }
  setDock("cellside", "cellrail", false);
}

function litCell(td) {
  if (!td) {
    for (const lit of document.querySelectorAll("#progress-grid td.cell.open")) {
      lit.classList.remove("open");
    }
    return;
  }
  td.classList.add("open");
}

/* The student above and the student below, as the grid is showing
   them now. A `tr` with no cells is a section band, so it is stepped
   over rather than opened. */
function cellNeighbour(step) {
  if (!cellOpen || !cellOpen.td || !cellOpen.td.isConnected) return null;
  const td = cellOpen.td;
  const at = td.cellIndex;
  let row = td.parentElement;
  for (;;) {
    row = step < 0 ? row.previousElementSibling : row.nextElementSibling;
    if (!row) return null;
    const next = row.cells && row.cells[at];
    if (next && next.classList.contains("cell")) return next;
  }
}

function stepButtons() {
  document.getElementById("cell-prev").disabled = !cellNeighbour(-1);
  document.getElementById("cell-next").disabled = !cellNeighbour(1);
}

function stepCell(step) {
  const next = cellNeighbour(step);
  if (next) next.click();
}

async function drawCell() {
  const { student, skill } = cellOpen;
  const out = await api("/api/progress/cell",
                        { sid: student.sid, slug: skill.slug });
  // The panel may have been closed, or moved to another student,
  // while the request was in the air.
  if (!out || !cellOpen || cellOpen.student.sid !== student.sid
      || cellOpen.skill.slug !== skill.slug) return;
  paintCell(out.papers, skill, student);
}

function paintCell(papers, skill, student) {
  const list = document.getElementById("cell-papers");
  list.textContent = "";
  const none = document.getElementById("cell-none");
  none.hidden = papers.length > 0;
  if (!papers.length) {
    // Not "no results": there is nothing to have a result about,
    // and the fix is a print job, not this panel.
    none.textContent = `${skill.slug} has never been printed for `
      + `${displayName(student, "progress") || student.sid}, so there is nothing to `
      + `record yet. Put it in a print job first.`;
    return;
  }
  for (const paper of papers) list.appendChild(cellPaper(paper));
}

/* Which tone the badge on a page wears. The same three the grid uses,
   so a cell and the attempt that produced it are the same colour. */
const OUTCOME_TONE = {
  passed: "passed", failed: "none-passed", queried: "query",
};

function cellPaper(paper) {
  const step = document.createElement("div");
  step.className = "flyout-step";

  const shot = document.createElement("div");
  shot.className = "flyout-shot";
  shot.appendChild(paperShot(paper));
  if (paper.outcome && OUTCOME_TONE[paper.outcome]) {
    const badge = document.createElement("div");
    badge.className = "flyout-badge " + OUTCOME_TONE[paper.outcome];
    badge.appendChild(icon(OUTCOME_GLYPH[paper.outcome]));
    shot.appendChild(badge);
  }

  const body = document.createElement("div");
  const when = document.createElement("div");
  when.className = "flyout-when";
  // The app's own date wording, which is the wording on the
  // confirmation the student ticked.
  when.textContent = spokenDay(paper.date) || paper.date;
  const run = document.createElement("div");
  run.className = "flyout-run";
  run.textContent = paper.title;
  // The seed is not drawn, so a rebuilt index no longer makes the
  // panel say something false about which paper this was -- but it
  // still means the stored seed is a fresh draw, and that is worth
  // knowing if you go looking for the exercise.
  if (paper.rebuilt) {
    run.title = "this run's index was rebuilt after it was printed, "
      + "so the seed on record is not the one that was printed";
  }
  body.append(when, run, cellTrack(paper));

  step.append(shot, body);
  return step;
}

/* The page, small, as the thing you click -- never the words "see
   the paper". A control standing in for a thing should look like the
   thing. Where nothing was scanned there is nothing to click, and
   the empty frame says so without a sentence.

   The picture is fetched per attempt rather than with the list: a
   panel is opened far more often than its pages are looked at, and
   the list has to be on screen before the first one arrives anyway. */
function paperShot(paper) {
  if (!paper.scan) {
    const none = document.createElement("div");
    none.className = "flyout-thumb none";
    none.title = "never scanned";
    return none;
  }
  const button = document.createElement("button");
  button.type = "button";
  button.className = "flyout-paper";
  button.title = "See the whole page";
  const img = document.createElement("img");
  img.className = "flyout-thumb";
  img.alt = "";
  button.appendChild(img);
  button.onclick = () => openCellSheet(paper);
  api("/api/scan/sheet",
      { file: paper.scan, page: paper.scanPage, thumb: true })
    .then(out => { if (out) img.src = out.image; });
  return button;
}

/* Every page of the paper, not only the one in the thumbnail. The
   thumbnail is its first page that came back, in printed order. */
function openCellSheet(paper) {
  const { student, skill } = cellOpen;
  openPages(
    { name: displayName(student, "progress") || student.sid,
      skill: skill.slug },
    paper.pages && paper.pages.length
      ? paper.pages
      : [{ n: 1, at: [{ file: paper.scan, page: paper.scanPage }] }]);
}

/* ---- the app's one choice control: the track (DESIGN 26.6) ----------
 *
 * "Pick one of a few" is this, everywhere: one pill, the choice filled
 * in place with the accent. It was four controls -- the Scans Mark
 * column, the same track built a second time for the Progress drill-in,
 * Answer keys' box of cells, and Seating's row of section buttons.
 *
 *   choices   [{ value, text | glyph, label, title }]
 *   value     the chosen one, or null for none yet
 *   onPick    (value) => ...
 *   size      "tight" (a step smaller) or "fill" (the segments share the
 *             width they are given), or nothing
 *   label     what the group is, for a screen reader
 *   el        a container already on the page, to fill rather than make
 *   box       an <input> to keep as the last segment ("any other number");
 *             it is left in place, so it keeps the focus while typing
 *   boxOn     true when the box holds the choice
 *
 * Returns the track; `setTrack` moves the choice without redrawing it.
 */
function makeTrack(spec) {
  const track = spec.el || document.createElement("div");
  track.classList.add("track");
  if (spec.size) track.classList.add(spec.size);
  track.setAttribute("role", "radiogroup");
  if (spec.label) track.setAttribute("aria-label", spec.label);
  for (const old of track.querySelectorAll(":scope > .trackpick")) old.remove();
  const end = spec.box || null;
  if (end && end.parentNode !== track) track.appendChild(end);
  for (const choice of spec.choices) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "trackpick";
    b.dataset.value = String(choice.value);
    if (choice.glyph) b.appendChild(icon(choice.glyph));
    else b.textContent = choice.text;
    if (choice.label) b.setAttribute("aria-label", choice.label);
    if (choice.title) b.title = choice.title;
    b.setAttribute("role", "radio");
    b.onclick = () => spec.onPick(choice.value);
    track.insertBefore(b, end);
  }
  setTrack(track, spec.value);
  if (end) {
    end.classList.add("trackbox");
    end.classList.toggle("on", Boolean(spec.boxOn));
  }
  return track;
}

function setTrack(track, value) {
  for (const b of track.querySelectorAll(":scope > .trackpick")) {
    const on = value !== null && value !== undefined && b.dataset.value === String(value);
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", on ? "true" : "false");
  }
}

/* ---- the app's one set of tabs (DESIGN 35.5) ----------------------------
 *
 * Folder tabs on top of a box (`.tabbox`, the next thing in the page):
 * the chosen tab is open into it. Not the track: a track picks a value,
 * tabs pick which of two views fills one space, and his look was that
 * a switch there "looks unprofessional".
 *
 * As WAI-ARIA has tabs: a tablist; Left and Right move between tabs and
 * choose as they go; only the chosen tab is a stop for Tab.
 *
 *   el       a container already on the page, to fill
 *   label    what the tabs choose between, for a screen reader
 *   tabs     [{ value, text }]
 *   value    the chosen one
 *   onPick   (value) => ...
 *
 * Returns `set(value)`, which moves the choice without calling onPick.
 */
function makeTabs({ el, label, tabs, value, onPick }) {
  el.textContent = "";
  el.className = "tabs";
  el.setAttribute("role", "tablist");
  el.setAttribute("aria-label", label);
  const buttons = tabs.map((tab, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "tab";
    b.textContent = tab.text;
    b.dataset.value = tab.value;
    b.setAttribute("role", "tab");
    b.onclick = () => pick(tab.value);
    b.onkeydown = (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      const j = (i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
      pick(tabs[j].value);
      buttons[j].focus();
    };
    el.appendChild(b);
    return b;
  });
  const set = (v) => {
    for (const b of buttons) {
      const on = b.dataset.value === v;
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
    }
  };
  const pick = (v) => { set(v); onPick(v); };
  set(value);
  return set;
}

/* The marks as a track's choices. "Did not sit it" is only an answer
   for a paper that is not here: a sheet that came back was sat,
   whatever is on it. The glyph alone; the word is the tooltip and the
   accessible name -- beside the glyph it spent the width the glyph
   saves. */
function markChoices(outcomes, cameBack) {
  return outcomes
    .filter(o => !(o.id === "absent" && cameBack))
    .map(o => ({ value: o.id, glyph: OUTCOME_GLYPH[o.id] || "query",
                 label: o.label, title: `${o.label} \u2014 ${o.mark}` }));
}

/* The mark track in the drill-in: the Scans table's, a step smaller. */
function cellTrack(paper) {
  return makeTrack({ choices: markChoices(OUTCOME_LIST, Boolean(paper.scan)),
                     value: paper.outcome, size: "tight", label: "Mark",
                     onPick: (id) => setCellOutcome(paper.runId, id) });
}

async function setCellOutcome(runId, outcome) {
  const { student, skill } = cellOpen;
  const out = await api("/api/progress/set", {
    runId, sid: student.sid, slug: skill.slug, outcome });
  if (!out || !cellOpen) return;
  // Saved as it is clicked. There is no draft here -- one click is
  // one decision about one paper -- and a Save button would be a
  // second state to get wrong.
  paintCell(out.papers, skill, student);
  toast("Saved.");
  // The grid behind is now wrong. Redrawn rather than patched: the
  // cell's state depends on counts, thresholds and which run the
  // pass came from, and three of those are the server's answer.
  //
  // Redrawing replaces every `td`, so the one the panel is holding
  // is no longer in the page. It is found again by where it was.
  const at = cellOpen.td
    ? { row: cellOpen.td.parentElement.rowIndex, col: cellOpen.td.cellIndex }
    : null;
  await loadProgress();
  if (!cellOpen) return;
  if (at) {
    const grid = document.getElementById("progress-grid");
    const row = grid && grid.rows[at.row];
    const td = row && row.cells[at.col];
    cellOpen.td = td && td.classList.contains("cell") ? td : null;
    litCell(cellOpen.td);
    keepCellInView();
  }
  stepButtons();
}

/* The four outcomes, as the review grid gets them from the server.
   Held here as well so the drill-in can be opened without a scan in
   hand -- which is the whole point of it. */
/* Which glyph each outcome wears. Keyed by the record's own ids,
   so the four names exist once. */
const OUTCOME_GLYPH = {
  passed: "pass", failed: "fail", queried: "query", absent: "absent",
};

const OUTCOME_LIST = [
  { id: "passed", label: "Passed", mark: "a tick" },
  { id: "queried", label: "Query", mark: "a ? beside the box" },
  { id: "failed", label: "Not passed", mark: "an empty box" },
  { id: "absent", label: "Did not sit it", mark: "no paper" },
];

/* The sentence a cell says when you point at it. Written out in full
   because the grid itself is deliberately almost wordless, and the
   one place to recover what a mark means is here. */
function describeCell(student, skill, cell, state) {
  const who = student.name || student.sid;
  const sat = state.sat;
  const tries = sat === 1 ? "1 sitting" : `${sat} sittings`;
  let said;
  if (state.kind === "passed") said = "passed";
  else if (state.kind === "part") {
    said = `${cell.passes} of ${skill.threshold} passes so far`;
  } else if (state.kind === "query") said = "last one is in question";
  else said = "no passes yet";
  // Absences are invisible to the grid and said here, which is the
  // one place a cell explains itself. A paper that never came back
  // is still something he may be holding.
  const a = cell.absents ? `, ${cell.absents} not sat` : "";
  const q = cell.queries && state.kind !== "query"
    ? `, ${cell.queries === 1 ? "one query" : cell.queries + " queries"}`
    : "";
  return `${who}, ${skill.slug}: ${said} \u2014 ${tries}${q}${a}`;
}

// ------------------------------------------------------------- overview --

/* The course's name, for the one or two places that need to say it in
   a sentence -- the Roster's empty state puts it in the `-c` flag of
   the command it offers. */
let courseName = "";

function renderOverview(summary) {
  /* The name alone. "MAT 106 - 45 active of 45" is three facts run
     together with a dash, which is the tic section 13.4 bans, and in a
     188px rail it truncated to "MAT 106 - 45 activ...". The counts are
     on the Roster, beside the people they count.

     Everything else this function did drew the Overview's eight cards.
     That tab went in stage 2, and the code stayed behind a
     `const cards = null; if (!cards) return;` -- thirteen unreachable
     lines, which is how a reader learns to distrust the file. */
  courseName = summary.name || "";
  document.getElementById("course-name").textContent = courseName;
}

// --------------------------------------------------------------- roster --

function key(index, field) { return index + ":" + field; }

/* One save bar per tab, and it is not on screen when there is nothing
 * to save.
 *
 * Four tabs had grown three arrangements of the same two buttons: the
 * Roster's in its toolbar, the Update form's inside one section (which
 * said they belonged to that section, and they did not -- the same save
 * writes the assessment fields above), Setup's with no Discard at all,
 * and the Print tab's in a bar that was always there, including when
 * both its buttons were disabled.
 *
 * A bar that appears only when dirty is the placement that was chosen,
 * and a disabled Save is a control that cannot say why it is disabled.
 * So the bar is absent instead.
 *
 * `shown` splits the two things that used to be one. Scans has a
 * control that belongs in the bar without anything being unsaved --
 * Start over, which puts down a stack that has been read and not yet
 * decided on -- so that tab passes a reason of its own. Left out, it
 * is "dirty", which is what every other tab means.
 */
function saveBar(view, dirty, what, shown = dirty) {
  const bar = document.getElementById(view + "-bar");
  bar.hidden = !shown;
  bar.querySelector(".dirty").textContent = dirty ? what : "";
  /* The bar is on one tab; the fact belongs to the app. A bar that
     hides itself when clean also hides itself when you have stepped
     over to another tab, so the rail carries a dot for every
     destination holding something unsaved. */
  const tab = document.querySelector(`.navrail button[data-view="${view}"]`);
  if (tab) tab.classList.toggle("unsaved", dirty);
  measureBar();
}

/* The bar is fixed to the bottom of the window, so the page has to pay
   for the space it covers -- otherwise it sits on the last row of
   whatever is open. **Only a bar in the view on screen counts**: a bar
   is never hidden by its view's own `hidden`, so a bar left showing on
   one tab used to pad every other tab too. `show` asks again on every
   switch. */
function measureBar() {
  document.body.classList.toggle("hasbar", Boolean(
    document.querySelector(".view:not([hidden]) .savebar:not([hidden])")));
}

function refreshDirty() {
  const n = pendingCount();
  saveBar("roster", n > 0,
          n === 1 ? "1 unsaved change" : `${n} unsaved changes`);
}

function cellInput(student, field, column) {
  const input = document.createElement("input");
  // Every cell holds one stored field as it is. The Name cell used to
  // show and accept "Surname, Given" and turn it round on the way in
  // (it was `unfileName`); with the parts in columns of their own, the order
  // is the column order and no text is ever reformatted (DESIGN 22).
  input.value = student[field] || "";
  input.spellcheck = false;
  // A blank name box is not missing data -- see `NAME_COLUMNS` -- so it
  // shows what stands in for it, greyed, rather than sitting blank.
  if (column && column.placeholder) input.placeholder = column.placeholder(student);
  input.oninput = () => {
    const k = key(student.index, field);
    const stored = input.value;
    if (stored === (student[field] || "")) {
      edits.delete(k);
    } else {
      edits.set(k, stored);
    }
    input.classList.toggle("changed", edits.has(k));
    refreshDirty();
  };
  return input;
}







// Text measurement, for sizing columns to what is actually in them.
let ruler = null;
function textWidth(text, font) {
  if (!ruler) ruler = document.createElement("canvas").getContext("2d");
  ruler.font = font;
  return ruler.measureText(String(text)).width;
}

const CELL_PADDING = 16 + 14;   // td padding, plus the input's own border/pad

/* `t` is a `makeTable`: its element, its columns, its saved widths. The
   Roster's until 2026-11-28, reaching for `#roster` and `COLUMNS`. */
function sizeColumns(t, rows) {
  const table = t.el();
  const COLUMNS = t.columns;
  const probe = table.querySelector("tbody td") || table.querySelector("th");
  if (!probe) return;
  const style = getComputedStyle(probe);
  const bodyFont = `${style.fontSize} ${style.fontFamily}`;
  const headStyle = getComputedStyle(table.querySelector("th"));
  // Headings are smaller but letter-spaced and upper-cased, so they are
  // measured with their own font and a little slack for the sort arrow.
  const headFont = `${headStyle.fontWeight} ${headStyle.fontSize} ${headStyle.fontFamily}`;

  let group = table.querySelector("colgroup");
  if (group) group.remove();
  group = document.createElement("colgroup");

  // A column holding nothing needs room for its heading and no more.
  // `Print as` is empty for every student on this roster and was
  // reserving 200px -- a fifth of the table -- to display nothing, while
  // Email was clipped and the drop button was off the right-hand edge.
  // So `min` is the comfortable width for a column *with* content, and
  // `floor` is what it may be squeezed to; an empty column starts at its
  // floor rather than being padded up to a width it has no use for.
  //
  // **A heading is measured as it is drawn at its widest**: bold (the
  // primary sort), letter-spaced, upper-cased, with its arrow and rank
  // ("LAST ↓ 2"), the cell's own padding, and the name switch where the
  // column carries one. Measuring the bare label in the heading's normal
  // weight under-counted every column. Section came out at 74px for a
  // heading that needs 96; the browser took the difference from the
  // name columns, so a frozen column ended 2px short of where the next
  // one stuck (a see-through strip) and "LAST ↓ 1" lost its end to "..."
  // beside the switch (2026-11-20).
  const sortProbe = table.querySelector("thead button.sort");
  const sortStyle = sortProbe ? getComputedStyle(sortProbe) : headStyle;
  const spacing = parseFloat(sortStyle.letterSpacing) || 0;
  const boldHead = `700 ${sortStyle.fontSize} ${sortStyle.fontFamily}`;
  const headPad = (parseFloat(headStyle.paddingLeft) || 0)
                + (parseFloat(headStyle.paddingRight) || 0);
  // The 20px switch and the --s3 gap that keeps it off the heading text
  // (style.css, `th .namefmt`). "Too tight against the text" (2026-11-20).
  const SWITCH_ROOM = 20 + 12;
  const headWidth = (c) => {
    if (!c.label) return textWidth("", headFont) + 18;     // the actions strip
    const text = (c.label + " ↓ 2").toUpperCase();
    return Math.ceil(textWidth(text, boldHead) + spacing * text.length)
      + headPad + (c.headExtra ? SWITCH_ROOM : 0) + 4;
  };
  const heads = COLUMNS.map(headWidth);
  const floors = COLUMNS.map((c, i) => Math.max(heads[i], c.floor ?? c.min));

  const want = COLUMNS.map((column, i) => {
    let widest = heads[i];
    let anyContent = false;
    for (const student of rows) {
      const value = column.value ? column.value(student)
                  : column.text ? column.text(student)
                  : (student[column.key] || "");
      if (value) anyContent = true;
      widest = Math.max(widest, textWidth(value, bodyFont) + CELL_PADDING);
    }
    const low = anyContent ? Math.max(column.min, floors[i]) : floors[i];
    return Math.round(Math.min(column.max, Math.max(low, widest)));
  });

  // A width he dragged is his, and nothing below moves it: not the
  // growing, not the shrinking. Never narrower than its heading needs.
  const held = COLUMNS.map((c, i) => {
    const px = t.widths[c.key];
    if (!px) return false;
    want[i] = Math.max(floors[i], Math.round(px));
    return true;
  });

  // A hidden view measures zero, and zero is not a narrow window. Sized
  // at boot while the tab was still hidden, every column came out at its
  // floor and stayed there once the tab was shown -- 594px of table in a
  // 704px scroller, which is the ragged right edge this pass set out to
  // fix. `show()` re-renders on reveal; this is the belt.
  const room = table.parentElement.clientWidth;
  let gap = room > 0 ? room - want.reduce((a, b) => a + b, 0) : 0;

  if (gap > 0) {
    // **Spare room goes into the table, not beside it.** A 1100px header
    // with an 867px table under it looked like the table had failed to
    // load. Only `grow` columns take it: stretching Section to 300px
    // makes a worse table, not a bigger one.
    const growers = COLUMNS.map((c, i) => i)
      .filter(i => COLUMNS[i].grow && !held[i]);
    for (let pass = 0; pass < 3 && gap > 0; pass += 1) {
      const room_left = growers.filter(i => want[i] < COLUMNS[i].max);
      if (!room_left.length) break;
      const each = Math.floor(gap / room_left.length) || 1;
      for (const i of room_left) {
        if (gap <= 0) break;
        const give = Math.min(each, COLUMNS[i].max - want[i], gap);
        want[i] += give;
        gap -= give;
      }
    }
    // Everything is at its max and there is still room. Rather than
    // leave a ragged right edge, the last growing column takes the rest,
    // so the table's edge lines up with the heading above it.
    if (gap > 0 && growers.length) want[growers[growers.length - 1]] += gap;
  } else if (gap < 0) {
    // **Shrink to fit before deciding to scroll.** The content widths
    // came to 884px in an 875px scroller, so a scrollbar ran the width
    // of the roster and moved it nine pixels -- which reads as broken
    // rather than as "there is more to the right".
    //
    // Widest slack first: nine pixels off an email is invisible, off
    // Section it is a third of the column. Down to `floor` and no
    // further; past that the table genuinely does not fit and scrolls,
    // which is survivable now that Name and the actions are pinned.
    let excess = -gap;
    // Nor the frozen names: they are the columns that stay on screen while
    // the rest scroll, so a narrow window scrolls the others rather than
    // cutting a name short (2026-11-20).
    const frozen = (c) => /^left\d?$/.test(pinOf(c));
    const order = want
      .map((px, i) => ({ i, slack: held[i] || frozen(COLUMNS[i]) ? 0
                                   : px - floors[i] }))
      .filter(c => c.slack > 0)
      .sort((a, b) => b.slack - a.slack);
    for (const c of order) {
      if (excess <= 0) break;
      const give = Math.min(c.slack, excess);
      want[c.i] -= give;
      excess -= give;
    }
  }

  let total = 0;
  for (let i = 0; i < COLUMNS.length; i += 1) {
    const col = document.createElement("col");
    col.style.width = want[i] + "px";
    total += want[i];
    group.appendChild(col);
  }
  table.insertBefore(group, table.firstChild);
  // Without this the widths are only proportions. A `table-layout: fixed`
  // table cannot be wider than its container, so in a narrow window the
  // browser squashes every column to fit -- 814px of columns became 482 --
  // and the scroller has nothing to scroll because the table never
  // overflows. Setting the sum as a floor is what makes it overflow, and
  // therefore what makes the scrollbar appear.
  table.style.minWidth = total + "px";
  // **And as the width.** `table-layout: fixed` applies only to a table
  // whose width is not `auto`; with `auto` the browser laid the columns
  // out by their content and quietly moved width between them, so no
  // `<col>` was the width it said (2026-11-20).
  table.style.width = total + "px";

  pinOffsets(table, want);
}

/* Where each frozen column after the first sticks: where the ones
 * before it *end*, read off the page rather than taken from a plan, so
 * they can never drift apart and leave a strip between them. `planned`
 * (widths by column index) stands in only while the view is hidden and
 * measures nothing. Sets `--pin2`, `--pin3`, ... on the table, which
 * the `pinleft2`, `pinleft3`, ... rules read.
 *
 * The Roster's, which set `--pin2` alone; the Print tab freezes three
 * columns (tick, #, Name) and the two now share this. */
function pinOffsets(table, planned = []) {
  let at = 0;
  [...table.querySelectorAll("thead th")].forEach((th, i) => {
    // `pinleft` is the first, `pinleftN` the Nth, as `makeTable` numbers.
    const m = [...th.classList].map(c => /^pinleft(\d?)$/.exec(c)).find(Boolean);
    const n = m ? Number(m[1] || 1) : 0;
    if (!n) return;
    if (n > 1) table.style.setProperty("--pin" + n, at + "px");
    const drawn = th.getBoundingClientRect().width;
    at += drawn > 0 ? drawn : (planned[i] || 0);
  });
}

/* ---- the app's one table (DESIGN 24) ---------------------------------
 *
 * Every tab's table is one of these. A tab hands it a description and
 * gets back `render()`; what the table *does* -- sort, band, freeze,
 * size, draw a row -- is here once, and what it *means* stays in the tab
 * as the columns and their `cell` functions.
 *
 *   el          () => the <table>
 *   key         names it: shut bands ("<key>:section:820") and saved
 *               widths ("<key>Widths")
 *   columns     as `makeSorter` reads them, plus:
 *                 cell(row, td, column)  what goes in the cell; returns a
 *                                        node, or fills `td` itself
 *                 text(row)              the text, when there is no `cell`
 *                 pin: "left"            frozen. The table numbers the
 *                                        frozen columns itself, so a tab
 *                                        never writes `left2`
 *                 pin: "right"           frozen at the right
 *                 fixed: true            frozen but not draggable
 *                 rowHead: true          drawn as a <th scope="row">
 *   defaults, resetTitle   the sort, as `makeSorter`
 *   rows()      the rows, unsorted
 *   bands       true to band by section wherever the sorted rows run one
 *               section after another (the Roster's rule, everywhere)
 *   noun        what a band counts, when not students ("paper")
 *   lead(rows, run)  a first cell for a band, such as Print's tick
 *   tail()      groups always at the bottom, never mixed with the rest:
 *               [{ section, key, rows, noun, always, sorted }]
 *   rowClass(row), rowDone(tr, row)   a row's class; anything after
 *   before(), headDone(tr), after(body, span), done(shown)   hooks
 *   size        true: columns are measured and squeezed (`sizeColumns`),
 *               and frozen columns get the drag grip. Otherwise the
 *               browser lays the table out.
 *   redraw()    what a sort, a band or a drag redraws through, when the
 *               tab draws more than the table (the Roster's count)
 */
function makeTable(spec) {
  const t = {
    key: spec.key,
    columns: spec.columns,
    el: spec.el,
    widths: loadWidths(spec.key),
    shown: [],
    pinLimit: Infinity,
  };
  t.redraw = () => (spec.redraw ? spec.redraw() : t.render());
  t.sorter = makeSorter({ columns: spec.columns, defaults: spec.defaults || [],
                          redraw: t.redraw, resetTitle: spec.resetTitle });

  /* Numbers the frozen columns, and marks the last of them `edge`: the
     hairline down the frozen block's right side is drawn on that one
     column, by one rule (`.pinedge`), whichever column it is today.

     A column's `pin: "left"` is a wish; `pinNow` is what it is this
     render. The first `t.pinLimit` wishes are frozen and the rest are
     thawed by the cap (`fitPins`, DESIGN 26.10) and scroll. */
  function numberPins() {
    let n = 0;
    let last = null;
    for (const c of t.columns) {
      c.edge = false;
      c.pinNow = c.pin === "right" ? "right" : "";
      if (!/^left\d?$/.test(c.pin || "")) continue;
      n += 1;
      if (n > t.pinLimit) continue;
      c.pinNow = n === 1 ? "left" : "left" + n;
      last = c;
    }
    if (last) last.edge = true;
  }

  /* **The cap** (DESIGN 26.10): the frozen block is at most a third of
     what its scroller shows. Measured from the headings once drawn, so
     a thawed column, drawn in its place like any other, is measured too
     and freezes again when there is room. The leading name never thaws,
     nor anything before it: the frozen block is there to say whose row
     it is. Redraws only when the answer changes. */
  function fitPins() {
    const table = t.el();
    const scroller = scrollerOf(table);
    const room = scroller ? scroller.clientWidth : 0;
    if (!room || !table.tHead) return;     // hidden: measures nothing
    const heads = [...table.tHead.rows[0].children];
    const wished = [];
    t.columns.forEach((c, i) => {
      if (/^left\d?$/.test(c.pin || "")) wished.push({ c, th: heads[i] });
    });
    if (!wished.length) return;
    // The Roster's names are its own columns, with no `namePart`; its
    // first frozen column is its leading name.
    const lead = wished.findIndex(w => w.c.namePart && w.c.leads);
    const least = (lead >= 0 ? lead : 0) + 1;
    let used = 0;
    let keep = 0;
    for (const w of wished) {
      used += w.th ? w.th.getBoundingClientRect().width : 0;
      if (keep >= least && used > room * PIN_SHARE) break;
      keep += 1;
    }
    const limit = keep >= wished.length ? Infinity : keep;
    if (limit === t.pinLimit || t.fitting) return;
    t.pinLimit = limit;
    // Once: the redraw's own fit measures the same headings, and must
    // not set off another.
    t.fitting = true;
    try { t.redraw(); } finally { t.fitting = false; }
  }

  function drawRow(row) {
    const tr = document.createElement("tr");
    const cls = spec.rowClass ? spec.rowClass(row) : "";
    if (cls) tr.className = cls;
    for (const column of t.columns) {
      const cell = document.createElement(column.rowHead ? "th" : "td");
      if (column.rowHead) cell.scope = "row";
      if (column.cls) cell.className = column.cls;
      if (pinOf(column)) cell.classList.add("pin" + pinOf(column));
      if (column.edge) cell.classList.add("pinedge");
      if (column.cell) {
        const made = column.cell(row, cell, column);
        if (made) cell.appendChild(made);
      } else {
        const value = column.text ? column.text(row) : (row[column.key] ?? "");
        cell.textContent = value;
        // Clamped columns clip; the whole value is a hover away.
        cell.title = value;
      }
      tr.appendChild(cell);
    }
    if (spec.rowDone) spec.rowDone(tr, row);
    return tr;
  }

  t.render = () => {
    if (spec.before) spec.before();
    placeNameColumns(t.columns);
    numberPins();
    const table = t.el();
    // The app's one roominess (DESIGN 24.6) is drawn on this class.
    table.classList.add("dtable");
    const head = table.tHead || table.createTHead();
    const headRow = head.rows[0] || head.insertRow();
    t.sorter.header(headRow);
    if (spec.size) {
      t.columns.forEach((column, i) => {
        if (/^left\d?$/.test(pinOf(column)) && !column.fixed) {
          addColumnGrip(t, headRow.children[i], column);
        }
      });
    }
    if (spec.headDone) spec.headDone(headRow);

    const body = table.tBodies[0] || table.createTBody();
    body.textContent = "";
    const span = t.columns.length;
    const shown = [];
    const main = t.sorter.apply(spec.rows());
    const runs = spec.bands ? (sectionRuns(main, t.key + ":") || []) : [];
    // What a band counts, "student" unless the table says otherwise.
    for (const run of runs) run.noun = spec.noun;
    const lead = (rows, run) => (spec.lead ? spec.lead(rows, run) : undefined);
    let at = 0;
    let shut = false;
    main.forEach((row, i) => {
      if (at < runs.length && runs[at].start === i) {
        const run = runs[at];
        at += 1;
        body.appendChild(sectionBand(run, span, t.redraw,
          lead(main.slice(run.start, run.start + run.count), run)));
        shut = bandShut(run.key);
      }
      if (!shut) { body.appendChild(drawRow(row)); shown.push(row); }
    });
    for (const group of (spec.tail ? spec.tail() : [])) {
      if (!group.rows.length && !group.always) continue;
      const rows = group.sorted === false ? group.rows : t.sorter.apply(group.rows);
      body.appendChild(sectionBand({ ...group, count: rows.length }, span,
                                   t.redraw, lead(rows, group)));
      if (bandShut(group.key)) continue;
      for (const row of rows) { body.appendChild(drawRow(row)); shown.push(row); }
    }
    if (spec.after) spec.after(body, span);
    t.shown = shown;
    // After the rows exist, so the measurements use the real fonts.
    if (spec.size) sizeColumns(t, shown);
    else pinOffsets(table);
    if (spec.done) spec.done(shown);
    const scroller = scrollerOf(table);
    if (scroller && t.watching !== scroller) {
      t.watching = scroller;
      new ResizeObserver(() => fitPins()).observe(scroller);
    }
    fitPins();
  };
  return t;
}

/* The frozen block's share of its scroller's width (DESIGN 26.10). */
const PIN_SHARE = 1 / 3;

/* Where a column is frozen this render -- "left", "left2", ..., "right"
   or "" -- once a `makeTable` has decided; the wish (`pin`) before. */
function pinOf(column) {
  return (column.pinNow ?? column.pin) || "";
}

/* The box a table scrolls sideways in: the nearest ancestor that
   scrolls. The frozen columns stick to it, so it is what they are a
   share of. */
function scrollerOf(el) {
  for (let up = el.parentElement; up; up = up.parentElement) {
    const x = getComputedStyle(up).overflowX;
    if (x === "auto" || x === "scroll") return up;
  }
  return null;
}

/* Widths he has dragged frozen columns to, by column key, one store per
 * table: `<key>Widths`, so the Roster's are still `rosterWidths`, where
 * they were saved before tables were shared. Per viewer and per
 * browser, like the name order: how wide a column reads is a property
 * of this screen, not of the course. */
function loadWidths(key) {
  try { return JSON.parse(localStorage.getItem(key + "Widths") || "{}") || {}; }
  catch (err) { return {}; }
}

function saveWidths(t) {
  try { localStorage.setItem(t.key + "Widths", JSON.stringify(t.widths)); }
  catch (err) { /* a private window still gets a working table */ }
}

/* A handle on the right edge of a frozen heading. Drag to widen a
 * column whose long names are cut off; double-click to give the column
 * back to the sizer. The live resize goes through `sizeColumns` itself,
 * so the next frozen column's sticking point follows the drag. */
function addColumnGrip(t, th, column) {
  const grip = document.createElement("span");
  grip.className = "colgrip";
  grip.title = "Drag to resize. Double-click to fit it again.";
  grip.addEventListener("click", e => e.stopPropagation());
  grip.addEventListener("dblclick", (e) => {
    e.stopPropagation();
    delete t.widths[column.key];
    saveWidths(t);
    t.redraw();
  });
  grip.addEventListener("pointerdown", (down) => {
    down.preventDefault();
    down.stopPropagation();
    grip.setPointerCapture(down.pointerId);
    const start = th.getBoundingClientRect().width;
    let moved = false;
    const move = (e) => {
      if (Math.abs(e.clientX - down.clientX) < 2 && !moved) return;
      moved = true;
      t.widths[column.key] = Math.max(40, start + e.clientX - down.clientX);
      sizeColumns(t, t.shown);
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      // **A press that never moved is not a resize.** It used to keep the
      // current width as his and redraw the heading row, which pinned a
      // column he had only clicked -- and replaced the handle between
      // the two clicks of a double-click, so "fit it again" never fired.
      if (!moved) return;
      // What the sizer actually gave it, floor included, is what is kept.
      t.widths[column.key] = Math.round(th.getBoundingClientRect().width);
      saveWidths(t);
      t.redraw();
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  });
  th.appendChild(grip);
}



/* The Roster with nothing in it, or nothing left after a filter.
 *
 * Three states and three different ways out, which is the point of
 * writing them separately: "this roster is empty" told the reader a
 * thing the blank screen had already said.
 *
 * Importing is still a command rather than a button, so the command is
 * what it offers -- with the course name already in it, because the
 * `-c` flag is the part people get wrong. When the class-list import
 * becomes a screen (see section 14.6 -- the LMS id arrives the same
 * way), this becomes a button and the command goes.
 */
function renderRosterEmpty(hasRows) {
  const box = document.getElementById("roster-empty");
  box.hidden = hasRows;
  box.textContent = "";
  if (hasRows) return;
  box.className = "emptystate";

  const lead = document.createElement("strong");
  lead.className = "lead";
  const say = (text) => box.appendChild(document.createTextNode(text));

  if (!students.length) {
    lead.textContent = "No students yet";
    box.append(lead);
    say("A class list from the registrar or the LMS fills this in. ");
    const cmd = document.createElement("code");
    cmd.textContent =
      `checkit-printit roster import -c "${courseName || "<course>"}" `
      + `classlist.csv`;
    box.appendChild(cmd);
    return;
  }

  lead.textContent = "Everyone here is dropped";
  box.append(lead);
  say("Nothing will print. ");
  const show = document.createElement("button");
  show.className = "act";
  show.textContent = "Open the dropped list";
  show.onclick = () => { shutBands.delete(DROPPED_BAND); renderRoster(); };
  box.appendChild(show);
}

/* Runs of one section, in the order the rows are already in.
 *
 * `45 students - 22 in 820 - 23 in 830` is the banned shape, and the
 * reason it was reached for is that no layout existed for the facts. The
 * layout is this: a section's count belongs beside that section's rows,
 * so each run of rows gets a band carrying its name and its size, and
 * only the whole-table total stays in the page header.
 *
 * Returns null when the rows are not grouped by section -- sorted by
 * email, 820 and 830 interleave, and a band every few rows would be
 * noise rather than structure. Tested on the sorted rows themselves
 * rather than on `sorts[0].key`, so it stays right for a descending
 * section sort, for one section, and for a sort that happens to group
 * them anyway.
 */
/* Sorting only reorders what is displayed. Edits are keyed to each
   student's own index, not to a row position, so they survive it.
   Applied to each group separately -- see `renderRoster`. */


/* Which bands are shut. Dropped starts shut, because it is a list of
   people who are not in the class any more and it should not be the
   first thing the roster shows. */
const DROPPED_BAND = "\u0000dropped";
/* Delisted runs start shut for the same reason: out of the way is what
   delisting asked for. */
const DELISTED_BAND = "runs:delisted";
let shutBands = new Set([DROPPED_BAND, DELISTED_BAND]);

function bandShut(key) { return shutBands.has(key); }

function toggleBand(key, redraw) {
  if (shutBands.has(key)) shutBands.delete(key);
  else shutBands.add(key);
  redraw();
}

/* `prefix` keeps one table's shut bands out of another's. Progress and
   the Roster both group by section and both have an 820; without it,
   folding 820 away on one tab folds it on the other, which is a
   surprise rather than a shared preference. */
function sectionRuns(rows, prefix = "") {
  if (!rows.length) return null;
  const runs = [];
  for (const student of rows) {
    const name = student.section || "";
    const last = runs[runs.length - 1];
    if (last && last.section === name) last.count += 1;
    else runs.push({ section: name, key: prefix + "section:" + name, count: 1,
                     start: runs.reduce((a, r) => a + r.count, 0) });
  }
  // One run is the whole table, so the band would say what the header
  // already says. A section appearing twice means the rows are not
  // grouped, and the bands would be lying about structure.
  const names = runs.map(r => r.section);
  if (runs.length < 2 || new Set(names).size !== names.length) return null;
  return runs;
}

/* A band: the whole row is the control that opens and shuts its group.
 *
 * The count used to be a floated span, which put it above the name's
 * baseline. The row is a flex line now, so the two sit on one.
 */
/* `lead`, when given, is a cell of the table's own put before the band
 * -- the Print tab's tick for the whole section -- and the band spans
 * one column fewer. `run.noun` names what is counted, "student" when
 * absent: the Print tab's spares are a band of their own. */
function sectionBand(run, span, redraw, lead) {
  const tr = document.createElement("tr");
  // `secband`, not `band`: seating.css owns `.band` for its selection
  // rectangle, and `position: absolute` on a <tr> drops it out of the table.
  tr.className = "secband";
  if (lead) tr.appendChild(lead);
  const td = document.createElement("td");
  // Given, not `COLUMNS.length`: the Roster is not the only table with
  // sections in it any more, and a band that spans the wrong number of
  // columns leaves a hole at the end of the row.
  td.colSpan = lead ? span - 1 : span;

  const shut = bandShut(run.key);
  const button = document.createElement("button");
  button.className = "bandtoggle";
  button.type = "button";
  button.setAttribute("aria-expanded", String(!shut));

  const name = document.createElement("span");
  name.className = "secband-name";
  name.textContent = run.section || "no section";

  const count = document.createElement("span");
  count.className = "secband-count";
  // "22 students", not "22": the bare number was ambiguous against a
  // table whose other numbers are ids and seeds.
  const noun = run.noun || "student";
  count.textContent = `${run.count} ${noun}${run.count === 1 ? "" : "s"}`;

  /* **The band is measured against the viewport, not against the
   * table.** His words, and they name the thing exactly: this row is
   * not part of the table from a measurement standpoint. It is a
   * label for the rows under it, and a label should sit across what
   * you can see.
   *
   * Two wrong answers came before this one.
   *
   * Pinning only the left end moved the name to the viewport edge and
   * left the count at `margin-left: auto` out on the table's own
   * right edge -- 1,255px out, so it appeared only at the end of a
   * scroll. Making the whole band static put both back in the table's
   * coordinates, so the section name itself scrolled away. Neither is
   * what a band is for, and the second was argued from the pinned
   * `Sec` column making the band redundant -- which answers "can you
   * still tell which section a row is in" and not "can you read the
   * band", the question actually being asked.
   *
   * So both ends stick, each to its own edge of the scrollport: the
   * name and its chevron at the left, the count at the right. The
   * button still spans the whole row, because the whole band is the
   * control that opens and shuts the group. Nothing moves at any
   * scroll position, because the thresholds are set to the padding
   * the pair already rests on -- see `.secband-label`. A sticky
   * threshold that disagrees with the resting inset is what produced
   * the 12px wiggle he saw.
   */
  const label = document.createElement("span");
  label.className = "secband-label";
  label.append(icon("chev"), name);

  button.append(label, count);
  // A group that needs a sentence says it here, on hover (Delisted).
  if (run.title) button.title = run.title;
  button.onclick = () => toggleBand(run.key, redraw);
  if (shut) tr.classList.add("shut");
  td.appendChild(button);
  tr.appendChild(td);
  return tr;
}

function renderRoster() {
  rosterTable.render();
  const active = students.filter(s => !isDropped(s));
  const shown = rosterTable.shown;

  /* The class, which is the one count about the whole table. The
     per-section numbers are on their bands and the dropped count is on
     its own, each beside the rows it describes.

     Counting `active` rather than what is on screen: `shown` shrinks
     when a band is shut, and a total that changes because you folded
     something away is not a total. */
  document.getElementById("roster-count").textContent = active.length
    ? `${active.length} student${active.length === 1 ? "" : "s"}`
    : "";

  renderRosterEmpty(shown.length > 0);
}

/* Mark a student dropped or restored. Nothing is written until Save.
 *
 * Pressing it twice puts them back where they started, so the entry
 * goes rather than recording a change that is not one.
 */
function drop(student, dropped) {
  if (Boolean(student.dropped) === dropped) pendingDrops.delete(student.index);
  else pendingDrops.set(student.index, dropped);
  // Opened, so the student is visible where they have just gone rather
  // than vanishing into a band that is shut by default.
  if (dropped) shutBands.delete(DROPPED_BAND);
  renderRoster();
  refreshDirty();
}

async function applyDrops() {
  /* Drops before edits, and by the name the file still holds: the drop
     call matches on name, so a rename saved first would leave it
     looking for somebody who is no longer there. Nothing here renames
     anyone, so the names are still the stored ones. */
  let done = 0;
  for (const [index, dropped] of pendingDrops) {
    const student = students.find(s => s.index === index);
    if (!student) continue;
    const data = await api("/api/roster/drop",
                           { who: student.name, dropped });
    students = data.students;
    done += 1;
  }
  pendingDrops.clear();
  return done;
}

async function save() {
  const payload = [...edits.entries()].map(([k, value]) => {
    const [index, field] = k.split(":");
    return { index: Number(index), field, value };
  });
  const seats = [...pendingDrops.values()].filter(Boolean).length;
  try {
    const dropped = await applyDrops();
    if (payload.length) {
      const data = await api("/api/roster/save", { edits: payload });
      students = data.students;
    }
    const n = payload.length + dropped;
    edits.clear();
    renderRoster();
    refreshDirty();
    toast(`Saved ${n} change${n === 1 ? "" : "s"}`
      + (seats ? `. ${seats === 1 ? "A seat is" : seats + " seats are"} now `
                 + `empty — restoring does not give one back.` : ""));
  } catch (err) {
    // A drop may have gone through before a later one failed, so redraw
    // from whatever the server last returned rather than leave the
    // table showing a state nothing is in.
    renderRoster();
    refreshDirty();
    toast(err.message, true);
  }
}

function revert() {
  edits.clear();
  pendingDrops.clear();
  renderRoster();
  refreshDirty();
  toast("Discarded");
}

// --------------------------------------------------------------- skills --

let skills = null;            // the last state the server reported
let openNow = new Set();      // the checkboxes, before saving
let assessment = {};          // the fields, before saving
let previewTimer = null;

function assessmentInputs() {
  return {
    name: document.getElementById("a-name"),
    date: document.getElementById("a-date"),
    due: document.getElementById("a-due"),
    choose: document.getElementById("a-choose"),
    limit: document.getElementById("a-limit"),
  };
}

function readAssessment() {
  const f = assessmentInputs();
  const unlimited = f.limit.value === ANY;
  return {
    name: f.name.value,
    date: f.date.value,
    // The browser's datetime-local gives "2026-10-01T23:59"; the file wants
    // seconds, and as_datetime accepts either.
    due: f.due.value,
    // Zero is how the file says "as many as they like"; the dropdown says it
    // in words and the count disappears.
    choose: unlimited ? 0 : Number(f.choose.value || 1),
    limit: unlimited ? (skills ? skills.assessment.limit : "at most")
                     : f.limit.value,
  };
}

function syncLimitControls() {
  const f = assessmentInputs();
  const unlimited = f.limit.value === ANY;
  document.getElementById("choose-wrap").hidden = unlimited;
  if (!unlimited && Number(f.choose.value || 0) < 1) f.choose.value = 1;
}

function sameMinute(a, b) {
  /* The file says "2026-10-01 23:59:00" and a datetime-local input reads
     back "2026-10-01T23:59". Compared raw they never match, which left the
     form dirty the instant it loaded -- Save lit before anything had been
     touched, and so meaning nothing when something had. */
  const tidy = (v) => String(v || "").replace("T", " ").slice(0, 16);
  return tidy(a) === tidy(b);
}

function skillsDirty() {
  /* `skillsDrawn`, not just `skills`. The data is prefetched at boot
     and `assessment` is not filled until the tab is drawn, so a tab
     nobody has opened compared the server's values against an empty
     object and reported every field as changed. Harmless while only
     the save bar asked -- it is only drawn after `loadSkills` -- and
     not harmless once `pendingElsewhere` started asking cold, where it
     warned about unsaved work that did not exist. */
  if (!skills || !skillsDrawn) return false;
  const was = skills.assessment;
  const now = assessment;
  const sameFields = ["name", "date", "limit"].every(k => (was[k] || "") === (now[k] || ""))
    && Number(was.choose || 0) === Number(now.choose || 0)
    && sameMinute(was.due, now.due);
  const sameOpen = skills.open.length === openNow.size
    && skills.open.every(s => openNow.has(s));
  return !(sameFields && sameOpen);
}

function refreshSkillsDirty() {
  const dirty = skillsDirty();
  saveBar("form", dirty, "unsaved changes to this assessment");
  // No dash: the count is its own thing on the header row, not a
  // continuation of the heading's sentence.
  document.getElementById("open-count").textContent =
    `${openNow.size} of ${skills ? skills.skills.length : 0}`;
}

// "any number" is a choice in the dropdown rather than a zero typed into
// the count. The file still stores choose = 0 for it -- that is the format
// and the retired script's convention -- but nobody has to know that to use
// the form.
const ANY = "any number";

function fakeCheckbox() {
  /* Not a real input: it must look like the form without inviting a click
     that would do nothing. */
  const box = document.createElement("span");
  box.className = "fauxbox";
  box.setAttribute("aria-hidden", "true");
  return box;
}

function card(title) {
  const d = document.createElement("div");
  d.className = "fcard";
  if (title) {
    const h = document.createElement("div");
    h.className = "fcard-title";
    h.textContent = title;
    d.appendChild(h);
  }
  return d;
}

function renderWording(parts) {
  /* The whole form, top to bottom, from the server's `preview`: the fixed
     boilerplate and the wording a push derives, in the order a student
     meets them. */
  const box = document.getElementById("wording");
  box.textContent = "";
  box.classList.remove("loading");

  for (const part of parts) {
    if (part.kind === "form-title") {
      const head = document.createElement("div");
      head.className = "fhead";
      const h = document.createElement("div");
      h.className = "fhead-title";
      h.textContent = part.title;
      head.appendChild(h);
      box.appendChild(head);
      continue;
    }
    if (part.kind === "form-description") {
      const last = box.querySelector(".fhead");
      const d = document.createElement("div");
      d.className = "fhead-desc";
      d.textContent = part.body;
      (last || box).appendChild(d);
      continue;
    }

    const cardEl = card(part.title);
    if (part.missing) cardEl.classList.add("needs-text");

    // Required items are marked, because an instructor editing the
    // boilerplate later needs to know which two cannot be left out.
    if (part.required) {
      const tag = document.createElement("span");
      tag.className = "fkind";
      tag.textContent = "Required";
      tag.title = part.note;
      cardEl.insertBefore(tag, cardEl.firstChild);
    }

    if (part.body) {
      const p = document.createElement("p");
      p.className = "fcard-text";
      p.textContent = part.body;
      cardEl.appendChild(p);
    }
    for (const option of part.options) {
      const opt = document.createElement("label");
      opt.className = "fopt";
      opt.append(fakeCheckbox(), document.createTextNode(option));
      cardEl.appendChild(opt);
    }
    if (part.footnote) {
      const p = document.createElement("p");
      p.className = "fcard-text muted rule";
      p.textContent = part.footnote;
      cardEl.appendChild(p);
    }
    if (part.missing) {
      const p = document.createElement("p");
      p.className = "fnote";
      p.textContent = "printit has no text for this section yet. It is on "
        + "the live form, added by hand; the boilerplate editor will own it.";
      cardEl.appendChild(p);
    }
    box.appendChild(cardEl);
  }
}

async function refreshPreview() {
  /* Debounced: the wording comes from the server so there is exactly one
     implementation of it, and a request per keystroke would be silly. */
  clearTimeout(previewTimer);
  previewTimer = setTimeout(async () => {
    try {
      const data = await api("/api/skills/preview",
        { assessment: readAssessment(), open: [...openNow] });
      renderWording(data.preview);
    } catch (err) { toast(err.message, true); }
  }, 250);
}

function renderSkills() {
  const list = document.getElementById("skill-list");
  list.textContent = "";
  list.classList.remove("loading");
  for (const s of skills.skills) {
    const label = document.createElement("label");
    label.className = "skill" + (s.inBank ? "" : " orphan");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = openNow.has(s.slug);
    box.onchange = () => {
      if (box.checked) openNow.add(s.slug); else openNow.delete(s.slug);
      label.classList.toggle("on", box.checked);
      refreshSkillsDirty();
      refreshPreview();
    };
    label.classList.toggle("on", box.checked);
    const slug = document.createElement("span");
    slug.className = "slug";
    slug.textContent = s.slug;
    const desc = document.createElement("span");
    desc.className = "desc";
    desc.textContent = s.inBank ? (s.title || s.slug)
      : "not in the bank any more — untick to remove it";
    desc.title = s.inBank ? (s.description || "") : desc.textContent;
    label.append(box, slug, desc);
    list.appendChild(label);
  }
  refreshSkillsDirty();
}

function fillAssessment() {
  const f = assessmentInputs();
  const a = skills.assessment;
  f.limit.textContent = "";
  for (const option of [...skills.limits, ANY]) {
    const o = document.createElement("option");
    o.value = o.textContent = option;
    f.limit.appendChild(o);
  }
  f.name.value = a.name || "";
  f.date.value = (a.date || "").slice(0, 10);
  f.due.value = (a.due || "").replace(" ", "T").slice(0, 16);
  f.choose.value = a.choose || 1;
  f.limit.value = a.choose ? (a.limit || skills.limits[0]) : ANY;
  syncLimitControls();
  assessment = readAssessment();
  for (const input of Object.values(f)) {
    input.oninput = input.onchange = () => {
      syncLimitControls();
      assessment = readAssessment();
      refreshSkillsDirty();
      refreshPreview();
    };
  }
}

function renderPushState() {
  // The same bar the Print tab shows, from the same field. Both tabs
  // reach Google the same way, so they say the same thing about it.
  renderFormBar("form-conn-bar",
                { hasFile: true, connected: skills.form.connected });
  const note = document.getElementById("push-state");
  const push = document.getElementById("form-push");
  if (!skills.form.connected) {
    note.textContent = "No form is connected to this course yet. Run "
      + "`checkit-printit form create` or `form attach` first.";
    push.disabled = true;
  } else if (!skills.form.mapped.length) {
    note.textContent = "The form is connected but no items are mapped. Run "
      + "`checkit-printit form map`.";
    push.disabled = true;
  } else {
    // No separate "show what would change" step: the preview above is what
    // would be there, and a push replaces the four slots wholesale. A diff
    // of a wholesale replacement is a second way of reading the same thing.
    note.textContent = "Replaces the four slots above with the preview. "
      + "Students see it immediately.";
    push.disabled = false;
  }
}

/* ---- waiting happens before the click, not after ---------------------
 *
 * Measured on this course: `/api/skills` is ~700ms warm and 1.2s cold,
 * and `/api/google` is **six seconds** the first time -- it shells out
 * to clasp. Both used to start when the Update form tab was opened, so
 * the tab was empty for about a second every time and the Google banner
 * arrived whenever it arrived.
 *
 * Both now start at boot, and the tab awaits a request that is usually
 * already finished. The promise is kept rather than the data, so a
 * second caller joins the first request instead of making another --
 * Setup and the Form banner both want the Google answer, and that was
 * two six-second calls.
 */
let skillsRequest = null;
let googleRequest = null;

function fetchSkills({ fresh = false } = {}) {
  if (fresh || !skillsRequest) {
    skillsRequest = api("/api/skills").then(data => {
      skills = data;
      openNow = new Set(data.open);
      return data;
    }, err => { skillsRequest = null; throw err; });
  }
  return skillsRequest;
}

function fetchGoogle({ force = false } = {}) {
  if (force || !googleRequest) {
    googleRequest = api("/api/google", { force: Boolean(force) })
      .catch(err => { googleRequest = null; throw err; });
  }
  return googleRequest;
}

/* Whether the tab has been drawn, which is not the same as whether the
 * data has arrived -- and once the data is prefetched at boot, `skills
 * !== null` stopped meaning "already on screen" and the tab came up
 * blank. Drawing is also once per visit on purpose: `fillAssessment`
 * refills the fields from the server, so re-running it on every visit
 * would throw away edits made before stepping over to the Roster. */
let skillsDrawn = false;

async function loadSkills() {
  // Placeholders the size of what is coming, so the tab has its shape
  // before it has its content and nothing jumps when the data lands.
  if (skills === null) showSkillsPlaceholders();
  try {
    await fetchSkills();
  } catch (err) { toast(err.message, true); clearSkillsPlaceholders(); return; }
  skillsDrawn = true;
  fillAssessment();
  renderSkills();
  renderWording(skills.preview);
  renderPushState();
  refreshGoogle();
}

/* Rows the height of real ones, and as many as this bank has, so the
   list does not grow under the pointer when the answer arrives. */
function showSkillsPlaceholders() {
  const list = document.getElementById("skill-list");
  list.textContent = "";
  list.classList.add("loading");
  for (let i = 0; i < 8; i += 1) {
    const row = document.createElement("div");
    row.className = "skill ghostrow";
    const slug = document.createElement("span");
    slug.className = "slug";
    slug.appendChild(bar(34));
    const desc = document.createElement("span");
    desc.className = "desc";
    // Uneven, because a column of identical bars reads as a pattern
    // rather than as text that has not arrived.
    desc.appendChild(bar([180, 240, 150, 210][i % 4]));
    row.append(slug, desc);
    list.appendChild(row);
  }
  const wording = document.getElementById("wording");
  wording.textContent = "";
  wording.classList.add("loading");
  for (const w of [260, 420, 340]) wording.appendChild(bar(w, true));
}

function clearSkillsPlaceholders() {
  document.getElementById("skill-list").classList.remove("loading");
  document.getElementById("wording").classList.remove("loading");
}

function bar(width, block) {
  const b = document.createElement("span");
  b.className = "ghostbar";
  b.style.width = typeof width === "number" ? width + "px" : width;
  if (block) b.style.display = "block";
  return b;
}

async function saveSkills() {
  try {
    skills = await api("/api/skills/save",
      { open: [...openNow], assessment: readAssessment() });
    openNow = new Set(skills.open);
    fillAssessment();
    renderSkills();
    renderWording(skills.preview);
    renderPushState();
    toast("Saved");
  } catch (err) { toast(err.message, true); }
}

function revertSkills() {
  openNow = new Set(skills.open);
  fillAssessment();
  renderSkills();
  renderWording(skills.preview);
  toast("Discarded");
}

async function pushForm() {
  if (skillsDirty()) {
    toast("Save first — the form would be sent the saved wording, not what "
          + "is on screen.", true);
    return;
  }
  /* `ask`, not `confirm`. The desktop pane suppresses native modals, so
     `confirm` returned falsy without ever drawing anything and this
     button did nothing at all -- silently, which is the worst way for
     the most consequential control in the app to fail. Reported as
     "I tried using the Push it button... but nothing happened."

     The same bug was found and fixed on the Roster's drop button
     earlier the same day. This copy was missed: a fix applied to one
     path is not applied to the others. */
  const go = await ask({
    title: "Push this to the form?",
    body: ["It replaces the four slots shown in the preview.",
           "Students see the change immediately."],
    yes: "Push it",
  });
  if (!go) return;
  try {
    const out = await api("/api/form/push", {});
    // What actually changed is worth saying, since a push that changed
    // nothing and a push that rewrote everything look identical otherwise.
    toast(out.changed.length
      ? "Pushed: " + out.changed.join(", ")
      : "Pushed; the form already said this.");
  } catch (err) { toast(err.message, true); }
}


/* ---- Runs ------------------------------------------------------------
 *
 * Two pages in one view and never both: `runs-list` and `runs-detail`.
 * Drilling in replaces the list rather than expanding a row, because
 * the detail is 50-odd rows of seeds -- as an expanding row it would
 * push the list a screen and a half down, and as a side panel it would
 * leave too little of the content column for the seed table.
 *
 * Nothing here is editable, so there is no save bar and no dirty
 * state. The two flags write immediately and the server hands back the
 * refreshed list, because delisting moves a run between two groups and
 * the view would otherwise have to work out where it went.
 */
let runsState = null;
let openRun = null;        // the run id being shown, or null for the list
let mailState = null;      // the email page's run and plan, or null (21)

function loadRuns() {
  api("/api/runs").then(out => {
    runsState = out;
    if (mailState) return;          // the email page keeps its place
    if (openRun) showRun(openRun);
    else renderRuns();
  }).catch(err => toast(err.message, true));
}

/* The run list (DESIGN 26.2): one `makeTable`, the live runs newest
   first and the delisted ones as its last band, shut until opened, as
   the Roster's Dropped are. They were a second table under a heading of
   their own. */
function runTitleCell(run, td) {
  const link = document.createElement("button");
  link.className = "rowlink";
  link.textContent = run.title;
  link.onclick = () => showRun(run.id);
  td.appendChild(link);
  if (run.graded) {
    const chip = document.createElement("span");
    chip.className = "chip ok";
    chip.textContent = "graded";
    td.appendChild(chip);
  }
  return null;
}

/* The row's buttons, in the last column, which takes the slack so they
   sit at the table's right edge. */
function runActions(run, actions) {
  // Graded is the only state with marks to send, so it is the only one
  // that offers to send them (DESIGN 21).
  if (run.graded) {
    const mail = document.createElement("button");
    mail.className = "iconbtn tiny";
    mail.appendChild(icon("mail"));
    mail.title = "Email each student who sat this their results and pages.";
    mail.setAttribute("aria-label", mail.title);
    mail.onclick = () => showMail(run.id);
    actions.appendChild(mail);
  }
  // A graded run offers no delist at all, rather than offering one
  // and refusing it. The record refuses it too; this is the half that
  // keeps the instructor from meeting a wall.
  if (!run.graded) {
    const flag = document.createElement("button");
    flag.className = "iconbtn tiny";
    flag.appendChild(icon(run.delisted ? "restore" : "drop"));
    flag.title = run.delisted
      ? "Put this run back in the list."
      : "Move this run to the delisted group. Nothing is deleted.";
    flag.setAttribute("aria-label", flag.title);
    flag.onclick = () => setRunFlag(run.id, { delisted: !run.delisted });
    actions.appendChild(flag);

    /* Discard, and only once it is delisted.

       Delisting is reversible and says "I do not want to see this".
       Discarding cannot be undone, so it is the second of two steps
       rather than a button beside the first -- which is how somebody
       arrives at it on purpose.

       A run that was built and never handed out is not history: it
       puts a row in `printed` for every student it would have been
       for, and those follow each of them into their drill-in as
       papers that were never on a desk. */
    if (run.delisted) {
      const bin = document.createElement("button");
      bin.className = "iconbtn tiny danger";
      bin.appendChild(icon("trash"));
      bin.title = "Forget this run and the papers recorded under it.";
      bin.setAttribute("aria-label", bin.title);
      bin.onclick = () => discardRun(run);
      actions.appendChild(bin);
    }
  }
  return null;
}

const RUN_COLUMNS = [
  { key: "title", label: "Title", cell: runTitleCell },
  { key: "date", label: "Date", cls: "ro", value: (r) => r.date || "",
    text: (r) => spokenDay(r.date) || r.date },
  // Date and time, because two runs can share a date -- 10/19 is
  // dated the 19th and was built at 10:43:37.
  { key: "built", label: "Built", cls: "ro", value: (r) => r.built || "",
    text: (r) => builtAt(r.built) },
  { key: "papers", label: "Papers", cls: "ro", text: (r) => String(r.papers) },
  { key: "students", label: "Students", cls: "ro", text: (r) => String(r.students) },
  { key: "seed", label: "Seed", cls: "ro seedcell", text: (r) => String(r.seed) },
  { key: "_act", label: "", sortable: false, cls: "stretch runacts",
    resetHere: true, cell: runActions },
];

const runsTable = makeTable({
  key: "runs",
  el: () => document.getElementById("runs"),
  columns: RUN_COLUMNS,
  defaults: [{ key: "built", desc: true }],
  resetTitle: "Back to newest first.",
  rows: () => runsState.runs,
  tail: () => [{
    section: "Delisted", key: DELISTED_BAND, noun: "run",
    rows: runsState.delisted,
    title: "Out of the way, not deleted. A delisted run can still be "
      + "opened, reprinted and relisted.",
  }],
});

/* Forget a run, after saying what that costs.

   The count is in the question because the guard cannot cover this.
   The record refuses a run anything was read back from, which keeps
   every decision safe -- but nothing knows whether paper actually
   came out of the printer, so "may be discarded" is not "should be".
   The number of papers is the one fact that tells him which this is:
   a rebuild he abandoned has the same shape as the real job, and the
   date and the count are how he tells them apart. */
async function discardRun(run) {
  const papers = run.papers || 0;
  const ok = await ask({
    title: `Forget ${run.title}?`,
    body: papers === 1
      ? "One paper was recorded under it. That record goes too, and "
        + "this cannot be undone."
      : `${papers} papers were recorded under it. Those records go `
        + "too, and this cannot be undone.",
    yes: "Forget it",
  });
  if (!ok) return;
  const out = await api("/api/run/discard", { id: run.id });
  if (!out) return;
  runsState = out;
  renderRuns();
  toast(`Forgotten. ${out.discarded} paper`
        + `${out.discarded === 1 ? "" : "s"} no longer recorded.`);
}

function builtAt(stamp) {
  // "2026-10-19T10:43:37" -> "10/19, 10:43". Sliced rather than parsed:
  // the string is written by the build in local time and `new Date` on
  // an unzoned stamp is a timezone argument nobody needs here.
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(stamp || "");
  if (!m) return stamp || "";
  return `${Number(m[2])}/${Number(m[3])}, ${m[4]}:${m[5]}`;
}

// ------------------------------------------------------------- scans ----
//
// Import a stack, place every page, report what did not place. The
// marking itself is not here yet: placing has to be trustworthy
// before a reading of someone's tick is worth showing, and placing is
// the part that can be checked without an opinion.

let scanPolling = null;
let scanWired = false;
//: Set while a read is in flight, so a second drop is refused in the
//: browser rather than by the server. The server refuses it too.
let scanReading = false;

function scanSetup() {
  // `show()` calls this every time the tab is opened, so it has to be
  // safe to call twice. Without the guard the second visit adds a
  // second click handler and a drop uploads the stack twice.
  if (scanWired) return;
  scanWired = true;
  const input = document.getElementById("scan-files");
  const drop = document.getElementById("scan-drop");

  watchChipFit();
  input.addEventListener("change", () => scanChose(input.files));
  document.getElementById("scan-clear").addEventListener("click", scanClear);

  // Dragging onto the rectangle. `dragover` has to be cancelled or
  // the browser navigates to the file instead of offering it --
  // dropping a PDF on a page that does not handle it opens the PDF,
  // which here would lose the tab and whatever was on it.
  drop.addEventListener("dragover", event => {
    event.preventDefault();
    drop.classList.add("over");
  });
  // `dragleave` fires on every child the pointer crosses as well, so
  // the state is dropped only when the pointer has left the
  // rectangle itself -- otherwise it flickers on the way across.
  drop.addEventListener("dragleave", event => {
    if (!drop.contains(event.relatedTarget)) drop.classList.remove("over");
  });
  drop.addEventListener("drop", event => {
    event.preventDefault();
    drop.classList.remove("over");
    scanChose(event.dataTransfer && event.dataTransfer.files);
  });
}

/* How far through the read the box is, and what it says while it is.
 *
 * `part` is the fraction done, or null to leave the bar alone. The
 * three states are classes on the one element, so the box, the
 * progress bar and the strip you add the next file to are all the
 * same object -- which is the point: there is nothing to look for
 * afterwards, because the control never went anywhere. */
function scanState(state, say, part) {
  const drop = document.getElementById("scan-drop");
  drop.classList.toggle("reading", state === "reading");
  drop.classList.toggle("read", state === "read");
  if (part !== null && part !== undefined) {
    drop.style.setProperty("--read", String(part));
  }
  document.getElementById("scan-say").textContent = say;
}

/* What was chosen, however it was chosen -- and the read starts here.
 *
 * No confirming button. Choosing the files is the whole decision, and
 * nothing is written to the record until Save, so there is nothing
 * for a second click to protect.
 *
 * Non-PDFs are dropped here with a word about it rather than sent to
 * the server to be refused: a folder dragged in brings whatever is in
 * it, and "that is not a PDF" is a better answer at the point of the
 * gesture than after an upload. */
function scanChose(files) {
  const all = Array.from(files || []);
  const pdfs = all.filter(f => /\.pdf$/i.test(f.name));
  const dropped = all.length - pdfs.length;
  if (dropped) {
    toast(dropped === 1 ? "One file was not a PDF, so it was left out."
                        : `${dropped} files were not PDFs, so they were `
                          + `left out.`, true);
  }
  if (!pdfs.length) return;
  if (scanReading) {
    toast("A stack is being read. Add these when it has finished.", true);
    return;
  }
  document.getElementById("scan-chosen").textContent =
    pdfs.map(f => f.name).join(", ");
  scanStart(pdfs);
}

async function scanStart(chosen) {
  scanReading = true;
  show_scan_error("");

  // Back to nought *before* `.reading` puts a transition on the
  // width, or the bar from the last read slides down to zero in
  // front of him on the way to starting the next one.
  scanState("", "Reading\u2026", 0);
  scanState("reading", "Reading\u2026", 0);

  // Base64 rather than a path: the stack arrives in Downloads off the
  // copier's email, and a file picker is the gesture everybody has.
  const files = [];
  for (const file of chosen) {
    const buffer = await file.arrayBuffer();
    let binary = "";
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode.apply(
        null, bytes.subarray(i, i + 0x8000));
    files.push({ name: file.name, data: btoa(binary) });
  }

  const out = await api("/api/scan/start", { files });
  if (!out) { scanReading = false; scanIdle(); return; }
  scanPoll();
}

/* The strip once something has been read: what is in the pile, and
 * nothing else.
 *
 * Counts, not a sentence. "148 pages read from 3 files -- drop more
 * to add them" was eleven words for two numbers and an instruction
 * the control already gives: the `+` says more can go on, and the
 * strip is still a drop target. Counted from the server's answer
 * rather than from what was last dropped, because reads accumulate. */
function scanLoaded(status) {
  const pages = status.pages || 0;
  const files = (status.files || []).length;
  scanState("read",
    `${pages} page${pages === 1 ? "" : "s"}`
    + (files > 1 ? ` \u00b7 ${files} files` : ""),
    1);
  document.getElementById("scan-chosen").textContent = "";
}

/* The idle words, as the page first drew them. Read once, before
 * anything has changed them, so the HTML is their only copy -- there
 * used to be a second here, and the two could drift. */
const scanSayIdle = document.getElementById("scan-say").textContent.trim();

function scanIdle() {
  scanState("", scanSayIdle, 0);
  document.getElementById("scan-chosen").textContent = "";
}

/* Put the pile down. The PDFs stay in the course's scans folder; it
 * is the reading of them that is forgotten, so the next drop starts a
 * fresh count rather than joining a stack from an hour ago. */
async function scanClear() {
  if (!await api("/api/scan/clear", {})) return;
  document.getElementById("scan-result").hidden = true;
  show_scan_error("");
  reviewRows = [];
  refreshScansDirty();
  scanIdle();
}

function scanPoll() {
  clearTimeout(scanPolling);
  scanPolling = setTimeout(async () => {
    const out = await api("/api/scan/status", {});
    if (!out) { scanReading = false; return; }
    if (out.running) {
      // No page count yet for the first moment -- the server has to
      // open every PDF before it knows how many pages there are --
      // so the bar sits at nought rather than jumping once it does.
      // The bar says it is reading. The words only have to carry the
      // two numbers it cannot show.
      scanState("reading",
        out.total ? `${out.done} / ${out.total}` : "Reading\u2026",
        out.total ? out.done / out.total : 0);
      scanPoll();
      return;
    }
    scanReading = false;
    if (out.error) { scanIdle(); show_scan_error(out.error); return; }
    scanLoaded(out);
    if (out.result) renderScan(out.result);
  }, 400);
}

function show_scan_error(message) {
  const box = document.getElementById("scan-error");
  box.textContent = message;
  box.hidden = !message;
}

/* A table from a heading row and a list of rows.
 *
 * `stretch` is which column absorbs the width the others do not
 * need -- see `.stretch` in style.css. Without one the slack is
 * shared out evenly and a column of page numbers comes out as wide
 * as a column of names.
 *
 * The last column by default, which was not the first guess.
 * Stretching the column with the most variable content shoves
 * everything after it against the right edge: a two-column table
 * ends up with the name at one side and the skill at the other and
 * an inch of nothing between. Last means every column packs left and
 * the slack lands where there is nothing to misalign.
 */
function rows(table, head, body, stretch = head.length - 1) {
  table.innerHTML = "";
  const thead = document.createElement("thead");
  const hr = document.createElement("tr");
  head.forEach((cell, i) => {
    const th = document.createElement("th");
    th.textContent = cell;
    if (i === stretch) th.className = "stretch";
    hr.appendChild(th);
  });
  thead.appendChild(hr);
  table.appendChild(thead);
  const tbody = document.createElement("tbody");
  for (const line of body) {
    const tr = document.createElement("tr");
    line.forEach((cell, i) => {
      const td = document.createElement("td");
      td.textContent = cell;
      if (i === stretch) td.className = "stretch";
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
}

/* What each outcome is called, and what it means for the person
 * holding the paper.
 *
 * Here and not on the server: this is wording, and wording belongs
 * with the view. `sentence` takes the count because "1 page was
 * blank" and "2 pages were blank" are different sentences, and
 * "1 pages" is the kind of thing that makes software look unfinished.
 *
 * `chase` marks the ones worth doing something about. Only those are
 * coloured -- a page of green ticks beside the ordinary outcomes
 * would make the two that matter harder to find, not easier.
 */
const SCAN_OUTCOME = {
  placed: {
    short: "Matched",
    sentence: n => `${n} ${n === 1 ? "page" : "pages"} matched to a student`,
    why: "I know whose paper this is and which skill it was for.",
  },
  blank: {
    short: "Blank",
    tag: "blank",
    sentence: n => `${n} blank ${n === 1 ? "page" : "pages"}`,
    why: "Nothing printed and nothing written. A spacer sheet, or the "
       + "back of a single-sided page. Ignored.",
  },
  unreadable: {
    short: "Could not read",
    tag: "no code",
    sentence: n => `${n} ${n === 1 ? "page" : "pages"} I could not read`,
    why: "There is something on these, but no code I could find. A "
       + "torn corner, a very dark scan, or a page printed before the "
       + "codes existed. You will have to place these by hand.",
    chase: true,
  },
  foreign: {
    short: "Not from here",
    tag: "other code",
    sentence: n => `${n} ${n === 1 ? "page carries" : "pages carry"} `
                 + "a barcode from something else",
    why: "A code, but not one of ours. Probably a cover sheet.",
  },
  "unknown-run": {
    short: "Unknown print job",
    tag: "unknown job",
    sentence: n => `${n} ${n === 1 ? "page names" : "pages name"} `
                 + "a print job I have no record of",
    why: "The code is one of ours and names a job this course has not "
       + "got. From another course, or a job whose folder was deleted.",
    chase: true,
  },
  "unknown-page": {
    short: "Page not in that job",
    tag: "bad page",
    sentence: n => `${n} ${n === 1 ? "page is" : "pages are"} `
                 + "numbered past the end of the job they name",
    why: "The job is here and does not have that page -- the folder "
       + "was built again after this was printed.",
    chase: true,
  },
};

function scanOutcome(status) {
  return SCAN_OUTCOME[status] || { short: status, tag: status, sentence: n => `${n} ${status}` };
}

/* ---- scan arithmetic ---------------------------------------------------
   Everything the job header counts, and no DOM in any of it.

   `tests/test_gui_markup.py` lifts this block out between the markers
   and runs it under node. Both bugs this header has had were counting
   bugs that only a real stack showed, and nothing else in the suite
   runs a line of this file.
   --- begin pure --- */

/* A page that came in and could not be put anywhere: no code, a code
   from a job this course has not got, a page numbered past the end of
   the job it names. `foreign` is not one of these -- a barcode from
   somewhere else is almost always a cover sheet, and chasing it would
   be chasing the copier. */
function unmatchedCount(counts) {
  return Object.entries(counts)
    .filter(([status]) => scanOutcome(status).chase)
    .reduce((total, [, n]) => total + n, 0);
}

/* `11/2`. The long form belongs on the Update form, where it matches
   the wording a student ticked; here the date is one fact among
   several on a line and the month and day are the whole of it. */
function shortDay(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return (y && m && d) ? `${m}/${d}` : iso;
}

/* What one job's card says: how many papers came back, and how many
   were printed and did not.

   Papers, not sheets. A double feed puts one paper through twice, and
   counting sheets said "12 of 12 back" on a job that was also
   reporting one missing -- two numbers that cannot both be true. The
   demo stack is exactly that: 12 placed sheets, 1 duplicate, 11
   papers, 1 missing. */
function jobCounts(data, run) {
  const placed = data.sheets.filter(
    s => s.run === run.no && s.status === "placed");
  return {
    matched: new Set(placed.map(s => s.page)).size,
    missing: data.missing.filter(m => m.run === run.no).length,
  };
}

/* The two counts that belong to the pile rather than to any job,
   because the pages carrying them name no job: a blank sheet has no
   code at all, and an unmatched one has nothing usable.

   This is why blank is not computed per job. It was, once, and a
   job's sheets are selected by run number -- which a blank does not
   have -- so the one blank page in the demo stack was reported
   nowhere on the screen at all. */
function pileCounts(data) {
  const blank = data.counts.blank || 0;
  return { blank, unmatched: unmatchedCount(data.counts) };
}

/* Which rows claim a student for a skill somebody else already
 * claims. Recomputed rather than remembered: a flag stored on the row
 * would outlive the clash that earned it.
 *
 * **Keyed on the assessment as well as the student and the skill.**
 * Without the run in the key this counted two legitimate attempts as
 * a conflict: a student who sat N3 in October and again in November
 * has two papers for one skill, and that is the whole point of a
 * re-take. It only ever looked right because the table used to hold
 * one job at a time. Put a re-scan through beside a fresh stack --
 * the ordinary case -- and every student who had sat a skill twice
 * lit up as a clash.
 *
 * What it is actually for is two papers *from the same job* matched
 * to one student for one skill, which only a re-match can produce,
 * by pointing a paper at somebody who already has one. */
function markClashes(rows) {
  const seen = {};
  const keyOf = (row) => `${row.run}\u0000${row.sid}\u0000${row.skill}`;
  for (const row of rows) {
    if (!row.sid) continue;
    seen[keyOf(row)] = (seen[keyOf(row)] || 0) + 1;
  }
  for (const row of rows) {
    row.clash = Boolean(row.sid && seen[keyOf(row)] > 1);
  }
}

/* ---- the print job's two rules, as the Print tab draws them ----------
   **Second copies, on purpose.** The table has to show each paper and
   each letter as the panel changes, before anything is saved, so it
   cannot wait for the server. `tests/test_print_tab.py` runs these
   under node beside the Python they copy, case by case, so the two
   cannot drift (principle 2). */

/* `assemble.wrapped`: a seat's letter in a run using `count` of the
   chart's versions. Below the chart's count the letters wrap -- A B C D
   with 2 is A B A B (his ruling, DESIGN 23); at 0 or above, the seat's
   letter stands. */
function wrappedLetter(letter, chart, count) {
  if (!count || count >= chart.length || !chart.includes(letter)) return letter;
  return chart[chart.indexOf(letter) % count];
}

/* `roster.paper_skills`, with where each skill came from, for the chips.

   `own` is an override if there is one (`overridden`), else the answer
   for the imported date. Empty, and importing, it is the no-choice
   default; with no import there is no default -- the publication does
   not carry one then. Add for everyone follows, each skill not already
   there: `excl` if excluded for this paper (shown, crossed through, and
   not printed), else `all`.

   Returns `[{slug, kind}]`; kind is `ovr`, `own`, `def`, `all` or
   `excl`. */
function paperParts(own, { overridden, importing, defaults, every, exclude }) {
  let base = (own || []).map(slug => ({ slug, kind: overridden ? "ovr" : "own" }));
  if (!base.length && importing) {
    base = (defaults || []).map(slug => ({ slug, kind: "def" }));
  }
  const out = [...base];
  for (const slug of every || []) {
    if (out.some(p => p.slug === slug)) continue;
    out.push({ slug, kind: (exclude || []).includes(slug) ? "excl" : "all" });
  }
  return out;
}

/* Whether the Print table shows Individual (DESIGN 37), given whether
   choices are imported and each paper's `paperParts`. With an import,
   always: an answer of "none" is worth seeing. Without one, only while
   some paper has skills of its own -- set by hand, or a spare's --
   because hiding that part would hide something that prints. */
function showsIndividual(importing, papers) {
  return Boolean(importing)
    || papers.some(parts => parts.some(p => p.kind !== "all" && p.kind !== "excl"));
}

/* What stands in Build's place (DESIGN 37.5 to 37.7). `saved` is the
   answer about the saved job's run -- `{run, files, fresh}`, or
   `{run: null, failed}` when it could not be had -- or null while it
   is being asked; `taken` whether the title and date typed name a
   run, or null until the server has said. The files only when nothing is unsaved and the run is current,
   so a stale PDF never looks like this build's. "Checking" while the
   files could be the answer and it has not come, so a current run is
   not called stale either. Otherwise Rebuild for a name that is a
   run's, Build for a new one, and the saved run's files as `last`,
   for the menu. */
function printFace({ dirty, taken, saved }) {
  if (!dirty && taken !== false && saved === null) {
    return { face: "checking", run: null, files: [], last: null };
  }
  const files = saved && saved.run ? saved.files || [] : [];
  if (!dirty && saved && saved.fresh && files.length) {
    return { face: "files", run: saved.run, files, last: null };
  }
  return { face: taken ? "rebuild" : "build", run: null, files: [],
           last: files.length ? { run: saved.run, files } : null };
}

/* --- end pure --- */

/* The review grid.
 *
 * One row per paper. The crop is the point of it: the instructor is
 * agreeing with a photograph of his own tick, not with a number, and
 * a cell that showed only a verdict would be asking him to trust the
 * reader rather than check it.
 *
 * Uncertain first and the rest folded away, because the reader gets
 * ticks right and flags question marks -- so the pile that needs a
 * person is small and specific, and the rest is there to be looked
 * through rather than worked through.
 */
let reviewRows = [];
//: Jobs whose papers that came back in no stack are shown as rows,
//: by run number (DESIGN 41). Hidden until the job card is clicked.
let notBackShown = new Set();
//: A row the save is about. One that never came back is there to be
//: read, and holds nothing up until he changes it (DESIGN 41).
const inPlay = (r) => !r.notBack || r.touched;
//: A row the table draws.
const rowShown = (r) => !r.notBack || notBackShown.has(r.run);
let reviewOutcomes = [];



/* How sure the reading is, as a ring and a number out of ten.

   Out of ten and not a percent: a percent reads as a measurement,
   and this is a judgement about a judgement. The ring is there so
   the column can be scanned without reading any of it -- a row
   that needs a look is a gap in the ring, from across the page.

   A paper that never came back gets no dial at all. Nothing was
   read, so there is nothing to be sure about, and a dial at zero
   would say the opposite of the truth. */
function sureDial(row) {
  const box = document.createElement("div");
  box.className = "suredial";
  if (row.sure === null || row.sure === undefined) {
    box.classList.add("nodial");
    // Two ways to have no reading, and they are not the same thing
    // to do about. No paper means wait for it or mark it by hand;
    // a paper whose box could not be found means look at the
    // picture, because the box is probably sitting there plainly
    // ticked. Both show no dial -- a dial at 0 said "I read this
    // and it is as doubtful as a reading gets", which neither is.
    // A third: the paper is here and its first sheet, the one with
    // the box, is not (DESIGN 31). Nothing to read, and the page that
    // did come back is in the Box column to mark it from.
    box.title = !row.scanned
      ? "nothing was scanned, so there is nothing to read"
      : (row.lost || []).includes(1)
      ? "the sheet with the grading box did not come back, so there is "
        + "nothing to read -- look at the page in the Box column"
      : "the paper is here, but no grading box could be found on it "
        + "to read -- look at the Box column";
    return box;
  }
  const outOfTen = Math.round(row.sure * 10);
  // The ring is a conic gradient behind a ring-shaped mask, in the
  // stylesheet. Only how far round it goes belongs here.
  //
  // Drawn from the **rounded** tenth, not the raw fraction, so the
  // ring and the number always agree. Drawn from the raw fraction,
  // a reading of 0.96 wrote "10" beside a ring with a sliver
  // missing -- which reads as a flaw in the drawing rather than as
  // four hundredths of doubt, and four hundredths of doubt is not
  // something this dial claims to resolve anyway.
  box.style.setProperty("--part", String(outOfTen / 10));
  const n = document.createElement("span");
  n.className = "surenum";
  n.textContent = String(outOfTen);
  box.appendChild(n);
  box.classList.add(outOfTen >= 8 ? "high"
                  : outOfTen >= 6 ? "fair" : "low");
  box.title = `${outOfTen} out of 10: how sure the reading is of `
            + `"${SCAN_READ_SAID[row.read] || "what it found"}". `
            + `It is not how sure you should be.`;
  return box;
}

/* What each reading is called, for the dial's tooltip. The grid
   shows the picture and the suggestion; this says what the machine
   thought it saw to arrive at them. */
const SCAN_READ_SAID = {
  ticked: "a mark in the box",
  empty: "an empty box",
  beside: "a mark beside the box",
  heavy: "a box covered in ink",
  nobox: "no box it could find",
};

function paintRow(el, row) {
  el.classList.toggle("undecided", !row.outcome);
  for (const track of el.querySelectorAll(".track")) setTrack(track, row.outcome);
}

function setOutcome(id, outcome) {
  const row = reviewRows.find(r => r.id === id);
  if (!row) return;
  // Clicking the one already chosen clears it, which is the only way
  // back to "I have not decided" without reloading the stack.
  row.outcome = row.outcome === outcome ? "" : outcome;
  row.touched = true;
  for (const el of document.querySelectorAll(
      `.matched-row[data-id="${CSS.escape(id)}"]`)) {
    paintRow(el, row);
  }
  countReview();
}

function countReview() {
  refreshScansDirty();
}

/* Decided, and not the same as what was last written for that paper.
 *
 * Per row rather than one flag for the tab, so that saving, spotting
 * one wrong and fixing it offers one paper rather than all of them --
 * and so a second Save after no change has nothing to do and says so
 * by not appearing.
 *
 * `saved` is the outcome the server has, not a boolean: changing a
 * paper from passed to failed has to count as dirty again, and a
 * boolean would call it clean.
 *
 * `pagesMoved`: a sheet was matched by hand into this paper since the
 * last save (DESIGN 31). The mark may be the one already saved, and
 * the sheet still has to be written. */
function unsavedReview() {
  return reviewRows.filter(r => inPlay(r) && r.outcome
    && (r.outcome !== r.saved || r.pagesMoved));
}

//: Papers nobody has answered yet. Nothing can be written while any
//: of these exist: a run recorded with half its marks missing reads
//: afterwards as a run where those students did not sit it, and
//: there is nothing in the record to say otherwise.
function undecidedReview() {
  return reviewRows.filter(r => inPlay(r) && !r.outcome);
}

//: Papers printed without a name that nobody has claimed yet. Like
//: an unanswered mark, these stop the save: there is no student to
//: record them against, and a row with no student is a mark
//: belonging to the whole class.
function unnamedReview() {
  return reviewRows.filter(r => inPlay(r) && r.unowned && !r.sid);
}

function refreshScansDirty() {
  const n = unsavedReview().length;
  const left = undecidedReview().length;
  const nameless = unnamedReview().length;

  /* Three states, and the bar says which.
   *
   * Save is **absent** rather than disabled while anything is
   * unanswered -- the rule this app is built on -- but absent with
   * nothing said is a control that vanished for no reason, so the
   * bar carries the count instead. The empty tracks are outlined in
   * the same yellow, which is where to go and do something about it.
   *
   * Up whenever there is a pile at all, because Start over lives
   * here too and a stack read by mistake is exactly the case where
   * nothing has been decided.
   */
  // Whichever is in the way, said shortest. A paper with no student
  // comes first: an unanswered mark is a decision he has not made,
  // and this is a paper nobody can file at all.
  const says = nameless
    ? (nameless === 1 ? "1 unnamed" : `${nameless} unnamed`)
    : left
    ? (left === 1 ? "1 unmarked" : `${left} unmarked`)
    : (n === 1 ? "1 result not saved" : `${n} results not saved`);
  const stuck = left > 0 || nameless > 0;
  saveBar("scans", n > 0 || stuck, says,
          n > 0 || stuck || reviewRows.length > 0);
  document.getElementById("scans-save").hidden = !n || stuck;
}

async function saveScans() {
  const rows = unsavedReview();
  if (!rows.length) return;
  // The button is hidden while anything is unanswered, so this is
  // belt and braces -- but the cost of being wrong is a run recorded
  // with marks missing, and that is not visible afterwards.
  const left = undecidedReview().length;
  if (left) {
    toast(left === 1 ? "one paper is still unmarked"
                     : `${left} papers are still unmarked`, true);
    return;
  }
  const nameless = unnamedReview().length;
  if (nameless) {
    toast(nameless === 1
      ? "one paper has no student yet"
      : `${nameless} papers have no student yet`, true);
    return;
  }
  let out;
  try {
    out = await api("/api/scan/save", {
      /* Who, as well as what.
       *
       * The server builds its rows from its own copy of the read and
       * takes the student from there, which is right -- a page must
       * not be able to put a mark on anybody it likes. But a
       * re-match is the one case where the page knows something the
       * server does not, and sending only `{id, outcome}` meant every
       * re-match was silently dropped and every hand-matched page
       * written nowhere at all.
       *
       * So the student travels too, and the server accepts it only
       * where the print record says that student was handed that
       * skill in that run. `joined` carries the sheets he matched by
       * hand into this paper, which have no page in the server's read
       * to be found by (DESIGN 31); `released`, the ones he unmatched
       * from it (31.6). */
      decisions: rows.map(r => ({
        id: r.id, outcome: r.outcome,
        sid: r.sid, skill: r.skill, run: r.run,
        joined: r.joined || [],
        released: r.released || [],
      })) });
  } catch (err) {
    // The one failure worth spelling out: the server was restarted
    // between reading the stack and saving it, so its copy of the
    // read is gone and it will not take the page's word for whose
    // paper was whose. Nothing is lost that re-reading cannot get
    // back, and the message says so.
    toast(err.message || "could not save", true);
    return;
  }
  for (const row of rows) {
    row.saved = row.outcome;
    row.pagesMoved = false;
    // Stored against nobody now, and nothing restores it from there.
    row.released = [];
  }
  reviewNote(out);
  countReview();
  toast(out.saved === 1 ? "1 result saved" : `${out.saved} results saved`);
}

/* ---- the matched table -------------------------------------------------
 *
 * One row per paper, every column sortable, on the same `makeSorter`
 * the Roster uses.
 *
 * It opens on confidence descending, then section, then surname --
 * which puts the readings that want a person at the top without
 * splitting the table into "sure" and "unsure" lists. A paper that
 * never came back has no reading, so it is not the most doubtful one;
 * `absent` sinks those to the bottom of a confidence sort whichever
 * way it points.
 *
 * The two name columns sit next to each other on purpose: the crop is
 * what the paper says and the first column is what the index says, so
 * a wrong index shows as a row that stops agreeing with itself. That
 * is the only warning there is -- nothing here reads the name, so no
 * machine can notice. See the run overwritten on 2026-10-27.
 */
const MATCHED_COLUMNS = [
  // "Name", not "Last name": the heading is built as "<note> <label>"
  // and the note is the order it is sorted in, so this reads "last
  // name" or "first name" and follows the switch beside it. Labelling
  // it "Last name" produced "last last name", and would have lied
  // after a swap anyway.
  ...nameColumns("matched", { leadCell: matchedNameCell }),
  { key: "nameCrop", label: "Paper name", sortable: false, min: 150,
    cell: matchedNameCrop },
  { key: "section", label: "Sec", min: 62 },
  /* Which assessment the paper came from. "Assessment", not "Run":
     the run number is what the footer code carries and what the
     record keys on, and it is not what this is called out loud.
     Before the coarser grouping of the two, so the row reads as
     where it came from and then what it was. */
  { key: "assessment", label: "Assessment", min: 120,
    value: r => r.assessment || `Job ${r.run}`,
    cell: matchedAssessmentCell },
  /* When it was sat. Its own column rather than a second line in
     the one above, because he sorts on it: the same skill set
     reprinted a fortnight later carries the same title, so the
     title on its own cannot say which sitting a paper is from.

     Shown m/d and sorted on the ISO date underneath. Sorting the
     shown string would put 11/12 before 11/9; the year it drops is
     the thing that makes a text sort work. */
  { key: "date", label: "Date", min: 64,
    value: r => r.date || "",
    cell: r => document.createTextNode(shortDay(r.date)) },
  { key: "skill", label: "Skill", min: 64 },
  { key: "sure", label: "Conf", min: 80, cls: "mid",
    // Padded, because the compare is textual: "9" beats "10" unsorted.
    value: r => r.scanned ? String(Math.round((r.sure || 0) * 10)).padStart(2, "0") : "",
    absent: r => (r.scanned ? 0 : 1),
    cell: r => sureDial(r) },
  { key: "_box", label: "Box", sortable: false, min: 120,
    cell: matchedBoxCell },
  // Not `mid`: centring left a gap on the near side of the track
  // that read as a missing control.
  { key: "_mark", label: "Mark", min: 130,
    // By the order he would read them in, not alphabetically: passed,
    // query, not passed, did not sit it. Undecided rows group together
    // at one end rather than scattering among the decided ones.
    value: r => String(OUTCOME_LIST.findIndex(o => o.id === r.outcome) + 1),
    cell: matchedMarkCell },
];

const MATCHED_SORT = [
  { key: "sure", desc: true },
  { key: "section", desc: false },
  { key: "sort_last", desc: false },
];

/* The matched papers (DESIGN 24). Banded by section whenever the rows
   run by section, as every table is; under the usual sort, least sure
   first, they do not (his answer, 2026-11-28). */
const matchedTable = makeTable({
  key: "matched",
  el: () => document.getElementById("scan-matched"),
  columns: MATCHED_COLUMNS,
  defaults: MATCHED_SORT,
  resetTitle: "Back to least sure first, then section and surname.",
  bands: true,
  noun: "paper",
  before: () => { buildRematchPool(reviewRows);
                   markClashes(reviewRows.filter(r => !r.notBack)); },
  rows: () => reviewRows.filter(rowShown),
  // Not `review-row`: that class is `display: grid`, written for the
  // card this table replaced, and on a `<tr>` it collapses every cell
  // to a few pixels. `setOutcome` looks rows up by this one now.
  rowClass: (row) => "matched-row" + (row.scanned ? "" : " nopaper"),
  rowDone: (tr, row) => { tr.dataset.id = row.id; paintRow(tr, row); },
  redraw: () => renderMatched(),
});

/* The name-order switch, in the heading that owns it.
 *
 * **The control is shared; the preference is not.** It was both --
 * one `filedNames()` read by every table, so flipping it on one tab
 * flipped it on the others. The button is still built in one place,
 * because a second copy of it is a second thing to fix, and it now
 * takes the table it belongs to and sets that table's own
 * preference. See `NAME_TABLES`.
 *
 * Nothing else anywhere may wear `swapby` -- in a name column it
 * means the name order and only that, which is why re-matching got a
 * glyph of its own. */
function nameFormatSwitch(th, table = "roster") {
  const swap = document.createElement("button");
  swap.className = "iconbtn tiny namefmt";
  swap.type = "button";
  swap.appendChild(icon("swapby"));
  swap.title = filedNames(table)
    ? "Showing surname first. Switch to First Last."
    : "Showing given name first. Switch to Last, First.";
  swap.setAttribute("aria-label", swap.title);
  swap.onclick = (e) => {
    e.stopPropagation();
    setFiledNames(!filedNames(table), table);
  };
  th.appendChild(swap);
}

function noPaper() {
  const dash = document.createElement("span");
  dash.className = "dim";
  dash.textContent = "\u2014";
  return dash;
}

/* The name as it is printed on the paper.
 *
 * The same control as the box beside it: hover to see it larger,
 * click for the whole page. Two crops off one sheet behaving
 * differently was a difference with no reason behind it -- and this
 * is the crop you most want the page for, because when the printed
 * name and the indexed one disagree, the page is what settles it. */
/* A crop off the paper: hover to see it larger, click for the whole
 * page. One builder, because the name and the id are the same kind of
 * control and a second copy is a second thing to keep in step. */
function cropOf(src, alt, row) {
  const img = document.createElement("img");
  img.className = "matched-crop";
  img.src = src;
  img.alt = alt;
  img.loading = "lazy";
  opensPaper(img, src, alt, row);
  return img;
}

/* A picture on a Scans row: hover to see it larger, click for every
   page of the paper. One function for every picture a row has -- the
   box, the name, the id, and the page shown when the box's sheet did
   not come back -- so they cannot come to open different things. */
function opensPaper(img, large, alt, row) {
  const open = hasPages(row);
  peekable(img, large, !open ? alt
    : rowPages(row).length > 1 ? "click for every page"
    : "click for the whole page");
  if (open) {
    img.classList.add("openable");
    img.onclick = () => openRowPages(row);
  }
}

/* A Scans row's pages, with Unmatch on any page matched by hand. */
function openRowPages(row) {
  openPages(row, rowPages(row), {
    unmatch: (where, n) => unmatchSheet(row, where, n) });
}

/* Take a sheet matched by hand back out of its paper (DESIGN 31.6).

   It goes back to Other pages as it was read, with its picture; the
   paper's page is empty again and its warning returns. A paper left
   with no page at all is absent again, as the read would have it.
   The save then stores the sheet against nobody (`released`), so a
   later save does not put it back from the earlier one. */
function unmatchSheet(row, where, n) {
  const same = (a) => a.file === where.file && a.page === where.page;
  const pages = rowPages(row);
  const slot = pages[n - 1];
  slot.at = (slot.at || []).filter(a => !same(a));
  if (!slot.at.length && !(row.lost || []).includes(n)) {
    row.lost = [...(row.lost || []), n].sort((a, b) => a - b);
  }
  row.joined = (row.joined || []).filter(j => !same(j));
  if (!(row.released || []).some(same)) {
    row.released = [...(row.released || []),
                    { file: where.file, page: where.page }];
  }
  // The picture the row showed was this sheet: show the next one that
  // has a picture of its own, if any.
  if (row.look && row.look === where.look) {
    const next = pages.flatMap(p => p.at || []).find(a => a.look);
    row.look = next ? next.look : "";
  }
  if (!pages.some(p => (p.at || []).length)) {
    row.scanned = false;
    row.outcome = "absent";
    row.look = "";
  }
  row.pagesMoved = true;
  row.touched = true;
  unplacedRows.push({ file: where.file, at: where.page,
                      status: where.status || "unreadable",
                      code: "", reason: "", look: where.look || "" });
  renderMatched();
  renderUnplaced();
  refreshScansDirty();
  // The viewer stays open on the paper, as it now stands.
  if (hasPages(row)) openRowPages(row);
  else document.getElementById("sheet").close();
}

function matchedNameCrop(row) {
  if (!row.nameCrop) return noPaper();
  const img = cropOf(row.nameCrop, "the name printed on this paper", row);
  /* Outlined when the student in the first column was worked out
     from the id grid rather than read off a printed code.

     Those are the rows where the handwriting is the only check there
     is: the code says nothing about who owns a blank paper, so if the
     grid was misread the name beside it is the only thing that would
     show it. Every other row has a printed name to agree with and
     needs no ringing. */
  if (row.byId) img.classList.add("wantslook");
  return img;
}

/* The warning glyph a row wears, with what is wrong behind it. One
   builder for every such flag on the matched table -- two papers
   claiming one student, a paper short of a page -- so they look and
   read alike. */
function rowFlag(says) {
  const flag = document.createElement("span");
  flag.className = "rowflag";
  flag.appendChild(icon("warn"));
  flag.title = says;
  flag.setAttribute("role", "img");
  flag.setAttribute("aria-label", says);
  return flag;
}

/* The name the index gives, and a way to say it is the wrong one.
 *
 * Two clicks, not one. The first shows the button and costs nothing;
 * the second opens the list. On a table of ninety rows a single click
 * that re-matched a paper would go off by accident, and the accident
 * is silent -- the row would simply be somebody else's.
 */
function matchedNameCell(row, td, column) {
  const wrap = document.createElement("span");
  wrap.className = "matched-name";

  /* Two papers claiming this student for this skill -- which only a
     re-match can make, by pointing one paper at somebody who already
     has one. The mark goes at the left of the row rather than beside
     the name it belongs to, so that when the table is sorted some
     other way and the pair ends up far apart, both ends still carry
     the flag. It is computed from the rows on every draw, so it
     follows a row through any sort and disappears by itself the
     moment the clash is resolved. */
  if (row.clash) {
    wrap.appendChild(rowFlag(
      `Another paper from ${row.assessment || "this assessment"} `
      + `is also matched to ${row.name} for ${row.skill}. `
      + `One of the two is somebody else's.`));
  }

  /* A paper printed with nobody's name on it -- a spare, or any
     sheet from a run printed blank -- that nothing has yet worked
     out the owner of.

     The id grid is **not** shown here. This column holds a name, the
     way it does for a paper whose code named one; whose paper it is
     is the program's job to work out, from the grid, and the check
     is the handwritten name in the column alongside. A picture of
     nine digits in the name column asked him to read the id himself,
     which is the job the grid exists to avoid.

     Until the grid can be read, this is where it stops: a dash and
     a button. The button is there from the start rather than after a
     click, because there is no name to click on and matching it is
     not an optional correction -- it is the only way the row can be
     saved. */
  if (row.unowned && !row.sid) {
    wrap.classList.add("unowned");
    wrap.appendChild(noPaper());
    const go = document.createElement("button");
    go.type = "button";
    go.className = "iconbtn rematch needed";
    go.appendChild(icon("rematch"));
    go.title = "Say whose paper this is";
    go.setAttribute("aria-label", go.title);
    go.onclick = () => openRematch(row);
    wrap.appendChild(go);
    return wrap;
  }

  const name = document.createElement("button");
  name.type = "button";
  name.className = "namebtn";
  name.appendChild(row.sort_last || row.sort_first
    ? namePartText(row, column)
    : document.createTextNode(row.sid || "(no name)"));
  if (!row.scanned) name.classList.add("dim");
  name.title = "Click if this is not whose paper this is.";
  name.onclick = () => armRematch(row.id);
  wrap.appendChild(name);

  if (rematchArmed === row.id) {
    const go = document.createElement("button");
    go.type = "button";
    go.className = "iconbtn rematch";
    go.appendChild(icon("rematch"));
    go.title = "Match this paper to a different student";
    go.setAttribute("aria-label", go.title);
    go.onclick = () => openRematch(row);
    wrap.appendChild(go);
  }
  return wrap;
}

//: Which row has shown its re-match button. One at a time: two armed
//: rows would be two half-started actions with nothing saying which.
let rematchArmed = "";

function armRematch(id) {
  rematchArmed = rematchArmed === id ? "" : id;
  renderMatched();
}

function matchedBoxCell(row) {
  const crops = row.crops || [];
  /* Which pages of the paper did not come back (DESIGN 31). Only on a
     paper that is here at all: one that never came back is the
     absent row, which says so in its own way. */
  const lost = row.scanned ? (row.lost || []) : [];
  if (!crops.length && !row.look && !lost.length) return noPaper();
  const box = document.createElement("span");
  box.className = "matched-box";
  // Usually one. Two when the sheet went through the copier twice,
  // and then both are here on purpose: if they disagree the
  // suggestion was withheld, and the two pictures are the reason why.
  box.classList.toggle("twice", crops.length > 1);
  crops.forEach((crop, i) => {
    const img = document.createElement("img");
    // The row shows the tight cut, round the box the reader found;
    // the popover shows the wide one it came from. The row's job is
    // "is there a tick in it", which wants no paper around it at all.
    img.src = (row.shots || [])[i] || crop;
    img.alt = `the grading box on ${row.name || row.sid}'s ${row.skill}`;
    img.loading = "lazy";
    opensPaper(img, crop, "the grading box, close up", row);
    box.appendChild(img);
  });
  // The sheet with the box did not come back, so there is no box to
  // show. The first sheet that did is what he marks it from.
  if (!crops.length && row.look) {
    const img = document.createElement("img");
    img.src = row.look;
    img.alt = `the first page of ${row.name || row.sid}'s ${row.skill} `
            + `that came back`;
    img.loading = "lazy";
    opensPaper(img, row.look, img.alt, row);
    box.appendChild(img);
  }
  if (lost.length) {
    const of = rowPages(row).length;
    box.appendChild(rowFlag(lost.length === 1
      ? `Page ${lost[0]} of ${of} did not come back.`
      : `Pages ${lost.join(" and ")} of ${of} did not come back.`));
  }
  return box;
}

function matchedMarkCell(row) {
  return makeTrack({ choices: markChoices(reviewOutcomes, row.scanned),
                     value: row.outcome, label: "Mark",
                     onPick: (id) => setOutcome(row.id, id) });
}

/* Point this paper at a different student.
 *
 * This was called and never written -- the button armed, and clicking
 * it threw. The arming half was reported as though it were the
 * feature, which it was not.
 *
 * Guesses first. There are two, and they disagree often enough to be
 * worth separating: the code in the footer says whose paper the index
 * thinks this is, and the crop says whose name is written on it. When
 * re-matching is happening at all, the index is the one under
 * suspicion -- so the suggestions are the students whose names look
 * like what is written, and the rest of the class follows in roster
 * order so the list is still a list you can find anybody in.
 *
 * Only students who sat this skill in this job: the `printed` table
 * knows who was given what, and on a redo not everybody takes the
 * same skills. A paper for N3 cannot belong to somebody who was
 * never handed an N3.
 */
function openRematch(row) {
  const box = document.getElementById("rematch-box");
  box.dataset.id = row.id;
  document.getElementById("rematch-for").textContent =
    `${row.skill} · page ${row.page}`;
  const field = document.getElementById("rematch-find");
  field.value = "";
  // Rebound each time rather than once at startup, because the row
  // is the thing being filtered for and it changes on every open.
  field.oninput = () => fillRematch(row, field.value);
  // Escape leaves it alone, which is the answer a panel over a table
  // of ninety rows needs to have.
  field.onkeydown = (e) => { if (e.key === "Escape") closeRematch(); };
  const shut = document.getElementById("rematch-shut");
  shut.textContent = "";
  shut.appendChild(icon("fail"));
  shut.onclick = closeRematch;
  fillRematch(row, "");
  box.hidden = false;
  field.focus();
}

function closeRematch() {
  const box = document.getElementById("rematch-box");
  box.hidden = true;
  box.dataset.id = "";
  rematchArmed = "";
  renderMatched();
}

/* Who could have written this paper, most likely first.
 *
 * `sameSkill` is everybody the job handed this skill to. The order
 * within it is the only judgement here: a name that starts with what
 * the crop appears to say, then a name containing it, then the rest
 * by surname. There is no OCR, so "what the crop appears to say" is
 * whatever he types -- the field is the reader, and he is looking at
 * the picture while he types into it.
 */
function rematchChoices(row, typed, anyone = false) {
  const sameSkill = (rematchPool[row.skill] || []);
  // `anyone`: the rest of the roster as well, after them (DESIGN 39). A
  // paper is handed to somebody else, or an extra is, and they were
  // printed nothing. "Match to..." leaves it off: it fills a paper the
  // job printed.
  const printed = new Set(sameSkill.map(w => w.sid));
  const everyone = anyone ? rematchRoster.filter(w => !printed.has(w.sid)) : [];
  const q = typed.trim().toLowerCase();
  if (!q) return { likely: [], rest: sameSkill, others: everyone };
  const starts = [], holds = [], rest = [], others = [];
  for (const who of [...sameSkill, ...everyone]) {
    const hay = `${who.name} ${who.sid}`.toLowerCase();
    if (hay.startsWith(q) || (who.sort_last || "").toLowerCase().startsWith(q))
      starts.push(who);
    else if (hay.includes(q)) holds.push(who);
    else (printed.has(who.sid) ? rest : others).push(who);
  }
  return { likely: starts.concat(holds), rest, others };
}

//: skill -> everybody the job gave that skill to, in roster order.
//: Built from the review rows themselves, because those are exactly
//: the papers the job printed.
let rematchPool = {};
//: Everyone enrolled, from the read: whom a paper can be matched to
//: (DESIGN 39). The same list Progress has (`_people`).
let rematchRoster = [];

// By surname inside section, which is the order he reads a class list
// in -- and the same order the Roster opens on.
const byClassList = (a, b) =>
  (a.section || "").localeCompare(b.section || "", undefined, { numeric: true })
  || (a.sort_last || a.name).localeCompare(b.sort_last || b.name);

function buildRematchPool(rows) {
  const pool = {};
  for (const row of rows) {
    if (!row.sid) continue;
    (pool[row.skill] = pool[row.skill] || []).push({
      sid: row.sid, name: row.name,
      sort_last: row.sort_last, sort_first: row.sort_first,
      section: row.section,
    });
  }
  for (const skill of Object.keys(pool)) pool[skill].sort(byClassList);
  rematchPool = pool;
}

function fillRematch(row, typed) {
  const list = document.getElementById("rematch-list");
  list.textContent = "";
  const { likely, rest, others } = rematchChoices(row, typed, true);
  // An extra nobody wrote on has no one to have (DESIGN 38). Only on a
  // paper printed without a name: a printed name is somebody's.
  if (row.unowned) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "rematch-pick";
    const sec = document.createElement("span");
    sec.className = "muted";
    sec.textContent = "Other pages";
    b.append(document.createTextNode("No one"), sec);
    b.onclick = () => { closeRematch(); setAside(row); };
    list.appendChild(b);
  }
  const add = (who) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "rematch-pick";
    if (who.sid === row.sid) b.classList.add("current");
    const nm = document.createElement("span");
    nm.textContent = filedNames("matched") && who.sort_last && who.sort_first
      ? `${who.sort_last}, ${who.sort_first}` : who.name;
    const sec = document.createElement("span");
    sec.className = "muted";
    sec.textContent = who.section || "";
    b.append(nm, sec);
    b.onclick = () => applyRematch(row.id, who);
    list.appendChild(b);
  };
  const band = (words) => {
    const h = document.createElement("div");
    h.className = "rematch-band";
    h.textContent = words;
    list.appendChild(h);
  };
  if (likely.length) { band("Likely"); likely.forEach(add); }
  if (rest.length) { band("Printed this skill"); rest.forEach(add); }
  if (others.length) { band("Everyone else"); others.forEach(add); }
  if (!likely.length && !rest.length && !others.length)
    band("Nobody on the roster");
}

/* The re-match itself, which is a pending change like any other.
 *
 * It does not write anything. The save bar owns that, and a paper
 * pointed at the wrong person is exactly the kind of mistake that
 * wants an undo. `touched` is what the bar counts.
 */
function applyRematch(id, who) {
  const row = reviewRows.find(r => r.id === id);
  if (!row) return;
  row.sid = who.sid;
  row.name = who.name;
  row.sort_last = who.sort_last;
  row.sort_first = who.sort_first;
  // The section comes with the student, so Sec fills itself in. It
  // was blank on an unowned paper for the same reason the name was:
  // nothing on the sheet said whose it was.
  row.section = who.section;
  row.rematched = true;
  row.touched = true;
  closeRematch();
  refreshScansDirty();
}

/* A paper printed without a name that is no one's (DESIGN 38): off the
   Papers table, each of its sheets into Other pages with its picture.
   Nothing is recorded for it, so Save stops waiting for it. The rows
   keep the paper, for Put back. */
function setAside(row) {
  reviewRows = reviewRows.filter(r => r !== row);
  for (const page of rowPages(row)) {
    for (const a of page.at || []) {
      unplacedRows.push({ file: a.file, at: a.page, status: "aside",
                          code: "", reason: "", look: a.look || "",
                          aside: row });
    }
  }
  renderMatched();
  renderUnplaced();
  refreshScansDirty();
}

/* Back to the Papers table as it was, without a student. */
function putBack(row) {
  unplacedRows = unplacedRows.filter(r => r.aside !== row);
  reviewRows.push(row);
  document.getElementById("scan-review").hidden = false;
  renderMatched();
  renderUnplaced();
  refreshScansDirty();
}

/* ---- the pages with no home -------------------------------------------
 *
 * Preview, File, Page, Description, Match. Everything the reader could
 * not place: a blank sheet, a page whose code would not read, a code
 * from somewhere else, a code naming a job this course has not got.
 *
 * The preview is the point of the table. A row saying "copier-1.pdf,
 * page 23, no code found" is a row about a page you cannot see, and
 * the only question being asked -- is this a real paper or a cover
 * sheet or the back of something -- is a question about what it looks
 * like.
 */
let unplacedRows = [];

const UNPLACED_COLUMNS = [
  { key: "_look", label: "Preview", sortable: false, cell: unplacedLook },
  { key: "file", label: "File" },
  { key: "at", label: "Page", cls: "mid",
    // Padded so 9 sorts before 10 rather than after it.
    value: r => String(r.at).padStart(4, "0") },
  { key: "status", label: "Description", value: r => scanSaid(r.status),
    // The reason, when there is one, is why a job could not be found --
    // most often a folder that was moved, which the instructor can fix.
    cell: r => document.createTextNode(
      scanSaid(r.status) + (r.reason ? ` — ${r.reason}` : "")) },
  { key: "_match", label: "Match", sortable: false, cell: unplacedMatch },
];

const UNPLACED_SORT = [
  { key: "file", desc: false },
  { key: "at", desc: false },
];

const unplacedTable = makeTable({
  key: "unplaced",
  el: () => document.getElementById("scan-unplaced-table"),
  columns: UNPLACED_COLUMNS,
  defaults: UNPLACED_SORT,
  resetTitle: "Back to file, then page.",
  rows: () => unplacedRows,
  redraw: () => renderUnplaced(),
});

/* What a failed page is called, in a table cell.
 *
 * Shorter than `SCAN_OUTCOME.short`, which is a column label for the
 * old stack listing: "No code found" says what happened, where
 * "Could not read" says what I did about it. */
const SCAN_SAID = {
  blank: "Blank",
  unreadable: "No code found",
  foreign: "A code from something else",
  "unknown-run": "Names a job this course has not got",
  "unknown-page": "Names a page that job does not have",
  aside: "No one's",
};

function scanSaid(status) {
  return SCAN_SAID[status] || scanOutcome(status).short;
}

function unplacedLook(row) {
  if (!row.look) return noPaper();
  const img = document.createElement("img");
  img.className = "unplaced-look";
  img.src = row.look;
  img.alt = `page ${row.at} of ${row.file}`;
  img.loading = "lazy";
  peekable(img, row.look, "click for the whole page");
  img.classList.add("openable");
  // `openPages` wants something to put in its title. An unplaced page
  // has no student and no skill, so it is named by where it is --
  // which is all anybody knows about it.
  img.onclick = () => openPages(
    { name: row.file, skill: `page ${row.at}` },
    [{ n: 1, at: [{ file: row.file, page: row.at }] }]);
  return img;
}

function unplacedMatch(row) {
  // A blank sheet is not a paper anybody mislaid. There is nobody to
  // match it to, and offering the control would be offering to do
  // something that makes no sense.
  if (row.status === "blank") return noPaper();
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn small";
  // A sheet of a paper set aside placed itself by its code, so it is
  // not matched by hand: it goes back as the paper it is (DESIGN 38).
  if (row.aside) {
    b.textContent = "Put back";
    b.title = "Back to Papers, to say whose it is";
    b.onclick = () => putBack(row.aside);
    return b;
  }
  b.textContent = "Match to…";
  b.onclick = () => openMatchTo(row);
  return b;
}

/* ------------------------------------------- the imported stacks --

   Every PDF this course has been given, kept so one can be opened
   again without finding the email. The useful column is `Runs`: a
   stack holds pages from one job or several, and often only part of
   one, and that is how he finds the stack he wants.

   Reopening is not a re-import. The file is already here, and the
   matches and marks he saved come back with it -- see
   `record.scan_corrections`. */
let storeRows = [];
let storeChosen = new Set();

const STORE_COLUMNS = [
  { key: "_pick", label: "", sortable: false, cls: "pick", cell: storePick },
  { key: "added", label: "Imported", value: r => r.added || "",
    cell: storeWhen },
  { key: "original", label: "From", value: r => r.original || "" },
  { key: "pages", label: "Pages", cls: "mid",
    value: r => String(r.pages).padStart(5, "0") },
  { key: "_runs", label: "Runs", sortable: false, cell: storeRuns },
  { key: "bytes", label: "Size", cls: "mid",
    value: r => String(r.bytes).padStart(12, "0"),
    cell: r => document.createTextNode(saidSize(r.bytes)) },
  { key: "_bin", label: "", sortable: false, cell: storeForget },
];

const storeTable = makeTable({
  key: "store",
  el: () => document.getElementById("scan-store-table"),
  columns: STORE_COLUMNS,
  // Newest first: the stack he wants is nearly always the last one
  // he gave it.
  defaults: [{ key: "added", desc: true }],
  resetTitle: "Back to newest first.",
  rows: () => storeRows,
  rowClass: (row) => (row.onDisk ? "" : "gone"),
  rowDone: (tr, row) => { tr.dataset.id = row.scan_id; },
  redraw: () => renderStore(),
});

/* Bytes as something readable. One decimal below 10, none above:
   "9.4 MB" and "41 MB" are both four characters of information and
   "41.3 MB" is a third that nobody is going to act on. */
function saidSize(bytes) {
  const mb = (bytes || 0) / (1024 * 1024);
  if (mb < 0.1) return "<0.1 MB";
  return (mb < 10 ? mb.toFixed(1) : Math.round(mb)) + " MB";
}

/* When a stack arrived.

   `added` is a full timestamp and `spokenDay` wants a date -- it
   splits on "-" and chokes on `07T14:49:10` -- so the day is sliced
   off first. The clock time goes in the tooltip rather than beside
   the day: two stacks on one afternoon are told apart by what they
   were called, and a date and a time with a separator between them
   is the tic this codebase bans. */
function storeWhen(row) {
  const span = document.createElement("span");
  const stamp = row.added || "";
  span.textContent = spokenDay(stamp.slice(0, 10)) || stamp;
  if (stamp.length > 10) span.title = stamp.replace("T", " ");
  return span;
}

function storePick(row) {
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = storeChosen.has(row.scan_id);
  // A stack whose file has gone can still be read *about* -- the row
  // says what was in it -- but there is nothing to open.
  box.disabled = !row.onDisk;
  box.title = row.onDisk
    ? "Choose this stack to open again."
    : "This file is not in the scans folder any more.";
  box.setAttribute("aria-label", box.title);
  box.onchange = () => {
    if (box.checked) storeChosen.add(row.scan_id);
    else storeChosen.delete(row.scan_id);
    renderStore();
  };
  return box;
}

/* Which runs a stack holds, and how much of each.

   `4 of 43` is the whole point of this column: a stack is often part
   of a job, because the copier split it or because he scanned what
   was on his desk. The run number is the link back -- clicking it
   opens that run. */
function storeRuns(row) {
  const wrap = document.createElement("span");
  wrap.className = "storeruns";
  if (!row.runs || !row.runs.length) {
    const none = document.createElement("span");
    none.className = "dim";
    none.textContent = row.placed === 0 ? "nothing placed" : "\u2014";
    wrap.appendChild(none);
    return wrap;
  }
  for (const run of row.runs) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "runchip";
    const whole = run.printed && run.pages >= run.printed;
    chip.textContent = run.run_no ? `#${run.run_no}` : (run.title || "?");
    // Only when it is *part* of a run. A bare chip means the whole
    // job is in this stack, and saying "4" beside "#1" reads as
    // fourteen before it reads as anything useful.
    if (!whole) {
      const count = document.createElement("span");
      count.className = "runchip-n";
      count.textContent = `${run.pages}/${run.printed}`;
      chip.appendChild(count);
    }
    chip.title = `${run.title || run.run_id}`
      + (whole ? ` \u2014 all ${run.pages} papers`
               : ` \u2014 ${run.pages} of its ${run.printed} papers`)
      + ". Open this run.";
    // Straight to that run's own page. The hash moves the tab and
    // `showRun` opens the detail, which is the pair the Runs tab
    // itself uses -- not a third way in.
    chip.onclick = () => { location.hash = "#runs"; showRun(run.run_id); };
    wrap.appendChild(chip);
  }
  return wrap;
}

function storeForget(row) {
  const bin = document.createElement("button");
  bin.type = "button";
  bin.className = "iconbtn tiny danger";
  bin.appendChild(icon("trash"));
  bin.title = "Forget this stack. Your results from it are kept.";
  bin.setAttribute("aria-label", bin.title);
  bin.onclick = () => forgetStack(row);
  return bin;
}

async function loadStore() {
  const out = await api("/api/scan/list", {});
  if (!out) return;
  storeRows = out.scans || [];
  storeChosen = new Set([...storeChosen].filter(
    id => storeRows.some(r => r.scan_id === id && r.onDisk)));
  renderStore();
}

function renderStore() {
  const box = document.getElementById("scan-store");
  if (!box) return;
  box.hidden = !storeRows.length;
  if (!storeRows.length) return;
  storeTable.render();
  const here = storeRows.filter(r => r.onDisk).length;
  const mb = saidSize(storeRows.reduce(
    (a, r) => a + (r.onDisk ? r.bytes : 0), 0));
  document.getElementById("store-count").textContent =
    `${storeRows.length} stack${storeRows.length === 1 ? "" : "s"}`
    + (here < storeRows.length ? `, ${here} still here` : "")
    + `, ${mb}`;
  const bar = document.getElementById("store-bar");
  bar.hidden = storeChosen.size === 0;
  document.getElementById("store-chosen").textContent =
    `${storeChosen.size} chosen`;
}

async function openStacks() {
  const ids = [...storeChosen];
  if (!ids.length) return;
  const out = await api("/api/scan/reopen", { ids });
  if (!out) return;
  storeChosen.clear();
  renderStore();
  // The same two lines `scanStart` ends on: the read is running on
  // the server now and the bar follows it.
  scanReading = true;
  scanState("reading", "Reading…", 0);
  scanPoll();
}

async function forgetStack(row) {
  const ok = await ask({
    title: `Forget ${row.original || row.scan_id}?`,
    body: "It leaves this list and the matches you made on it are "
      + "lost, so opening the same PDF later would be a fresh read. "
      + "Every result you recorded from it is kept.",
    yes: "Forget it",
  });
  if (!ok) return;
  const out = await api("/api/scan/forget", { id: row.scan_id });
  if (!out) return;
  storeRows = out.scans || [];
  storeChosen.delete(row.scan_id);
  renderStore();
  toast("Forgotten.");
}

function renderUnplaced() {
  const box = document.getElementById("scan-unplaced");
  if (!box) return;
  box.hidden = !unplacedRows.length;
  if (!unplacedRows.length) return;
  unplacedTable.render();
  const n = unplacedRows.length;
  document.getElementById("unplaced-count").textContent =
    `${n} page${n === 1 ? "" : "s"}`;
}

/* Matching one of these by hand: the skill first, then the student.
 *
 * That order, and not the other way round, because the skill narrows
 * the list of people who could own the paper -- on a redo each
 * student picks one or two skills out of fourteen, so "who took N3"
 * is a much shorter question than "which of this student's skills is
 * this". The people come from the papers the job actually printed,
 * which is what `rematchPool` holds.
 */
let matchTo = null;

function openMatchTo(row) {
  matchTo = { row, skill: "" };
  const box = document.getElementById("rematch-box");
  box.hidden = false;
  drawMatchTo();
  // The panel sits above the Papers table and this button is in the
  // table below it, so it opened out of sight: a click that did
  // nothing visible (seen 2026-12-01). Its first step has no field to
  // focus, which is what brings the re-match panel into view.
  box.scrollIntoView({ block: "nearest" });
}

function drawMatchTo() {
  const { row, skill } = matchTo;
  document.getElementById("rematch-for").textContent =
    `${row.file} · page ${row.at}`;
  const field = document.getElementById("rematch-find");
  const shut = document.getElementById("rematch-shut");
  shut.textContent = "";
  shut.appendChild(icon("fail"));
  shut.onclick = closeMatchTo;

  if (!skill) {
    document.getElementById("rematch-ask").textContent = "Which skill is it?";
    field.hidden = true;
    const list = document.getElementById("rematch-list");
    list.textContent = "";
    const skills = Object.keys(rematchPool).sort();
    if (!skills.length) {
      const none = document.createElement("div");
      none.className = "rematch-band";
      none.textContent = "No job in this stack to match it to";
      list.appendChild(none);
      return;
    }
    for (const name of skills) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "rematch-pick";
      const label = document.createElement("span");
      label.textContent = name;
      const many = document.createElement("span");
      many.className = "muted";
      many.textContent = `${rematchPool[name].length} took it`;
      b.append(label, many);
      b.onclick = () => { matchTo.skill = name; drawMatchTo(); };
      list.appendChild(b);
    }
    return;
  }

  // The third step, only when the student's paper is short of more
  // than one page: which of them this sheet is (DESIGN 31).
  if (matchTo.paper) {
    const { who, paper } = matchTo;
    document.getElementById("rematch-ask").textContent =
      `Which page of ${who.name}'s ${skill} is it?`;
    field.hidden = true;
    const list = document.getElementById("rematch-list");
    list.textContent = "";
    const back = document.createElement("button");
    back.type = "button";
    back.className = "rematch-back";
    back.textContent = `← not ${who.name}`;
    back.onclick = () => { matchTo.paper = null; drawMatchTo(); };
    list.appendChild(back);
    for (const n of paper.lost) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "rematch-pick";
      const label = document.createElement("span");
      label.textContent = `Page ${n}`;
      const of = document.createElement("span");
      of.className = "muted";
      of.textContent = `of ${rowPages(paper).length}`;
      b.append(label, of);
      b.onclick = () => applyMatchTo(row, skill, who, n);
      list.appendChild(b);
    }
    return;
  }

  document.getElementById("rematch-ask").textContent = `Whose ${skill} is it?`;
  field.hidden = false;
  field.value = "";
  field.oninput = () => fillMatchTo(field.value);
  field.onkeydown = (e) => { if (e.key === "Escape") closeMatchTo(); };
  fillMatchTo("");
  field.focus();
}

function fillMatchTo(typed) {
  const { row, skill } = matchTo;
  // The same ranking the re-match picker uses, over the same pool.
  const fake = { skill, sid: "" };
  const { likely, rest } = rematchChoices(fake, typed);
  const list = document.getElementById("rematch-list");
  list.textContent = "";
  const band = (words) => {
    const h = document.createElement("div");
    h.className = "rematch-band";
    h.textContent = words;
    list.appendChild(h);
  };
  const add = (who) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "rematch-pick";
    const nm = document.createElement("span");
    nm.textContent = filedNames("matched") && who.sort_last && who.sort_first
      ? `${who.sort_last}, ${who.sort_first}` : who.name;
    const sec = document.createElement("span");
    sec.className = "muted";
    sec.textContent = who.section || "";
    b.append(nm, sec);
    b.onclick = () => applyMatchTo(row, skill, who);
    list.appendChild(b);
  };
  // A way back, because picking the wrong skill is the likely mistake
  // and reopening the panel to fix it would be a silly price.
  const back = document.createElement("button");
  back.type = "button";
  back.className = "rematch-back";
  back.textContent = `← not ${skill}`;
  back.onclick = () => { matchTo.skill = ""; drawMatchTo(); };
  list.appendChild(back);
  if (likely.length) { band("Likely"); likely.forEach(add); }
  if (rest.length) {
    band(likely.length ? "Everyone else" : "Everyone who took this");
    rest.forEach(add);
  }
}

function closeMatchTo() {
  matchTo = null;
  document.getElementById("rematch-box").hidden = true;
  document.getElementById("rematch-find").hidden = false;
  document.getElementById("rematch-ask").textContent = "Whose paper is this?";
}

/* The sheet joins the paper it belongs to (DESIGN 31).
 *
 * Not a row of its own. The paper already has one -- the people
 * offered are those with a row for this skill -- and two rows for one
 * paper were two marks for one skill, the later saved over the
 * earlier. The sheet fills the page of that paper that did not come
 * back, leaves the unplaced table, and the row's warning follows.
 * When the paper is short of more than one page the panel asks which
 * this is (`n`), rather than guessing.
 *
 * It was never placed, so nothing was cut from it and nothing read. A
 * paper that was down as absent came back after all: its "absent" is
 * cleared and it waits for a mark, made from the page. When the box's
 * sheet is still not here, the Box column shows this sheet instead.
 */
function applyMatchTo(sheet, skill, who, n) {
  const named = `${who.name}'s ${skill}`;
  // The page's own code named a job, when it could be read at all;
  // otherwise any job in the stack, and two would be a question.
  const papers = reviewRows.filter(r => r.sid === who.sid
    && r.skill === skill && (!sheet.run || r.run === sheet.run));
  const short = papers.filter(r => (r.lost || []).length);
  if (short.length !== 1) {
    toast(!papers.length ? `${who.name} has no ${skill} paper in this stack.`
      : !short.length ? `${named} already has every page. If one of them `
                        + `is not theirs, re-match that one first.`
      : `${who.name} has ${short.length} ${skill} papers short of a page `
        + `here, so which this belongs to is not clear. Nothing was matched.`,
      true);
    return;
  }
  const paper = short[0];
  if (n === undefined && paper.lost.length > 1) {
    matchTo.who = who;
    matchTo.paper = paper;
    drawMatchTo();
    return;
  }
  if (n === undefined) n = paper.lost[0];
  const pages = rowPages(paper);
  const shown = pages.findIndex(p => (p.at || []).length);
  // Marked as matched by hand, with how it was read and its picture,
  // so the viewer can offer to unmatch it and put it back as it was.
  pages[n - 1].at = [{ file: sheet.file, page: sheet.at, byHand: true,
                       status: sheet.status, look: sheet.look || "" }];
  // Unmatched from some paper earlier and matched again now: the match
  // is the answer, so no paper still lets it go.
  for (const r of reviewRows) {
    if (r.released) {
      r.released = r.released.filter(
        x => !(x.file === sheet.file && x.page === sheet.at));
    }
  }
  paper.lost = paper.lost.filter(k => k !== n);
  paper.joined = (paper.joined || []).concat(
    { file: sheet.file, page: sheet.at, runPage: pages[n - 1].runPage });
  if (!(paper.crops || []).length && sheet.look
      && (shown < 0 || n - 1 < shown)) {
    paper.look = sheet.look;
  }
  if (!paper.scanned) {
    paper.scanned = true;
    paper.outcome = "";
  }
  paper.pagesMoved = true;
  paper.touched = true;
  unplacedRows = unplacedRows.filter(
    u => !(u.file === sheet.file && u.at === sheet.at));
  closeMatchTo();
  renderMatched();
  renderUnplaced();
  refreshScansDirty();
}

/* The assessment, and the re-scan mark when this paper has been
 * graded before and has come back.
 *
 * The mark goes here rather than beside the name: it is a fact about
 * which *job* this row belongs to and why it is in the table at all,
 * and the name end of the row is already carrying the clash flag and
 * the by-id ring. */
function matchedAssessmentCell(row) {
  const wrap = document.createElement("span");
  wrap.className = "assesscell";
  const text = document.createElement("span");
  text.className = "assessname";
  text.textContent = row.assessment || `Job ${row.run}`;
  wrap.appendChild(text);
  if (row.rescan) {
    const mark = document.createElement("span");
    mark.className = "rescanmark";
    mark.appendChild(icon("record"));
    mark.title = "This paper was graded before and has come back. "
               + "Its recorded result is already in the Mark column; "
               + "change it only if this reading is the better one.";
    mark.setAttribute("role", "img");
    mark.setAttribute("aria-label", mark.title);
    wrap.appendChild(mark);
  }
  return wrap;
}

function renderMatched() {
  if (!document.getElementById("scan-matched")) return;
  matchedTable.render();
}

/* What the save had to say, kept on the page rather than in a toast.
 *
 * A toast is right for "it worked" and wrong for "two of these name
 * a student the print record never printed" -- that is something to
 * look at, and nine seconds is not long enough to look at anything.
 */
function reviewNote(out) {
  const line = document.getElementById("review-unsaved");
  const parts = [];
  if (out.unprinted && out.unprinted.length) {
    parts.push(`${out.unprinted.length} of these name a paper the print `
      + `record has no trace of printing (`
      + out.unprinted.map(u => `${u.sid} ${u.skill}`).join(", ")
      + `). They were saved anyway -- your decision is yours -- but `
      + `the page index and the record disagree, which is worth a `
      + `look.`);
  }
  if (out.noRun && out.noRun.length) {
    parts.push(`Run ${out.noRun.join(", ")} is not in this course's `
      + `record, so nothing from it could be saved.`);
  }
  line.textContent = parts.join(" ");
  line.hidden = !parts.length;
}

function renderReview(data) {
  /* `saved` starts as whatever the record already holds for that
     paper, which the server sends. A stack read a second time then
     comes up clean instead of offering six results that went in the
     first time -- and a row the record disagrees with still shows
     as unsaved, which is exactly when it should.

     `outcome` is the suggestion, so a paper already recorded as
     something else keeps its old answer visible as "not saved"
     until he looks. */
  rematchRoster = [...(data.roster || [])].sort(byClassList);
  reviewRows = (data.review || []).map(
    r => ({ ...r,
            touched: false,
            saved: r.recorded || "",
            outcome: r.recorded || r.outcome }));
  // Set aside as no one's at an earlier save (DESIGN 38).
  for (const row of reviewRows.filter(r => r.aside)) setAside(row);
  document.getElementById("review-unsaved").hidden = true;
  reviewOutcomes = data.outcomes || [];
  const box = document.getElementById("scan-review");
  box.hidden = !reviewRows.some(rowShown);
  if (!reviewRows.length) return;

  /* Every paper arrives with a decision already in it: the reader's
     call for one that came back, and `absent` for one that did not.
     His job is to read down the column and change what is wrong, not
     to enter 86 answers -- which is why there is no "agree with the
     rest" button. There was one. It set a flag nothing read, and
     then disabled itself.

     What makes that safe rather than lazy is the confidence sort:
     the readings least worth trusting are at the top of the table,
     so the ones to argue with are the ones he reaches first. */

  // One table, sorted least-sure first. The three lists this
  // replaces -- the ones needing a look, a fold-away for the rest --
  // made you work out which list a paper was in before you could
  // look at it, and a sort does that job without cutting the table
  // into pieces.
  renderMatched();
  countReview();
}

/* A count that is a piece of work, wearing the mark he would make on
 * the paper himself: the struck-through sheet for one that never came
 * back, the question mark for one that could not be placed. Same two
 * glyphs the review uses for `absent` and `queried`, so the chip and
 * the row he ends up on are visibly the same claim. */
/* The chips shed their words when there is no room -- all of them at
 * once, across every card, so two cards side by side never disagree
 * about how a count is written.
 *
 * They do not wrap. A chip pushed onto a second line leaves the card
 * two rows tall with one word on the end of it, which is the thing
 * this layout exists to avoid.
 *
 * Always measured in the roomy state: `.tight` comes off, the lines
 * are asked whether they overflow, and it goes back on only if one
 * does. Measuring in whichever state happens to be current is how a
 * fitter ends up flapping between two answers -- collapse makes room,
 * room un-collapses, repeat. Reading the same question every time
 * gives the same answer every time.
 */
function fitChips() {
  const jobs = document.getElementById("scan-jobs");
  if (!jobs) return;
  jobs.classList.remove("tight");
  const over = [...jobs.querySelectorAll(".jobline")]
    .some(line => line.scrollWidth > line.clientWidth + 1);
  jobs.classList.toggle("tight", over);
}

/* One observer for the life of the page. The class it toggles changes
 * the chips' width and not the container's, so it cannot wake itself. */
let chipFitter = null;

function watchChipFit() {
  if (chipFitter) return;
  const jobs = document.getElementById("scan-jobs");
  if (!jobs || typeof ResizeObserver === "undefined") return;
  chipFitter = new ResizeObserver(fitChips);
  chipFitter.observe(jobs);
}

/* `tone` is "work" by default -- the warning colour, because a chip is
 * something that wants a person. A re-scan wants nobody: it is the
 * explanation for the other numbers being small, so it gets the same
 * shape and a quiet colour. Same badge, not the same alarm. */
function scanChip(n, what, glyph, tone, onclick) {
  // A button when it does something: "not back" shows its rows.
  const chip = document.createElement(onclick ? "button" : "span");
  chip.className = tone === "calm" ? "jobchip jobchip-calm" : "jobchip";
  if (onclick) {
    chip.type = "button";
    chip.onclick = () => onclick(chip);
  }
  chip.appendChild(icon(glyph));
  // Two spans, because the word goes and the number stays. A glyph
  // alone says which problem; it does not say how much of it.
  const count = document.createElement("span");
  count.className = "jobnum";
  count.textContent = String(n);
  const word = document.createElement("span");
  word.className = "jobword";
  word.textContent = what;
  chip.append(count, word);
  return chip;
}

/* One card per print job: what it was called, when it was printed,
 * what came back, and what still wants a person.
 *
 * `facts` are settled and read as plain text. `chips` are work, and
 * they sit at the right-hand end of the same line -- absent at zero
 * rather than reading "0 missing", which is a thing to notice and
 * then dismiss. */
function scanJob(title, date, facts, chips) {
  const box = document.createElement("section");
  box.className = "scan-job";

  const head = document.createElement("header");
  head.className = "jobhead";
  const name = document.createElement("h3");
  name.className = "jobname";
  name.textContent = title;
  head.appendChild(name);
  if (date) {
    const when = document.createElement("span");
    when.className = "jobdate";
    when.textContent = date;
    head.appendChild(when);
  }

  const line = document.createElement("div");
  line.className = "jobline";
  for (const [text, muted] of facts) {
    const span = document.createElement("span");
    span.className = muted ? "jobsoft" : "jobstat";
    span.textContent = text;
    line.appendChild(span);
  }
  const gap = document.createElement("span");
  gap.className = "spacer";
  line.appendChild(gap);
  for (const chip of chips) line.appendChild(chip);

  box.append(head, line);
  return box;
}

function renderScan(data) {
  document.getElementById("scan-result").hidden = false;

  // The page header carries nothing: the counts belong to the job
  // they came from, and the page total is already on the drop strip.
  document.getElementById("scan-count").textContent = "";

  unplacedRows = data.unplaced || [];
  renderUnplaced();
  notBackShown = new Set();

  const jobs = document.getElementById("scan-jobs");
  jobs.textContent = "";
  const pile = pileCounts(data);
  // Blank and unmatched belong to the pile, not to a job. With one
  // job -- the ordinary case -- there is nowhere else they could have
  // come from, so they go on its card. With several, they would be a
  // guess, and they get a card of their own instead.
  const alone = data.runs.length === 1;

  for (const run of data.runs) {
    const count = jobCounts(data, run);
    const facts = [[`${count.matched} matched`, false]];
    if (alone && pile.blank) facts.push([`${pile.blank} blank`, true]);
    const chips = [];
    /* Re-scans first. It is the reason the other numbers on this card
       are small, so reading it after them is reading them without
       knowing why. */
    if (run.rescanned)
      chips.push(scanChip(run.rescanned, "re-scanned", "record", "calm"));
    if (count.missing)
      chips.push(scanChip(count.missing, "missing", "absent"));
    /* Papers of this job that came back in no stack, most saved as
       absent (DESIGN 41). Quiet, because nothing is asked of him; a
       button, because the rows are there to be read. It replaces
       "already settled", which listed none of them. */
    if (run.notBack) {
      const no = run.no;
      const chip = scanChip(run.notBack, "not back", "absent", "calm",
        (el) => {
          if (notBackShown.has(no)) notBackShown.delete(no);
          else notBackShown.add(no);
          el.setAttribute("aria-pressed", String(notBackShown.has(no)));
          document.getElementById("scan-review").hidden =
            !reviewRows.some(rowShown);
          renderMatched();
        });
      chip.setAttribute("aria-pressed", String(notBackShown.has(no)));
      chip.title = "Papers printed for this job that came back in no "
                 + "stack. Click to show them in Papers.";
      chips.push(chip);
    }
    if (alone && pile.unmatched)
      chips.push(scanChip(pile.unmatched, "unmatched", "query"));
    jobs.appendChild(scanJob(run.title || `Job ${run.no}`,
                             shortDay(run.date), facts, chips));
  }

  if (!alone && (pile.blank || pile.unmatched))
    jobs.appendChild(scanJob(
      "Other pages", "",
      pile.blank ? [[`${pile.blank} blank`, true]] : [],
      pile.unmatched
        ? [scanChip(pile.unmatched, "unmatched", "query")] : []));

  if (!data.runs.length)
    jobs.appendChild(scanJob("No job", "", [["nothing recognised", true]],
                             pile.unmatched
                               ? [scanChip(pile.unmatched, "unmatched",
                                           "query")] : []));

  fitChips();

  // The duplicates table is gone. A sheet that went through twice
  // shows as two crops in its own row of the matched table, which
  // is the same fact in the place you are already looking.

  // The listing of every page in the stack is gone, along with the
  // `<details>` it hid inside. It was 94 rows to find 4 in, and the
  // 90 it spent them on had each gone exactly where they should. What
  // is left of it is the Other pages table, which is only the ones
  // that did not.

  renderReview(data);
}

function renderRuns() {
  openRun = null;
  mailState = null;
  document.getElementById("runs-list").hidden = false;
  document.getElementById("runs-detail").hidden = true;
  document.getElementById("runs-mail").hidden = true;
  const live = runsState.runs;
  const gone = runsState.delisted;

  runsTable.render();

  const empty = document.getElementById("runs-empty");
  empty.textContent = live.length ? "" : (
    gone.length
      ? "Every run is delisted. They are in the Delisted band."
      : "Nothing has been built for this course yet. Build a print job "
        + "and it appears here.");
  empty.hidden = Boolean(live.length);
  document.querySelector("#runs").hidden = !live.length && !gone.length;

  const count = document.getElementById("runs-count");
  count.textContent = live.length
    ? `${live.length} run${live.length === 1 ? "" : "s"}` : "";
}

function allRuns() {
  return [...runsState.runs, ...runsState.delisted];
}

async function showRun(id) {
  let out;
  try {
    out = await api("/api/run", { id });
  } catch (err) { toast(err.message, true); return; }
  const run = out.run;
  openRun = id;
  mailState = null;
  document.getElementById("runs-list").hidden = true;
  document.getElementById("runs-detail").hidden = false;
  document.getElementById("runs-mail").hidden = true;

  for (const [id, name] of [["run-back", "back"], ["run-prev", "back"],
                            ["run-next", "forward"]]) {
    const b = document.getElementById(id);
    if (!b.firstChild) b.appendChild(icon(name));
  }
  document.getElementById("run-title").textContent = run.title;
  document.getElementById("run-sub").textContent =
    `${spokenDay(run.date) || run.date} \u00b7 built ${builtAt(run.built)}`
    + (run.delisted ? " \u00b7 delisted" : "");

  const facts = document.getElementById("run-facts");
  facts.textContent = "";
  const pairs = [
    [`${run.papers} paper${run.papers === 1 ? "" : "s"}`, ""],
    [`${run.students} student${run.students === 1 ? "" : "s"}`, ""],
    [`seed ${run.seed}`, ""],
  ];
  if (run.extras) pairs.push([`${run.extras} spare`, ""]);
  if (run.graded) pairs.push(["graded", "ok"]);
  for (const [text, cls] of pairs) {
    const chip = document.createElement("span");
    chip.className = "chip" + (cls ? " " + cls : "");
    chip.textContent = text;
    facts.appendChild(chip);
  }

  // Seeds grouped under their skill, so the table is one row per skill
  // rather than one per paper -- 14 rows instead of 29 for a real run.
  const byslug = {};
  for (const s of run.seeds) (byslug[s.slug] = byslug[s.slug] || []).push(s);
  runSkillRows = run.skills.map(skill => ({
    ...skill,
    seeds: (byslug[skill.slug] || []).map(s => `${s.version} ${s.seed}`).join("   "),
  }));
  runSkillsTable.render();
  document.getElementById("run-skill-count").textContent =
    `${run.skills.length} skill${run.skills.length === 1 ? "" : "s"}`;

  // Reprint needs the folder the manifest lives in. A run whose folder
  // has been moved is still a run -- the record is the record -- so it
  // is listed and the button says why it cannot act.
  const why = document.getElementById("run-again-why");
  document.getElementById("run-replay").disabled = !run.onDisk;
  why.textContent = run.onDisk ? "" :
    "This run's folder is not where the record says it is, so it cannot "
    + "be reprinted exactly. Starting a new run from its settings still "
    + "works.";

  const files = document.getElementById("run-files");
  files.textContent = "";
  if (run.onDisk) files.appendChild(fileButtons(run.id, run.files));

  document.getElementById("run-replay").onclick = () => replayRun(run);
  document.getElementById("run-reuse").onclick = () => reuseRun(run);

  const order = allRuns().map(r => r.id);
  const at = order.indexOf(id);
  const prev = document.getElementById("run-prev");
  const next = document.getElementById("run-next");
  prev.disabled = at <= 0;
  next.disabled = at < 0 || at >= order.length - 1;
  prev.onclick = () => showRun(order[at - 1]);
  next.onclick = () => showRun(order[at + 1]);
}

/* What a run printed, one row per skill, in the run's own order until
   sorted. A `makeTable` like every other (DESIGN 26.2). */
let runSkillRows = [];
const runSkillsTable = makeTable({
  key: "runskills",
  el: () => document.getElementById("run-skills"),
  columns: [
    { key: "slug", label: "Skill" },
    { key: "papers", label: "Papers", cls: "ro", text: (r) => String(r.papers) },
    { key: "versions", label: "Versions", cls: "ro", text: (r) => String(r.versions) },
    { key: "seeds", label: "Seeds", cls: "ro seedcell stretch", resetHere: true },
  ],
  resetTitle: "Back to the run's own order.",
  rows: () => runSkillRows,
});

async function replayRun(run) {
  const go = await ask({
    title: "Reprint this run exactly?",
    body: [`${run.papers} paper${run.papers === 1 ? "" : "s"} for the same `
           + `${run.students} student${run.students === 1 ? "" : "s"}, at `
           + `the same seeds.`,
           "Nothing is drawn. A new folder is written beside the original."],
    yes: "Reprint it",
  });
  if (!go) return;
  try {
    const out = await api("/api/run/replay", { id: run.id });
    toast(`Reprinted ${out.papers} paper${out.papers === 1 ? "" : "s"}.`);
  } catch (err) { toast(err.message, true); }
}

async function reuseRun(run) {
  /* Fills the Print tab with a run's settings, unsaved, so it can be
     discarded -- the same as choosing the run under Open on that tab,
     and by the same function. It asks first if there is unsaved print
     work, loads the tab if it has never been opened (Prior assessments
     can be the first tab of a session), and keeps today's title and
     date, which are what made the old run that run. */
  await openIntoPrint("/api/run/reuse", { id: run.id }, true,
                      `Settings from ${run.title}, ${shortSpoken(run.date)}`);
}

async function setRunFlag(id, fields) {
  if (fields.delisted) {
    const go = await ask({
      title: "Delist this run?",
      body: ["It moves to a group at the bottom of the list.",
             "Nothing is deleted, and you can put it back."],
      yes: "Delist it",
    });
    if (!go) return;
  }
  try {
    runsState = await api("/api/run/flag", { id, ...fields });
  } catch (err) { toast(err.message, true); return; }
  renderRuns();
}

// ------------------------------------------------- emailing a run (21) --

/* Every rule is the server's (`mailing.py`): who sat, who is due, what
   each email says. This page sends the subject and body as they stand
   and draws what comes back, so the preview is the email -- the same
   function composes both. */

function mailBody() {
  const s = mailState;
  return {
    id: s.id,
    subject: document.getElementById("mail-subject").value,
    body: document.getElementById("mail-body").value,
    queried: document.getElementById("mail-queried").checked
      ? "send" : "leave out",
    resend: [...s.resend],
  };
}

async function showMail(id) {
  const run = allRuns().find(r => r.id === id);
  if (!run) return;
  openRun = null;
  mailState = { id, run, plan: null, ready: null, at: 0, seq: 0,
                resend: new Set(), sending: false, last: null };
  document.getElementById("runs-list").hidden = true;
  document.getElementById("runs-detail").hidden = true;
  document.getElementById("runs-mail").hidden = false;
  document.getElementById("mail-title").textContent = run.title;
  document.getElementById("mail-sub").textContent = "";
  document.getElementById("mail-out").textContent = "";
  document.getElementById("mail-progress").textContent = "";
  document.getElementById("mail-queried").checked = false;

  let template;
  try {
    template = await api("/api/email/template", {});
  } catch (err) { toast(err.message, true); return; }
  document.getElementById("mail-subject").value = template.subject;
  document.getElementById("mail-body").value = template.body;
  // Settings' pills (DESIGN 49). Writing a tag fires no input event, so
  // what arrives is redrawn here.
  fieldChips(document.getElementById("mail-chips"), template, (tag) => {
    insertTag(mailState.last || document.getElementById("mail-body"), tag);
    refreshMailPlanSoon();
  });
  refreshMailPlan();

  const ready = document.getElementById("mail-ready");
  ready.className = "muted";
  ready.textContent = "Checking this course's form script…";
  const state = mailState;
  try {
    state.ready = await api("/api/email/ready", {});
  } catch (err) {
    state.ready = { ready: false, reason: err.message };
  }
  if (mailState === state) renderMail();
}

let mailTyping = 0;

function refreshMailPlanSoon() {
  clearTimeout(mailTyping);
  mailTyping = setTimeout(refreshMailPlan, 300);
}

async function refreshMailPlan() {
  const state = mailState;
  if (!state) return;
  const seq = ++state.seq;
  let plan;
  try {
    plan = await api("/api/email/plan", mailBody());
  } catch (err) { toast(err.message, true); return; }
  // An older answer arriving after a newer one would draw the email as
  // it was two keystrokes ago.
  if (mailState !== state || seq !== state.seq) return;
  state.plan = plan;
  renderMail();
}

function renderMail() {
  const s = mailState;
  if (!s || !s.plan) return;
  const plan = s.plan;
  const w = plan.words;

  document.getElementById("mail-sub").textContent = w.source === "gradebook"
    ? `Marks read as your gradebook matching has them: ${w.passed} and `
      + `${w.failed}.`
    : `This course has no gradebook matching, so marks read `
      + `${w.passed} and ${w.failed}.`;

  const ready = document.getElementById("mail-ready");
  if (!s.ready) {
    ready.className = "muted";
  } else if (s.ready.ready) {
    ready.className = "muted";
    ready.textContent = `Google allows ${s.ready.remaining} more email`
      + `${s.ready.remaining === 1 ? "" : "s"} from this account today.`;
  } else {
    ready.className = "warnline";
    ready.textContent = s.ready.reason;
  }

  const error = document.getElementById("mail-error");
  error.textContent = plan.error || "";
  error.hidden = !plan.error;

  renderMailWho(plan);
  renderMailPreview(plan);

  const send = document.getElementById("mail-send");
  send.textContent = plan.due
    ? `Send to ${plan.due}` : "Nobody to send to";
  send.disabled = s.sending || !plan.due || Boolean(plan.error)
    || !(s.ready && s.ready.ready);
}

/* The class list: everyone who sat, and for each one who will not get
   an email now, why not. A student already told everything has a box to
   send again -- the one way past "only those not yet told".

   A `makeTable` (DESIGN 26.2), with the name in the app's two columns.
   The preview steps through the letters in the table's order, so the
   arrows go down the list as it is shown. */
let mailPlan = null;

function mailOrder() {
  const rows = mailTable.shown.length ? mailTable.shown
    : (mailPlan ? mailPlan.letters : []);
  return rows.filter(l => l.subject !== undefined);
}

/* The leading name part, as the link that shows that student's email. */
function mailNameCell(letter, td, column) {
  const link = document.createElement("button");
  link.className = "rowlink";
  link.appendChild(namePartText(letter, column));
  if (!letter[column.key]) link.textContent = letter.name || letter.sid;
  link.disabled = letter.subject === undefined;
  link.onclick = () => {
    mailState.at = mailOrder().indexOf(letter);
    renderMailPreview(mailPlan);
  };
  return link;
}

/* `.warnline` goes on a span in the cell, never on the <td>: it is
   `display: flex`, which stops a cell being a cell -- the column
   collapsed to its 16px warning sign and the row's rule broke. */
function warnSpan(text) {
  const span = document.createElement("span");
  span.className = "warnline";
  span.textContent = text;
  return span;
}

function mailPagesCell(letter, td) {
  if (letter.warning) return warnSpan(letter.warning);
  td.classList.add("ro");
  td.textContent = String(letter.pages);
  return null;
}

function mailStateCell(letter, td) {
  const s = mailState;
  if (letter.status === "sent" || s.resend.has(letter.sid)) {
    const label = document.createElement("label");
    label.className = "muted";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = s.resend.has(letter.sid);
    box.onchange = () => {
      if (box.checked) s.resend.add(letter.sid);
      else s.resend.delete(letter.sid);
      refreshMailPlan();
    };
    label.append(box, document.createTextNode(" send again"));
    return label;
  }
  if (letter.status === "no address") return warnSpan(letter.reason);
  if (letter.status !== "due") {
    td.classList.add("muted");
    td.textContent = letter.reason;
  }
  return null;
}

const mailTable = makeTable({
  key: "mail",
  el: () => document.getElementById("mail-who"),
  columns: [
    ...nameColumns("mail", { leadCell: mailNameCell }),
    { key: "results", label: "Results", cls: "ro",
      text: (l) => l.skills.map(k => `${k.slug} ${k.word}`).join(", ") },
    { key: "pages", label: "Pages", value: (l) => (l.warning ? "" : String(l.pages)),
      cell: mailPagesCell },
    { key: "_state", label: "", sortable: false, cls: "stretch", resetHere: true,
      cell: mailStateCell },
  ],
  defaults: [{ key: "sort_last", desc: false }, { key: "sort_first", desc: false }],
  resetTitle: "Back to surname order.",
  rows: () => (mailPlan ? mailPlan.letters : []),
  // A sort keeps the letter on show: the preview follows the list's order.
  redraw: () => {
    const was = mailOrder()[mailState.at];
    mailTable.render();
    if (was) mailState.at = Math.max(0, mailOrder().findIndex(l => l.sid === was.sid));
    renderMailPreview(mailPlan);
  },
});

function renderMailWho(plan) {
  mailPlan = plan;
  mailTable.render();
  const others = plan.letters.length - plan.due;
  document.getElementById("mail-count").textContent =
    `${plan.due} of ${plan.letters.length}`
    + (others ? `, ${others} not now` : "");
}

function renderMailPreview(plan) {
  const s = mailState;
  const shown = mailOrder();
  const to = document.getElementById("mail-to");
  const pre = document.getElementById("mail-preview");
  const attach = document.getElementById("mail-attach");
  const which = document.getElementById("mail-which");
  const prev = document.getElementById("mail-prev");
  const next = document.getElementById("mail-next");
  if (!shown.length) {
    to.textContent = plan.error
      ? "Fix the template to see the email."
      : "Nobody who sat this has anything to be told.";
    pre.textContent = "";
    attach.textContent = "";
    which.textContent = "";
    prev.disabled = next.disabled = true;
    return;
  }
  s.at = Math.max(0, Math.min(s.at, shown.length - 1));
  const letter = shown[s.at];
  which.textContent = `${s.at + 1} of ${shown.length}`;
  prev.disabled = s.at === 0;
  next.disabled = s.at === shown.length - 1;
  to.textContent = `To ${letter.name} <${letter.address || "no address"}>`
    + (letter.status === "due" ? "" : ` — not sending: ${letter.reason}`);
  // Its To is the line above, which also says why one is not sent.
  fillMailPreview(pre, { subject: letter.subject, body: letter.body });
  attach.textContent = letter.pages
    ? `Attached: ${plan.attachment}, ${letter.pages} page`
      + `${letter.pages === 1 ? "" : "s"}.`
    : "Nothing attached: no scanned pages.";
}

async function sendMail() {
  const s = mailState;
  if (!s || !s.plan || !s.plan.due) return;
  const n = s.plan.due;
  const go = await ask({
    title: `Email ${n} student${n === 1 ? "" : "s"}?`,
    body: ["From the Google account that owns this course's form. "
           + "An email cannot be taken back."],
    yes: `Send ${n}`,
  });
  if (!go || mailState !== s) return;
  try {
    await api("/api/email/send", mailBody());
  } catch (err) { toast(err.message, true); return; }
  s.sending = true;
  renderMail();
  watchMail(s);
}

function watchMail(s) {
  setTimeout(async () => {
    let st;
    try {
      st = await api("/api/email/status", {});
    } catch (err) {
      toast(err.message, true);
      return;
    }
    if (mailState !== s) return;
    const progress = document.getElementById("mail-progress");
    progress.textContent = `${st.done} of ${st.total}`;
    if (st.running) { watchMail(s); return; }
    s.sending = false;
    s.resend.clear();
    progress.textContent = "";
    const out = document.getElementById("mail-out");
    out.textContent = "";
    const line = (text, cls) => {
      const p = document.createElement("p");
      p.className = cls;
      p.textContent = text;
      out.appendChild(p);
    };
    if (st.error) line(st.error, "warnline");
    line(`Sent ${st.sent}.`, "muted");
    for (const f of st.failed) line(`${f.name || f.sid}: ${f.reason}`,
                                    "warnline");
    if (st.skipped)
      line(`${st.skipped} not tried, because the send stopped first.`,
           "warnline");
    toast(st.failed.length || st.error ? "Some emails did not go"
          : `Sent ${st.sent}`, Boolean(st.failed.length || st.error));
    refreshMailPlan();
  }, 700);
}

function wireMail() {
  const back = document.getElementById("mail-back");
  back.appendChild(icon("back"));
  back.onclick = () => renderRuns();
  document.getElementById("mail-prev").appendChild(icon("back"));
  document.getElementById("mail-next").appendChild(icon("forward"));
  document.getElementById("mail-prev").onclick = () => {
    mailState.at -= 1;
    renderMailPreview(mailState.plan);
  };
  document.getElementById("mail-next").onclick = () => {
    mailState.at += 1;
    renderMailPreview(mailState.plan);
  };
  for (const id of ["mail-subject", "mail-body"]) {
    const box = document.getElementById(id);
    box.oninput = refreshMailPlanSoon;
    // Where a pill writes (DESIGN 49): the box last in use.
    box.onfocus = () => { if (mailState) mailState.last = box; };
  }
  document.getElementById("mail-queried").onchange = refreshMailPlan;
  document.getElementById("mail-send").onclick = sendMail;
}

// --------------------------------------------------------------- google --

/* ---- what actually stops a push or a pull ---------------------------
 *
 * Not the Google sign-in. `form push` and `form pull` both go through
 * `form.call`, which is an HTTPS POST to the deployed Apps Script web
 * app carrying the shared secret from `secrets/form-secret.toml`. No
 * OAuth, no clasp, no browser. clasp is used by `provision.py` alone,
 * to deploy or redeploy the script, and that lives on Settings.
 *
 * This bar used to say "Not signed in to Google, so pushing will fail"
 * and was driven by `clasp login` state. It was showing on the morning
 * of 2026-10-23 while a pull was in fact succeeding, which sent an hour
 * of diagnosis down the wrong path. The check was real; the conclusion
 * drawn from it was invented.
 *
 * One function for both tabs, because "Update form and Print job should
 * both have the same Google sign in mechanisms and warnings" -- and the
 * only honest way to make them the same is to make them both true. */
function renderFormBar(barId, form) {
  const bar = document.getElementById(barId);
  if (!bar) return;
  bar.textContent = "";
  // A course that never had a form is not missing one. The tabs that
  // need a form hide their own controls in that case.
  if (!form || !form.hasFile || form.connected) { bar.hidden = true; return; }

  bar.className = "banner warn";
  bar.append(document.createTextNode(
    "No form is connected to this course, so pushing and pulling will "
    + "fail. This is not the Google sign-in \u2014 it is the web app "
    + "address and its secret. "));
  const go = document.createElement("button");
  go.className = "act";
  go.textContent = "Open Settings";
  go.onclick = () => show("setup");
  bar.appendChild(go);
  bar.hidden = false;
}

async function refreshGoogle(force) {
  /* Settings needs the clasp answer; no working tab does. Kept as a
     plain state refresh so `loadSetup` has something to draw. */
  try {
    await fetchGoogle({ force: Boolean(force) });
  } catch { /* Settings reports it; a working tab has no use for it. */ }
}




// ---------------------------------------------------------------- setup --

let setupState = null;
/* Looking at what attaching would replace is required before attaching,
   not merely advised, so it survives a re-render rather than being read
   back off a button that `runSetup` may have disabled. */
let attachAllowed = false;
/* Kept apart from `setupState` because it arrives on a different clock:
   the connection is a file read and this is an `npx` call. A reply that
   replaces the whole of `setupState` must not take the Google answer with
   it. */
let googleState = { checking: true };

async function signInToGoogle() {
  /* clasp opens the browser itself. No toast: the Google section says
     it is waiting, with the steps still beside it (DESIGN 32). */
  try {
    await api("/api/google/login", {});
    refreshGoogle(true);
    if (setupState) loadSetup();
  } catch (err) { toast(err.message, true); }
}

/* Asks again, while clasp waits for the browser, until it says how the
 * sign-in ended.
 *
 * This used to be `setTimeout(() => loadSetup(), 4000)` inside
 * `renderSetup`, which went wrong twice over (2026-11-19, notes,
 * "Failed to fetch on Settings"):
 *
 * - `loadSetup` renders more than once, so every round scheduled two
 *   more rounds. After a minute the tab had tens of thousands of
 *   requests open and every one failed: "Failed to fetch".
 * - `loadSetup` asks through `fetchGoogle()`, which hands back the answer
 *   it already has. So it never heard that the sign-in had finished, and
 *   the loop never ended.
 *
 * Now there is at most one timer, and it asks the server again. Not with
 * `force`: the server reports `signingIn` live and checks clasp afresh
 * once the sign-in ends, so only this page's copy of the answer is out
 * of date. */
let signInPoll = null;

function pollSignIn() {
  if (signInPoll) return;
  signInPoll = setTimeout(async () => {
    googleRequest = null;
    try {
      googleState = await fetchGoogle();
    } catch (err) {
      googleState = { error: err.message };
    }
    signInPoll = null;
    renderSetup();
  }, 4000);
}

/* Steps, as a numbered list: the one way this view draws what Google
   will show (DESIGN 32). */
function fillSteps(list, steps) {
  list.textContent = "";
  for (const text of steps || []) {
    const li = document.createElement("li");
    li.textContent = text;
    list.appendChild(li);
  }
}

/* A status line: a glyph and words. `tone` is "ok", "wait", "warn" or
   "plain" (no glyph). */
function statusLine(el, tone, words) {
  el.textContent = "";
  el.className = "gstatus " + tone;
  if (tone === "ok") el.appendChild(icon("tick"));
  else if (tone === "warn") el.appendChild(icon("warn"));
  else if (tone === "wait") {
    // The app's one spinner, the Print tab's.
    const dot = document.createElement("span");
    dot.className = "pspin";
    dot.setAttribute("aria-hidden", "true");
    el.appendChild(dot);
  }
  const span = document.createElement("span");
  span.textContent = words;
  el.appendChild(span);
}

/* The Google section (DESIGN 32): who printit is signed in as, or what
   Google will show before he goes there. The paragraph about clasp is
   behind the section's ?. */
function renderGoogle(g) {
  const line = document.getElementById("setup-google");
  const steps = document.getElementById("setup-signin-steps");
  const signin = document.getElementById("setup-signin");
  let showSteps = false;
  signin.hidden = false;
  signin.disabled = true;
  if (g.checking) {
    statusLine(line, "wait", "Checking the Google sign-in…");
  } else if (g.signingIn) {
    statusLine(line, "wait", "Waiting for Google. Finish in the tab that "
      + "opened; this page notices by itself.");
    showSteps = true;
    pollSignIn();
  } else if (g.loggedIn) {
    statusLine(line, "ok", g.account ? `Signed in as ${g.account}`
                                     : "Signed in");
    signin.hidden = true;
  } else if (g.error) {
    statusLine(line, "warn", "Could not check the sign-in: " + g.error);
  } else {
    // A sign-in that ended without one says how, rather than starting
    // over as though nothing had happened.
    const ended = g.lastAttempt && g.lastAttempt !== "done";
    statusLine(line, ended ? "warn" : "plain",
      ended ? "The sign-in did not finish: " + g.lastAttempt
            : "Not signed in. Making, attaching or updating a form's "
              + "script needs it. In the tab that opens:");
    showSteps = true;
    signin.disabled = false;
  }
  fillSteps(steps, g.steps);
  steps.hidden = !showSteps;
}

function renderSetup() {
  const s = setupState;
  const g = googleState;
  document.getElementById("setup-checking").hidden = true;
  renderGoogle(g);

  /* Every button this view owns, every render. `runSetup` turns them all
     off while a call is in flight -- so that a second click cannot start a
     second form -- and if this did not turn them back on explicitly, they
     stayed off. That is how the authorization step ended up visible and
     unclickable. */
  const ready = Boolean(g.loggedIn);
  const need = Boolean(s.needsAuthorization);
  const live = {
    // Connecting needs a Google session; saying so beats failing three
    // clicks later.
    "setup-create": ready && !s.connected,
    "setup-inspect": ready && !s.connected,
    "setup-attach": ready && !s.connected && attachAllowed,
    // These are plain HTTPS to the deployed script, so they do not need
    // clasp -- only something to authorize. Not while the page is
    // already watching for the answer (DESIGN 32).
    "setup-authorize": need && !authTimer,
    "setup-recheck": need,
    "setup-copy": need,
    // clasp pushes and redeploys, so this one does need the sign-in.
    "setup-update": ready && s.connected,
  };
  for (const [id, on] of Object.entries(live))
    document.getElementById(id).disabled = !on;

  document.getElementById("setup-have").hidden = !s.connected;
  document.getElementById("setup-new").hidden = s.connected;
  document.getElementById("setup-existing").hidden = s.connected;

  const auth = document.getElementById("setup-auth");
  const wasHidden = auth.hidden;
  auth.hidden = !need;
  if (need) {
    // What Google will show, in order, from the list the terminal prints
    // too; the editor route behind the card's ? (DESIGN 32).
    fillSteps(document.getElementById("setup-auth-steps"),
              s.needsAuthorization.steps);
    document.getElementById("setup-auth-fallback").textContent =
      s.needsAuthorization.fallback || "";
    // The panel sits above Create, so pressing Create had scrolled the one
    // thing left to do off the top of the window. Once, when it appears.
    if (wasHidden) auth.scrollIntoView({ block: "center", behavior: "smooth" });
  } else {
    stopWaitingForAuth();
  }

  if (s.connected) renderConnection(s);
  renderSetupSaid(s.said);
}

function renderConnection(s) {
  const box = document.getElementById("setup-conn");
  box.textContent = "";
  const row = (label, value, mono) => {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = label + ": ";
    const v = document.createElement(mono ? "code" : "span");
    v.textContent = value || "—";
    p.appendChild(v);
    box.appendChild(p);
  };
  row("Form id", s.formId, true);
  row("Script id", s.scriptId, true);
  row("Web app", s.url, true);

  // The four slots as the same label/value rows as above, not a table: the
  // ids are long and unbroken, and a table of them set the page width.
  for (const [slot, what] of Object.entries(s.slots)) {
    const p = document.createElement("p");
    p.className = s.items[slot] ? "muted" : "warnline";
    const name = document.createElement("b");
    name.textContent = what;
    p.append(name, document.createTextNode(" — "));
    const v = document.createElement("code");
    v.textContent = s.items[slot] || "not on the form";
    p.appendChild(v);
    box.appendChild(p);
  }

  if (s.missing.length) {
    /* Not a step of its own: creating a form adds these. Seeing it means
       a create or an attach stopped part way -- almost always at Google's
       authorization -- so it is named for finishing that, not for a
       chore. */
    const p = document.createElement("p");
    p.className = "warnline";
    p.textContent = `Setup did not finish: ${s.missing.length} of the four `
      + `things printit writes to are not on the form yet, so a push and a `
      + `pull would both fail.`;
    box.appendChild(p);
    const add = document.createElement("button");
    add.className = "primary";
    add.textContent = "Finish setting up";
    add.onclick = () => runSetup("/api/setup/finish", {});
    box.appendChild(add);
  }
}

function renderSetupSaid(said) {
  const box = document.getElementById("setup-out");
  box.textContent = "";
  for (const line of said || []) {
    const p = document.createElement("p");
    p.className = line.startsWith("!") ? "warnline" : "muted";
    p.textContent = line;
    box.appendChild(p);
  }
}

let authTimer = null;

//: How long the page watches for the grant: ten minutes, every five
//: seconds. Long enough for a slow sign-in; bounded, because each look
//: asks Google, and when it runs out the card says so (DESIGN 32).
const AUTH_WAIT_TRIES = 120;

function stopWaitingForAuth() {
  if (authTimer) clearInterval(authTimer);
  authTimer = null;
}

/* The card's line about the wait: "waiting", "timeout", or "" for none.
   Never a silent stop: until 2026-12-02 the watching ended after two
   minutes without a word, and "I have authorised it" asked him to report
   what the page can find out for itself. */
function showAuthWait(state) {
  const note = document.getElementById("setup-authwait");
  note.hidden = !state;
  document.getElementById("setup-recheck").hidden = state !== "timeout";
  if (state === "waiting") {
    statusLine(note, "wait", "Waiting for Google\u2026");
  } else if (state === "timeout") {
    statusLine(note, "plain", "Still waiting. Done in the Google tab?");
  }
}

/* One look: has Google granted everything? `finish` is safe to repeat,
   which is what makes asking it again and again allowed. */
async function checkAuthOnce() {
  let out;
  try {
    out = await api("/api/setup/finish",
                    { title: (setupState.needsAuthorization || {}).title
                             || "" });
  } catch { return false; }                  // still refusing; keep waiting
  if (out.needsAuthorization) return false;
  stopWaitingForAuth();
  showAuthWait("");
  setupState = out;
  renderSetup();
  toast("All set: printit can use this form.");
  return true;
}

function waitForAuth() {
  stopWaitingForAuth();
  showAuthWait("waiting");
  let tries = 0;
  authTimer = setInterval(async () => {
    if (++tries > AUTH_WAIT_TRIES) {
      stopWaitingForAuth();
      showAuthWait("timeout");
      renderSetup();
      return;
    }
    await checkAuthOnce();
  }, 5000);
  // Continue to Google goes quiet while the page watches.
  renderSetup();
}

async function recheckAuth() {
  showAuthWait("waiting");
  if (!(await checkAuthOnce())) waitForAuth();
}

async function openAuthorizationPage() {
  /* The server opens it, in the instructor's own default browser, where
     they are already signed in. `window.open` opens wherever the page is,
     and the page is often a pane with no Google session. The card's line
     says it is waiting; no toast on top of it. */
  try {
    await api("/api/setup/authorize", {});
    waitForAuth();
  } catch (err) { toast(err.message, true); }
}

/* The scalars at the top of `course.toml`. Two of them print in the
   corner of every page and there was nowhere at all to set them, which
   is how a whole run shipped with a blank corner. A second copy of
   `course.IDENTITY`, held to it by test_course_identity.py. */
const IDENTITY_FIELDS = ["name", "code", "semester", "professor", "email_name"];

function identityInputs() {
  return IDENTITY_FIELDS.map(k => [k, document.getElementById(
    "course-" + k)]);
}

/* Left empty, emails sign with the print name (`course.email_name`,
   DESIGN 33), so the empty email field shows that name, greyed, and
   follows it as it is typed. */
function showEmailFallback() {
  const print = document.getElementById("course-professor").value.trim();
  document.getElementById("course-email_name").placeholder = print || "Same as print";
}

function fillIdentity(identity) {
  for (const [key, input] of identityInputs()) {
    input.value = (identity || {})[key] || "";
    input.dataset.saved = input.value;
    input.oninput = refreshSetupDirty;
  }
  document.getElementById("course-professor").oninput = () => {
    showEmailFallback();
    refreshSetupDirty();
  };
  showEmailFallback();
  refreshSetupDirty();
}

/* The email template (DESIGN 21): this course's own since DESIGN 34. It
   shares the tab's save bar -- one bar per tab -- and the bar says which
   of the two is unsaved. */
function templateInputs() {
  return [document.getElementById("tpl-subject"),
          document.getElementById("tpl-body")];
}

function fillTemplate(t) {
  const [subject, body] = templateInputs();
  subject.value = t.subject;
  body.value = t.body;
  for (const input of templateInputs()) {
    input.dataset.saved = input.value;
    input.oninput = refreshSetupDirty;
    input.onfocus = () => { tplState.last = input; };
  }
  // The fields go beside the template and behind the `?`, never into it:
  // a template that documents its own syntax has the documentation read
  // as syntax.
  fillDefinitions(document.getElementById("tpl-fields"),
                  Object.entries(t.fields || {}).map(
                    ([name, what]) => [`{{${name}}}`, what]));
  const dated = (t.dated || [])[0];
  fillDefinitions(document.getElementById("tpl-formats"),
                  dated ? Object.entries(t.formats || {}).filter(([f]) => f)
                    .map(([f, today]) => [`{{${dated}:${f}}}`, today]) : []);
  fieldChips(document.getElementById("tpl-chips"), t, insertField);
  // Still on the file every course shared (DESIGN 34): said once, until
  // the first save gives the course its own.
  document.getElementById("tpl-source").hidden = t.source !== "shared";
  document.getElementById("tpl-error").hidden = true;
  showTemplateMode("edit");
  refreshSetupDirty();
}

/* A `<dl>` of [term in code, what it means]: the `?` text's lists. */
function fillDefinitions(list, pairs) {
  list.textContent = "";
  for (const [term, what] of pairs) {
    const dt = document.createElement("dt");
    const code = document.createElement("code");
    code.textContent = term;
    dt.appendChild(code);
    const dd = document.createElement("dd");
    dd.textContent = what;
    list.append(dt, dd);
  }
}

/* The fields as words in pills (DESIGN 35.5), grouped and worded as the
   server has them (`t.chips`), in its order: a click hands `{{field}}` to
   `onPick`. A pill's hover is its tag and nothing else -- his words,
   "just have the mustache name". One function, so the send panel can
   take it later. `t` is what `/api/email/template` returns. */
function fieldChips(host, t, onPick) {
  host.textContent = "";
  const dated = new Set(t.dated || []);
  let group = null;
  let row = null;
  // The pills, not the fields: a field may have none (`mailing.NO_PILL`).
  for (const [name, [groupName, word]] of Object.entries(t.chips || {})) {
    if (groupName !== group) {
      group = groupName;
      row = pel("div", "mailgroup");
      const box = pel("div");
      box.append(pel("p", "mailgroup-head", groupName), row);
      host.appendChild(box);
    }
    const b = pbutton("mailpill", "", null);
    b.title = `{{${name}}}`;
    b.append(icon("plus"), word);
    // The cursor stays where it was in the box being typed in.
    b.addEventListener("mousedown", (e) => e.preventDefault());
    if (dated.has(name)) datedPill(b, name, t, onPick);
    else b.onclick = () => onPick(`{{${name}}}`);
    row.appendChild(b);
  }
}

/* A date's pill (DESIGN 35.5). A plain click writes the standard date.
   Its formats open in the app's menu, under it: by holding the pill, by
   its arrow, or by Down or Up with it focused. Each row is how the
   format prints today, its name on the right, its hover its tag. Held,
   sliding onto a format and letting go writes it. */
const HOLD_MS = 450;
const pillHold = { pill: null, timer: null, swallow: false };

function datedPill(b, name, t, onPick) {
  const chev = pel("span", "mailchev");
  chev.appendChild(icon("chev"));
  b.appendChild(chev);
  b.setAttribute("aria-haspopup", "menu");
  b.setAttribute("aria-expanded", "false");
  const tag = (f) => `{{${name}${f ? ":" + f : ""}}}`;
  const open = (focus) => showMenu(b, Object.entries(t.format_names || {}).map(
    ([f, word]) => ({ text: (t.formats || {})[f] || word, note: word, title: tag(f),
                      go: () => onPick(tag(f)) })), { align: "left", focus });
  b.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest(".mailchev")) return;
    clearTimeout(pillHold.timer);
    pillHold.pill = null;
    pillHold.timer = setTimeout(() => {
      pillHold.pill = b;
      b.classList.add("held");
      open(false);
    }, HOLD_MS);
  });
  b.addEventListener("pointerleave", () => {
    if (pillHold.pill !== b) clearTimeout(pillHold.timer);
  });
  b.onclick = (e) => {
    if (pillHold.swallow) { pillHold.swallow = false; return; }   // the hold's release
    if (e.target.closest(".mailchev")) {
      if (menuOpenFrom(b)) closeMenu(false);
      else open(e.detail === 0);
      return;
    }
    onPick(tag(""));
  };
  b.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    open(true);
  });
  b.addEventListener("contextmenu", (e) => e.preventDefault());   // a held touch
}

/* The release of a hold, wherever it lands: over a format, that format;
   over anything else, the menu stays open. One listener for every pill,
   so redrawing the pills adds none. */
window.addEventListener("pointerup", (e) => {
  clearTimeout(pillHold.timer);
  const pill = pillHold.pill;
  if (!pill) return;
  pillHold.pill = null;
  pill.classList.remove("held");
  // The click that follows this release is the hold's, not a click.
  pillHold.swallow = true;
  setTimeout(() => { pillHold.swallow = false; }, 0);
  const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest("#menu > button");
  if (hit) hit.click();
});

/* Where a pill's field goes on Settings: the Subject or Body last typed
   in (Body until one has been). From the preview, back to the template
   first: the field is wanted there. */
const tplState = { last: null, mode: "edit", asked: 0 };

function insertField(tag) {
  showTemplateMode("edit");
  insertTag(tplState.last || document.getElementById("tpl-body"), tag);
  refreshSetupDirty();
}

/* A tag into a box, at its cursor, replacing a selection -- or just
   after the tag the cursor is inside, rather than splitting it. The one
   copy, for Settings' card and the send panel's (DESIGN 49). */
function insertTag(input, tag) {
  input.focus();
  let { selectionStart: from, selectionEnd: to } = input;
  const before = input.value.slice(0, from);
  if (from === to && before.lastIndexOf("{{") > before.lastIndexOf("}}")) {
    const close = input.value.indexOf("}}", from);
    if (close !== -1) {
      from = to = close + 2;
      if (input.value[from] === "}") from = to = from + 1;   // {{{x}}}
    }
  }
  input.setRangeText(tag, from, to, "end");
}

/* Template or Preview: folder tabs over one box (DESIGN 35.5), the
   template or the email it makes. The preview is the server's
   (`/api/email/preview`), through the code a send uses, of what is in
   the boxes now, saved or not. */
function showTemplateMode(mode) {
  tplState.mode = mode;
  if (!tplState.setTab) {
    tplState.setTab = makeTabs({
      el: document.getElementById("tpl-tabs"), label: "Template or preview",
      tabs: [{ value: "edit", text: "Template" }, { value: "preview", text: "Preview" }],
      value: mode, onPick: showTemplateMode });
  }
  tplState.setTab(mode);
  const preview = document.getElementById("tpl-preview");
  document.getElementById("tpl-edit").hidden = mode !== "edit";
  preview.hidden = mode !== "preview";
  const error = document.getElementById("tpl-error");
  if (error.dataset.from === "preview") error.hidden = true;
  if (mode === "preview") loadTemplatePreview(preview, error);
}

async function loadTemplatePreview(pre, error) {
  const asked = ++tplState.asked;
  const [subject, body] = templateInputs();
  pre.textContent = "";
  let out;
  try {
    out = await api("/api/email/preview",
                    { subject: subject.value, body: body.value });
  } catch (err) { toast(err.message, true); return; }
  if (asked !== tplState.asked || tplState.mode !== "preview") return;
  if (out.error) {
    // Said where a save's refusal is said: the same template, the same
    // place.
    error.textContent = out.error;
    error.dataset.from = "preview";
    error.hidden = false;
    pre.hidden = true;
    return;
  }
  fillMailPreview(pre, { to: out.to, subject: out.subject, body: out.body });
}

/* The email as it arrives (DESIGN 35.5): To, when there is one to give,
   and Subject over the body, in the app's face. The card's Preview and
   Prior assessments' "As it arrives" are both this. */
function fillMailPreview(box, { to, subject, body }) {
  box.textContent = "";
  const head = pel("dl", "mailhead");
  if (to) head.append(pel("dt", null, "To"), pel("dd", null, to));
  head.append(pel("dt", null, "Subject"), pel("dd", "mailsubj", subject));
  box.append(head, pel("div", "mailbody", body));
}

async function loadTemplate() {
  try {
    fillTemplate(await api("/api/email/template", {}));
  } catch (err) { toast(err.message, true); }
}

const isDirty = (input) => input.value !== (input.dataset.saved || "");

function refreshSetupDirty() {
  const course = identityInputs().some(([, i]) => isDirty(i));
  const email = templateInputs().some(isDirty);
  const what = course && email ? "unsaved changes"
    : course ? "unsaved changes to this course"
    : "unsaved changes to the email template";
  saveBar("setup", course || email, what);
}

/* Put the fields back to what is on disk. Setup had Save alone, so the
   only way out of a half-typed change was to remember what was there. */
function revertSetup() {
  for (const [, input] of identityInputs()) input.value = input.dataset.saved || "";
  showEmailFallback();
  for (const input of templateInputs()) input.value = input.dataset.saved || "";
  document.getElementById("tpl-error").hidden = true;
  if (tplState.mode === "preview") showTemplateMode("preview");
  refreshSetupDirty();
}

async function saveSetup() {
  if (identityInputs().some(([, i]) => isDirty(i))) {
    const body = {};
    for (const [key, input] of identityInputs()) body[key] = input.value.trim();
    try {
      const out = await api("/api/course/identity", body);
      fillIdentity(out.identity);
    } catch (err) { toast(err.message, true); return; }
  }
  if (templateInputs().some(isDirty)) {
    const [subject, body] = templateInputs();
    const error = document.getElementById("tpl-error");
    try {
      fillTemplate(await api("/api/email/template/save",
                             { subject: subject.value, body: body.value }));
    } catch (err) {
      // Said beside the boxes as well as in a toast: the toast goes, and
      // the field it names is still wrong.
      error.textContent = err.message;
      error.dataset.from = "save";
      error.hidden = false;
      toast(err.message, true);
      return;
    }
  }
  toast("Saved");
}

/* This computer's open-after-build setting (DESIGN 30): two toggles,
   each saved as it is pressed, the server's answer drawn back. */
async function loadComputer() {
  try { drawComputer(await api("/api/computer", {})); }
  catch (err) { toast(err.message, true); }
}

function drawComputer(state) {
  for (const b of document.querySelectorAll("#view-setup [data-file]")) {
    const on = state.openAfterBuild.includes(b.dataset.file);
    b.setAttribute("aria-pressed", String(on));
    b.onclick = async () => {
      const want = new Set(state.openAfterBuild);
      if (on) want.delete(b.dataset.file); else want.add(b.dataset.file);
      try {
        drawComputer(await api("/api/computer/save",
                               { openAfterBuild: [...want] }));
      } catch (err) { toast(err.message, true); }
    };
  }
}

async function loadSetup() {
  try {
    setupState = await api("/api/setup", {});
  } catch (err) { toast(err.message, true); return; }
  fillIdentity(setupState.identity);
  loadComputer();
  loadTemplate();
  setupState.said = setupState.said || [];
  // Drawn at once, from a file read: whether this course already has a
  // form is the thing that decides which buttons exist.
  renderSetup();

  // The same request the Form tab's banner uses. These were two calls
  // of six seconds each the first time the app was opened.
  googleState = { checking: true };
  renderSetup();
  try {
    googleState = await fetchGoogle();
  } catch (err) {
    googleState = { error: err.message };
  }
  renderSetup();
}

async function runSetup(path, body) {
  /* Every one of these talks to Google and takes a while, so the buttons
     go down for the duration rather than letting a second click start a
     second form. */
  const buttons = [...document.querySelectorAll("#view-setup button")];
  for (const b of buttons) b.disabled = true;
  try {
    setupState = await api(path, body);
    renderSetup();
    // Not straight to Google any more (DESIGN 32): the card says what
    // Google will show, and he goes with Continue to Google once he has
    // read it. Opened at once, Google was there before the card was.
    if (!setupState.needsAuthorization && setupState.connected) {
      toast("All set: printit can use this form.");
    }
  } catch (err) {
    toast(err.message, true);
  } finally {
    // Whatever happened, the view decides what is live -- not the leftover
    // state of a call that may have thrown.
    renderSetup();
  }
}


async function inspectScript() {
  const box = document.getElementById("setup-inspected");
  box.textContent = "Looking…";
  try {
    const out = await api("/api/setup/inspect",
      { scriptId: document.getElementById("setup-script").value });
    box.textContent = "";
    const line = (text, cls) => {
      const p = document.createElement("p");
      p.className = cls || "muted";
      p.textContent = text;
      box.appendChild(p);
    };
    line(`That project holds ${out.files.length} file(s): `
         + out.files.join(", "));
    if (out.replaced.length)
      line("Attaching would overwrite: " + out.replaced.join(", "),
           "warnline");
    else
      line("Nothing of printit's is there yet, so nothing would be "
           + "overwritten.");
    if (out.kept.length)
      line("Left alone: " + out.kept.join(", "));
    attachAllowed = true;
    document.getElementById("setup-attach").disabled = false;
  } catch (err) {
    box.textContent = "";
    toast(err.message, true);
  }
}

// ------------------------------------------------------------ print job --

/* The Print job tab (DESIGN 23).

   The table is who gets what, the panel on the right is the settings,
   and the bar along the bottom counts and builds. Everything here is an
   edit to `draft` until Build or Save as draft writes it, and Discard
   puts the saved one back.

   The rules the table shows -- which skills a paper gets, which letter
   a seat prints -- are the build's, copied into the pure block above
   (`paperParts`, `wrappedLetter`) and held to the Python by a test. */

let printState = null;   // the last payload: the saved draft, the class, the answers
let draft = null;        // the edited copy, before Build or Save as draft
let printResult = null;  // what the card over the table says, or null
let printBuilding = null; // {fraction} while a build runs (DESIGN 37.6)
/* The answer about the saved job's run, or null while it is asked
   (DESIGN 37.6). `printKept` is a build's own answer, which the load
   after it keeps rather than asking -- it has just been built. */
let printFreshAnswer = null;
let printKept = null;
let freshAsks = 0;
let rosterNews = null;
let editing = null;      // the row whose skills the editor has open

const KEY_CHOICES = [[0, "None"], [1, "1"], [2, "2"], [3, "3"]];
/* Keys to a page in the keys PDF (DESIGN 30): `split.PER_PAGE`. */
const KEYS_PER_PAGE = [
  [1, "1", "One key to a page, as the combined PDF prints them"],
  [2, "2", "Two to a landscape page, side by side"],
  [4, "4", "Four to a page, two by two"],
];
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/* How many runs Open lists under the drafts. The server sends them all;
   "recent" is the tab's to cut (DESIGN 23). */
const RECENT_RUNS = 8;

function pel(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function pbutton(cls, text, onClick) {
  const b = pel("button", cls, text);
  b.type = "button";
  if (onClick) b.onclick = onClick;
  return b;
}

const clone = (v) => JSON.parse(JSON.stringify(v));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function printDirty() {
  return Boolean(printState)
    && JSON.stringify(draft) !== JSON.stringify(printState.draft);
}

function refreshPrintDirty() {
  const dirty = printDirty();
  // Drawn whenever the tab is: Build always applies (DESIGN 23).
  saveBar("print", dirty, "", !document.getElementById("view-print").hidden);
  // A dot, not a word (his ruling, 2026-11-27) -- the mark the rail
  // already uses for the same fact. The words stay for a screen reader
  // and on hover.
  const mark = document.querySelector("#print-bar .dirty");
  mark.classList.toggle("pdot", dirty);
  mark.title = dirty ? "Unsaved changes" : "";
  mark.setAttribute("aria-label", dirty ? "Unsaved changes" : "");
  mark.setAttribute("role", dirty ? "img" : "presentation");
  document.getElementById("print-revert").hidden = !dirty;
}

function spokenDay(iso) {
  // Matches the form's own phrasing, `Friday, 10/16`, because that is
  // the wording on the confirmation the student actually ticked.
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday",
                "Friday", "Saturday"];
  return `${days[new Date(y, m - 1, d).getDay()]}, ${m}/${d}`;
}

/* `Fri 11/21`: a day among others, in a menu or a box. */
function shortSpoken(iso) {
  const long = spokenDay(iso);
  return long ? long.slice(0, 3) + " " + long.split(", ")[1] : "";
}

// ---- what the table and the counts are made of -------------------------

const importing = () => Boolean(draft.import_from);
const skillTitle = (slug) =>
  (printState.skills.find(s => s.slug === slug) || {}).title || slug;

function chartLetters() {
  return printState.versionsAvailable.length
    ? printState.versionsAvailable : ["A"];
}

function versionCount() {
  return draft.version_count || chartLetters().length;
}

/* The letters this run uses: the chart's first `count`, or all of them
   and then the next capitals after its last. */
function runLetters() {
  const chart = chartLetters();
  const n = versionCount();
  if (n <= chart.length) return chart.slice(0, n);
  const out = [...chart];
  for (const L of LETTERS) {
    if (out.length >= n) break;
    if (!out.includes(L) && L > chart[chart.length - 1]) out.push(L);
  }
  return out;
}

function seatLetter(student) {
  return wrappedLetter(student.seatVersion || chartLetters()[0],
                       chartLetters(), draft.version_count);
}

function letterOf(row) {
  if (row.spare) return row.spare.version;   // "" is drawn
  return draft.versions[row.key] || seatLetter(row);
}

function answerOf(student) {
  const day = printState.answers[draft.import_from] || {};
  return day[student.key] || null;
}

function overrideOf(key) {
  return Object.prototype.hasOwnProperty.call(draft.overrides, key)
    ? draft.overrides[key] : null;
}

function partsFor(row) {
  const common = {
    importing: importing(),
    defaults: draft.default_when_missing,
    every: draft.append_for_everyone,
  };
  if (row.spare) {
    return paperParts(row.spare.skills,
                      { ...common, overridden: true, exclude: row.spare.exclude });
  }
  const ovr = overrideOf(row.key);
  const answer = answerOf(row);
  const own = ovr !== null ? ovr : (importing() && answer ? answer.skills : []);
  return paperParts(own, { ...common, overridden: ovr !== null,
                           exclude: draft.exclude[row.key] || [] });
}

const printedSlugs = (row) =>
  partsFor(row).filter(p => p.kind !== "excl").map(p => p.slug);

function ticked(student) {
  return draft.who !== "these" || draft.only.includes(student.key);
}

/* Ticks are `who` and `only`: everyone ticked is "all", anything less is
   "these" with the ticked keys (DESIGN 23). */
function setTicked(keys, on) {
  const all = printState.students.map(s => s.key);
  const chosen = new Set(draft.who === "these" ? draft.only : all);
  for (const k of keys) {
    if (on) chosen.add(k); else chosen.delete(k);
  }
  if (all.every(k => chosen.has(k))) {
    draft.who = "all";
    draft.only = [];
  } else {
    draft.who = "these";
    draft.only = all.filter(k => chosen.has(k));
  }
}

const spareRows = () => draft.spares.map((spare, i) => ({ spare, index: i }));
const rowsPrinting = () => [
  ...printState.students.filter(ticked),
  ...spareRows().filter(r => r.spare.on),
];

function skillsInPlay() {
  const set = new Set();
  for (const row of rowsPrinting()) for (const s of printedSlugs(row)) set.add(s);
  return printState.skills.map(s => s.slug).filter(s => set.has(s));
}

function tallies() {
  const rows = rowsPrinting();
  const papers = rows.reduce((n, r) => n + printedSlugs(r).length, 0);
  let keys = 0;
  if (draft.keys) {
    const pairs = new Set();
    for (const r of rows) {
      for (const s of printedSlugs(r)) pairs.add(s + "\u0000" + (letterOf(r) || "?"));
    }
    keys = pairs.size * (draft.key_copies || 1);
  }
  return {
    // Students who get a paper, as the build counts them.
    students: printState.students.filter(s => ticked(s) && printedSlugs(s).length).length,
    papers, keys,
    spares: draft.spares.filter(s => s.on).length,
  };
}

/* What stops a build, each with the control that fixes it. A courtesy:
   the server refuses a bad build whatever this says (DESIGN 23). */
/* Whether the title and date typed already name a run in the record,
   and whether it is graded (DESIGN 36). The server answers, because it
   names runs as the build does; the tab never works out a folder name.
   `key` is the title and date the answer is for, so an answer for a
   title typed over since is never used. */
let printTaken = { key: null, run: null, error: "" };
let takenTimer = null;

function takenKey() { return JSON.stringify([draft.title || "", draft.date || ""]); }

/* The run this title and date would replace, or null -- only from an
   answer about what is typed now. */
function takenRun() {
  return printTaken.key === takenKey() ? printTaken.run : null;
}

/* Ask again once typing pauses, if what is typed has changed. */
function checkTaken() {
  if (!draft || takenKey() === printTaken.key) return;
  clearTimeout(takenTimer);
  takenTimer = setTimeout(askTaken, 250);
}

async function askTaken() {
  clearTimeout(takenTimer);
  const key = takenKey();
  let run = null, error = "";
  try {
    run = (await api("/api/print/taken",
                     { title: draft.title || "", date: draft.date || "" })).run;
  } catch (err) { error = err.message; }
  if (key !== takenKey()) { checkTaken(); return; }  // typed on meanwhile
  printTaken = { key, run, error };
  renderBuildButton();
}

function blockers() {
  const out = [];
  const go = (sel) => () => flashControl(document.querySelector(sel));
  if (!printState.hasRoster) out.push({ text: "This course has no roster yet", go: () => {} });
  if (!printState.hasBank) out.push({ text: "This course names no bank", go: () => {} });
  if (!printState.hasRoster || !printState.hasBank) return out;
  if (!draft.date) out.push({ text: "Set the date", go: go("#p-date-btn") });
  // A lookup that failed is said, not taken as "free": the build would
  // be refused anyway, and saying why beats a quiet go-ahead.
  if (draft.date && printTaken.key === takenKey() && printTaken.error) {
    out.push({ text: `Could not check this title and date: ${printTaken.error}`,
               go: go("#p-title") });
  }
  const run = takenRun();
  if (run && run.graded) {
    out.push({ text: "Graded under this title and date: change one", go: go("#p-title") });
  }
  if (draft.who === "these" && !draft.only.length) {
    out.push({ text: "Tick at least one student", go: go("#p-head") });
  }
  for (const slug of skillsInPlay()) {
    if (printState.variants[slug] && !draft.variants[slug]) {
      out.push({ text: `Choose a variant for ${slug}`,
                 go: go(`[data-var="${slug}"]`) });
    }
  }
  // A student with no skills is not a blocker: not every student needs
  // one for a print job, and the build simply prints them nothing (his
  // point, 2026-11-27). A spare with none is, because a spare row exists
  // only to print something.
  draft.spares.forEach((spare, i) => {
    if (spare.on && !printedSlugs({ spare }).length) {
      out.push({ text: `Spare ${i + 1} has no skills`, go: go(`[data-row="spare${i}"]`) });
    }
  });
  if (importing()) {
    const odd = printState.students.filter(s => ticked(s) && overrideOf(s.key) === null
      && (answerOf(s) || { unknown: [] }).unknown.length);
    if (odd.length) {
      out.push({ text: `${plural(odd.length, "answer names", "answers name")} `
                       + `something that is not a skill`,
                 go: go(`[data-row="${odd[0].key}"]`) });
    }
  }
  return out;
}

/* The settings panel in or out, remembered per browser as the rail's
   collapse is (his ask, 2026-11-27). `moving` false is the page
   loading: it starts where it was left, without sliding there. */
function showPrintSide(on, moving) {
  setDock("p-side", "p-rail", on, moving);
  try { localStorage.setItem("printSideShut", on ? "0" : "1"); } catch { /* fine */ }
}

/* ---- a side panel and its rail (DESIGN 25) -----------------------------
 *
 * The one way a side panel opens and shuts, on Print and on Progress.
 * The button is on the panel, at its top-right corner; put away, the
 * panel leaves a 28px rail at the same edge with its button in the same
 * spot, so the button is found where the panel is and never moves. The
 * header toggle this replaced was far from the panel it opened, and
 * Progress had nowhere to put one (his eye, 2026-11-28). */
function setDock(boxId, railId, open, moving = true) {
  const box = document.getElementById(boxId);
  if (moving) slidePanel(box, open);
  else { box.hidden = !open; box.classList.toggle("out", !open); }
  document.getElementById(railId).hidden = open;
}

/* `opens`: the rail's button, which brings the panel out. The panel's
   own puts it away. One glyph, the rail's turned round. */
function dockButton(button, opens) {
  button.appendChild(icon("dchev"));
  button.title = opens ? "Bring the panel out" : "Put the panel away";
  button.setAttribute("aria-label", button.title);
  button.setAttribute("aria-expanded", String(!opens));
}

function flashControl(node) {
  if (!node) return;
  // A blocker can point into the settings while they are put away.
  if (node.closest("#p-side") && document.getElementById("p-side").hidden) {
    showPrintSide(true, false);
  }
  node.scrollIntoView({ block: "center", behavior: "smooth" });
  node.classList.remove("pflash");
  void node.offsetWidth;
  node.classList.add("pflash");
  const f = node.matches("input, select, button")
    ? node : node.querySelector("select, input, button");
  if (f) setTimeout(() => f.focus({ preventScroll: true }), 300);
}

// ---- the header ---------------------------------------------------------

function renderPrintHead() {
  const title = document.getElementById("p-title");
  if (document.activeElement !== title) title.value = draft.title || "";
  document.getElementById("p-date").value = draft.date || "";
  document.getElementById("p-date-text").textContent =
    shortSpoken(draft.date) || "Set a date";
  document.querySelector(".pdate").classList.toggle("pneed", !draft.date);
}

// ---- the panel ----------------------------------------------------------

function renderTiles(id, list, onChange) {
  const box = document.getElementById(id);
  box.textContent = "";
  for (const { slug, title } of printState.skills) {
    const b = pbutton("ptile", slug, () => {
      const at = list.indexOf(slug);
      if (at >= 0) list.splice(at, 1); else list.push(slug);
      onChange();
    });
    b.title = title;
    b.setAttribute("aria-pressed", String(list.includes(slug)));
    box.appendChild(b);
  }
}

/* A `psel` in a box carrying the app's own `chev`, turned down. The
   box is what the layout places; the select fills it. Returns the box,
   so a caller can `append(selectArrow(sel))`; given a select already
   on the page, it puts the box where the select was. */
function selectArrow(sel) {
  const box = pel("span", "pselbox");
  if (sel.parentNode) sel.replaceWith(box);
  box.append(sel, icon("chev"));
  return box;
}

function renderImport() {
  const sel = document.getElementById("p-from");
  sel.textContent = "";
  const none = pel("option", null, "None");
  none.value = "";
  sel.appendChild(none);
  const dates = printState.importDates.map(d => d.date);
  // A saved date nobody has answered for is still the setting, and is
  // shown as such rather than quietly turned into None.
  if (draft.import_from && !dates.includes(draft.import_from)) {
    const o = pel("option", null, `${shortSpoken(draft.import_from)} (no answers)`);
    o.value = draft.import_from;
    sel.appendChild(o);
  }
  for (const d of printState.importDates) {
    const o = pel("option", null, shortSpoken(d.date));
    o.value = d.date;
    sel.appendChild(o);
  }
  sel.value = draft.import_from;

  const line = document.getElementById("p-responses");
  line.textContent = "";
  line.hidden = !importing();
  if (importing()) {
    // One fraction, "17 of 38 responded" (his pick and his word,
    // 2026-11-28). The number in the ink colour, not amber: a class
    // where some did not answer is ordinary, not a warning.
    const answered = printState.students.filter(s => answerOf(s)).length;
    const total = printState.students.length;
    line.append(pel("b", null, String(answered)), ` of ${total} responded`);
  }
  renderPullNote();
  document.getElementById("pg-noans").hidden = !importing();
  document.getElementById("p-pull").hidden = !printState.hasForm;
}

function renderVariants() {
  const box = document.getElementById("p-vars");
  box.textContent = "";
  const slugs = skillsInPlay().filter(s => printState.variants[s]);
  document.getElementById("pg-vars").hidden =
    !slugs.length && !printState.variantProblems.length;
  for (const slug of slugs) {
    const row = pel("div", "pvar" + (draft.variants[slug] ? "" : " pneed"));
    row.dataset.var = slug;
    const label = pel("span", "pvarslug", slug);
    label.title = skillTitle(slug);
    const ctl = pel("select", "psel");
    ctl.setAttribute("aria-label", `${slug} variant`);
    if (!draft.variants[slug]) {
      const o = pel("option", null, "Choose");
      o.value = "";
      o.disabled = true;
      ctl.appendChild(o);
    }
    const names = printState.variantNames[slug] || {};
    for (const code of printState.variants[slug]) {
      const o = pel("option", null, names[code] || code);
      o.value = code;
      o.title = code;
      ctl.appendChild(o);
    }
    ctl.value = draft.variants[slug] || "";
    ctl.onchange = () => { draft.variants[slug] = ctl.value; renderPrint(); };
    row.append(label, selectArrow(ctl));
    box.appendChild(row);
  }
  for (const problem of printState.variantProblems) {
    box.appendChild(pel("p", "warnline", problem));
  }
}

function setVersionCount(n) {
  const clamped = Math.max(1, Math.min(LETTERS.length, n));
  // The chart's own count is stored as 0, so a later change to the chart
  // is followed rather than pinned (DESIGN 23).
  draft.version_count = clamped === chartLetters().length ? 0 : clamped;
  renderPrint();
}

function renderVersions() {
  const n = versionCount();
  const chart = chartLetters();
  const box = document.getElementById("p-versions");
  const input = document.getElementById("p-ver-count");
  if (document.activeElement !== input) input.value = String(n);
  const over = n > chart.length;
  box.classList.toggle("pover", over);
  const note = document.getElementById("p-ver-note");
  note.hidden = !over;
  const chartSays = printState.versionsAvailable.length
    ? `The chart has ${chart.length}.`
    : "There is no seating chart, so every seat is A.";
  note.textContent = over
    ? `${chartSays} Letters past ${chart[chart.length - 1]} are given by `
      + `hand, in the table.` : "";
  document.getElementById("p-ver-down").disabled = n <= 1;
}

function renderInclude() {
  for (const id of ["p-names", "p-ids", "p-writein", "p-codes"]) {
    const b = document.getElementById(id);
    b.setAttribute("aria-pressed", String(draft[b.dataset.field] !== false));
  }
}

/* Answer keys: None, 1, 2, 3, and a box for any other number as the
   track's last segment. The box stays put while the buttons are redrawn
   in front of it: it may have the focus. */
function renderKeys() {
  const custom = document.getElementById("p-key-copies");
  const value = draft.keys ? (draft.key_copies || 1) : 0;
  const listed = KEY_CHOICES.some(([n]) => n === value);
  makeTrack({
    el: document.getElementById("p-keys"), size: "fill", label: "Answer keys",
    choices: KEY_CHOICES.map(([n, text]) => ({ value: n, text })),
    value: listed ? value : null,
    box: custom, boxOn: !listed,
    onPick: (n) => {
      draft.keys = n > 0;
      if (n > 0) draft.key_copies = n;
      renderPrint();
    },
  });
  if (document.activeElement !== custom) custom.value = listed ? "" : String(value);

  document.getElementById("pg-perpage").hidden = !draft.keys;
  makeTrack({
    el: document.getElementById("p-keys-per"), size: "fill",
    label: "Keys to a page",
    choices: KEYS_PER_PAGE.map(([n, text, title]) => ({ value: n, text, title })),
    value: draft.keys_per_page || 1,
    onPick: (n) => { draft.keys_per_page = n; renderPrint(); },
  });
}

function renderPanel() {
  renderImport();
  renderTiles("p-noans", draft.default_when_missing, renderPrint);
  renderTiles("p-every", draft.append_for_everyone, renderPrint);
  renderVariants();
  renderVersions();
  renderInclude();
  renderKeys();
}

// ---- the table ----------------------------------------------------------

const KIND_WORD = {
  own: "chose", ovr: "set by hand", def: "no-choice default",
  all: "added for everyone", excl: "excluded for this paper",
};

function chip(part) {
  const c = pel("span", "pchip pk-" + part.kind, part.slug);
  c.title = `${skillTitle(part.slug)} (${KIND_WORD[part.kind]})`;
  return c;
}

/* Whether the table shows Individual (`showsIndividual`), worked out
   once a render (`printTable`'s `before`) rather than once a row. */
let printOwnShown = true;

function ownShown() {
  return showsIndividual(importing(),
    [...printState.students, ...spareRows()].map(partsFor));
}

/* One box over two parts: what this paper is for (chose, set by hand,
   or the default -- one at a time, so one part), then what everyone
   gets. Clicking anywhere opens the editor (DESIGN 23). */
function skillsBox(row) {
  const parts = partsFor(row);
  const box = pel("div", "pskills");
  box.tabIndex = 0;
  box.setAttribute("role", "button");
  box.title = "Change this paper's skills";
  const mine = pel("span", "pskills-own");
  const all = pel("span", "pskills-all");
  for (const p of parts) (p.kind === "all" || p.kind === "excl" ? all : mine).appendChild(chip(p));
  if (!mine.childNodes.length) mine.appendChild(pel("span", "pnone", importing() || row.spare ? "none" : ""));
  if (printOwnShown) box.append(mine);
  box.append(all);
  box.onclick = (e) => { e.stopPropagation(); openEditor(row, box); };
  box.onkeydown = (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); box.click(); }
  };
  return box;
}

function tickBox(label, checked, indeterminate, onChange) {
  const box = pel("input");
  box.type = "checkbox";
  box.checked = checked;
  box.indeterminate = indeterminate;
  box.setAttribute("aria-label", label);
  box.onchange = () => onChange(box.checked);
  return box;
}

function versionCell(row) {
  const wrap = pel("span", "pver");
  const sel = pel("select", "psel");
  sel.setAttribute("aria-label", "Version");
  const letters = runLetters();
  const current = letterOf(row);
  if (row.spare) {
    const drawn = pel("option", null, "Drawn");
    drawn.value = "";
    sel.appendChild(drawn);
  }
  for (const L of letters) {
    const o = pel("option", null, L);
    o.value = L;
    sel.appendChild(o);
  }
  // A move to a letter outside the run's still prints that letter, so it
  // is shown rather than hidden behind the nearest one.
  if (current && !letters.includes(current)) {
    const o = pel("option", null, current);
    o.value = current;
    sel.appendChild(o);
  }
  sel.value = current;
  const moved = !row.spare && Boolean(draft.versions[row.key]);
  wrap.classList.toggle("pmoved", moved);
  sel.onchange = () => {
    if (row.spare) row.spare.version = sel.value;
    else if (sel.value === seatLetter(row)) delete draft.versions[row.key];
    else draft.versions[row.key] = sel.value;
    renderPrint();
  };
  wrap.appendChild(selectArrow(sel));
  if (moved) {
    const back = pbutton("iconbtn tiny", "", () => {
      delete draft.versions[row.key];
      renderPrint();
    });
    back.appendChild(icon("reset"));
    back.title = `Back to the seat's version, ${seatLetter(row)}`;
    back.setAttribute("aria-label", back.title);
    wrap.appendChild(back);
  }
  return wrap;
}

/* Where each paper comes in the stack, 1 up: the ticked students in
   seating order, which is print order, then the ticked spares, which
   `assemble` puts after everyone (`build_spares`). A row that does not
   print has no place, and shows a dash. Keys are `rowKey`'s. Worked out
   once a render, in `before`. */
let printPlaces = new Map();
function stackPlaces() {
  const at = new Map();
  let n = 0;
  for (const s of printState.students) if (ticked(s)) at.set(s.key, ++n);
  for (const r of spareRows()) if (r.spare.on) at.set("spare" + r.index, ++n);
  return at;
}

/* A row of the Print table is a student or a spare (`{spare, index}`). */
const rowKey = (r) => (r.spare ? "spare" + r.index : r.key);
const rowPrints = (r) => (r.spare ? r.spare.on : ticked(r));

function tickCell(r) {
  return r.spare
    ? tickBox(`Print spare ${r.index + 1}`, r.spare.on, false,
              (on) => { r.spare.on = on; renderPrint(); })
    : tickBox(`Print for ${r.display}`, ticked(r), false,
              (on) => { setTicked([r.key], on); renderPrint(); });
}

/* The leading name cell: a student's part of the name, or a spare's
   label and its remove button. */
function printLeadName(r, td, column) {
  if (!r.spare) return namePartText(r, column);
  td.classList.add("pspare");
  td.append(`Spare ${r.index + 1}`);
  const rm = pbutton("iconbtn tiny", "", () => {
    draft.spares.splice(r.index, 1);
    renderPrint();
  });
  rm.appendChild(icon("cross"));
  rm.title = "Remove this spare";
  rm.setAttribute("aria-label", rm.title);
  return rm;
}

/* A band's first cell: the tick for the whole group, in the frozen tick
   column. The band itself is the shared one (`sectionBand`). */
function bandTick(label, on, total, onChange) {
  const td = pel("td", "ptick pinleft");
  td.appendChild(tickBox(`Print for all of ${label}`, on === total && total > 0,
                         on > 0 && on < total, onChange));
  return td;
}

/* `order` is the place in seating order, which is print order: the
   order the server sends. It sorts by that even for a row that does
   not print, which shows a dash, so ticking a box never moves a row. */
const seatPlace = (s) => String(printState.students.indexOf(s)).padStart(4, "0");

const PRINT_COLUMNS = [
  { key: "tick", label: "", sortable: false, cls: "ptick", pin: "left",
    fixed: true, cell: tickCell,
    headExtra: (th) => {
      const on = printState.students.filter(ticked).length;
      th.appendChild(tickBox("Print for every student",
        on === printState.students.length && on > 0,
        on > 0 && on < printState.students.length,
        (all) => { setTicked(printState.students.map(s => s.key), all); renderPrint(); }));
    } },
  // The sort's reset on the leading name, as Progress has it: that
  // column never thaws, so the reset is in sight however narrow the
  // window. It sat over Individual, at the far right, until 2026-11-28.
  ...nameColumns("print", { cls: "pname", leadCell: printLeadName, resetHere: true }),
  // Not frozen (his ask, 2026-11-28): the frozen block is the tick and
  // the name, which is what says whose row it is (DESIGN 26.3).
  { key: "order", label: "#", cls: "porder", value: seatPlace,
    text: (r) => String(printPlaces.get(rowKey(r)) || "—") },
  { key: "section", label: "Sec", cls: "psec", text: (r) => (r.spare ? "" : r.section) },
  { key: "ver", label: "Ver", cls: "pvercell", value: (r) => letterOf(r),
    cell: versionCell },
  // "Individual", over the paper's own part, beside "Everyone" over
  // the other: the two say whose the skills are (his words, 2026-11-28;
  // "Skills" said only what they were, "Per student" and "For
  // everyone" were the first try).
  // With Individual hidden (DESIGN 37) the column is one part, and its
  // one heading is "Skills" (his word, 2026-12-03).
  { key: "skills", get label() { return printOwnShown ? "Individual" : "Skills"; },
    cls: "pskillcell stretch",
    value: (r) => printedSlugs(r).join(" "),
    cell: (r) => skillsBox(r) },
];

/* The Print table (DESIGN 23, 24). Sorted by # -- print order -- unless
   he sorts otherwise; banded by section wherever the rows run by
   section; the spares their own group at the bottom, in their own
   order, as the Roster's Dropped are. */
const printTable = makeTable({
  key: "print",
  el: () => document.getElementById("p-who"),
  columns: PRINT_COLUMNS,
  defaults: [{ key: "order", desc: false }],
  resetTitle: "Back to print order.",
  bands: true,
  before: () => {
    printPlaces = stackPlaces();
    printOwnShown = ownShown();
    document.getElementById("p-who").classList.toggle("pnoown", !printOwnShown);
  },
  rows: () => printState.students,
  tail: () => [{ section: "Spares", noun: "spare", key: "print:spares",
                 rows: spareRows(), always: true, sorted: false }],
  lead: (rows, run) => (run.key === "print:spares"
    ? bandTick("the spares", rows.filter(r => r.spare.on).length, rows.length,
        (all) => { for (const r of rows) r.spare.on = all; renderPrint(); })
    : bandTick(run.section || "no section", rows.filter(ticked).length, rows.length,
        (all) => { setTicked(rows.map(m => m.key), all); renderPrint(); })),
  rowClass: (r) => (rowPrints(r) ? "" : "poff"),
  rowDone: (tr, r) => { tr.dataset.row = rowKey(r); },
  done: () => fitSkillParts(document.getElementById("p-who")),
  /* One line of headings. The two parts of the box were labelled on a
     second line under "Skills", which made the whole header twice as
     tall for one column (his point, 2026-11-27). Now the column's name
     stands over the first part, which is the paper's own, and "For
     everyone" over the second, on the same line and in the same
     proportions as the box. */
  headDone: (head) => {
    if (!printOwnShown) return;
    const last = head.lastElementChild;
    const sort = last.querySelector("button.sort");
    const split = pel("div", "pskillhead");
    split.append(sort, pel("span", "nosort", "Everyone"));
    last.appendChild(split);
  },
  after: (body, span) => {
    const add = pel("tr", "paddrow");
    const td = pel("td");
    td.colSpan = span;
    const b = pbutton("act", "", () => {
      // Starts as a student who did not answer, on the next letter round.
      const letters = runLetters();
      draft.spares.push({ skills: [], exclude: [], on: true,
                          version: letters[draft.spares.length % letters.length] });
      renderPrint();
    });
    b.append(icon("plus"), "Add a spare");
    td.appendChild(b);
    add.appendChild(td);
    body.appendChild(add);
  },
  redraw: () => renderPrint(),
});

function renderTable() {
  printTable.render();
}

/* Individual never wraps (DESIGN 26.5): every row one height, and the
   table scrolls sideways when the window is too narrow for it. The box
   and its heading are split into the paper's own part and everyone's,
   in the same proportions so the labels sit over their parts; each part
   is given at least the width of the widest row's, as two variables on
   the table, so the column is as wide as its longest line and no part
   ever has to wrap or spill into the other. */
function fitSkillParts(table) {
  /* The chips' own widths and the gaps between them -- not the part's
     `scrollWidth`, which is never less than the part's current width,
     so the floor could only ever have grown. */
  const chips = (part) => {
    const kids = part ? [...part.children] : [];
    if (!kids.length) return 0;
    const gap = parseFloat(getComputedStyle(part).columnGap) || 0;
    return Math.ceil(kids.reduce((sum, k) => sum + k.getBoundingClientRect().width, 0)
                     + gap * (kids.length - 1));
  };
  let own = 0;
  let all = 0;
  for (const box of table.querySelectorAll(".pskills")) {
    own = Math.max(own, chips(box.querySelector(".pskills-own")));
    all = Math.max(all, chips(box.querySelector(".pskills-all")));
  }
  // The heading's two labels, which are sized to their words.
  const head = table.querySelector(".pskillhead");
  const word = (el) => (el ? Math.ceil(el.getBoundingClientRect().width) : 0);
  if (head) {
    own = Math.max(own, word(head.children[0]));
    all = Math.max(all, word(head.children[1]));
  }
  table.style.setProperty("--pown", `${own}px`);
  table.style.setProperty("--pall", `${all}px`);
}

// ---- the editor ---------------------------------------------------------

/* One grid, styled like the panel's: this paper's own skills by where
   they came from, Add for everyone solid. Changing the paper's own makes
   it an override; clicking an everyone skill excludes it from this paper
   only (DESIGN 23). */
function openEditor(row, anchor) {
  closePrintFloats();
  editing = row;
  const pop = document.getElementById("p-editor");
  pop.textContent = "";
  const parts = partsFor(row);
  let own = parts.filter(p => p.kind !== "all" && p.kind !== "excl").map(p => p.slug);
  let kind = parts.some(p => p.kind === "def") ? "def" : "own";
  const original = [...own];
  const exclude = new Set(row.spare ? row.spare.exclude
                                    : (draft.exclude[row.key] || []));

  const head = pel("div", "peditor-head");
  head.append(pel("b", null, row.spare ? `Spare ${row.index + 1}` : row.display));
  const close = pbutton("iconbtn tiny", "", closePrintFloats);
  close.appendChild(icon("cross"));
  close.setAttribute("aria-label", "Close");
  head.append(pel("span", "spacer"), close);

  const tiles = pel("div", "ptiles");
  const paint = () => {
    tiles.textContent = "";
    for (const { slug, title } of printState.skills) {
      const every = draft.append_for_everyone.includes(slug);
      const mine = own.includes(slug);
      let cls = "ptile";
      if (mine) cls += kind === "def" ? " pdef" : " pown";
      else if (every) cls += exclude.has(slug) ? " pexcl" : " pall";
      const t = pbutton(cls, slug, () => {
        if (every && !mine) {
          if (exclude.has(slug)) exclude.delete(slug); else exclude.add(slug);
        } else {
          kind = "ovr";
          own = mine ? own.filter(s => s !== slug) : [...own, slug];
        }
        paint();
      });
      t.title = title + (every && !mine
        ? (exclude.has(slug) ? " (left off this paper; click to put back)"
                             : " (for everyone; click to leave off this paper)")
        : "");
      t.setAttribute("aria-pressed", String(mine || (every && !exclude.has(slug))));
      tiles.appendChild(t);
    }
  };
  paint();

  const foot = pel("div", "peditor-foot");
  const had = row.spare
    ? row.spare.skills.length || row.spare.exclude.length
    : overrideOf(row.key) !== null || (draft.exclude[row.key] || []).length;
  const undo = pbutton("act", "Undo changes", () => {
    if (row.spare) { row.spare.skills = []; row.spare.exclude = []; }
    else { delete draft.overrides[row.key]; delete draft.exclude[row.key]; }
    closePrintFloats();
    renderPrint();
  });
  undo.hidden = !had;
  const apply = pbutton("primary", "Apply", () => {
    const same = own.length === original.length && own.every(s => original.includes(s));
    if (row.spare) {
      if (kind === "ovr" && !same) row.spare.skills = [...own];
      row.spare.exclude = [...exclude];
    } else {
      if (kind === "ovr" && !same) draft.overrides[row.key] = [...own];
      if (exclude.size) draft.exclude[row.key] = [...exclude];
      else delete draft.exclude[row.key];
    }
    closePrintFloats();
    renderPrint();
  });
  foot.append(undo, pel("span", "spacer"), apply);
  pop.append(head, tiles, foot);
  pop.hidden = false;
  placeFloat(pop, anchor.getBoundingClientRect());
}

function placeFloat(node, rect, above) {
  const left = Math.min(window.innerWidth - node.offsetWidth - 12,
                        Math.max(12, rect.left));
  node.style.left = left + "px";
  const fitsBelow = rect.bottom + 6 + node.offsetHeight < window.innerHeight - 70;
  node.style.top = (above || !fitsBelow
    ? Math.max(12, rect.top - node.offsetHeight - 8) : rect.bottom + 6) + "px";
}

function closePrintFloats() {
  for (const id of ["p-blockers", "p-editor"]) {
    document.getElementById(id).hidden = true;
  }
  closeMenu(false);
  editing = null;
}

/* The button that opened a float closes it again (his report,
   2026-11-27: pressing Build or the chevron a second time left it
   open). Those buttons stop their own click, so the page's
   click-elsewhere rule never sees it -- each has to ask this first. */
function closedOwnFloat(floatId, button) {
  if (floatId === "menu") {
    if (!menuOpenFrom(button)) return false;
    closeMenu(false);
    return true;
  }
  const node = document.getElementById(floatId);
  if (node.hidden) return false;
  closePrintFloats();
  return true;
}

/* ---- the app's one menu (DESIGN 35.5) ------------------------------------
   Print's Open and Build's arrow, and the email card's date formats.
   `items`: `{head}`, `{empty}`, `{line}`, or `{text, note, icon, title,
   go}`. `align` is the edge it shares with its button; `focus` puts the
   first item under the keyboard at once, for a menu opened by a key.

   The keyboard of a menu button: Down, Up, Home and End move, Enter
   picks, Escape closes back to the button, Tab closes. The highlight
   follows the pointer *moving*, not entering: a menu that opens under a
   resting mouse must not take the keyboard's first Down (found in the
   mockup, 2026-12-06: Down Down Enter wrote the wrong format). */
const menuState = { from: null, buttons: [], at: -1 };

function showMenu(anchor, items, { above = false, align = "right", focus = false } = {}) {
  closeMenu(false);
  const menu = document.getElementById("menu");
  menu.textContent = "";
  menuState.from = anchor;
  menuState.buttons = [];
  menuState.at = -1;
  for (const item of items) {
    if (item.head) { menu.appendChild(pel("div", "pmenu-head", item.head)); continue; }
    if (item.empty) { menu.appendChild(pel("div", "pmenu-empty", item.empty)); continue; }
    if (item.line) { menu.appendChild(pel("div", "pmenu-line")); continue; }
    const b = pbutton("", "", () => { closeMenu(true); item.go(); });
    b.setAttribute("role", "menuitem");
    b.tabIndex = -1;
    if (item.title) b.title = item.title;
    if (item.icon) b.appendChild(icon(item.icon));
    b.append(pel("span", "pmenu-text", item.text));
    if (item.note) b.appendChild(pel("small", null, item.note));
    const i = menuState.buttons.length;
    b.onpointermove = () => { if (menuState.at !== i) menuAt(i, false); };
    menuState.buttons.push(b);
    menu.appendChild(b);
  }
  menu.hidden = false;
  anchor.setAttribute("aria-expanded", "true");
  const r = anchor.getBoundingClientRect();
  const left = align === "left" ? r.left : r.right - menu.offsetWidth;
  menu.style.left = Math.max(12, Math.min(window.innerWidth - menu.offsetWidth - 12, left)) + "px";
  menu.style.top = (above ? r.top - menu.offsetHeight - 8 : r.bottom + 6) + "px";
  if (focus) menuAt(0);
}

function menuAt(i, focus = true) {
  const { buttons } = menuState;
  if (!buttons.length) return;
  menuState.at = (i + buttons.length) % buttons.length;
  buttons.forEach((b, j) => b.classList.toggle("on", j === menuState.at));
  if (focus) buttons[menuState.at].focus();
}

function closeMenu(refocus) {
  const menu = document.getElementById("menu");
  const from = menuState.from;
  menu.hidden = true;
  menuState.from = null;
  menuState.buttons = [];
  if (!from) return;
  from.setAttribute("aria-expanded", "false");
  if (refocus) from.focus();
}

const menuOpenFrom = (anchor) => menuState.from === anchor;

function wireMenu() {
  const menu = document.getElementById("menu");
  menu.addEventListener("keydown", (e) => {
    const { at, buttons } = menuState;
    if (e.key === "ArrowDown") menuAt(at + 1);
    else if (e.key === "ArrowUp") menuAt(at < 0 ? -1 : at - 1);
    else if (e.key === "Home") menuAt(0);
    else if (e.key === "End") menuAt(buttons.length - 1);
    else if (e.key === "Escape") closeMenu(true);
    else { if (e.key === "Tab") closeMenu(false); return; }
    e.preventDefault();
    e.stopPropagation();
  });
  // A click anywhere but the menu and its button closes it; by the
  // event's path, as Print's floats are (see `wirePrint`).
  document.addEventListener("click", (e) => {
    if (!menuState.from) return;
    // A hold let go off the menu: the browser sends that release a
    // click, on whatever holds both the pill and where it ended. It
    // is the hold's, and the menu stays open (see `datedPill`).
    if (pillHold.swallow) return;
    const path = e.composedPath();
    if (!path.includes(menu) && !path.includes(menuState.from)) closeMenu(false);
  });
}

// ---- the card over the table --------------------------------------------

function renderResult() {
  const box = document.getElementById("p-result");
  box.textContent = "";
  box.hidden = !printResult;
  if (!printResult) return;
  box.className = "presult " + printResult.kind;
  const top = pel("div", "presult-top");
  const dismiss = pbutton("iconbtn tiny", "", () => { printResult = null; renderResult(); });
  dismiss.appendChild(icon("cross"));
  dismiss.setAttribute("aria-label", "Dismiss");
  const lines = pel("div", "presult-lines");
  const warn = (text) => lines.appendChild(pel("p", "warnline", text));
  const muted = (text) => lines.appendChild(pel("p", "muted", text));

  if (printResult.kind === "failed") {
    top.append(pel("b", null, printResult.title), pel("span", "spacer"), dismiss);
    for (const line of printResult.text.split("\n")) if (line.trim()) warn(line.trim());
    box.append(top, lines);
    return;
  }
  if (printResult.kind === "built") {
    // Only when the build has something to say: its files are on
    // Build's face now (DESIGN 37.6).
    const out = printResult.out;
    const big = pel("b", "pbig");
    big.append(icon("tick"), out.preview ? "Drawn, nothing written" : "Built");
    top.append(big, pel("span", "spacer"), dismiss);
    for (const n of buildNotes(out)) (n.warn ? warn : muted)(n.text);
    box.append(top, lines);
    return;
  }
  // A pull has no card: it reports on its own button (DESIGN 37.4).
}

/* What a finished build has to say beyond its files (DESIGN 37.6):
   `[{warn, text}]`. Empty is a clean build, which gets no card. */
function buildNotes(out) {
  const notes = [];
  const warn = (text) => notes.push({ warn: true, text });
  const muted = (text) => notes.push({ warn: false, text });
  for (const e of out.openErrors || []) warn(e);
  if (out.splitNote) muted(out.splitNote);
  if (out.headerGaps && out.headerGaps.length) {
    warn(`This course has no ${out.headerGaps.join(" and no ")}, so the top `
         + `right corner of every page prints blank. Set them in Setup.`);
  }
  for (const c of out.collisions || []) warn(c);
  if (out.unmatchedOverrides && out.unmatchedOverrides.length) {
    warn("Changes by hand for " + out.unmatchedOverrides.join(", ")
         + " matched nobody in the roster, so nothing changed for them.");
  }
  if (out.anonymous) {
    warn("Print names, Print IDs and Write-in IDs are all off, so nothing "
         + "on these papers "
         + "says who sat them. Scans will read the code and find the skill, "
         + "and have no way to attribute the paper to anybody.");
  }
  if ((out.unseated || []).length) {
    warn("Not in the seating chart, printed last: " + out.unseated.join(", "));
  }
  if (out.recordError) warn("Could not write the print record: " + out.recordError);
  for (const [slug, fields] of Object.entries(out.missingFields || {})) {
    muted(`${slug}'s template asks for ${fields.join(", ")}, which its `
          + `generator does not set.`);
  }
  return notes;
}

/* A run's two PDFs, in the order they are offered. */
const RUN_FILES = [["papers", "Papers", "the papers"], ["keys", "Keys", "the keys"]];

/* Opened by run and name; the server finds the path, and opens it in
   this computer's own app. */
async function openRunFile(runId, file) {
  try { await api("/api/run/open", { id: runId, file }); }
  catch (err) { toast(err.message, true); }
}

/* A run's files (DESIGN 30): Papers and Keys, and the folder, quieter.
   The one copy, used by the run page and, with `face`, by Build's place
   once a build is current (DESIGN 37.6) -- there in Build's own green,
   and without the folder, which stays on the run's page. A file the
   run does not have -- one built before them, or keys off -- gets no
   button. */
function fileButtons(runId, files, { face = false } = {}) {
  const bar = pel("span", face ? "pfiles pface" : "pfiles");
  const open = (file) => openRunFile(runId, file);
  for (const [file, text, what] of RUN_FILES) {
    if (!(files || []).includes(file)) continue;
    const b = pbutton(face ? "primary pfacebtn" : "pbtn", "", () => open(file));
    b.append(icon("pdf"), text);
    b.title = `Open ${what} in this computer's PDF app`;
    bar.appendChild(b);
  }
  if (face) return bar;
  const folder = pbutton("iconbtn", "", () => open("folder"));
  folder.appendChild(icon("folder"));
  folder.setAttribute("aria-label", "Folder");
  folder.title = "Open the run's folder";
  bar.appendChild(folder);
  return bar;
}

// ---- the bar ------------------------------------------------------------

/* Each count carries both faces, words and a glyph, and CSS shows one.
   The words are the default; the glyphs are for a bar too narrow to
   hold the words on one line (his ask, 2026-11-27: avoid wrapping). The
   word stays the item's accessible name and its hover either way. */
function renderTally() {
  const t = tallies();
  const box = document.getElementById("p-tally");
  box.textContent = "";
  for (const [n, one, many, glyph] of [[t.students, "student", "students", "person"],
                                       [t.papers, "paper", "papers", "page"],
                                       [t.keys, "key", "keys", "key"],
                                       [t.spares, "spare", "spares", "spare"]]) {
    const said = `${n} ${n === 1 ? one : many}`;
    const span = pel("span", "pcount-item");
    span.title = said;
    span.setAttribute("aria-label", said);
    const mark = icon(glyph);
    mark.classList.add("pcount-glyph");
    const word = pel("span", "pcount-word", " " + (n === 1 ? one : many));
    span.append(mark, pel("b", null, String(n)), word);
    box.appendChild(span);
  }
  fitTally();
}

/* Words if they fit on one line, glyphs if not. Always decided from the
   words' own layout: the class comes off, the items are measured, and
   it goes back on only if they wrapped. Deciding from the glyphs' layout
   would flap -- glyphs fit, so words, which do not, so glyphs. */
function fitTally() {
  const box = document.getElementById("p-tally");
  if (!box.isConnected || box.offsetParent === null) return;
  box.classList.remove("pcompact");
  const items = [...box.children];
  const wrapped = items.some(i => i.offsetTop !== items[0].offsetTop);
  box.classList.toggle("pcompact", wrapped);
}

function currentFace() {
  // null, not false, until the answer about what is typed now has come.
  const taken = printTaken.key === takenKey() ? Boolean(printTaken.run) : null;
  return printFace({ dirty: printDirty(), taken, saved: printFreshAnswer });
}

/* Build's place (DESIGN 37.5, 37.6). While building, Build fills under
   its words, as the Scans box does. Built and current, it is the run's
   files. Otherwise Build, or Rebuild when the name is a run's. */
function renderBuildButton() {
  checkTaken();
  const b = document.getElementById("p-build");
  const more = document.getElementById("p-buildmore");
  const faceBox = document.getElementById("p-face");
  const why = document.getElementById("p-build-why");
  b.classList.toggle("pbuilding", Boolean(printBuilding));
  more.classList.toggle("pbuilding", Boolean(printBuilding));
  if (printBuilding) {
    const f = printBuilding.fraction;
    faceBox.hidden = true;
    b.hidden = false;
    b.classList.remove("pblocked");
    more.classList.remove("pblocked");
    b.style.setProperty("--built", String(f || 0));
    // The percent alone, in the main text colour; "Building" until
    // pdflatex reaches the first paper.
    b.replaceChildren(pel("span", "pbuildlabel",
                          f == null ? "Building" : `${Math.round(f * 100)}%`));
    b.title = "";
    why.textContent = "";
    return;
  }
  const face = currentFace();
  faceBox.hidden = face.face !== "files";
  b.hidden = face.face === "files";
  // Checking (DESIGN 37.7): Building's grey with no fill, and not
  // pressable. The chevron is greyed with it but still opens, for
  // Save as draft.
  const checking = face.face === "checking";
  b.disabled = checking;
  b.classList.toggle("pbuilding", checking);
  more.classList.toggle("pbuilding", checking);
  if (checking) {
    b.classList.remove("pblocked");
    more.classList.remove("pblocked");
    b.style.setProperty("--built", "0");
    b.replaceChildren(pel("span", "pbuildlabel", "Checking"));
    b.title = "Checking whether the last build is still current";
    why.textContent = "";
    return;
  }
  if (face.face === "files") {
    faceBox.replaceChildren(fileButtons(face.run, face.files, { face: true }));
    more.classList.remove("pblocked");
    why.textContent = "";
    return;
  }
  const list = blockers();
  // Taken and not graded: the blocked outline, without a count, since
  // nothing needs fixing -- Build asks first (DESIGN 36).
  const replacing = list.length ? null : takenRun();
  const label = pel("span", "pbuildlabel");
  label.append(icon("pdf"), face.face === "rebuild" ? "Rebuild" : "Build");
  b.replaceChildren(label);
  b.classList.toggle("pblocked", list.length > 0 || !!replacing);
  more.classList.toggle("pblocked", list.length > 0 || !!replacing);
  if (list.length) {
    const badge = pel("span", "pbadge", String(list.length));
    b.appendChild(badge);
  }
  const replaces = replacing
    ? `Replaces the run of this title and date, built ${builtAt(replacing.built)}` : "";
  const failed = printFreshAnswer && printFreshAnswer.failed
    ? `Could not check the last build: ${printFreshAnswer.failed}` : "";
  b.title = list.length ? list.map(x => x.text).join("\n")
    : [failed, replaces].filter(Boolean).join("\n") || "Saves, then builds";
  document.getElementById("p-build-why").textContent =
    list.length ? "Not yet: " + list.map(x => x.text).join("; ") : replaces;
}

function renderPrint() {
  if (!printState) return;
  renderPrintHead();
  renderPanel();
  renderTable();
  renderResult();
  renderTally();
  renderBuildButton();
  refreshPrintDirty();
  // Again, now that Discard is shown or not: it takes room from the counts.
  fitTally();
}

function showBlockers(list) {
  closePrintFloats();
  const box = document.getElementById("p-blockers");
  box.textContent = "";
  box.appendChild(pel("div", "pmenu-head",
                      list.length === 1 ? "One thing first" : `${list.length} things first`));
  for (const item of list) {
    const b = pbutton("", "", () => { closePrintFloats(); item.go(); });
    b.append(icon("warn"), item.text);
    box.appendChild(b);
  }
  box.hidden = false;
  // From the menu's Rebuild, Build's place holds the files and Build
  // itself is hidden: measured from what is there.
  const build = document.getElementById("p-build");
  const r = (build.hidden ? document.getElementById("p-face") : build)
    .getBoundingClientRect();
  box.style.left = Math.max(12, r.right + 34 - box.offsetWidth) + "px";
  box.style.top = (r.top - box.offsetHeight - 10) + "px";
}

async function buildPrint() {
  // Asked again at the click, always: the answer must be about what is
  // typed now and what the record says now -- the run may have been
  // graded since the tab last asked, and the question below says "not
  // graded".
  await askTaken();
  const list = blockers();
  if (list.length) { showBlockers(list); return; }
  const run = takenRun();
  if (run) {
    const yes = await ask({
      title: `Replace ${run.title}, ${shortSpoken(run.date) || run.date}?`,
      body: [`It was built ${builtAt(run.built)}: `
             + `${plural(run.papers, "paper", "papers")} for `
             + `${plural(run.students, "student", "students")}, not graded.`,
             "Building replaces its PDFs and its record of who held which "
             + "paper. If any of those papers was handed out, cancel and "
             + "change the title or the date instead."],
      yes: "Replace it",
    });
    if (!yes) return;
  }
  const build = document.getElementById("p-build");
  const more = document.getElementById("p-buildmore");
  build.disabled = more.disabled = true;
  closePrintFloats();
  // Held at its width, so "Rebuild" becoming "43%" does not move the bar.
  build.hidden = false;
  document.getElementById("p-face").hidden = true;
  build.style.minWidth = build.offsetWidth + "px";
  printResult = null;
  renderResult();
  printBuilding = { fraction: null };
  renderBuildButton();
  // How far it has got, asked while the build request is open (DESIGN
  // 37.6). An answer that comes after the build has returned is dropped.
  const poll = setInterval(async () => {
    let got = null;
    try { got = await api("/api/print/progress"); } catch { return; }
    if (!printBuilding || !got.building) return;
    printBuilding.fraction = got.fraction;
    renderBuildButton();
  }, 300);
  try {
    // One request: the server saves the draft, checked as any save is,
    // then builds what it saved (DESIGN 23). `replace` only after the
    // question above was answered (DESIGN 36).
    const out = await api("/api/print/build", { draft, replace: !!run });
    clearInterval(poll);
    printBuilding = null;
    printResult = buildNotes(out).length ? { kind: "built", out } : null;
    // Just built from the saved job: current, without asking.
    printKept = out.files && out.files.length
      ? { run: out.run, files: out.files, fresh: true } : null;
    await loadPrint();  // which asks again: the name is taken now
    revealResult();
  } catch (err) {
    clearInterval(poll);
    printBuilding = null;
    showResult({ kind: "failed", title: "Not built", text: err.message });
  } finally {
    clearInterval(poll);
    printBuilding = null;
    build.style.minWidth = "";
    build.disabled = more.disabled = false;
    renderBuildButton();
  }
}

/* Whether the saved job's run is current (DESIGN 37.6, 37.7). Asked on
   every load and after every save; until the answer comes the face is
   "Checking", never the files. A check that fails says so and leaves
   Rebuild. An answer overtaken by a later ask is dropped. */
async function askFresh() {
  const ask = ++freshAsks;
  printFreshAnswer = null;
  renderBuildButton();
  let answer;
  try {
    answer = await api("/api/print/fresh", {});
  } catch (err) {
    answer = { run: null, failed: err.message };
  }
  if (ask !== freshAsks) return;
  printFreshAnswer = answer;
  if (answer.failed) toast(`Could not check the last build: ${answer.failed}`, true);
  renderBuildButton();
}

/* The chevron's menu (DESIGN 37.5): what the face does not hold. */
function buildMenu() {
  const face = currentFace();
  const asDraft = { icon: "draft", text: "Save as draft", go: saveAsDraft };
  if (face.face === "files") {
    return [{ icon: "pdf", text: "Rebuild", go: buildPrint }, { line: true }, asDraft];
  }
  const items = [];
  for (const [file, text] of RUN_FILES) {
    if (face.last && face.last.files.includes(file)) {
      items.push({ icon: "pdf", text: `Last ${text}`,
                   go: () => openRunFile(face.last.run, file) });
    }
  }
  if (items.length) items.push({ line: true });
  items.push(asDraft);
  return items;
}

/* The card sits at the top of the table, which scrolls. Scrolled down,
   a "Building" or "Not built" was above what could be seen, and a
   refused build looked like nothing at all (DESIGN 36). Brought into
   view when it changes -- never on an ordinary redraw, which would pull
   the table up under somebody reading it. */
function showResult(result) {
  printResult = result;
  renderResult();
  revealResult();
}

function revealResult() {
  const box = document.getElementById("p-result");
  if (!box.hidden) box.scrollIntoView({ block: "nearest" });
}

/* Save as draft: the working draft saved, and a copy filed under its
   title (DESIGN 23). Asks before replacing a draft of the same title. */
async function saveAsDraft() {
  const name = (draft.title || "").trim() || "Untitled";
  let replace = false;
  try {
    const listed = await api("/api/print/drafts", {});
    if (listed.drafts.some(d => d.name === name)) {
      replace = await ask({
        title: `Replace the draft "${name}"?`,
        body: ["A draft with this title is already saved. Saving replaces "
               + "it with what is on screen."],
        yes: "Replace it",
      });
      if (!replace) return;
    }
    const out = await api("/api/print/draft/save", { name, replace, draft });
    printState = out.print;
    draft = clone(printState.draft);
    renderPrint();
    askFresh();
    toast(`Saved "${name}" as a draft`);
  } catch (err) { toast(err.message, true); }
}

async function confirmReplacingPrint() {
  if (!printDirty()) return true;
  return ask({
    title: "Replace the print job you are building?",
    body: ["The Print job tab has unsaved changes, and these settings would "
           + "overwrite them."],
    yes: "Replace it",
  });
}

/* A draft opens whole; a run brings its settings and keeps this run's
   title and date, which are what made it that run. Either is an unsaved
   change Discard can undo. */
async function openIntoPrint(path, body, keepTitleAndDate, said) {
  if (!(await confirmReplacingPrint())) return;
  let out;
  try { out = await api(path, body); }
  catch (err) { toast(err.message, true); return; }
  // `draft` is null until the tab has been opened once, and Prior
  // assessments can be the first tab of a session.
  if (!printState) await loadPrint();
  if (!printState) return;
  const keep = { title: draft.title, date: draft.date };
  draft = keepTitleAndDate ? { ...out.draft, ...keep } : out.draft;
  show("print");
  renderPrint();
  toast(`${said}. Nothing is saved yet; Discard puts the last saved job back.`);
}

async function openMenu(openedByKey = false) {
  let listed;
  try { listed = await api("/api/print/drafts", {}); }
  catch (err) { toast(err.message, true); return; }
  const items = [{ head: "Drafts" }];
  if (!listed.drafts.length) items.push({ empty: "None saved yet" });
  for (const d of listed.drafts) {
    items.push({ icon: "draft", text: d.name, note: shortSpoken(d.saved.slice(0, 10)),
                 go: () => openIntoPrint("/api/print/draft/open", { name: d.name },
                                         false, `Opened "${d.name}"`) });
  }
  items.push({ head: "Prior assessments" });
  if (!listed.runs.length) items.push({ empty: "None built yet" });
  for (const r of listed.runs.slice(0, RECENT_RUNS)) {
    items.push({ icon: "record", text: r.title, note: shortSpoken(r.date) || r.date,
                 go: () => openIntoPrint("/api/run/reuse", { id: r.id }, true,
                                         `Settings from ${r.title}, ${shortSpoken(r.date)}`) });
  }
  showMenu(document.getElementById("p-open"), items, { focus: openedByKey });
}

/* One pull at a time, whoever asked: the button, or the tab opening
   (DESIGN 33). A second ask while one runs gets the running one. */
let pulling = null;
/* What the last pull found wrong, by date, and why it failed if it did
   (DESIGN 37.4). Shown under the box by `renderPullNote`. */
let pullProblems = {};
let pullError = "";
let pullTickTimer = null;

/* The pull says how it went on its own button: it turns while it runs,
   shows a tick for a moment when it worked, and stays in the warning
   colour when it did not, the reason under the box, until one works.
   No card and no words of its own (his words: "Less text, always"). */
function pullResponses() {
  if (pulling) return pulling;
  const b = document.getElementById("p-pull");
  clearTimeout(pullTickTimer);
  b.classList.remove("done");
  b.replaceChildren(icon("refresh"));
  b.disabled = true;
  b.classList.add("busy");
  const loads = printLoads;
  pulling = (async () => {
    let worked = false;
    try {
      const out = await api("/api/print/pull", { write: true });
      // The tab loaded again while this ran -- a build, a save -- and
      // this payload may be from before that. Load once more instead.
      if (printLoads !== loads) await loadPrint();
      else printState = out.print;
      pullProblems = out.pull.problems || {};
      pullError = "";
      worked = true;
      askFresh();
    } catch (err) {
      pullError = err.message;
    } finally {
      b.disabled = false;
      b.classList.remove("busy");
      pulling = null;
    }
    renderPrint();
    if (worked) {
      b.classList.add("done");
      b.replaceChildren(icon("tick"));
      pullTickTimer = setTimeout(() => {
        b.classList.remove("done");
        b.replaceChildren(icon("refresh"));
      }, 1500);
    }
  })();
  return pulling;
}

/* Under the box: why the last pull failed, and what is wrong with the
   answers for the date imported from -- for that date only, so a bad
   address from September is not a warning in December. */
function renderPullNote() {
  const note = document.getElementById("p-pullnote");
  note.textContent = "";
  const lines = pullError ? [pullError] : [];
  const p = importing() ? pullProblems[draft.import_from] : null;
  if (p) {
    for (const address of p.unknownEmails) lines.push(`${address} is not on the roster`);
    for (const u of p.unrecognised) {
      lines.push(`${u.email} chose "${u.option.slice(0, 60)}", not a skill`);
    }
  }
  for (const line of lines) note.appendChild(pel("p", "warnline", line));
  note.hidden = !lines.length;
  const b = document.getElementById("p-pull");
  b.classList.toggle("failed", Boolean(pullError));
  b.title = pullError ? "Could not refresh: try again" : "Refresh responses from the form";
}

function resetPrint() {
  /* An ordinary edit, not a second way to write the file: Discard still
     puts it back. A new run imports the newest answers, as the dropdown
     defaults to them (DESIGN 23). */
  draft = clone(printState.defaults);
  draft.import_from = printState.importDates.length ? printState.importDates[0].date : "";
  printResult = null;
  renderPrint();
  toast("Emptied. Discard puts it back.");
}

function revertPrint() {
  draft = clone(printState.draft);
  renderPrint();
  toast("Discarded");
}

// ---- loading ------------------------------------------------------------

function peopleByKey(students) {
  const out = {};
  for (const s of students) out[s.key] = s;
  return out;
}

/* What the Roster changed while this tab was away. Counted rather than
   listed: the point is to explain why a row looks different, and a list of
   names on screen is a list of names on screen. */
function rosterChanges(before, after) {
  const was = peopleByKey(before), now = peopleByKey(after);
  const news = { names: 0, sections: 0, added: 0, removed: 0 };
  for (const [key, s] of Object.entries(now)) {
    if (!(key in was)) { news.added++; continue; }
    if (was[key].display !== s.display) news.names++;
    if (was[key].section !== s.section) news.sections++;
  }
  for (const key of Object.keys(was)) if (!(key in now)) news.removed++;
  news.total = news.names + news.sections + news.added + news.removed;
  return news;
}

function renderNotices() {
  const blocked = document.getElementById("print-blocked");
  const why = !printState.hasRoster
    ? "This course has no roster yet, so there is nobody to print for."
    : !printState.hasBank
    ? "This course names no bank, so there are no skills to print."
    : "";
  blocked.textContent = why;
  blocked.hidden = !why;

  const news = document.getElementById("print-news");
  const n = rosterNews;
  if (!n || !n.total) {
    news.hidden = true;
  } else {
    const bits = [];
    if (n.names) bits.push(plural(n.names, "name", "names"));
    if (n.sections) bits.push(plural(n.sections, "section", "sections"));
    if (n.added) bits.push(plural(n.added, "student added", "students added"));
    if (n.removed) bits.push(`${n.removed} no longer listed`);
    news.textContent = "From Roster since this tab last opened: "
                     + bits.join(", ") + ". Already shown below.";
    news.hidden = false;
  }

  const seat = document.getElementById("print-seating");
  seat.textContent = printState.seatingNote
    ? `The seating chart could not be read, so the table is in roster order `
      + `and the papers will not be: ${printState.seatingNote}` : "";
  seat.hidden = !printState.seatingNote;

  renderFormBar("print-conn-bar", printState.form);
}

/* How many times the tab has loaded, so a pull that finishes after a
   later load knows its payload may be older. */
let printLoads = 0;

async function loadPrint() {
  printLoads++;
  const before = printState ? printState.students : null;
  // Unsaved work survives a reload: `printDirty` compares the local draft
  // with the saved file, so replacing the file's copy and keeping the
  // local one leaves that comparison correct.
  const keepDraft = printState !== null && printDirty();
  let next;
  try {
    next = await api("/api/print");
  } catch (err) { toast(err.message, true); return; }
  printState = next;
  if (!keepDraft) draft = clone(printState.draft);
  // Asked again on every load: a run can be built or graded elsewhere
  // (Scans, another window) without the title here changing.
  printTaken.key = null;
  rosterNews = before ? rosterChanges(before, printState.students) : null;
  // A build's own answer is kept; anything else is asked again, since
  // the bank, the roster or the theme may have changed meanwhile.
  const kept = printKept;
  printKept = null;
  if (kept) { freshAsks++; printFreshAnswer = kept; }
  else printFreshAnswer = null;
  renderNotices();
  renderPrint();
  if (!kept) askFresh();
}

function wirePrint() {
  const title = document.getElementById("p-title");
  title.oninput = () => {
    draft.title = title.value; renderTally(); refreshPrintDirty(); checkTaken();
  };
  title.onchange = () => renderPrint();
  const date = document.getElementById("p-date");
  date.onchange = () => { draft.date = date.value; renderPrint(); };
  document.getElementById("p-date-glyph").appendChild(icon("calendar"));
  // The browser's own picker, opened on purpose. It appears where the
  // input is, and the input lies under the button, so it opens there.
  document.getElementById("p-date-btn").onclick = () => {
    try { date.showPicker(); }
    catch (err) { toast(`This browser would not open its date picker: ${err.message}`, true); }
  };

  document.getElementById("p-from").onchange = (e) => {
    draft.import_from = e.target.value;
    renderPrint();
  };
  selectArrow(document.getElementById("p-from"));
  const pull = document.getElementById("p-pull");
  pull.appendChild(icon("refresh"));
  pull.onclick = () => pullResponses();

  document.getElementById("p-ver-down").appendChild(icon("minus"));
  document.getElementById("p-ver-up").appendChild(icon("plus"));
  document.getElementById("p-ver-down").onclick = () => setVersionCount(versionCount() - 1);
  document.getElementById("p-ver-up").onclick = () => setVersionCount(versionCount() + 1);
  const count = document.getElementById("p-ver-count");
  count.onchange = () => {
    const n = parseInt(count.value, 10);
    if (n >= 1) setVersionCount(n); else renderVersions();
  };

  for (const [id, glyph] of [["p-names", "person"], ["p-ids", "idcard"],
                             ["p-writein", "cells"], ["p-codes", "code"]]) {
    const b = document.getElementById(id);
    b.prepend(icon(glyph));
    b.onclick = () => {
      draft[b.dataset.field] = draft[b.dataset.field] === false;
      renderPrint();
    };
  }
  const copies = document.getElementById("p-key-copies");
  copies.onchange = () => {
    const n = parseInt(copies.value, 10);
    if (n >= 1) {
      draft.keys = true;
      draft.key_copies = Math.min(n, 99);
    }
    renderPrint();
  };

  const open = document.getElementById("p-open");
  open.prepend(icon("folder"));
  open.onclick = (e) => {
    e.stopPropagation();
    // A click with no pointer behind it (`detail` 0) is Enter or Space.
    if (!closedOwnFloat("menu", open)) openMenu(e.detail === 0);
  };
  const reset = document.getElementById("print-reset");
  reset.appendChild(icon("reset"));
  reset.onclick = resetPrint;
  document.getElementById("print-revert").onclick = revertPrint;
  const build = document.getElementById("p-build");
  build.onclick = (e) => {
    e.stopPropagation();
    if (!closedOwnFloat("p-blockers", build)) buildPrint();
  };
  const more = document.getElementById("p-buildmore");
  more.appendChild(icon("chev"));
  more.onclick = (e) => {
    e.stopPropagation();
    if (closedOwnFloat("menu", more)) return;
    if (printBuilding) return;
    showMenu(more, buildMenu(), { above: true, focus: e.detail === 0 });
  };

  const sideShut = document.getElementById("p-side-shut");
  const sideOpen = document.getElementById("p-side-open");
  dockButton(sideShut, false);
  dockButton(sideOpen, true);
  let shut = false;
  try { shut = localStorage.getItem("printSideShut") === "1"; } catch { /* fine */ }
  showPrintSide(!shut, false);
  sideShut.onclick = () => showPrintSide(false, true);
  sideOpen.onclick = () => showPrintSide(true, true);

  window.addEventListener("resize", () => {
    if (!document.getElementById("view-print").hidden) fitTally();
  });

  // A click anywhere else closes whatever is floating; the controls that
  // open one stop their own click first.
  //
  // **By the event's path, not `contains(e.target)`.** A tile in the
  // editor repaints the grid when clicked, which takes the clicked button
  // out of the page before this listener runs -- so `contains` said the
  // click came from outside, and the editor closed after its first click
  // (found operating it, 2026-11-27; very likely the prototype's "popover
  // does not open" too). The path is fixed when the event fires.
  document.addEventListener("click", (e) => {
    const path = e.composedPath();
    // The menu closes itself (`wireMenu`).
    for (const id of ["p-blockers", "p-editor"]) {
      const node = document.getElementById(id);
      if (!node.hidden && !path.includes(node)) closePrintFloats();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && document.getElementById("view-print").hidden === false) {
      closePrintFloats();
    }
  });
}

// ----------------------------------------------------------------- boot --

async function boot() {
  buildNav();
  // The one dropdown (DESIGN 26.7): this one is in the page from the start.
  selectArrow(document.getElementById("a-limit"));
  document.getElementById("save").onclick = save;
  document.getElementById("revert").onclick = revert;
  document.getElementById("skills-save").onclick = saveSkills;
  document.getElementById("skills-revert").onclick = revertSkills;
  document.getElementById("skills-none").onclick = () => {
    openNow.clear(); renderSkills(); refreshPreview();
  };
  document.getElementById("form-push").onclick = pushForm;
  document.getElementById("scans-save").onclick = saveScans;
  document.getElementById("store-open").onclick = openStacks;
  document.getElementById("sheet-close").onclick = () =>
    document.getElementById("sheet").close();
  const shutCell = document.getElementById("cell-close");
  dockButton(shutCell, false);
  // Wrapped: `onclick = closeCell` would hand it the click as `now`.
  shutCell.onclick = () => closeCell();
  const openCellBtn = document.getElementById("cell-open");
  dockButton(openCellBtn, true);
  openCellBtn.onclick = () => {
    if (lastCell) openCell(...lastCell);
    else toast("Click a cell in the grid and it opens here.");
  };
  const cellPrev = document.getElementById("cell-prev");
  cellPrev.appendChild(icon("back"));
  cellPrev.onclick = () => stepCell(-1);
  const cellNext = document.getElementById("cell-next");
  cellNext.appendChild(icon("forward"));
  cellNext.onclick = () => stepCell(1);
  // A panel is not a dialog, so Escape is not free. It is what the
  // rest of the app closes things with, and the panel sits over the
  // grid, so it has to be.
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !cellOpen) return;
    // Not while the enlarged page is up -- that is what Escape is
    // closing then, and the dialog handles it.
    if (document.getElementById("sheet").open) return;
    closeCell();
  });
  wireMenu();
  wirePrint();
  document.getElementById("setup-signin").onclick = signInToGoogle;
  document.getElementById("course-save").onclick = saveSetup;
  document.getElementById("course-revert").onclick = revertSetup;
  document.getElementById("setup-update").onclick = () =>
    runSetup("/api/setup/update-script", {});
  wireMail();
  document.getElementById("setup-create").onclick = () =>
    runSetup("/api/setup/create", {
      title: document.getElementById("setup-title").value,
      folder: document.getElementById("setup-folder").value });
  document.getElementById("setup-authorize").onclick = openAuthorizationPage;
  document.getElementById("setup-copy").onclick = async () => {
    const need = setupState && setupState.needsAuthorization;
    if (!need) return;
    try {
      await navigator.clipboard.writeText(need.url);
      toast("Link copied.");
    } catch {
      // Clipboard access can be refused, and a dead button is worse than
      // a visible link. Under the steps, which are what it leads to.
      const p = document.createElement("p");
      p.className = "muted";
      p.style.overflowWrap = "anywhere";
      p.textContent = need.url;
      document.getElementById("setup-auth-steps").after(p);
    }
    waitForAuth();
  };
  document.getElementById("setup-recheck").onclick = recheckAuth;
  document.getElementById("setup-inspect").onclick = inspectScript;
  document.getElementById("setup-attach").onclick = () =>
    runSetup("/api/setup/attach",
             { scriptId: document.getElementById("setup-script").value });
  document.getElementById("setup-script").oninput = () => {
    // Looking is required before attaching, not merely advised: the push
    // replaces files in somebody else's script project.
    attachAllowed = false;
    document.getElementById("setup-attach").disabled = true;
    document.getElementById("setup-inspected").textContent = "";
  };

  // The table resizes with the window, and `sizeColumns` only runs on a
  // render. Without this, widening the window left the old widths and
  // the spare room stayed spare.
  NARROW_RAIL.addEventListener("change", applyRail);

  let resizing = null;
  window.addEventListener("resize", () => {
    clearTimeout(resizing);
    resizing = setTimeout(() => {
      if (!document.getElementById("view-roster").hidden) renderRoster();
    }, 120);
  });
  // Every `?` works the same way, so one delegated listener rather than
  // one per section -- a section added later gets the behaviour for
  // free instead of needing to be remembered here.
  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".hint");
    if (!btn) return;
    // An annotated section scopes its own explanation; a page header's
    // belongs to the whole view, which has only one. `.annot` is listed
    // first so the Print tab's three do not all find each other.
    // A `?` sitting in a section's own header takes that section's
    // explanation; `.view` holds one for the tab as a whole, and
    // Scans now has both. Nearest first, or the tab's would answer
    // for every `?` on it.
    const near = btn.closest("header")?.parentElement;
    const text = near?.querySelector(":scope > .hint-text")
      || btn.closest(".annot, .view")?.querySelector(".hint-text");
    if (!text) return;
    const open = btn.getAttribute("aria-expanded") === "true";
    btn.setAttribute("aria-expanded", String(!open));
    text.hidden = open;
  });

  // A print job is kept only by Build or Save as draft (DESIGN 23), so
  // leaving with one unsaved asks first, as the Roster's edits do.
  window.onbeforeunload = (e) => {
    if (edits.size || printDirty()) e.preventDefault();
  };

  // Back and forward change the hash without reloading, so without this
  // they appear to do nothing at all -- the URL moves and the page does
  // not, which reads as the app being stuck.
  window.addEventListener("hashchange", () => {
    const id = location.hash.slice(1);
    if (id === shownView) return;          // our own write, echoing back
    if (VIEWS.some(v => v.id === id)) show(id);
  });

  try {
    renderOverview(await api("/api/course"));
  } catch (err) { toast(err.message, true); }

  try {
    students = (await api("/api/roster")).students;
    renderRoster();
  } catch (err) {
    document.getElementById("roster-empty").hidden = false;
    document.getElementById("roster-empty").textContent = err.message;
  }

  // **Both slow calls start now, and neither is awaited.** The Roster is
  // already on screen above, so this costs the opening view nothing, and
  // by the time Update form or Setup is clicked the answers are usually
  // in. Failures are deliberately swallowed here: the tab that needs the
  // answer reports it, and a toast at boot about a tab nobody has opened
  // is noise.
  fetchSkills().then(() => {
    // Opened via #form before the fetch finished: draw it now.
    if (!skillsDrawn && !document.getElementById("view-form").hidden) {
      loadSkills();
    }
  }).catch(() => {});
  fetchGoogle().then(() => {
    if (!document.getElementById("view-form").hidden) refreshGoogle();
  }).catch(() => {});

  show(VIEWS.some(v => v.id === location.hash.slice(1))
       ? location.hash.slice(1) : "roster");
}

boot();


/* ---- Export to your LMS ------------------------------------------------
 *
 * Under Progress, because Progress is this course's gradebook and this
 * is only the sending of it. The direction matters and the wording
 * keeps it straight: you export from the LMS, printit fills the file
 * in, you import it back. Nothing here uploads anything.
 *
 * Four steps, and the order is the point. Drop the file; read what the
 * tool made of it and correct anything wrong; ask what *would* be
 * written; then ask for the files. Nothing is written until the last
 * one, which is the only safe default for something that changes
 * grades.
 */

//: The read of the files currently in hand, as the server described
//: them. Kept so saving the mapping can redraw without another upload.
let gbRead = null;

//: `/api/gradebook`'s answer: the choices, the profile path, the
//: thresholds, and what is in hand. Declared before the functions that
//: read it, because `gbDrawProfile` runs during the first draw.
let gbOptions = {};

function gbSay(words) {
  const el = document.getElementById("gb-error");
  el.textContent = words || "";
  el.hidden = !words;
}

/* One fetch of `/api/gradebook`, and the only one.
 *
 * There were three functions doing this -- a refresh, a load and a
 * count -- and two of them fired on every visit to the tab, so the
 * page asked the same question twice before drawing anything. The
 * answer carries the choices, the profile path, the thresholds *and*
 * what is in hand, so one call tells all of it. */
async function gbLoad() {
  const out = await api("/api/gradebook", {});
  if (!out) return null;
  gbOptions = out;
  const held = out.carrying || [];
  document.getElementById("gb-carrying").textContent =
    held.length ? `${held.length} file${held.length === 1 ? "" : "s"} in hand`
                : "";
  if (held.length) {
    // Carried over from earlier in this visit, so the panel comes back
    // where it was rather than asking for the files again.
    try { gbRead = await api("/api/gradebook/look", {}); gbDrawRead(); }
    catch (err) { gbSay(err.message); }
  }
  return out;
}

/* One card per file: what it is, and where each skill's column came
 * from. Folded, because 29 rows of "which column is this" is
 * reference -- but it is the only place the tool's reasoning shows, so
 * it is one click away and never further. */
function gbDrawRead() {
  const holder = document.getElementById("gb-files-read");
  holder.textContent = "";
  if (!gbRead) { document.getElementById("gb-read").hidden = true; return; }
  document.getElementById("gb-read").hidden = false;

  for (const file of gbRead.files) {
    const box = document.createElement("section");
    box.className = "lmsfile";

    const head = document.createElement("div");
    head.className = "jobline";
    const name = document.createElement("span");
    name.className = "jobstat";
    name.textContent = file.name;
    const facts = document.createElement("span");
    facts.className = "jobsoft";
    const matched = Object.entries(file.matched);
    facts.textContent = `${file.rows} rows \u00b7 `
      + `${matched.length}/${gbRead.slugs.length} skills`
      + (file.section ? ` \u00b7 section ${file.section}` : "");
    head.append(name, facts);
    box.appendChild(head);

    if (Object.keys(file.ambiguous).length) {
      const warn = document.createElement("p");
      warn.className = "warnline";
      warn.textContent = "ambiguous: "
        + Object.entries(file.ambiguous)
            .map(([s, cs]) => `${s} (${cs.join(", ")})`).join("; ");
      box.appendChild(warn);
    }

    // A `makeTable` like every other (DESIGN 26.2).
    const table = document.createElement("table");
    table.className = "lmsmatch";
    const found = matched.map(([slug, f]) => ({ slug, column: f.column,
                                                header: f.header, how: f.how }));
    makeTable({
      key: "lms",
      el: () => table,
      columns: [
        { key: "slug", label: "Skill" },
        { key: "column", label: "Column", cls: "lmscol" },
        { key: "header", label: "Heading", cls: "lmshead" },
        { key: "how", label: "How", cls: "lmshow stretch", resetHere: true },
      ],
      rows: () => found,
    }).render();
    const fold = document.createElement("details");
    const label = document.createElement("summary");
    label.textContent = "Columns";
    fold.append(label, table);
    box.appendChild(fold);
    holder.appendChild(box);
  }
  gbDrawProfile();
}

/* The five facts, in the app's own `.fields`: a two-word label above a
 * field as wide as what it holds, and the explanation in a `title`.
 *
 * An editor for `gradebook.toml`, with the path under it. The file
 * stays the source of truth -- a decision the tool made about a column
 * should be greppable and diffable, not shut inside a web page. */
function gbDrawProfile() {
  const holder = document.getElementById("gb-profile");
  holder.textContent = "";
  document.getElementById("gb-path").textContent = gbOptions.profilePath || "";
  if (!gbRead) return;
  const profile = gbRead.profile || {};
  const first = gbRead.files[0] || { headers: [], otherValues: [] };

  /* **Two groups, because they answer two questions.** Which row is
     which student, then what the marks in it mean. Left as one
     wrapping row, the wrap split `Pass is` from `Non-pass is` -- a
     pair, broken across lines by the width of the student column,
     which is exactly the grouping a form is supposed to hold together.
     Two rows also put the widest field on a line of its own, where it
     cannot push anything around. */
  const group = () => {
    const row = document.createElement("div");
    row.className = "fields";
    holder.appendChild(row);
    return row;
  };
  const who = group();
  const marks = group();

  /* `<label>Words <control></label>`, which is what every other form
     in this app is. The words are the label; `why` is the tooltip. */
  const field = (row, id, words, why, kind) => {
    const wrap = document.createElement("label");
    wrap.title = why;
    wrap.append(document.createTextNode(words + " "));
    const el = document.createElement(kind === "pick" ? "select" : "input");
    el.id = id;
    if (kind !== "pick") el.spellcheck = false;
    if (kind === "pick") el.className = "psel";
    wrap.appendChild(kind === "pick" ? selectArrow(el) : el);
    row.appendChild(wrap);
    return el;
  };
  const fill = (el, values, chosen) => {
    for (const value of values) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value.length > 48
        ? value.slice(0, 45) + "\u2026" : value;
      el.appendChild(option);
    }
    el.value = chosen;
  };

  const student = field(
    who, "gb-f-student", "Student column",
    "The column holding the id this joins the roster on. A Brightspace "
    + "export has OrgDefinedId; a Canvas one has SIS User ID. Not a "
    + "name column.", "pick");
  fill(student, first.headers,
       profile.studentColumn || first.headers[0] || "");

  const matches = field(
    who, "gb-f-matches", "Joins on",
    "Which roster field that column holds. Emails arrive stale from "
    + "other institutions often enough that an id is the safer join.",
    "pick");
  fill(matches, gbOptions.matchChoices || ["sid"], profile.matches || "sid");

  // Typed, not picked: the exact characters are what gets written, and
  // a list of what the file happens to contain cannot offer a mark for
  // a column that is still empty.
  const passed = field(
    marks, "gb-f-passed", "Pass is",
    "The exact cell contents for a pass, written back byte for byte"
    + (profile.passedPoints ? ` \u2014 ${profile.passedPoints}` : ""));
  passed.value = profile.passed || first.guessedPassed || "";

  const notPassed = field(
    marks, "gb-f-not", "Non-pass is",
    "The exact cell contents for a non-pass"
    + (profile.notPassedPoints ? ` \u2014 ${profile.notPassedPoints}` : ""));
  notPassed.value = profile.notPassed || first.guessedNotPassed || "";

  const blank = field(
    marks, "gb-f-blank", "Blank means",
    "Whether an empty cell is counted. Where subtotals count filled "
    + "cells, writing a non-pass into a blank raises that student's "
    + "denominator and lowers their grade.", "pick");
  fill(blank, gbOptions.blankChoices || ["not attempted"],
       profile.blankMeans || first.blankMeans || "not attempted");

  const ignore = field(
    who, "gb-f-ignore", "Skip rows with",
    "Never write to a row holding any of these, anywhere in it. "
    + "Brightspace marks a retired enrolment -DoNotUse. Comma "
    + "separated.");
  ignore.value = (profile.ignoreRows || []).join(", ");
}

async function gbUpload(chosen) {
  if (!chosen || !chosen.length) return;
  gbSay("");
  const files = [];
  for (const file of chosen) {
    const buffer = await file.arrayBuffer();
    let binary = "";
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode.apply(
        null, bytes.subarray(i, i + 0x8000));
    files.push({ name: file.name, data: btoa(binary) });
  }
  document.getElementById("gb-chosen").textContent =
    files.map(f => f.name).join(", ");
  try {
    gbRead = await api("/api/gradebook/read", { files });
    document.getElementById("gb-plan-out").hidden = true;
    gbDrawRead();
    // For the "n files in hand" count and the profile path, from the
    // one call that knows both.
    await gbLoad();
  } catch (err) { gbSay(err.message); }
}

async function gbSaveProfile() {
  const value = (id) => (document.getElementById(id) || {}).value || "";
  const body = {
    name: "lms",
    studentColumn: value("gb-f-student"),
    matches: value("gb-f-matches"),
    passed: value("gb-f-passed"),
    notPassed: value("gb-f-not"),
    blankMeans: value("gb-f-blank"),
    ignoreRows: value("gb-f-ignore").split(",")
      .map(s => s.trim()).filter(Boolean),
  };
  gbSay("");
  try {
    const out = await api("/api/gradebook/save", body);
    toast("Mapping saved");
    gbRead = await api("/api/gradebook/look", {});
    gbDrawRead();
    await gbLoad();
    return out;
  } catch (err) { gbSay(err.message); }
}

/* What would be written, per file and per skill. Counts and column
 * numbers, never a student: this panel is on screen next to somebody
 * else's screen often enough, and the report it is built from is
 * careful never to carry a name. */
async function gbShowPlan() {
  gbSay("");
  const out = document.getElementById("gb-plan-out");
  out.textContent = "";
  let plan;
  try { plan = await api("/api/gradebook/plan", {}); }
  catch (err) { gbSay(err.message); out.hidden = true; return; }
  out.hidden = false;

  const line = (text, cls) => {
    const p = document.createElement("p");
    if (cls) p.className = cls;
    p.textContent = text;
    out.appendChild(p);
  };

  line(`${plan.cells} to write \u00b7 ${plan.alreadyRight} already right`
       + ` \u00b7 ${plan.notWritten} not written`, "lmstotal");

  for (const file of plan.files) {
    if (!file.cells) continue;
    const box = document.createElement("div");
    box.className = "lmsfile";
    const head = document.createElement("div");
    head.className = "jobline";
    const name = document.createElement("span");
    name.className = "jobstat";
    name.textContent = file.name;
    const count = document.createElement("span");
    count.className = "jobsoft";
    count.textContent = `${file.cells} cells`;
    head.append(name, count);
    box.appendChild(head);
    const list = document.createElement("ul");
    list.className = "lmsskills";
    for (const skill of file.bySkill) {
      const item = document.createElement("li");
      // "3 blank, 1 over" -- the second number is the one worth
      // seeing, because it is a cell that already said something.
      item.textContent = `${skill.slug} \u00b7 ${skill.cells}`
        + (skill.over ? ` (${skill.over} over a non-pass)` : "");
      list.appendChild(item);
    }
    box.appendChild(list);
    out.appendChild(box);
  }

  /* The exceptions, one short line each. Rows and columns, never a
     student: this panel is on screen beside other people often
     enough, and the report it is built from is careful never to carry
     a name. */
  if (plan.keptPasses)
    line(`${plan.keptPasses} kept \u2014 a pass is never replaced`, "muted");
  for (const [slug, n] of Object.entries(plan.short || {}))
    line(`${slug} \u00b7 ${n} short of its threshold`, "muted");
  if (plan.rowsIgnored.length)
    line(`${plan.rowsIgnored.length} rows skipped: `
         + plan.rowsIgnored.join(", "), "muted");
  if (plan.rowsUnmatched.length)
    line(`${plan.rowsUnmatched.length} rows matched nobody: `
         + plan.rowsUnmatched.join(", "), "muted");
  if (plan.studentsUnmatched)
    line(`${plan.studentsUnmatched} students have no row`, "muted");
  // Not the skills with no column. A gradebook covering one unit has
  // twenty-seven of them, so the list is a wall *and* the ordinary
  // case -- and the card above already says "2/29 skills", which is
  // the same fact where you are already looking.
  for (const note of plan.notes) line(note, "muted");
  for (const problem of plan.refused) line(problem, "warnline");

  if (plan.cells && !plan.refused.length) {
    const bar = document.createElement("div");
    bar.className = "toolbar";
    const spacer = document.createElement("span");
    spacer.className = "spacer";
    const go = document.createElement("button");
    go.className = "primary";
    go.textContent = "Download";
    go.title = "The same file with those cells filled in, ready to "
      + "import. Nothing is sent anywhere from here.";
    go.onclick = gbWrite;
    bar.append(spacer, go);
    out.appendChild(bar);
  }
}

/* The filled copies, as downloads. Not written into the course: the
 * file is full of names and marks, and the one place it belongs is
 * wherever he keeps the original. */
async function gbWrite() {
  gbSay("");
  let got;
  try { got = await api("/api/gradebook/write", {}); }
  catch (err) { gbSay(err.message); return; }
  for (const file of got.files) {
    const bytes = Uint8Array.from(atob(file.data), c => c.charCodeAt(0));
    const url = URL.createObjectURL(
      new Blob([bytes], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }
  toast(got.cells === 1 ? "1 cell written into 1 file"
                        : `${got.cells} cells written`);

  /* What the audit found, under the plan it came from.
   *
   * Said rather than assumed. The download is only handed over once
   * every cell in it has been checked against the record -- not
   * against the plan, which is the check that cannot fail when the
   * plan is the thing that is wrong -- and a panel that says nothing
   * about that leaves him to take it on trust, which is the position
   * he was in when he asked for outside validation. */
  const out = document.getElementById("gb-plan-out");

  /* What was taken out so the LMS would read the file back.
   *
   * On screen rather than silent: what downloads is narrower than
   * what was dropped in, and a file that quietly loses a dozen
   * columns is alarming to notice later. Brightspace will not accept
   * its own export -- it holds columns it computes for itself, and
   * columns that are not grade items at all, and the import refuses
   * the whole file over them rather than skipping them. */
  for (const file of got.trimmed || []) {
    const line = document.createElement("p");
    line.className = "lmstotal";
    // The kept count, not the dropped one. With an allowlist the
    // dropped list is most of the file and says nothing; what is in
    // the upload is the short, checkable fact.
    line.textContent = `${file.name} · ${file.kept} of `
      + `${file.kept + file.dropped.length} columns kept for the import`;
    out.appendChild(line);
    const fold = document.createElement("details");
    const label = document.createElement("summary");
    label.textContent = "Left out";
    const list = document.createElement("ul");
    list.className = "lmsskills";
    for (const gone of file.dropped) {
      const item = document.createElement("li");
      item.textContent = `${gone.header} — ${gone.why}`;
      list.appendChild(item);
    }
    fold.append(label, list);
    out.appendChild(fold);
  }

  for (const file of got.audit || []) {
    const line = document.createElement("p");
    line.className = "lmstotal";
    line.textContent = `${file.name} · checked: ${file.compared} cells, `
      + `${file.changed} changed, ${file.backed} backed by the record, `
      + `${file.passesHeld} passes untouched, `
      + `${file.linesIdentical} lines byte-identical`;
    out.appendChild(line);
    for (const found of file.findings) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = `${found.kind} · ${found.where}: ${found.says}`;
      out.appendChild(note);
    }
  }
  out.hidden = false;
}

/* Put the panel down: the carried file, what was read from it, the
 * plan, and the file input.
 *
 * **The input is the part that is easy to miss.** A file input keeps
 * its value after a choice, and choosing the same file again fires no
 * `change` event -- so without clearing it, dropping the wrong
 * gradebook and then re-picking the right one from the same dialog
 * silently did nothing.
 *
 * The profile is not touched. It lives in `gradebook.toml` beside the
 * course and is about the course, not about this file; throwing the
 * mapping away because a file was dropped by mistake would be the
 * expensive half of starting over. */
async function gbClear() {
  gbSay("");
  try { await api("/api/gradebook/clear", {}); }
  catch (err) { gbSay(err.message); return; }
  gbRead = null;
  const input = document.getElementById("gb-files");
  if (input) input.value = "";
  for (const id of ["gb-chosen", "gb-carrying"])
    document.getElementById(id).textContent = "";
  const plan = document.getElementById("gb-plan-out");
  plan.textContent = "";
  plan.hidden = true;
  gbDrawRead();          // hides `gb-read`, `gbRead` being null
  toast("Start again by dropping a gradebook");
}

function wireGradebook() {
  const input = document.getElementById("gb-files");
  const drop = document.getElementById("gb-drop");
  if (!input || !drop || drop.dataset.wired) return;
  drop.dataset.wired = "1";

  input.onchange = () => gbUpload(input.files);
  for (const event of ["dragenter", "dragover"])
    drop.addEventListener(event, (e) => {
      e.preventDefault(); drop.classList.add("over");
    });
  for (const event of ["dragleave", "drop"])
    drop.addEventListener(event, () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    gbUpload(e.dataTransfer.files);
  });

  document.getElementById("gb-save").onclick = gbSaveProfile;
  document.getElementById("gb-plan").onclick = gbShowPlan;
  document.getElementById("gb-clear").onclick = gbClear;
}

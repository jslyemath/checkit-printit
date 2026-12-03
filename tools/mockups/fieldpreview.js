/* The email card's fields, shown with what each is filled with now
   (his ask, 2026-12-02: "a list of available mustache variable holders
   ... preview what they are currently set to ... a link to the section
   of the app where they can change that value"). Two layouts:

     A  under the Body: "Preview as" (a run and a student), a table of
        the fields with their values now and where each is changed, then
        the whole email as that student would get it;
     B  beside it: the email on the right as you type, the fields as
        chips above the Body that insert at the cursor and show their
        value on hover.

   The template is the card's own, read from the page. The runs, the
   students and their marks are invented (Demo's names). Nothing here
   is wired: the links and pickers only show where things would go. */
(async () => {
  const view = document.getElementById("view-setup");
  const main = view.parentElement;
  for (const v of main.querySelectorAll(".view")) v.hidden = true;
  const old = document.getElementById("view-mock");
  if (old) old.remove();
  const host = document.createElement("section");
  host.id = "view-mock";
  host.className = "view";
  host.style.cssText = "padding: 20px 28px 60px; max-width: 1180px";
  main.appendChild(host);

  const t = await api("/api/email/template", {});
  const FIELDS = t.fields;
  const printName = document.getElementById("course-professor").value.trim();
  const emailName = document.getElementById("course-email_name").value.trim();
  const instructor = emailName || printName;

  const RUNS = [
    { title: "Checkpoint B", date: "Monday, 11/2",
      marks: { "Nora Alder": [["W1", "Solving linear equations", "Pass"],
                              ["W2", "Rearranging formulas", "Not yet"]],
               "Omar Birch": [["W1", "Solving linear equations", "Pass"],
                              ["W2", "Rearranging formulas", "Pass"]],
               "Priya Cedar": [["W1", "Solving linear equations", "Not yet"]] } },
    { title: "Checkpoint A", date: "Monday, 10/26",
      marks: { "Nora Alder": [["F1", "Order of operations", "Pass"]],
               "Omar Birch": [["F1", "Order of operations", "Not yet"]],
               "Priya Cedar": [["F1", "Order of operations", "Pass"]] } },
  ];
  const PEOPLE = {
    "Nora Alder": { first: "Nora", last: "Alder", pref_first: "Nora", pref_last: "Alder" },
    "Omar Birch": { first: "Omar", last: "Birch", pref_first: "Omar", pref_last: "Birch" },
    "Priya Cedar": { first: "Priya", last: "Cedar", pref_first: "Pri", pref_last: "Cedar" },
  };
  const WHERE = {
    first: "Roster", last: "Roster", pref_first: "Roster", pref_last: "Roster",
    name: "Roster", assessment: "Prior assessments", date: "Prior assessments",
    results: "Progress › Gradebook", instructor: "Instructor (email), above",
  };

  const el = (tag, css, text) => {
    const e = document.createElement(tag);
    if (css) e.style.cssText = css;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const values = (run, who) => {
    const p = PEOPLE[who];
    return { ...p, name: `${p.pref_first} ${p.pref_last}`,
             assessment: run.title, date: run.date,
             results: run.marks[who].map(([s, title, m]) => `${s} ${title}: ${m}`).join("\n"),
             instructor };
  };
  const fill = (text, v) => text.replace(/\{\{\{?\s*([a-z_]+)\s*\}?\}\}/g,
                                         (_, k) => (k in v ? v[k] : `{{${k}}}`));
  const card = (title, note) => {
    const sec = el("section");
    sec.className = "annot";
    const head = el("div"); head.className = "annot-head";
    head.appendChild(el("h3", "", title));
    const body = el("div"); body.className = "annot-body";
    if (note) body.appendChild(el("p", "color: var(--muted); margin: 0 0 12px", note));
    sec.append(head, body);
    host.appendChild(sec);
    return body;
  };
  const select = (options) => {
    const s = el("select");
    s.className = "psel";
    for (const o of options) s.appendChild(el("option", "", o));
    return s;
  };
  const picker = (onChange) => {
    const row = el("div", "display: flex; gap: 8px; align-items: center; margin: 4px 0 12px");
    row.appendChild(el("span", "color: var(--muted); font-size: var(--t-sm)", "Preview as"));
    const run = select(RUNS.map(r => `${r.title}, ${r.date}`));
    const who = select(Object.keys(PEOPLE));
    run.style.width = "220px"; who.style.width = "160px";
    row.append(run, who);
    run.onchange = who.onchange = () => onChange(RUNS[run.selectedIndex], who.value);
    return row;
  };
  const link = (text) => {
    const a = el("a", "color: var(--accent); cursor: pointer; white-space: nowrap", text);
    a.title = "Would open that tab, at that place";
    return a;
  };
  const emailBox = () => {
    const box = el("div", "border: 1px solid var(--line); border-radius: var(--r-md);"
      + " background: var(--surface-1); padding: 12px 14px; font-size: var(--t-md)");
    const subj = el("div", "font-weight: 600; margin-bottom: 8px");
    const body = el("div", "white-space: pre-wrap; color: var(--ink-2); line-height: 1.45");
    box.append(subj, body);
    return { box, show: (v, s = t.subject, b = t.body) => {
      subj.textContent = fill(s, v); body.textContent = fill(b, v); } };
  };

  host.appendChild(el("h2", "margin: 0 0 4px", "Email fields: two layouts"));
  host.appendChild(el("p", "color: var(--muted); margin: 0 0 20px",
    "A mockup. The template is this course's real one; the runs, students and marks are invented."));

  // ---- A: under the Body ------------------------------------------------
  const a = card("A  Under the Body",
    "Subject and Body as now, then this. The table is the list of fields; the email below is the template filled in for the student picked.");
  const tbl = el("table", "border-collapse: collapse; width: 100%; font-size: var(--t-md); margin-bottom: 14px");
  const head = el("tr");
  for (const h of ["Field", "What it is", "Now", "Changed in"]) {
    head.appendChild(el("th", "text-align: left; color: var(--muted); font-weight: 500;"
      + " padding: 6px 10px; border-bottom: 1px solid var(--line)", h));
  }
  tbl.appendChild(head);
  const nowCells = {};
  for (const [name, what] of Object.entries(FIELDS)) {
    const tr = el("tr");
    const f = el("td", "padding: 6px 10px; border-bottom: 1px solid var(--line); white-space: nowrap");
    const code = el("code", "cursor: pointer; color: var(--accent)", `{{${name}}}`);
    code.title = "Click to put it at the cursor";
    f.appendChild(code);
    const now = el("td", "padding: 6px 10px; border-bottom: 1px solid var(--line); white-space: pre-line; color: var(--ink)");
    nowCells[name] = now;
    const where = el("td", "padding: 6px 10px; border-bottom: 1px solid var(--line)");
    where.appendChild(link(WHERE[name] || ""));
    tr.append(f, el("td", "padding: 6px 10px; border-bottom: 1px solid var(--line); color: var(--ink-2);"
      + " white-space: normal; overflow: visible; text-overflow: clip", what), now, where);
    tbl.appendChild(tr);
  }
  const mailA = emailBox();
  const showA = (run, who) => {
    const v = values(run, who);
    for (const [k, td] of Object.entries(nowCells)) td.textContent = v[k];
    mailA.show(v);
  };
  a.append(picker(showA), tbl, el("div", "color: var(--muted); font-size: var(--t-sm); margin: 0 0 6px", "This email, for that student"), mailA.box);
  showA(RUNS[0], "Nora Alder");

  // ---- B: beside -----------------------------------------------------------
  const b = card("B  Beside",
    "The editor on the left, the email as it would go on the right, updating as you type. The fields sit above the Body as chips: click one to insert it, hover for its value and where it is changed.");
  const grid = el("div", "display: grid; grid-template-columns: 1fr 1fr; gap: 20px");
  const left = el("div"), right = el("div");
  const chips = el("div", "display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 8px");
  const mailB = emailBox();
  let current = values(RUNS[0], "Nora Alder");
  for (const name of Object.keys(FIELDS)) {
    const c = el("button", "font: inherit; font-size: var(--t-sm); padding: 2px 8px;"
      + " border: 1px solid var(--line); border-radius: var(--r-pill); background: var(--surface-1);"
      + " color: var(--ink-2); cursor: pointer", name);
    c.type = "button";
    c.onmouseenter = () => { c.title = `${FIELDS[name]}\nNow: ${current[name]}\nChanged in: ${WHERE[name]}`; };
    chips.appendChild(c);
  }
  const subj = el("input"); subj.value = t.subject; subj.style.width = "100%";
  const bodyEd = el("textarea"); bodyEd.value = t.body; bodyEd.rows = 14; bodyEd.style.width = "100%";
  const lab = (text, ctl) => { const l = el("label", "display: block; margin-bottom: 10px"); l.append(text, ctl); return l; };
  left.append(lab("Subject", subj), el("div", "font-size: var(--t-sm); color: var(--muted); margin-bottom: 4px", "Body"), chips, bodyEd);
  const showB = (run, who) => {
    if (run) current = values(run, who);
    mailB.show(current, subj.value, bodyEd.value);
  };
  subj.oninput = bodyEd.oninput = () => showB();
  right.append(picker(showB), mailB.box);
  grid.append(left, right);
  b.appendChild(grid);
  showB(RUNS[0], "Nora Alder");
})();

/* The email card, again (his look, 2026-12-06): "The edit/preview
   switch looks unprofessional. A tabbed container should read as such";
   the preview in the app's own face, not monospace; a date field that
   fans out to its formats on a long press, with a keyboard way to do the
   same; fields that say what they are; and chips that are not ugly.

   Two questions, drawn apart so they can be mixed:

     Tabs    T1 folder tabs on the editor box (GitHub's Write / Preview);
             T2 one bordered card whose header is the tabs, the preview
                taking the card's whole width;
             T3 line tabs over the editor column, the fields beside it.
     Fields  C1 plain words in soft pills, grouped (Student, Assessment,
                You), a faint + for "adds";
             C2 a list: the word, and under it what the invented student
                gets (Alex, 12/6...);
             C3 the tag as it is typed ({{first}}), tinted, with its
                meaning beside it.

   The date's formats open as a menu under the chip or a fan above it
   (a phone keyboard's accents), by holding the chip, clicking its arrow,
   or Down / Alt+Down on the focused chip; arrows move, Enter writes,
   Escape closes. Holding and sliding onto a format and letting go writes
   it too. A plain click writes the standard date.

   Draw it from the Settings tab. It reads the card's real template and
   calls the real preview; nothing is saved. */
(async () => {
  const main = document.getElementById("view-setup").parentElement;
  for (const v of main.querySelectorAll(".view")) v.hidden = true;
  document.getElementById("view-mock")?.remove();
  document.getElementById("mk-style")?.remove();
  const host = document.createElement("section");
  host.id = "view-mock";
  host.className = "view";
  host.style.cssText = "padding: 20px 28px 80px; max-width: 1180px";
  main.appendChild(host);

  const style = document.createElement("style");
  style.id = "mk-style";
  style.textContent = `
  /* ---- tabs, shared --------------------------------------------------- */
  .mk-tabs { display: flex; align-items: flex-end; }
  .mk-tab { font: inherit; font-size: var(--t-md); font-weight: 600;
    color: var(--muted); background: none; border: 0; cursor: pointer;
    height: 34px; padding: 0 var(--s3); }
  .mk-tab:hover { color: var(--ink); }
  .mk-tab[aria-selected="true"] { color: var(--ink); }
  .mk-tab:focus-visible { outline: 2px solid var(--accent); outline-offset: -4px;
    border-radius: var(--r-sm); }

  /* T1: folder tabs. The chosen tab is the box's own top, open into it. */
  .mk-folder > .mk-tabs { position: relative; z-index: 1; margin-bottom: -1px; gap: 2px; }
  .mk-folder .mk-tab { border: 1px solid transparent; border-bottom: 0;
    border-radius: var(--r-md) var(--r-md) 0 0; }
  .mk-folder .mk-tab[aria-selected="true"] { background: var(--surface-1);
    border-color: var(--line); }
  .mk-folder > .mk-panel { border: 1px solid var(--line); background: var(--surface-1);
    border-radius: 0 var(--r-md) var(--r-md) var(--r-md); padding: var(--s3) var(--s4) var(--s4); }

  /* T2 and T3: line tabs, a rule under the row, the chosen one underlined. */
  .mk-line > .mk-tabs { border-bottom: 1px solid var(--line); gap: var(--s4); }
  .mk-line .mk-tab { padding: 0 2px; box-shadow: inset 0 -2px 0 transparent; }
  .mk-line .mk-tab[aria-selected="true"] { box-shadow: inset 0 -2px 0 var(--accent); }
  .mk-line > .mk-panel { padding-top: var(--s3); }
  .mk-boxed { border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-1); }
  .mk-boxed > .mk-tabs { padding: 0 var(--s4); }
  .mk-boxed > .mk-panel { padding: var(--s4); }

  .mk-split { display: grid; grid-template-columns: max-content minmax(0, 1fr);
    gap: var(--s5); align-items: start; }

  /* ---- the preview: the email as it arrives, in the app's face -------- */
  .mk-mail { font-family: var(--font); color: var(--ink); }
  .mk-mailhead { display: grid; grid-template-columns: max-content 1fr; gap: 2px var(--s3);
    margin: 0 0 var(--s3); padding-bottom: var(--s3); border-bottom: 1px solid var(--line);
    font-size: var(--t-md); }
  .mk-mailhead dt { color: var(--muted); }
  .mk-mailhead dd { margin: 0; }
  .mk-mailhead dd.mk-subj { font-weight: 600; }
  .mk-mailbody { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.55;
    font-size: var(--t-base); min-height: 220px; }

  /* ---- the fields ----------------------------------------------------- */
  .mk-fields { display: grid; gap: var(--s3); }
  .mk-lead { font-size: var(--t-sm); color: var(--muted); margin: 0; max-width: 210px; }
  .mk-ghead { font-size: var(--t-sm); font-weight: 600; color: var(--ink-2); margin: 0 0 var(--s1); }
  .mk-chip { font: inherit; cursor: pointer; border: 0; -webkit-user-select: none; user-select: none;
    touch-action: none; }
  .mk-chip:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .mk-chev { display: inline-grid; place-items: center; width: 18px; height: 18px;
    border-radius: var(--r-pill); color: var(--muted); }
  .mk-chev svg { width: 12px; height: 12px; --glyph-size: 12; transform: rotate(180deg); }
  .mk-chev:hover { background: var(--line); color: var(--ink); }
  .mk-chip.mk-held { box-shadow: 0 0 0 2px var(--accent); }

  /* C1: words in soft pills */
  .mk-c1 { width: 210px; }
  .mk-c1 .mk-grp { display: flex; flex-wrap: wrap; gap: 6px; }
  .mk-c1 .mk-chip { display: inline-flex; align-items: center; gap: 4px; height: 28px;
    padding: 0 10px 0 7px; border-radius: var(--r-pill); background: var(--surface-2);
    color: var(--ink-2); font-size: var(--t-md); font-weight: 500; }
  .mk-c1 .mk-chip:hover { background: var(--surface-3); color: var(--ink); }
  .mk-c1 .mk-plus { width: 12px; height: 12px; --glyph-size: 12; color: var(--muted); }
  .mk-c1 .mk-chev { margin-right: -6px; }

  /* C2: a list, the word and what it becomes */
  .mk-c2 { width: 210px; }
  .mk-c2 .mk-grp { display: grid; }
  .mk-c2 .mk-chip { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center;
    column-gap: var(--s2); padding: 5px 8px; margin: 0 -8px; border-radius: var(--r-sm);
    background: none; color: var(--ink); text-align: left; }
  .mk-c2 .mk-chip:hover { background: var(--surface-2); }
  .mk-c2 .mk-lab { font-size: var(--t-md); font-weight: 500; }
  .mk-c2 .mk-ex { grid-column: 1; font-size: var(--t-sm); color: var(--muted);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mk-c2 .mk-chev { grid-column: 2; grid-row: 1 / span 2; }

  /* C3: the tag as typed, tinted, its meaning beside it */
  .mk-c3 { width: 250px; }
  .mk-c3 .mk-grp { display: grid; grid-template-columns: max-content minmax(0, 1fr);
    gap: 5px var(--s2); align-items: center; }
  .mk-c3 .mk-chip { display: inline-flex; align-items: center; gap: 2px; height: 24px;
    padding: 0 7px; border-radius: var(--r-xs); background: var(--accent-soft); color: var(--ink);
    font-family: var(--font-mono); font-size: var(--t-sm); justify-self: start; }
  .mk-c3 .mk-chip:hover { box-shadow: inset 0 0 0 1px var(--accent); }
  .mk-c3 .mk-brace { color: var(--muted); }
  .mk-c3 .mk-what { font-size: var(--t-sm); color: var(--muted); }

  /* ---- the date's formats: a menu, or a fan ---------------------------- */
  .pmenu > button.mk-on { background: var(--surface-2); color: var(--ink); }
  .mk-fan { display: flex; gap: 2px; padding: 4px; border-radius: var(--r-lg); }
  .mk-fan > button { font: inherit; font-size: var(--t-md); font-weight: 500; white-space: nowrap;
    height: 32px; padding: 0 var(--s3); border: 0; border-radius: var(--r-md);
    background: none; color: var(--ink-2); cursor: pointer; }
  .mk-fan > button.mk-on { background: var(--accent); color: var(--accent-ink); }
  .mk-fannote { position: fixed; z-index: 41; font-size: var(--t-sm); color: var(--muted);
    pointer-events: none; }

  .mk-board-note { color: var(--muted); margin: 0 0 var(--s4); max-width: 760px; }
  .mk-controls { display: flex; gap: var(--s5); align-items: center; flex-wrap: wrap;
    margin: 0 0 var(--s5); font-size: var(--t-md); color: var(--ink-2); }
  .mk-controls label { display: inline-flex; gap: var(--s2); align-items: center; }
  .mk-try textarea { width: 100%; }
  .mk-trio { display: flex; flex-wrap: wrap; gap: var(--s5) var(--s6);
    align-items: start; margin-bottom: var(--s4); }
  .mk-optname { font-size: var(--t-sm); font-weight: 600; color: var(--muted); margin: 0 0 var(--s2); }
  `;
  document.head.appendChild(style);

  // ---- what the card has to work with -------------------------------------
  const t = await api("/api/email/template", {});
  const FMT = t.formats || {};
  const instructor = document.getElementById("course-email_name").value.trim()
    || document.getElementById("course-professor").value.trim() || "[your name]";
  const FORMATS = [["", "Standard"], ["short", "Short"], ["long", "Long"],
                   ["full", "Full"], ["day", "Day only"]];
  const GROUPS = [
    ["Student", [["first", "First name", "Alex"], ["last", "Last name", "Rivera"],
                 ["pref_first", "Preferred first", "Alex"], ["pref_last", "Preferred last", "Rivera"],
                 ["name", "Name on paper", "Alex Rivera"]]],
    ["Assessment", [["assmt_title", "Title", "Example Assessment"],
                    ["assmt_date", "Date", FMT[""]],
                    ["results", "Results", "one line per skill"]]],
    ["You", [["instructor", "Your name", instructor]]],
  ];
  const DATED = new Set(t.dated || []);
  const tag = (key, f) => `{{${key}${f ? ":" + f : ""}}}`;

  const state = { chips: "C1", fan: "menu" };
  const redraws = [];            // every chip column, redrawn when a switch changes

  const el = (tagName, cls, text) => {
    const e = document.createElement(tagName);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  // ---- the date's pop-up: one controller for both shapes ------------------
  let open = null;
  function closeFan(refocus) {
    if (!open) return;
    open.node.remove();
    open.note?.remove();
    open.chip.setAttribute("aria-expanded", "false");
    open.chip.classList.remove("mk-held");
    if (refocus) open.chip.focus();
    open = null;
  }
  function showFan(chip, onPick, focusFirst) {
    closeFan();
    const kind = state.fan;
    const node = el("div", "pfloat " + (kind === "menu" ? "pmenu" : "mk-fan"));
    node.setAttribute("role", "menu");
    node.setAttribute("aria-label", "Write the date as");
    if (kind === "menu") node.appendChild(el("div", "pmenu-head", "Write the date as"));
    const items = FORMATS.map(([f, name], i) => {
      const b = el("button", "mk-fanitem");
      b.type = "button";
      b.tabIndex = -1;
      b.setAttribute("role", "menuitem");
      if (kind === "menu") {
        b.append(el("span", "pmenu-text", FMT[f]), el("small", null, name));
      } else {
        b.textContent = FMT[f];
        b.title = name;
      }
      b.onclick = () => { closeFan(true); onPick(f); };
      // Movement, not entering: a menu that opens under a resting mouse
      // must not take the item under it (found by keyboard, 2026-12-06:
      // Down Down Enter wrote Full, because the mouse sat on Long).
      b.onpointermove = () => { if (idx !== i) setIdx(i, false); };
      node.appendChild(b);
      return b;
    });
    document.body.appendChild(node);
    const r = chip.getBoundingClientRect();
    if (kind === "menu") {
      node.style.left = Math.max(12, r.left) + "px";
      node.style.top = (r.bottom + 6) + "px";
    } else {
      const w = node.offsetWidth;
      node.style.left = Math.max(12, Math.min(window.innerWidth - w - 12,
                                              r.left + r.width / 2 - w / 2)) + "px";
      node.style.top = (r.top - node.offsetHeight - 8) + "px";
    }
    chip.setAttribute("aria-expanded", "true");
    let idx = -1;
    function setIdx(i, focus = true) {
      idx = (i + items.length) % items.length;
      items.forEach((b, j) => b.classList.toggle("mk-on", j === idx));
      if (focus) items[idx].focus();
    }
    node.onkeydown = (e) => {
      const next = ["ArrowDown", "ArrowRight"], prev = ["ArrowUp", "ArrowLeft"];
      if (next.includes(e.key)) { e.preventDefault(); setIdx(idx + 1); }
      else if (prev.includes(e.key)) { e.preventDefault(); setIdx(idx - 1); }
      else if (e.key === "Home") { e.preventDefault(); setIdx(0); }
      else if (e.key === "End") { e.preventDefault(); setIdx(items.length - 1); }
      else if (e.key === "Escape") { e.preventDefault(); closeFan(true); }
      else if (e.key === "Tab") closeFan(false);
    };
    open = { node, chip, items };
    if (focusFirst) setIdx(0);
  }
  document.addEventListener("pointerdown", (e) => {
    if (open && !open.node.contains(e.target) && !open.chip.contains(e.target)) closeFan(false);
  }, true);

  // A dated chip: click writes the standard date; hold, the arrow, or
  // Down / Alt+Down opens the formats. Held, sliding onto one and letting
  // go writes it.
  function wireDated(chip, key, insert) {
    chip.setAttribute("aria-haspopup", "menu");
    chip.setAttribute("aria-expanded", "false");
    let timer = null, held = false, swallow = false;
    chip.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest(".mk-chev")) return;
      held = false;
      timer = setTimeout(() => {
        held = true;
        chip.classList.add("mk-held");
        showFan(chip, (f) => insert(tag(key, f)), false);
      }, 450);
    });
    chip.addEventListener("pointerleave", () => { if (!held) clearTimeout(timer); });
    window.addEventListener("pointerup", (e) => {
      clearTimeout(timer);
      if (!held) return;
      held = false;
      swallow = true;                 // the click that follows this release
      setTimeout(() => { swallow = false; }, 0);
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest(".mk-fanitem");
      if (hit) hit.click();
    });
    chip.addEventListener("click", (e) => {
      if (swallow) { swallow = false; return; }
      if (e.target.closest(".mk-chev")) {
        if (open && open.chip === chip) closeFan(false);
        else showFan(chip, (f) => insert(tag(key, f)), e.detail === 0);
        return;
      }
      insert(tag(key, ""));
    });
    chip.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        showFan(chip, (f) => insert(tag(key, f)), true);
      }
    });
    chip.addEventListener("contextmenu", (e) => e.preventDefault());   // a held touch
  }
  const chevron = () => {
    const c = el("span", "mk-chev");
    c.appendChild(icon("chev"));
    c.title = "Other ways to write the date";
    return c;
  };
  const tipFor = (key, word, example) => {
    const what = t.fields[key] || "";
    const more = DATED.has(key) ? "\nHold, click the arrow, or press ↓ for other ways to write it." : "";
    return `${word}: ${what}.\nIn the preview: ${example}.\nWrites ${tag(key, "")}.${more}`;
  };

  // ---- the three ways to draw the fields --------------------------------
  function drawChips(box, style, insert) {
    box.textContent = "";
    box.className = "mk-fields mk-" + style.toLowerCase();
    box.appendChild(el("p", "mk-lead",
      "Click one to add it where you are typing. Each student gets their own."));
    for (const [group, items] of GROUPS) {
      const g = el("div");
      g.appendChild(el("p", "mk-ghead", group));
      const row = el("div", "mk-grp");
      for (const [key, word, example] of items) {
        const chip = el("button", "mk-chip");
        chip.type = "button";
        chip.title = tipFor(key, word, example);
        if (style === "C1") {
          const plus = icon("plus");
          plus.classList.add("mk-plus");
          chip.append(plus, word);
          if (DATED.has(key)) chip.appendChild(chevron());
          row.appendChild(chip);
        } else if (style === "C2") {
          chip.append(el("span", "mk-lab", word), el("span", "mk-ex", example));
          if (DATED.has(key)) chip.appendChild(chevron());
          row.appendChild(chip);
        } else {
          chip.append(el("span", "mk-brace", "{{"), key, el("span", "mk-brace", "}}"));
          if (DATED.has(key)) chip.appendChild(chevron());
          row.append(chip, el("span", "mk-what", word));
        }
        chip.setAttribute("aria-label", `Add ${word}`);
        if (DATED.has(key)) wireDated(chip, key, insert);
        else chip.onclick = () => insert(tag(key, ""));
        // Keep the cursor where it is in the box being typed in.
        chip.addEventListener("mousedown", (e) => e.preventDefault());
      }
      g.appendChild(row);
      box.appendChild(g);
    }
  }
  function chipColumn(insert, fixed) {
    const box = el("div");
    const draw = () => drawChips(box, fixed || state.chips, insert);
    if (!fixed) redraws.push(draw);
    draw();
    return box;
  }

  // ---- the editor, the preview, the tabs ---------------------------------
  function editor() {
    const wrap = el("div", "fields mailfields");
    const subjL = el("label", null, "Subject");
    const subj = el("input");
    subj.type = "text"; subj.spellcheck = false; subj.value = t.subject;
    subjL.appendChild(subj);
    const bodyL = el("label", null, "Body");
    const body = el("textarea");
    body.rows = 11; body.spellcheck = false; body.value = t.body;
    bodyL.appendChild(body);
    wrap.append(subjL, bodyL);
    let last = body;
    subj.addEventListener("focus", () => { last = subj; });
    body.addEventListener("focus", () => { last = body; });
    const insertAt = (text) => {
      last.focus();
      last.setRangeText(text, last.selectionStart, last.selectionEnd, "end");
    };
    return { wrap, subj, body, insertAt };
  }
  async function fillPreview(box, ed) {
    box.textContent = "";
    const out = await api("/api/email/preview", { subject: ed.subj.value, body: ed.body.value });
    if (out.error) { box.appendChild(el("p", "warnline", out.error)); return; }
    const head = el("dl", "mk-mailhead");
    head.append(el("dt", null, "To"), el("dd", null, "Alex Rivera, an invented student"),
                el("dt", null, "Subject"), el("dd", "mk-subj", out.subject));
    box.append(head, el("div", "mk-mailbody", out.body));
  }
  // Tabs as WAI-ARIA has them: a tablist, Left / Right between tabs.
  function tabs(names, onPick) {
    const list = el("div", "mk-tabs");
    list.setAttribute("role", "tablist");
    list.setAttribute("aria-label", "Template or preview");
    const buttons = names.map((name, i) => {
      const b = el("button", "mk-tab", name);
      b.type = "button";
      b.setAttribute("role", "tab");
      b.onclick = () => set(i);
      b.onkeydown = (e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          const j = (i + (e.key === "ArrowRight" ? 1 : -1) + names.length) % names.length;
          set(j); buttons[j].focus();
        }
      };
      list.appendChild(b);
      return b;
    });
    function set(i) {
      buttons.forEach((b, j) => {
        b.setAttribute("aria-selected", String(i === j));
        b.tabIndex = i === j ? 0 : -1;
      });
      onPick(i);
    }
    return { list, set };
  }
  function card(name, note) {
    const sec = el("section", "annot");
    const head = el("div", "annot-head");
    head.style.cssText = "flex-direction: column; align-items: flex-start; gap: 6px";
    head.appendChild(el("h3", null, name));
    if (note) head.appendChild(el("p", "muted", note)).style.cssText = "margin: 0; font-size: var(--t-sm)";
    const body = el("div", "annot-body");
    sec.append(head, body);
    host.appendChild(sec);
    return body;
  }

  // One whole card in one of the three tab layouts.
  function tabbedCard(kind) {
    const ed = editor();
    const mail = el("div", "mk-mail");
    const panel = el("div", "mk-panel");
    panel.setAttribute("role", "tabpanel");
    let tb;
    const insert = (text) => { tb.set(0); ed.insertAt(text); };
    const chips = chipColumn(insert);
    if (kind === "T2") {
      const editPane = el("div", "mk-split");
      editPane.append(chips, ed.wrap);
      tb = tabs(["Template", "Preview"], (i) => {
        panel.textContent = "";
        if (i === 0) panel.appendChild(editPane);
        else { panel.appendChild(mail); fillPreview(mail, ed); }
      });
      const box = el("div", "mk-line mk-boxed");
      box.append(tb.list, panel);
      tb.set(0);
      return box;
    }
    tb = tabs(["Template", "Preview"], (i) => {
      panel.textContent = "";
      if (i === 0) panel.appendChild(ed.wrap);
      else { panel.appendChild(mail); fillPreview(mail, ed); }
    });
    const right = el("div", kind === "T1" ? "mk-folder" : "mk-line");
    right.append(tb.list, panel);
    tb.set(0);
    const split = el("div", "mk-split");
    split.append(chips, right);
    return split;
  }

  // ---- the board -----------------------------------------------------------
  host.appendChild(el("h2", null, "The email card: tabs, fields, the date")).style.margin = "0 0 4px";
  host.appendChild(el("p", "mk-board-note",
    "A mockup on this course's real template; the preview is the real one, in the app's own face. "
    + "Nothing is saved. The two switches change every card below, so any tabs can be tried "
    + "with any fields. On the date: click writes the standard date; hold it, click its arrow, "
    + "or press ↓ for the others (arrows move, Enter writes, Esc closes)."));

  const controls = el("div", "mk-controls");
  const fieldsSw = el("label", null, "Fields");
  const fieldsTrack = el("div");
  fieldsSw.appendChild(fieldsTrack);
  const fanSw = el("label", null, "Date formats open as");
  const fanTrack = el("div");
  fanSw.appendChild(fanTrack);
  controls.append(fieldsSw, fanSw);
  host.appendChild(controls);
  makeTrack({ el: fieldsTrack, size: "tight", label: "Fields", value: state.chips,
    choices: ["C1", "C2", "C3"].map((v) => ({ value: v, text: v })),
    onPick: (v) => { state.chips = v; setTrack(fieldsTrack, v); closeFan(); redraws.forEach((d) => d()); } });
  makeTrack({ el: fanTrack, size: "tight", label: "Date formats open as", value: state.fan,
    choices: [{ value: "menu", text: "Menu below" }, { value: "fan", text: "Fan above" }],
    onPick: (v) => { state.fan = v; setTrack(fanTrack, v); closeFan(); } });

  card("T1  Folder tabs",
    "The tabs are the top of the editor's box; the chosen one opens into it, as GitHub's Write and Preview do.")
    .appendChild(tabbedCard("T1"));
  card("T2  One card, tabs on top",
    "The whole card is one box, its header the tabs. Preview has the card's full width: the fields are for writing, so they leave with the template.")
    .appendChild(tabbedCard("T2"));
  card("T3  Line tabs",
    "Tabs underlined over the editor only; no box. The fields stay beside both, and a field clicked on Preview goes back to Template.")
    .appendChild(tabbedCard("T3"));

  // The three field designs side by side, into one shared box.
  const fieldsCard = card("C1, C2, C3  The fields, side by side",
    "Each column writes into the box underneath. The date is in every one.");
  const trio = el("div", "mk-trio");
  const tryEd = editor();
  tryEd.body.rows = 5;
  tryEd.body.value = "";
  tryEd.body.placeholder = "Click fields to try them here.";
  const tryIt = (text) => tryEd.insertAt(text);
  for (const [v, name] of [["C1", "C1  Words in pills"], ["C2", "C2  Word and example"],
                           ["C3", "C3  The tag as typed"]]) {
    const col = el("div");
    col.appendChild(el("p", "mk-optname", name));
    col.appendChild(chipColumn(tryIt, v));
    trio.appendChild(col);
  }
  const tryBox = el("div", "mk-try");
  tryBox.appendChild(tryEd.body);
  fieldsCard.append(trio, tryBox);
})();

/* Headings without capitals (2026-12-06).
 *
 * His words: the all-caps headings "really go against my professional
 * but welcoming vibe". Every heading in the app that is set in
 * capitals is one of four rules in style.css:
 *
 *   table.dtable thead th   (and plain `th`)  12px 600, CAPS, .04em, muted
 *   .plabel   the settings headings on Print   11px 700, CAPS, .07em, muted
 *   .pmenu-head  a heading inside a menu       11px 700, CAPS, .07em, muted
 *   .rematch-band, .fcard .fkind              11px, CAPS, .04em, muted
 *
 * plus `.secband-name`, which is not in capitals but is letter-spaced.
 *
 * Each option below is the same set of overrides, scoped to one column
 * of the board, so every column is the app's own pieces under the app's
 * own stylesheet with only the heading rules changed.
 *
 * Draw it from the Roster tab (it clones the Roster's table), then:
 *
 *   headBoard()        draw the board over the page
 *   headBoard(false)   take it away
 *   headTry("C")       apply one option to the whole app, every tab
 *   headTry(false)     back to the capitals
 *
 * Nothing is saved.
 */
(() => {
  // [key, name, one line, CSS body for each of the four rules]
  //   th:   a table's column heading
  //   lab:  a settings heading (.plabel) and a menu heading (.pmenu-head)
  //   band: a section band's name
  //   row:  extra rule for the heading row as a whole (may be "")
  const OPTIONS = [
    ["Now", "Now", "Capitals, letter-spaced, grey.",
      { th: "", lab: "", band: "", row: "" }],
    ["A", "Darker", "Ordinary capitals, semibold, a step lighter than body text. GitHub, Stripe.",
      { th: "text-transform:none; letter-spacing:0; font-size:13px; font-weight:600; color:var(--ink-2);",
        lab: "text-transform:none; letter-spacing:0; font-size:13px; font-weight:600; color:var(--ink-2);",
        band: "letter-spacing:0;", row: "" }],
    // His ask (2026-12-06): A, each heading at the larger of A's and E's
    // sizes -- columns 13 from A, settings and menus 14 from E.
    ["A2", "Darker, larger", "A, with settings and menu headings at 14px as in E.",
      { th: "text-transform:none; letter-spacing:0; font-size:13px; font-weight:600; color:var(--ink-2);",
        lab: "text-transform:none; letter-spacing:0; font-size:14px; font-weight:600; color:var(--ink-2);",
        band: "letter-spacing:0;", row: "" }],
    ["B", "Quiet", "Ordinary capitals, medium weight, grey. Linear, Notion.",
      { th: "text-transform:none; letter-spacing:0; font-size:13px; font-weight:500; color:var(--muted);",
        lab: "text-transform:none; letter-spacing:0; font-size:13px; font-weight:500; color:var(--muted);",
        band: "letter-spacing:0;", row: "" }],
    ["C", "Green", "Semibold in a soft tint of the app's green.",
      { th: "text-transform:none; letter-spacing:0; font-size:13px; font-weight:600; color:var(--mock-tint);",
        lab: "text-transform:none; letter-spacing:0; font-size:13px; font-weight:600; color:var(--mock-tint);",
        band: "letter-spacing:0;", row: "" }],
    ["D", "Ruled", "Semibold, no grey fill; a green line under the heading row.",
      { th: "text-transform:none; letter-spacing:0; font-size:13px; font-weight:600; color:var(--ink-2); background:var(--panel); border-bottom:2px solid var(--accent-soft);",
        lab: "text-transform:none; letter-spacing:0; font-size:13px; font-weight:600; color:var(--ink-2); padding-bottom:4px; border-bottom:1px solid var(--line);",
        band: "letter-spacing:0;", row: "" }],
    ["E", "Two sizes", "Settings and menu headings larger and white; column headings small and grey.",
      { th: "text-transform:none; letter-spacing:0; font-size:12px; font-weight:500; color:var(--muted);",
        lab: "text-transform:none; letter-spacing:0; font-size:14px; font-weight:600; color:var(--ink);",
        band: "letter-spacing:0;", row: "" }],
    ["F", "Tinted", "Semibold, white, on a faint green heading row.",
      { th: "text-transform:none; letter-spacing:0; font-size:13px; font-weight:600; color:var(--ink); background:var(--mock-rowtint);",
        lab: "text-transform:none; letter-spacing:0; font-size:13px; font-weight:600; color:var(--ink);",
        band: "letter-spacing:0;", row: "" }],
  ];

  const TOKENS = `
    :root { --mock-tint: oklch(0.840 0.070 165);
            --mock-rowtint: oklch(0.330 0.035 165); }`;
  // Written out, not color-mix(in oklch, ...): mixing the green (hue
  // 165) with the greys (hue 260) in oklch lands on a blue, 193.

  // The selectors each option overrides, with a scope in front.
  function rules(scope, o) {
    const s = scope ? scope + " " : "";
    const th = `${s}table.dtable thead th, ${s}th`;
    const lab = `${s}.plabel, ${s}.pmenu-head, ${s}.rematch-band, ${s}.fcard .fkind`;
    return [
      o.th && `${th} { ${o.th} }`,
      o.lab && `${lab} { ${o.lab} }`,
      o.band && `${s}.secband-name { ${o.band} }`,
      o.row && `${s}table.dtable thead tr { ${o.row} }`,
    ].filter(Boolean).join("\n");
  }

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const inert = (node) => {
    for (const b of node.querySelectorAll("button, select, input")) {
      b.onclick = (e) => e.preventDefault();
      b.tabIndex = -1;
    }
    return node;
  };

  /* ---- the pieces ---------------------------------------------------- */

  // The Roster's table: Last, First, Section, SID; the first band and
  // two of its rows.
  function table() {
    const src = document.querySelector("#roster table.dtable")
      || document.querySelector("table.dtable");
    if (!src) throw new Error("Draw this from the Roster tab: it clones the Roster's table.");
    const t = inert(src.cloneNode(true));
    // A clone carries an input's attribute, not what is typed in it.
    const from = src.querySelectorAll("input");
    t.querySelectorAll("input").forEach((inp, i) => { inp.value = from[i].value; });
    const keep = [0, 1, 4, 6];
    for (const tr of t.querySelectorAll("tr")) {
      if (tr.classList.contains("secband")) {
        tr.firstElementChild.colSpan = keep.length;
        continue;
      }
      [...tr.children].forEach((c, i) => { if (!keep.includes(i)) c.remove(); });
    }
    t.querySelector("colgroup")?.remove();
    const body = t.querySelector("tbody");
    const rows = [...body.children];
    rows.slice(3).forEach((r) => r.remove());
    for (const c of t.querySelectorAll("th, td")) c.style.width = "";
    // The Roster's own table is fixed at 820px; this one fits its box.
    t.style.minWidth = "0";
    t.style.width = "100%";
    const box = el("div", "scroller");
    box.style.cssText = "overflow:hidden; max-height:none;";
    box.appendChild(t);
    return box;
  }

  function settings() {
    const g = el("div", "pgroup");
    g.append(el("div", "plabel", "Versions"));
    g.append(el("div", "mockbody", "Two, A and B."));
    g.append(el("div", "plabel", "Open after a build"));
    g.append(el("div", "mockbody", "Papers and keys."));
    return g;
  }

  function menu() {
    const m = el("div", "pmenu mockmenu");
    m.append(el("div", "pmenu-head", "Last build"));
    m.append(el("button", "", "Papers"), el("button", "", "Keys"));
    m.append(el("div", "pmenu-line"));
    m.append(el("button", "", "Save as draft"));
    return inert(m);
  }

  /* ---- the board ----------------------------------------------------- */

  const STYLE_ID = "mock-headings";
  const TRY_ID = "mock-headings-try";

  function headBoard(on = true) {
    document.getElementById("mockboard")?.remove();
    document.getElementById(STYLE_ID)?.remove();
    if (!on) return;
    const css = [TOKENS, `
      #mockboard { position: fixed; inset: 0; z-index: 9999; overflow: auto;
                   background: var(--bg); padding: 16px; display: grid;
                   gap: 12px; align-content: start; }
      /* One option per row, so the options compare top to bottom:
         settings | table | menu. */
      #mockboard .mockcol { display: grid; gap: 6px 18px; align-items: start;
                            grid-template-columns: 190px minmax(0, 1fr) 170px;
                            border: 1px solid var(--line); border-radius: var(--r-md);
                            background: var(--panel); padding: 12px 14px; }
      #mockboard .mockhead { grid-column: 1 / -1; display: flex; gap: 10px;
                             align-items: baseline; }
      #mockboard .pgroup { gap: 4px; }
      #mockboard .mocktitle { font-size: 15px; font-weight: 700; color: var(--ink); }
      #mockboard .mocktitle b { color: var(--accent); margin-right: 6px; }
      #mockboard .mocknote { font-size: 12px; color: var(--muted); }
      #mockboard .mockbody { font-size: 13px; color: var(--ink); }
      #mockboard .mockmenu { border: 1px solid var(--line); border-radius: var(--r-md);
                             background: var(--bg); min-width: 0; max-height: none; }
    `].concat(OPTIONS.map(([k, , , o]) => rules(`#mockboard .mock-${k}`, o))).join("\n");
    const st = el("style");
    st.id = STYLE_ID;
    st.textContent = css;
    document.head.appendChild(st);

    const board = el("div");
    board.id = "mockboard";
    for (const [k, name, note] of OPTIONS) {
      const col = el("div", `mockcol mock-${k}`);
      const title = el("div", "mocktitle");
      if (k !== "Now") title.append(el("b", "", k));
      title.append(name);
      const head = el("div", "mockhead");
      head.append(title, el("div", "mocknote", note));
      col.append(head, settings(), table(), menu());
      board.append(col);
    }
    document.body.appendChild(board);
  }

  function headTry(key) {
    document.getElementById(TRY_ID)?.remove();
    if (!key) return;
    const o = OPTIONS.find(([k]) => k === key);
    if (!o) throw new Error(`No option ${key}: ${OPTIONS.map(([k]) => k).join(", ")}.`);
    const st = el("style");
    st.id = TRY_ID;
    st.textContent = TOKENS + "\n" + rules("", o[3]).replace(/;/g, " !important;");
    document.head.appendChild(st);
  }

  window.headBoard = headBoard;
  window.headTry = headTry;
})();

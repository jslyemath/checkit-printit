/* DESIGN 37, third round (2026-12-05): the soft accent, Build's fill,
 * and where the built files go -- everything on one board.
 *
 * His words: the muted colour "just looks like a mistake", on the Scans
 * fill and on selected options like ID. Measured in dark mode, the soft
 * accent is #1D3D30 at 1.32:1 against the panel, fainter than a border
 * line (1.58:1). Four candidates are drawn side by side in every place
 * the soft accent is used, by setting `--accent-soft` on each column:
 * the app's own rules then draw them, so nothing here restyles a piece.
 *
 * Open the Print tab on a course with a few rows and two versions,
 * load this file (see README), then:
 *
 *   softBoard()        draw the board over the page
 *   softBoard(false)   take it away
 *
 * Hover and focus states are shown by copying the stylesheet's own
 * `:hover` rules that use the soft accent onto a `.mockhover` class, so
 * the hovered look is the rule as written, not a guess at it.
 *
 * Nothing is saved, and the drawn buttons do nothing.
 */
(() => {
  const COLORS = [
    ["Now", "oklch(0.330 0.045 165)", "#1D3D30", "1.32:1"],
    ["A", "oklch(0.380 0.075 165)", "#0B4F38", "1.64:1"],
    ["Halfway", "oklch(0.400 0.0825 165)", "#04553C", "1.79:1"],
    ["B", "oklch(0.420 0.090 165)", "#005C41", "1.96:1"],
  ];
  //: The one his picks are drawn in (2026-12-05).
  const HALFWAY = COLORS[2][1];
  const $ = (sel, root = document) => root.querySelector(sel);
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
  const clone = (node) => inert(node.cloneNode(true));

  /* ---- the pieces, each drawn by the app's own rules ---------------- */

  function rail() {
    const nav = clone($(".navrail"));
    const keep = new Set(["Update form", "Print job", "Prior assessments"]);
    for (const b of [...nav.querySelectorAll("button")]) {
      const name = b.getAttribute("aria-label") || b.textContent.trim();
      if (!keep.has(name)) b.remove();
      else if (name === "Print job") b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
    // Only the part that holds the three tabs: not the course name, not
    // the settings at the foot.
    for (const child of [...nav.children]) {
      if (!child.querySelector("button")) child.remove();
    }
    const box = el("div", "mockrail");
    box.appendChild(nav);
    return box;
  }

  function toggles() {
    const group = clone($("button.ptoggle").parentElement);
    for (const b of [...group.querySelectorAll("button.ptoggle")].slice(3)) b.remove();
    return group;
  }

  function noChoiceTiles() {
    const tiles = clone($(".ptiles.pnoans"));
    const all = [...tiles.querySelectorAll("button.ptile")];
    all.slice(6).forEach((b) => b.remove());
    all[1].setAttribute("aria-pressed", "true");
    all[3].setAttribute("aria-pressed", "true");
    return tiles;
  }

  function chips() {
    const real = $(".pchip");
    const row = el("span", "mockrow");
    const every = real.cloneNode(true);
    const def = real.cloneNode(true);
    def.className = "pchip pk-def";
    def.textContent = "W3";
    row.append(def, every);
    return row;
  }

  function versions() {
    const real = $(".pver");
    const row = el("span", "mockrow");
    const moved = clone(real);
    moved.classList.add("pmoved");
    $("select", moved).value = "B";
    row.append(moved, clone(real));
    return row;
  }

  function dropzone(kind, ink) {
    const z = clone($(".dropzone"));
    z.removeAttribute("id");
    z.classList.add(kind);
    if (kind === "reading") {
      // What `scanState` writes mid-read: the two numbers, no more.
      z.style.setProperty("--read", "0.43");
      $(".dropzone-say", z).textContent = "17 / 40";
      // The muted grey is 3.30:1 on the halfway fill; the main text
      // colour is 7.74:1. Drawn both ways.
      if (ink) z.style.color = "var(--ink)";
    }
    const box = el("div", "mockdrop");
    box.appendChild(z);
    return box;
  }

  function justIn() {
    const row = el("span", "mockrow");
    const table = el("table");
    table.id = "progress-grid";
    const td = el("td", "tone-justin");
    td.appendChild(legendMark(null, "pass", "justin").cloneNode(true));
    td.querySelector(".legend-mark")?.classList.remove("legend-mark");
    table.appendChild(el("tbody")).appendChild(el("tr")).appendChild(td);
    row.append(table, legendMark(null, "pass", "justin"), el("span", "mocknote", "just in"));
    return row;
  }

  function iconHover() {
    const row = el("span", "mockrow");
    const hovered = clone($("#view-print button.iconbtn"));
    hovered.classList.add("mockhover");
    row.append(hovered, el("span", "mocknote", "hovered"));
    return row;
  }

  function rematchHover() {
    const wrap = el("span", "matched-name unowned");
    const b = el("button", "iconbtn rematch needed mockhover");
    b.type = "button";
    b.appendChild(icon("rematch"));
    wrap.appendChild(b);
    const row = el("span", "mockrow");
    row.append(wrap, el("span", "mocknote", "hovered"));
    return row;
  }

  /* ---- Build, while it builds ---------------------------------------- */

  function bar() {
    // The real bar, so its own rules place and colour what is in it.
    const b = clone($("#print-bar"));
    b.hidden = false;
    b.classList.add("mockbar");
    // As it is once a build has gone through: nothing blocking it, and
    // nothing unsaved -- so no outline, no dot, no Discard.
    for (const n of b.querySelectorAll(".pblocked")) n.classList.remove("pblocked");
    b.querySelector(".pbadge")?.remove();
    b.querySelector(".dirty")?.remove();
    b.querySelector("#print-revert")?.remove();
    return b;
  }

  function buildLabel(button, words) {
    button.textContent = "";
    const label = el("span", "mocklabel");
    label.append(icon("pdf"), el("span", "", words));
    button.appendChild(label);
  }

  function building(part, words, edge) {
    const b = bar();
    for (const n of [...b.children]) if (!n.classList.contains("psplit")) n.remove();
    const build = $(".pbuild", b);
    build.classList.add("mockbuild");
    if (edge) build.classList.add("mockedge");
    build.style.setProperty("--mockread", String(part));
    buildLabel(build, words);
    $(".pchev", b).classList.add("mockbuild");
    return b;
  }

  /* ---- where the files go -------------------------------------------- */

  function menu(items) {
    const m = el("div", "pfloat pmenu mockmenu");
    m.setAttribute("role", "menu");
    for (const it of items) {
      if (it.line) { m.appendChild(el("div", "mockline")); continue; }
      const b = el("button");
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.appendChild(icon(it.icon));
      b.append(el("span", "pmenu-text", it.text));
      m.appendChild(b);
    }
    return inert(m);
  }

  function plainBuild(b) {
    buildLabel($(".pbuild", b), "Build PDF");
    return b;
  }

  const FILES = ["papers", "keys"];

  const PLACES = {
    // The App Store's Get, filling, then Open: Build becomes the files.
    becomesLoud() {
      const b = bar();
      const split = $(".psplit", b);
      const [build, chev] = [$(".pbuild", b), $(".pchev", b)];
      buildLabel(build, "Students");
      const keys = build.cloneNode(true);
      keys.classList.add("mockmid");
      buildLabel(keys, "Keys");
      split.insertBefore(keys, chev);
      return b;
    },
    becomesQuiet() {
      const b = bar();
      const split = $(".psplit", b);
      $(".pbuild", b).remove();
      $(".pchev", b).classList.add("mockquietchev");
      split.prepend(inert(fileButtons("mock", FILES)));
      return b;
    },
    becomesMenu() {
      const b = PLACES.becomesLoud();
      const wrap = el("div", "mockwithmenu");
      wrap.append(b, menu([{ icon: "pdf", text: "Build again" },
                           { line: true },
                           { icon: "draft", text: "Save as draft" }]));
      return wrap;
    },
    split() {
      const b = plainBuild(bar());
      const wrap = el("div", "mockwithmenu");
      wrap.append(b, menu([{ icon: "pdf", text: "Students" },
                           { icon: "pdf", text: "Keys" },
                           { icon: "folder", text: "Folder" },
                           { line: true },
                           { icon: "draft", text: "Save as draft" }]));
      return wrap;
    },
    beside() {
      const b = plainBuild(bar());
      const s = el("span", "mockfiles");
      s.appendChild(inert(fileButtons("mock", FILES)));
      $(".psplit", b).before(s);
      return b;
    },
  };

  /* ---- the board ----------------------------------------------------- */

  const SOFT = [
    ["Side rail: the tab you are on", rail],
    ["Print: Include, pressed", toggles],
    ["Print: No-choice default, pressed", noChoiceTiles],
    ["Print: the default's chip (beside an everyone chip)", chips],
    ["Print: a version moved by hand (beside one not moved)", versions],
    ["Scans: a file dragged over the box", () => dropzone("over")],
    ["Scans: the box filling as it reads (words grey, as now)", () => dropzone("reading")],
    ["Scans: the same, words in the main text colour", () => dropzone("reading", true)],
    ["Progress: just in", justIn],
    ["Any icon button, hovered", iconHover],
    ["Scans: re-match on a paper with no name, hovered", rematchHover],
  ];
  const BUILD = [
    ["Before the first paper (LaTeX loading, about 5s)", () => building(0, "Building", false)],
    ["43%, with the number, no leading edge (his pick)", () => building(0.43, "43%", false)],
    ["80%, the same", () => building(0.80, "80%", false)],
  ];
  const WHERE = [
    ["Build becomes the files (his pick)", PLACES.becomesLoud],
    ["The same, its menu open: Build again lives there", PLACES.becomesMenu],
  ];

  function grid(title, rows) {
    const sec = el("section", "mocksec");
    sec.appendChild(el("h2", "", title));
    const g = el("div", "mockgrid");
    g.appendChild(el("div"));
    for (const [name, , hex, contrast] of COLORS) {
      const h = el("div", "mockhead");
      h.append(el("b", "", name), el("span", "", ` ${hex} · ${contrast}`));
      g.appendChild(h);
    }
    for (const [label, make] of rows) {
      g.appendChild(el("div", "mocklabeltext", label));
      for (const [, value] of COLORS) {
        const cell = el("div", "mockcell");
        cell.style.setProperty("--accent-soft", value);
        cell.appendChild(make());
        g.appendChild(cell);
      }
    }
    sec.appendChild(g);
    return sec;
  }

  function list(title, rows) {
    const sec = el("section", "mocksec");
    sec.appendChild(el("h2", "", title));
    for (const [label, make] of rows) {
      const row = el("div", "mockplace");
      row.style.setProperty("--accent-soft", HALFWAY);
      row.append(el("div", "mocklabeltext", label), make());
      sec.appendChild(row);
    }
    return sec;
  }

  function hoverRules() {
    const out = [];
    for (const sheet of document.styleSheets) {
      let rules;
      try { rules = sheet.cssRules; } catch { continue; }
      for (const r of rules) {
        if (r.selectorText && r.selectorText.includes(":hover")
            && r.style.cssText.includes("accent-soft")) {
          const sel = r.selectorText.split(",").filter((s) => s.includes(":hover"))
            .map((s) => ".mockboard " + s.trim().replace(/:hover/g, ".mockhover"));
          out.push(`${sel.join(", ")} { ${r.style.cssText} }`);
        }
      }
    }
    return out.join("\n");
  }

  const style = el("style", "mockstyle");
  style.textContent = `
    .mockboard { position: fixed; inset: 0 0 0 var(--mockleft, 0px); z-index: 60;
      overflow: auto; background: var(--bg); padding: 20px 28px 60px;
      color: var(--ink); }
    .mockboard h2 { font-size: var(--t-lg, 15px); margin: 18px 0 10px; }
    .mocksec { margin-bottom: 26px; }
    .mockgrid { display: grid; grid-template-columns: 200px repeat(4, minmax(0, 1fr));
      gap: 10px 14px; align-items: center; }
    .mockhead { font-size: var(--t-md, 13px); color: var(--muted); }
    .mockhead b { color: var(--ink); }
    .mocklabeltext { font-size: var(--t-md, 13px); color: var(--muted); }
    .mockcell { background: var(--panel); border: 1px solid var(--line);
      border-radius: 10px; padding: 10px; min-height: 44px; display: flex;
      align-items: center; overflow: hidden; }
    .mockrow { display: inline-flex; align-items: center; gap: 10px; }
    .mocknote { font-size: var(--t-sm, 12px); color: var(--muted); }
    .mockrail { width: 100%; }
    .mockrail .navrail { position: static !important; width: 100% !important;
      height: auto !important; min-height: 0 !important; padding: 0 !important;
      border: 0 !important; background: transparent !important; }
    .mockdrop { width: 100%; }
    .mockdrop .dropzone { width: 100%; }
    .mockboard #progress-grid { border-collapse: collapse; }
    .mockboard #progress-grid td { width: 40px; height: 30px; text-align: center;
      border: 1px solid var(--line); }

    .mockboard .savebar { position: static !important; inset: auto !important;
      width: auto !important; margin: 0 !important; box-shadow: none !important; }
    .mockcell .savebar { padding: 0; background: transparent; border: 0; }
    .mockplace { display: grid; grid-template-columns: 240px 1fr; gap: 14px;
      align-items: end; padding: 14px 0; border-top: 1px solid var(--line); }
    .mockplace .savebar { flex-wrap: nowrap !important; }
    .mockplace .savebar { border: 1px solid var(--line); border-radius: 10px; }
    .mockwithmenu { position: relative; padding-top: 150px; }
    .mockmenu { position: absolute !important; right: 6px; top: 0;
      left: auto !important; bottom: auto !important; display: block; }
    .mockline { height: 1px; background: var(--line); margin: 4px 6px; }

    /* Build while it builds: the Scans box's look -- its grey, its
       line, its soft fill under the words, which stay the ink colour. */
    .mockboard button.pbuild.mockbuild, .mockboard button.pchev.mockbuild {
      background: var(--surface-2) !important; border-color: var(--line) !important;
      color: var(--ink) !important; box-shadow: none !important; }
    .mockboard button.pbuild.mockbuild { position: relative; overflow: hidden;
      justify-content: center; min-width: 132px; }
    .mockboard button.pbuild.mockbuild::before { content: ""; position: absolute;
      inset: 0 auto 0 0; width: calc(var(--mockread) * 100%);
      background: var(--accent-soft); }
    .mockboard button.pbuild.mockedge::before {
      box-shadow: inset -2px 0 0 var(--accent); }
    .mocklabel { position: relative; display: inline-flex; align-items: center;
      gap: 6px; font-variant-numeric: tabular-nums; }
    .mocklabel svg { width: 16px; height: 16px; --glyph-size: 16; }

    /* Where the files go. */
    .mockboard .psplit .mockmid { border-radius: 0 !important;
      border-left: 1px solid color-mix(in srgb, var(--accent-ink) 25%, transparent) !important; }
    .mockboard .pchev.mockquietchev { background: var(--surface-1) !important;
      color: var(--ink) !important; border: 1px solid var(--line) !important;
      box-shadow: none !important; }
    .mockfiles { display: inline-flex; align-items: center; margin-right: 10px; }

    ${hoverRules()}
  `;

  window.softBoard = (on = true) => {
    document.querySelector(".mockboard")?.remove();
    document.querySelector(".mockstyle")?.remove();
    if (!on) return;
    document.head.appendChild(style);
    const board = el("div", "mockboard");
    const rail = $(".navrail")?.closest("aside, nav, .rail") || $(".navrail");
    board.style.setProperty("--mockleft", (rail?.getBoundingClientRect().right || 0) + "px");
    board.append(
      grid("The soft green, everywhere it is used (dark mode)", SOFT),
      grid("Build while it builds: soft fill, no gradient", BUILD),
      list("Where the files go, once it is built", WHERE));
    document.body.appendChild(board);
  };
})();

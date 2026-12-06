/* DESIGN 37.3 and 37.4: what Build shows while it builds, and where the
 * built result goes. Second round (2026-12-03), after his look at the
 * first: the bar fill was drawn badly, and the result sat far from
 * Build, with a cross, while Open and Reset stayed in the header.
 *
 * Drawn onto the real Print tab rather than replacing it. Open the Print
 * tab, load this file (see README), then one of:
 *
 *   printMock("soft", n)    Build as the Scans box: its soft fill
 *   printMock("bright", n)  Build filling with its own bright green
 *        n = 0  before page 1: drawing papers, LaTeX loading (~2s)
 *        n = 1  first pass: pages counted, the total not known yet
 *        n = 2  second pass: of the total, which the first pass gave
 *   printMock("filesA")     after: the files beside Build, nothing else
 *   printMock("filesB")     after: the same, with Open and Reset moved
 *                           down to the bar's left, out of the header
 *   printMock("failed")     a build that failed: Build in the warning
 *                           colour, the reason above it
 *   printMock("")           the tab as it is
 *
 * Nothing is saved, and the drawn buttons do nothing. Invented numbers:
 * 96 pages.
 */
(() => {
  const OUT = { run: "mock", files: ["papers", "keys"] };
  const $ = (id) => document.getElementById(id);
  const make = (tag, cls, text) => {
    const el = document.createElement(tag);
    el.className = "mock" + (cls ? " " + cls : "");
    if (text) el.textContent = text;
    return el;
  };
  const inert = (el) => {
    for (const b of el.querySelectorAll("button")) b.onclick = (e) => e.preventDefault();
    return el;
  };
  // What `reset` puts back: the header's Open and Reset, by their places.
  const head = () => document.querySelector("#view-print .phead");

  function reset() {
    // Open and Reset back to the header first: the wrapper "filesB" put
    // them in is a `.mock`, and removing it would take them with it.
    const open = $("p-open"), undo = $("print-reset");
    if (open.parentElement !== head()) head().append(open, undo);
    for (const el of document.querySelectorAll(".mock")) el.remove();
    const b = $("p-build");
    b.classList.remove("mockbuild", "mocksoft", "mockbright", "mockfailed");
    b.style.removeProperty("width");
    b.style.removeProperty("--mockread");
    $("p-buildmore").classList.remove("mockbuild", "mockfailed");
    renderPrint();
  }

  /* Build, mid-build. The same box, the same width: only what is in it
     changes. `n` picks the stage. */
  function building(kind, n) {
    const b = $("p-build");
    b.style.width = b.getBoundingClientRect().width + "px";
    b.classList.add("mockbuild", kind === "soft" ? "mocksoft" : "mockbright");
    $("p-buildmore").classList.add("mockbuild");
    const words = ["Building", "37", "37 / 96"][n];
    const part = [0, 0, 37 / 96][n];
    b.style.setProperty("--mockread", String(part));
    b.textContent = "";
    // Two copies of the words: the plain one, and one in the bright
    // fill's own ink, cut to the fill, so the words read on both.
    const plain = make("span", "mocklabel");
    plain.append(icon("pdf"), make("span", "", words));
    const over = plain.cloneNode(true);
    over.classList.add("mockover");
    b.append(plain, over);
    if (n < 2) b.classList.add("mocksweep");
    else b.classList.remove("mocksweep");
  }

  /* The files, against Build, where he was looking when it finished. No
     "Built", no time, no cross: they go when the job changes, as Build's
     own outline does once its title and date are taken (DESIGN 36). */
  function files() {
    const s = make("span", "mockfiles");
    s.append(inert(fileButtons(OUT.run, OUT.files)));
    $("print-bar").querySelector(".psplit").before(s);
    // Discard sits between them when there are unsaved changes; after a
    // build there are none, so they touch.
  }

  const OPTIONS = {
    soft: (n) => building("soft", n || 0),
    bright: (n) => building("bright", n || 0),
    filesA: files,
    filesB() {
      files();
      const tally = $("p-tally");
      const left = make("span", "mockleft");
      tally.before(left);
      left.append($("p-open"), $("print-reset"));
    },
    failed() {
      const b = $("p-build");
      b.classList.add("mockfailed");
      $("p-buildmore").classList.add("mockfailed");
      b.textContent = "";
      b.append(icon("pdf"), make("span", "", "Not built"));
      const why = make("div", "pfloat mockwhy");
      why.append(
        make("p", "warnline", "pdflatex stopped with an error (exit 1)."),
        make("p", "muted", "! Undefined control sequence. l.212 \\vecc"));
      document.body.appendChild(why);
      const r = b.getBoundingClientRect();
      why.style.left = Math.max(12, r.right + 33 - why.offsetWidth) + "px";
      why.style.top = (r.top - why.offsetHeight - 8) + "px";
    },
  };

  const style = document.createElement("style");
  style.className = "mockstyle";
  style.textContent = `
    #print-bar button.pbuild.mockbuild { overflow: hidden; justify-content: center;
      cursor: progress; }
    #print-bar button.pbuild.mockbuild::before { content: ""; position: absolute;
      inset: 0 auto 0 0; width: calc(var(--mockread) * 100%);
      transition: width 300ms linear; }
    .mocklabel { position: relative; display: inline-flex; align-items: center;
      gap: 6px; font-variant-numeric: tabular-nums; }
    .mocklabel svg { width: 16px; height: 16px; --glyph-size: 16; }
    .mockover { position: absolute; inset: 0; justify-content: center;
      clip-path: inset(0 calc(100% - var(--mockread) * 100%) 0 0); }
    #print-bar button.mockbuild.mocksoft .mockover { display: none; }

    /* The Scans box: its grey, its line, its soft fill, its ink. */
    #print-bar button.pbuild.mocksoft:not(:disabled),
    #print-bar button.pchev.mockbuild:not(:disabled) {
      background: var(--surface-2); border-color: var(--line); color: var(--ink);
      box-shadow: none; }
    #print-bar button.pbuild.mocksoft::before { background: var(--accent-soft); }

    /* Bright: Build's own green is the fill; the rest is the dark box. */
    #print-bar button.pbuild.mockbright:not(:disabled) {
      background: var(--surface-1); border-color: var(--accent); color: var(--ink);
      box-shadow: none; }
    #print-bar button.pbuild.mockbright::before { background: var(--accent); }
    #print-bar button.pbuild.mockbright .mockover { color: var(--accent-ink); }

    /* No total yet: a slow sweep says it is moving, as the placeholders do. */
    #print-bar button.pbuild.mocksweep::after { content: ""; position: absolute;
      inset: 0; background: linear-gradient(90deg, transparent 0%,
      color-mix(in srgb, var(--accent) 22%, transparent) 50%, transparent 100%);
      background-size: 60% 100%; background-repeat: no-repeat;
      animation: mocksweep 1.4s ease-in-out infinite; }
    @keyframes mocksweep { from { background-position: -80% 0; }
                           to { background-position: 180% 0; } }

    .mockfiles { display: inline-flex; align-items: center; }
    .mockleft { display: inline-flex; align-items: center; gap: var(--s2);
      margin-right: var(--s3); }
    #print-bar button.pbuild.mockfailed:not(:disabled),
    #print-bar button.pchev.mockfailed:not(:disabled) {
      background: var(--surface-1); border-color: var(--warn); color: var(--warn);
      box-shadow: inset 0 0 0 1px var(--warn); }
    .mockwhy { width: 340px; padding: var(--s2) var(--s3); }
    .mockwhy p { margin: 2px 0; font-size: var(--t-md); }
  `;
  document.querySelector(".mockstyle")?.remove();
  document.head.appendChild(style);

  window.printMock = (name, n) => {
    reset();
    if (name) OPTIONS[name](n);
  };
})();

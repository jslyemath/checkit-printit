"""Text the instructor reads meets WCAG AA contrast (DESIGN 43).

4.5:1 for text against every surface it can sit on, in both themes. The
colours are read from `style.css` itself -- the light theme's `:root`
and the dark theme's media block -- and converted from OKLCH, so this
cannot agree with a copy of the palette that has drifted.

Measured on 2026-12-06 before the change: the faintest grey, `--dim`,
2.7 to 4.2:1; the Roster's guessed names, which fell through to the
browser's own placeholder grey, 3.4:1; a Print row switched off, faded
by opacity, 2.3:1.
"""

import math
import os
import re

STATIC = os.path.join(os.path.dirname(__file__), "..", "src", "checkit_printit",
                      "gui", "static")


def _css():
    with open(os.path.join(STATIC, "style.css"), encoding="utf-8") as f:
        return re.sub(r"/\*.*?\*/", "", f.read(), flags=re.S)


def _tokens(block):
    return dict(re.findall(r"(--[\w-]+)\s*:\s*([^;]+);", block))


def themes():
    css = _css()
    light = _tokens(re.search(r"^:root\s*\{(.*?)^\}", css, re.S | re.M).group(1))
    m = re.search(r"@media \(prefers-color-scheme: dark\)\s*\{\s*"
                  r":root:not\(\[data-theme=\"light\"\]\)\s*\{(.*?)\}", css, re.S)
    dark = dict(light, **_tokens(m.group(1)))
    for t in (light, dark):
        t["--panel"] = t["--surface-1"]
    return {"light": light, "dark": dark}


def _linear(oklch):
    """OKLCH to linear sRGB, clipped (Björn Ottosson's matrices)."""
    L, C, h = (float(x) for x in
               re.fullmatch(r"oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)",
                            oklch.strip()).groups())
    a, b = C * math.cos(math.radians(h)), C * math.sin(math.radians(h))
    l_ = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
    m_ = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
    s_ = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3
    rgb = (4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
           -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
           -0.0041960863 * l_ - 0.7034186147 * m_ + 1.7076147010 * s_)
    return [min(1.0, max(0.0, c)) for c in rgb]


def luminance(oklch):
    r, g, b = _linear(oklch)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def ratio(fg, bg):
    hi, lo = sorted((luminance(fg), luminance(bg)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def test_the_conversion_agrees_with_the_browser():
    """Chrome's own numbers for the dark theme on 2026-12-06."""
    dark = themes()["dark"]
    assert abs(ratio(dark["--ink"], dark["--surface-1"]) - 13.82) < 0.05
    assert abs(ratio(dark["--ink-2"], dark["--surface-2"]) - 8.75) < 0.05


TEXT = ["--ink", "--ink-2", "--muted"]
GROUNDS = ["--bg", "--surface-1", "--surface-2", "--surface-3"]


def test_every_text_colour_reads_on_every_surface():
    low = []
    for name, t in themes().items():
        for fg in TEXT:
            for bg in GROUNDS:
                r = ratio(t[fg], t[bg])
                if r < 4.5:
                    low.append(f"{name}: {fg} on {bg} is {r:.2f}:1")
    assert not low, "below 4.5:1 -- " + "; ".join(low)


def test_a_field_outline_is_3_to_1():
    """DESIGN 47.9 (his C). An empty text field has nothing but its
    outline to show it is there, so WCAG 1.4.11 asks 3:1 of it. The
    old outline, `--line`, was 1.41:1 (light) and 1.58:1 (dark)."""
    for name, t in themes().items():
        r = ratio(t["--field-line"], t["--panel"])
        assert r >= 3.0, f"{name}: a field's outline is {r:.2f}:1"


def test_there_is_no_grey_fainter_than_muted():
    """`--dim` failed on every surface, and there is no room for a grey
    between 4.5:1 and `--muted`. Something switched off says so another
    way: struck through, dashed, unticked."""
    css = _css()
    assert "--dim" not in css


def declarations(css, selector):
    out = {}
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", css):
        names = [" ".join(p.split()) for p in m.group(1).split(",")]
        if selector in names:
            for d in m.group(2).split(";"):
                if ":" in d:
                    k, v = d.split(":", 1)
                    out[k.strip()] = " ".join(v.split())
    return out


def test_a_placeholder_is_the_muted_grey():
    """The Roster's guessed names are placeholders, and carry what the
    app guessed: the browser's own grey was 3.4:1. One rule for every
    placeholder; `opacity` because Firefox fades them by default."""
    got = declarations(_css(), "::placeholder")
    assert got.get("color") == "var(--muted)"
    assert got.get("opacity") == "1"


def test_the_rail_is_not_the_secondary_grey():
    """The rail is the way around the app, not a side note (his eye)."""
    assert declarations(_css(), ".navrail button").get("color") == "var(--ink-2)"


def test_nothing_is_switched_off_by_fading():
    """Opacity fades text below 4.5:1 whatever its colour."""
    css = _css()
    found = [m.group(0) for m in
             re.finditer(r"tr\.poff[^{]*\{[^}]*opacity[^}]*\}", css)]
    assert not found, found

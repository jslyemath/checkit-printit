"""A tiny real CheckIt bank, built on disk, for the tests to print from.

Real rather than mocked: the tool's whole job is reading a bank's files, and a
mock would only prove the mock matches my assumptions. This builds one with
`checkit generate`, which is slow enough to be session-scoped and honest enough
to catch a wrong path.
"""

import os
import subprocess
import sys
import tempfile
import textwrap

import pytest

from checkit import BUNDLE_UNTIL


# The suite runs with CHECKIT_PRINTIT_MASK_NAMES unset.
#
# The variable is set for every command an assistant runs in this project
# (`.claude/settings.json`), which includes this suite. A test asserting on
# what a command prints would then see pseudonyms and pass or fail by who
# ran it -- and worse, a fixture with no CHECKIT_PRINTIT_HOME of its own
# would write pseudonyms into the instructor's real vault folder.
#
# Here, when conftest is imported, and not in an autouse fixture: that was
# tried first, and a module-scoped fixture in test_scans.py is set up
# before any function-scoped one, read a seating chart with masking on, and
# wrote `unfiled.json` into ~/CheckItPrintIt/vaults (2026-11-17; it held
# two of the suite's invented names). test_privacy.py turns it on with
# monkeypatch, per test, where it means to.
os.environ.pop("CHECKIT_PRINTIT_MASK_NAMES", None)

# And the suite has a home of its own, for the same reason and set at the
# same moment: before any fixture of any scope. A test that sets
# CHECKIT_PRINTIT_HOME with monkeypatch still gets its own, and gets this
# one back afterwards, never ~/CheckItPrintIt; so does every subprocess.
# Courses, vaults, records, build output and the name guard's file all
# resolve through this one variable (ROADMAP 9).
REAL_HOME = os.path.join(os.path.expanduser("~"), "CheckItPrintIt")
SUITE_HOME = tempfile.mkdtemp(prefix="printit-suite-home-")
os.environ["CHECKIT_PRINTIT_HOME"] = SUITE_HOME

BANK_XML = """<?xml version='1.0' encoding='UTF-8'?>
<bank xmlns="https://checkit.clontz.org" version="0.2">
    <title>Print Test Bank</title>
    <slug>print-test</slug>
    <url>https://example.org</url>
    <outcomes>
        <outcome>
            <title>Adding</title>
            <slug>AD</slug>
            <path>outcomes/AD</path>
            <description>I can add two numbers.</description>
        </outcome>
        <outcome>
            <title>Subtracting</title>
            <slug>SU</slug>
            <path>outcomes/SU</path>
            <description>I can subtract two numbers.</description>
        </outcome>
        <outcome>
            <title>Varying</title>
            <slug>VR</slug>
            <path>outcomes/VR</path>
            <description>I can do it at two different sizes.</description>
        </outcome>
    </outcomes>
</bank>
"""

# Most outcomes declare no variants, which is what the real bank looks like:
# four of its twenty-nine do. The fixture used to put variants on every skill,
# so every assembly test exercised the variant path whether it meant to or
# not -- and once an unchosen variant became a refusal, all of them failed for
# a reason none of them was about.
GENERATOR = textwrap.dedent("""
    import random


    class Generator(BaseGenerator):
        def data(self):
            a, b = random.randint(1, 99), random.randint(1, 99)
            return {"a": a, "b": b, "answer": a + b}
""")

# VR is the one that does. No roster here prints it unless a test asks, so
# the variant path has somewhere to live without being in everyone's way.
VARIANT_GENERATOR = textwrap.dedent("""
    import random


    class Generator(BaseGenerator):
        variants = ["small", "large"]

        def data(self):
            top = 9 if self.variant == "small" else 99
            a, b = random.randint(1, top), random.randint(1, top)
            return {"a": a, "b": b, "answer": a + b}
""")

TEMPLATE = """<?xml version='1.0' encoding='UTF-8'?>
<knowl mode="exercise" xmlns="https://spatext.clontz.org" version="0.3">
    <content><p>Compute <m>{{a}} + {{b}}</m>.</p></content>
    <outtro><p><m>{{answer}}</m></p></outtro>
</knowl>
"""

# Uses \\VAR and \\ans, so it exercises the real delimiters and the real theme.
TEXTEMPLATE = r"""\setvseed{\VAR{seed}}
\skillheader{%s}

Compute the following.

\begin{enumerate}
    \item $\VAR{a} + \VAR{b} = $ \fillinblank[1in]{\VAR{answer}}
\end{enumerate}
"""


@pytest.fixture(scope="session")
def bank_dir(tmp_path_factory):
    root = tmp_path_factory.mktemp("bank")
    for slug in ("AD", "SU", "VR"):
        d = root / "outcomes" / slug
        d.mkdir(parents=True)
        (d / "generator.py").write_text(
            VARIANT_GENERATOR if slug == "VR" else GENERATOR, encoding="utf-8")
        (d / "template.xml").write_text(TEMPLATE, encoding="utf-8")
        # AD has a print template; SU deliberately does not, so the SpaTeXt
        # fallback is exercised by every test that touches it. An outcome
        # needing only one template is the intended default.
        if slug == "AD":
            (d / "textemplate.tex").write_text(TEXTEMPLATE % slug, encoding="utf-8")
    (root / "bank.xml").write_text(BANK_XML, encoding="utf-8")

    # Enough seeds that some land above BUNDLE_UNTIL, or there is nothing
    # printable and every test would fail for the same uninteresting reason.
    amount = BUNDLE_UNTIL + 40
    subprocess.run(
        [sys.executable, "-m", "checkit", "generate", "-a", str(amount),
         "--no-precompute"],
        cwd=root, check=True, capture_output=True,
    )
    return str(root)

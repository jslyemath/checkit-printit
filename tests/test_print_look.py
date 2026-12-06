"""The Print tab after his look of 2026-12-03 (DESIGN 37).

Three of the four changes are layout, measured in the browser pane; what
can be held here is held here: the rule for hiding Individual, which
table card the Print table uses, and that every table freezing columns
gets the heading colour from one rule.
"""

import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from checkit_printit import responses as responses_mod
from test_gui_markup import run_js
from test_responses import ADA, BOB, ITEMS, KNOWN, answer, roster_of

STATIC = os.path.join(os.path.dirname(__file__), "..", "src", "checkit_printit",
                      "gui", "static")


def _read(name):
    with open(os.path.join(STATIC, name), encoding="utf-8") as f:
        return f.read()


#: (importing, [(own, overridden, every, exclude) per paper], shown)
INDIVIDUAL_CASES = [
    # No import, and nothing of anyone's own: Everyone alone.
    (False, [([], False, ["FCP"], []), ([], False, ["FCP"], ["FCP"])], False),
    # No import, nothing at all.
    (False, [], False),
    (False, [([], False, [], [])], False),
    # No import, but one paper set by hand: shown, or it would hide
    # something that prints.
    (False, [([], False, ["FCP"], []), (["W1"], True, ["FCP"], [])], True),
    # A spare with skills of its own is an override too.
    (False, [(["N2"], True, [], [])], True),
    # An import whose every answer is "none": shown, "none" and all.
    (True, [([], False, ["FCP"], []), ([], False, ["FCP"], [])], True),
    (True, [], True),
]


def test_individual_is_hidden_only_with_nothing_individual():
    cases = [{"importing": imp,
              "papers": [{"own": o, "overridden": ov, "every": e, "exclude": x}
                         for o, ov, e, x in papers]}
             for imp, papers, _ in INDIVIDUAL_CASES]
    js = run_js(
        f"console.log(JSON.stringify({json.dumps(cases)}.map(c => "
        "showsIndividual(c.importing, c.papers.map(p => paperParts(p.own, "
        "{overridden: p.overridden, importing: c.importing, defaults: [],"
        " every: p.every, exclude: p.exclude}))))));")
    assert js == [shown for _, _, shown in INDIVIDUAL_CASES]


def test_the_print_table_is_the_shared_card():
    """The card scrolls, inside its own border; the room around it does
    not. When the room scrolled, the card ran under the settings panel."""
    html = _read("index.html")
    m = re.search(r'<div class="([^"]*)">\s*(?:<!--.*?-->\s*)?<table id="p-who">',
                  html, re.S)
    assert m, "no element directly around #p-who"
    assert "scroller" in m.group(1).split()
    css = _read("style.css")
    block = re.search(r"^\.ptable \{(.*?)^\}", css, re.S | re.M)
    assert block, "no .ptable rule"
    assert "overflow" not in block.group(1)


def test_every_frozen_heading_is_coloured_by_one_rule():
    """The shared frozen-cell rule paints cells the rows' colour and
    outranks each table's heading rule. One rule beside it gives frozen
    headings the heading colour, for exactly the tables it freezes."""
    css = _read("style.css")
    shared = re.search(r"^:is\(([^)]*)\) :is\(td, th\):is\(\.pinleft, "
                       r"\.pinleft2, \.pinleft3, \.pinleft4\) \{", css, re.M)
    heads = re.search(r"^:is\(([^)]*)\) thead th:is\(\.pinleft, \.pinleft2, "
                      r"\.pinleft3, \.pinleft4\) \{\s*background: "
                      r"var\(--surface-2\);", css, re.M)
    assert shared and heads
    tables = lambda m: sorted(t.strip() for t in m.group(1).split(","))
    assert tables(heads) == tables(shared)
    assert "#p-who" in tables(heads)


class TestAWarningBelongsToItsDate:
    """DESIGN 37.4: the Print tab warns about the date it imports from,
    so a pull reports what is wrong by date."""

    def collected(self):
        stray = answer("someone@else.example.edu", "2026-09-20T10:00:00",
                       confirmed="Friday, 9/25")
        odd = answer("ada@example.edu", "2026-09-14T10:00:00",
                     confirmed="Friday, 9/18", picked=("W1", "ZZ"))
        nodate = answer("bo@example.edu", "2026-09-20T10:00:00")
        nodate["answers"][next(iter(nodate["answers"]))] = []
        nodate["email"] = "nobody@else.example.edu"
        return responses_mod.collect_all([stray, odd, nodate],
                                         roster_of(ADA, BOB), ITEMS, KNOWN)

    def test_each_problem_is_on_its_own_date(self):
        problems = self.collected().problems()
        assert problems == {
            "2026-09-25": {"unknown_emails": ["someone@else.example.edu"],
                           "unrecognised": []},
            "2026-09-18": {"unknown_emails": [],
                           "unrecognised": [("ada@example.edu",
                                             "ZZ - I can do ZZ things")]},
        }

    def test_a_response_with_no_date_is_on_none(self):
        collected = self.collected()
        assert collected.unconfirmed == 1
        flat = json.dumps(collected.problems())
        assert "nobody@else" not in flat

    def test_the_app_is_sent_them_by_date(self):
        from checkit_printit import gui as gui_mod
        collected = self.collected()
        outcome = responses_mod.PullOutcome(
            pulled=responses_mod.summary(collected, roster_of(ADA, BOB),
                                         "2026-09-25"),
            total=3, assessment="Quiz", date="2026-09-25",
            known_from_bank=True, problems=collected.problems())
        sent = gui_mod._pull_json(outcome)["problems"]
        assert sent["2026-09-18"] == {
            "unknownEmails": [],
            "unrecognised": [{"email": "ada@example.edu",
                              "option": "ZZ - I can do ZZ things"}]}
        assert sent["2026-09-25"]["unknownEmails"] == ["someone@else.example.edu"]

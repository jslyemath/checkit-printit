"""Reading a CheckIt bank: its outcomes, its pregenerated versions, its macros.

Printing never runs a generator. It reads `seeds.json`, which `checkit generate`
wrote, so a printed version is reproducible from its seed and needs no working
generator environment.
"""

import json
import os

from checkit import PUBLIC_SEEDS, BUNDLE_UNTIL
from checkit.bank import Bank as CheckItBank

#: Seeds at or above this are safe to print.
#:
#: 0 to PUBLIC_SEEDS-1 are what students browse. PUBLIC_SEEDS to BUNDLE_UNTIL-1
#: are published in `derived.json` **with their answers** -- a printed quiz drawn
#: from that range is a printed quiz whose answers are a fetch away. From
#: BUNDLE_UNTIL up, `checkit viewer` publishes nothing: `build_viewer` copies
#: `assets/` while ignoring `seeds.json`, so those versions exist in the bank and
#: nowhere else.
FIRST_PRINTABLE_SEED = BUNDLE_UNTIL


class BankError(Exception):
    pass


#: Where a bank keeps the names a person reads for its variants, next to
#: the other files printit owns in a bank (`printit.sty`).
VARIANT_NAMES_FILE = os.path.join("printit", "variants.toml")
#: The same, as a sentence says it: one spelling on every system.
VARIANT_NAMES_SHOWN = "printit/variants.toml"


def tidy_variant(code):
    """`listing_only` as "Listing only": the fallback when the bank's names
    file has no entry, so a raw code never reaches the page."""
    words = str(code).replace("_", " ").replace("-", " ").split()
    text = " ".join(words)
    return text[:1].upper() + text[1:] if text else str(code)


class Bank:
    """A CheckIt bank, as the print tool needs it."""

    def __init__(self, path):
        self.path = os.path.abspath(path)
        if not os.path.isfile(os.path.join(self.path, "bank.xml")):
            raise BankError(f"no bank.xml in {self.path!r}; is that a CheckIt bank?")
        self._checkit = CheckItBank(self.path)
        self._seeds = {}

    @property
    def title(self):
        return self._checkit.title

    def outcomes(self):
        return self._checkit.outcomes()

    def slugs(self):
        return [o.slug for o in self.outcomes()]

    def outcome(self, slug):
        for o in self.outcomes():
            if o.slug == slug:
                return o
        raise BankError(
            f"no outcome {slug!r} in this bank. Available: {', '.join(self.slugs())}"
        )

    def description(self, slug):
        return (self.outcome(slug).description or "").strip()

    def skill_title(self, slug):
        """The outcome's short name, as `bank.xml` gives it.

        Not `title`, which is the *bank's* name. An outcome has both a
        title ("Analyzing Student Work") and a description (the "I
        can..." statement), and until 2026-10-13 nothing here could ask
        for the first -- so every list of skills in the app was a
        column of truncated sentences.

        Falls back to the slug, because a nameless row is worse than a
        terse one.
        """
        return (self.outcome(slug).title or "").strip() or slug

    def color(self, slug):
        """The xcolor name for this outcome's box, or None for the default.

        `bank.xml` may carry a `<color_map>` of
        `<category prefix="W" color="Violet"/>` entries.

        The LONGEST matching prefix wins, so `W` covers W1 and W4-E while a
        single outcome can still claim a color of its own -- `FCP` takes an
        entry for "FCP" ahead of the one for "F". mat-106's older pdfgenerator.py
        matched the first letter only, which left no way to say that.

        The platform's answer. This re-parsed bank.xml itself, written when
        CheckIt's Bank did not model the color map; it has since 0.2.9.1, as
        "resolved here, once" so a print handout and a browser export cannot
        disagree -- which a second copy here made possible again (review,
        2026-11-16).
        """
        return self._checkit.color(slug)

    # -- versions ---------------------------------------------------------

    def _load_seeds(self, slug):
        if slug not in self._seeds:
            path = os.path.join(self.path, "assets", slug, "generated", "seeds.json")
            if not os.path.isfile(path):
                raise BankError(
                    f"{slug} has no generated versions. Run `checkit generate` "
                    f"in {self.path!r} first."
                )
            with open(path, encoding="utf-8") as f:
                self._seeds[slug] = {e["seed"]: e["data"] for e in json.load(f)["seeds"]}
        return self._seeds[slug]

    def data(self, slug, seed):
        """One version's data, as the generator produced it."""
        seeds = self._load_seeds(slug)
        if seed not in seeds:
            raise BankError(
                f"{slug} has no seed {seed}. It has {min(seeds)}-{max(seeds)}; "
                f"raise --amount when generating if you need more."
            )
        return seeds[seed]

    def printable_seeds(self, slug):
        """Seeds safe to print: pregenerated, and published nowhere.

        Sorted, so a caller shuffling them controls its own randomness.
        """
        return sorted(s for s in self._load_seeds(slug) if s >= FIRST_PRINTABLE_SEED)

    def variant(self, slug, seed):
        """The variant label of one version, or None.

        `__variant__` is written by the wrapper for any generator declaring
        `variants`; it is how a print run asks for the case the course has
        reached.
        """
        return self.data(slug, seed).get("__variant__")

    def variant_labels(self, slug):
        """Every variant this skill's printable versions carry, sorted.

        Empty for a generator that declares none, which is how a caller
        tells "has no variants" from "has variants nobody chose". There is
        no declaration to read from out here: the wrapper writes
        `__variant__` into each version's data, so the labels are only
        discoverable by looking at the versions themselves.
        """
        return sorted({label for label in
                       (self.variant(slug, s) for s in self.printable_seeds(slug))
                       if label})

    # -- variant names ----------------------------------------------------

    def _variant_name_table(self):
        """`printit/variants.toml`, read once: {slug: {code: name}}.

        **The instructor's words for the generator's codes** (DESIGN 23).
        A code like `listing_only` is stamped into every generated
        version, and changing what is stamped would mean re-rolling every
        version -- so the name a person reads lives beside the bank's
        other print files, can change at any time, and never reaches the
        platform. Hand-written, so TOML (principle 6).

        A file that cannot be read, or a name that is not text, is
        refused with a sentence rather than half-used.
        """
        cached = getattr(self, "_names", None)
        if cached is not None:
            return cached
        path = os.path.join(self.path, VARIANT_NAMES_FILE)
        table = {}
        if os.path.isfile(path):
            import tomllib
            try:
                with open(path, "rb") as f:
                    raw = tomllib.load(f)
            except (OSError, tomllib.TOMLDecodeError) as exc:
                raise BankError(f"{path} could not be read: {exc}") from None
            for slug, names in raw.items():
                if not isinstance(names, dict):
                    raise BankError(
                        f"{path}: [{slug}] should be a table of code = \"name\" "
                        f"lines, not {type(names).__name__}.")
                for code, name in names.items():
                    if not isinstance(name, str) or not name.strip():
                        raise BankError(
                            f"{path}: {slug}.{code} should be a name in quotes.")
                table[slug] = {code: name.strip() for code, name in names.items()}
        self._names = table
        return table

    def variant_name(self, slug, code):
        """What a person reads for one variant: the file's name, or a tidy
        version of the code -- never the raw code with its underscores."""
        named = self._variant_name_table().get(slug, {}).get(code)
        return named or tidy_variant(code)

    def variant_names(self, slug):
        """{code: name} for every variant this skill's printable versions
        carry, in `variant_labels`' order."""
        return {code: self.variant_name(slug, code)
                for code in self.variant_labels(slug)}

    def variant_name_problems(self):
        """Entries in `printit/variants.toml` that name no real variant.

        A misspelt code would otherwise fall back to the tidied code
        without a word -- a name typed and quietly not used. Returned as
        sentences, for a caller to show.
        """
        problems = []
        slugs = set(self.slugs())
        for slug, names in sorted(self._variant_name_table().items()):
            if slug not in slugs:
                problems.append(f"{VARIANT_NAMES_SHOWN} names {slug}, which is "
                                f"not in this bank.")
                continue
            real = set(self.variant_labels(slug))
            for code in sorted(set(names) - real):
                problems.append(
                    f"{VARIANT_NAMES_SHOWN}: {slug} has no variant {code!r}. "
                    f"Its variants are: {', '.join(sorted(real)) or '(none)'}.")
        return problems

    def seeds_with_variant(self, slug, variant):
        if variant is None:
            return self.printable_seeds(slug)
        found = [s for s in self.printable_seeds(slug)
                 if self.variant(slug, s) == variant]
        if not found:
            labels = self.variant_labels(slug) or ["(none)"]
            raise BankError(
                f"{slug} has no printable version with variant {variant!r}. "
                f"It has: {', '.join(labels)}"
            )
        return found

    # -- files ------------------------------------------------------------

    def exercise(self, slug, seed):
        """One version as a checkit Exercise, for rendering its SpaTeXt.

        Indexed on first use: `Outcome.exercises()` returns every seed, and
        scanning a thousand of them per skill per student adds up.
        """
        cache = getattr(self, "_exercises", None)
        if cache is None:
            cache = self._exercises = {}
        if slug not in cache:
            cache[slug] = {e.seed: e for e in self.outcome(slug).exercises()}
        found = cache[slug].get(seed)
        if found is None:
            raise BankError(f"{slug} has no exercise at seed {seed}.")
        return found

    def print_template(self, slug):
        """The outcome's `textemplate.tex`, or None if it has none.

        Its absence is not an error: an outcome without one is rendered from its
        SpaTeXt instead. That path is not built yet, so for now the caller
        reports it.
        """
        path = os.path.join(self.outcome(slug).abspath(), "textemplate.tex")
        if not os.path.isfile(path):
            return None
        with open(path, encoding="utf-8") as f:
            return f.read()

    def helper_sty(self):
        """`bank_helpers.sty`, the macros this bank's content needs, or None."""
        path = os.path.join(self.path, "bank_helpers.sty")
        if not os.path.isfile(path):
            return None
        with open(path, encoding="utf-8") as f:
            return f.read()

    def asset_dir(self):
        return os.path.join(self.path, "assets")

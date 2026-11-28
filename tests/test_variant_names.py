"""Friendly variant names (DESIGN 23): what a person reads for a code like
`listing_only`, from the bank's printit/variants.toml, else the code tidied.

The fixture bank's VR outcome declares the variants "small" and "large".
"""

import shutil

import pytest

from checkit_printit import bank as bank_mod


@pytest.fixture
def bank(bank_dir, tmp_path):
    """A private copy: the session bank is shared, and a names file written
    into it would follow every later test."""
    root = tmp_path / "bank"
    shutil.copytree(bank_dir, root)
    return root


def names_file(root, text):
    (root / "printit").mkdir(exist_ok=True)
    (root / "printit" / "variants.toml").write_text(text, encoding="utf-8")


class TestTidy:
    def test_underscores_become_words_and_the_first_is_capitalised(self):
        assert bank_mod.tidy_variant("listing_only") == "Listing only"

    def test_hyphens_too(self):
        assert bank_mod.tidy_variant("no-multiplication") == "No multiplication"

    def test_a_plain_word(self):
        assert bank_mod.tidy_variant("small") == "Small"


class TestNames:
    def test_without_a_file_every_code_is_tidied(self, bank):
        b = bank_mod.Bank(str(bank))
        assert b.variant_names("VR") == {"large": "Large", "small": "Small"}

    def test_the_file_names_win(self, bank):
        names_file(bank, '[VR]\nsmall = "One digit"\nlarge = "Two digits"\n')
        b = bank_mod.Bank(str(bank))
        assert b.variant_names("VR") == {"large": "Two digits",
                                         "small": "One digit"}

    def test_a_code_the_file_leaves_out_is_still_tidied(self, bank):
        names_file(bank, '[VR]\nsmall = "One digit"\n')
        b = bank_mod.Bank(str(bank))
        assert b.variant_name("VR", "large") == "Large"

    def test_a_skill_with_no_variants_has_no_names(self, bank):
        assert bank_mod.Bank(str(bank)).variant_names("AD") == {}

    def test_names_never_change_the_code(self, bank):
        """The code is what selects seeds; only the shown name moves."""
        names_file(bank, '[VR]\nsmall = "One digit"\n')
        b = bank_mod.Bank(str(bank))
        assert b.variant_labels("VR") == ["large", "small"]
        assert b.seeds_with_variant("VR", "small")


class TestRefusals:
    def test_a_file_that_is_not_toml_is_refused_by_name(self, bank):
        names_file(bank, "[VR\nsmall = \n")
        with pytest.raises(bank_mod.BankError, match="variants.toml could not be read"):
            bank_mod.Bank(str(bank)).variant_names("VR")

    def test_a_name_that_is_not_text_is_refused(self, bank):
        names_file(bank, "[VR]\nsmall = 3\n")
        with pytest.raises(bank_mod.BankError, match=r"VR\.small should be a name"):
            bank_mod.Bank(str(bank)).variant_names("VR")

    def test_a_skill_that_is_not_a_table_is_refused(self, bank):
        names_file(bank, 'VR = "small"\n')
        with pytest.raises(bank_mod.BankError, match=r"\[VR\] should be a table"):
            bank_mod.Bank(str(bank)).variant_names("VR")


class TestProblems:
    """A misspelt code falls back to the tidied code without a word, so
    the file is checked and every entry matching nothing is said."""

    def test_a_clean_file_has_none(self, bank):
        names_file(bank, '[VR]\nsmall = "One digit"\n')
        assert bank_mod.Bank(str(bank)).variant_name_problems() == []

    def test_a_misspelt_code_is_named(self, bank):
        names_file(bank, '[VR]\nsmal = "One digit"\n')
        problems = bank_mod.Bank(str(bank)).variant_name_problems()
        assert len(problems) == 1
        assert "no variant 'smal'" in problems[0] and "large, small" in problems[0]

    def test_a_skill_not_in_the_bank_is_named(self, bank):
        names_file(bank, '[ZZ]\nsmall = "One digit"\n')
        problems = bank_mod.Bank(str(bank)).variant_name_problems()
        assert problems == ["printit/variants.toml names ZZ, which is not in this bank."]

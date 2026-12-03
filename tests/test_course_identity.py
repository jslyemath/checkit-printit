"""Semester and instructor: settable, and noticed when they are not set.

They print in the top right corner of every page, via `\\date` and
`\\author`. The course template creates them empty, `course init` was the
only thing that ever wrote `course.toml`, and the web app offered no
field -- so the first run built entirely in the app, 2026-10-19, printed
with a blank corner and nothing anywhere said so.
"""

import os

import pytest

from checkit_printit import assemble, course as course_mod


class Pub:
    semester = "Fall 26"
    professor = "Slye"


@pytest.fixture
def course_root(tmp_path):
    root = str(tmp_path)
    course_mod.init("TEST 101", bank="", root=root)
    return root


# ---------------------------------------------------------------- saving --

class TestTheHeaderFieldsCanBeSet:
    def test_a_new_course_starts_with_neither(self, course_root):
        """Which is the state that shipped a blank corner."""
        now = course_mod.identity("TEST 101", root=course_root)
        assert now["semester"] == ""
        assert now["professor"] == ""

    def test_setting_them_sticks(self, course_root):
        course_mod.save_identity(
            "TEST 101", {"semester": "Fall 26", "professor": "Slye"},
            root=course_root)
        now = course_mod.identity("TEST 101", root=course_root)
        assert now["semester"] == "Fall 26"
        assert now["professor"] == "Slye"

    def test_the_rest_of_the_file_survives(self, course_root):
        """A line rewrite, not a dump: the file is mostly a comment
        explaining itself, and `[bank]` lives underneath."""
        path = os.path.join(course_mod.path_for("TEST 101", course_root),
                            course_mod.CONFIG)
        before = open(path, encoding="utf-8").read()
        assert "[bank]" in before and before.count("#") > 5

        course_mod.save_identity("TEST 101", {"semester": "Fall 26"},
                                 root=course_root)
        after = open(path, encoding="utf-8").read()
        assert "[bank]" in after
        assert after.count("#") == before.count("#"), "comments were lost"
        assert 'semester  = "Fall 26"' in after

    def test_the_commented_example_is_not_rewritten(self, course_root):
        """The header comment shows a publication's own [course] table,
        with `name   = "MAT 106"` in it."""
        course_mod.save_identity("TEST 101", {"name": "Renamed"},
                                 root=course_root)
        path = os.path.join(course_mod.path_for("TEST 101", course_root),
                            course_mod.CONFIG)
        text = open(path, encoding="utf-8").read()
        assert '#     name   = "MAT 106"' in text, "the example was edited"
        assert 'name      = "Renamed"' in text

    def test_an_indented_key_under_another_table_is_left_alone(self,
                                                               course_root):
        """Only column zero is this file's own. A key indented under some
        other table belongs to that table, and rewriting it at column
        zero would quietly move it out."""
        path = os.path.join(course_mod.path_for("TEST 101", course_root),
                            course_mod.CONFIG)
        with open(path, "a", encoding="utf-8") as f:
            f.write('\n[elsewhere]\n    semester = "theirs"\n')

        course_mod.save_identity("TEST 101", {"semester": "Fall 26"},
                                 root=course_root)
        text = open(path, encoding="utf-8").read()
        assert '    semester = "theirs"' in text, "another table was edited"
        assert 'semester  = "Fall 26"' in text
        assert course_mod.identity(
            "TEST 101", root=course_root)["semester"] == "Fall 26"

    def test_a_field_not_mentioned_is_left_alone(self, course_root):
        course_mod.save_identity("TEST 101", {"semester": "Fall 26"},
                                 root=course_root)
        course_mod.save_identity("TEST 101", {"professor": "Slye"},
                                 root=course_root)
        now = course_mod.identity("TEST 101", root=course_root)
        assert now["semester"] == "Fall 26", "the first save was undone"
        assert now["professor"] == "Slye"

    def test_a_quote_in_a_name_does_not_break_the_file(self, course_root):
        course_mod.save_identity("TEST 101", {"professor": 'O"Hara'},
                                 root=course_root)
        assert course_mod.identity(
            "TEST 101", root=course_root)["professor"] == 'O"Hara'


# ------------------------------------------------- the name in emails --

class TestTwoInstructorNames:
    """A surname in the printed corner, a first name at the foot of a
    letter (DESIGN 33): `professor` and `email_name`."""

    def test_a_new_course_has_the_key_to_fill(self, course_root):
        path = os.path.join(course_mod.path_for("TEST 101", course_root),
                            course_mod.CONFIG)
        assert 'email_name = ""' in open(path, encoding="utf-8").read()

    def test_emails_sign_with_the_email_name(self, course_root):
        course_mod.save_identity(
            "TEST 101", {"professor": "Slye", "email_name": "Robin"},
            root=course_root)
        assert course_mod.email_name("TEST 101", root=course_root) == "Robin"
        assert course_mod.identity(
            "TEST 101", root=course_root)["professor"] == "Slye"

    def test_left_empty_emails_use_the_print_name(self, course_root):
        """The behaviour before the key existed."""
        course_mod.save_identity("TEST 101", {"professor": "Slye",
                                              "email_name": "  "},
                                 root=course_root)
        assert course_mod.email_name("TEST 101", root=course_root) == "Slye"

    def test_a_file_from_before_the_key_signs_as_it_did(self, course_root):
        """Absence means the old behaviour: no `email_name` line at all."""
        path = os.path.join(course_mod.path_for("TEST 101", course_root),
                            course_mod.CONFIG)
        text = open(path, encoding="utf-8").read()
        assert text.count('email_name = ""\n') == 1
        with open(path, "w", encoding="utf-8") as f:
            f.write(text.replace('email_name = ""\n', ""))
        course_mod.save_identity("TEST 101", {"professor": "Slye"},
                                 root=course_root)
        assert "email_name" not in open(path, encoding="utf-8").read()
        assert course_mod.email_name("TEST 101", root=course_root) == "Slye"

    def test_setting_it_on_an_old_file_puts_it_beside_the_print_name(
            self, course_root):
        """Under `professor`: not under `[bank]`, where it would belong to
        that table and never be read, and not under a comment that heads
        `[bank]` -- Demo's file has one, and the key landed beneath it."""
        path = os.path.join(course_mod.path_for("TEST 101", course_root),
                            course_mod.CONFIG)
        text = open(path, encoding="utf-8").read()
        assert text.count('email_name = ""\n\n[bank]') == 1
        with open(path, "w", encoding="utf-8") as f:
            f.write(text.replace('email_name = ""\n\n[bank]',
                                 "\n# The bank, described.\n[bank]"))
        course_mod.save_identity("TEST 101", {"email_name": "Robin"},
                                 root=course_root)
        lines = open(path, encoding="utf-8").read().splitlines()
        at = lines.index('email_name = "Robin"')
        assert lines[at - 1].startswith("professor")
        assert course_mod.email_name("TEST 101", root=course_root) == "Robin"

    def test_a_file_with_none_of_them_gets_them_above_bank(self, tmp_path):
        """No identity line to follow: above `[bank]`, as before."""
        folder = tmp_path / "Bare"
        folder.mkdir()
        (folder / course_mod.CONFIG).write_text(
            '[bank]\npath = "x"\n', encoding="utf-8")
        course_mod.save_identity("Bare", {"email_name": "Robin"},
                                 root=str(tmp_path))
        lines = (folder / course_mod.CONFIG).read_text(
            encoding="utf-8").splitlines()
        assert lines.index('email_name = "Robin"') < lines.index("[bank]")


class TestSettingsHasAFieldForEach:
    """The Settings tab's list is a second copy of `IDENTITY`; held here.
    A key it lacks is a key no one can set from the app."""

    STATIC = os.path.join(os.path.dirname(course_mod.__file__),
                          "gui", "static")

    def test_the_page_s_list_is_identity(self):
        import re
        js = open(os.path.join(self.STATIC, "app.js"),
                  encoding="utf-8").read()
        (listed,) = re.findall(r"const IDENTITY_FIELDS = \[([^\]]*)\]", js)
        assert tuple(re.findall(r'"([^"]+)"', listed)) == course_mod.IDENTITY

    def test_every_key_has_its_input(self):
        html = open(os.path.join(self.STATIC, "index.html"),
                    encoding="utf-8").read()
        for key in course_mod.IDENTITY:
            assert f'id="course-{key}"' in html, key


# ---------------------------------------------------------------- noticing --

class TestABlankCornerIsReported:
    def test_both_missing_are_named(self):
        class Bare:
            semester = ""
            professor = ""
        assert assemble.header_gaps(Bare()) == ["semester", "instructor"]

    def test_one_missing_is_named_alone(self):
        class Half:
            semester = "Fall 26"
            professor = ""
        assert assemble.header_gaps(Half()) == ["instructor"]

    def test_whitespace_is_not_a_value(self):
        """`semester = " "` prints a corner that is still blank."""
        class Spaces:
            semester = "   "
            professor = "\t"
        assert assemble.header_gaps(Spaces()) == ["semester", "instructor"]

    def test_a_complete_course_is_quiet(self):
        assert assemble.header_gaps(Pub()) == []

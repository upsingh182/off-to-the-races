"""Negative controls for tests/html_parse.py and the page checks that use it. Each planted page is bad on purpose and the
named check must see the problem; a check that stops seeing it fails here by name. Python 3 standard library only.
    python3 -m unittest tests.test_html_parse -v
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from html_parse import script_tags, strip_comments, text_of
from test_launch_prep import footer_links, h2_section, h2_texts, script_srcs, visible_text
from test_prototype_static import head_tags

ODD_END_TAGS = ("</script>", "</SCRIPT >", "</script\t\n bar>", "</script foo=bar>", "</script/x>")


class TestVisibleTextControls(unittest.TestCase):
    def test_script_body_is_hidden_and_text_after_it_is_shown_whatever_the_end_tag(self):
        for end in ODD_END_TAGS:
            with self.subTest(end=end):
                t = visible_text("<p>before</p><script>SECRET_SCRIPT_BODY" + end + "<p>after</p>")
                self.assertNotIn("SECRET_SCRIPT_BODY", t)
                self.assertIn("after", t)

    def test_style_body_is_hidden_whatever_the_end_tag(self):
        for end in ("</style>", "</STYLE\t\n x>"):
            with self.subTest(end=end):
                t = visible_text("<style>.x{content:'HIDDEN_CSS'}" + end + "<p>after</p>")
                self.assertNotIn("HIDDEN_CSS", t)
                self.assertIn("after", t)

    def test_comments_are_hidden_all_of_them(self):
        t = visible_text("<p>a</p><!-- HIDDEN_ONE --><p>b</p><!--HIDDEN_TWO--><p>c</p>")
        self.assertEqual(t, "a b c")

    def test_entities_are_decoded(self):
        self.assertEqual(text_of("<p>Tom &amp; Jerry &lt;3</p>"), "Tom & Jerry <3")


class TestStripCommentsControls(unittest.TestCase):
    def test_every_comment_is_removed_not_only_the_first(self):
        out = strip_comments("a<!--1-->b<!--2-->c<!--3-->d")
        self.assertEqual(out, "abcd")

    def test_comment_like_text_inside_a_script_is_kept(self):
        page = "<script>var s = '<!-- not a comment -->';" + "</script\t\n bar><!-- real -->"
        out = strip_comments(page)
        self.assertIn("not a comment", out)
        self.assertNotIn("real", out)

    def test_multi_line_comment_and_line_numbers(self):
        out = strip_comments("line1\n<!-- a\nb\nc -->\nline5<!-- z -->")
        self.assertEqual(out, "line1\n\nline5")

    def test_replacement_text_is_used(self):
        self.assertEqual(strip_comments("a<!--1-->b<!--2-->c", " "), "a b c")


class TestPageCheckControls(unittest.TestCase):
    def test_script_srcs_ignores_a_commented_out_script_and_finds_the_real_one(self):
        page = '<!-- <script src="old.js"></script> --><script src="new.js"></script>'
        self.assertEqual(script_srcs(page), ["new.js"])

    def test_script_tags_sees_an_inline_script_whatever_the_end_tag(self):
        for end in ODD_END_TAGS:
            with self.subTest(end=end):
                tags = script_tags("<script>alert(1)" + end + '<script src="ok.js"></script>')
                self.assertEqual([a.get("src") for a, _ in tags], [None, "ok.js"])
                self.assertEqual(tags[0][1], "alert(1)")

    def test_head_tags_ignores_a_commented_out_tag(self):
        page = '<html><head><!-- <meta http-equiv="refresh"> --><meta charset="utf-8"></head></html>'
        self.assertEqual([t for t, _ in head_tags(page)], ["meta"])

    def test_h2_checks_ignore_a_commented_out_heading_and_keep_two_real_ones(self):
        page = "<!-- <h2>Hidden</h2> --><h2>One</h2><p>a</p><h2>Two</h2><p>b</p>"
        self.assertEqual(h2_texts(page), ["One", "Two"])
        self.assertIn("a", h2_section(page, "one"))
        self.assertIsNone(h2_section(page, "hidden"))

    def test_footer_links_ignore_a_commented_out_link(self):
        page = '<footer><!-- <a href="/old">Old</a> --><a href="/new">New</a></footer>'
        self.assertEqual(footer_links(page), [("/new", "New")])


if __name__ == "__main__":
    unittest.main()

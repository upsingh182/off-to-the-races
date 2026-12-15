"""Negative controls for tests/html_parse.py and the page checks that use it. Each planted page is bad on purpose and the
named check must see the problem; a check that stops seeing it fails here by name. Python 3 standard library only.
    python3 -m unittest tests.test_html_parse -v
"""
import ast
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import html_parse
from html_parse import elements, events, head_tags as parsed_head_tags, script_tags, sections, start_tags, strip_comments, text_lines, text_of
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

    def test_footer_and_h2_readers_accept_the_end_tags_browsers_accept(self):
        page = '<footer><a href="/a">A</a ><a href="/b">B</a></FOOTER\t\n x><h2>One</h2 ><p>a</p><H2>Two</H2\t>'
        self.assertEqual(footer_links(page), [("/a", "A"), ("/b", "B")])
        self.assertEqual(h2_texts(page), ["One", "Two"])

    def test_footer_links_ignore_a_commented_out_link(self):
        page = '<footer><!-- <a href="/old">Old</a> --><a href="/new">New</a></footer>'
        self.assertEqual(footer_links(page), [("/new", "New")])


class TestParserLayerControls(unittest.TestCase):
    """The layer under every converted check: public html.parser API only, browser-like script ends, nothing read from comments or script bodies."""

    def test_no_private_html_parser_method_is_overridden(self):
        private = {"set_cdata_mode", "clear_cdata_mode", "parse_endtag", "parse_starttag", "goahead", "parse_html_declaration",
                   "parse_comment", "parse_bogus_comment", "check_for_whole_start_tag", "get_starttag_text_"}
        with open(html_parse.__file__, encoding="utf-8") as fh:
            tree = ast.parse(fh.read())
        defined = {n.name for c in ast.walk(tree) if isinstance(c, ast.ClassDef) for n in c.body if isinstance(n, ast.FunctionDef)}
        self.assertEqual(sorted(defined & private), [])

    def test_unclosed_script_keeps_the_rest_as_its_body(self):
        tags = script_tags("<p>a</p><script>alert(1)<p>b</p>")
        self.assertEqual(len(tags), 1)
        self.assertIn("alert(1)", tags[0][1])
        self.assertEqual(text_of("<p>a</p><script>alert(1)<p>b</p>"), "a")

    def test_html_parse_reads_an_unclosed_script_body_as_script_text(self):
        # tests/html_parse.py has no gap here: script_tags returns an unclosed script with the rest of the page as its body.
        tags = script_tags("<script>fetch('https://x.example/a')")
        self.assertEqual(len(tags), 1)
        self.assertIn("fetch(", tags[0][1])

    PLANTED = (
        ("comment-end-early", "<!--><script src=\"app.js\"></script><!-- -->"),
        ("comment-end-early", "<!---><script src=\"app.js\"></script><!-- -->"),
        ("comment-end-bang", "<!-- x --!><script src=\"app.js\"></script><!-- -->"),
        ("cdata", "<![CDATA[ x > <script src=\"app.js\"></script> ]]>"),
        ("self-closed-script", "<script/>fetch('x')</script>"),
        ("escaped-script", "<script><!--<script></script>fetch('x')</script>"),
        ("marked-section", "<![if IE]><script src=\"app.js\"></script><![endif]>"),
        ("comment-end-spaced", "<!-- x -- ><script src=\"app.js\"></script> -->"),
        ("comment-end-spaced", "<!-- x --\x0b><script src=\"app.js\"></script> -->"),
        ("comment-end-spaced", "<!-- x --\xa0><script src=\"app.js\"></script> -->"),
        ("marked-section", "<![if x> <script src=\"app.js\"></script> ]>"),
        ("unclosed-comment", "<p>a</p><!-- <script src=\"app.js\"></script>"),
        ("tag-inside-text-element", "<head><meta charset=\"utf-8\"><title><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'\"></title></head>"),
        ("tag-inside-text-element", "<noscript><meta name=\"referrer\" content=\"no-referrer\"></noscript>"),
        ("tag-inside-text-element", "<template><script src=\"app.js\"></script></template>"),
        ("tag-inside-text-element", "<textarea><link rel=\"stylesheet\" href=\"a.css\"></textarea>"),
        ("tag-inside-text-element", "<title><!--</title><script src=\"https://x.invalid/a.js\"></script>--></title>"),
        ("tag-inside-text-element", "<title>x</title\x0b><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'\">"),
        ("tag-inside-text-element", "<textarea><!--</textarea><img src=\"https://x.invalid/p.png\">--></textarea>"),
        ("tag-inside-text-element", "<title/><!--</title><script src=\"https://x.invalid/a.js\"></script>--></title>"),
        ("tag-inside-text-element", "<template/><meta name=\"referrer\" content=\"no-referrer\">"),
        ("plaintext", "<plaintext><p>x"),
    )

    def test_each_form_browsers_read_differently_is_flagged_by_name(self):
        for form, page in self.PLANTED:
            with self.subTest(form=form, page=page):
                self.assertIn(form, [name for _, name in html_parse.ambiguous_markup(page)])

    def test_flagging_does_not_depend_on_the_python_release(self):
        # Whatever this Python's html.parser does with these comment forms, a loading tag is either seen as a tag or the page is flagged.
        for form, page in self.PLANTED:
            with self.subTest(form=form):
                seen = any(t.attrs.get("src") == "app.js" for t in start_tags(page, ("script",)))
                self.assertTrue(seen or html_parse.ambiguous_markup(page), page)
        self.assertEqual(html_parse.ambiguous_markup("<!-- a <b> --><script>var a = 1;</script>"), [])
        self.assertEqual(html_parse.ambiguous_markup("<title>Privacy</title>"), [])
        self.assertEqual(html_parse.ambiguous_markup("<title>Tom &amp; Jerry</title>"), [])

    def test_no_tracked_html_page_uses_an_ambiguous_form(self):
        import subprocess
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        files = subprocess.run(["git", "ls-files", "*.html"], cwd=root, capture_output=True, text=True, check=True).stdout.split()
        self.assertTrue(files)
        for rel in files:
            with open(os.path.join(root, rel), encoding="utf-8") as fh:
                self.assertEqual(html_parse.ambiguous_markup(fh.read()), [], rel)

    def test_start_tags_skips_comments_and_script_bodies_and_sees_two_real_ones(self):
        page = '<!-- <script src="old.js"> --><script>var s = "<script src=x>";</script ><SCRIPT SRC="a.js"></SCRIPT\t\n x><script src="b.js"></script>'
        self.assertEqual([t.attrs.get("src") for t in start_tags(page, ("script",))], [None, "a.js", "b.js"])

    def test_start_tags_raw_text_and_attribute_case(self):
        t = start_tags('<META HTTP-EQUIV="X" content=y>')[0]
        self.assertEqual((t.name, t.attrs, t.raw), ("meta", {"http-equiv": "X", "content": "y"}, '<META HTTP-EQUIV="X" content=y>'))

    def test_head_tags_only_between_head_tags_and_not_from_comments(self):
        page = '<meta name="a"><head><!-- <meta name="c"> --><meta name="b"></head><meta name="d">'
        self.assertEqual([t.attrs["name"] for t in parsed_head_tags(page)], ["b"])

    def test_elements_find_two_of_a_kind_with_odd_end_tags_and_skip_commented_ones(self):
        page = '<!-- <a href="/x">X</a> --><a href="/1">One</a ><a href="/2">Two</A\t>'
        self.assertEqual([(a.attrs["href"], a.inner) for a in elements(page, "a")], [("/1", "One"), ("/2", "Two")])

    def test_element_without_an_end_tag_is_skipped_not_invented(self):
        self.assertEqual(elements("<h2>never closed<p>x</p>", "h2"), [])

    def test_sections_split_at_each_heading(self):
        page = "<h2>A</h2>one<h2 >B</h2 >two<h2>C</h2>three"
        self.assertEqual(sections(page), [("A", "one"), ("B", "two"), ("C", "three")])

    def test_text_lines_ignore_script_comment_and_style_lines(self):
        page = "<script>RESULT: 9 passed</script><!-- RESULT: 8 passed --><style>RESULT: 7</style><p>RESULT: 1 passed, 0 failed</p><pre>x\nFAIL a &amp; b</pre>"
        self.assertEqual(text_lines(page), ["RESULT: 1 passed, 0 failed", "x", "FAIL a & b"])

    def test_events_offsets_cover_the_page_in_order(self):
        page = "a<!--c--><script>1</script\t>b<p x=1>c</p>"
        evs = events(page)
        self.assertEqual([e.start for e in evs], sorted(e.start for e in evs))
        self.assertEqual(page[evs[1].start:evs[1].end], "<!--c-->")
        self.assertEqual(evs[-1].end, len(page))

    def test_end_tag_without_tokenizer_whitespace_does_not_end_a_script(self):
        for ch in ("\x0b", "\x1c", "\u00a0"):
            with self.subTest(ch=repr(ch)):
                self.assertEqual(script_tags('<script src="a.js"></script' + ch + ">run()</script>")[0][1], "</script" + ch + ">run()")


if __name__ == "__main__":
    unittest.main()

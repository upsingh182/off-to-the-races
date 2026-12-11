"""U's approved copy on the privacy page (LEG-4; obligations G13, T3, G16). Each test pins U's exact words (character for character),
read from the rendered text of privacy.html (so "&amp;" in the file is "&" on the page), and the links where U's words have one."""
import html.parser
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
with open(os.path.join(ROOT, "prototype", "privacy.html"), encoding="utf-8") as fh:
    SRC = fh.read()


class Page(html.parser.HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.text, self.links, self._href, self._buf = [], [], None, []

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self._href = dict(attrs)
            self._buf = []

    def handle_endtag(self, tag):
        if tag == "a" and self._href is not None:
            self.links.append((self._href, "".join(self._buf)))
            self._href = None

    def handle_data(self, data):
        self.text.append(data)
        if self._href is not None:
            self._buf.append(data)


P = Page()
P.feed(SRC)
TEXT = re.sub(r"\s+", " ", "".join(P.text))


class TestPrivacyCopy(unittest.TestCase):
    def test_f7_summary_line(self):
        self.assertIn("No ads, trackers or outside fonts. No maps are shown; trip times come from Google Maps.", TEXT)
        self.assertNotIn("no outside fonts or maps", TEXT)  # the old summary line is replaced, not kept beside it

    def test_f5_google_privacy_policy_sentence_and_link(self):
        self.assertIn("Google's Privacy Policy applies to everything Google receives, https://policies.google.com/privacy", TEXT)
        links = [a for a in P.links if a[0].get("href") == "https://policies.google.com/privacy"]
        self.assertEqual(len(links), 1)
        self.assertIn("noopener", links[0][0].get("rel", ""))
        self.assertEqual(links[0][0].get("target"), "_blank")

    def test_f6_bot_check_notice_and_link(self):  # obligation T3
        self.assertIn("Our hosting provider (Cloudflare) may check that you're a person & not a bot. It sees your IP address and browser details, "
                      "and Cloudflare also uses them to improve its bot check. Cloudflare's Turnstile privacy notice applies.", TEXT)
        links = [a for a in P.links if a[0].get("href") == "https://www.cloudflare.com/turnstile-privacy-policy/"]
        self.assertEqual([l[1] for l in links], ["Cloudflare's Turnstile privacy notice"])
        self.assertIn("noopener", links[0][0].get("rel", ""))

    def test_d1_eu_line(self):  # obligation G16
        self.assertIn("Visitors in Europe get a Google Maps link instead of an automatic trip time.", TEXT)


if __name__ == "__main__":
    unittest.main()

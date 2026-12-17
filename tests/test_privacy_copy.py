"""U's approved copy on the privacy page (LEG-4 and the FINAL wording of Dec 11, LEG-2026-12-11-6; obligations G13, T3, G16, R55). Each test pins U's exact words (character for character),
read from the rendered text of privacy.html (so "&amp;" in the file is "&" on the page), and the links where U's words have one."""
import html.parser
import os
import re
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from html_parse import text_of  # noqa: E402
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
        self.assertIn("No ads, trackers or outside fonts. No maps are shown; trip times and nearby cafés come from Google Maps.", TEXT)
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

    # ---- Dec 11 FINAL wording (U: "Yes to all the privacy wording recos"; Legal LEG-2026-12-11-6) ----
    def test_1a_theme_only(self):
        self.assertIn("We save only your theme (light or dark, stored as otr:theme; picking auto removes it), nothing else. It stays until you clear it: "
                      "to remove the theme setting, clear this site's data in your browser settings.", TEXT)

    def test_1b_calendar(self):
        self.assertIn("The calendar file only holds the race name, start area, your race-morning times from arrival onward, your bib pickup place and time "
                      "if the race lists one, and a reminder to check the organizer's site, and, if you picked a café, a Google Maps link to the race through that café. It never includes your starting point. The file is made in your browser and never sent to us.", TEXT)

    def test_1c_google_us(self):
        self.assertIn("Google is a global company headquartered in the United States. Your starting point may be processed in the United States, "
                      "where it may be accessible to authorities there.", TEXT)

    def test_1d_contact_token_in_source_and_filled_at_build(self):
        self.assertIn("Privacy contact at {{PRIVACY_EMAIL}}.", TEXT)
        self.assertNotRegex(SRC, r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[a-z]{2,}")  # the repo holds no address (Legal route a)

    def test_1e_storage_line(self):
        self.assertIn("We do not store your starting point or your IP address. For trip times, your starting point passes through our server to Google. "
                      "To enforce the daily limit, we keep an unreadable daily code made from your connection, deleted each day "
                      "(our host's automatic backup keeps deleted data for up to 7 days).", TEXT)

    def test_1f_weather(self):
        self.assertIn("The race & plan pages retrieve weather from Environment Canada.", TEXT)

    def test_cloudflare_and_github_us_sentences(self):
        self.assertIn("Cloudflare is a US company and may process requests outside Canada, including in the United States, where they may be accessible to authorities there.", TEXT)
        self.assertIn("GitHub and our email forwarding are run by US companies, so what you send may be processed in the United States, where it may be accessible to authorities there.", TEXT)

    def test_last_updated_is_the_ship_date(self):
        self.assertIn("Last updated: December 18, 2026", TEXT)

    def test_dec17_cafe_wording(self):  # U-approved Dec 17, #65
        for want in ["No maps are shown; trip times and nearby cafés come from Google Maps.",
                     "Cafés near the start",
                     "When you look for coffee or breakfast, our server asks Google Maps for cafés near the race start. Google gets the race's start location, not yours, and nothing about you. We don't store the list. Our host's bot check runs first. To enforce the daily limit, we keep an unreadable daily code made from your connection, deleted each day (our host's automatic backup keeps deleted data for up to 7 days).",
                     "it is sent once to Google Maps to work out your trip time, and we never store it. The Google Maps links you tap also carry it. If you pick a café as your stop, Google Maps gets that café together with your starting point to work out your trip time; we keep neither.",
                     "check the organizer's site, and, if you picked a café, a Google Maps link to the race through that café. It never includes your starting point. The file is made",
                     "Sharing your plan",
                     "If you share your plan, the message holds a link to the race on this site and, if you picked a café, a Google Maps link to the race through that café. It never includes your starting point. Where it goes next depends on the app you share with.",
                     "Last updated: December 18, 2026"]:
            self.assertIn(want, TEXT, want)
        self.assertLess(TEXT.index("Trip times"), TEXT.index("Cafés near the start"))
        self.assertLess(TEXT.index("Cafés near the start"), TEXT.index("Calendar files"))
        self.assertLess(TEXT.index("Calendar files"), TEXT.index("Sharing your plan"))

    def test_old_false_lines_are_gone(self):  # LEG-6 Problem 5, plus the full stop (Quality m9) and The Running Directory
        for gone in ["Your race plans are saved only in this browser", "otr:race:", "That's the only thing we save", "A plan is only saved when",
                     "Clear my data", "Use the site without saving anything", "We don't collect information about runners",
                     "collects no personal information from anyone", "your leave-home time, a 15-minute reminder", "Running Directory",
                     "Our code never stores your IP address", "Your choices"]:
            self.assertNotIn(gone, TEXT, gone)
        self.assertIn("The Google Maps links you tap also carry it.", TEXT)

    def test_gap6_terms_say_then_current_versions(self):  # LEG-2026-12-11-7 gap 6 (Google's words)
        with open(os.path.join(ROOT, "prototype", "terms.html"), encoding="utf-8") as fh:
            t = text_of(fh.read())
        self.assertIn("subject to the then-current versions of the Google Maps End User Additional Terms of Service and the Google Privacy Policy", t)

    def test_round10_terms_copy(self):  # U's terms-page copy, approved Dec 14
        with open(os.path.join(ROOT, "prototype", "terms.html"), encoding="utf-8") as fh:
            t = text_of(fh.read())
        for want in ["Last updated: December 14, 2026",
                     "A free planning tool for BC races in 2027. It lists races and helps you work out when to leave home on race morning.",
                     "Facts come from organisers' own websites. Not announced yet means the organiser hasn't published that fact.",
                     "We aren't affiliated with or endorsed by any race, organiser or registration platform, unless we say so.",
                     "Race facts belong to their original sources. We don't grant any licence to reuse them."]:
            self.assertIn(want, t)
        for gone in ["Unconfirmed", "The Running Directory", "credited on each race page", "shows where each fact came from", "Not found"]:
            self.assertNotIn(gone, t, gone)
        with open(os.path.join(ROOT, "prototype", "terms.html"), encoding="utf-8") as fh:
            self.assertIn("<strong>Not announced yet</strong>", fh.read())


if __name__ == "__main__":
    unittest.main()

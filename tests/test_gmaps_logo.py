"""The Google Maps logo files (LEG-4 section 3: "Don't modify the logo in any way"). The two SVGs in prototype/img/ are Google's unmodified
files from Google_Maps_Attribution_Assets.zip (U downloaded it Dec 10, 2026). Their sha256 is pinned here, so an edit to either file fails
this test. Also pinned: the one fill colour in each (journey contrast check uses #5E5E5E and #FFFFFF), no script, link or embedded image,
and that the deploy copy includes both files."""
import hashlib
import os
import re
import subprocess
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PIN = {
    "GoogleMaps_Logo_Gray.svg": ("99a08b570afce8ce830d26aeb93ba287f6ad67387e6219fe381234ad7e4016b5", "#5E5E5E"),
    "GoogleMaps_Logo_White.svg": ("727012e157bc115222e717325d3fb70a3cd1e6ba2407cd320e489285543503ec", "#FFFFFF"),
}


def read(name):
    with open(os.path.join(ROOT, "prototype", "img", name), "rb") as fh:
        return fh.read()


class TestLogoFiles(unittest.TestCase):
    def test_files_are_byte_for_byte_google_s(self):
        for name, (sha, _) in PIN.items():
            self.assertEqual(hashlib.sha256(read(name)).hexdigest(), sha, name)

    def test_one_fill_colour_and_nothing_active_inside(self):
        for name, (_, fill) in PIN.items():
            text = read(name).decode("utf-8")
            self.assertEqual(set(re.findall(r'fill="(#[0-9A-Fa-f]{6})"', text)), {fill}, name)
            for bad in ("<script", "<image", "href=", "onload", "<foreignObject", "<style"):
                self.assertNotIn(bad, text, name + " has " + bad)
            self.assertIn('viewBox="0 0 98 18"', text)

    def test_no_other_logo_variants_are_shipped(self):
        names = sorted(os.listdir(os.path.join(ROOT, "prototype", "img")))
        self.assertEqual(names, sorted(PIN))


class TestDeployCopy(unittest.TestCase):
    def test_build_site_lists_both_files(self):
        with open(os.path.join(ROOT, "scripts", "build_site.py"), encoding="utf-8") as fh:
            src = fh.read()
        for name in PIN:
            self.assertIn('"img/' + name + '"', src)


if __name__ == "__main__":
    unittest.main()

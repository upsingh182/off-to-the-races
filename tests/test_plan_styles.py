"""Plan page styling (PR4): the values in prototype/styles.css are the ones on the boards Plan, PlanResult, PlanTransit,
PlanActive, States (phone) and DPlan (desktop). The browser journey (prototype/tests/journey.cases.js, checks named
plan_css_*) checks what the browser computes; this file pins the written values, including the 1.5px borders that Chrome
draws as 1px at 1x. Each case names the board it comes from."""
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CSS = open(os.path.join(ROOT, "prototype", "styles.css"), encoding="utf-8").read()
PLAN_JS = open(os.path.join(ROOT, "prototype", "views", "plan.js"), encoding="utf-8").read()


def split_media(css):
    """(phone_css, desktop_css): the rules outside any @media, and the body of the plan @media (min-width:1024px) block."""
    marker = "/* plan page, desktop: DPlan"
    i = css.index(marker)
    j = css.index("{", i) + 1
    depth, k = 1, j
    while depth:
        depth += {"{": 1, "}": -1}.get(css[k], 0)
        k += 1
    return css[:i], css[j:k - 1]


PHONE, DESK = split_media(CSS)


def rule(css, selector):
    """The declaration text of the first rule whose selector list is exactly `selector`."""
    m = re.search(r"(?:^|[}\n])\s*" + re.escape(selector) + r"\s*\{([^}]*)\}", css)
    if not m:
        raise AssertionError("no rule for " + selector)
    return m.group(1)


class Base(unittest.TestCase):
    def has(self, css, selector, *decls):
        body = rule(css, selector)
        for d in decls:
            self.assertIn(d, body, selector + " should contain " + d)


class TestPhoneForm(Base):  # board Plan
    def test_title(self):
        self.has(PHONE, ".plan .title", "padding:16px 20px 24px", "gap:8px")
        self.has(PHONE, ".plan .title h1", "font-size:34px", "line-height:38px", "letter-spacing:-.4px")
        self.has(PHONE, ".plan .title .sub", "font-size:17px", "line-height:25px")

    def test_fieldset_card(self):
        self.has(PHONE, ".pform fieldset", "padding:20px", "background:var(--card)", "border-radius:18px", "gap:12px", "min-width:0")
        self.has(PHONE, ".pform legend", "float:left", "width:100%", "font-size:17px", "font-weight:600", "margin-bottom:12px")
        self.has(PHONE, ".pform", "padding:0 20px 40px", "gap:16px")

    def test_fields(self):
        self.has(PHONE, ".pform select,.pform input[type=text],.pform input[type=number]", "height:52px", "border-radius:14px", "border:1px solid var(--muted)", "padding:0 14px", "font-size:17px")
        self.has(PHONE, ".pform #s", "padding:0 10px", "font-size:16px", "min-width:0", "width:100%", "box-sizing:border-box")
        self.has(PHONE, ".pform #om", "width:140px")
        self.has(PHONE, ".pform .lbl", "font-size:15px", "font-weight:600")
        self.has(PHONE, ".pform .lbl.lg", "font-size:17px")
        self.has(PHONE, ".pform label[for=cs]", "margin-top:6px")

    def test_mode_group(self):
        self.has(PHONE, ".segs", "gap:4px", "background:var(--line)", "border-radius:12px", "padding:4px")
        self.has(PHONE, ".seg", "flex:1", "min-height:44px", "border-radius:10px", "font-size:15px")
        self.has(PHONE, ".seg.on", "box-shadow:inset 0 0 0 2px var(--accent)", "font-weight:700", "background:var(--card)")
        self.assertIn('.seg.on::before{content:"✓ ";color:var(--accent)}', PHONE)

    def test_cafe_options(self):
        self.has(PHONE, ".opt", "min-height:56px", "padding:6px 0", "border-top:1px solid var(--line)", "gap:12px", "font-size:17px")
        self.has(PHONE, ".opt input", "width:22px", "height:22px", "margin:0", "flex:none")
        self.has(PHONE, ".oc", "gap:2px")
        self.has(PHONE, ".oc .hint", "font-size:15px", "line-height:21px")

    def test_chips_and_maps_buttons(self):
        self.has(PHONE, ".chip", "min-height:44px", "padding:0 16px", "border-radius:22px", "border:1px solid var(--muted)", "background:var(--card)", "font-size:15px")
        self.assertIn('.chip:has(input:checked){border:2px solid var(--accent);font-weight:700}', PHONE)
        self.assertIn('.chip:has(input:checked)::before{content:"✓ ";color:var(--accent)}', PHONE)
        self.has(PHONE, ".chips", "gap:8px", "flex-wrap:wrap")
        self.has(PHONE, ".maps", "gap:8px")
        self.has(PHONE, ".maps .btn", "min-height:48px", "border-radius:14px", "border:1.5px solid var(--accent)", "font-size:15px", "padding:0")

    def test_notes_and_warm_box(self):
        self.has(PHONE, ".plan .plain.note", "padding:14px 16px", "border-radius:14px", "background:var(--card)", "font-size:15px", "line-height:22px")
        self.has(PHONE, ".plan .plain.warnbox", "padding:12px 14px", "border-radius:12px", "background:var(--warn-bg)", "color:var(--warn-fg)", "font-size:15px", "line-height:22px")
        self.has(PHONE, ".plan .plain.boxp", "border-radius:18px", "padding:20px", "font-size:17px", "line-height:25px")  # States board: .box + .p

    def test_trip_box(self):
        self.has(PHONE, ".trip", "background:var(--card)", "border-radius:18px", "padding:20px", "gap:10px", "border:1.5px solid var(--accent)")
        self.has(PHONE, ".trip h2", "font-size:13px", "font-weight:700", "letter-spacing:.6px", "text-transform:uppercase", "color:var(--accent)")
        self.has(PHONE, ".trip .t1", "font-size:22px", "line-height:28px", "font-weight:800", "letter-spacing:-.3px")
        self.has(PHONE, ".trip .t2", "font-size:17px", "line-height:24px")
        self.has(PHONE, ".trip .t3", "font-size:15px", "line-height:20px", "color:var(--muted)", "font-style:italic")

    def test_finalize_button(self):
        self.has(PHONE, ".btn.pri.fin", "min-height:56px", "border-radius:28px", "font-size:17px", "font-weight:600")

    def test_error_lines_reuse_states_board_rule(self):
        self.has(PHONE, ".err", "font-size:15px", "line-height:22px", "color:var(--err)", "display:flex", "gap:8px", "align-items:flex-start")


class TestPhoneResult(Base):  # boards PlanResult, PlanTransit, PlanActive
    def test_title(self):
        self.has(PHONE, ".plan .title.res", "padding-bottom:20px")
        self.has(PHONE, ".plan .title.res .sub", "color:inherit")
        self.has(PHONE, ".plan .title .eyebrow", "letter-spacing:normal")

    def test_snapshot(self):
        self.has(PHONE, ".plan .snap", "margin:0 20px", "padding:18px", "border-radius:16px", "background:var(--line)", "gap:6px")
        self.has(PHONE, ".plan .snap h2", "font-size:15px", "line-height:20px", "font-weight:700", "color:var(--accent)")
        self.has(PHONE, ".plan .snap .big", "font-size:34px", "line-height:38px", "font-weight:800", "letter-spacing:-.6px")
        self.has(PHONE, ".plan .snap .plain", "font-size:17px", "line-height:24px", "font-weight:600")
        self.has(PHONE, ".plan .snap .tll", "font-size:15px", "font-weight:600", "min-height:44px")

    def test_timeline(self):
        self.has(PHONE, ".pbody", "padding:20px 20px 40px", "gap:16px")
        self.has(PHONE, ".plan .tlc h2", "font-size:19px")
        self.has(PHONE, ".plan .tl", "background:var(--card)", "border-radius:18px", "padding:8px 20px 12px")
        self.has(PHONE, ".plan .step", "display:flex", "gap:16px", "padding:14px 0", "border-top:1px solid var(--line)")
        self.has(PHONE, ".plan .step:first-child", "border-top:0")
        self.has(PHONE, ".plan .t", "flex:0 0 84px", "font-size:17px", "font-weight:700", "font-variant-numeric:tabular-nums")
        self.has(PHONE, ".plan .go .t", "color:var(--accent)")
        self.has(PHONE, ".plan .d", "flex-direction:column", "gap:2px", "font-size:17px", "line-height:24px", "min-width:0")
        self.has(PHONE, ".plan .d .hint.w", "color:var(--warn)")
        self.has(PHONE, ".plan .tln .hint", "font-size:15px", "line-height:20px", "font-style:italic")
        self.has(PHONE, ".plan .pre h3", "font-size:15px", "line-height:20px", "font-weight:700", "color:var(--accent)")

    def test_weather(self):
        self.has(PHONE, ".plan section[aria-labelledby=wx]", "padding:16px 18px", "border-radius:18px", "background:var(--card)", "gap:10px")
        self.has(PHONE, ".wxh", "justify-content:space-between", "align-items:baseline", "gap:12px")
        self.has(PHONE, ".wxm", "gap:16px", "align-items:center")
        self.has(PHONE, ".wxt .big", "font-size:24px", "font-weight:800")
        self.has(PHONE, ".plan .tips", "gap:8px", "font-size:15px", "line-height:22px")
        self.has(PHONE, ".plan .tips li", "padding:10px 12px", "border-radius:12px", "background:var(--line)")
        self.has(PHONE, ".wxb > .hint", "font-size:15px", "line-height:20px")

    def test_rain_animation_values_and_reduced_motion(self):
        self.assertIn("@keyframes fall{0%{transform:translate(0,-2px);opacity:0}25%{opacity:1}100%{transform:translate(-1px,4px);opacity:0}}", CSS)
        self.assertIn("@keyframes cdrift{0%,100%{transform:translateX(0)}50%{transform:translateX(1px)}}", CSS)  # board name "drift" is taken by the home drawing
        self.assertIn(".drop{animation:fall 1.2s linear infinite}", CSS)
        self.assertIn(".plan .d2{animation-delay:.4s}", CSS)
        self.assertIn(".plan .d3{animation-delay:.8s}", CSS)
        self.assertIn(".cloud{animation:cdrift 4s ease-in-out infinite}", CSS)
        self.assertIn("@media (prefers-reduced-motion:reduce){.drop,.cloud{animation:none;opacity:1}}", CSS)
        self.assertIn(".root.paused .cloud,.root.paused .drop{animation-play-state:paused}", CSS)


class TestDesktop(Base):  # board DPlan
    def test_title(self):
        self.has(DESK, ".plan .title h1", "font-size:44px", "line-height:48px", "letter-spacing:-1px", "margin:8px 0 6px")
        self.has(DESK, ".plan .title .sub", "margin:0 0 28px", "font-size:19px", "line-height:28px", "max-width:720px")

    def test_form_card(self):
        self.has(DESK, ".pgrid", "grid-template-columns:minmax(0,1fr) clamp(360px,38%,460px)", "gap:40px", "align-items:start")
        self.has(DESK, ".pform", "background:var(--card)", "border-radius:20px", "padding:24px", "gap:28px")
        self.has(DESK, ".pform fieldset", "padding:0", "background:none", "gap:10px")
        self.has(DESK, ".pform legend", "margin-bottom:10px")
        self.has(DESK, ".pform #s", "padding:0 14px", "font-size:17px")
        self.has(DESK, ".segs", "box-shadow:inset 0 0 0 1px var(--border)")
        self.has(DESK, ".chip", "border:1px solid var(--border)", "position:relative", "cursor:pointer")
        self.has(DESK, ".maps .btn", "min-height:52px", "border-radius:26px", "padding:0 24px")
        self.has(DESK, ".btn.pri.fin", "min-height:52px", "border-radius:26px")
        self.has(DESK, ".pact", "gap:10px")
        self.has(DESK, ".plan .err", "font-weight:600")

    def test_result_column(self):
        self.has(DESK, ".plan .snap", "padding:24px", "border-radius:20px", "background:var(--card-solid)", "border:1.5px solid var(--accent)", "position:sticky", "top:24px", "z-index:2")
        self.has(DESK, ".plan .snap .big", "font-size:36px", "line-height:40px")
        self.has(DESK, ".plan .tlc", "background:var(--card)", "border-radius:20px", "padding:24px")
        self.has(DESK, ".plan .tlc h2", "margin:0 0 4px")
        self.has(DESK, ".plan .step", "padding:12px 0")
        self.has(DESK, ".plan section[aria-labelledby=wx]", "padding:24px", "border-radius:20px", "gap:8px")
        self.has(DESK, ".wxt .big", "font-size:22px")
        self.has(DESK, ".wxm svg", "display:none")
        self.has(DESK, ".plan .tips", "list-style:disc", "padding:0 0 0 18px", "margin-top:4px", "gap:6px")


class TestKept(Base):
    def test_print_rules_still_hide_google_text_and_links(self):
        self.assertIn('@media print{form,.tp,.bgr,.skip,.pz,header nav{display:none}.gtrip,a[href*="origin="],a[href*="saddr="]{display:none}}', CSS)

    def test_card_solid_is_the_dplan_value(self):
        # DPlan defines --card-solid: #FFFFFF light, #141C2E dark and match-my-device dark.
        self.assertIn("--card-solid:#FFFFFF", CSS)
        self.assertEqual(CSS.count("--card-solid:#141C2E"), 2)

    def test_plan_view_has_no_inline_style_and_no_html_strings(self):
        self.assertNotIn("style:", PLAN_JS)
        self.assertNotIn("innerHTML", PLAN_JS)

    def test_classes_the_stylesheet_styles_are_in_the_markup(self):
        for cls in ["pgrid", "pform", "segs", "opts", "oc", "chips", "maps", "trip", "t1", "t2", "t3", "pact", "fin", "snap", "brk", "tll", "pbody", "pcol", "pre",
                    "tln", "wxb", "wxm", "wxt", "wxh", "tips", "go", "warnbox", "boxp", "cloud", "drop"]:
            self.assertIn(cls, PLAN_JS, cls + " is styled but not used by views/plan.js")


DESK_ALL = CSS[CSS.index("/* desktop: DMain and DRace */"):]


class TestFidelityR2(Base):
    """Fidelity review r1 (31 items): each case names the item number in tests/IMPACT.md and the board it comes from."""

    def test_item_3_4_snapshot_sticky_and_solid(self):  # DPlan: position:sticky;top:24px;z-index:2;background:var(--card-solid)
        self.has(DESK, ".plan .snap", "position:sticky", "top:24px", "z-index:2", "background:var(--card-solid)")
        self.has(DESK, "#app:has(.plan.pd)", "overflow:clip")  # a clip, not a scroll box: sticky works against the window

    def test_item_6_paused_panel_keeps_the_warm_box_size(self):  # DPlan: the box in the panel is 15/22 regular, not the 17px bold arrive line
        self.has(DESK, ".plan .snap .plain.warnbox", "font-size:15px", "line-height:22px", "font-weight:400")

    def test_item_5_first_row_keeps_its_divider_on_desktop(self):
        self.has(DESK, ".plan .step:first-child", "border-top:1px solid var(--line)")

    def test_item_8_legend_not_floated_on_desktop(self):
        self.has(DESK, ".pform legend", "float:none", "width:auto", "margin-bottom:10px")

    def test_item_9_each_plan_screen_has_its_board_route(self):
        want = {  # class: (dash, dot seconds, start of path)
            "plan-f": ("2600", "21s", "M420 -33 C 420 92"), "plan-r": ("2912", "20s", "M200 -40 C 200 102"),
            "plan-a": ("2304", "16s", "M420 -40 C 420 97"), "plan-t": ("2304", "16s", "M-30 -40 C -30 97"),
            "plan-d": ("1000", "22s", "M-40 220 C 300 120")}
        for k, (dash, secs, path) in want.items():
            self.assertRegex(CSS, r"\.bgr\." + k + r"[^{]*\.route[^{]*\{stroke-dasharray:" + dash + ";animation:draw-" + (dash if dash != "1000" else "d") + " 7s", k)
            self.assertRegex(CSS, r"\.bgr\." + k + r" \.dot\{offset-path:path\('" + re.escape(path), k)
            self.assertRegex(CSS, r"\.bgr\." + k + r" \.dot\{[^}]*animation:run " + secs + " linear 2s infinite", k)
        app = open(os.path.join(ROOT, "prototype", "app.js"), encoding="utf-8").read()
        for box in ['w: 390, h: 2150, vb: "0 0 390 1600"', 'w: 390, h: 2420, vb: "0 0 390 1820"', 'w: 390, h: 2050, vb: "0 0 390 1440"',
                    'w: 390, h: 2150, vb: "0 0 390 1440"', 'w: "100%", h: 1640, vb: "0 0 1280 1640", par: "xMidYMin slice"']:
            self.assertIn(box, app)
        self.assertIn("(prefers-reduced-motion:reduce){.bgr.bgr .route,.bgr.bgr .dot,.bgr.bgr .topo{animation:none}", CSS)

    def test_item_10_11_no_osm_café_credit_any_more(self):
        # LEG-2 F1: the Overpass café list and its OpenStreetMap credit were removed.
        self.assertNotIn(".osm", CSS)
        # Board r6: the start-area credit is back, only as the timeline's sources footer line (one link, openstreetmap.org/copyright).
        self.assertEqual(PLAN_JS.count("core.OSM_COPYRIGHT_URL"), 1)
        with open(os.path.join(ROOT, "prototype", "lib", "cafes.js"), encoding="utf-8") as f:
            self.assertIn('footOsm: "Start areas: "', f.read())

    def test_item_12_other_minutes_always_shown_as_a_number_field(self):
        self.assertNotIn("st.other ? h(\"div\"", PLAN_JS)
        self.assertIn('type: "number", inputmode: "numeric", min: "1", max: "300", placeholder: "e.g. 50"', PLAN_JS)
        self.has(PHONE, ".pform select,.pform input[type=text],.pform input[type=number]", "height:52px")

    def test_item_13_14_15_error_lines(self):
        self.assertIn('h("p", { class: "s", role: "alert" }, TXT.timeMissing)', PLAN_JS)  # muted .s line, no icon
        self.has(PHONE, ".plan .err.hc", "display:block", "font-weight:600")  # human check: no icon, 600 on the phone
        self.assertIn('class: "err hc"', PLAN_JS)

    def test_item_16_failed_lookup_is_not_a_pause(self):
        self.assertIn('const MANUAL = ["daily", "overnight", "paused", "limit", "region"]', PLAN_JS)
        self.assertNotIn('"unavailable"]', PLAN_JS.split("const MANUAL")[1].split("\n")[0])

    def test_item_17_18_19_missing_states_use_board_words(self):
        for words in ["This drive uses a ferry. Ferry waits aren't in our time, so check BC Ferries sailings.",
                      "We couldn't find that starting point. Try a street address, neighbourhood or postal code.",
                      "This race hasn't announced its start time, so we can't build a timeline yet.", "Check the organizer's site ›"]:
            self.assertIn(words, PLAN_JS)
        self.has(PHONE, ".plan .box a.ns", "min-height:44px", "font-size:17px")
        self.assertIn('"aria-describedby": "s-help s-hint s-err"', PLAN_JS)
        self.assertIn('"aria-invalid"', PLAN_JS)
        self.has(DESK, ".plan .serr", "display:block")  # DPlan: no icon on the starting-point error

    def test_item_1_2_6_desktop_panel_states_use_board_words(self):
        for words in ["Add a starting point, then click Finalize my plan.", "Your leave time appears here.", "Getting your trip time…",
                      "You changed how you're getting there.", "Click Finalize my plan to get your new leave time.",
                      "Fix your starting point to get your leave time.", "See the message under the starting point box.", "Race-day snapshot"]:
            self.assertIn(words, PLAN_JS)
        self.has(DESK, ".plan .snap .st", "font-size:22px", "line-height:28px", "font-weight:700")
        self.assertNotIn("Edit my answers", PLAN_JS.split("function deskView")[1].split("// ---------- the runner's own stop")[0])

    def test_item_7_no_invented_busy_label(self):
        self.assertNotIn("Checking", PLAN_JS)

    def test_item_21_22_desktop_link_markup(self):
        self.assertIn('rel: "noreferrer", target: "_blank" }, plan.dirLabel', PLAN_JS)
        self.assertIn('" (opens in a new tab)"', PLAN_JS)
        self.assertIn("in Google Maps\\u00a0›", PLAN_JS)

    def test_item_23_24_25_28_page_hooks(self):
        self.assertIn('text: "Skip to your plan"', PLAN_JS)
        self.assertIn('"aria-busy"', PLAN_JS)
        self.assertIn('role: "status"', PLAN_JS)
        self.assertIn('id: "ps", tabindex: "-1"', PLAN_JS)
        self.assertIn('desk() ? "tl" : "timeline"', PLAN_JS)

    def test_item_27_finalize_padding(self):
        self.has(PHONE, ".btn.pri.fin", "padding:0")
        self.has(DESK, ".btn.pri.fin", "padding:0 24px")

    def test_item_29_weather_icon_may_shrink_like_the_board(self):
        self.assertNotRegex(PHONE, r"\.wxm svg[^{]*\{flex:none")
        self.assertIn(".plan .err svg{flex:none}", PHONE)  # kept: the board lets the 20px error icon shrink to 4px on long lines (owner question)

    def test_item_31_siblings_of_the_drawing_are_positioned(self):
        self.has(PHONE, ".plan .back,.plan .title,.plan .pform,.plan .snap,.plan .pbody", "position:relative")
        self.has(DESK, ".opt", "position:relative")


if __name__ == "__main__":
    unittest.main()


class TestGoogleMapsAttributionStyle(Base):
    """LEG-4 logo form (Routes policies; obligations G4, G14): the rules that place Google's logo. The computed checks (height, clear space,
    file per theme, contrast, alt text) run in the browser journey (gmp_attr_*); the files themselves are pinned in tests/test_gmaps_logo.py."""

    def rule(self, sel):
        import re
        m = re.search(re.escape(sel) + r"\{([^}]*)\}", CSS)
        self.assertIsNotNone(m, sel)
        return dict(d.split(":", 1) for d in m.group(1).split(";") if d)

    def test_logo_is_18px_high_with_the_ratio_kept(self):
        d = self.rule(".gmp-logo")
        self.assertEqual(d["height"], "18px")
        self.assertEqual(d["width"], "auto")

    def test_clear_space_10_10_10_5_on_a_plain_solid_background(self):
        d = self.rule(".gmp-attr")
        self.assertEqual(d["padding"], "10px 10px 5px")
        self.assertEqual(d["background"], "var(--card-solid)")

    def test_grey_logo_on_light_white_logo_on_dark_and_system_dark(self):
        self.assertIn(".gmp-logo.gd{display:none}", CSS)
        self.assertIn(".root[data-theme=dark] .gmp-logo.gl{display:none}.root[data-theme=dark] .gmp-logo.gd{display:block}", CSS)
        self.assertIn("@media (prefers-color-scheme:dark){.root[data-theme=auto] .gmp-logo.gl{display:none}.root[data-theme=auto] .gmp-logo.gd{display:block}}", CSS)

    def test_the_logo_is_built_in_one_place_with_alt_text_and_the_right_files(self):
        self.assertEqual(PLAN_JS.count('class: "gmp-attr"'), 1)
        self.assertEqual(PLAN_JS.count('alt: "Google Maps"'), 2)
        self.assertIn('src: "/img/GoogleMaps_Logo_Gray.svg"', PLAN_JS)
        self.assertIn('src: "/img/GoogleMaps_Logo_White.svg"', PLAN_JS)

    def test_the_text_form_is_gone(self):
        self.assertNotIn("--gmp-attr", CSS)
        self.assertNotIn('"Google Maps")', PLAN_JS.split("const gmpAttr")[1].split("\n    const TLID")[0])


class TestC2TintPanel(unittest.TestCase):
    """C2 option B (U, Dec 14; Legal LEG-2026-12-14-9): tokens and rules copied from the option B mock-up, the logo files untouched, print still hides .gtrip.
    The computed checks (opaque fill, border, logo per theme, clear space, only Google rows inside) run in the browser journey (c2_panel_*)."""

    def decls(self, sel, css=None):
        import re
        css = CSS if css is None else css
        m = re.search(re.escape(sel) + r"\{([^}]*)\}", css)
        self.assertIsNotNone(m, sel)
        return dict(d.split(":", 1) for d in m.group(1).split(";") if d)

    def test_tokens_light_dark_and_auto(self):
        import re
        light = self.decls(".root")
        self.assertEqual((light["--gtint"], light["--gline"]), ("#E8EEF8", "#6F7C99"))
        for sel in (".root[data-theme=dark]", ".root[data-theme=auto]"):
            m = re.search(re.escape(sel) + r"\{([^}]*)\}", CSS)
            self.assertIsNotNone(m, sel)
            d = dict(x.split(":", 1) for x in m.group(1).split(";") if x)
            self.assertEqual((d["--gtint"], d["--gline"]), ("#1B2A47", "#5F77A3"), sel)
        self.assertIn("@media (prefers-color-scheme:dark){.root[data-theme=auto]{", CSS)  # auto follows the system only inside this query

    def test_panel_values_are_option_b(self):
        d = self.decls(".plan .gpanel")
        self.assertEqual(d["background"], "var(--gtint)")
        self.assertEqual(d["border"], "1px solid var(--gline)")
        self.assertEqual(d["border-radius"], "12px")
        self.assertEqual(d["margin"], "6px -14px 6px")
        self.assertEqual(d["padding"], "0 13px 6px")
        self.assertNotIn("gradient", CSS.split(".plan .gpanel{")[1].split("}")[0])
        a = self.decls(".plan .gpanel .attr")
        self.assertEqual((a["padding"], a["border-top"], a["margin-top"]), ("6px 0 2px", "1px solid var(--gline)", "0"))
        self.assertEqual(self.decls(".plan .gpanel .gmp-attr")["background"], "var(--gtint)")  # logo box: plain solid, same fill as the panel

    def test_logo_clear_space_rule_unchanged(self):
        self.assertEqual(self.decls(".gmp-attr")["padding"], "10px 10px 5px")

    def test_logo_files_byte_identical(self):
        import hashlib
        for name, want in (("Gray", "99a08b57"), ("White", "727012e1")):
            with open(os.path.join(ROOT, "prototype", "img", "GoogleMaps_Logo_%s.svg" % name), "rb") as fh:
                self.assertTrue(hashlib.sha256(fh.read()).hexdigest().startswith(want), name)

    def test_print_still_hides_gtrip_and_drops_the_tint(self):
        self.assertIn(".gtrip,a[href*=\"origin=\"],a[href*=\"saddr=\"]{display:none}", CSS)
        self.assertRegex(CSS, r"@media print\{[^@]*\.gpanel\{[^}]*background:none")

    def test_the_panel_is_built_in_one_place_and_only_for_google_rows(self):
        self.assertEqual(PLAN_JS.count('class: "gpanel"'), 2)  # timeline and snapshot
        self.assertIn("gSub(r)", PLAN_JS)
        self.assertIn("isGoogleRow", PLAN_JS)

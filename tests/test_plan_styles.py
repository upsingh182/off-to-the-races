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
        self.has(PHONE, ".pform select,.pform input[type=text]", "height:52px", "border-radius:14px", "border:1px solid var(--muted)", "padding:0 14px", "font-size:17px")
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
        self.has(PHONE, ".plan #tl h2", "font-size:19px")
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
        self.has(DESK, ".plan .snap", "padding:24px", "border-radius:20px", "background:var(--card)", "border:1.5px solid var(--accent)")
        self.has(DESK, ".plan .snap .big", "font-size:36px", "line-height:40px")
        self.has(DESK, ".plan #tl", "background:var(--card)", "border-radius:20px", "padding:24px")
        self.has(DESK, ".plan #tl h2", "margin:0 0 4px")
        self.has(DESK, ".plan .step", "padding:12px 0")
        self.has(DESK, ".plan section[aria-labelledby=wx]", "padding:24px", "border-radius:20px", "gap:8px")
        self.has(DESK, ".wxt .big", "font-size:22px")
        self.has(DESK, ".wxm svg", "display:none")
        self.has(DESK, ".plan .tips", "list-style:disc", "padding:0 0 0 18px", "margin-top:4px", "gap:6px")


class TestKept(Base):
    def test_print_rules_still_hide_google_text_and_links(self):
        self.assertIn('@media print{form,.tp,.bgr,.skip,.pz,header nav{display:none}.gtrip,a[href*="origin="],a[href*="saddr="]{display:none}}', CSS)

    def test_no_undefined_board_variable(self):
        self.assertNotIn("--card-solid", CSS)  # DPlan uses it but no board defines it (owner question)

    def test_plan_view_has_no_inline_style_and_no_html_strings(self):
        self.assertNotIn("style:", PLAN_JS)
        self.assertNotIn("innerHTML", PLAN_JS)

    def test_classes_the_stylesheet_styles_are_in_the_markup(self):
        for cls in ["pgrid", "pform", "segs", "opts", "oc", "chips", "maps", "trip", "t1", "t2", "t3", "pact", "fin", "snap", "brk", "tll", "pbody", "pcol", "pre",
                    "tln", "wxb", "wxm", "wxt", "wxh", "tips", "go", "warnbox", "boxp", "cloud", "drop"]:
            self.assertIn(cls, PLAN_JS, cls + " is styled but not used by views/plan.js")


if __name__ == "__main__":
    unittest.main()

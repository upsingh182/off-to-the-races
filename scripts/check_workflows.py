#!/usr/bin/env python3
"""Workflow hardening check (stdlib only, no YAML library; rules R19, R33, R39).

For every .github/workflows/*.yml (comment lines are ignored):
  - every `uses:` is local (./) or owner/repo@<40 hex> followed by a version comment
  - top-level `permissions:` exists; no permissions block at any level grants `write`
  - every job has `timeout-minutes`
  - every checkout step has `persist-credentials: false`
  - no `pull_request_target` or `workflow_run` trigger
  - no `${{ github.event... }}` or `${{ github.head_ref }}` text inside a `run:` script or a `with:` input
  - tests.yml mentions no `secrets.` and no `secrets: inherit`
Usage: python3 scripts/check_workflows.py [root]      Exit 1 on any finding. Prints file:line and rule only.
"""
import os
import re
import sys

USES = re.compile(r"^\s*(?:-\s+)?uses:\s*(\S+)(?:\s+#\s*(\S.*))?$")
PINNED = re.compile(r"^[\w.-]+/[\w.-]+(?:/[\w./-]+)?@[0-9a-f]{40}$")
EVENT_TEXT = re.compile(r"\$\{\{[^}]*\bgithub\.(?:event\b|head_ref\b)[^}]*\}\}")


def indent(line):
    return len(line) - len(line.lstrip(" "))


def is_code(line):
    s = line.strip()
    return bool(s) and not s.startswith("#")


def step_block(lines, i):
    """Line indexes of the step that contains line i (a `uses:` line)."""
    start = i
    while start > 0 and not (lines[start].lstrip().startswith("- ") and indent(lines[start]) <= indent(lines[i])):
        start -= 1
    dash = indent(lines[start])
    end = start + 1
    while end < len(lines) and (not is_code(lines[end]) or indent(lines[end]) > dash):
        end += 1
    return range(start, end)


def check_text(name, text):
    """Return (line number, rule) findings for one workflow file's text."""
    lines = text.splitlines()
    out = []
    code = [(n, l) for n, l in enumerate(lines, 1) if is_code(l)]

    # triggers and secrets
    for n, l in code:
        if re.search(r"\b(pull_request_target|workflow_run)\b", l):
            out.append((n, "forbidden-trigger"))
        if name == "tests.yml" and "secrets." in l:
            out.append((n, "secrets-in-tests-workflow"))

    # uses: pinning and checkout
    for idx, l in enumerate(lines):
        if not is_code(l):
            continue
        m = USES.match(l)
        if not m:
            continue
        ref, comment = m.group(1), m.group(2)
        if not ref.startswith("./"):
            if not PINNED.match(ref):
                out.append((idx + 1, "action-not-sha-pinned"))
            elif not comment:
                out.append((idx + 1, "action-missing-version-comment"))
        if re.match(r"actions/checkout@", ref):
            block = "\n".join(lines[j] for j in step_block(lines, idx) if is_code(lines[j]))
            if not re.search(r"persist-credentials:\s*false\b", block):
                out.append((idx + 1, "checkout-persists-credentials"))

    # permissions: top-level must exist; a block at ANY level must not grant write
    if not any(re.match(r"permissions:", l) for _, l in code):
        out.append((1, "no-top-level-permissions"))
    for n, l in code:
        m = re.match(r"^(\s*)(?:-\s+)?permissions:\s*(.*)$", l)
        if not m:
            continue
        ind = len(m.group(1))
        block = [(n, m.group(2))] if m.group(2) else []
        for k in range(n, len(lines)):
            if is_code(lines[k]) and indent(lines[k]) <= ind:
                break
            block.append((k + 1, lines[k]))
        for bn, bl in block:
            if is_code(bl) and re.search(r"\bwrite(-all)?\b", bl):
                out.append((bn, "permissions-write"))

    # jobs and timeouts
    try:
        jobs_at = next(n for n, l in code if re.match(r"jobs:\s*$", l))
    except StopIteration:
        jobs_at = None
    if jobs_at:
        starts = [n for n, l in code if n > jobs_at and indent(l) == 2 and re.match(r"\s{2}[\w-]+:\s*$", l)]
        for k, s in enumerate(starts):
            e = starts[k + 1] if k + 1 < len(starts) else len(lines) + 1
            body = [lines[j - 1] for j in range(s, e) if is_code(lines[j - 1])]
            if not any(re.match(r"\s{4}timeout-minutes:\s*\d+", b) for b in body):
                out.append((s, "job-without-timeout"))

    # event text inside run: scripts and with: inputs (for example actions/github-script)
    for idx, l in enumerate(lines):
        m = re.match(r"^(\s*)(?:-\s+)?(run|with):\s*(.*)$", l)
        if not m or not is_code(l):
            continue
        ind, key, val = len(m.group(1)), m.group(2), m.group(3)
        dash = 2 if l.lstrip().startswith("- ") else 0
        texts = []
        if val and val[0] not in "|>":
            texts.append((idx + 1, val))
        else:
            for j in range(idx + 1, len(lines)):
                if is_code(lines[j]) and indent(lines[j]) <= ind + dash:
                    break
                texts.append((j + 1, lines[j]))
        for n, t in texts:
            if EVENT_TEXT.search(t) and is_code(t):
                out.append((n, "event-text-in-run" if key == "run" else "event-text-in-with"))

    if name == "tests.yml":
        for n, l in code:
            if re.match(r"^\s*secrets:\s*inherit\b", l):
                out.append((n, "secrets-inherit-in-tests-workflow"))
    return sorted(set(out))


def scan_tree(root):
    wf = os.path.join(root, ".github", "workflows")
    hits = []
    if not os.path.isdir(wf):
        return hits
    for fn in sorted(os.listdir(wf)):
        if fn.endswith((".yml", ".yaml")):
            with open(os.path.join(wf, fn), encoding="utf-8") as fh:
                for n, rule in check_text(fn, fh.read()):
                    hits.append((f".github/workflows/{fn}", n, rule))
    return hits


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    root = argv[0] if argv else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    hits = scan_tree(root)
    for rel, n, rule in hits:
        print(f"{rel}:{n}: {rule}")
    print(f"check_workflows: {len(hits)} finding(s)")
    return 1 if hits else 0


if __name__ == "__main__":
    sys.exit(main())

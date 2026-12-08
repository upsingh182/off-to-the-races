#!/usr/bin/env python3
"""Workflow hardening check (stdlib only, no YAML library; rules R19, R33, R39).

For every .github/workflows/*.yml (comment lines are ignored; keys may be quoted):
  - every `uses:` (even in a flow-style step) is local (./) or owner/repo@<40 hex> followed by a version comment
  - top-level `permissions:` exists; no permissions block at any level grants `write`
  - jobs exist (`no-jobs-detected` otherwise) and every job has `timeout-minutes`,
    except reusable-workflow jobs (jobs.<id>.uses), where GitHub does not allow it
  - every checkout step has `persist-credentials: false`
  - no `pull_request_target` or `workflow_run` trigger
  - no `${{ github.event... }}` or `${{ github.head_ref }}` text inside a `run:` script or a `with:` input
  - no workflow mentions `secrets` at all (so no secrets.X, secrets['X'], toJSON(secrets), secrets: inherit),
    except the files in SECRETS_ALLOWED. The rule is keyed on content, not on a file name: any other
    workflow, including a renamed or new one, must stay secrets-free, so a pull_request job cannot gain
    secrets by changing its name. A file joins the allowlist only by editing this script, which is itself
    covered by the workflow/deploy review (Security plus the Tech panel). Current allowlist: security.yml
    (the gitleaks action's GITHUB_TOKEN, plus the Python `secrets` module in its canary) and scans.yml (the
    blocklist job's secret, once U enables it).
  - no workflow files at all is a finding (`no-workflows-found`: a wrong root must not pass)
  - a workflow file that cannot be read as UTF-8 is a finding (`unreadable-file`)
Usage: python3 scripts/check_workflows.py [root] [--non-git (ignored)]      Exit 1 on any finding. Prints file:line and rule only.
"""
import os
import re
import sys

Q = r"[\"']?"
USES = re.compile(r"(?:^|[\s{,\[])" + Q + r"uses" + Q + r"\s*:\s*[\"']?([^\s\"',}#]+)[\"']?")
COMMENT = re.compile(r"\s#\s*(\S.*)$")
PINNED = re.compile(r"^[\w.-]+/[\w.-]+(?:/[\w./-]+)?@[0-9a-f]{40}$")
# Workflow files that may mention `secrets`. Everything else must not.
SECRETS_ALLOWED = frozenset({"scans.yml", "security.yml"})
EVENT_TEXT = re.compile(r"\$\{\{[^}]*\bgithub\.(?:event\b|head_ref\b)[^}]*\}\}")


def key_line(key, extra=r""):
    """Regex for a line that starts a YAML key (optionally a list item, optionally quoted)."""
    return re.compile(r"^(\s*)(?:-\s+)?" + Q + key + Q + r"\s*:" + extra)


def indent(line):
    return len(line) - len(line.lstrip(" "))


def is_code(line):
    s = line.strip()
    return bool(s) and not s.startswith("#")


def step_block(lines, i):
    """Line indexes of the step that contains line i."""
    start = i
    while start > 0 and not (lines[start].lstrip().startswith("- ") and indent(lines[start]) <= indent(lines[i])):
        start -= 1
    dash = indent(lines[start])
    end = start + 1
    while end < len(lines) and (not is_code(lines[end]) or indent(lines[end]) > dash):
        end += 1
    return range(start, end)


def block_after(lines, idx, ind):
    """(line number, text) for the lines nested under lines[idx] (indent greater than ind)."""
    out = []
    for k in range(idx + 1, len(lines)):
        if is_code(lines[k]) and indent(lines[k]) <= ind:
            break
        out.append((k + 1, lines[k]))
    return out


def check_text(name, text):
    """Return (line number, rule) findings for one workflow file's text."""
    lines = text.splitlines()
    out = []
    code = [(n, l) for n, l in enumerate(lines, 1) if is_code(l)]

    for n, l in code:
        if re.search(r"\b(pull_request_target|workflow_run)\b", l):
            out.append((n, "forbidden-trigger"))
        if name not in SECRETS_ALLOWED:
            if re.search(r"\bsecrets\b", l):
                out.append((n, "secrets-in-workflow"))
            if re.match(r"^\s*" + Q + r"secrets" + Q + r"\s*:\s*[\"']?inherit\b", l):
                out.append((n, "secrets-inherit-in-workflow"))

    # uses: pinning and checkout (also flow-style steps such as `- { uses: x@y }`)
    for idx, l in enumerate(lines):
        if not is_code(l):
            continue
        m = USES.search(l)
        if not m:
            continue
        ref = m.group(1)
        cm = COMMENT.search(l[m.end():])
        if not ref.startswith("./"):
            if not PINNED.match(ref):
                out.append((idx + 1, "action-not-sha-pinned"))
            elif not cm:
                out.append((idx + 1, "action-missing-version-comment"))
        if re.match(r"actions/checkout@", ref):
            block = "\n".join(lines[j] for j in step_block(lines, idx) if is_code(lines[j]))
            if not re.search(Q + r"persist-credentials" + Q + r"\s*:\s*[\"']?false\b", block):
                out.append((idx + 1, "checkout-persists-credentials"))

    # permissions: top-level must exist; a block at ANY level must not grant write
    perm_re = key_line("permissions", r"\s*(.*)$")
    if not any(re.match(r"^" + Q + r"permissions" + Q + r"\s*:", l) for _, l in code):
        out.append((1, "no-top-level-permissions"))
    for n, l in code:
        m = perm_re.match(l)
        if not m:
            continue
        block = [(n, m.group(2))] if m.group(2).strip() else []
        block += block_after(lines, n - 1, len(m.group(1)))
        for bn, bl in block:
            if is_code(bl) and re.search(r"\bwrite(-all)?\b", bl):
                out.append((bn, "permissions-write"))

    # jobs and timeouts: the job indent comes from the first key under jobs:
    jobs_idx = next((i for i, l in enumerate(lines) if is_code(l) and re.match(r"^" + Q + r"jobs" + Q + r"\s*:\s*$", l)), None)
    starts = []
    if jobs_idx is not None:
        under = [i for i in range(jobs_idx + 1, len(lines)) if is_code(lines[i])]
        if under and indent(lines[under[0]]) > 0:
            ji = indent(lines[under[0]])
            for i in under:
                if indent(lines[i]) < ji:
                    break
                if indent(lines[i]) == ji and re.match(r"^\s*" + Q + r"[\w.-]+" + Q + r"\s*:", lines[i]):
                    starts.append(i)
    if not starts:
        out.append((jobs_idx + 1 if jobs_idx is not None else 1, "no-jobs-detected"))
    for k, s in enumerate(starts):
        e = starts[k + 1] if k + 1 < len(starts) else len(lines)
        body = [lines[j] for j in range(s + 1, e) if is_code(lines[j])]
        if not body:
            out.append((s + 1, "job-without-timeout"))
            continue
        bi = indent(body[0])
        direct = [b for b in body if indent(b) == bi]
        reusable = any(re.match(r"^\s*" + Q + r"uses" + Q + r"\s*:", b) for b in direct)
        if not reusable and not any(re.match(r"^\s*" + Q + r"timeout-minutes" + Q + r"\s*:\s*\S", b) for b in direct):
            out.append((s + 1, "job-without-timeout"))

    # event text inside run: scripts and with: inputs (for example actions/github-script)
    for idx, l in enumerate(lines):
        m = re.match(r"^(\s*)(?:-\s+)?" + Q + r"(run|with)" + Q + r"\s*:\s*(.*)$", l)
        if not m or not is_code(l):
            continue
        ind, key, val = len(m.group(1)), m.group(2), m.group(3)
        dash = 2 if l.lstrip().startswith("- ") else 0
        texts = []
        if val and val[0] not in "|>":
            texts.append((idx + 1, val))
        else:
            # Inside a block scalar every nested line is script text, including lines that start
            # with "#": Actions fills in ${{ }} before the shell sees the comment. Only lines at or
            # above the key's indent can be real YAML comments.
            texts = [(n, t) for n, t in block_after(lines, idx, ind + dash)
                     if t.strip() and indent(t) > ind + dash]
        for n, t in texts:
            if EVENT_TEXT.search(t):
                out.append((n, "event-text-in-run" if key == "run" else "event-text-in-with"))
    return sorted(set(out))


def scan_tree(root, non_git=False):
    """non_git is accepted for a uniform command line; workflow files are read from the folder directly."""
    wf = os.path.join(root, ".github", "workflows")
    hits = []
    names = sorted(f for f in os.listdir(wf) if f.endswith((".yml", ".yaml"))) if os.path.isdir(wf) else []
    if not names:
        return [(".github/workflows", 0, "no-workflows-found")]
    for fn in names:
        rel = f".github/workflows/{fn}"
        try:
            with open(os.path.join(wf, fn), "rb") as fh:
                data = fh.read()
            text = data.decode("utf-8")
        except (OSError, UnicodeDecodeError):
            hits.append((rel, 1, "unreadable-file"))
            continue
        for n, rule in check_text(fn, text):
            hits.append((rel, n, rule))
    return hits


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    root = [a for a in argv if a != "--non-git"]
    root = root[0] if root else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    hits = scan_tree(root)
    for rel, n, rule in hits:
        print(f"{rel}:{n}: {rule}")
    print(f"check_workflows: {len(hits)} finding(s)")
    return 1 if hits else 0


if __name__ == "__main__":
    sys.exit(main())

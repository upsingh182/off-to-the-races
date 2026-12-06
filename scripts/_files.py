"""Shared file listing and reading for the scanners (stdlib only).

Files come from `git ls-files -z` (read-only) when root is the top of a git work tree, so every tracked file
is scanned and untracked local files (such as generated private data) stay out. Nothing is skipped silently:
  - a symlink is reported as `symlink-skipped` (it is never followed or read);
  - a tracked name that is not valid UTF-8 is reported as `undecodable-name`;
  - a failing `git ls-files` (or no git) is reported as `git-ls-files-failed`, and a root that is not the top
    of a git work tree as `not-a-git-work-tree`: there is no silent fallback to walking the folder.
Walking the folder (everything except .git) happens only when the caller asks for it: non_git=True, which the
scanners expose as the `--non-git` option. The only silent skip is a file with a binary extension that
really contains NUL bytes.
"""
import os
import subprocess

BINARY_EXT = {".png", ".jpg", ".jpeg", ".gif", ".ico", ".pdf", ".woff", ".woff2", ".zip", ".pyc"}


def split_listing(raw):
    """Split `git ls-files -z` output into (valid names, problems). A non-UTF-8 name becomes an `undecodable-name`
    finding whose displayed name has the bad bytes written as \\xNN escapes."""
    names, problems = [], []
    for chunk in raw.split(b"\0"):
        if not chunk:
            continue
        try:
            names.append(chunk.decode("utf-8"))
        except UnicodeDecodeError:
            problems.append((chunk.decode("utf-8", "backslashreplace"), 1, "undecodable-name"))
    return sorted(names), sorted(problems)


def _git_files(root):
    """(tracked names, problems). Problems hold a single finding when git cannot give a trustworthy list."""
    try:
        top = subprocess.run(["git", "rev-parse", "--show-toplevel"], cwd=root, capture_output=True, timeout=30)
    except (OSError, subprocess.SubprocessError):
        return [], [(".", 0, "git-ls-files-failed")]
    if top.returncode != 0 or os.path.realpath(top.stdout.decode("utf-8", "replace").strip()) != os.path.realpath(root):
        return [], [(".", 0, "not-a-git-work-tree")]
    try:
        res = subprocess.run(["git", "ls-files", "-z"], cwd=root, capture_output=True, timeout=60)
    except (OSError, subprocess.SubprocessError):
        return [], [(".", 0, "git-ls-files-failed")]
    if res.returncode != 0:
        return [], [(".", 0, "git-ls-files-failed")]
    return split_listing(res.stdout)


def _walk_files(root):
    out = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d != ".git")
        for d in dirnames:  # os.walk lists a symlink to a folder here but does not follow it
            if os.path.islink(os.path.join(dirpath, d)):
                out.append(os.path.relpath(os.path.join(dirpath, d), root).replace(os.sep, "/"))
        for fn in filenames:
            out.append(os.path.relpath(os.path.join(dirpath, fn), root).replace(os.sep, "/"))
    return sorted(out)


def _is_binary(path):
    if os.path.splitext(path)[1].lower() not in BINARY_EXT:
        return False
    try:
        with open(path, "rb") as fh:
            return b"\0" in fh.read(8192)
    except OSError:
        return False


def scan_files(root, non_git=False):
    """Return (files, problems): the slash-relative paths to scan, and (path, line, rule) findings for everything
    that could not be listed or will not be read."""
    if non_git:
        names, problems = _walk_files(root), []
    else:
        names, problems = _git_files(root)
    files = []
    for rel in names:
        full = os.path.join(root, rel)
        if os.path.islink(full):
            problems.append((rel, 1, "symlink-skipped"))
        elif os.path.isfile(full) and not _is_binary(full):
            files.append(rel)
    return files, sorted(problems)


def iter_files(root, non_git=False):
    """Yield the slash-relative path of every scannable file under root (findings: use scan_files)."""
    return iter(scan_files(root, non_git)[0])


def read_text_checked(path):
    """Return (text, ok). Undecodable bytes are replaced and ok is False; an unreadable file gives ("", False)."""
    try:
        with open(path, "rb") as fh:
            data = fh.read()
    except OSError:
        return "", False
    try:
        return data.decode("utf-8"), True
    except UnicodeDecodeError:
        return data.decode("utf-8", errors="replace"), False


def read_lines(path):
    return read_text_checked(path)[0].splitlines()


def parse_args(argv):
    """(root or None, non_git) from a scanner's command line: [root] [--non-git]."""
    non_git = "--non-git" in argv
    rest = [a for a in argv if a != "--non-git"]
    return (rest[0] if rest else None), non_git

"""Shared file listing and reading for the scanners (stdlib only).

Files come from `git ls-files -z` (read-only) when root is the top of a git work tree, so every tracked file
is scanned and untracked local files (such as generated private data) stay out. Outside a git repo the
folder is walked instead (everything except .git). A tracked file is never skipped, except a file with a
binary extension that really contains NUL bytes.
"""
import os
import subprocess

BINARY_EXT = {".png", ".jpg", ".jpeg", ".gif", ".ico", ".pdf", ".woff", ".woff2", ".zip", ".pyc"}


def _git_files(root):
    """Tracked files (slash-relative), or None when root is not the top of a git work tree."""
    try:
        top = subprocess.run(["git", "rev-parse", "--show-toplevel"], cwd=root, capture_output=True, timeout=30)
        if top.returncode != 0 or os.path.realpath(top.stdout.decode("utf-8", "replace").strip()) != os.path.realpath(root):
            return None
        res = subprocess.run(["git", "ls-files", "-z"], cwd=root, capture_output=True, timeout=60)
    except (OSError, subprocess.SubprocessError):
        return None
    if res.returncode != 0:
        return None
    return sorted(p for p in res.stdout.decode("utf-8", "replace").split("\0") if p)


def _walk_files(root):
    out = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d != ".git")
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


def iter_files(root):
    """Yield the slash-relative path of every scannable file under root."""
    names = _git_files(root)
    if names is None:
        names = _walk_files(root)
    for rel in names:
        full = os.path.join(root, rel)
        if os.path.isfile(full) and not os.path.islink(full) and not _is_binary(full):
            yield rel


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

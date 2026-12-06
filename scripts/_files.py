"""Shared file walker for the scanners (stdlib only)."""
import os

SKIP_DIRS = {".git", "node_modules", "__pycache__", ".wrangler", "dist"}
BINARY_EXT = {".png", ".jpg", ".jpeg", ".gif", ".ico", ".pdf", ".woff", ".woff2", ".zip", ".pyc"}


def ignored_paths(root):
    """Literal, slash-relative paths listed in .gitignore (local-only files such as generated private data)."""
    out = set()
    try:
        with open(os.path.join(root, ".gitignore"), encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if line and not line.startswith(("#", "!")) and not any(c in line for c in "*?[") and not line.endswith("/"):
                    out.add(line)
    except OSError:
        pass
    return out


def iter_files(root):
    """Yield (relative path with forward slashes) for every scannable file under root."""
    skip = ignored_paths(root)
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        for fn in sorted(filenames):
            rel = os.path.relpath(os.path.join(dirpath, fn), root).replace(os.sep, "/")
            if rel in skip or os.path.splitext(fn)[1].lower() in BINARY_EXT:
                continue
            yield rel


def read_lines(path):
    try:
        with open(path, encoding="utf-8") as fh:
            return fh.read().splitlines()
    except (OSError, UnicodeDecodeError):
        return []

#!/usr/bin/env python3
"""Local test server for the browser pages (journey, timeline): python3 scripts/serve_local.py [PORT] [DIRECTORY]

Why this exists (Quality B2, Dec 10, 2026): `python3 -m http.server` listens with a backlog of 5, and each journey frame asks for about
15 scripts at once, so the operating system sometimes dropped a connection and a script never loaded. This is the same server
(standard library, files only, 127.0.0.1 only) with a connection queue of 128. Nothing else is different. No network beyond this machine.
"""
import functools
import http.server
import os
import sys

QUEUE = 128
HOST = "127.0.0.1"


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = QUEUE


def make(port, directory):
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=directory)
    return Server((HOST, port), handler)


def main(argv):
    port = int(argv[1]) if len(argv) > 1 else 8765
    directory = os.path.abspath(argv[2]) if len(argv) > 2 else os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "prototype")
    make(port, directory).serve_forever()


if __name__ == "__main__":
    main(sys.argv)

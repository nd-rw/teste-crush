#!/usr/bin/env python3
"""Small static file server for Teste Crush (LAN-friendly dev server).

Python's `python3 -m http.server` uses HTTP/1.0 and a very small listen
backlog. Mobile browsers open many parallel asset connections, which can stall
or look like "server stopped responding" over Wi-Fi. This server uses HTTP/1.1
keep-alive, a threaded handler and a larger connection queue.
"""
import argparse
import functools
import http.server
import os
import socket
import sys


class Handler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def log_message(self, fmt, *args):
        if not self.path.startswith("/progress.json"):
            super().log_message(fmt, *args)


class Server(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = 128


def lan_ip():
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("192.0.2.1", 9))
            return sock.getsockname()[0]
    except OSError:
        return None


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    parser = argparse.ArgumentParser(description="Serve Teste Crush locally and on the LAN")
    parser.add_argument("--bind", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=4173)
    parser.add_argument("--directory", default=root)
    args = parser.parse_args()

    handler = functools.partial(Handler, directory=args.directory)
    with Server((args.bind, args.port), handler) as httpd:
        ip = lan_ip()
        print(f"Serving Teste Crush at http://127.0.0.1:{args.port}/", flush=True)
        if ip and args.bind in ("0.0.0.0", ""):
            print(f"LAN URL: http://{ip}:{args.port}/", flush=True)
        print(f"Directory: {args.directory}", flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nStopped.", file=sys.stderr)


if __name__ == "__main__":
    main()

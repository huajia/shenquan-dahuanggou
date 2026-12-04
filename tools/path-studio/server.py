"""Serve the local vector editor and, optionally, a built project inspector."""
import argparse
import json
import re
import sys
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import BoundedSemaphore
from urllib.parse import parse_qs, urlsplit
from trace import trace

EDITOR = Path(__file__).with_name("index.html")
SLOTS = BoundedSemaphore(1)


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, mime, data):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        route = urlsplit(self.path).path
        if route == "/":
            return self.reply(200, "text/html; charset=utf-8", EDITOR.read_bytes())
        if route == "/capabilities":
            import os
            return self.reply(200,"application/json",json.dumps({"subjectMask":bool(os.environ.get("MOBILESAM_SOURCE") and os.environ.get("MOBILESAM_CHECKPOINT"))}).encode())
        root = Path(__file__).resolve().parents[2]
        if route.startswith(("/tools/path-studio/", "/vendor/rigby2d-0.5.0/")):
            from urllib.parse import unquote
            file = (root / unquote(route).lstrip("/")).resolve()
            allowed = [root/"tools/path-studio",root/"vendor/rigby2d-0.5.0"]
            if file.is_file() and file.suffix in (".js", ".mjs") and any(file.is_relative_to(folder) for folder in allowed):
                return self.reply(200,"text/javascript; charset=utf-8",file.read_bytes())
        if route.startswith("/preview/") and self.server.preview:
            from urllib.parse import unquote
            import mimetypes
            folder = self.server.preview.resolve()
            file = (folder/unquote(route[len("/preview/"): ] or "index.html")).resolve()
            if file.is_file() and file.is_relative_to(folder):
                return self.reply(200,mimetypes.guess_type(file)[0] or "application/octet-stream",file.read_bytes())
        return self.send_error(404)

    def do_POST(self):
        parsed = urlsplit(self.path)
        local = f"127.0.0.1:{self.server.server_port}"
        if parsed.path not in ("/trace","/rig-vectors") or self.headers.get("Host") != local or self.headers.get("Origin") not in (None,"http://"+local):
            return self.send_error(403)
        if not SLOTS.acquire(blocking=False):
            return self.reply(429,"text/plain; charset=utf-8","上一张图正在描摹，请稍后重试。".encode())
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 32*1024*1024:
                return self.send_error(413)
            if parsed.path=="/rig-vectors":
                from rig_vectors import read_layers
                vectors=read_layers(self.rfile.read(length))
                return self.reply(200,"application/json",json.dumps(vectors,separators=(",",":")).encode())
            q = parse_qs(parsed.query)
            crop = [int(n) for n in q["crop"][0].split(",")] if "crop" in q else None
            asset = trace(self.rfile.read(length), crop=crop, mode=q.get("mode",["color"])[0],
                          edge=int(q.get("edge",["1024"])[0]), colors=int(q.get("colors",["16"])[0]),
                          threshold=int(q.get("threshold",["150"])[0]), subject=q.get("subject",["0"])[0]=="1")
            data = json.dumps(asset, separators=(",",":")).encode()
            self.reply(200,"application/json",data)
        except (ValueError, OSError, ET.ParseError) as e:
            self.reply(400,"text/plain; charset=utf-8",str(e).encode())
        except Exception as e:
            print(str(e), file=sys.stderr)
            self.reply(500,"text/plain; charset=utf-8","描摹失败，可缩小选区或降低精度后重试。".encode())
        finally:
            SLOTS.release()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=43876)
    parser.add_argument("--preview", type=Path)
    args = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1",args.port), Handler)
    server.preview = args.preview
    server.serve_forever()

"""Token-free relay for Astra Launcher text chat.

The service stores public Minecraft profile UUIDs/names and chat messages. It
does not receive Microsoft/Xbox/Minecraft access tokens.
"""
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import sqlite3
import time
import uuid
import urllib.error
import urllib.request
from urllib.parse import parse_qs, urlsplit

DB_PATH = Path(os.environ.get("CHAT_DB_PATH", str(Path(__file__).parent / "chat.sqlite3")))
UUID_RE = re.compile(r"^[a-f0-9]{32}$")
NAME_RE = re.compile(r"^[A-Za-z0-9_]{1,16}$")
MAX_BODY = 4096
MAX_MESSAGE = 1200
RETENTION_SECONDS = 30 * 24 * 60 * 60
ALLOWED_WEB_ORIGINS = {"https://astralauncher.com", "https://www.astralauncher.com"}


@contextmanager
def db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB_PATH, timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("CREATE TABLE IF NOT EXISTS contacts(owner_uuid TEXT NOT NULL,peer_uuid TEXT NOT NULL,peer_name TEXT NOT NULL,added_at INTEGER NOT NULL,PRIMARY KEY(owner_uuid,peer_uuid))")
    con.execute("CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,sender_uuid TEXT NOT NULL,sender_name TEXT NOT NULL,recipient_uuid TEXT NOT NULL,recipient_name TEXT NOT NULL,body TEXT NOT NULL,created_at INTEGER NOT NULL,read_at INTEGER)")
    con.execute("CREATE INDEX IF NOT EXISTS messages_pair_time ON messages(sender_uuid,recipient_uuid,created_at)")
    con.execute("CREATE INDEX IF NOT EXISTS messages_recipient_time ON messages(recipient_uuid,created_at)")
    con.execute("DELETE FROM messages WHERE created_at < ?", (int(time.time()) - RETENTION_SECONDS,))
    try:
        yield con
        con.commit()
    except Exception:
        con.rollback()
        raise
    finally:
        con.close()


def clean_uuid(value):
    value = str(value or "").replace("-", "").lower()
    if not UUID_RE.fullmatch(value):
        raise ValueError("Invalid Minecraft profile ID.")
    return value


class Handler(BaseHTTPRequestHandler):
    server_version = "AstraChatRelay/1"

    def send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        origin = self.headers.get("Origin")
        if origin in ALLOWED_WEB_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        origin = self.headers.get("Origin")
        if origin not in ALLOWED_WEB_ORIGINS:
            return self.send_json(403, {"error": "Web origin is not allowed."})
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Max-Age", "600")
        self.send_header("Vary", "Origin")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def read_json(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ValueError("Invalid request size.")
        if length < 2 or length > MAX_BODY:
            raise ValueError("Invalid request size.")
        value = json.loads(self.rfile.read(length))
        if not isinstance(value, dict):
            raise ValueError("Invalid request body.")
        return value

    def do_GET(self):
        parsed = urlsplit(self.path)
        query = parse_qs(parsed.query)
        if parsed.path == "/health":
            return self.send_json(200, {"ok": True, "service": "Astra chat relay"})
        if parsed.path == "/v1/profile":
            name = query.get("name", [""])[0].strip()
            if not NAME_RE.fullmatch(name):
                return self.send_json(400, {"error": "Enter a valid Minecraft Java profile name."})
            url = "https://api.minecraftservices.com/minecraft/profile/lookup/name/" + name
            request = urllib.request.Request(url, headers={"User-Agent": "AstraLauncherChatTest/1"})
            try:
                with urllib.request.urlopen(request, timeout=10) as response:
                    profile = json.loads(response.read(32768))
            except urllib.error.HTTPError as exc:
                if exc.code == 404:
                    return self.send_json(404, {"error": "No Minecraft Java profile was found with that name."})
                return self.send_json(502, {"error": "Minecraft profile lookup is unavailable."})
            except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
                return self.send_json(502, {"error": "Minecraft profile lookup is unavailable."})
            profile_id = clean_uuid(profile.get("id"))
            profile_name = str(profile.get("name") or "")
            if not NAME_RE.fullmatch(profile_name):
                return self.send_json(502, {"error": "Minecraft Services returned an invalid profile."})
            return self.send_json(200, {"uuid": profile_id, "name": profile_name})
        if parsed.path == "/v1/contacts":
            try:
                uid = clean_uuid(query.get("profile_uuid", [""])[0])
            except ValueError as exc:
                return self.send_json(400, {"error": str(exc)})
            merged = {}
            with db() as con:
                for row in con.execute("SELECT peer_uuid AS uuid,peer_name AS name,0 AS unread FROM contacts WHERE owner_uuid=?", (uid,)):
                    merged[row["uuid"]] = dict(row)
                for row in con.execute("SELECT sender_uuid AS uuid,sender_name AS name,COUNT(*) AS unread FROM messages WHERE recipient_uuid=? AND read_at IS NULL GROUP BY sender_uuid,sender_name", (uid,)):
                    merged.setdefault(row["uuid"], dict(row))["unread"] = row["unread"]
                for row in con.execute("SELECT sender_uuid,sender_name,recipient_uuid,recipient_name FROM messages WHERE sender_uuid=? OR recipient_uuid=?", (uid, uid)):
                    peer = row["recipient_uuid"] if row["sender_uuid"] == uid else row["sender_uuid"]
                    name = row["recipient_name"] if row["sender_uuid"] == uid else row["sender_name"]
                    merged.setdefault(peer, {"uuid": peer, "name": name, "unread": 0})
            return self.send_json(200, {"contacts": sorted(merged.values(), key=lambda item: item["name"].casefold())})
        if parsed.path == "/v1/messages":
            try:
                uid = clean_uuid(query.get("profile_uuid", [""])[0])
                peer = clean_uuid(query.get("peer_uuid", [""])[0])
                if uid == peer:
                    raise ValueError("Invalid chat contact.")
            except ValueError as exc:
                return self.send_json(400, {"error": str(exc)})
            now = int(time.time())
            with db() as con:
                rows = con.execute("SELECT * FROM messages WHERE (sender_uuid=? AND recipient_uuid=?) OR (sender_uuid=? AND recipient_uuid=?) ORDER BY created_at,rowid LIMIT 250", (uid, peer, peer, uid)).fetchall()
                con.execute("UPDATE messages SET read_at=? WHERE recipient_uuid=? AND sender_uuid=? AND read_at IS NULL", (now, uid, peer))
            return self.send_json(200, {"messages": [dict(row) for row in rows]})
        return self.send_json(404, {"error": "Not found."})

    def do_POST(self):
        try:
            data = self.read_json()
            if self.path == "/v1/contacts":
                owner = clean_uuid(data.get("owner_uuid"))
                peer = clean_uuid(data.get("peer_uuid"))
                owner_name, peer_name = data.get("owner_name"), data.get("peer_name")
                if owner == peer or not NAME_RE.fullmatch(str(owner_name or "")) or not NAME_RE.fullmatch(str(peer_name or "")):
                    raise ValueError("Invalid chat contact.")
                with db() as con:
                    con.execute("INSERT INTO contacts VALUES(?,?,?,?) ON CONFLICT(owner_uuid,peer_uuid) DO UPDATE SET peer_name=excluded.peer_name", (owner, peer, peer_name, int(time.time())))
                return self.send_json(201, {"ok": True})
            if self.path != "/v1/messages":
                return self.send_json(404, {"error": "Not found."})
            sender = clean_uuid(data.get("sender_uuid"))
            recipient = clean_uuid(data.get("recipient_uuid"))
            sender_name, body = data.get("sender_name"), data.get("body")
            body = body.strip() if isinstance(body, str) else ""
            if sender == recipient or not NAME_RE.fullmatch(str(sender_name or "")):
                raise ValueError("Invalid chat profile.")
            if not body or len(body) > MAX_MESSAGE:
                raise ValueError(f"Message must contain 1 to {MAX_MESSAGE} characters.")
            now = int(time.time())
            with db() as con:
                recent = con.execute("SELECT COUNT(*) FROM messages WHERE sender_uuid=? AND created_at>?", (sender, now - 60)).fetchone()[0]
                if recent >= 30:
                    return self.send_json(429, {"error": "Message rate limit reached. Try again shortly."})
                contact = con.execute("SELECT peer_name FROM contacts WHERE owner_uuid=? AND peer_uuid=?", (sender, recipient)).fetchone()
                if not contact:
                    incoming = con.execute("SELECT sender_name FROM messages WHERE sender_uuid=? AND recipient_uuid=? ORDER BY created_at DESC LIMIT 1", (recipient, sender)).fetchone()
                    if not incoming:
                        return self.send_json(403, {"error": "Add this profile to contacts before messaging."})
                    peer_name = incoming["sender_name"]
                    con.execute("INSERT INTO contacts VALUES(?,?,?,?)", (sender, recipient, peer_name, now))
                else:
                    peer_name = contact["peer_name"]
                message_id = uuid.uuid4().hex
                con.execute("INSERT INTO messages VALUES(?,?,?,?,?,?,?,NULL)", (message_id, sender, sender_name, recipient, peer_name, body, now))
            return self.send_json(201, {"id": message_id, "created_at": now})
        except (ValueError, TypeError, json.JSONDecodeError) as exc:
            return self.send_json(400, {"error": str(exc)[:160]})
        except sqlite3.Error:
            return self.send_json(503, {"error": "Chat storage is temporarily unavailable."})

    def log_message(self, fmt, *args):
        return


if __name__ == "__main__":
    with db():
        pass
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "10000"))), Handler).serve_forever()

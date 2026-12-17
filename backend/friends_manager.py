import base64
import hashlib
import hmac
import json
import os
import secrets
import threading
import time
from pathlib import Path
from typing import Callable

import requests

import auth_manager
import launcher_core
from config_store import DATA_DIR, INSTANCES_DIR, ensure_dirs, load_json, save_json

FRIENDS_FILE = DATA_DIR / "friends.json"
RELAY_BASE = "https://ntfy.sh"
HEADERS = {"User-Agent": "PCatLauncher/1.0"}


def _default_friends_data() -> dict:
    raw = secrets.token_hex(4).upper()
    code = f"PCAT-{raw[:4]}-{raw[4:]}"
    return {
        "my_code": code,
        "display_name": "",
        "friends": [],
        "messages": {},
        "seen_ids": [],
        "last_poll_ts": 0,
    }


def _load_friends() -> dict:
    ensure_dirs()
    data = load_json(FRIENDS_FILE, _default_friends_data)
    if not data.get("my_code"):
        raw = secrets.token_hex(4).upper()
        data["my_code"] = f"PCAT-{raw[:4]}-{raw[4:]}"
        save_json(FRIENDS_FILE, data)
    data.setdefault("friends", [])
    data.setdefault("messages", {})
    data.setdefault("seen_ids", [])
    return data


def _save_friends(data: dict) -> None:
    if len(data.get("seen_ids", [])) > 400:
        data["seen_ids"] = data["seen_ids"][-400:]
    save_json(FRIENDS_FILE, data)


def _norm_code(code: str) -> str:
    return code.strip().upper()


def _dm_topic(code_a: str, code_b: str) -> str:
    a, b = sorted([_norm_code(code_a), _norm_code(code_b)])
    digest = hashlib.sha256(f"{a}|{b}|pcat_dm_v1".encode("utf-8")).hexdigest()[:28]
    return f"pcat_dm_{digest}"


def _presence_topic(code: str) -> str:
    digest = hashlib.sha256(f"{_norm_code(code)}|pcat_pres_v1".encode("utf-8")).hexdigest()[:24]
    return f"pcat_pres_{digest}"


def _pair_key(code_a: str, code_b: str) -> bytes:
    a, b = sorted([_norm_code(code_a), _norm_code(code_b)])
    return hashlib.sha256(f"PCatSharedKey|{a}|{b}".encode("utf-8")).digest()


def _encrypt_payload(key: bytes, obj: dict) -> str:
    plain = json.dumps(obj, ensure_ascii=False).encode("utf-8")
    nonce = os.urandom(16)
    cipher = bytearray(len(plain))
    counter = 0
    pos = 0
    while pos < len(plain):
        block = hashlib.sha256(key + nonce + counter.to_bytes(4, "big")).digest()
        take = min(len(block), len(plain) - pos)
        for i in range(take):
            cipher[pos + i] = plain[pos + i] ^ block[i]
        pos += take
        counter += 1
    mac = hmac.new(key, nonce + bytes(cipher), hashlib.sha256).digest()
    blob = nonce + mac + bytes(cipher)
    return base64.urlsafe_b64encode(blob).decode("ascii")


def _decrypt_payload(key: bytes, token: str) -> dict | None:
    try:
        blob = base64.urlsafe_b64decode(token.encode("ascii"))
        if len(blob) < 48:
            return None
        nonce = blob[:16]
        mac = blob[16:48]
        cipher = blob[48:]
        expected = hmac.new(key, nonce + cipher, hashlib.sha256).digest()
        if not hmac.compare_digest(mac, expected):
            return None
        plain = bytearray(len(cipher))
        counter = 0
        pos = 0
        while pos < len(cipher):
            block = hashlib.sha256(key + nonce + counter.to_bytes(4, "big")).digest()
            take = min(len(block), len(cipher) - pos)
            for i in range(take):
                plain[pos + i] = cipher[pos + i] ^ block[i]
            pos += take
            counter += 1
        return json.loads(bytes(plain).decode("utf-8"))
    except Exception:
        return None


def get_my_display_name() -> str:
    data = _load_friends()
    if data.get("display_name"):
        return data["display_name"]
    accs = auth_manager.list_accounts()
    active = next((a for a in accs["accounts"] if a["id"] == accs["active_id"]), None)
    return active["username"] if active else "PurpleCat"


def get_friends_state() -> dict:
    data = _load_friends()
    now = int(time.time())
    friends_out = []
    for f in data["friends"]:
        last_seen = int(f.get("last_seen") or 0)
        is_online = (now - last_seen) < 90
        msgs = data["messages"].get(f["code"], [])
        friends_out.append({
            "code": f["code"],
            "name": f.get("name") or f["code"],
            "online": is_online,
            "status_text": f.get("status_text") or ("У мережі" if is_online else "Не в мережі"),
            "last_seen": last_seen,
            "unread": int(f.get("unread") or 0),
            "last_message": msgs[-1]["text"] if msgs else "",
        })
    return {
        "my_code": data["my_code"],
        "display_name": get_my_display_name(),
        "friends": friends_out,
        "messages": data["messages"],
    }


def set_display_name(name: str) -> dict:
    data = _load_friends()
    data["display_name"] = name.strip()[:20]
    _save_friends(data)
    return get_friends_state()


def remove_friend(friend_code: str) -> dict:
    code = _norm_code(friend_code)
    data = _load_friends()
    data["friends"] = [f for f in data["friends"] if f["code"] != code]
    data["messages"].pop(code, None)
    _save_friends(data)
    return get_friends_state()


def mark_chat_read(friend_code: str) -> dict:
    code = _norm_code(friend_code)
    data = _load_friends()
    for f in data["friends"]:
        if f["code"] == code:
            f["unread"] = 0
    _save_friends(data)
    return get_friends_state()


def send_chat_message(friend_code: str, text: str, kind: str = "text", payload: dict | None = None) -> dict:
    code = _norm_code(friend_code)
    clean = text.strip()
    if not clean and kind == "text":
        raise ValueError("Повідомлення не може бути порожнім.")

    data = _load_friends()
    if not any(f["code"] == code for f in data["friends"]):
        raise ValueError("Друга не знайдено.")

    my_code = data["my_code"]
    my_name = get_my_display_name()
    msg_id = secrets.token_hex(8)
    msg_obj = {
        "id": msg_id,
        "from_code": my_code,
        "sender_name": my_name,
        "text": clean,
        "kind": kind,
        "payload": payload,
        "ts": int(time.time()),
    }

    topic = _dm_topic(my_code, code)
    token = _encrypt_payload(_pair_key(my_code, code), msg_obj)
    resp = requests.post(f"{RELAY_BASE}/{topic}", data=token.encode("utf-8"), headers=HEADERS, timeout=12)
    resp.raise_for_status()

    data["seen_ids"].append(msg_id)
    data["messages"].setdefault(code, []).append(msg_obj)
    data["messages"][code] = data["messages"][code][-200:]
    _save_friends(data)
    return get_friends_state()


def build_share_pack_payload(instance_id: str) -> dict:
    inst = launcher_core.get_instance(instance_id)
    mods_dir = INSTANCES_DIR / instance_id / ".minecraft" / "mods"
    hashes: list[str] = []
    if mods_dir.is_dir():
        for f in mods_dir.iterdir():
            if f.is_file() and f.name.endswith(".jar"):
                h = hashlib.sha1(f.read_bytes()).hexdigest()
                hashes.append(h)

    project_ids: list[str] = []
    if hashes:
        try:
            r = requests.post(
                "https://api.modrinth.com/v2/version_files",
                json={"hashes": hashes, "algorithm": "sha1"},
                headers={"User-Agent": "PCatLauncher/1.0"},
                timeout=15,
            )
            if r.status_code == 200:
                mapping = r.json()
                seen = set()
                for v in mapping.values():
                    pid = v.get("project_id")
                    if pid and pid not in seen:
                        seen.add(pid)
                        project_ids.append(pid)
        except Exception:
            pass

    return {
        "name": inst["name"],
        "mc_version": inst["mc_version"],
        "loader": inst.get("loader", "vanilla"),
        "loader_version": inst.get("loader_version", ""),
        "project_ids": project_ids,
    }


def publish_presence(status_text: str) -> None:
    data = _load_friends()
    my_code = data["my_code"]
    topic = _presence_topic(my_code)
    payload = {
        "code": my_code,
        "name": get_my_display_name(),
        "status_text": status_text,
        "ts": int(time.time()),
    }
    try:
        requests.post(
            f"{RELAY_BASE}/{topic}",
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers=HEADERS,
            timeout=8,
        )
    except Exception:
        pass


def poll_updates(active_chat_code: str | Callable[[], str] = "") -> tuple[dict, list[dict]]:
    data = _load_friends()
    my_code = data["my_code"]
    seen = set(data.get("seen_ids", []))
    new_msgs: list[dict] = []
    changed = False

    for f in data["friends"]:
        code = f["code"]
        # 1. Presence
        try:
            ptopic = _presence_topic(code)
            r = requests.get(f"{RELAY_BASE}/{ptopic}/json?poll=1&since=2m", headers=HEADERS, timeout=8)
            if r.status_code == 200 and r.text.strip():
                lines = [ln for ln in r.text.strip().splitlines() if ln.strip()]
                for ln in reversed(lines):
                    ev = json.loads(ln)
                    if ev.get("event") == "message" and ev.get("message"):
                        p = json.loads(ev["message"])
                        if p.get("code") == code:
                            if p.get("name") and f.get("name") != p["name"]:
                                f["name"] = p["name"]
                                changed = True
                            ts = int(p.get("ts") or 0)
                            if ts > int(f.get("last_seen") or 0):
                                f["last_seen"] = ts
                                f["status_text"] = p.get("status_text") or "У мережі"
                                changed = True
                            break
        except Exception:
            pass

        # 2. Direct Messages
        try:
            dtopic = _dm_topic(my_code, code)
            r = requests.get(f"{RELAY_BASE}/{dtopic}/json?poll=1&since=12h", headers=HEADERS, timeout=8)
            if r.status_code == 200 and r.text.strip():
                key = _pair_key(my_code, code)
                for ln in r.text.strip().splitlines():
                    if not ln.strip():
                        continue
                    ev = json.loads(ln)
                    if ev.get("event") != "message" or not ev.get("message"):
                        continue
                    msg_obj = _decrypt_payload(key, ev["message"])
                    if not msg_obj or not msg_obj.get("id"):
                        continue
                    mid = msg_obj["id"]
                    if mid in seen:
                        continue
                    seen.add(mid)
                    data["seen_ids"].append(mid)
                    if msg_obj.get("from_code") == code:
                        data["messages"].setdefault(code, []).append(msg_obj)
                        data["messages"][code] = data["messages"][code][-200:]
                        active = active_chat_code() if callable(active_chat_code) else active_chat_code
                        if _norm_code(active) != code:
                            f["unread"] = int(f.get("unread") or 0) + 1
                        if msg_obj.get("sender_name"):
                            f["name"] = msg_obj["sender_name"]
                        new_msgs.append(msg_obj)
                        changed = True
        except Exception:
            pass

    if changed:
        _save_friends(data)
    return get_friends_state(), new_msgs

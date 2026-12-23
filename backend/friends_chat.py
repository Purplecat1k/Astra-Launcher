"""Microsoft-licensed-profile chat client. Only public UUIDs/names and text are sent."""
import re
from urllib.parse import quote

import requests

import auth_manager

CHAT_RELAY = "https://astra-launcherastra-launcher-chat.onrender.com"
NAME_RE = re.compile(r"^[A-Za-z0-9_]{1,16}$")
UUID_RE = re.compile(r"^[a-f0-9]{32}$")


def _active():
    data = auth_manager.list_accounts()
    account = next((item for item in data.get("accounts", []) if item.get("id") == data.get("active_id")), None)
    if not account or account.get("demo_only"):
        raise PermissionError("Sign in with a licensed Minecraft Java account to use chat.")
    uid = str(account.get("uuid") or "").replace("-", "").lower()
    if not UUID_RE.fullmatch(uid):
        raise PermissionError("The active Minecraft profile is invalid. Sign in again.")
    return {"uuid": uid, "name": account["username"]}


def _request(method, path, **kwargs):
    try:
        response = requests.request(method, CHAT_RELAY + path, timeout=(5, 12), **kwargs)
        try:
            payload = response.json()
        except ValueError:
            payload = {}
        if response.status_code >= 400:
            raise RuntimeError(str(payload.get("error") or f"Chat service returned HTTP {response.status_code}.")[:180])
        if not isinstance(payload, dict):
            raise RuntimeError("Chat service returned invalid data.")
        return payload
    except requests.RequestException as exc:
        raise RuntimeError("Could not reach the chat service. Check your connection and try again.") from exc


def add_contact(username):
    active = _active()
    username = str(username or "").strip()
    if not NAME_RE.fullmatch(username):
        raise ValueError("Enter a valid Minecraft Java profile name.")
    try:
        response = requests.get("https://api.minecraftservices.com/minecraft/profile/lookup/name/" + quote(username),
                               headers={"User-Agent": "AstraLauncher"}, timeout=(5, 12))
        if response.status_code == 404:
            raise ValueError("No Minecraft Java profile was found with that name.")
        response.raise_for_status()
        profile = response.json()
    except requests.RequestException as exc:
        raise RuntimeError("Could not look up that Minecraft profile. Check your connection and try again.") from exc
    peer_uuid = str(profile.get("id") or "").replace("-", "").lower()
    peer_name = profile.get("name")
    if not UUID_RE.fullmatch(peer_uuid) or not isinstance(peer_name, str) or not NAME_RE.fullmatch(peer_name):
        raise RuntimeError("Minecraft Services returned an invalid profile.")
    if peer_uuid == active["uuid"]:
        raise ValueError("You cannot add your own profile.")
    _request("POST", "/v1/contacts", json={"owner_uuid": active["uuid"], "owner_name": active["name"],
                                             "peer_uuid": peer_uuid, "peer_name": peer_name})
    return {"uuid": peer_uuid, "name": peer_name}


def contacts():
    active = _active()
    result = _request("GET", "/v1/contacts", params={"profile_uuid": active["uuid"]})
    contacts = result.get("contacts")
    if not isinstance(contacts, list):
        raise RuntimeError("Chat service returned invalid contacts.")
    return contacts


def thread(peer_uuid):
    active = _active()
    peer_uuid = str(peer_uuid or "").replace("-", "").lower()
    if not UUID_RE.fullmatch(peer_uuid) or peer_uuid == active["uuid"]:
        raise ValueError("Invalid chat contact.")
    result = _request("GET", "/v1/messages", params={"profile_uuid": active["uuid"], "peer_uuid": peer_uuid})
    messages = result.get("messages")
    if not isinstance(messages, list):
        raise RuntimeError("Chat service returned invalid messages.")
    return messages


def send_message(peer_uuid, body):
    active = _active()
    peer_uuid = str(peer_uuid or "").replace("-", "").lower()
    body = str(body or "").strip()
    if not UUID_RE.fullmatch(peer_uuid) or peer_uuid == active["uuid"]:
        raise ValueError("Select a valid chat contact.")
    if not body or len(body) > 1200:
        raise ValueError("Messages must contain 1–1200 characters.")
    return _request("POST", "/v1/messages", json={"sender_uuid": active["uuid"], "sender_name": active["name"],
                                                   "recipient_uuid": peer_uuid, "body": body})

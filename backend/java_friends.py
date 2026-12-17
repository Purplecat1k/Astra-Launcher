"""Manage Java Edition friend requests using the signed-in Minecraft profile."""
import re
import threading
import time
from email.utils import parsedate_to_datetime
from urllib.parse import quote

import requests

import ai_language
import auth_manager

_URL = "https://api.minecraftservices.com/friends"
_PROFILE_LOOKUPS = (
    "https://api.minecraftservices.com/minecraft/profile/lookup/name/",
    "https://api.mojang.com/users/profiles/minecraft/",
)
_NAME = re.compile(r"[A-Za-z0-9_]{1,16}")
_UUID = re.compile(r"[a-fA-F0-9]{32}")
_ETAG = re.compile(r'(?:W/)?"[\x21\x23-\x7e]{0,200}"')
_SESSION_LOCK = threading.Lock()
_verified_account = None
_verified_until = 0.0
_ERRORS = {
    "signin": ("Увійди через Microsoft, щоб відкрити друзів Java Edition.", "Sign in with Microsoft to open your Java Edition friends.", "Melde dich mit Microsoft an, um deine Java-Edition-Freunde zu öffnen."),
    "name": ("Введи нік Minecraft: Java Edition.", "Enter a Minecraft: Java Edition profile name.", "Gib einen Minecraft: Java Edition-Profilnamen ein."),
    "profile": ("Профіль друга недійсний.", "Invalid friend profile.", "Ungültiges Freundesprofil."),
    "unavailable": ("Список друзів Minecraft зараз недоступний.", "Minecraft friends are currently unavailable.", "Die Minecraft-Freundesliste ist derzeit nicht verfügbar."),
    "not_found": ("Minecraft не знаходить профіль Java Edition «{name}». Перевір актуальний нік друга в грі.", "Minecraft couldn’t find a Java Edition profile named {name}. Check your friend’s current in-game name.", "Minecraft findet kein Java-Edition-Profil namens {name}. Prüfe den aktuellen Spielernamen."),
    "lookup_unavailable": ("Не вдалося перевірити нік у Minecraft. Спробуй ще раз пізніше.", "Couldn’t verify the name with Minecraft. Try again later.", "Der Name konnte bei Minecraft nicht überprüft werden. Versuche es später erneut."),
    "UNKNOWN_PROFILE": (
        "Minecraft знайшов профіль, але список друзів Java може бути не активований. Попроси друга відкрити Minecraft Java 26.2 або новішу версію та ввімкнути список друзів і приймання заявок у налаштуваннях мережевої гри.",
        "Minecraft found the profile, but its Java Friends List may not be enabled. Ask your friend to open Minecraft Java 26.2 or later and enable the Friends List and incoming requests in Online Options.",
        "Minecraft hat das Profil gefunden, aber die Java-Freundesliste ist möglicherweise nicht aktiviert. Bitte deinen Freund, Minecraft Java 26.2 oder neuer zu öffnen und die Freundesliste sowie eingehende Anfragen unter Online-Optionen einzuschalten.",
    ),
    "account_changed": ("Активний акаунт змінився. Відкрий список друзів знову.", "The active account changed. Reopen the friends list.", "Das aktive Konto hat gewechselt. Öffne die Freundesliste erneut."),
    "request_not_confirmed": ("Minecraft не підтвердив надсилання заявки.", "Minecraft did not confirm the friend request.", "Minecraft hat die Freundschaftsanfrage nicht bestätigt."),
    "NOT_FRIENDS": ("Заявка або контакт більше недоступні. Онови список.", "The request or contact is no longer available. Refresh the list.", "Die Anfrage oder der Kontakt ist nicht mehr verfügbar. Aktualisiere die Liste."),
    "CANNOT_ADD_SELF": ("Не можна додати себе.", "You can’t add yourself.", "Du kannst dich nicht selbst hinzufügen."),
    "ALREADY_FRIENDS": ("Цей гравець уже у списку друзів.", "This player is already in your friends list.", "Dieser Spieler steht bereits auf deiner Freundesliste."),
    "INVITE_REJECTED": (
        "Цей гравець вимкнув запити в друзі. Нехай увімкне «Дозволити запити» в налаштуваннях мережевої гри Minecraft.",
        "That player has disabled friend requests. They can enable “Allow Requests” in Minecraft’s Online Options.",
        "Dieser Spieler hat Freundschaftsanfragen deaktiviert. Er kann „Anfragen erlauben“ in den Online-Optionen von Minecraft einschalten.",
    ),
    "denied": ("Minecraft не дозволив цю дію. Перевір налаштування друзів і конфіденційності.", "Minecraft didn’t allow this action. Check your friend and privacy settings.", "Minecraft hat diese Aktion abgelehnt. Prüfe die Freundes- und Datenschutzeinstellungen."),
    "rate": ("Забагато запитів. Спробуй трохи пізніше.", "Too many requests. Try again in a moment.", "Zu viele Anfragen. Versuche es gleich noch einmal."),
}


def _error(key, **params):
    index = {"uk": 0, "en": 1, "de": 2}[ai_language.language()]
    return _ERRORS[key][index].format(**params)


def _read_profiles(data, key):
    items = data.get(key, [])
    if not isinstance(items, list):
        raise ValueError(_error("unavailable"))
    result = []
    for item in items:
        if not isinstance(item, dict):
            continue
        profile_id = str(item.get("profileId") or "").replace("-", "")
        name = str(item.get("name") or item.get("profileName") or "")
        if _UUID.fullmatch(profile_id) and _NAME.fullmatch(name):
            result.append({"id": profile_id.lower(), "name": name})
    return result


def _account(expected_id=None):
    global _verified_account, _verified_until
    with _SESSION_LOCK:
        current_id = auth_manager.list_accounts().get("active_id")
        if expected_id and current_id != expected_id:
            raise ValueError(_error("account_changed"))
        if not current_id:
            _verified_account = None
            raise PermissionError(_error("signin"))
        if (_verified_account and _verified_account["id"] == current_id
                and time.monotonic() < _verified_until):
            return _verified_account
        try:
            account = auth_manager.get_launch_credentials()
        except PermissionError as exc:
            raise PermissionError(_error("signin")) from exc
        except (OSError, RuntimeError) as exc:
            raise RuntimeError(_error("unavailable")) from exc
        if account["id"] != current_id or auth_manager.list_accounts().get("active_id") != current_id:
            raise ValueError(_error("account_changed"))
        _verified_account = account
        _verified_until = time.monotonic() + 300
        return account


def _forget_account(account):
    global _verified_account
    with _SESSION_LOCK:
        if _verified_account is account:
            _verified_account = None


def _retry_after(response):
    value = response.headers.get("Retry-After", "")
    try:
        return max(0, int(value))
    except (TypeError, ValueError):
        try:
            return max(0, round(parsedate_to_datetime(value).timestamp() - time.time()))
        except (TypeError, ValueError, OverflowError):
            return 0


def _request(update=None, *, etag=None, expected_id=None):
    account = _account(expected_id)
    headers = {"Authorization": "Bearer " + account["token"],
               "Accept": "application/json", "User-Agent": "PCatLauncher"}
    try:
        if update is None:
            if isinstance(etag, str) and _ETAG.fullmatch(etag):
                headers["If-None-Match"] = etag
            response = requests.get(_URL, headers=headers, timeout=10, allow_redirects=False)
        else:
            response = requests.put(_URL, headers=headers, json=update, timeout=10, allow_redirects=False)
        base_result = {"account_id": account["id"], "retry_after": _retry_after(response)}
        if response.status_code == 304 and update is None and "If-None-Match" in headers:
            return {**base_result, "not_modified": True}
        if response.status_code == 401:
            _forget_account(account)
            raise PermissionError(_error("signin"))
        if response.status_code == 429:
            if update is None:
                return {**base_result, "error": _error("rate"), "retry_after": base_result["retry_after"] or 60}
            raise RuntimeError(_error("rate"))
        if response.status_code not in (200, 400, 403, 404):
            raise RuntimeError(_error("unavailable"))
        try:
            data = response.json()
        except ValueError as exc:
            raise ValueError(_error("unavailable")) from exc
        if not isinstance(data, dict):
            raise ValueError(_error("unavailable"))
        if response.status_code != 200:
            details = data.get("details")
            status = details.get("status") if isinstance(details, dict) else None
            key = status if isinstance(status, str) and status in _ERRORS else (
                "denied" if response.status_code == 403 else "unavailable"
            )
            raise FriendRequestError(key)
        revision = response.headers.get("ETag", "")
        return {
            **base_result,
            "etag": revision if _ETAG.fullmatch(revision) else "",
            "friends": _read_profiles(data, "friends"),
            "incoming": _read_profiles(data, "incomingRequests"),
            "outgoing": _read_profiles(data, "outgoingRequests"),
        }
    except requests.RequestException as exc:
        raise RuntimeError(_error("unavailable")) from exc


class FriendRequestError(ValueError):
    def __init__(self, status):
        self.status = status
        super().__init__(_error(status))


def list_friends(etag=None, account_id=None):
    return _request(etag=etag, expected_id=account_id)


def _lookup_profile(name):
    not_found = 0
    rate_limited = False
    for base in _PROFILE_LOOKUPS:
        try:
            response = requests.get(
                base + quote(name, safe=""),
                headers={"Accept": "application/json", "User-Agent": "PCatLauncher"},
                timeout=(4, 6), allow_redirects=False,
            )
            if response.status_code in (204, 404):
                not_found += 1
                continue
            if response.status_code == 429:
                rate_limited = True
                continue
            if response.status_code != 200:
                continue
            profile = response.json()
            if not isinstance(profile, dict):
                continue
            profile_id = str(profile.get("id") or "").replace("-", "")
            canonical_name = str(profile.get("name") or "")
            if _UUID.fullmatch(profile_id) and canonical_name.casefold() == name.casefold():
                return profile_id.lower(), canonical_name
        except (requests.RequestException, ValueError):
            continue

    if not_found == len(_PROFILE_LOOKUPS):
        raise ValueError(_error("not_found", name=name))
    if rate_limited:
        raise RuntimeError(_error("rate"))
    raise RuntimeError(_error("lookup_unavailable"))


def add_by_name(name, account_id=None):
    name = str(name or "").strip()
    if not _NAME.fullmatch(name):
        raise ValueError(_error("name"))
    profile_id, canonical_name = _lookup_profile(name)
    try:
        snapshot = change_request(profile_id, True, account_id)
    except FriendRequestError as exc:
        if exc.status != "UNKNOWN_PROFILE":
            raise
        # A rejected UUID update had no effect. Retry through the same official service
        # using the exact current spelling of the verified profile.
        snapshot = _request({"name": canonical_name, "updateType": "ADD"}, expected_id=account_id)
    peer = next((
        item for key in ("outgoing", "friends") for item in snapshot[key]
        if item["id"] == profile_id or item["name"].casefold() == canonical_name.casefold()
    ), None)
    if peer is None:
        raise RuntimeError(_error("request_not_confirmed"))
    return snapshot


def change_request(profile_id, add, account_id=None):
    profile_id = str(profile_id or "").replace("-", "")
    if not _UUID.fullmatch(profile_id):
        raise ValueError(_error("profile"))
    return _request({"profileId": profile_id.lower(), "updateType": "ADD" if add else "REMOVE"},
                    expected_id=account_id)

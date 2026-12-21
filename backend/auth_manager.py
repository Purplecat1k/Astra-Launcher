"""Microsoft OAuth with PKCE, verified ownership, and official Demo access."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import re
import threading
import time
from urllib.parse import urlsplit

import minecraft_launcher_lib as mll
import requests

from config_store import get_accounts_data, get_settings, save_accounts_data

ENTITLEMENTS_URL = "https://api.minecraftservices.com/entitlements/mcstore"
PROFILE_URL = "https://api.minecraftservices.com/minecraft/profile"
REDIRECT_HOST = "localhost"
MICROSOFT_CLIENT_ID = "b7cc587b-2bce-418f-9641-ef13c9c85556"
_LOGIN_CANCEL_EVENT = threading.Event()
_CALLBACK_TIMEOUT = 300


def _localized_auth_message(uk: str, en: str, de: str) -> str:
    language = str(get_settings().get("language") or "en").lower().split("-")[0]
    return {"uk": uk, "en": en, "de": de}.get(language, en)


def _minecraft_token_from_microsoft(oauth_token: str) -> str:
    xbl = mll.microsoft_account.authenticate_with_xbl(oauth_token)
    xbl_claims = (xbl.get("DisplayClaims") or {}).get("xui") or []
    if not xbl_claims or not xbl_claims[0].get("uhs"):
        raise PermissionError("Microsoft did not provide a valid Xbox sign-in.")
    xsts = mll.microsoft_account.authenticate_with_xsts(xbl["Token"])
    minecraft_auth = mll.microsoft_account.authenticate_with_minecraft(
        xbl_claims[0]["uhs"], xsts["Token"]
    )
    access_token = minecraft_auth.get("access_token")
    if not isinstance(access_token, str) or not access_token:
        raise PermissionError("Minecraft Services did not finish Microsoft authentication.")
    return access_token


def _safe_profile(access_token):
    headers = {"Authorization": f"Bearer {access_token}", "Accept": "application/json",
               "User-Agent": "AstraLauncher/1.2.7"}
    try:
        entitlements = requests.get(ENTITLEMENTS_URL, headers=headers, timeout=15)
        entitlements.raise_for_status()
        items = entitlements.json().get("items", [])
        if not isinstance(items, list) or not any(
            isinstance(item, dict) and item.get("name") in {"product_minecraft", "game_minecraft"}
            for item in items
        ):
            raise PermissionError("Цей Microsoft-акаунт не має ліцензії Minecraft: Java Edition.")

        response = requests.get(PROFILE_URL, headers=headers, timeout=15)
        response.raise_for_status()
        profile = response.json()
    except PermissionError:
        raise
    except requests.Timeout as exc:
        raise RuntimeError("Minecraft Services не відповіли вчасно. Перевір інтернет і спробуй ще раз.") from exc
    except requests.RequestException as exc:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        if status in (401, 403):
            raise PermissionError("Microsoft не підтвердила право цього акаунта на Minecraft.") from exc
        raise RuntimeError("Не вдалося перевірити ліцензію через Minecraft Services.") from exc
    except (ValueError, TypeError, AttributeError) as exc:
        raise RuntimeError("Minecraft Services повернули некоректну відповідь.") from exc

    if not isinstance(profile, dict) or profile.get("error") == "NOT_FOUND":
        raise PermissionError("У цього акаунта немає профілю Minecraft: Java Edition.")
    name = profile.get("name")
    uid = str(profile.get("id") or "").replace("-", "").lower()
    if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9_]{1,16}", name):
        raise PermissionError("Minecraft Services не підтвердили профіль гравця.")
    if not re.fullmatch(r"[a-f0-9]{32}", uid):
        raise PermissionError("Minecraft Services не підтвердили UUID профілю.")
    return {**profile, "id": uid, "name": name}


def list_accounts() -> dict:
    data = get_accounts_data()
    accounts = [{"id": acc["id"], "type": acc.get("type", "microsoft"),
                 "demo_only": bool(acc.get("demo_only")), "username": acc["username"],
                 "uuid": acc["uuid"]} for acc in data["accounts"]]
    active = data.get("active_id")
    if not any(account["id"] == active for account in accounts):
        active = accounts[0]["id"] if accounts else None
    return {"active_id": active, "accounts": accounts}


def set_active_account(account_id: str) -> dict:
    data = get_accounts_data()
    if not any(account["id"] == account_id for account in data["accounts"]):
        raise ValueError("Microsoft-акаунт не знайдено.")
    data["active_id"] = account_id
    save_accounts_data(data)
    return list_accounts()


def remove_account(account_id: str) -> dict:
    data = get_accounts_data()
    data["accounts"] = [account for account in data["accounts"] if account["id"] != account_id]
    if data.get("active_id") == account_id:
        data["active_id"] = data["accounts"][0]["id"] if data["accounts"] else None
    save_accounts_data(data)
    return list_accounts()


def _configured_client_id(client_id: str = "") -> str:
    requested = str(client_id or "").strip()
    if requested and requested.lower() != MICROSOFT_CLIENT_ID:
        raise ValueError("Astra Launcher uses its configured Microsoft application ID.")
    return MICROSOFT_CLIENT_ID


def _callback_server():
    callback_received = threading.Event()
    callback_url = []
    server = None

    class CallbackHandler(BaseHTTPRequestHandler):
        def do_GET(self):
            expected_host = f"{REDIRECT_HOST}:{server.server_port}"
            if self.headers.get("Host", "").lower() != expected_host.lower():
                self.send_error(400)
                return
            parsed = urlsplit(self.path)
            if parsed.path != "/" or not parsed.query:
                self.send_error(400)
                return
            callback_url.append(f"{redirect_uri}{self.path}")
            callback_received.set()
            body = ("<!doctype html><meta charset=utf-8><title>Sign-in complete</title>"
                    "<p>Microsoft sign-in complete. You can return to Astra Launcher.</p>").encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format, *args):
            # Request paths contain the one-time OAuth authorization code.
            return

    try:
        server = HTTPServer((REDIRECT_HOST, 0), CallbackHandler)
    except OSError as exc:
        raise RuntimeError("Не вдалося відкрити локальне вікно повернення Microsoft-входу.") from exc
    server.timeout = 1
    redirect_uri = f"http://{REDIRECT_HOST}:{server.server_port}"
    return server, callback_received, callback_url, redirect_uri


def begin_microsoft_login(client_id: str = "") -> dict:
    client_id = _configured_client_id(client_id)
    _LOGIN_CANCEL_EVENT.clear()
    server, event, callback_url, redirect_uri = _callback_server()
    try:
        login_url, state, verifier = mll.microsoft_account.get_secure_login_data(client_id, redirect_uri)
    except Exception as exc:
        server.server_close()
        raise RuntimeError("Не вдалося підготувати захищений вхід Microsoft із PKCE.") from exc
    return {"client_id": client_id, "login_url": login_url, "state": state,
            "verifier": verifier, "server": server, "event": event,
            "callback_url": callback_url, "redirect_uri": redirect_uri}


def cancel_microsoft_login() -> None:
    _LOGIN_CANCEL_EVENT.set()


def discard_login_session(session: dict) -> None:
    server = session.get("server")
    if server:
        server.server_close()


def complete_microsoft_login(session: dict) -> dict:
    server = session["server"]
    try:
        deadline = time.monotonic() + _CALLBACK_TIMEOUT
        while time.monotonic() < deadline and not session["event"].is_set():
            if _LOGIN_CANCEL_EVENT.is_set():
                raise RuntimeError("Вхід Microsoft скасовано.")
            server.handle_request()
        if not session["event"].is_set() or not session["callback_url"]:
            raise TimeoutError("Час очікування входу Microsoft вичерпано. Спробуй ще раз.")
        try:
            auth_code = mll.microsoft_account.parse_auth_code_url(session["callback_url"][0], session["state"])
            tokens = mll.microsoft_account.get_authorization_token(
                session["client_id"], None, session["redirect_uri"], auth_code, session["verifier"]
            )
            minecraft_token = _minecraft_token_from_microsoft(tokens["access_token"])
            store = mll.microsoft_account.get_store_information(minecraft_token)
            if not isinstance(store, dict) or not isinstance(store.get("items"), list):
                raise RuntimeError("Minecraft Services returned invalid ownership data.")
            entitled = any(
                isinstance(item, dict) and item.get("name") in {"product_minecraft", "game_minecraft"}
                for item in store["items"]
            )
            profile = mll.microsoft_account.get_profile(minecraft_token)
        except Exception as exc:
            raise PermissionError(_localized_auth_message(
                "Не вдалося перевірити вхід Microsoft. Перевір Client ID та інтернет і спробуй ще раз.",
                "Microsoft sign-in could not be verified. Check the Client ID and internet connection, then try again.",
                "Die Microsoft-Anmeldung konnte nicht überprüft werden. Prüfe Client-ID und Internetverbindung und versuche es erneut.",
            )) from exc

        profile_valid = (
            isinstance(profile, dict)
            and isinstance(profile.get("name"), str)
            and re.fullmatch(r"[A-Za-z0-9_]{1,16}", profile["name"])
            and re.fullmatch(r"[a-fA-F0-9-]{32,36}", str(profile.get("id") or ""))
        )
        if entitled and profile_valid:
            profile = {**profile, "id": str(profile["id"]).replace("-", "").lower()}
            _save_microsoft(profile, minecraft_token, tokens.get("refresh_token"))
        elif not entitled and profile_valid:
            _save_microsoft_demo(
                profile, minecraft_token, tokens.get("refresh_token")
            )
        elif not entitled and isinstance(profile, dict) and profile.get("error") == "NOT_FOUND":
            raise PermissionError(_localized_auth_message(
                "У цього Microsoft-акаунта ще немає Java-профілю. Створи його на офіційному сайті Minecraft, а тоді спробуй демо ще раз.",
                "This Microsoft account has no Java profile yet. Create one on the official Minecraft website, then try the Demo again.",
                "Für dieses Microsoft-Konto gibt es noch kein Java-Profil. Erstelle es auf der offiziellen Minecraft-Website und versuche die Demo erneut.",
            ))
        else:
            raise PermissionError(_localized_auth_message(
                "Не вдалося підтвердити офіційний Java-профіль цього Microsoft-акаунта.",
                "Minecraft Services could not confirm this Microsoft account's official Java profile.",
                "Minecraft Services konnten das offizielle Java-Profil dieses Microsoft-Kontos nicht bestätigen.",
            ))
        return list_accounts()
    finally:
        server.server_close()
        _LOGIN_CANCEL_EVENT.clear()


def _save_microsoft(profile, access_token, refresh_token):
    account_id = "msa:" + profile["id"]
    if not isinstance(access_token, str) or not access_token or not isinstance(refresh_token, str) or not refresh_token:
        raise RuntimeError("Microsoft не повернула токен для безпечного збереження входу.")
    data = get_accounts_data()
    demo_account_id = "msa-demo:" + profile["id"]
    data["accounts"] = [
        account for account in data["accounts"]
        if account["id"] not in {account_id, demo_account_id}
    ]
    data["accounts"].append({
        "id": account_id, "type": "microsoft", "username": profile["name"],
        "uuid": profile["id"], "access_token": access_token,
        "refresh_token": refresh_token, "updated_at": int(time.time()),
    })
    data["active_id"] = account_id
    save_accounts_data(data)


def _save_microsoft_demo(profile, access_token, refresh_token):
    profile_uuid = str(profile["id"]).replace("-", "").lower()
    account_id = "msa-demo:" + profile_uuid
    if not isinstance(access_token, str) or not access_token or not isinstance(refresh_token, str) or not refresh_token:
        raise RuntimeError(_localized_auth_message(
            "Microsoft не повернула токени для офіційного демо.",
            "Microsoft did not return the tokens required for the official Demo.",
            "Microsoft hat die für die offizielle Demo benötigten Tokens nicht zurückgegeben.",
        ))
    data = get_accounts_data()
    licensed_account_id = "msa:" + profile_uuid
    data["accounts"] = [
        account for account in data["accounts"]
        if account["id"] not in {account_id, licensed_account_id}
    ]
    data["accounts"].append({
        "id": account_id, "type": "microsoft_demo", "demo_only": True,
        "username": profile["name"], "uuid": profile_uuid, "access_token": access_token,
        "refresh_token": refresh_token, "updated_at": int(time.time()),
    })
    data["active_id"] = account_id
    save_accounts_data(data)


def _persist_account(updated, data):
    current = get_accounts_data()
    if current.get("active_id") != data.get("active_id") or not any(
        account["id"] == updated["id"] for account in current["accounts"]
    ):
        raise PermissionError("Активний Microsoft-акаунт змінився. Спробуй ще раз.")
    index = next((i for i, account in enumerate(data["accounts"])
                  if account["id"] == updated["id"]), None)
    if index is None:
        raise PermissionError("Microsoft-акаунт видалено. Увійди ще раз.")
    data["accounts"][index] = updated
    save_accounts_data(data)


def _refresh_account(account, data):
    age = time.time() - float(account.get("updated_at") or 0)
    if age > 3600:
        refresh_token = account.get("refresh_token")
        client_id = MICROSOFT_CLIENT_ID
        if not refresh_token or not client_id:
            raise PermissionError(_localized_auth_message(
                "Термін входу Microsoft минув. Увійди в акаунт ще раз.",
                "Your Microsoft sign-in expired. Sign in to the account again.",
                "Deine Microsoft-Anmeldung ist abgelaufen. Melde dich erneut an.",
            ))
        try:
            refreshed = mll.microsoft_account.complete_refresh(client_id, None, None, refresh_token)
        except Exception as exc:
            raise PermissionError(_localized_auth_message(
                "Не вдалося поновити вхід Microsoft. Увійди ще раз через кнопку додавання акаунта.",
                "Couldn't refresh your Microsoft sign-in. Sign in again using Add account.",
                "Die Microsoft-Anmeldung konnte nicht erneuert werden. Melde dich über Konto hinzufügen erneut an.",
            )) from exc
        profile = _safe_profile(refreshed.get("access_token", ""))
        if profile["id"] != str(account.get("uuid", "")).replace("-", "").lower():
            raise PermissionError(_localized_auth_message(
                "Minecraft-профіль змінився. Увійди в Microsoft ще раз.",
                "The Minecraft profile changed. Sign in with Microsoft again.",
                "Das Minecraft-Profil hat sich geändert. Melde dich erneut bei Microsoft an.",
            ))
        account.update(access_token=refreshed["access_token"],
                       refresh_token=refreshed.get("refresh_token") or refresh_token,
                       username=profile["name"], uuid=profile["id"], updated_at=int(time.time()))
        _persist_account(account, data)

    if not account.get("access_token"):
        raise PermissionError(_localized_auth_message(
            "Увійди в Microsoft-акаунт ще раз.",
            "Sign in to your Microsoft account again.",
            "Melde dich erneut bei deinem Microsoft-Konto an.",
        ))
    profile = _safe_profile(account["access_token"])
    if profile["id"] != str(account.get("uuid", "")).replace("-", "").lower():
        raise PermissionError(_localized_auth_message(
            "Minecraft-профіль змінився. Увійди в Microsoft ще раз.",
            "The Minecraft profile changed. Sign in with Microsoft again.",
            "Das Minecraft-Profil hat sich geändert. Melde dich erneut bei Microsoft an.",
        ))
    if profile["name"] != account.get("username"):
        account["username"] = profile["name"]
        _persist_account(account, data)
    return account


def _refresh_demo_account(account, data):
    age = time.time() - float(account.get("updated_at") or 0)
    refresh_token = account.get("refresh_token")
    client_id = MICROSOFT_CLIENT_ID
    minecraft_token = account.get("access_token")
    updated_refresh_token = refresh_token
    updated_at = account.get("updated_at")
    if age > 3600:
        if not refresh_token or not client_id:
            raise PermissionError(_localized_auth_message(
                "Увійди в Microsoft ще раз, щоб грати в демо.",
                "Sign in with Microsoft again to play the Demo.",
                "Melde dich erneut bei Microsoft an, um die Demo zu spielen.",
            ))
        try:
            refreshed = mll.microsoft_account.refresh_authorization_token(
                client_id, None, None, refresh_token
            )
            oauth_token = refreshed.get("access_token")
            if not oauth_token:
                raise PermissionError(_localized_auth_message(
                    "Microsoft не змогла поновити вхід для демо.",
                    "Microsoft could not refresh the Demo sign-in.",
                    "Microsoft konnte die Demo-Anmeldung nicht erneuern.",
                ))
            minecraft_token = _minecraft_token_from_microsoft(oauth_token)
            updated_refresh_token = refreshed.get("refresh_token") or refresh_token
            updated_at = int(time.time())
        except Exception as exc:
            if isinstance(exc, PermissionError):
                raise
            raise PermissionError(_localized_auth_message(
                "Не вдалося поновити вхід Microsoft для демо. Увійди ще раз.",
                "Could not refresh the Microsoft Demo sign-in. Sign in again.",
                "Die Microsoft-Demo-Anmeldung konnte nicht erneuert werden. Melde dich erneut an.",
            )) from exc
    if not minecraft_token:
        raise PermissionError(_localized_auth_message(
            "Увійди в Microsoft ще раз, щоб грати в демо.",
            "Sign in with Microsoft again to play the Demo.",
            "Melde dich erneut bei Microsoft an, um die Demo zu spielen.",
        ))

    try:
        store = mll.microsoft_account.get_store_information(minecraft_token)
        if not isinstance(store, dict) or not isinstance(store.get("items"), list):
            raise RuntimeError("Invalid Minecraft ownership response.")
        profile = mll.microsoft_account.get_profile(minecraft_token)
    except Exception as exc:
        raise RuntimeError(_localized_auth_message(
            "Не вдалося перевірити профіль Minecraft. Перевір інтернет і спробуй ще раз.",
            "Could not verify the Minecraft profile. Check your connection and try again.",
            "Das Minecraft-Profil konnte nicht überprüft werden. Prüfe die Verbindung und versuche es erneut.",
        )) from exc

    profile_valid = (
        isinstance(profile, dict)
        and isinstance(profile.get("name"), str)
        and re.fullmatch(r"[A-Za-z0-9_]{1,16}", profile["name"])
        and re.fullmatch(r"[a-fA-F0-9-]{32,36}", str(profile.get("id") or ""))
    )
    if not profile_valid:
        raise PermissionError(_localized_auth_message(
            "Для демо потрібен підтверджений Java-профіль Minecraft.",
            "The Demo requires a verified Minecraft Java profile.",
            "Für die Demo ist ein bestätigtes Minecraft-Java-Profil erforderlich.",
        ))
    profile_uuid = str(profile["id"]).replace("-", "").lower()
    if profile_uuid != str(account.get("uuid", "")).replace("-", "").lower():
        raise PermissionError(_localized_auth_message(
            "Minecraft-профіль змінився. Увійди в Microsoft ще раз.",
            "The Minecraft profile changed. Sign in with Microsoft again.",
            "Das Minecraft-Profil wurde geändert. Melde dich erneut bei Microsoft an.",
        ))
    entitled = any(
        isinstance(item, dict) and item.get("name") in {"product_minecraft", "game_minecraft"}
        for item in store["items"]
    )
    account.update(
        access_token=minecraft_token,
        refresh_token=updated_refresh_token,
        username=profile["name"],
        uuid=profile_uuid,
        type="microsoft" if entitled else "microsoft_demo",
        demo_only=not entitled,
        updated_at=updated_at,
    )
    _persist_account(account, data)
    return account


def get_launch_credentials() -> dict:
    data = get_accounts_data()
    account = next((item for item in data["accounts"] if item["id"] == data.get("active_id")), None)
    if account and account.get("type") == "microsoft_demo":
        raise PermissionError(_localized_auth_message(
            "Цей акаунт має доступ лише до демо. Натисни «Грати в демо».",
            "This account has Demo access only. Choose Play Demo.",
            "Dieses Konto hat nur Demo-Zugriff. Wähle Demo spielen.",
        ))
    if not account or account.get("type") != "microsoft":
        raise PermissionError(_localized_auth_message(
            "Перед запуском увійди через Microsoft і підтвердь ліцензію Minecraft: Java Edition.",
            "Before launching, sign in with Microsoft and verify your Minecraft: Java Edition license.",
            "Melde dich vor dem Start bei Microsoft an und bestätige deine Minecraft: Java Edition-Lizenz.",
        ))
    account = _refresh_account(account, data)
    return {"id": account["id"], "type": "microsoft", "username": account["username"],
            "uuid": account["uuid"], "token": account["access_token"]}


def get_demo_launch_credentials() -> dict:
    data = get_accounts_data()
    account = next((item for item in data["accounts"] if item["id"] == data.get("active_id")), None)
    if not account or account.get("type") not in {"microsoft", "microsoft_demo"}:
        raise PermissionError(_localized_auth_message(
            "Для демо увійди через Microsoft. Купувати Minecraft не потрібно.",
            "Sign in with Microsoft to play the Demo. You do not need to own Minecraft.",
            "Melde dich für die Demo bei Microsoft an. Minecraft muss nicht gekauft sein.",
        ))
    account = _refresh_demo_account(account, data)
    return {"id": account["id"], "type": account["type"], "username": account["username"],
            "uuid": account["uuid"], "token": account["access_token"], "demo": True}


def can_launch_demo() -> bool:
    data = get_accounts_data()
    account = next((item for item in data["accounts"] if item["id"] == data.get("active_id")), None)
    return bool(account and account.get("type") in {"microsoft", "microsoft_demo"})


def demo_signin_required_message() -> str:
    return _localized_auth_message(
        "Для демо увійди через Microsoft. Купувати Minecraft не потрібно.",
        "Sign in with Microsoft to play the Demo. You do not need to own Minecraft.",
        "Melde dich für die Demo bei Microsoft an. Minecraft muss nicht gekauft sein.",
    )


def microsoft_signin_success_message() -> str:
    return _localized_auth_message(
        "Вхід через Microsoft підтверджено.",
        "Microsoft sign-in verified.",
        "Microsoft-Anmeldung bestätigt.",
    )


def get_active_account_raw(refresh_msa: bool = True) -> dict | None:
    data = get_accounts_data()
    account = next((item for item in data["accounts"] if item["id"] == data.get("active_id")), None)
    if not account:
        return None
    credentials = get_launch_credentials()
    return {**account, "username": credentials["username"], "uuid": credentials["uuid"],
            "access_token": credentials["token"]}

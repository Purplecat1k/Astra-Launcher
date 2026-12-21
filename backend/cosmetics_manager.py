"""Official profile cosmetics and skin presets from a local Minecraft client."""
import base64
import hashlib
import os
from pathlib import Path
import re
import struct
from urllib.parse import urlsplit
from zipfile import BadZipFile, ZipFile

import auth_manager
import requests
from config_store import RUNTIME_DIR
from skin_png import MAX_BYTES, decode_upload, strip_png_ancillary

PROFILE_URL = "https://api.minecraftservices.com/minecraft/profile"
SKINS_URL = "https://api.minecraftservices.com/minecraft/profile/skins"
CAPES_ACTIVE_URL = "https://api.minecraftservices.com/minecraft/profile/capes/active"
TEXTURE_HOST = "textures.minecraft.net"
DEFAULT_SKINS = {"preset:steve": ("Steve", "classic"), "preset:alex": ("Alex", "slim")}


def _default_skin_assets():
    roots = [RUNTIME_DIR / "versions"]
    if appdata := os.environ.get("APPDATA"):
        roots.append(Path(appdata) / ".minecraft" / "versions")
    for root in roots:
        for version in sorted(root.glob("*"), reverse=True):
            if not version.is_dir() or version.is_symlink() or version.is_junction():
                continue
            jar = version / f"{version.name}.jar"
            if not jar.is_file() or jar.is_symlink():
                continue
            try:
                with ZipFile(jar) as archive:
                    assets = {}
                    for skin_id in DEFAULT_SKINS:
                        name = skin_id.split(":")[1]
                        assets[skin_id] = {}
                        for model, folder in (("classic", "wide"), ("slim", "slim")):
                            entry = archive.getinfo(f"assets/minecraft/textures/entity/player/{folder}/{name}.png")
                            if entry.file_size > MAX_BYTES:
                                raise ValueError("Oversized skin texture")
                            with archive.open(entry) as stream:
                                assets[skin_id][model] = strip_png_ancillary(stream.read(MAX_BYTES + 1))
                return assets
            except (BadZipFile, KeyError, OSError, ValueError):
                continue
    return {}


def _default_skin_presets():
    return [
        {"id": skin_id, "name": DEFAULT_SKINS[skin_id][0], "model": DEFAULT_SKINS[skin_id][1],
         "models": {model: "data:image/png;base64," + base64.b64encode(raw).decode("ascii")
                    for model, raw in variants.items()}}
        for skin_id, variants in _default_skin_assets().items()
    ]


def _headers(token):
    return {"Authorization": f"Bearer {token}", "Accept": "application/json",
            "User-Agent": "AstraLauncher/1.2.7"}


def _texture(url):
    if not isinstance(url, str):
        return ""
    if url.startswith("http://"):
        url = "https://" + url[7:]
    try:
        parsed = urlsplit(url)
        if (parsed.scheme != "https" or parsed.hostname != TEXTURE_HOST or parsed.port
                or not re.fullmatch(r"/texture/[0-9a-fA-F]{32,128}", parsed.path)
                or parsed.query or parsed.fragment):
            return ""
    except ValueError:
        return ""
    try:
        with requests.get(url, timeout=8, stream=True, allow_redirects=False) as response:
            if response.status_code != 200:
                return ""
            declared = response.headers.get("Content-Length")
            if declared and int(declared) > MAX_BYTES:
                return ""
            content = bytearray()
            for chunk in response.iter_content(16 * 1024):
                content.extend(chunk)
                if len(content) > MAX_BYTES:
                    return ""
        clean = strip_png_ancillary(bytes(content))
        return "data:image/png;base64," + base64.b64encode(clean).decode("ascii")
    except (requests.RequestException, ValueError, OSError):
        return ""


def _get_profile(token):
    try:
        response = requests.get(PROFILE_URL, headers=_headers(token), timeout=15)
        response.raise_for_status()
        profile = response.json()
    except requests.Timeout as exc:
        raise RuntimeError("Minecraft Services не відповіли. Перевір інтернет.") from exc
    except requests.RequestException as exc:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        if status in (401, 403):
            raise PermissionError("Microsoft-вхід застарів. Увійди в акаунт ще раз.") from exc
        raise RuntimeError("Не вдалося завантажити офіційний Minecraft-профіль.") from exc
    except (ValueError, TypeError) as exc:
        raise RuntimeError("Minecraft Services повернули некоректний профіль.") from exc
    if not isinstance(profile, dict) or "error" in profile or not profile.get("id") or not profile.get("name"):
        raise PermissionError("Minecraft Services не підтвердили Java-профіль.")
    return profile


def _active_credentials(account_id):
    credentials = auth_manager.get_launch_credentials()
    if credentials["id"] != account_id or credentials["type"] != "microsoft":
        raise PermissionError("Увійди в підтверджений Microsoft-акаунт.")
    return credentials


def _state(profile, account_id, include_previews=True):
    skins = []
    capes = [{"id": "none", "name": "Без плаща", "data_url": ""}]
    for skin in profile.get("skins", []):
        if not isinstance(skin, dict) or not skin.get("id"):
            continue
        url = skin.get("url")
        if not _official_texture_url(url):
            continue
        skins.append({
            "id": str(skin["id"]),
            "name": str(skin.get("alias") or profile["name"]),
            "model": "slim" if str(skin.get("variant") or "").upper() == "SLIM" else "classic",
            "state": str(skin.get("state") or ""),
            "data_url": _texture(url) if include_previews else "",
            "url": url,
        })
    for cape in profile.get("capes", []):
        if not isinstance(cape, dict) or not cape.get("id"):
            continue
        url = cape.get("url")
        if not _official_texture_url(url):
            continue
        capes.append({
            "id": str(cape["id"]), "name": str(cape.get("alias") or "Minecraft cape"),
            "state": str(cape.get("state") or ""),
            "data_url": _texture(url) if include_previews else "",
        })
    active_skin = next((item for item in skins if item["state"] == "ACTIVE"), None)
    active_cape = next((item for item in capes if item.get("state") == "ACTIVE"), capes[0])
    return {
        "mode": "microsoft", "account_id": account_id, "username": profile["name"],
        "loaded": True, "error": "", "active_skin_id": active_skin["id"] if active_skin else "",
        "active_skin_name": active_skin["name"] if active_skin else "Немає активного скіна",
        "active_skin_data_url": active_skin["data_url"] if active_skin else "",
        "skin_model": active_skin["model"] if active_skin else "classic",
        "skins": skins, "presets": _default_skin_presets() if include_previews else [],
        "cape_id": active_cape["id"], "capes": capes,
    }


def _official_texture_url(url):
    if not isinstance(url, str):
        return False
    if url.startswith("http://"):
        url = "https://" + url[7:]
    try:
        parsed = urlsplit(url)
        return (parsed.scheme == "https" and parsed.hostname == TEXTURE_HOST and not parsed.port
                and re.fullmatch(r"/texture/[0-9a-fA-F]{32,128}", parsed.path) is not None
                and not parsed.query and not parsed.fragment)
    except ValueError:
        return False


def get_skin_cape_state(fetch_remote=True, include_library=True):
    accounts = auth_manager.get_accounts_data()
    account = next((item for item in accounts["accounts"] if item["id"] == accounts.get("active_id")), None)
    if not account:
        return {"mode": "", "account_id": "", "username": "", "loaded": False,
                "error": "", "skins": [], "capes": [], "active_skin_id": "",
                "active_skin_name": "Увійди через Microsoft", "active_skin_data_url": "",
                "skin_model": "classic", "cape_id": "none"}
    if account.get("type") != "microsoft":
        raise PermissionError("Увійди в Microsoft, щоб перевірити ліцензію Minecraft.")
    if not fetch_remote:
        return {"mode": "microsoft", "account_id": account["id"], "username": account["username"],
                "loaded": False, "error": "", "skins": [], "capes": [], "active_skin_id": "",
                "active_skin_name": "Онови офіційний профіль", "active_skin_data_url": "",
                "skin_model": "classic", "cape_id": "none"}
    credentials = _active_credentials(account["id"])
    profile = _get_profile(credentials["token"])
    if str(profile.get("id", "")).replace("-", "").lower() != account["uuid"].replace("-", "").lower():
        raise PermissionError("Активний Minecraft-профіль не збігається з акаунтом.")
    return _state(profile, account["id"], bool(include_library))


def preview_file(name: str, raw: bytes) -> dict:
    clean = strip_png_ancillary(raw)
    width, height = struct.unpack_from(">II", clean, 16)
    digest = hashlib.sha256(clean).digest()[:8].hex()
    return {"id": "upload:" + digest, "name": str(name or "Minecraft skin")[:64],
            "data_url": "data:image/png;base64," + base64.b64encode(clean).decode("ascii"),
            "model": "classic", "legacy": height == 32, "width": width, "height": height}


def _upload_skin(token, raw, model):
    try:
        response = requests.post(SKINS_URL, headers=_headers(token), data={"variant": model},
                                 files={"file": ("skin.png", raw, "image/png")}, timeout=25)
        response.raise_for_status()
    except requests.RequestException as exc:
        raise RuntimeError("Minecraft Services не прийняли PNG-скін. Спробуй ще раз.") from exc
    return _get_profile(token)


def apply_wardrobe(account_id, selection, upload=None):
    if not isinstance(selection, dict):
        raise ValueError("Обери скін або плащ зі свого офіційного профілю.")
    credentials = _active_credentials(account_id)
    token = credentials["token"]
    profile = _get_profile(token)
    if str(profile.get("id", "")).replace("-", "").lower() != account_id.removeprefix("msa:").replace("-", "").lower():
        raise PermissionError("Minecraft-профіль змінився. Увійди ще раз.")

    skin_id = str(selection.get("skin_id") or "")
    model = selection.get("model")
    if model is not None and model not in ("classic", "slim"):
        raise ValueError("Choose Classic or Slim.")
    if skin_id in DEFAULT_SKINS:
        if upload:
            raise ValueError("Choose a preset or a PNG file.")
        variant = model or DEFAULT_SKINS[skin_id][1]
        raw = _default_skin_assets().get(skin_id, {}).get(variant)
        if raw is None:
            raise ValueError("Install a recent Minecraft: Java Edition version to use default skins.")
        profile = _upload_skin(token, raw, variant)
    elif upload:
        raw = strip_png_ancillary(decode_upload(upload.get("data_url", "")))
        imported = preview_file(upload.get("name", "Minecraft skin"), raw)
        if imported["id"] != skin_id:
            raise ValueError("Файл скіна змінився. Обери PNG ще раз.")
        model = model or "classic"
        if imported["height"] == 32 and model == "slim":
            raise ValueError("Для скіна 64×32 потрібна модель Classic.")
        profile = _upload_skin(token, raw, model)
    elif skin_id:
        owned_skin = next((item for item in profile.get("skins", [])
                           if isinstance(item, dict) and str(item.get("id")) == skin_id), None)
        if not owned_skin or not _official_texture_url(owned_skin.get("url")):
            raise PermissionError("Цього скіна немає у твоєму офіційному Minecraft-профілі.")
        current = next((item for item in profile.get("skins", [])
                        if isinstance(item, dict) and item.get("state") == "ACTIVE"), None)
        selected_model = "slim" if str(owned_skin.get("variant", "")).upper() == "SLIM" else "classic"
        variant = model or selected_model
        if not current or str(current.get("id")) != skin_id or variant != selected_model:
            texture_url = str(owned_skin["url"])
            if texture_url.startswith("http://"):
                texture_url = "https://" + texture_url[7:]
            try:
                response = requests.post(SKINS_URL, headers=_headers(token),
                                         json={"variant": variant, "url": texture_url}, timeout=15)
                response.raise_for_status()
            except requests.RequestException as exc:
                raise RuntimeError("Minecraft Services не змінили скін. Спробуй ще раз.") from exc
            profile = _get_profile(token)

    cape_id = str(selection.get("cape_id") or "none")
    current_cape = next((item for item in profile.get("capes", [])
                         if isinstance(item, dict) and item.get("state") == "ACTIVE"), None)
    current_cape_id = str(current_cape.get("id")) if current_cape else "none"
    if cape_id != current_cape_id:
        owned_capes = {str(item.get("id")) for item in profile.get("capes", [])
                       if isinstance(item, dict) and item.get("id")}
        if cape_id != "none" and cape_id not in owned_capes:
            raise PermissionError("Цього плаща немає у твоєму офіційному Minecraft-профілі.")
        try:
            if cape_id == "none":
                response = requests.delete(CAPES_ACTIVE_URL, headers=_headers(token), timeout=15)
            else:
                response = requests.put(CAPES_ACTIVE_URL, headers=_headers(token),
                                        json={"capeId": cape_id}, timeout=15)
            response.raise_for_status()
        except requests.RequestException as exc:
            raise RuntimeError("Minecraft Services не змінили плащ. Спробуй ще раз.") from exc
        profile = _get_profile(token)

    return _state(profile, account_id, include_previews=True)

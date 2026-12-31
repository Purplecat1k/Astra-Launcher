import ctypes
from ctypes import wintypes
import base64
import json
import os
import re
import tempfile
import threading
from contextlib import contextmanager
from functools import wraps
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
RUNTIME_DIR = DATA_DIR / "runtime"
INSTANCES_DIR = DATA_DIR / "instances"
JAVA_DIR = DATA_DIR / "java"
SETTINGS_FILE = DATA_DIR / "settings.json"
ACCOUNTS_FILE = DATA_DIR / "accounts.json"

DEFAULT_SETTINGS = {
    "default_ram_mb": 4096,
    "default_jvm_args": "-XX:+UnlockExperimentalVMOptions -XX:+UseG1GC -XX:G1NewSizePercent=20 -XX:G1ReservePercent=20 -XX:MaxGCPauseMillis=50 -XX:G1HeapRegionSize=32M",
    "close_on_launch": False,
    "show_snapshots": True,
    "custom_java_path": "",
    "curseforge_api_key": "",
    "language": "en",
}


_STORE_LOCK = threading.RLock()


def serialized(fn):
    """Keep local read-modify-write operations together. Never lock around network calls."""
    @wraps(fn)
    def locked(*args, **kwargs):
        with _STORE_LOCK:
            return fn(*args, **kwargs)
    return locked


def safe_child(parent: Path, name: str) -> Path:
    """Resolve a single Windows file name without following links outside the parent."""
    if (not isinstance(name, str) or not name or name.endswith((" ", "."))
            or re.search(r'[<>:"/\\|?*\x00-\x1f]', name)
            or Path(name).is_reserved()):
        raise ValueError("Некоректна назва файлу або папки.")
    child = parent / name
    if child.is_symlink() or child.is_junction() or child.resolve().parent != parent.resolve():
        raise ValueError("Некоректний шлях.")
    return child


@contextmanager
def staged_file(path: Path):
    """Only replace the old copy after a complete, successful write on the same volume."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(dir=path.parent, prefix=".pcat-", suffix=".tmp")
    os.close(fd)
    temp = Path(name)
    try:
        yield temp
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def ensure_dirs() -> None:
    for p in (DATA_DIR, RUNTIME_DIR, INSTANCES_DIR, JAVA_DIR):
        p.mkdir(parents=True, exist_ok=True)


def slugify(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", name.strip()).strip("-_").lower()
    cleaned = cleaned[:90] or "instance"
    return f"mc-{cleaned}" if Path(cleaned).is_reserved() else cleaned


def load_json(path: Path, default):
    if not path.exists():
        return default() if callable(default) else dict(default)
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (ValueError, UnicodeError):
        return default() if callable(default) else dict(default)


def save_json(path: Path, data) -> None:
    with staged_file(path) as temp:
        temp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def get_settings() -> dict:
    ensure_dirs()
    data = dict(DEFAULT_SETTINGS)
    stored = load_json(SETTINGS_FILE, dict)
    if isinstance(stored, dict):
        stored.pop("azure_client_id", None)
        data.update(stored)
    if data["language"] not in ("en", "uk", "de"):
        data["language"] = DEFAULT_SETTINGS["language"]
    return data


def validate_ram_mb(value) -> int:
    """RAM must be an integral, usable MiB amount before persisting a profile."""
    if isinstance(value, bool):
        raise ValueError("RAM must be a whole number of MiB.")
    try:
        ram = int(value)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError("RAM must be a whole number of MiB.") from exc
    if (isinstance(value, float) and value != ram) or not 256 <= ram <= 262144:
        raise ValueError("RAM must be between 256 and 262144 MiB.")
    return ram



@serialized
def save_settings(new_settings: dict) -> dict:
    current = get_settings()
    clean_settings = dict(new_settings) if isinstance(new_settings, dict) else {}
    clean_settings.pop("azure_client_id", None)
    if "default_ram_mb" in clean_settings:
        clean_settings["default_ram_mb"] = validate_ram_mb(clean_settings["default_ram_mb"])
    current.update(clean_settings)
    current.pop("azure_client_id", None)
    save_json(SETTINGS_FILE, current)
    return current


def _protect_token(token: str) -> str:
    if not isinstance(token, str) or not token:
        raise ValueError("Token must be a non-empty string")
    if token.startswith("dpapi:v1:"):
        return token
    raw = token.encode("utf-8")
    source = ctypes.create_string_buffer(raw)
    # Keep the established DPAPI entropy bytes so existing saved account tokens remain readable.
    entropy_value = bytes.fromhex("504361744C61756E636865722F6163636F756E742D746F6B656E2F7631")
    entropy_data = ctypes.create_string_buffer(entropy_value)
    incoming = _DataBlob(len(raw), ctypes.cast(source, ctypes.POINTER(ctypes.c_ubyte)))
    entropy = _DataBlob(len(entropy_value), ctypes.cast(entropy_data, ctypes.POINTER(ctypes.c_ubyte)))
    result = _DataBlob()
    crypt32 = ctypes.WinDLL("crypt32", use_last_error=True)
    protect = crypt32.CryptProtectData
    protect.argtypes = [ctypes.POINTER(_DataBlob), wintypes.LPCWSTR, ctypes.POINTER(_DataBlob),
                        ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(_DataBlob)]
    protect.restype = wintypes.BOOL
    local_free = ctypes.WinDLL("kernel32", use_last_error=True).LocalFree
    local_free.argtypes = [ctypes.c_void_p]
    local_free.restype = ctypes.c_void_p
    if not protect(ctypes.byref(incoming), "Astra Launcher token", ctypes.byref(entropy), None, None, 1,
                   ctypes.byref(result)):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        encrypted = ctypes.string_at(result.pbData, result.cbData)
        return "dpapi:v1:" + base64.b64encode(encrypted).decode("ascii")
    finally:
        local_free(result.pbData)


def _unprotect_token(token: str) -> str:
    if not token.startswith("dpapi:v1:"):
        return token
    encrypted = base64.b64decode(token[9:], validate=True)
    source = ctypes.create_string_buffer(encrypted)
    # Keep the established DPAPI entropy bytes so existing saved account tokens remain readable.
    entropy_value = bytes.fromhex("504361744C61756E636865722F6163636F756E742D746F6B656E2F7631")
    entropy_data = ctypes.create_string_buffer(entropy_value)
    incoming = _DataBlob(len(encrypted), ctypes.cast(source, ctypes.POINTER(ctypes.c_ubyte)))
    entropy = _DataBlob(len(entropy_value), ctypes.cast(entropy_data, ctypes.POINTER(ctypes.c_ubyte)))
    result = _DataBlob()
    crypt32 = ctypes.WinDLL("crypt32", use_last_error=True)
    unprotect = crypt32.CryptUnprotectData
    unprotect.argtypes = [ctypes.POINTER(_DataBlob), ctypes.c_void_p, ctypes.POINTER(_DataBlob),
                          ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(_DataBlob)]
    unprotect.restype = wintypes.BOOL
    local_free = ctypes.WinDLL("kernel32", use_last_error=True).LocalFree
    local_free.argtypes = [ctypes.c_void_p]
    local_free.restype = ctypes.c_void_p
    if not unprotect(ctypes.byref(incoming), None, ctypes.byref(entropy), None, None, 1,
                     ctypes.byref(result)):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return ctypes.string_at(result.pbData, result.cbData).decode("utf-8")
    finally:
        local_free(result.pbData)


class _DataBlob(ctypes.Structure):
    _fields_ = [("cbData", ctypes.c_ulong), ("pbData", ctypes.POINTER(ctypes.c_ubyte))]


def get_accounts_data() -> dict:
    ensure_dirs()
    raw = load_json(ACCOUNTS_FILE, lambda: {"active_id": None, "accounts": []})
    if not isinstance(raw, dict) or not isinstance(raw.get("accounts"), list):
        return {"active_id": None, "accounts": []}
    migration = False
    accounts = []
    for entry in raw["accounts"]:
        if not isinstance(entry, dict) or entry.get("type") != "microsoft":
            migration = True
            continue
        acc = dict(entry)
        if not all(isinstance(acc.get(key), str) and acc[key] for key in ("id", "username", "uuid")):
            migration = True
            continue
        try:
            for key in ("access_token", "refresh_token"):
                if acc.get(key):
                    protected = _protect_token(acc[key])
                    if protected != acc[key]:
                        migration = True
                    acc[key] = _unprotect_token(protected)
        except (OSError, ValueError, UnicodeError):
            migration = True
            continue
        accounts.append(acc)
    active = raw.get("active_id")
    if not any(acc["id"] == active for acc in accounts):
        active = None
        migration = True
    data = {"active_id": active, "accounts": accounts}
    if migration:
        save_accounts_data(data)
    return data


def save_accounts_data(data: dict) -> None:
    ensure_dirs()
    safe = {"active_id": data.get("active_id"), "accounts": []}
    for item in data.get("accounts", []):
        if not isinstance(item, dict) or item.get("type") != "microsoft":
            continue
        clean = dict(item)
        for key in ("access_token", "refresh_token"):
            if clean.get(key):
                clean[key] = _protect_token(clean[key])
        safe["accounts"].append(clean)
    if not any(acc.get("id") == safe["active_id"] for acc in safe["accounts"]):
        safe["active_id"] = None
    save_json(ACCOUNTS_FILE, safe)

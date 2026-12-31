import hashlib
import json
import os
import re
import shutil
import subprocess
import struct
import tempfile
import threading
import time
import zipfile
from collections import deque
from pathlib import Path
from typing import Callable
from urllib.parse import urljoin, urlsplit

import minecraft_launcher_lib as mll
import requests

import auth_manager
import java_manager
import modrinth_api
from config_store import (
    INSTANCES_DIR,
    RUNTIME_DIR,
    ensure_dirs,
    get_settings,
    load_json,
    save_json,
    staged_file,
    slugify,
    safe_child,
    serialized,
    validate_ram_mb,
)

CREATE_NO_WINDOW = 0x08000000
DEMO_INSTANCE_ID = ".pcat-demo"

_VERSION_CACHE: dict[str, tuple[float, object]] = {}
_EXTENDED_MANIFEST_URL = "https://skyrising.github.io/mc-versions/version_manifest.json"
_EXTENDED_VERSION_URLS: dict[str, str] = {}
_RUNNING_PROCS: dict[str, subprocess.Popen] = {}
_INSTANCE_LOGS: dict[str, deque] = {}
_WORLD_SIZE_CACHE: dict[str, tuple[float, float]] = {}
_WORLD_SIZE_CACHE_LOCK = threading.Lock()
_WORLD_SIZE_CACHE_TTL = 20.0
_SYSTEM_SIZE_CACHE_LOCK = threading.Lock()
_SYSTEM_SIZE_CACHE_MB = 0.0
_SYSTEM_SIZE_CACHE_TIME = 0.0
_SYSTEM_SIZE_CACHE_TTL = 45.0


_STARTING: set[str] = set()
_LAUNCH_LOCK = threading.RLock()


def _instance_dir(instance_id: str) -> Path:
    target = safe_child(INSTANCES_DIR, instance_id)
    if not safe_child(target, "instance.json").is_file():
        raise ValueError("Збірку не знайдено.")
    return target


def _game_directory(directory: Path, meta: dict) -> Path:
    folder = meta.get("game_folder", ".minecraft")
    if folder == ".":
        return directory
    if folder not in (".minecraft", "minecraft"):
        raise ValueError("Невідома папка гри.")
    return safe_child(directory, folder)


def minecraft_dir(instance_id: str) -> Path:
    directory = _instance_dir(instance_id)
    return _game_directory(directory, _read_instance(directory))


def _content_dir(instance_id, kind):
    if kind not in ("mods", "resourcepacks", "shaderpacks"):
        raise ValueError("Невірний тип контенту.")
    return safe_child(minecraft_dir(instance_id), kind)


def world_dir(instance_id, folder):
    return safe_child(safe_child(minecraft_dir(instance_id), "saves"), folder)


def _read_instance(directory):
    meta = load_json(directory / "instance.json", dict)
    if not isinstance(meta, dict) or not meta.get("mc_version"):
        raise ValueError(f"Не вдалося прочитати {directory.name}/instance.json")
    meta["id"] = directory.name
    meta["name"] = str(meta.get("name") or directory.name)
    meta["icon_url"] = ""
    icon_file = meta.get("icon_file")
    if isinstance(icon_file, str) and icon_file in {
        "instance-icon.png", "instance-icon.jpg", "instance-icon.webp"
    }:
        try:
            icon_path = safe_child(directory, icon_file)
            if icon_path.is_file():
                meta["icon_url"] = icon_path.resolve().as_uri()
        except (OSError, ValueError):
            pass
    proc = _RUNNING_PROCS.get(directory.name)
    meta["running"] = proc is not None and proc.poll() is None
    meta["starting"] = directory.name in _STARTING
    return meta


def _rename_plan(files, enabled):
    operations = []
    for f in files:
        if not f.is_file() or f.is_symlink():
            continue
        disabled = f.name.lower().endswith(".disabled")
        if enabled is not None and disabled != enabled:
            continue
        name = f.name[:-9] if disabled else f.name + ".disabled"
        dest = safe_child(f.parent, name)
        if dest.exists():
            raise FileExistsError(f"У папці вже є {name}. Файли залишено без змін.")
        operations.append((f, dest))
    for src, dst in operations:
        src.rename(dst)


def _split_jvm_args(value):
    """Match Windows argument quoting, including paths containing spaces."""
    import ctypes
    from ctypes import wintypes
    argc = ctypes.c_int()
    parse = ctypes.windll.shell32.CommandLineToArgvW
    parse.argtypes = [wintypes.LPCWSTR, ctypes.POINTER(ctypes.c_int)]
    parse.restype = ctypes.POINTER(wintypes.LPWSTR)
    argv = parse("java " + value, ctypes.byref(argc))
    if not argv:
        raise ctypes.WinError()
    try:
        return argv[1:argc.value]
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.cast(argv, ctypes.c_void_p))


def _cached(key: str, ttl: float, fn: Callable[[], object]):
    now = time.time()
    if key in _VERSION_CACHE:
        ts, val = _VERSION_CACHE[key]
        if now - ts < ttl:
            return val
    val = fn()
    _VERSION_CACHE[key] = (now, val)
    return val


def get_minecraft_versions(include_snapshots: bool = False) -> list[dict]:
    def fetch():
        by_id: dict[str, dict] = {}
        ordered_ids: list[str] = []

        try:
            vlist = mll.utils.get_version_list()
            for v in vlist:
                vid = str(v["id"])
                rt = v["releaseTime"].isoformat() if hasattr(v["releaseTime"], "isoformat") else str(v["releaseTime"])
                by_id[vid] = {"id": vid, "type": str(v["type"]), "releaseTime": rt}
                ordered_ids.append(vid)
        except Exception:
            pass

        try:
            resp = requests.get(_EXTENDED_MANIFEST_URL, timeout=12)
            resp.raise_for_status()
            ext_list = resp.json().get("versions") or []
            for v in ext_list:
                if not isinstance(v, dict):
                    continue
                vid = str(v.get("id") or "").strip()
                vtype = str(v.get("type") or "").strip()
                vurl = str(v.get("url") or "").strip()
                if not vid or vtype in {"alpha_server", "classic_server"}:
                    continue
                if vurl.startswith("https://skyrising.github.io/"):
                    _EXTENDED_VERSION_URLS[vid] = vurl
                if vid not in by_id:
                    norm_type = "experiment" if vtype in {"pending", "unobfuscated"} else vtype
                    by_id[vid] = {
                        "id": vid,
                        "type": norm_type,
                        "releaseTime": str(v.get("releaseTime") or v.get("time") or ""),
                    }
                    ordered_ids.append(vid)
        except Exception:
            if not by_id:
                raise

        merged = [by_id[vid] for vid in ordered_ids]
        merged.sort(key=lambda item: item.get("releaseTime") or "", reverse=True)
        return merged

    all_vers = _cached("mc_versions_all", 300, fetch)
    if include_snapshots:
        return all_vers
    return [v for v in all_vers if v["type"] == "release"]


def _neoforge_all_versions() -> list[str]:
    def fetch():
        r = requests.get(
            "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge",
            timeout=15,
        )
        r.raise_for_status()
        return r.json().get("versions", [])

    return _cached("neoforge_all", 300, fetch)


def get_loader_versions(loader: str, mc_version: str) -> list[str]:
    loader = loader.lower()
    if loader == "vanilla" or not mc_version:
        return []

    def fetch():
        if loader == "neoforge":
            # Support both classic 1.x (e.g. 21.4.x -> 1.21.4) and year-based 26.x (26.1.x -> 26.1)
            mll_nf = mll.mod_loader.get_mod_loader("neoforge")
            if mll_nf.is_minecraft_version_supported(mc_version):
                mll_list = mll_nf.get_loader_versions(mc_version, False)
                if mll_list:
                    return mll_list
            all_nf = _neoforge_all_versions()
            matched = []
            for v in all_nf:
                if v.startswith(f"{mc_version}.") or v.startswith(f"{mc_version}-"):
                    matched.append(v)
            matched.reverse()
            return matched

        ml = mll.mod_loader.get_mod_loader(loader)
        if not ml.is_minecraft_version_supported(mc_version):
            return []
        vers = ml.get_loader_versions(mc_version, False)
        if loader == "forge" and len(vers) > 1:
            vers = list(reversed(vers))
        return vers

    return _cached(f"loader:{loader}:{mc_version}", 300, fetch)


_PACK_LOADERS = {
    "fabric-loader": "fabric", "quilt-loader": "quilt", "forge": "forge", "neoforge": "neoforge",
}
_PRISM_COMPONENTS = {
    "net.minecraft": "minecraft", "net.fabricmc.fabric-loader": "fabric-loader",
    "org.quiltmc.quilt-loader": "quilt-loader", "net.minecraftforge": "forge",
    "net.neoforged": "neoforge",
}


def _pack_versions(dependencies):
    if not isinstance(dependencies, dict):
        raise ValueError("Некоректний список залежностей збірки.")
    version = dependencies.get("minecraft")
    selected = [(key, loader) for key, loader in _PACK_LOADERS.items() if key in dependencies]
    if len(selected) > 1:
        raise ValueError("Збірка вказує кілька завантажувачів.")
    key, loader = selected[0] if selected else (None, "vanilla")
    loader_version = dependencies.get(key) if key else ""
    if not isinstance(version, str) or not version or not isinstance(loader_version, str):
        raise ValueError("Не вдалося визначити версію Minecraft або завантажувача.")
    safe_child(RUNTIME_DIR, version)
    if loader_version:
        safe_child(RUNTIME_DIR, loader_version)
    return version, loader, loader_version


def _discover_instance(directory):
    children = [safe_child(directory, folder) for folder in (".minecraft", "minecraft")]
    game = next((child for child in children if child.is_dir()), directory)
    components = load_json(safe_child(directory, "mmc-pack.json"), dict)
    components = components.get("components", []) if isinstance(components, dict) else []
    dependencies = {
        _PRISM_COMPONENTS[item["uid"]]: item.get("version")
        for item in components if isinstance(item, dict) and isinstance(item.get("uid"), str)
        and item["uid"] in _PRISM_COMPONENTS
    } if isinstance(components, list) else {}
    cfg = safe_child(directory, "instance.cfg")
    name = directory.name
    if cfg.is_file():
        with cfg.open(encoding="utf-8-sig", errors="replace") as stream:
            found = re.search(r"(?m)^name=(.+)$", stream.read(65536))
        if found and found[1].strip():
            name = found[1].strip()
    if not dependencies.get("minecraft"):
        log = safe_child(safe_child(game, "logs"), "latest.log")
        if not log.is_file():
            return None
        with log.open(encoding="utf-8", errors="replace") as stream:
            line = re.search(
                r"Loading Minecraft ([\w.+-]+) with (Fabric|Quilt) Loader ([\w.+-]+)",
                stream.read(65536),
            )
        if not line:
            return None
        dependencies = {"minecraft": line[1], f"{line[2].lower()}-loader": line[3]}
    version, loader, loader_version = _pack_versions(dependencies)
    return {
        "id": directory.name, "name": name, "mc_version": version,
        "loader": loader, "loader_version": loader_version, "launch_version": "",
        "game_folder": "." if game == directory else game.name,
        "created_at": int(directory.stat().st_mtime), "last_played": 0,
    }


@serialized
def list_instances() -> list[dict]:
    ensure_dirs()
    items: list[dict] = []
    for d in INSTANCES_DIR.iterdir():
        if not d.is_dir() or d.is_symlink() or d.is_junction():
            continue
        if d.name.startswith(".pcat-"):
            continue
        try:
            meta_path = safe_child(d, "instance.json")
            if not meta_path.exists():
                discovered = _discover_instance(d)
                if not discovered:
                    continue
                save_json(meta_path, discovered)
            meta = _read_instance(d)
            mc_dir = _game_directory(d, meta)
        except (ValueError, OSError):
            continue
        mods_dir = mc_dir / "mods"
        mod_count = 0
        if mods_dir.is_dir():
            mod_count = sum(
                1 for f in mods_dir.iterdir()
                if f.is_file() and (f.name.endswith(".jar") or f.name.endswith(".jar.disabled"))
            )
        meta["id"] = d.name
        meta["mod_count"] = mod_count
        items.append(meta)

    def order(item):
        try:
            return int(item.get("last_played") or item.get("created_at") or 0)
        except (ValueError, TypeError):
            return 0
    items.sort(key=order, reverse=True)
    return items


def get_instance(instance_id: str) -> dict:
    return _read_instance(_instance_dir(instance_id))


def check_instance_readiness(instance_id: str) -> dict:
    """Run a read-only, offline pre-launch check. This never installs or repairs files."""
    meta = get_instance(instance_id)
    mc_version = str(meta.get("mc_version") or "")
    loader = str(meta.get("loader") or "vanilla").lower()
    checks = []

    checks.append({"id": "profile", "status": "ok", "version": mc_version,
                   "loader": loader if loader in {"vanilla", "fabric", "forge", "neoforge", "quilt"} else "unknown"})

    installed = bool(meta.get("launch_version") and _runtime_install_files_present(meta))
    checks.append({"id": "game_files", "status": "ok" if installed else "warning"})

    required_java = java_manager.required_java_major(mc_version)
    custom_java = str(meta.get("java_path") or "").strip()
    java_items = java_manager.scan_java_installations()
    if custom_java:
        java_item = next((item for item in java_items if os.path.normcase(item.get("path", "")) == os.path.normcase(custom_java) and int(item.get("major") or 0) >= required_java), None)
    else:
        compatible = [item for item in java_items if int(item.get("major") or 0) == required_java]
        java_item = min(compatible, key=lambda item: int(item.get("major") or 0)) if compatible else None
    checks.append({"id": "java", "status": "ok" if java_item else "warning",
                   "required": required_java, "found": int(java_item.get("major") or 0) if java_item else 0,
                   "custom": bool(custom_java)})

    try:
        ram_mb = validate_ram_mb(meta.get("ram_mb", get_settings().get("default_ram_mb", 4096)))
        ram_valid = True
    except ValueError:
        ram_mb = 0
        ram_valid = False
    available_mb = 0
    try:
        import ctypes
        class _MemoryStatus(ctypes.Structure):
            _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                        ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                        ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                        ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                        ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
        status = _MemoryStatus()
        status.dwLength = ctypes.sizeof(_MemoryStatus)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
            available_mb = int(status.ullAvailPhys // (1024 * 1024))
    except Exception:
        pass
    memory_status = "ok" if ram_valid and (not available_mb or ram_mb <= max(1024, available_mb - 512)) else "warning"
    checks.append({"id": "memory", "status": memory_status, "allocated": ram_mb, "available": available_mb})

    mods_dir = _content_dir(instance_id, "mods")
    jar_files = []
    if mods_dir.is_dir():
        jar_files = [f for f in mods_dir.iterdir() if f.is_file() and f.name.lower().endswith(".jar")]
    unreadable = sum(1 for path in jar_files if path.stat().st_size == 0)
    disabled = 0
    if mods_dir.is_dir():
        disabled = sum(1 for f in mods_dir.iterdir() if f.is_file() and f.name.lower().endswith(".jar.disabled"))
    checks.append({"id": "mods", "status": "warning" if unreadable else "ok",
                   "count": len(jar_files), "disabled": disabled, "empty": unreadable})

    account_data = auth_manager.list_accounts()
    active = next((item for item in account_data.get("accounts", []) if item.get("id") == account_data.get("active_id")), None)
    demo_only = bool(meta.get("demo_only"))
    if demo_only:
        account_ok = bool(active and active.get("type") in {"microsoft", "microsoft_demo"})
    else:
        account_ok = bool(active and active.get("type") == "microsoft" and not active.get("demo_only"))
    checks.append({"id": "account", "status": "ok" if account_ok else "warning",
                   "demo": demo_only, "signed_in": bool(active), "username": str(active.get("username") or "") if active else ""})

    return {"instance_id": instance_id, "instance_name": str(meta.get("name") or instance_id), "checks": checks}


@serialized
def create_instance(
    name: str,
    mc_version: str,
    loader: str = "vanilla",
    loader_version: str = "",
    ram_mb: int | None = None,
    icon_color: str = "#8b5cf6",
    *, prepared: Path | None = None,
) -> dict:
    ensure_dirs()
    if not mc_version or not mc_version.strip() or loader.lower() not in {"vanilla", "fabric", "quilt", "forge", "neoforge"}:
        raise ValueError("Обери версію Minecraft і завантажувач.")
    safe_child(RUNTIME_DIR, mc_version)
    if loader_version:
        safe_child(RUNTIME_DIR, loader_version)
    if loader.lower() == "vanilla":
        loader_version = ""
    else:
        supported = get_loader_versions(loader.lower(), mc_version)
        if not supported:
            raise ValueError(f"Завантажувач {loader} не підтримує Minecraft {mc_version}. Обери Vanilla або іншу версію.")
        if loader_version and loader_version not in supported:
            raise ValueError(f"Версія завантажувача {loader_version} не підтримує Minecraft {mc_version}.")
    settings = get_settings()
    selected_ram = validate_ram_mb(settings.get("default_ram_mb", 4096) if ram_mb is None else ram_mb)
    clean_name = name.strip() or f"Minecraft {mc_version}"
    base_slug = slugify(clean_name)
    slug = base_slug
    idx = 2
    while (INSTANCES_DIR / slug).exists():
        slug = f"{base_slug}-{idx}"
        idx += 1

    inst_dir = INSTANCES_DIR / slug
    inst_dir.mkdir()
    mc_dir = inst_dir / ".minecraft"
    if prepared is not None:
        prepared.rename(mc_dir)
    for sub in ("mods", "resourcepacks", "shaderpacks", "config", "saves"):
        (mc_dir / sub).mkdir(parents=True, exist_ok=True)

    meta = {
        "id": slug,
        "name": clean_name,
        "mc_version": mc_version,
        "loader": loader.lower(),
        "loader_version": loader_version,
        "launch_version": "",
        "ram_mb": selected_ram,
        "java_path": "",
        "jvm_args": "",
        "icon_color": icon_color,
        "created_at": int(time.time()),
        "last_played": 0,
    }
    save_json(inst_dir / "instance.json", meta)
    return get_instance(slug)


@serialized
def update_instance_settings(instance_id: str, updates: dict) -> dict:
    inst_dir = _instance_dir(instance_id)
    meta_path = inst_dir / "instance.json"
    if not meta_path.is_file():
        raise ValueError("Інстанс не знайдено.")
    meta = load_json(meta_path, dict)
    if "name" in updates and not updates["name"].strip():
        raise ValueError("Введи назву збірки.")
    if "ram_mb" in updates:
        updates = dict(updates)
        updates["ram_mb"] = validate_ram_mb(updates["ram_mb"])
    for key in ("name", "ram_mb", "java_path", "jvm_args", "loader_version", "icon_color"):
        if key in updates:
            meta[key] = updates[key]
    save_json(meta_path, meta)
    return get_instance(instance_id)


@serialized
def set_instance_icon(instance_id: str, source_path: str) -> dict:
    directory = _instance_dir(instance_id)
    try:
        with Path(source_path).open("rb") as stream:
            raw = stream.read(5 * 1024 * 1024 + 1)
    except OSError as exc:
        raise ValueError("Не вдалося відкрити зображення.") from exc
    if not raw or len(raw) > 5 * 1024 * 1024:
        raise ValueError("Зображення має бути не більшим за 5 МБ.")

    if raw.startswith(b"\x89PNG\r\n\x1a\n") and len(raw) >= 24:
        width, height = struct.unpack_from(">II", raw, 16)
        if not width or not height or width > 4096 or height > 4096:
            raise ValueError("Розмір зображення має бути до 4096 × 4096 пікселів.")
        extension = "png"
    elif raw.startswith(b"\xff\xd8\xff"):
        extension = "jpg"
    elif raw.startswith(b"RIFF") and raw[8:12] == b"WEBP":
        extension = "webp"
    else:
        raise ValueError("Обери зображення PNG, JPG або WebP.")

    filename = f"instance-icon.{extension}"
    target = safe_child(directory, filename)
    with staged_file(target) as temporary:
        temporary.write_bytes(raw)

    meta_path = safe_child(directory, "instance.json")
    meta = load_json(meta_path, dict)
    old_icon = meta.get("icon_file")
    meta["icon_file"] = filename
    save_json(meta_path, meta)
    if (isinstance(old_icon, str)
            and old_icon in {"instance-icon.png", "instance-icon.jpg", "instance-icon.webp"}
            and old_icon != filename):
        safe_child(directory, old_icon).unlink(missing_ok=True)
    return get_instance(instance_id)


@serialized
def clear_instance_icon(instance_id: str) -> dict:
    directory = _instance_dir(instance_id)
    meta_path = safe_child(directory, "instance.json")
    meta = load_json(meta_path, dict)
    old_icon = meta.pop("icon_file", None)
    save_json(meta_path, meta)
    if isinstance(old_icon, str) and old_icon in {
        "instance-icon.png", "instance-icon.jpg", "instance-icon.webp"
    }:
        safe_child(directory, old_icon).unlink(missing_ok=True)
    return get_instance(instance_id)


def delete_instance(instance_id: str) -> list[dict]:
    with _LAUNCH_LOCK:
        inst = get_instance(instance_id)
        if inst["running"] or inst["starting"]:
            raise RuntimeError("Спочатку закрий гру.")
        shutil.rmtree(_instance_dir(instance_id))
    return list_instances()


@serialized
def delete_demo_data() -> bool:
    """Remove the isolated Demo profile and its saved worlds, leaving shared game files intact."""
    ensure_dirs()
    with _LAUNCH_LOCK:
        directory = safe_child(INSTANCES_DIR, DEMO_INSTANCE_ID)
        if directory.is_symlink() or directory.is_junction():
            raise ValueError("Некоректний шлях до даних демо.")
        if not directory.exists():
            return False
        if not directory.is_dir():
            raise ValueError("Шлях до даних демо не є папкою.")
        if DEMO_INSTANCE_ID in _STARTING:
            raise RuntimeError("Спочатку закрий демо-гру.")
        process = _RUNNING_PROCS.get(DEMO_INSTANCE_ID)
        if process is not None and process.poll() is None:
            raise RuntimeError("Спочатку закрий демо-гру.")
        metadata = load_json(safe_child(directory, "instance.json"), dict)
        if metadata and metadata.get("demo_only") is not True:
            raise ValueError("Ця папка не позначена як дані демо-гри.")
        shutil.rmtree(directory)
    return True


def list_instance_content(instance_id: str, kind: str = "mods") -> list[dict]:
    if kind not in ("mods", "resourcepacks", "shaderpacks"):
        raise ValueError("Невірний тип контенту.")
    target_dir = _content_dir(instance_id, kind)
    target_dir.mkdir(parents=True, exist_ok=True)
    files = []
    for f in target_dir.iterdir():
        if not f.is_file():
            continue
        disabled = f.name.lower().endswith(".disabled")
        clean_name = f.name[:-9] if disabled else f.name
        files.append({
            "filename": f.name,
            "display_name": clean_name,
            "enabled": not disabled,
            "size_kb": round(f.stat().st_size / 1024, 1),
        })
    files.sort(key=lambda x: x["display_name"].lower())
    return files


def toggle_content_file(instance_id: str, kind: str, filename: str) -> list[dict]:
    target_dir = _content_dir(instance_id, kind)
    src = safe_child(target_dir, filename)
    if not src.is_file():
        raise FileNotFoundError(filename)
    _rename_plan([src], None)
    return list_instance_content(instance_id, kind)


def delete_content_file(instance_id: str, kind: str, filename: str) -> list[dict]:
    target_dir = _content_dir(instance_id, kind)
    src = safe_child(target_dir, filename)
    if src.is_file():
        src.unlink()
    return list_instance_content(instance_id, kind)


def add_local_content_files(instance_id: str, kind: str, paths: list[str]) -> list[dict]:
    target_dir = _content_dir(instance_id, kind)
    target_dir.mkdir(parents=True, exist_ok=True)
    for p in paths:
        src = Path(p)
        if src.is_file():
            dst = safe_child(target_dir, src.name)
            if dst.exists() or (target_dir / (src.name + ".disabled")).exists():
                raise FileExistsError(f"Файл {src.name} уже є у збірці.")
            shutil.copy2(src, dst)
    return list_instance_content(instance_id, kind)


def _make_mll_callback(emit_progress: Callable[[str, int], None]):
    state = {"status": "Підготовка...", "max": 100, "cur": 0}

    def set_status(text: str):
        state["status"] = text
        pct = int((state["cur"] / max(state["max"], 1)) * 100) if state["max"] > 0 else 0
        emit_progress(text, min(max(pct, 0), 99))

    def set_progress(val: int):
        state["cur"] = val
        pct = int((val / max(state["max"], 1)) * 100) if state["max"] > 0 else 0
        emit_progress(state["status"], min(max(pct, 0), 99))

    def set_max(val: int):
        state["max"] = max(val, 1)

    return {"setStatus": set_status, "setProgress": set_progress, "setMax": set_max}


def _ensure_java_for_version(mc_version: str, custom_java: str, emit_progress: Callable[[str, int], None]) -> str:
    req_major = java_manager.required_java_major(mc_version)
    java_exe = java_manager.find_best_java(mc_version, custom_java)
    if java_exe:
        info = java_manager._probe_java(Path(java_exe))
        if info and (info["major"] == req_major or (custom_java and info["major"] >= req_major)):
            return java_exe
    if custom_java:
        raise ValueError(f"The selected Java is unavailable or older than Java {req_major}. Choose Auto or a compatible Java.")

    # Mojang supplies an exact runtime for many older and experimental versions,
    # including Java 16. Re-scan after installation rather than trusting the old cache.
    metadata = safe_child(safe_child(RUNTIME_DIR / "versions", mc_version), f"{mc_version}.json")
    info = load_json(metadata, dict)
    component = (info.get("javaVersion") or {}).get("component") if isinstance(info, dict) else None
    if isinstance(component, str) and re.fullmatch(r"[A-Za-z0-9_-]+", component):
        try:
            emit_progress(f"Installing Minecraft Java {req_major} runtime...", 3)
            mll.runtime.install_jvm_runtime(component, str(RUNTIME_DIR), callback=_make_mll_callback(emit_progress))
            java_manager.scan_java_installations(force=True)
            exact = java_manager.find_best_java(mc_version)
            if exact:
                found = java_manager._probe_java(Path(exact))
                if found and found["major"] == req_major:
                    return exact
        except (OSError, ValueError, RuntimeError, requests.RequestException, mll.exceptions.VersionNotFound):
            pass

    emit_progress(f"Потрібна Java {req_major} — завантажую автоматично...", 3)
    dl = java_manager.download_temurin_jdk(
        req_major,
        progress_cb=lambda msg, pct: emit_progress(msg, min(pct, 30)),
    )
    return dl["path"]


def _install_neoforge_26x(mc_version: str, loader_version: str, java_exe: str, callback: dict) -> str:
    if not mll.vanilla_launcher.do_vanilla_launcher_profiles_exists(str(RUNTIME_DIR)):
        mll.vanilla_launcher.create_empty_vanilla_launcher_profiles_file(str(RUNTIME_DIR))
    url = f"https://maven.neoforged.net/releases/net/neoforged/neoforge/{loader_version}/neoforge-{loader_version}-installer.jar"
    with tempfile.TemporaryDirectory(prefix="pcat-nf-") as tmpdir:
        inst_jar = Path(tmpdir) / "neoforge-installer.jar"
        callback.get("setStatus", lambda *_: None)(f"Завантаження NeoForge {loader_version}...")
        with requests.get(url, stream=True, timeout=60) as r:
            r.raise_for_status()
            with open(inst_jar, "wb") as f:
                for chunk in r.iter_content(chunk_size=131072):
                    if chunk:
                        f.write(chunk)
        callback.get("setStatus", lambda *_: None)("Встановлення NeoForge...")
        subprocess.run(
            [java_exe, "-jar", str(inst_jar), "--install-client", str(RUNTIME_DIR)],
            cwd=tmpdir,
            check=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            creationflags=CREATE_NO_WINDOW,
        )
    installed_ver = f"neoforge-{loader_version}"
    mll.install.install_minecraft_version(installed_ver, str(RUNTIME_DIR), callback=callback)
    return installed_ver


@serialized
def _update_install_info(instance_id, **changes):
    path = _instance_dir(instance_id) / "instance.json"
    stored = load_json(path, dict)
    if not stored:
        raise ValueError("Не вдалося прочитати параметри збірки.")
    stored.update(changes)
    save_json(path, stored)


def _runtime_install_signature(meta: dict) -> str:
    details = {
        key: str(meta.get(key) or "")
        for key in ("mc_version", "loader", "loader_version", "launch_version")
    }
    payload = json.dumps(details, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def _download_file_ready(base: Path, descriptor: dict) -> bool:
    """Check a specifically declared library file's path and size."""
    if not isinstance(descriptor, dict) or not descriptor.get("path"):
        return True
    root = base.resolve()
    path = (base / str(descriptor["path"])).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        return False
    expected = descriptor.get("size")
    actual = path.stat().st_size
    return actual > 0 and (not isinstance(expected, int) or expected <= 0 or actual == expected)



def _declared_libraries_ready(data: dict) -> bool:
    from minecraft_launcher_lib._helper import parse_rule_list
    from minecraft_launcher_lib.natives import get_natives
    for library in data.get("libraries", []):
        if not isinstance(library, dict):
            return False
        if "rules" in library and not parse_rule_list(library["rules"], {}):
            continue
        downloads = library.get("downloads") or {}
        artifact = downloads.get("artifact")
        if isinstance(artifact, dict) and artifact.get("url") and not _download_file_ready(RUNTIME_DIR / "libraries", artifact):
            return False
        native = get_natives(library)
        classifier = (downloads.get("classifiers") or {}).get(native) if native else None
        if isinstance(classifier, dict) and classifier.get("url") and not _download_file_ready(RUNTIME_DIR / "libraries", classifier):
            return False
    return True



def _runtime_install_files_present(meta: dict) -> bool:
    """Check lightweight version metadata so cached assets are not hashed on every launch."""
    current = str(meta.get("launch_version") or "").strip()
    if not current:
        return False

    versions_dir = RUNTIME_DIR / "versions"
    seen = set()
    has_game_jar = False
    has_asset_index = False
    try:
        for _ in range(12):
            if not current or current in seen:
                return False
            seen.add(current)
            version_dir = safe_child(versions_dir, current)
            metadata_path = safe_child(version_dir, f"{current}.json")
            jar_path = safe_child(version_dir, f"{current}.jar")
            if not metadata_path.is_file():
                return False
            if jar_path.is_file() and jar_path.stat().st_size > 0:
                has_game_jar = True
            version_data = json.loads(metadata_path.read_text(encoding="utf-8"))
            if not isinstance(version_data, dict) or version_data.get("id") != current:
                return False
            if not _declared_libraries_ready(version_data):
                return False
            client = (version_data.get("downloads") or {}).get("client") or {}
            client_size = client.get("size")
            if isinstance(client_size, int) and client_size > 0:
                if not jar_path.is_file() or jar_path.stat().st_size != client_size:
                    return False

            asset_index = version_data.get("assetIndex")
            asset_id = asset_index.get("id") if isinstance(asset_index, dict) else None
            asset_id = str(asset_id or version_data.get("assets") or "").strip()
            if asset_id:
                index_path = safe_child(RUNTIME_DIR / "assets" / "indexes", f"{asset_id}.json")
                if not index_path.is_file():
                    return False
                index_data = json.loads(index_path.read_text(encoding="utf-8"))
                if not isinstance(index_data, dict) or not isinstance(index_data.get("objects"), dict):
                    return False
                has_asset_index = True

            parent = version_data.get("inheritsFrom")
            if not parent:
                return has_game_jar and has_asset_index
            current = str(parent)
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        return False
    return False


def ensure_instance_installed(
    instance_id: str,
    emit_progress: Callable[[str, int], None],
) -> tuple[dict, str]:
    ensure_dirs()
    meta = get_instance(instance_id)
    stored_signature = str(meta.get("install_signature") or "")
    signature = _runtime_install_signature(meta)
    if _runtime_install_files_present(meta) and (not stored_signature or stored_signature == signature):
        settings = get_settings()
        custom_java = meta.get("java_path") or settings.get("custom_java_path", "")
        java_exe = _ensure_java_for_version(meta["mc_version"], custom_java, emit_progress)
        if not stored_signature:
            _update_install_info(instance_id, install_signature=signature)
            meta["install_signature"] = signature
        emit_progress("Minecraft та assets уже встановлені — повторну перевірку пропущено.", 99)
    else:
        java_exe = _install_runtime(meta, emit_progress)
        signature = _runtime_install_signature(meta)
        _update_install_info(
            instance_id,
            loader_version=meta.get("loader_version", ""),
            launch_version=meta["launch_version"],
            install_signature=signature,
        )
    emit_progress("Файли готові, запуск...", 100)
    return meta, java_exe


@serialized
def ensure_demo_instance() -> dict:
    """Create/update a hidden, vanilla-only data profile for the official Java Demo."""
    ensure_dirs()
    directory = safe_child(INSTANCES_DIR, DEMO_INSTANCE_ID)
    if directory.exists() and not directory.is_dir():
        raise ValueError("The Demo data path is not a folder.")
    current = load_json(safe_child(directory, "instance.json"), dict)
    try:
        latest = mll.utils.get_latest_version()
        mc_version = str(latest.get("release") or "").strip()
    except Exception:
        mc_version = str(current.get("mc_version") or "").strip()
    if not mc_version:
        raise RuntimeError("Could not find the latest Minecraft release for Demo mode.")
    safe_child(RUNTIME_DIR, mc_version)

    directory.mkdir(parents=True, exist_ok=True)
    game_dir = safe_child(directory, ".minecraft")
    game_dir.mkdir(parents=True, exist_ok=True)
    safe_child(game_dir, "saves").mkdir(parents=True, exist_ok=True)

    same_version = current.get("mc_version") == mc_version
    metadata = {
        "id": DEMO_INSTANCE_ID,
        "name": "Minecraft Demo",
        "mc_version": mc_version,
        "loader": "vanilla",
        "loader_version": "",
        "launch_version": str(current.get("launch_version") or "") if same_version else "",
        "game_folder": ".minecraft",
        "demo_only": True,
        "ram_mb": int(current.get("ram_mb") or get_settings().get("default_ram_mb", 4096)),
        "java_path": str(current.get("java_path") or ""),
        "jvm_args": "",
        "created_at": int(current.get("created_at") or time.time()),
        "last_played": int(current.get("last_played") or 0),
    }
    signature = current.get("install_signature") if same_version else ""
    if signature:
        metadata["install_signature"] = signature
    save_json(safe_child(directory, "instance.json"), metadata)
    return get_instance(DEMO_INSTANCE_ID)


def _normalize_version_manifest_dict(data: dict) -> bool:
    """Ensure version JSON has either minecraftArguments or arguments.game for minecraft_launcher_lib."""
    if not isinstance(data, dict) or "minecraftArguments" in data:
        return False
    args = data.get("arguments")
    if not isinstance(args, dict):
        data["arguments"] = {"game": []}
        return True
    if "game" not in args:
        args["game"] = []
        return True
    return False


def _ensure_extended_version_json(mc_version: str) -> None:
    """Cache version metadata before selecting Java; prefer the official manifest."""
    ver_dir = safe_child(RUNTIME_DIR / "versions", mc_version)
    json_path = safe_child(ver_dir, f"{mc_version}.json")
    if json_path.is_file():
        try:
            data = json.loads(json_path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("id") == mc_version:
                if _normalize_version_manifest_dict(data):
                    with staged_file(json_path) as tmp:
                        tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
                return
        except (OSError, ValueError):
            pass

    def official_manifest():
        response = requests.get("https://launchermeta.mojang.com/mc/game/version_manifest_v2.json", timeout=15)
        response.raise_for_status()
        return {str(v["id"]): v for v in response.json()["versions"]}
    official = _cached("official_version_metadata", 300, official_manifest)
    entry = official.get(mc_version)
    expected_sha1 = None
    if entry:
        url = str(entry.get("url") or "")
        expected_sha1 = str(entry.get("sha1") or "")
        if urlsplit(url).scheme != "https" or urlsplit(url).hostname not in {
            "piston-meta.mojang.com", "launchermeta.mojang.com", "piston-data.mojang.com", "launcher.mojang.com"
        } or not re.fullmatch(r"[a-fA-F0-9]{40}", expected_sha1):
            raise ValueError(f"Invalid official version metadata for {mc_version}.")
    else:
        if mc_version not in _EXTENDED_VERSION_URLS:
            get_minecraft_versions(include_snapshots=True)
        url = _EXTENDED_VERSION_URLS.get(mc_version, "")
        if not url.startswith("https://skyrising.github.io/"):
            raise ValueError(f"Version metadata unavailable for {mc_version}.")
    response = requests.get(url, timeout=15)
    response.raise_for_status()
    if expected_sha1 and hashlib.sha1(response.content).hexdigest().lower() != expected_sha1.lower():
        raise ValueError(f"Version metadata checksum failed for {mc_version}.")
    data = response.json()
    if not isinstance(data, dict) or data.get("id") != mc_version:
        raise ValueError(f"Version metadata identity mismatch for {mc_version}.")
    _normalize_version_manifest_dict(data)
    ver_dir.mkdir(parents=True, exist_ok=True)
    with staged_file(json_path) as tmp:
        tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def _install_runtime(meta, emit_progress):
    mc_version = meta["mc_version"]
    safe_child(RUNTIME_DIR, mc_version)
    if meta.get("loader_version"):
        safe_child(RUNTIME_DIR, meta["loader_version"])
    loader = meta.get("loader", "vanilla")
    loader_ver = meta.get("loader_version", "")
    settings = get_settings()
    custom_java = meta.get("java_path") or settings.get("custom_java_path", "")

    _ensure_extended_version_json(mc_version)
    java_exe = _ensure_java_for_version(mc_version, custom_java, emit_progress)
    cb = _make_mll_callback(emit_progress)

    if loader == "vanilla":
        emit_progress(f"Перевірка/встановлення Minecraft {mc_version}...", 10)
        mll.install.install_minecraft_version(mc_version, str(RUNTIME_DIR), callback=cb)
        launch_ver = mc_version
    else:
        if not loader_ver:
            vers = get_loader_versions(loader, mc_version)
            if not vers:
                raise RuntimeError(f"Завантажувач {loader} не підтримує Minecraft {mc_version}.")
            loader_ver = vers[0]
            meta["loader_version"] = loader_ver

        if loader == "neoforge":
            mll_nf = mll.mod_loader.get_mod_loader("neoforge")
            if mll_nf.is_minecraft_version_supported(mc_version):
                launch_ver = mll_nf.install(
                    mc_version, str(RUNTIME_DIR), loader_version=loader_ver, callback=cb, java=java_exe
                )
            else:
                emit_progress(f"Встановлення Minecraft {mc_version}...", 15)
                mll.install.install_minecraft_version(mc_version, str(RUNTIME_DIR), callback=cb)
                launch_ver = _install_neoforge_26x(mc_version, loader_ver, java_exe, cb)
        else:
            ml = mll.mod_loader.get_mod_loader(loader)
            launch_ver = ml.install(
                mc_version, str(RUNTIME_DIR), loader_version=loader_ver, callback=cb, java=java_exe
            )

    meta["launch_version"] = launch_ver
    return java_exe


def launch_instance(
    instance_id: str,
    emit_progress: Callable[[str, int], None],
    emit_log: Callable[[str, str], None],
    on_exit: Callable[[str, int], None],
) -> None:
    with _LAUNCH_LOCK:
        inst = get_instance(instance_id)
        if inst["running"] or inst["starting"]:
            raise RuntimeError("Ця збірка вже запускається або запущена.")
        _STARTING.add(instance_id)
    try:
        _start_game(instance_id, emit_progress, emit_log, on_exit)
    finally:
        with _LAUNCH_LOCK:
            _STARTING.discard(instance_id)


def _start_game(instance_id, emit_progress, emit_log, on_exit):
    meta_before_install = get_instance(instance_id)
    demo_mode = bool(meta_before_install.get("demo_only"))
    creds = auth_manager.get_demo_launch_credentials() if demo_mode else auth_manager.get_launch_credentials()
    if (not creds.get("token") or
            not re.fullmatch(r"[a-f0-9]{32}", str(creds.get("uuid", "")).replace("-", "").lower())):
        raise PermissionError("Microsoft could not verify the account needed to launch Minecraft.")
    meta, java_exe = ensure_instance_installed(instance_id, emit_progress)
    mc_dir = minecraft_dir(instance_id)
    mc_dir.mkdir(parents=True, exist_ok=True)

    settings = get_settings()
    ram_mb = validate_ram_mb(meta.get("ram_mb", settings.get("default_ram_mb", 4096)))
    raw_jvm = (meta.get("jvm_args") or settings.get("default_jvm_args") or "").strip()
    jvm_args = [f"-Xmx{ram_mb}M", f"-Xms{min(ram_mb, 1024)}M"]
    if raw_jvm:
        jvm_args.extend(_split_jvm_args(raw_jvm))

    # Revalidate ownership after installation work and immediately before making the launch command.
    launch_creds = auth_manager.get_demo_launch_credentials() if demo_mode else auth_manager.get_launch_credentials()
    if launch_creds.get("id") != creds.get("id") or launch_creds.get("uuid") != creds.get("uuid"):
        raise PermissionError("The active Microsoft account changed. Select it and try again.")
    creds = launch_creds
    options = {
        "username": creds["username"],
        "uuid": creds["uuid"],
        "token": creds["token"],
        "executablePath": java_exe,
        "jvmArguments": jvm_args,
        "gameDirectory": str(mc_dir),
        "launcherName": "AstraLauncher",
        "launcherVersion": "1.0.0",
        "demo": demo_mode,
    }

    _ensure_extended_version_json(meta["mc_version"])
    cmd = mll.command.get_minecraft_command(meta["launch_version"], str(RUNTIME_DIR), options)

    _INSTANCE_LOGS[instance_id] = deque(maxlen=400)
    emit_log(instance_id, f"[Astra Launcher] Запуск {meta['name']} ({meta['launch_version']}) під {creds['username']}...")
    emit_log(instance_id, f"[Astra Launcher] Java: {java_exe} | RAM: {ram_mb} MB")

    proc = subprocess.Popen(
        cmd,
        cwd=str(mc_dir),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=CREATE_NO_WINDOW,
    )
    _RUNNING_PROCS[instance_id] = proc
    try:
        _update_install_info(instance_id, last_played=int(time.time()))
    except (OSError, ValueError) as exc:
        emit_log(instance_id, str(exc))

    log_buffer = _INSTANCE_LOGS[instance_id]

    def stream_logs():
        try:
            if proc.stdout:
                for line in proc.stdout:
                    clean = line.rstrip("\r\n")
                    clean = re.sub(r"(?i)(\b(?:authorization|access[_-]?token|refresh[_-]?token|client[_-]?token|session[_-]?token|id[_-]?token)\b\s*[:=]\s*)(?:Bearer\s+)?[^\s,;]+", r"\1[REDACTED]", clean)
                    clean = re.sub(r"(?i)\bBearer\s+[A-Za-z0-9._~+/-]+=*", "Bearer [REDACTED]", clean)
                    clean = re.sub(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b", "[REDACTED]", clean)
                    log_buffer.append(clean)
                    emit_log(instance_id, clean)
        finally:
            code = proc.wait()
            if _RUNNING_PROCS.get(instance_id) is proc:
                _RUNNING_PROCS.pop(instance_id, None)
            final = f"[Astra Launcher] Гра завершилась з кодом {code}."
            log_buffer.append(final)
            emit_log(instance_id, final)
            on_exit(instance_id, code)

    threading.Thread(target=stream_logs, daemon=True).start()


def stop_instance(instance_id: str) -> bool:
    proc = _RUNNING_PROCS.get(instance_id)
    if proc and proc.poll() is None:
        proc.terminate()
        return True
    return False


def get_instance_logs(instance_id: str) -> list[str]:
    buf = _INSTANCE_LOGS.get(instance_id)
    return list(buf) if buf else []


_PACK_HOSTS = {
    "cdn.modrinth.com", "github.com", "raw.githubusercontent.com", "gitlab.com",
    "release-assets.githubusercontent.com", "objects.githubusercontent.com",
}


def _pack_path(directory, relative):
    if not isinstance(relative, str):
        raise ValueError("Некоректний шлях у модпаку.")
    for part in relative.split("/"):
        directory = safe_child(directory, part)
    return directory


def _download_pack_file(url, target, hashes, size):
    if not isinstance(url, str) or not isinstance(hashes, dict):
        raise ValueError("Некоректне джерело файла.")
    algorithm = "sha512" if "sha512" in hashes else "sha1"
    expected = hashes.get(algorithm)
    digest = hashlib.new(algorithm)
    if not isinstance(expected, str) or not re.fullmatch(r"[0-9a-fA-F]+", expected) or len(expected) != digest.digest_size * 2:
        raise ValueError("У файла немає коректної контрольної суми.")
    if size is not None and (type(size) is not int or size < 0):
        raise ValueError("Некоректний розмір файла.")
    for _ in range(6):
        parsed = urlsplit(url)
        if parsed.scheme != "https" or parsed.hostname not in _PACK_HOSTS or parsed.port not in (None, 443) or parsed.username is not None:
            raise ValueError("Непідтримуване джерело завантаження.")
        with requests.get(url, stream=True, timeout=(10, 30), allow_redirects=False,
                          headers=modrinth_api.HEADERS) as response:
            if response.is_redirect:
                url = urljoin(url, response.headers["Location"])
                continue
            response.raise_for_status()
            if response.status_code != 200:
                raise ValueError("Сервер не повернув файл.")
            target.parent.mkdir(parents=True, exist_ok=True)
            received = 0
            with target.open("wb") as stream:
                for chunk in response.iter_content(128 * 1024):
                    received += len(chunk)
                    if size is not None and received > size:
                        raise ValueError("Файл більший за розмір у маніфесті.")
                    digest.update(chunk)
                    stream.write(chunk)
            if (size is not None and received != size) or digest.hexdigest() != expected.lower():
                raise ValueError("Розмір або контрольна сума файла не збігаються.")
            return
    raise ValueError("Забагато перенаправлень під час завантаження.")


def _prepare_pack(archive, entries, game, emit_progress):
    emit_progress("Перевірка списку модів...", 2)
    files = []
    for entry in entries:
        if not isinstance(entry, dict) or not isinstance(entry.get("env", {}), dict):
            raise ValueError("Некоректний запис файла у модпаку.")
        if entry.get("env", {}).get("client", "required") != "required":
            continue
        target = _pack_path(game, entry.get("path"))
        mirrors = entry.get("downloads")
        if not isinstance(mirrors, list) or not mirrors:
            raise ValueError(f"У модпаку немає посилання для {target.name}.")
        files.append((target, mirrors, entry.get("hashes"), entry.get("fileSize")))

    for index, (target, mirrors, hashes, size) in enumerate(files):
        emit_progress(f"{index + 1}/{len(files)} · {target.name}", 5 + 85 * index // len(files))
        for url in mirrors:
            try:
                _download_pack_file(url, target, hashes, size)
                break
            except (ValueError, requests.RequestException) as exc:
                target.unlink(missing_ok=True)
                last_error = exc
        else:
            raise RuntimeError(f"Не вдалося завантажити {target.name}. {last_error}") from last_error

    emit_progress("Копіювання налаштувань збірки...", 95)
    for prefix in ("overrides/", "client-overrides/"):
        for entry in archive.infolist():
            if entry.is_dir() or not entry.filename.startswith(prefix):
                continue
            target = _pack_path(game, entry.filename.removeprefix(prefix))
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(entry) as source, target.open("wb") as output:
                shutil.copyfileobj(source, output)


def install_local_mrpack(
    mrpack_path: Path,
    emit_progress: Callable[[str, int], None],
    fallback_name: str = "",
) -> dict:
    ensure_dirs()
    try:
        with zipfile.ZipFile(mrpack_path) as archive, tempfile.TemporaryDirectory(
            prefix=".pcat-pack-", dir=INSTANCES_DIR,
        ) as work:
            entry = archive.getinfo("modrinth.index.json")
            if entry.file_size > 8 * 1024 * 1024:
                raise ValueError("Маніфест модпаку завеликий.")
            with archive.open(entry) as stream:
                manifest = json.load(stream)
            if (not isinstance(manifest, dict) or manifest.get("game") != "minecraft"
                    or manifest.get("formatVersion") != 1 or not isinstance(manifest.get("files"), list)):
                raise ValueError("Потрібен коректний Modrinth .mrpack для Minecraft.")
            version, loader, loader_version = _pack_versions(manifest.get("dependencies"))
            name = manifest.get("name") or fallback_name or mrpack_path.stem
            if not isinstance(name, str):
                raise ValueError("Некоректна назва модпаку.")
            game = Path(work) / ".minecraft"
            game.mkdir()
            _prepare_pack(archive, manifest["files"], game, emit_progress)
            instance = create_instance(name, version, loader, loader_version, prepared=game)
    except (zipfile.BadZipFile, KeyError, UnicodeError, json.JSONDecodeError) as exc:
        raise ValueError("Не вдалося прочитати .mrpack. Перевір архів або завантаж його повторно.") from exc
    emit_progress(f"Модпак «{instance['name']}» імпортовано.", 100)
    return instance


def install_modpack_from_modrinth(
    project_id: str,
    version_data: dict,
    emit_progress: Callable[[str, int], None],
) -> dict:
    files = version_data.get("files") or []
    primary = next((f for f in files if f.get("primary")), files[0] if files else None)
    if not primary:
        raise ValueError("У версії модпаку відсутній .mrpack файл.")

    with tempfile.TemporaryDirectory(prefix="pcat-mrpack-") as tmpdir:
        mrpack_path = safe_child(Path(tmpdir), primary["filename"])
        emit_progress(f"Завантаження модпаку {primary['filename']}...", 10)
        _download_pack_file(primary["url"], mrpack_path, primary.get("hashes") or {}, primary.get("size"))
        return install_local_mrpack(mrpack_path, emit_progress, fallback_name=project_id)


def clone_instance(instance_id: str, new_name: str = "") -> dict:
    src_dir = _instance_dir(instance_id)
    inst = get_instance(instance_id)
    if inst["running"] or inst["starting"]:
        raise RuntimeError("Перед копіюванням збірки закрий гру.")
    if not (src_dir / "instance.json").is_file():
        raise ValueError("Інстанс не знайдено.")
    src_meta = load_json(src_dir / "instance.json", dict)
    target_name = new_name.strip() or f"{src_meta.get('name', instance_id)} (Копія)"
    base_slug = slugify(target_name)
    slug = base_slug
    idx = 2
    while (INSTANCES_DIR / slug).exists():
        slug = f"{base_slug}-{idx}"
        idx += 1

    dst_dir = INSTANCES_DIR / slug
    with tempfile.TemporaryDirectory(prefix=".pcat-copy-", dir=INSTANCES_DIR) as temp:
        stage = Path(temp) / "copy"
        shutil.copytree(src_dir, stage)
        stage.rename(dst_dir)
    dst_meta = load_json(dst_dir / "instance.json", dict)
    dst_meta["id"] = slug
    dst_meta["name"] = target_name
    dst_meta["created_at"] = int(time.time())
    dst_meta["last_played"] = 0
    save_json(dst_dir / "instance.json", dst_meta)
    return get_instance(slug)


def set_all_content_enabled(instance_id: str, kind: str, enabled: bool) -> list[dict]:
    target_dir = _content_dir(instance_id, kind)
    if not target_dir.is_dir():
        return []
    _rename_plan(list(target_dir.iterdir()), enabled)
    return list_instance_content(instance_id, kind)


def _dir_size_bytes(path: Path) -> int:
    total = 0
    if not path.is_dir():
        return 0
    pending = [path]
    while pending:
        current = pending.pop()
        try:
            with os.scandir(current) as entries:
                for entry in entries:
                    try:
                        if entry.is_dir(follow_symlinks=False):
                            pending.append(Path(entry.path))
                        elif entry.is_file(follow_symlinks=False):
                            total += entry.stat(follow_symlinks=False).st_size
                    except OSError:
                        continue
        except OSError:
            continue
    return total


def _cached_world_size(path: Path):
    key = str(path.resolve())
    with _WORLD_SIZE_CACHE_LOCK:
        value = _WORLD_SIZE_CACHE.get(key)
        if value and time.monotonic() - value[0] < _WORLD_SIZE_CACHE_TTL:
            return value[1]
    return None


def measure_world_size(instance_id: str, world_folder: str) -> float:
    target = world_dir(instance_id, world_folder)
    size_mb = round(_dir_size_bytes(target) / (1024 * 1024), 1)
    key = str(target.resolve())
    with _WORLD_SIZE_CACHE_LOCK:
        _WORLD_SIZE_CACHE[key] = (time.monotonic(), size_mb)
    return size_mb


def list_worlds(instance_id: str = "") -> list[dict]:
    ensure_dirs()
    targets = [get_instance(instance_id)] if instance_id else list_instances()
    worlds: list[dict] = []
    for inst in targets:
        saves_dir = minecraft_dir(inst["id"]) / "saves"
        if not saves_dir.is_dir():
            continue
        for w in saves_dir.iterdir():
            if not w.is_dir() or w.is_symlink() or w.is_junction():
                continue
            try:
                updated_at = int(w.stat().st_mtime)
                size_mb = _cached_world_size(w)
            except OSError:
                continue
            worlds.append({
                "instance_id": inst["id"],
                "instance_name": inst["name"],
                "folder_name": w.name,
                "size_mb": size_mb,
                "updated_at": updated_at,
            })
    worlds.sort(key=lambda x: x["updated_at"], reverse=True)
    return worlds


def backup_world(instance_id: str, world_folder: str) -> str:
    from config_store import DATA_DIR
    world_dir = safe_child(safe_child(minecraft_dir(instance_id), "saves"), world_folder)
    if not world_dir.is_dir():
        raise FileNotFoundError(f"Світ '{world_folder}' не знайдено.")
    backups_dir = DATA_DIR / "backups"
    backups_dir.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d_%H%M%S")
    zip_name = f"{instance_id}_{slugify(world_folder)}_{stamp}.zip"
    zip_path = backups_dir / zip_name
    idx = 1
    while zip_path.exists():
        idx += 1
        zip_path = backups_dir / f"{Path(zip_name).stem}_{idx}.zip"
    with zipfile.ZipFile(zip_path, "x", compression=zipfile.ZIP_DEFLATED) as zf:
        for root, _, files in os.walk(world_dir):
            for fn in files:
                full = Path(root) / fn
                rel = full.relative_to(world_dir.parent)
                zf.write(full, arcname=str(rel))
    return str(zip_path)


def list_screenshots(instance_id: str = "") -> list[dict]:
    ensure_dirs()
    targets = [get_instance(instance_id)] if instance_id else list_instances()
    shots: list[dict] = []
    for inst in targets:
        shots_dir = minecraft_dir(inst["id"]) / "screenshots"
        if not shots_dir.is_dir():
            continue
        for f in shots_dir.iterdir():
            if f.is_file() and f.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp"):
                st = f.stat()
                shots.append({
                    "instance_id": inst["id"],
                    "instance_name": inst["name"],
                    "filename": f.name,
                    "url": f.resolve().as_uri(),
                    "size_kb": round(st.st_size / 1024, 1),
                    "created_at": int(st.st_mtime),
                })
    shots.sort(key=lambda x: x["created_at"], reverse=True)
    return shots


def delete_screenshot(instance_id: str, filename: str) -> bool:
    target = safe_child(safe_child(minecraft_dir(instance_id), "screenshots"), filename)
    if target.suffix.lower() not in {".png", ".jpg", ".jpeg", ".webp"}:
        raise ValueError("Обери скріншот.")
    if target.is_file():
        target.unlink()
        return True
    return False


def get_system_stats(include_data_size=True) -> dict:
    global _SYSTEM_SIZE_CACHE_MB, _SYSTEM_SIZE_CACHE_TIME
    import ctypes
    from config_store import DATA_DIR

    class MEMORYSTATUSEX(ctypes.Structure):
        _fields_ = [
            ("dwLength", ctypes.c_ulong),
            ("dwMemoryLoad", ctypes.c_ulong),
            ("ullTotalPhys", ctypes.c_ulonglong),
            ("ullAvailPhys", ctypes.c_ulonglong),
            ("ullTotalPageFile", ctypes.c_ulonglong),
            ("ullAvailPageFile", ctypes.c_ulonglong),
            ("ullTotalVirtual", ctypes.c_ulonglong),
            ("ullAvailVirtual", ctypes.c_ulonglong),
            ("sullAvailExtendedVirtual", ctypes.c_ulonglong),
        ]

    total_ram_mb = 8192
    try:
        stat = MEMORYSTATUSEX()
        stat.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
        ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat))
        total_ram_mb = int(stat.ullTotalPhys // (1024 * 1024))
    except Exception:
        pass

    with _SYSTEM_SIZE_CACHE_LOCK:
        cache_fresh = (
            _SYSTEM_SIZE_CACHE_TIME > 0
            and time.monotonic() - _SYSTEM_SIZE_CACHE_TIME < _SYSTEM_SIZE_CACHE_TTL
        )
        data_mb = _SYSTEM_SIZE_CACHE_MB
    if include_data_size and not cache_fresh:
        measured_mb = round(_dir_size_bytes(DATA_DIR) / (1024 * 1024), 1)
        with _SYSTEM_SIZE_CACHE_LOCK:
            _SYSTEM_SIZE_CACHE_MB = measured_mb
            _SYSTEM_SIZE_CACHE_TIME = time.monotonic()
            data_mb = _SYSTEM_SIZE_CACHE_MB
    backups_dir = DATA_DIR / "backups"
    backups_count = sum(1 for f in backups_dir.iterdir() if f.is_file()) if backups_dir.is_dir() else 0
    return {
        "system_ram_mb": total_ram_mb,
        "data_size_mb": data_mb,
        "backups_count": backups_count,
    }

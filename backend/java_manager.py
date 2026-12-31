import os
import re
import subprocess
import shutil
import tempfile
import threading
import time
import zipfile
from pathlib import Path
from typing import Callable

import requests

from config_store import JAVA_DIR, RUNTIME_DIR

CREATE_NO_WINDOW = 0x08000000
_JAVA_DOWNLOAD = threading.Lock()
_JAVA_SCAN_LOCK = threading.Lock()
_JAVA_CACHE_LOCK = threading.Lock()
_JAVA_CACHE: list[dict] = []
_JAVA_CACHE_TIME = 0.0
_JAVA_CACHE_TTL = 90.0


def required_java_major(mc_version: str) -> int:
    ver = mc_version.strip()
    local_json = RUNTIME_DIR / "versions" / ver / f"{ver}.json"
    if local_json.is_file():
        try:
            import json
            data = json.loads(local_json.read_text(encoding="utf-8"))
            jv = (data.get("javaVersion") or {}).get("majorVersion")
            if isinstance(jv, int) and jv >= 8:
                return jv
        except Exception:
            pass

    lower = ver.lower()
    if lower.startswith(("rd-", "c0.", "in-", "inf-", "a1.", "b1.", "0.", "af-2013", "3d shareware", "1.rv-", "af-2015", "af-2016", "af-2019", "af-2020")):
        return 8
    if lower.startswith(("af-2022", "af-2023")):
        return 17
    if lower.startswith(("af-2024", "24w14potato")):
        return 17
    if lower.startswith("af-2025"):
        return 21
    if lower.startswith("af-2026"):
        return 25

    m = re.match(r"^(\d+)\.(\d+)(?:\.(\d+))?", ver)
    if not m:
        ym = re.match(r"^(\d{2})w(\d{2})", lower)
        if ym:
            yr, week = int(ym.group(1)), int(ym.group(2))
            if yr <= 20 or (yr == 21 and week <= 18):
                return 8
            if yr == 21 and week <= 44:
                return 16
            if yr <= 23 or (yr == 24 and week < 14):
                return 17
            return 25 if yr >= 26 else 21
        return 21
    major, minor, patch = int(m.group(1)), int(m.group(2)), int(m.group(3) or 0)
    if major >= 26:
        return 25
    if major == 1:
        if minor <= 16:
            return 8
        if minor == 17:
            return 16
        if minor <= 20 and (minor < 20 or patch <= 4):
            return 17
        return 21
    return 21


def _probe_java(java_exe: Path) -> dict | None:
    if not java_exe.is_file():
        return None
    try:
        proc = subprocess.run(
            [str(java_exe), "-version"],
            capture_output=True,
            text=True,
            errors="replace",
            timeout=5,
            creationflags=CREATE_NO_WINDOW,
        )
        if proc.returncode:
            return None
        out = (proc.stderr or "") + "\n" + (proc.stdout or "")
        m = re.search(r'version\s+"([^"]+)"', out)
        if not m:
            return None
        ver_str = m.group(1)
        if ver_str.startswith("1."):
            major = int(ver_str.split(".")[1])
        else:
            mm = re.match(r"^(\d+)", ver_str)
            major = int(mm.group(1)) if mm else 0
        return {
            "path": str(java_exe),
            "version": ver_str,
            "major": major,
            "vendor": "Temurin/OpenJDK" if "OpenJDK" in out or "Temurin" in out else "Java",
        }
    except Exception:
        return None


def _scan_java_installations() -> list[dict]:
    candidates: list[Path] = []
    search_roots = [
        JAVA_DIR,
        Path(r"D:\Projects\Minecraft\.jdk"),
        Path(os.environ.get("USERPROFILE", "")) / ".jdks",
        Path(r"C:\Program Files\Java"),
        Path(r"C:\Program Files\Eclipse Adoptium"),
        Path(r"C:\Program Files\Microsoft"),
        Path(r"C:\Program Files\BellSoft"),
        Path(r"C:\Program Files\Zulu"),
    ]
    home = os.environ.get("JAVA_HOME")
    if home:
        candidates.append(Path(home) / "bin" / "java.exe")
    path_java = shutil.which("java.exe")
    if path_java:
        candidates.append(Path(path_java))

    for root in search_roots:
        if not root.is_dir():
            continue
        for pattern in ("bin/java.exe", "*/bin/java.exe", "*/*/bin/java.exe"):
            try:
                candidates.extend(root.glob(pattern))
            except OSError:
                continue

    # Check Mojang runtimes in data/runtime/runtime
    rt_root = RUNTIME_DIR / "runtime"
    if rt_root.is_dir():
        for exe in rt_root.rglob("java.exe"):
            if exe.parent.name == "bin":
                candidates.append(exe)

    seen = set()
    found: list[dict] = []
    for exe in candidates:
        key = str(exe).lower()
        if key in seen:
            continue
        seen.add(key)
        info = _probe_java(exe)
        if info:
            found.append(info)

    found.sort(key=lambda x: x["major"], reverse=True)
    return found


def cached_java_installations() -> list[dict]:
    with _JAVA_CACHE_LOCK:
        return [dict(item) for item in _JAVA_CACHE]


def scan_java_installations(force=False) -> list[dict]:
    global _JAVA_CACHE, _JAVA_CACHE_TIME
    now = time.monotonic()
    with _JAVA_CACHE_LOCK:
        if not force and now - _JAVA_CACHE_TIME < _JAVA_CACHE_TTL:
            return [dict(item) for item in _JAVA_CACHE]

    with _JAVA_SCAN_LOCK:
        now = time.monotonic()
        with _JAVA_CACHE_LOCK:
            if not force and now - _JAVA_CACHE_TIME < _JAVA_CACHE_TTL:
                return [dict(item) for item in _JAVA_CACHE]
        found = _scan_java_installations()
        with _JAVA_CACHE_LOCK:
            _JAVA_CACHE = [dict(item) for item in found]
            _JAVA_CACHE_TIME = time.monotonic()
            return [dict(item) for item in _JAVA_CACHE]


def find_best_java(mc_version: str, custom_path: str = "") -> str | None:
    if custom_path and Path(custom_path).is_file():
        return custom_path

    req = required_java_major(mc_version)
    installed = scan_java_installations()

    # Exact match first
    for j in installed:
        if j["major"] == req:
            return j["path"]

    # For modern MC (>=17), higher Java often works if exact isn't present,
    # except Forge <=1.20.4 prefers exact 17 over 21+. Prefer closest >= req.
    higher = [j for j in installed if j["major"] >= req]
    if higher:
        higher.sort(key=lambda x: x["major"])
        return higher[0]["path"]

    return installed[0]["path"] if installed else None


def download_temurin_jdk(major: int, progress_cb: Callable[[str, int], None] | None = None) -> dict:
    if major not in (8, 16, 17, 21, 25):
        raise ValueError("Непідтримувана версія Java.")
    if not _JAVA_DOWNLOAD.acquire(blocking=False):
        raise RuntimeError("Java вже завантажується. Зачекай на завершення.")
    try:
        JAVA_DIR.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=JAVA_DIR, prefix=".pcat-java-") as temp:
            return _install_jdk(major, progress_cb, Path(temp))
    finally:
        _JAVA_DOWNLOAD.release()


def _install_jdk(major, progress_cb, work):
    url = f"https://api.adoptium.net/v3/binary/latest/{major}/ga/windows/x64/jdk/hotspot/normal/eclipse"
    zip_path = work / f"temurin-jdk-{major}.zip"
    target_dir = JAVA_DIR / f"temurin-{major}"

    if progress_cb:
        progress_cb(f"Завантаження Temurin Java {major}...", 5)

    with requests.get(url, stream=True, timeout=60) as resp:
        resp.raise_for_status()
        total = int(resp.headers.get("Content-Length", 0) or 0)
        done = 0
        with open(zip_path, "wb") as f:
            for chunk in resp.iter_content(chunk_size=1024 * 256):
                if not chunk:
                    continue
                f.write(chunk)
                done += len(chunk)
                if progress_cb and total > 0:
                    pct = 5 + int((done / total) * 75)
                    progress_cb(f"Завантаження Java {major}: {done // (1024*1024)} / {total // (1024*1024)} МБ", pct)

    if progress_cb:
        progress_cb(f"Розпакування Java {major}...", 85)

    stage = work / "jdk"
    with zipfile.ZipFile(zip_path, "r") as zf:
        zf.extractall(stage)
    for exe in stage.rglob("java.exe"):
        if exe.parent.name != "bin":
            continue
        info = _probe_java(exe)
        if not info or info["major"] != major:
            continue
        old = work / "previous"
        if target_dir.exists():
            target_dir.rename(old)
        try:
            stage.rename(target_dir)
        except Exception:
            if old.exists():
                old.rename(target_dir)
            raise
        info["path"] = str(target_dir / exe.relative_to(stage))
        if progress_cb:
            progress_cb(f"Java {major} готова!", 100)
        return info
    raise RuntimeError(f"Не вдалося перевірити завантажену Java {major}.")

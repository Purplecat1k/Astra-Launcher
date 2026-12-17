"""Identify mod-related crashes and apply reversible changes within a single instance."""
import json
import re
import tomllib
import zipfile

import launcher_core as core

_MAX_METADATA = 128 * 1024
_MOD_ID = r"[a-z][a-z0-9_-]{1,63}"
_REQUIRED_BY = re.compile(
    r"\bMod [\x27\u2018].+?[\x27\u2019] \((" + _MOD_ID + r")\)[^\n]{0,250}?"
    r"\b(?:requires|depends on|is incompatible with)\b", re.I,
)
_MIXIN_MOD = re.compile(
    r"\b(?:mixin apply for mod |mixin[^\n]{0,180}from mod )(" + _MOD_ID + r")\b", re.I,
)
_LOADER_MOD = re.compile(r"(?:--\s*MOD |Mod ID:\s*)(" + _MOD_ID + r")\b", re.I)
_MOD_CRASH = re.compile(
    r"incompatible mods|mod resolution (?:failed|encountered)|mod loading (?:has failed|error|failed)|"
    r"missing or unsupported mandatory dependencies|mixin apply (?:for mod [a-z0-9_-]+ )?failed|mixin transformation of|"
    r"mixin(?:apply|transformer)error|could not execute entrypoint.*?provided by|"
    r"failure message:\s*mod|has failed to load correctly", re.I,
)
_ENTRYPOINT = re.compile(r"could not execute entrypoint[^\n]{0,250}?provided by ['\x22](" + _MOD_ID + r")['\x22]", re.I)
_SYSTEM_IDS = {"minecraft", "java", "fabricloader", "quilt_loader", "forge", "neoforge"}


def _mod_ids(path):
    definitions = (
        ("fabric.mod.json", "fabric"),
        ("quilt.mod.json", "quilt"),
        ("META-INF/mods.toml", "forge"),
        ("META-INF/neoforge.mods.toml", "forge"),
    )
    result = set()
    try:
        with zipfile.ZipFile(path) as jar:
            for name, family in definitions:
                try:
                    item = jar.getinfo(name)
                    if item.file_size > _MAX_METADATA:
                        continue
                    with jar.open(item) as stream:
                        text = stream.read(_MAX_METADATA + 1).decode("utf-8")
                    if family == "fabric":
                        result.add(json.loads(text).get("id"))
                    elif family == "quilt":
                        result.add(json.loads(text).get("quilt_loader", {}).get("id"))
                    else:
                        result.update(entry.get("modId") for entry in tomllib.loads(text).get("mods", []))
                except (KeyError, ValueError, TypeError, RuntimeError, AttributeError):
                    continue
    except (OSError, zipfile.BadZipFile):
        pass
    return {item.lower() for item in result if isinstance(item, str) and re.fullmatch(_MOD_ID, item, re.I)}


def _read_recent_log(path, since):
    try:
        if not path.is_file() or path.is_symlink() or path.stat().st_mtime < since:
            return ""
        with path.open("rb") as stream:
            stream.seek(max(0, path.stat().st_size - 128 * 1024))
            return stream.read(128 * 1024).decode("utf-8", errors="replace")
    except OSError:
        return ""


def _evidence(instance_id, since):
    game = core.minecraft_dir(instance_id)
    chunks = ["\n".join(line[:2000] for line in core.get_instance_logs(instance_id)[-400:])]
    log_folder = core.safe_child(game, "logs")
    chunks.append(_read_recent_log(core.safe_child(log_folder, "latest.log"), since))
    crash_folder = core.safe_child(game, "crash-reports")
    if crash_folder.is_dir():
        reports = sorted(
            (path for path in crash_folder.glob("crash-*.txt") if path.is_file() and not path.is_symlink()),
            reverse=True,
        )
        if reports:
            chunks.append(_read_recent_log(reports[0], since))
    return "\n".join(chunks)


def _match(text):
    for pattern, reason in (
        (_REQUIRED_BY, "dependency"), (_ENTRYPOINT, "entrypoint"),
        (_MIXIN_MOD, "mixin"), (_LOADER_MOD, "loader"),
    ):
        ids = {item.lower() for item in pattern.findall(text)} - _SYSTEM_IDS
        if ids:
            return ids, reason
    return set(), ""


def check_crash(instance_id, since):
    """Check for mod crash markers without exposing the underlying log."""
    text = _evidence(instance_id, since)
    if not (_MOD_CRASH.search(text) or _REQUIRED_BY.search(text)):
        return False
    mods = core._content_dir(instance_id, "mods")
    return any(path.is_file() and not path.is_symlink() for path in mods.glob("*.jar"))


def repair(instance_id, since):
    with core._LAUNCH_LOCK:
        info = core.get_instance(instance_id)
        if info["running"] or info["starting"]:
            raise RuntimeError("Спочатку закрий гру, щоб змінити моди.")
        text = _evidence(instance_id, since)
        ids, reason = _match(text)
        if not ids or not (_MOD_CRASH.search(text) or _REQUIRED_BY.search(text)):
            return {"changed": False, "reason": "unknown"}
        mods = core._content_dir(instance_id, "mods")
        candidates = [
            path for path in mods.glob("*.jar") if path.is_file() and not path.is_symlink()
            and ids.intersection(_mod_ids(path))
        ]
        if len(candidates) != 1 or len(ids) != 1:
            return {"changed": False, "reason": "ambiguous", "mods": sorted(ids)[:8]}
        path = core.safe_child(mods, candidates[0].name)
        original = path.stat()
        core._rename_plan([path], False)
        return {"changed": True, "reason": reason, "filename": path.name,
                "stamp": (original.st_size, original.st_mtime_ns)}


def undo(instance_id, receipt):
    with core._LAUNCH_LOCK:
        info = core.get_instance(instance_id)
        if info["running"] or info["starting"]:
            raise RuntimeError("Спочатку закрий гру, щоб повернути мод.")
        mods = core._content_dir(instance_id, "mods")
        disabled = core.safe_child(mods, receipt["filename"] + ".disabled")
        if not disabled.is_file():
            raise FileNotFoundError("Файл мода переміщено або його вже ввімкнено.")
        current = disabled.stat()
        if (current.st_size, current.st_mtime_ns) != receipt["stamp"]:
            raise ValueError("Файл мода змінився. Перевір його у вкладці модів.")
        core._rename_plan([disabled], True)

"""Safe external-instance import, reversible FPS profiles and transactional pack updates."""
import hashlib
import json
import os
import re
import shutil
import time
import uuid
import zipfile
from pathlib import Path

import launcher_core as core
import modrinth_api
from config_store import INSTANCES_DIR, load_json, save_json, safe_child

RENDERERS = {"fabric": ("AANobbMI", "Sodium"), "quilt": ("AANobbMI", "Sodium"),
             "forge": ("sk9rgfiA", "Embeddium"), "neoforge": ("sk9rgfiA", "Embeddium")}
FPS_EXTRAS = (
    ("gvQqBUqZ", "Lithium", ("lithium",)),
    ("uXXizFIs", "FerriteCore", ("ferritecore",)),
    ("5ZwdcRci", "ImmediatelyFast", ("immediatelyfast",)),
    ("NNAgCjsB", "Entity Culling", ("entityculling",)),
    ("nmDcB62a", "ModernFix", ("modernfix",)),
)
RENDERER_MARKERS = ("sodium", "embeddium", "rubidium", "optifine")


def emit(callback, text, percent):
    if callback:
        callback(text, percent)


def reparse(path):
    try:
        return path.is_symlink() or path.is_junction()
    except (AttributeError, OSError):
        return path.is_symlink()


def copy_tree(source, target, keep_existing=False):
    if reparse(source) or not source.is_dir():
        raise ValueError("Папка недоступна або містить некоректний шлях.")
    target.mkdir(parents=True, exist_ok=True)
    stack = [(source, target)]
    while stack:
        src_dir, dst_dir = stack.pop()
        try:
            entries = list(os.scandir(src_dir))
        except OSError as exc:
            raise ValueError("Не вдалося прочитати папку збірки.") from exc
        for entry in entries:
            if entry.is_symlink():
                continue
            src, dst = Path(entry.path), dst_dir / entry.name
            try:
                if entry.is_dir(follow_symlinks=False):
                    dst.mkdir(parents=True, exist_ok=True)
                    stack.append((src, dst))
                elif entry.is_file(follow_symlinks=False) and not (keep_existing and dst.exists()):
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(src, dst)
            except OSError as exc:
                raise ValueError(f"Не вдалося скопіювати «{entry.name}».") from exc


def discover(root, game):
    try:
        found = core._discover_instance(root)
    except (OSError, ValueError, KeyError, json.JSONDecodeError):
        found = None
    name = root.name
    cfg = root / "instance.cfg"
    if cfg.is_file() and not reparse(cfg):
        try:
            match = re.search(r"(?m)^name=(.+)$", cfg.read_text(encoding="utf-8-sig", errors="replace")[:65536])
            if match and match[1].strip():
                name = match[1].strip()
        except OSError:
            pass
    for manifest_name in ("modrinth.index.json",):
        pack_index = root / manifest_name
        if pack_index.is_file() and not reparse(pack_index):
            try:
                data = json.loads(pack_index.read_text(encoding="utf-8-sig"))
                deps = data.get("dependencies", {})
                mc = deps.get("minecraft") if isinstance(deps, dict) else None
                loader, loader_version = "vanilla", ""
                for key, candidate in (("fabric-loader", "fabric"), ("quilt-loader", "quilt"), ("forge", "forge"), ("neoforge", "neoforge")):
                    if isinstance(deps, dict) and isinstance(deps.get(key), str):
                        loader, loader_version = candidate, deps[key]
                        break
                if isinstance(mc, str) and mc:
                    found = {"mc_version": mc, "loader": loader, "loader_version": loader_version}
                    name = str(data.get("name") or name)
            except (OSError, ValueError, TypeError):
                pass
    curseforge = root / "manifest.json"
    if curseforge.is_file() and not reparse(curseforge):
        try:
            data = json.loads(curseforge.read_text(encoding="utf-8-sig"))
            deps = data.get("dependencies", {})
            mc = deps.get("minecraft") if isinstance(deps, dict) else None
            loaders = deps.get("modLoaders", []) if isinstance(deps, dict) else []
            raw = loaders[0].get("id", "") if loaders and isinstance(loaders[0], dict) else ""
            match = re.match(r"(fabric|quilt|forge|neoforge)-(.*)", str(raw), re.I)
            loader, loader_version = (match[1].lower(), match[2]) if match else ("vanilla", "")
            if isinstance(mc, str) and mc:
                found = {"mc_version": mc, "loader": loader, "loader_version": loader_version}
                name = str(data.get("name") or name)
        except (OSError, ValueError, TypeError):
            pass
    # Installed CurseForge instances use minecraftinstance.json. Exported
    # manifests above are a different format and are not always present.
    cf_instance = root / "minecraftinstance.json"
    if cf_instance.is_file() and not reparse(cf_instance):
        try:
            data = json.loads(cf_instance.read_text(encoding="utf-8-sig"))
            mc = data.get("gameVersion")
            modloader = data.get("baseModLoader") or {}
            raw = str(modloader.get("name") or modloader.get("mavenVersion") or "")
            match = re.match(r"(fabric|quilt|forge|neoforge)[-_](.*)", raw, re.I)
            loader, loader_version = ((match[1].lower(), match[2]) if match else ("vanilla", ""))
            if isinstance(mc, str) and mc:
                found = {"mc_version": mc, "loader": loader, "loader_version": loader_version}
                name = str(data.get("name") or name)
        except (OSError, ValueError, TypeError):
            pass
    if found and found.get("mc_version"):
        return {"name": str(found.get("name") or name), "mc_version": str(found["mc_version"]),
                "loader": str(found.get("loader") or "vanilla").lower(),
                "loader_version": str(found.get("loader_version") or "")}

    versions = game / "versions"
    try:
        folders = sorted((p for p in versions.iterdir() if p.is_dir() and not reparse(p)),
                         key=lambda p: p.stat().st_mtime, reverse=True)
    except OSError:
        folders = []
    for folder in folders:
        file = folder / f"{folder.name}.json"
        if not file.is_file() or reparse(file):
            continue
        try:
            data = json.loads(file.read_text(encoding="utf-8-sig"))
            mc = data.get("inheritsFrom") or data.get("id")
            if not isinstance(mc, str) or not mc:
                continue
            ident, main = str(data.get("id") or ""), str(data.get("mainClass") or "").lower()
            loader, loader_version = "vanilla", ""
            for candidate in ("fabric", "quilt", "neoforge", "forge"):
                if candidate in ident.lower() or candidate in main:
                    loader = candidate
                    version_match = re.search(rf"{candidate}[-_]?([\w.+-]+)", ident, re.I)
                    loader_version = version_match[1] if version_match else ""
                    break
            return {"name": name, "mc_version": mc, "loader": loader, "loader_version": loader_version}
        except (OSError, ValueError, TypeError, json.JSONDecodeError):
            continue
    return None


def import_directory(source_path, progress_cb=None):
    core.ensure_dirs()
    selected = Path(str(source_path)).expanduser().resolve()
    if not selected.is_dir() or reparse(selected):
        raise ValueError("Обери папку збірки.")
    roots = [selected]
    for child in (".minecraft", "minecraft", "game"):
        path = selected / child
        if path.is_dir() and not reparse(path):
            roots.insert(0, path)
    if not any((selected / name).exists() for name in ("mods", "versions", "saves", "mmc-pack.json", "instance.cfg", "manifest.json", "minecraftinstance.json")):
        # Users often select Prism's `instances` folder from the picker instead
        # of selecting one profile inside it. Scan its direct children too.
        if selected.name.casefold() in {"instances", "instancesettings"}:
            roots.extend(p for p in selected.iterdir() if p.is_dir() and not reparse(p))
        for child in ("instances", "Instances", "instancesettings"):
            parent = selected / child
            if parent.is_dir() and not reparse(parent):
                roots.extend(p for p in parent.iterdir() if p.is_dir() and not reparse(p))
    chosen = None
    for root in roots:
        game = next((root / n for n in (".minecraft", "minecraft") if (root / n).is_dir() and not reparse(root / n)), root)
        info = discover(root, game)
        if info and info.get("mc_version"):
            chosen = root, game, info
            break
    if not chosen:
        raise ValueError("Не визначив версію гри в папці. Обери окрему збірку, не спільну папку лаунчера.")
    root, source, info = chosen
    emit(progress_cb, "Копіюю збірку. Оригінальну папку не змінюю…", 10)
    with __import__("tempfile").TemporaryDirectory(prefix=".pcat-import-", dir=INSTANCES_DIR) as temp:
        staged = Path(temp) / ".minecraft"
        copy_tree(source, staged)
        if not any((staged / n).exists() for n in ("mods", "versions", "saves", "options.txt")):
            raise ValueError("У вибраній папці не знайдено файлів Minecraft.")
        emit(progress_cb, "Створюю окрему копію збірки…", 85)
        instance = core.create_instance(str(info["name"] or root.name)[:70], info["mc_version"],
                                        info["loader"], info["loader_version"], prepared=staged)
    directory = core._instance_dir(instance["id"])
    meta = load_json(directory / "instance.json", dict)
    meta["imported_instance"] = True
    save_json(directory / "instance.json", meta)
    emit(progress_cb, "Імпорт завершено. Початкову збірку залишено на місці.", 100)
    return core.get_instance(instance["id"])


def _hash_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for part in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(part)
    return digest.hexdigest()


def toggle_fps_profile(instance_id, progress_cb=None):
    inst = core.get_instance(instance_id)
    if inst.get("running") or inst.get("starting"):
        raise RuntimeError("Закрий гру перед зміною профілю продуктивності.")
    profile_path = core._instance_dir(instance_id) / "instance.json"
    meta = load_json(profile_path, dict)
    game = core.minecraft_dir(instance_id)
    mods = game / "mods"
    mods.mkdir(parents=True, exist_ok=True)
    profile = meta.get("fps_profile")
    if isinstance(profile, dict) and profile.get("enabled"):
        removed, kept = [], []
        for item in profile.get("added_files", []):
            if not isinstance(item, dict) or not isinstance(item.get("name"), str):
                continue
            path = safe_child(mods, item["name"])
            if path.is_file() and _hash_file(path) == item.get("sha256"):
                path.unlink()
                removed.append(item["name"])
            elif path.exists():
                kept.append(item["name"])
        meta["ram_mb"] = int(profile.get("ram_mb", meta.get("ram_mb", 4096)))
        meta["jvm_args"] = str(profile.get("jvm_args", ""))
        meta.pop("fps_profile", None)
        save_json(profile_path, meta)
        result = core.get_instance(instance_id)
        result["fps_removed_files"], result["fps_kept_files"] = removed, kept
        return result
    loader = str(inst.get("loader") or "vanilla").lower()
    if loader not in RENDERERS:
        raise ValueError("FPS-профіль підтримує збірки Fabric, Quilt, Forge та NeoForge.")
    existing_files = [f.name.lower() for f in mods.iterdir() if f.is_file()]
    if any("optifine" in name for name in existing_files):
        raise ValueError("OptiFine виявлено у збірці. Автоматичний FPS-профіль може з ним конфліктувати, тому нічого не змінено.")
    renderer_present = any(any(marker in name for marker in RENDERER_MARKERS[:3]) for name in existing_files)
    renderer_project, renderer_name = RENDERERS[loader]
    planned = []
    if not renderer_present:
        planned.append((renderer_project, renderer_name, RENDERER_MARKERS[:3], True))
    planned.extend((project, label, markers, False) for project, label, markers in FPS_EXTRAS)
    compatible = []
    emit(progress_cb, "Перевіряю сумісні оптимізаційні моди…", 8)
    for project, label, markers, required in planned:
        if any(any(marker in filename for marker in markers) for filename in existing_files):
            continue
        versions = modrinth_api.get_project_versions(project, inst["mc_version"], loader)
        version = next((item for item in versions
                        if inst["mc_version"] in item.get("game_versions", [])
                        and loader in item.get("loaders", [])), None)
        if version:
            compatible.append((label, version, required))
        elif required:
            raise ValueError(f"Не знайдено сумісну версію {label} для цієї збірки.")
    if not renderer_present and not any(required for _, _, required in compatible):
        raise ValueError("Не знайшов сумісного Sodium або Embeddium. Збірка не змінена.")
    original_files = {f.name for f in mods.iterdir() if f.is_file()}
    installed = []
    try:
        selected_names = []
        for index, (label, version, _) in enumerate(compatible):
            emit(progress_cb, f"Встановлюю {label}…", min(15 + index * 55 // max(1, len(compatible)), 70))
            installed.extend(modrinth_api.install_version_with_deps(
                version, game, inst["mc_version"], loader, "mod", strict=True,
                progress_cb=(lambda text: emit(progress_cb, text, 60)) if progress_cb else None))
            selected_names.append(label)
        added = []
        for name in installed:
            path = safe_child(mods, name)
            if name not in original_files and path.is_file():
                added.append({"name": name, "sha256": _hash_file(path)})
        total = int(core.get_system_stats(include_data_size=False).get("system_ram_mb") or 8192)
        # Leave room for Windows, the launcher and integrated GPU memory.
        reserve = 6144 if total >= 24576 else (4096 if total <= 16384 else 5120)
        recommended = max(2048, min(8192, (total - reserve) // 512 * 512))
        flags = "-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=100"
        meta["fps_profile"] = {"enabled": True, "ram_mb": int(meta.get("ram_mb") or 4096),
                                "jvm_args": str(meta.get("jvm_args") or ""), "added_files": added,
                                "optimizer": ", ".join(selected_names) or "RAM/JVM settings",
                                "optimizers": selected_names, "applied_at": int(time.time())}
        meta["ram_mb"] = recommended
        existing_args = str(meta.get("jvm_args") or "").strip()
        meta["jvm_args"] = (existing_args + " " + flags).strip() if existing_args else flags
        save_json(profile_path, meta)
    except Exception:
        for path in mods.iterdir():
            if path.is_file() and path.name not in original_files:
                path.unlink(missing_ok=True)
        raise
    emit(progress_cb, "FPS-профіль застосовано.", 100)
    return core.get_instance(instance_id)


def _preserve_update_data(old_game, new_game):
    for name in ("saves", "screenshots", "resourcepacks", "shaderpacks"):
        source = old_game / name
        if source.is_dir() and not reparse(source):
            copy_tree(source, new_game / name, keep_existing=True)
    for name in ("options.txt", "servers.dat"):
        source, target = old_game / name, new_game / name
        if source.is_file() and not reparse(source):
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)


def update_from_mrpack(instance_id, mrpack_path, progress_cb=None):
    inst = core.get_instance(instance_id)
    if inst.get("running") or inst.get("starting"):
        raise RuntimeError("Закрий гру перед оновленням.")
    source = Path(str(mrpack_path)).expanduser().resolve()
    if source.suffix.lower() != ".mrpack" or not source.is_file() or reparse(source):
        raise ValueError("Обери коректний файл .mrpack.")
    try:
        with zipfile.ZipFile(source) as archive:
            index = archive.getinfo("modrinth.index.json")
            if index.file_size > 8 * 1024 * 1024:
                raise ValueError("Маніфест модпаку завеликий.")
            manifest = json.loads(archive.read(index))
    except (zipfile.BadZipFile, KeyError, json.JSONDecodeError) as exc:
        raise ValueError("Не вдалося прочитати файл .mrpack. Збірка не змінена.") from exc
    mc, loader, _ = core._pack_versions(manifest.get("dependencies"))
    if mc != inst["mc_version"] or loader != inst["loader"]:
        raise ValueError("Для безпечного оновлення потрібні та сама версія Minecraft і той самий завантажувач. Іншу версію імпортуй окремо.")
    emit(progress_cb, "Готую нову версію окремо. Поточна збірка лишається недоторканою…", 5)
    staged = core.install_local_mrpack(source, lambda text, pct: emit(progress_cb, text, max(10, pct * 70 // 100)))
    staged_dir, target_dir = core._instance_dir(staged["id"]), core._instance_dir(instance_id)
    stage_dir = INSTANCES_DIR / (".pcat-update-stage-" + uuid.uuid4().hex)
    backup_dir = INSTANCES_DIR / (".pcat-update-backup-" + uuid.uuid4().hex)
    old = load_json(target_dir / "instance.json", dict)
    committed = False
    try:
        _preserve_update_data(core.minecraft_dir(instance_id), core.minecraft_dir(staged["id"]))
        fresh = load_json(staged_dir / "instance.json", dict)
        for key in ("name", "ram_mb", "java_path", "jvm_args", "icon_color", "icon_file", "last_played"):
            if key in old:
                fresh[key] = old[key]
            else:
                fresh.pop(key, None)
        fresh["id"], fresh["updated_at"] = instance_id, int(time.time())
        save_json(staged_dir / "instance.json", fresh)
        icon_name = old.get("icon_file")
        if icon_name in {"instance-icon.png", "instance-icon.jpg", "instance-icon.webp"}:
            icon = safe_child(target_dir, icon_name)
            if icon.is_file():
                shutil.copy2(icon, safe_child(staged_dir, icon_name))
        emit(progress_cb, "Перевіряю нову версію перед заміною…", 90)
        new_game = core.minecraft_dir(staged["id"])
        if not new_game.is_dir() or not any(new_game.iterdir()):
            raise ValueError("Нова збірка не пройшла перевірку. Поточну версію залишено.")
        staged_dir.rename(stage_dir)
        target_dir.rename(backup_dir)
        try:
            stage_dir.rename(target_dir)
            checked = core.get_instance(instance_id)
            if checked["mc_version"] != mc or checked["loader"] != loader:
                raise RuntimeError("Перевірка оновленої збірки не пройшла.")
            committed = True
        except Exception:
            if target_dir.exists():
                shutil.rmtree(target_dir, ignore_errors=True)
            backup_dir.rename(target_dir)
            raise
        shutil.rmtree(backup_dir, ignore_errors=True)
        emit(progress_cb, f"Збірку «{inst['name']}» оновлено без втрати світів.", 100)
        return core.get_instance(instance_id)
    finally:
        if not committed:
            if stage_dir.exists():
                shutil.rmtree(stage_dir, ignore_errors=True)
            if staged_dir.exists():
                shutil.rmtree(staged_dir, ignore_errors=True)
            if backup_dir.exists() and not target_dir.exists():
                backup_dir.rename(target_dir)

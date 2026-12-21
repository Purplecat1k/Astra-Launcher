import json
import re
import shutil
import tempfile
import urllib.parse
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Callable

import requests

from config_store import INSTANCES_DIR, get_settings, load_json, save_json, safe_child

CF_PUBLIC_MIRROR = "https://api.curse.tools/v1"
CF_OFFICIAL_API = "https://api.curseforge.com/v1"
CF_SITE = "https://www.curseforge.com/minecraft"
SITE_SECTIONS = {"mod": "mc-mods", "shader": "shaders", "resourcepack": "texture-packs", "modpack": "modpacks"}
SITE_SORT = {"relevance": "relevancy", "downloads": "total downloads", "updated": "latest update", "newest": "creation date"}
UA = {"User-Agent": "AstraLauncher/1.2.7"}

CLASS_IDS = {
    "mod": 6,
    "resourcepack": 12,
    "shader": 6552,
    "modpack": 4471,
}

LOADER_IDS = {
    "forge": 1,
    "fabric": 4,
    "quilt": 5,
    "neoforge": 6,
}

SORT_FIELDS = {
    "relevance": 1,
    "downloads": 6,
    "updated": 3,
    "newest": 11,
}


def _cf_request(method: str, path: str, **kwargs) -> dict:
    settings = get_settings()
    api_key = (settings.get("curseforge_api_key") or "").strip()
    headers = dict(UA)
    if api_key:
        base = CF_OFFICIAL_API
        headers["x-api-key"] = api_key
    else:
        base = CF_PUBLIC_MIRROR
    resp = requests.request(method, f"{base}{path}", headers=headers, timeout=(5, 12), allow_redirects=False, **kwargs)
    resp.raise_for_status()
    if resp.status_code != 200:
        raise ValueError("Unexpected catalog response")
    data = resp.json()
    if not isinstance(data, dict) or "data" not in data:
        raise ValueError("Invalid catalog response")
    return data


def project_url(project_type, slug, file_id=""):
    section = SITE_SECTIONS[project_type]
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,180}", str(slug)):
        raise ValueError("Invalid project slug")
    url = f"{CF_SITE}/{section}/{slug}"
    if file_id:
        if not re.fullmatch(r"[1-9][0-9]{0,11}", str(file_id)):
            raise ValueError("Invalid file ID")
        url += f"/files/{file_id}"
    return url


def search_url(query, project_type, mc_version="", loader="", sort="downloads"):
    params = {"class": SITE_SECTIONS[project_type], "page": 1, "pageSize": 20,
              "sortBy": SITE_SORT.get(sort, SITE_SORT["downloads"])}
    if query.strip():
        params["search"] = query.strip()[:150]
    if mc_version:
        params["version"] = mc_version
    if project_type == "mod" and loader.lower() in LOADER_IDS:
        params["gameVersionTypeId"] = LOADER_IDS[loader.lower()]
    return f"{CF_SITE}/search?{urllib.parse.urlencode(params)}"


def _icon_url(logo):
    for value in (logo.get("thumbnailUrl"), logo.get("url")):
        if value and re.fullmatch(r"https://(?:media|mediafilez)\.forgecdn\.net/avatars/[A-Za-z0-9_./%-]+", value):
            return value
    return ""


def _cdn_download_url(file_obj: dict) -> str:
    url = file_obj.get("downloadUrl")
    if url:
        return url
    fid = int(file_obj["id"])
    fn = urllib.parse.quote(file_obj["fileName"])
    return f"https://edge.forgecdn.net/files/{fid // 1000}/{fid % 1000}/{fn}"


def _download_file(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    with requests.get(url, stream=True, headers=UA, timeout=60) as resp:
        resp.raise_for_status()
        with open(dest, "wb") as f:
            for chunk in resp.iter_content(chunk_size=1024 * 128):
                if chunk:
                    f.write(chunk)


def _target_subfolder(project_type: str) -> str:
    if project_type == "resourcepack":
        return "resourcepacks"
    if project_type == "shader":
        return "shaderpacks"
    return "mods"


def search_projects(
    query: str = "",
    project_type: str = "mod",
    mc_version: str = "",
    loader: str = "",
    sort: str = "downloads",
    offset: int = 0,
    limit: int = 20,
) -> dict:
    if project_type not in CLASS_IDS:
        raise ValueError("Unknown category")
    limit = min(50, max(1, int(limit)))
    params: dict = {
        "gameId": 432,
        "classId": CLASS_IDS[project_type],
        "sortField": SORT_FIELDS.get(sort, 6),
        "sortOrder": "desc",
        "index": min(10000 - limit, max(0, int(offset))),
        "pageSize": limit,
    }
    if query.strip():
        params["searchFilter"] = query.strip()[:150]
    if mc_version:
        params["gameVersion"] = mc_version
    if loader and loader.lower() in LOADER_IDS and project_type in ("mod", "modpack"):
        params["modLoaderType"] = LOADER_IDS[loader.lower()]

    raw = _cf_request("GET", "/mods/search", params=params)
    hits = []
    for item in raw.get("data") or []:
        slug = item.get("slug", "")
        if not re.fullmatch(r"[a-zA-Z0-9_-]{1,180}", slug) or not str(item.get("id", "")).isdigit():
            continue
        authors = [a.get("name", "") for a in (item.get("authors") or []) if a.get("name")]
        cats = [c.get("name", "") for c in (item.get("categories") or []) if c.get("name")]
        logo = item.get("logo") or {}
        hits.append({
            "project_id": str(item["id"]),
            "slug": slug,
            "title": item.get("name", ""),
            "author": authors[0] if authors else "CurseForge",
            "description": item.get("summary", ""),
            "icon_url": _icon_url(logo),
            "downloads": int(item.get("downloadCount") or 0),
            "display_categories": cats[:3],
            "source": "curseforge",
        })
    # The service's ranking can lag behind the displayed download counters.
    if sort == "downloads":
        hits.sort(key=lambda hit: hit["downloads"], reverse=True)
    total = int((raw.get("pagination") or {}).get("totalCount", len(hits)))
    return {"hits": hits, "total_hits": total, "source": "curseforge"}


def get_project_versions(project_id: str, mc_version: str = "", loader: str = "") -> list[dict]:
    if not re.fullmatch(r"[1-9][0-9]{0,11}", str(project_id)):
        raise ValueError("Invalid project ID")
    params: dict = {"pageSize": 25}
    if mc_version:
        params["gameVersion"] = mc_version
    if loader and loader.lower() in LOADER_IDS:
        params["modLoaderType"] = LOADER_IDS[loader.lower()]

    raw = _cf_request("GET", f"/mods/{project_id}/files", params=params)
    items = raw.get("data") or []
    out = []
    for f in items:
        if f.get("isAvailable") is False or not str(f.get("id", "")).isdigit():
            continue
        gvers = [v for v in (f.get("gameVersions") or []) if v and v[0].isdigit()]
        ldrs = [v for v in (f.get("gameVersions") or []) if v in ("Forge", "Fabric", "NeoForge", "Quilt")]
        if mc_version and gvers and mc_version not in gvers:
            continue
        if loader and ldrs and loader.lower() not in [name.lower() for name in ldrs]:
            continue
        out.append({
            "id": str(f["id"]),
            "project_id": str(project_id),
            "name": f.get("displayName") or f.get("fileName", ""),
            "version_number": f.get("fileName", ""),
            "game_versions": gvers[:6],
            "loaders": ldrs,
            "filename": f.get("fileName", ""),
            "download_url": f.get("downloadUrl"),
            "dependencies": f.get("dependencies") or [],
            "source": "curseforge",
        })
    return out


def choose_version(versions: list[dict], version_id: str = "") -> dict:
    if not versions:
        raise ValueError("Немає сумісних версій для завантаження.")
    if version_id:
        selected = next((v for v in versions if str(v.get("id", "")) == str(version_id)), None)
        if selected is None:
            raise ValueError("Обрана версія більше недоступна. Онови список і спробуй ще раз.")
        return selected
    return versions[0]


def install_file_with_deps(
    project_id: str,
    version_data: dict,
    instance_mc_dir: Path,
    mc_version: str,
    loader: str,
    project_type: str = "mod",
    visited: set[str] | None = None,
    progress_cb: Callable[[str], None] | None = None,
) -> list[str]:
    if visited is None:
        visited = set()

    pid = str(project_id)
    if pid in visited:
        return []
    visited.add(pid)

    fn = version_data.get("filename") or f"cf_{pid}_{version_data['id']}.jar"
    dl_url = version_data.get("download_url")
    if not dl_url:
        f_raw = _cf_request("GET", f"/mods/{pid}/files/{version_data['id']}")["data"]
        dl_url = _cdn_download_url(f_raw)
        fn = f_raw.get("fileName", fn)

    sub = _target_subfolder(project_type)
    dest_dir = instance_mc_dir / sub
    dest_file = dest_dir / fn
    installed: list[str] = []

    if not dest_file.exists() and not (dest_dir / f"{fn}.disabled").exists():
        if progress_cb:
            progress_cb(f"CurseForge: завантаження {fn}...")
        _download_file(dl_url, dest_file)
        installed.append(fn)

    # Required dependencies have relationType == 3 on CurseForge
    if project_type == "mod":
        for dep in version_data.get("dependencies") or []:
            if int(dep.get("relationType", 0)) != 3:
                continue
            dep_id = str(dep.get("modId", ""))
            if not dep_id or dep_id in visited:
                continue
            try:
                vers = get_project_versions(dep_id, mc_version, loader)
                if not vers:
                    continue
                installed.extend(
                    install_file_with_deps(
                        dep_id,
                        vers[0],
                        instance_mc_dir,
                        mc_version,
                        loader,
                        project_type="mod",
                        visited=visited,
                        progress_cb=progress_cb,
                    )
                )
            except Exception:
                continue

    return installed


def _parse_cf_loader(mod_loaders: list[dict]) -> tuple[str, str]:
    primary = next((m for m in mod_loaders if m.get("primary")), mod_loaders[0] if mod_loaders else None)
    if not primary:
        return "vanilla", ""
    raw_id = str(primary.get("id", "")).strip()
    if "-" in raw_id:
        ld, lver = raw_id.split("-", 1)
        return ld.lower(), lver
    return raw_id.lower() or "vanilla", ""


def install_local_cf_zip(
    zip_path: Path,
    emit_progress: Callable[[str, int], None],
    fallback_name: str = "",
) -> dict:
    import launcher_core

    with zipfile.ZipFile(zip_path, "r") as zf:
        if "manifest.json" not in zf.namelist():
            raise ValueError("Архів не містить manifest.json (не є модпаком CurseForge).")
        with zf.open("manifest.json") as f:
            manifest = json.load(f)

    mc_info = manifest.get("minecraft") or {}
    mc_version = mc_info.get("version", "")
    if not mc_version:
        raise ValueError("У manifest.json не вказано версію Minecraft.")
    loader, loader_ver = _parse_cf_loader(mc_info.get("modLoaders") or [])
    pack_name = manifest.get("name") or fallback_name or zip_path.stem

    overrides = manifest.get("overrides") or "overrides"
    if not isinstance(overrides, str):
        raise ValueError("Некоректний шлях overrides у модпаку.")
    overrides_prefix = overrides.replace("\\", "/").strip("/")
    prefix_parts = overrides_prefix.split("/")
    if (not overrides_prefix or overrides_prefix.startswith("/")
            or any(part in ("", ".", "..") for part in prefix_parts)):
        raise ValueError("Некоректний шлях overrides у модпаку.")

    # Preflight every override path before creating an instance or writing files.
    override_files = []
    with zipfile.ZipFile(zip_path, "r") as zf:
        for member in zf.namelist():
            norm = member.replace("\\", "/")
            if not norm.startswith(overrides_prefix + "/") or norm.endswith("/"):
                continue
            rel = norm[len(overrides_prefix) + 1:]
            parts = rel.split("/")
            if (not rel or rel.startswith("/") or any(part in ("", ".", "..") for part in parts)):
                raise ValueError("У модпаку є небезпечний шлях до файла.")
            # safe_child rejects Windows drive names, reserved devices and reparse points.
            probe = INSTANCES_DIR
            try:
                for part in parts:
                    probe = safe_child(probe, part)
            except (ValueError, OSError) as exc:
                raise ValueError("У модпаку є небезпечний шлях до файла.") from exc
            override_files.append((member, parts))

    emit_progress(f"Створення збірки {pack_name} ({mc_version} {loader})...", 8)
    inst = launcher_core.create_instance(pack_name, mc_version, loader, loader_ver)
    mc_dir = INSTANCES_DIR / inst["id"] / ".minecraft"
    mods_dir = mc_dir / "mods"
    mods_dir.mkdir(parents=True, exist_ok=True)

    # Extract overrides/ folder safely
    emit_progress("Копіювання конфігів overrides...", 15)
    with zipfile.ZipFile(zip_path, "r") as zf:
        for member, parts in override_files:
            dst = mc_dir
            for part in parts:
                dst = safe_child(dst, part)
            dst.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(member) as src, open(dst, "wb") as out:
                shutil.copyfileobj(src, out)

    files = manifest.get("files") or []
    total = len(files)
    done = 0

    def fetch_and_save(entry: dict):
        pid = entry.get("projectID")
        fid = entry.get("fileID")
        if not pid or not fid:
            raise ValueError("У файлі модпаку немає projectID або fileID.")
        meta = _cf_request("GET", f"/mods/{pid}/files/{fid}").get("data") or {}
        fn = meta.get("fileName") or f"cf_{pid}_{fid}.jar"
        url = _cdn_download_url(meta)
        target_dir = mc_dir / ("resourcepacks" if fn.endswith(".zip") else "mods")
        _download_file(url, target_dir / fn)

    if total > 0:
        with ThreadPoolExecutor(max_workers=6) as pool:
            futs = {pool.submit(fetch_and_save, entry): entry for entry in files}
            failed = []
            for fut in as_completed(futs):
                done += 1
                try:
                    fut.result()
                except Exception as exc:
                    filename = str(futs[fut].get("fileID", "?"))
                    failed.append(filename)
                pct = 20 + int((done / max(total, 1)) * 75)
                emit_progress(f"CurseForge: завантажено {done}/{total} файлів...", pct)
            if failed:
                try:
                    launcher_core.delete_instance(inst["id"])
                except Exception:
                    pass
                sample = ", ".join(failed[:5])
                raise RuntimeError(f"Не вдалося завантажити {len(failed)} файл(и) CurseForge ({sample}). Перевір з'єднання та спробуй ще раз.")

    emit_progress(f"Модпак «{pack_name}» встановлено!", 100)
    return launcher_core.get_instance(inst["id"])


def install_modpack_from_curseforge(
    project_id: str,
    version_data: dict,
    emit_progress: Callable[[str, int], None],
) -> dict:
    dl_url = version_data.get("download_url")
    fn = version_data.get("filename") or f"cf_modpack_{project_id}.zip"
    if not dl_url:
        f_raw = _cf_request("GET", f"/mods/{project_id}/files/{version_data['id']}")["data"]
        dl_url = _cdn_download_url(f_raw)
        fn = f_raw.get("fileName", fn)

    with tempfile.TemporaryDirectory(prefix="pcat-cf-") as tmpdir:
        zip_path = Path(tmpdir) / fn
        emit_progress(f"CurseForge: завантаження модпаку {fn}...", 4)
        _download_file(dl_url, zip_path)
        return install_local_cf_zip(zip_path, emit_progress, fallback_name=f"Modpack {project_id}")

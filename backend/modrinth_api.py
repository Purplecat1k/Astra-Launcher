import hashlib
import json
from pathlib import Path
from typing import Callable

import requests

from config_store import safe_child, staged_file

MODRINTH_API = "https://api.modrinth.com/v2"
HEADERS = {"User-Agent": "PCatLauncher/1.0 (https://github.com/PCatLauncher)"}


def search_projects(
    query: str = "",
    project_type: str = "mod",
    mc_version: str = "",
    loader: str = "",
    sort: str = "relevance",
    offset: int = 0,
    limit: int = 20,
) -> dict:
    facets = [[f"project_type:{project_type}"]]
    if mc_version:
        facets.append([f"versions:{mc_version}"])
    if loader and loader != "vanilla" and project_type in ("mod", "modpack"):
        facets.append([f"categories:{loader}"])

    params = {
        "query": query.strip(),
        "facets": json.dumps(facets),
        "index": sort,
        "offset": offset,
        "limit": limit,
    }
    resp = requests.get(f"{MODRINTH_API}/search", params=params, headers=HEADERS, timeout=20)
    resp.raise_for_status()
    return resp.json()


def get_project(project_id: str) -> dict:
    resp = requests.get(f"{MODRINTH_API}/project/{project_id}", headers=HEADERS, timeout=20)
    resp.raise_for_status()
    return resp.json()


def get_project_versions(project_id: str, mc_version: str = "", loader: str = "") -> list[dict]:
    params = {}
    if mc_version:
        params["game_versions"] = json.dumps([mc_version])
    if loader and loader != "vanilla":
        params["loaders"] = json.dumps([loader])
    resp = requests.get(
        f"{MODRINTH_API}/project/{project_id}/version",
        params=params,
        headers=HEADERS,
        timeout=20,
    )
    resp.raise_for_status()
    return resp.json()


def choose_version(versions: list[dict], version_id: str = "") -> dict:
    if not versions:
        raise ValueError("Немає сумісних версій для завантаження.")
    if version_id:
        selected = next((v for v in versions if str(v.get("id", "")) == str(version_id)), None)
        if selected is None:
            raise ValueError("Обрана версія більше недоступна. Онови список і спробуй ще раз.")
        return selected
    return versions[0]


def _download_file(url: str, dest: Path, hashes: dict | None = None) -> None:
    digest = hashlib.sha512() if hashes and hashes.get("sha512") else hashlib.sha1()
    expected = (hashes or {}).get(digest.name)
    with staged_file(dest) as temp:
        with requests.get(url, stream=True, headers=HEADERS, timeout=(10, 30)) as resp:
            resp.raise_for_status()
            with temp.open("wb") as stream:
                for chunk in resp.iter_content(chunk_size=128 * 1024):
                    if expected:
                        digest.update(chunk)
                    stream.write(chunk)
        if expected and digest.hexdigest() != expected.lower():
            raise ValueError(f"Контрольна сума {dest.name} не збігається.")


def _target_subfolder(project_type: str) -> str:
    if project_type == "resourcepack":
        return "resourcepacks"
    if project_type == "shader":
        return "shaderpacks"
    return "mods"


def install_version_with_deps(
    version_data: dict,
    instance_mc_dir: Path,
    mc_version: str,
    loader: str,
    project_type: str = "mod",
    visited: set[str] | None = None,
    progress_cb: Callable[[str], None] | None = None,
    *,
    strict: bool = False,
) -> list[str]:
    if visited is None:
        visited = set()
    proj_id = version_data.get("project_id", "")
    if proj_id in visited:
        return []
    if proj_id:
        visited.add(proj_id)
    if strict and (mc_version not in version_data.get("game_versions", [])
                   or loader not in version_data.get("loaders", [])):
        raise ValueError("Залежність несумісна з обраною версією гри або завантажувачем.")

    files = version_data.get("files") or []
    primary = next((file for file in files if file.get("primary")), files[0] if files else None)
    if not primary:
        raise ValueError("У вибраній версії немає файлів для завантаження.")

    dest_dir = safe_child(instance_mc_dir, _target_subfolder(project_type))
    dest_file = safe_child(dest_dir, primary["filename"])
    installed_names: list[str] = []

    if project_type == "mod":
        for dependency in version_data.get("dependencies") or []:
            if dependency.get("dependency_type") != "required":
                continue
            version_id = dependency.get("version_id")
            project_id = dependency.get("project_id")
            if project_id and project_id in visited:
                continue
            try:
                if version_id:
                    response = requests.get(f"{MODRINTH_API}/version/{version_id}", headers=HEADERS, timeout=20)
                    response.raise_for_status()
                    version = response.json()
                elif project_id:
                    versions = get_project_versions(project_id, mc_version, loader)
                    if not versions:
                        raise ValueError("Немає сумісної версії обов’язкової залежності.")
                    version = versions[0]
                else:
                    raise ValueError("У залежності немає ідентифікатора Modrinth.")
                installed_names.extend(install_version_with_deps(
                    version, instance_mc_dir, mc_version, loader, project_type="mod",
                    visited=visited, progress_cb=progress_cb, strict=strict,
                ))
            except (requests.RequestException, OSError, ValueError, KeyError):
                if strict:
                    raise

    disabled_file = safe_child(dest_dir, dest_file.name + ".disabled")
    if strict and disabled_file.exists() and not dest_file.exists():
        raise ValueError(f"{dest_file.name} вимкнений.")
    if not dest_file.exists() and not disabled_file.exists():
        if progress_cb:
            progress_cb(f"Завантаження {dest_file.name}...")
        hashes = primary.get("hashes")
        if strict and not (isinstance(hashes, dict) and (hashes.get("sha512") or hashes.get("sha1"))):
            raise ValueError("Modrinth не надав контрольну суму файла.")
        _download_file(primary["url"], dest_file, hashes)
        installed_names.append(dest_file.name)
    return installed_names

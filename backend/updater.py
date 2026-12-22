"""Verified Windows self-updates from this launcher's GitHub Releases."""

import hashlib
import os
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlparse

import requests

import version_info


API_URL = f"https://api.github.com/repos/{version_info.UPDATE_REPOSITORY}/releases/latest"
USER_AGENT = "AstraLauncher-Updater/1.2.7"
MAX_INSTALLER_BYTES = 250 * 1024 * 1024
VERSION_RE = re.compile(r"^v?(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.-]+)?$")
INSTALLER_NAME = "AstraLauncher-Setup.exe"


def _version_tuple(value):
    match = VERSION_RE.fullmatch(str(value or "").strip())
    if not match:
        raise ValueError("Release tag must use a version such as v1.2.3")
    return tuple(int(part) for part in match.groups())


def _sha256_from_release(asset):
    digest = str(asset.get("digest") or "").strip()
    if digest.lower().startswith("sha256:"):
        digest = digest.split(":", 1)[1]
    if re.fullmatch(r"[0-9a-fA-F]{64}", digest):
        return digest.lower()
    return ""


class LauncherUpdater:
    def __init__(self, install_dir):
        self.install_dir = Path(install_dir).resolve()
        self._release = None

    @staticmethod
    def _request(url, *, stream=False):
        response = requests.get(
            url,
            headers={"User-Agent": USER_AGENT, "Accept": "application/vnd.github+json"},
            timeout=(10, 30),
            stream=stream,
        )
        response.raise_for_status()
        return response

    def check(self):
        try:
            response = self._request(API_URL)
            release = response.json()
            tag = str(release.get("tag_name") or "").strip()
            latest = _version_tuple(tag)
            current = _version_tuple(version_info.APP_VERSION)
            if latest <= current:
                self._release = None
                return {
                    "status": "up_to_date",
                    "current_version": version_info.APP_VERSION,
                    "latest_version": tag.lstrip("v"),
                    "installable": False,
                }

            assets = release.get("assets") or []
            installer = next(
                (item for item in assets if item.get("name") == INSTALLER_NAME), None
            )
            checksum = next(
                (item for item in assets if item.get("name") == INSTALLER_NAME + ".sha256"), None
            )
            if not installer or not installer.get("browser_download_url"):
                return {
                    "status": "asset_missing",
                    "current_version": version_info.APP_VERSION,
                    "latest_version": tag.lstrip("v"),
                    "release_url": release.get("html_url", ""),
                    "installable": False,
                }

            installer_url = str(installer["browser_download_url"])
            if urlparse(installer_url).scheme != "https" or urlparse(installer_url).hostname != "github.com":
                return {"status": "network_error", "current_version": version_info.APP_VERSION, "installable": False}

            expected = _sha256_from_release(installer)
            checksum_url = str((checksum or {}).get("browser_download_url") or "")
            if checksum_url and (urlparse(checksum_url).scheme != "https" or urlparse(checksum_url).hostname != "github.com"):
                return {"status": "network_error", "current_version": version_info.APP_VERSION, "installable": False}
            self._release = {
                "tag": tag,
                "version": tag.lstrip("v"),
                "url": installer_url,
                "sha256": expected,
                "checksum_url": checksum_url,
                "release_url": release.get("html_url", ""),
                "size": int(installer.get("size") or 0),
            }
            installable = bool(expected or self._release["checksum_url"])
            return {
                "status": "available" if installable else "checksum_missing",
                "current_version": version_info.APP_VERSION,
                "latest_version": self._release["version"],
                "release_url": self._release["release_url"],
                "installable": installable,
            }
        except requests.HTTPError as exc:
            code = exc.response.status_code if exc.response is not None else 0
            return {
                "status": "no_release" if code == 404 else "network_error",
                "current_version": version_info.APP_VERSION,
                "installable": False,
            }
        except (requests.RequestException, ValueError, TypeError, KeyError):
            self._release = None
            return {
                "status": "network_error",
                "current_version": version_info.APP_VERSION,
                "installable": False,
            }

    def _expected_sha256(self, release):
        expected = release["sha256"]
        if expected:
            return expected
        if not release["checksum_url"]:
            raise RuntimeError("The release does not include a verifiable SHA-256 checksum")
        response = self._request(release["checksum_url"])
        text = response.text.strip()
        match = re.search(r"\b([0-9a-fA-F]{64})\b", text)
        if not match:
            raise RuntimeError("The release checksum file is invalid")
        return match.group(1).lower()

    def download_and_launch(self, wait_pid):
        release = self._release
        if not release:
            result = self.check()
            if result.get("status") != "available":
                raise RuntimeError("No installable launcher update is available")
            release = self._release
        if not release or not (release["sha256"] or release["checksum_url"]):
            raise RuntimeError("The release has no trusted installer checksum")
        if release["size"] and release["size"] > MAX_INSTALLER_BYTES:
            raise RuntimeError("The update installer exceeds the allowed download size")

        expected = self._expected_sha256(release)
        path = Path(tempfile.gettempdir()) / (
            f"AstraLauncher-update-{release['version']}-{os.getpid()}.exe"
        )
        digest = hashlib.sha256()
        size = 0
        response = self._request(release["url"], stream=True)
        try:
            with path.open("wb") as output:
                for chunk in response.iter_content(chunk_size=1024 * 256):
                    if not chunk:
                        continue
                    size += len(chunk)
                    if size > MAX_INSTALLER_BYTES:
                        raise RuntimeError("The update installer exceeds the allowed download size")
                    digest.update(chunk)
                    output.write(chunk)
        except Exception:
            path.unlink(missing_ok=True)
            raise
        finally:
            response.close()

        if digest.hexdigest().lower() != expected:
            path.unlink(missing_ok=True)
            raise RuntimeError("The update checksum did not match")
        with path.open("rb") as installer:
            if installer.read(2) != b"MZ":
                path.unlink(missing_ok=True)
                raise RuntimeError("The downloaded update is not a Windows installer")

        subprocess.Popen(
            [
                str(path),
                "--pcat-update-dir",
                str(self.install_dir),
                "--pcat-wait-pid",
                str(int(wait_pid)),
            ],
            cwd=str(self.install_dir),
            close_fds=True,
        )
        return {"version": release["version"]}

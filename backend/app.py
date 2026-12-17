import ctypes
import json
import os
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path

import webview

sys.path.insert(0, str(Path(__file__).resolve().parent))

import ai_builder
import ai_language
import auth_manager
import config_store
import cosmetics_manager
import curseforge_api
import friends_manager
import java_manager
import java_friends
import launcher_core
import modrinth_api
import mod_repair


class LauncherApi:
    def __init__(self, shortcut_instance_id=""):
        self._window = None
        self._shortcut_instance_id = shortcut_instance_id
        self._active_chat_code = ""
        self._presence_status = "У лаунчері"
        self._stop_bg = False
        self._maximized = False
        self._stops = set()
        self._login_lock = threading.Lock()
        self._mrpack_lock = threading.Lock()
        self._repair_lock = threading.Lock()
        self._crashes = {}
        self._repair_receipts = {}
        self._ai_chat_lock = threading.Lock()
        self._ai_history = []
        self._ai_request = ""
        self._ai_plan = None
        self._bootstrap_java_lock = threading.Lock()
        self._bootstrap_java_started = False
        self._system_stats_lock = threading.Lock()
        self._system_stats_refreshing = False
        self._world_size_lock = threading.Lock()
        self._world_size_queue = []
        self._world_size_pending = set()
        self._world_size_worker_running = False

    def _emit(self, event_name: str, payload: dict):
        if not self._window:
            return
        try:
            data_json = json.dumps(payload, ensure_ascii=False)
            self._window.evaluate_js(
                f"window.__onBackendEvent && window.__onBackendEvent({json.dumps(event_name)}, {data_json});"
            )
        except Exception:
            pass

    # Window controls
    def win_minimize(self):
        if self._window:
            self._window.minimize()

    def win_toggle_maximize(self):
        if not self._window:
            return
        if self._maximized:
            self._window.restore()
        else:
            self._window.maximize()

    def win_close(self):
        self._stop_bg = True
        if self._window:
            self._window.destroy()

    # Initial bootstrap
    def get_bootstrap_data(self):
        config_store.ensure_dirs()
        with self._bootstrap_java_lock:
            if not self._bootstrap_java_started:
                self._bootstrap_java_started = True
                timer = threading.Timer(0.35, self._load_bootstrap_javas)
                timer.daemon = True
                timer.start()
        return {
            "settings": self._public_settings(config_store.get_settings()),
            "accounts": auth_manager.list_accounts(),
            "instances": launcher_core.list_instances(),
            "javas": java_manager.cached_java_installations(),
            "data_dir": str(config_store.DATA_DIR),
            "friends": friends_manager.get_friends_state(),
            "shortcut_instance_id": self._shortcut_instance_id,
        }

    def _load_bootstrap_javas(self):
        try:
            javas = java_manager.scan_java_installations()
            self._emit("javas_updated", {"javas": javas})
        except Exception:
            self._emit("javas_updated", {"javas": []})

    # Versions & Loaders
    def get_mc_versions(self, include_snapshots=False):
        return launcher_core.get_minecraft_versions(bool(include_snapshots))

    def get_loader_versions(self, loader, mc_version):
        return launcher_core.get_loader_versions(loader, mc_version)

    # Instances
    def list_instances(self):
        return launcher_core.list_instances()

    def pick_instance_icon(self, instance_id):
        if not self._window:
            return None
        result = self._window.create_file_dialog(
            webview.FileDialog.OPEN,
            allow_multiple=False,
            file_types=("Image Files (*.png;*.jpg;*.jpeg;*.webp)",),
        )
        if not result:
            return None
        return launcher_core.set_instance_icon(instance_id, result[0])

    def clear_instance_icon(self, instance_id):
        return launcher_core.clear_instance_icon(instance_id)

    def create_instance_shortcut(self, instance_id):
        instance = launcher_core.get_instance(instance_id)
        base_dir = config_store.BASE_DIR
        pythonw = base_dir / ".python" / "pythonw.exe"
        app_script = base_dir / "backend" / "app.py"
        if not pythonw.is_file() or not app_script.is_file():
            raise RuntimeError("Не вдалося знайти файли portable-лаунчера для ярлика.")

        desktop_buffer = ctypes.create_unicode_buffer(32768)
        try:
            result = ctypes.windll.shell32.SHGetFolderPathW(None, 0x10, None, 0, desktop_buffer)
            desktop = Path(desktop_buffer.value) if result == 0 and desktop_buffer.value else Path.home() / "Desktop"
        except (AttributeError, OSError):
            desktop = Path.home() / "Desktop"
        if not desktop.is_dir():
            raise RuntimeError("Не вдалося знайти папку робочого столу Windows.")

        clean_name = "".join(
            "_" if ord(char) < 32 or char in '<>:"/\\|?*' else char
            for char in instance["name"]
        ).strip(" .")[:72] or "PCatLauncher"
        if Path(clean_name).is_reserved():
            clean_name = f"PCat-{clean_name}"
        base_name = f"{clean_name} ({instance_id})"
        launch_args = f'"{app_script}" --instance "{instance_id}"'
        icon_path = base_dir / "PCatLauncher.exe"
        if not icon_path.is_file():
            icon_path = base_dir / "ui" / "pcat.ico"

        script = r"""
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject WScript.Shell
$desktop = $env:PCAT_SHORTCUT_DESKTOP
$base = $env:PCAT_SHORTCUT_NAME
$target = $env:PCAT_SHORTCUT_TARGET
$launchArgs = $env:PCAT_SHORTCUT_ARGUMENTS
$working = $env:PCAT_SHORTCUT_WORKING
$icon = $env:PCAT_SHORTCUT_ICON
$number = 1
while ($true) {
  $suffix = if ($number -eq 1) { '' } else { " ($number)" }
  $shortcutPath = Join-Path $desktop ($base + $suffix + '.lnk')
  if (-not (Test-Path -LiteralPath $shortcutPath)) { break }
  $existing = $shell.CreateShortcut($shortcutPath)
  if ($existing.TargetPath -ieq $target -and $existing.Arguments -ceq $launchArgs) { break }
  $number++
}
$link = $shell.CreateShortcut($shortcutPath)
$link.TargetPath = $target
$link.Arguments = $launchArgs
$link.WorkingDirectory = $working
$link.Description = 'Відкрити цю збірку в PCatLauncher'
if (Test-Path -LiteralPath $icon) { $link.IconLocation = "$icon,0" }
$link.Save()
"""
        env = os.environ.copy()
        env.update({
            "PCAT_SHORTCUT_DESKTOP": str(desktop),
            "PCAT_SHORTCUT_NAME": base_name,
            "PCAT_SHORTCUT_TARGET": str(pythonw),
            "PCAT_SHORTCUT_ARGUMENTS": launch_args,
            "PCAT_SHORTCUT_WORKING": str(base_dir),
            "PCAT_SHORTCUT_ICON": str(icon_path),
        })
        powershell = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
        if not Path(powershell).is_file():
            raise RuntimeError("Windows PowerShell не знайдено, тому ярлик не створено.")
        try:
            result = subprocess.run(
                [powershell, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
                capture_output=True, text=True, encoding="utf-8", errors="replace",
                timeout=15, creationflags=0x08000000, env=env,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise RuntimeError("Не вдалося створити ярлик на робочому столі.") from exc
        if result.returncode:
            raise RuntimeError("Windows не змогла зберегти ярлик збірки.")
        return {"created": True, "name": instance["name"]}

    def create_instance(self, name, mc_version, loader="vanilla", loader_version="", ram_mb=None, icon_color="#8b5cf6"):
        return launcher_core.create_instance(name, mc_version, loader, loader_version, ram_mb, icon_color)

    def update_instance(self, instance_id, updates):
        return launcher_core.update_instance_settings(instance_id, updates)

    def delete_instance(self, instance_id):
        return launcher_core.delete_instance(instance_id)

    def delete_demo_data(self):
        return launcher_core.delete_demo_data()

    def open_instance_folder(self, instance_id, subfolder=""):
        target = launcher_core.minecraft_dir(instance_id)
        if subfolder:
            target = config_store.safe_child(target, subfolder)
        target.mkdir(parents=True, exist_ok=True)
        os.startfile(str(target))
        return True

    def list_content(self, instance_id, kind="mods"):
        return launcher_core.list_instance_content(instance_id, kind)

    def toggle_content(self, instance_id, kind, filename):
        return launcher_core.toggle_content_file(instance_id, kind, filename)

    def delete_content(self, instance_id, kind, filename):
        return launcher_core.delete_content_file(instance_id, kind, filename)

    def pick_and_add_content(self, instance_id, kind):
        if not self._window:
            return []
        file_types = ("Mod Files (*.jar)",) if kind == "mods" else ("Archive Files (*.zip)",)
        result = self._window.create_file_dialog(
            webview.FileDialog.OPEN, allow_multiple=True, file_types=file_types
        )
        if not result:
            return launcher_core.list_instance_content(instance_id, kind)
        return launcher_core.add_local_content_files(instance_id, kind, list(result))

    def set_all_content_enabled(self, instance_id, kind, enabled):
        return launcher_core.set_all_content_enabled(instance_id, kind, bool(enabled))

    def clone_instance(self, instance_id):
        launcher_core.clone_instance(instance_id)
        return launcher_core.list_instances()

    def import_mrpack_dialog(self):
        if not self._window:
            return None
        if not self._mrpack_lock.acquire(blocking=False):
            raise RuntimeError("Імпорт модпаку вже триває.")
        try:
            result = self._window.create_file_dialog(
                webview.FileDialog.OPEN,
                allow_multiple=False,
                file_types=("Modrinth Modpack (*.mrpack)",),
            )
            if not result:
                return None
            path = Path(result[0])
            if path.suffix.lower() != ".mrpack":
                raise ValueError("Обери файл із розширенням .mrpack.")

            def progress(message, percent):
                self._emit("progress", {"instance_id": "mrpack", "message": message,
                                        "percent": percent, "active": True})

            progress("Читання модпаку...", 0)
            try:
                instance = launcher_core.install_local_mrpack(path, progress)
            except Exception:
                self._emit("progress", {"instance_id": "mrpack", "percent": 0,
                                        "active": False, "error": True})
                raise
            self._emit("progress", {"instance_id": "mrpack", "message": "Готово!",
                                    "percent": 100, "active": False})
            return instance
        finally:
            self._mrpack_lock.release()

    # Worlds, Backups & Screenshots
    def list_worlds(self, instance_id=""):
        worlds = launcher_core.list_worlds(instance_id)
        with self._world_size_lock:
            for world in worlds:
                if world.get("size_mb") is not None:
                    continue
                key = (world["instance_id"], world["folder_name"])
                if key not in self._world_size_pending:
                    self._world_size_pending.add(key)
                    self._world_size_queue.append(key)
            if self._world_size_queue and not self._world_size_worker_running:
                self._world_size_worker_running = True
                threading.Thread(target=self._calculate_world_sizes, daemon=True).start()
        return worlds

    def _calculate_world_sizes(self):
        while True:
            with self._world_size_lock:
                if not self._world_size_queue:
                    self._world_size_worker_running = False
                    return
                instance_id, folder_name = self._world_size_queue.pop(0)
            try:
                size_mb = launcher_core.measure_world_size(instance_id, folder_name)
                self._emit("world_size_updated", {
                    "instance_id": instance_id,
                    "folder_name": folder_name,
                    "size_mb": size_mb,
                })
            except (OSError, ValueError):
                self._emit("world_size_updated", {
                    "instance_id": instance_id,
                    "folder_name": folder_name,
                    "size_mb": None,
                    "error": True,
                })
            finally:
                with self._world_size_lock:
                    self._world_size_pending.discard((instance_id, folder_name))

    def open_world_folder(self, instance_id, world_folder):
        target = launcher_core.world_dir(instance_id, world_folder)
        if target.is_dir():
            os.startfile(str(target))
            return True
        return False

    def backup_world(self, instance_id, world_folder):
        zip_path = launcher_core.backup_world(instance_id, world_folder)
        return {"zip_path": zip_path, "stats": self.get_system_stats()}

    def open_backups_folder(self):
        target = config_store.DATA_DIR / "backups"
        target.mkdir(parents=True, exist_ok=True)
        os.startfile(str(target))
        return True

    def list_screenshots(self, instance_id=""):
        return launcher_core.list_screenshots(instance_id)

    def delete_screenshot(self, instance_id, filename):
        return launcher_core.delete_screenshot(instance_id, filename)

    def get_system_stats(self):
        stats = launcher_core.get_system_stats(include_data_size=False)
        with self._system_stats_lock:
            if not self._system_stats_refreshing:
                self._system_stats_refreshing = True
                timer = threading.Timer(0.5, self._refresh_system_stats)
                timer.daemon = True
                timer.start()
        return stats

    def _refresh_system_stats(self):
        try:
            stats = launcher_core.get_system_stats(include_data_size=True)
            self._emit("system_stats_updated", stats)
        except Exception:
            pass
        finally:
            with self._system_stats_lock:
                self._system_stats_refreshing = False

    # Launch / Stop
    def launch_instance(self, instance_id):
        def worker():
            try:
                since = time.time()
                with self._repair_lock:
                    self._crashes.pop(instance_id, None)

                def on_exit(iid, code):
                    self._presence_status = "У лаунчері"
                    stopped = iid in self._stops
                    self._stops.discard(iid)
                    ticket = None
                    if code and not stopped and iid != launcher_core.DEMO_INSTANCE_ID:
                        try:
                            if mod_repair.check_crash(iid, since):
                                ticket = uuid.uuid4().hex
                                with self._repair_lock:
                                    self._crashes[iid] = (ticket, since)
                        except (OSError, ValueError):
                            pass
                    self._emit("game_exit", {"instance_id": iid, "code": code, "stopped": stopped,
                                              "repair_ticket": ticket})
                    if iid != launcher_core.DEMO_INSTANCE_ID:
                        threading.Thread(
                            target=lambda: friends_manager.publish_presence(self._presence_status),
                            daemon=True,
                        ).start()

                launcher_core.launch_instance(
                    instance_id,
                    emit_progress=lambda msg, pct: self._emit(
                        "progress", {"instance_id": instance_id, "message": msg, "percent": pct, "active": True}
                    ),
                    emit_log=lambda iid, line: self._emit("log", {"instance_id": iid, "line": line}),
                    on_exit=on_exit,
                )
                self._emit("game_started", {"instance_id": instance_id})
                try:
                    inst = launcher_core.get_instance(instance_id)
                    if inst.get("demo_only"):
                        self._presence_status = "У лаунчері"
                    else:
                        self._presence_status = f"Грає в {inst['name']} ({inst['mc_version']})"
                        threading.Thread(target=friends_manager.publish_presence, args=(self._presence_status,), daemon=True).start()
                except Exception:
                    pass
                self._emit(
                    "progress",
                    {"instance_id": instance_id, "message": "Гру запущено!", "percent": 100, "active": False},
                )
                if config_store.get_settings().get("close_on_launch"):
                    self.win_minimize()
            except Exception as e:
                self._emit("game_failed", {"instance_id": instance_id})
                self._emit(
                    "progress",
                    {"instance_id": instance_id, "message": str(e), "percent": 0, "active": False, "error": True},
                )
                self._emit("toast", {"type": "error", "message": str(e)})

        threading.Thread(target=worker, daemon=True).start()
        return True

    def launch_demo(self):
        if not auth_manager.can_launch_demo():
            raise PermissionError(auth_manager.demo_signin_required_message())
        demo = launcher_core.ensure_demo_instance()
        return self.launch_instance(demo["id"])

    def stop_instance(self, instance_id):
        self._stops.add(instance_id)
        try:
            if launcher_core.stop_instance(instance_id):
                return True
        except Exception:
            self._stops.discard(instance_id)
            raise
        self._stops.discard(instance_id)
        return False

    def repair_mod_crash(self, instance_id, ticket):
        with self._repair_lock:
            crash = self._crashes.get(instance_id)
            if not crash or crash[0] != ticket:
                raise ValueError("Цей звіт більше не актуальний.")
            outcome = mod_repair.repair(instance_id, crash[1])
            self._crashes.pop(instance_id, None)
            if outcome["changed"]:
                self._repair_receipts[ticket] = (instance_id, outcome)
                self._emit("content_updated", {"instance_id": instance_id, "kind": "mods"})
                self._emit("instances_updated", {"instances": launcher_core.list_instances()})
            return {key: value for key, value in outcome.items() if key != "stamp"}

    def undo_mod_repair(self, instance_id, ticket):
        with self._repair_lock:
            entry = self._repair_receipts.get(ticket)
            if not entry or entry[0] != instance_id:
                raise ValueError("Виправлення вже скасовано або його не знайдено.")
            mod_repair.undo(instance_id, entry[1])
            self._repair_receipts.pop(ticket, None)
            self._emit("content_updated", {"instance_id": instance_id, "kind": "mods"})
            self._emit("instances_updated", {"instances": launcher_core.list_instances()})

    def get_instance_logs(self, instance_id):
        return launcher_core.get_instance_logs(instance_id)

    # CurseForge only exposes public metadata to the WebView. Files stay on the project site.
    def search_curseforge(self, query="", project_type="mod", mc_version="", loader="", sort="downloads", offset=0):
        return curseforge_api.search_projects(query, project_type, mc_version, loader, sort, offset, 20)

    def get_curseforge_versions(self, project_id, mc_version="", loader=""):
        rows = curseforge_api.get_project_versions(project_id, mc_version, loader)
        return [{k: row[k] for k in ("id", "name", "game_versions", "loaders")} for row in rows]

    def install_curseforge_item(self, instance_id, project_id, project_type="mod", version_id=""):
        def worker():
            target_id = instance_id
            try:
                if project_type not in {"mod", "resourcepack", "shader", "modpack"}:
                    raise ValueError("Невідомий тип проєкту CurseForge.")

                if project_type == "modpack":
                    versions = curseforge_api.get_project_versions(project_id)
                    version = curseforge_api.choose_version(versions, version_id)
                    instance = curseforge_api.install_modpack_from_curseforge(
                        project_id, version,
                        emit_progress=lambda message, percent: self._emit(
                            "progress", {"instance_id": "modpack", "message": message,
                                         "percent": percent, "active": True}
                        ),
                    )
                    self._emit("progress", {"instance_id": "modpack", "message": "Готово!",
                                            "percent": 100, "active": False})
                    self._emit("instances_updated", {"instances": launcher_core.list_instances()})
                    self._emit("toast", {"type": "success", "message": f"Збірку «{instance['name']}» створено!"})
                    return

                instance = launcher_core.get_instance(instance_id)
                mc_version = instance["mc_version"]
                loader = instance.get("loader", "vanilla") if project_type == "mod" else ""
                if project_type == "mod" and loader == "vanilla":
                    raise ValueError("Для модів потрібна збірка із завантажувачем.")

                versions = curseforge_api.get_project_versions(project_id, mc_version, loader)
                version = curseforge_api.choose_version(versions, version_id)
                self._emit("progress", {"instance_id": instance_id,
                                        "message": "Завантаження з CurseForge...",
                                        "percent": 25, "active": True})
                installed = curseforge_api.install_file_with_deps(
                    project_id, version, launcher_core.minecraft_dir(instance_id),
                    mc_version, loader, project_type,
                    progress_cb=lambda message: self._emit(
                        "progress", {"instance_id": instance_id, "message": message,
                                     "percent": 65, "active": True}
                    ),
                )
                self._emit("progress", {"instance_id": instance_id, "message": "Готово!",
                                        "percent": 100, "active": False})
                self._emit("content_updated", {"instance_id": instance_id,
                                               "kind": curseforge_api._target_subfolder(project_type)})
                self._emit("instances_updated", {"instances": launcher_core.list_instances()})
                if installed:
                    self._emit("toast", {"type": "success", "message": "Завантаження завершено!"})
                else:
                    self._emit("toast", {"type": "info", "message": "Цей файл уже є у збірці."})
            except Exception as exc:
                self._emit("progress", {"instance_id": target_id, "message": str(exc),
                                        "percent": 0, "active": False, "error": True})
                self._emit("toast", {"type": "error", "message": str(exc)})

        threading.Thread(target=worker, daemon=True).start()
        return True

    def open_curseforge_project(self, project_type, slug, file_id=""):
        import webbrowser
        return webbrowser.open(curseforge_api.project_url(project_type, slug, file_id))

    def open_curseforge_search(self, query, project_type, mc_version="", loader="", sort="downloads"):
        import webbrowser
        return webbrowser.open(curseforge_api.search_url(query, project_type, mc_version, loader, sort))

    # Modrinth
    def search_modrinth(self, query="", project_type="mod", mc_version="", loader="", sort="relevance", offset=0):
        return modrinth_api.search_projects(query, project_type, mc_version, loader, sort, offset, 20)

    def get_modrinth_versions(self, project_id, mc_version="", loader=""):
        return modrinth_api.get_project_versions(project_id, mc_version, loader)

    def install_modrinth_item(self, instance_id, project_id, project_type="mod", version_id=""):
        def worker():
            try:
                if project_type == "modpack":
                    vers = modrinth_api.get_project_versions(project_id)
                    if not vers:
                        raise ValueError("Версій модпаку не знайдено.")
                    ver = modrinth_api.choose_version(vers, version_id)
                    inst = launcher_core.install_modpack_from_modrinth(
                        project_id,
                        ver,
                        emit_progress=lambda msg, pct: self._emit(
                            "progress", {"instance_id": "modpack", "message": msg, "percent": pct, "active": True}
                        ),
                    )
                    self._emit("progress", {"instance_id": "modpack", "message": "Готово!", "percent": 100, "active": False})
                    self._emit("instances_updated", {"instances": launcher_core.list_instances()})
                    self._emit("toast", {"type": "success", "message": f"Модпак «{inst['name']}» встановлено!"})
                    return

                inst = launcher_core.get_instance(instance_id)
                mc_ver = inst["mc_version"]
                loader = inst.get("loader", "vanilla") if project_type == "mod" else ""

                if loader == "vanilla":
                    raise ValueError("Для модів потрібна збірка із завантажувачем.")
                vers = modrinth_api.get_project_versions(project_id, mc_ver, loader)
                if not vers:
                    raise ValueError(f"Немає версії для {mc_ver} ({loader or project_type}).")
                ver = modrinth_api.choose_version(vers, version_id)

                mc_dir = launcher_core.minecraft_dir(instance_id)
                self._emit("progress", {"instance_id": instance_id, "message": "Завантаження з Modrinth...", "percent": 25, "active": True})
                installed = modrinth_api.install_version_with_deps(
                    ver,
                    mc_dir,
                    mc_ver,
                    inst.get("loader", "vanilla"),
                    project_type=project_type,
                    progress_cb=lambda msg: self._emit(
                        "progress", {"instance_id": instance_id, "message": msg, "percent": 65, "active": True}
                    ),
                )
                self._emit("progress", {"instance_id": instance_id, "message": "Встановлено!", "percent": 100, "active": False})
                self._emit("content_updated", {"instance_id": instance_id, "kind": modrinth_api._target_subfolder(project_type)})
                self._emit("instances_updated", {"instances": launcher_core.list_instances()})
                if not installed:
                    self._emit("toast", {"type": "info", "message": "Цей файл уже є в збірці."})
                    return
                count_txt = f" (+{len(installed)-1} залежн.)" if len(installed) > 1 else ""
                self._emit("toast", {"type": "success", "message": f"Встановлено{count_txt}!"})
            except Exception as e:
                self._emit("progress", {"instance_id": instance_id, "message": str(e), "percent": 0, "active": False, "error": True})
                self._emit("toast", {"type": "error", "message": str(e)})

        threading.Thread(target=worker, daemon=True).start()
        return True

    # Accounts
    def list_accounts(self):
        return auth_manager.list_accounts()

    def set_active_account(self, acc_id):
        return auth_manager.set_active_account(acc_id)

    def remove_account(self, acc_id):
        return auth_manager.remove_account(acc_id)

    def start_microsoft_login(self):
        if not self._login_lock.acquire(blocking=False):
            raise RuntimeError("Microsoft sign-in is already running.")

        def worker():
            session = None
            try:
                session = auth_manager.begin_microsoft_login()
                self._emit("msa_login_started", {})
                import webbrowser
                if not webbrowser.open(session["login_url"], new=1, autoraise=True):
                    raise RuntimeError("Could not open the system browser for Microsoft sign-in.")
                accounts = auth_manager.complete_microsoft_login(session)
                self._emit("msa_login_done", {"ok": True})
                self._emit("accounts_updated", accounts)
                self._emit("toast", {"type": "success", "message": auth_manager.microsoft_signin_success_message()})
            except Exception as exc:
                self._emit("msa_login_done", {"ok": False, "error": str(exc)})
                self._emit("toast", {"type": "error", "message": str(exc)})
            finally:
                if session:
                    auth_manager.discard_login_session(session)
                self._login_lock.release()

        threading.Thread(target=worker, daemon=True).start()
        return True

    def cancel_microsoft_login(self):
        auth_manager.cancel_microsoft_login()
        return True

    def open_external_url(self, url):
        import webbrowser
        from urllib.parse import urlsplit
        if not isinstance(url, str):
            return False
        parsed = urlsplit(url)
        allowed = {"login.microsoftonline.com", "microsoft.com", "www.microsoft.com",
                   "aka.ms", "portal.azure.com", "azure.microsoft.com"}
        if parsed.scheme == "https" and parsed.hostname in allowed and not parsed.username and not parsed.password:
            return webbrowser.open(url)
        return False

    # Official Minecraft profile wardrobe
    def get_skin_cape_state(self, fetch_remote=True):
        return cosmetics_manager.get_skin_cape_state(fetch_remote=bool(fetch_remote))

    def preview_skin_file(self):
        if not self._window:
            return None
        result = self._window.create_file_dialog(
            webview.FileDialog.OPEN, allow_multiple=False, file_types=("Minecraft Skin (*.png)",),
        )
        if not result:
            return None
        fp = Path(result[0])
        with fp.open("rb") as stream:
            return cosmetics_manager.preview_file(fp.stem, stream.read(1024 * 1024 + 1))

    def preview_skin_upload(self, name, data_url):
        return cosmetics_manager.preview_file(name, cosmetics_manager.decode_upload(data_url))

    def apply_wardrobe(self, account_id, selection, upload=None):
        return cosmetics_manager.apply_wardrobe(account_id, selection, upload)

    # Settings & Java
    @staticmethod
    def _public_settings(settings):
        return {k: v for k, v in settings.items() if k != "curseforge_api_key"}

    def save_settings(self, new_settings):
        return self._public_settings(config_store.save_settings(self._public_settings(new_settings)))

    def scan_javas(self):
        return java_manager.scan_java_installations(force=True)

    def download_java(self, major):
        def worker():
            try:
                info = java_manager.download_temurin_jdk(
                    int(major),
                    progress_cb=lambda msg, pct: self._emit(
                        "progress", {"instance_id": "java", "message": msg, "percent": pct, "active": True}
                    ),
                )
                self._emit("progress", {"instance_id": "java", "message": f"Java {major} готова!", "percent": 100, "active": False})
                self._emit("javas_updated", {"javas": java_manager.scan_java_installations(force=True)})
                self._emit("toast", {"type": "success", "message": f"Temurin Java {info['version']} встановлено!"})
            except Exception as e:
                self._emit("progress", {"instance_id": "java", "message": str(e), "percent": 0, "active": False, "error": True})
                self._emit("toast", {"type": "error", "message": str(e)})

        threading.Thread(target=worker, daemon=True).start()
        return True

    # Friends & Chat
    def get_friends_state(self):
        return friends_manager.get_friends_state()

    def set_friend_display_name(self, name):
        res = friends_manager.set_display_name(name)
        threading.Thread(target=lambda: friends_manager.publish_presence(self._presence_status), daemon=True).start()
        return res

    def get_java_friends(self, etag=None, account_id=None):
        return java_friends.list_friends(etag, account_id)

    def add_friend(self, nickname, account_id=None):
        return java_friends.add_by_name(nickname, account_id)

    def update_java_friend(self, profile_id, accept, account_id=None):
        return java_friends.change_request(profile_id, accept is True, account_id)

    def remove_friend(self, code):
        if code == self._active_chat_code:
            self._active_chat_code = ""
        return friends_manager.remove_friend(code)

    def set_active_chat(self, code=""):
        self._active_chat_code = (code or "").strip().upper()
        if self._active_chat_code:
            return friends_manager.mark_chat_read(self._active_chat_code)
        return friends_manager.get_friends_state()

    def send_friend_message(self, code, text):
        return friends_manager.send_chat_message(code, text)

    def share_instance_with_friend(self, code, instance_id):
        def worker():
            try:
                self._emit("toast", {"type": "info", "message": "Готую список модів для відправки..."})
                payload = friends_manager.build_share_pack_payload(instance_id)
                st = friends_manager.send_chat_message(
                    code,
                    f"Поділився збіркою «{payload['name']}» ({payload['mc_version']} • {payload['loader']}, {len(payload['project_ids'])} модів)",
                    kind="modpack_share",
                    payload=payload,
                )
                self._emit("friends_updated", st)
                self._emit("toast", {"type": "success", "message": "Збірку надіслано другу в чат!"})
            except Exception as e:
                self._emit("toast", {"type": "error", "message": str(e)})

        threading.Thread(target=worker, daemon=True).start()
        return True

    def install_shared_modpack(self, payload):
        def worker():
            try:
                mods = [{"project_id": pid, "title": pid} for pid in (payload.get("project_ids") or [])]
                inst = ai_builder.install_curated_modpack(
                    payload.get("name") or "Збірка друга",
                    payload.get("mc_version") or "1.20.1",
                    payload.get("loader") or "fabric",
                    mods,
                    emit_progress=lambda msg, pct: self._emit(
                        "progress", {"instance_id": "share", "message": msg, "percent": pct, "active": True}
                    ),
                )
                self._emit("progress", {"instance_id": "share", "message": "Готово!", "percent": 100, "active": False})
                self._emit("instances_updated", {"instances": launcher_core.list_instances()})
                self._emit("toast", {"type": "success", "message": f"Збірку «{inst['name']}» встановлено!"})
            except Exception as e:
                self._emit("progress", {"instance_id": "share", "message": str(e), "percent": 0, "active": False, "error": True})
                self._emit("toast", {"type": "error", "message": str(e)})

        threading.Thread(target=worker, daemon=True).start()
        return True

    def poll_friends_now(self):
        try:
            st, new_msgs = friends_manager.poll_updates(lambda: self._active_chat_code)
            self._emit("friends_updated", st)
            for m in new_msgs:
                if m.get("from_code") != self._active_chat_code:
                    self._emit("toast", {"type": "info", "message": f"{m.get('sender_name', 'Друг')}: {m.get('text', '')[:50]}"})
            return st
        except Exception:
            return friends_manager.get_friends_state()

    def _start_friends_bg(self):
        def loop():
            tick = 0
            while not self._stop_bg:
                try:
                    if tick % 4 == 0:
                        friends_manager.publish_presence(self._presence_status)
                    st = friends_manager.get_friends_state()
                    if st["friends"]:
                        updated, new_msgs = friends_manager.poll_updates(lambda: self._active_chat_code)
                        self._emit("friends_updated", updated)
                        for m in new_msgs:
                            if m.get("from_code") != self._active_chat_code:
                                self._emit("toast", {"type": "info", "message": f"{m.get('sender_name', 'Друг')}: {m.get('text', '')[:50]}"})
                except Exception:
                    pass
                tick += 1
                time.sleep(6)

        threading.Thread(target=loop, daemon=True).start()

    # AI Modpack Builder
    def ai_model_status(self):
        return {"available": ai_builder.local_model_available()}

    def ai_chat_message(self, message, mc_version="auto", loader="auto"):
        locale = ai_language.language()
        message = str(message or "").strip()[:2000]
        if not message:
            raise ValueError(ai_language.text(locale, "empty"))
        if not self._ai_chat_lock.acquire(blocking=False):
            raise RuntimeError(ai_language.text(locale, "wait"))
        try:
            action, request = ai_builder.chat_intent(
                message, self._ai_request,
                bool(self._ai_plan and self._ai_plan.get("mods")),
            )
            if action == "chat":
                reply = ai_builder.chat_reply(message, self._ai_history, bool(self._ai_request), locale)
                result = {"reply": reply}
            else:
                plan = self._ai_plan if action == "review" else ai_builder.curate_modpack(
                    request, mc_version, loader, locale=locale,
                    progress_cb=lambda text: self._emit("ai_status", {"message": text, "loading": True}),
                )
                self._ai_plan = plan
                self._ai_request = request[-3500:]
                missing = plan.get("missing") or []
                if plan.get("needs_topic"):
                    reply = ai_language.text(locale, "topic")
                    result = {"reply": reply, "plan": None}
                elif not plan["mods"]:
                    reply = ai_language.text(locale, "none")
                    if missing:
                        reply += " " + ai_language.text(locale, "missing") + " " + ", ".join(missing) + "."
                    result = {"reply": reply, "plan": plan, "review": action == "review"}
                else:
                    reply = ai_language.text(locale, "found", count=len(plan["mods"]),
                                             version=plan["mc_version"], loader=plan["loader"])
                    if missing:
                        reply += " " + ai_language.text(locale, "missing") + " " + ", ".join(missing) + "."
                    elif plan.get("requires_review"):
                        reply += " " + ai_language.text(locale, "no_theme")
                    reply += " " + ai_language.text(locale, "review")
                    result = {"reply": reply, "plan": plan, "review": action == "review"}
            self._ai_history.extend(({"role": "user", "content": message},
                                     {"role": "assistant", "content": reply}))
            self._ai_history = self._ai_history[-12:]
            return result
        finally:
            self._ai_chat_lock.release()

    def ai_discard_plan(self):
        with self._ai_chat_lock:
            self._ai_plan = None
            self._ai_request = ""

    def _install_ai_plan(self, pack_name, mc_version, loader, mods):
        try:
            instance = ai_builder.install_curated_modpack(
                pack_name, mc_version, loader, mods,
                lambda text, percent: self._emit("progress", {
                    "instance_id": "ai_pack", "message": text, "percent": percent, "active": True,
                }),
            )
        except Exception:
            self._emit("progress", {"instance_id": "ai_pack", "percent": 0, "active": False, "error": True})
            raise
        self._emit("progress", {"instance_id": "ai_pack", "message": ai_language.text(ai_language.language(), "ready"),
                                "percent": 100, "active": False})
        self._emit("instances_updated", {"instances": launcher_core.list_instances()})
        return instance

    def ai_install_modpack(self, pack_name, mc_version, loader, mods):
        if not self._ai_chat_lock.acquire(blocking=False):
            raise RuntimeError(ai_language.text(ai_language.language(), "wait"))
        try:
            plan = self._ai_plan
            if not plan or not isinstance(mods, list) or not mods:
                raise ValueError(ai_language.text(ai_language.language(), "choose_mods"))
            if mc_version != plan.get("mc_version") or loader != plan.get("loader"):
                raise ValueError(ai_language.text(ai_language.language(), "settings_error"))
            allowed = {
                (str(item.get("project_id") or ""), str(item.get("version_id") or ""))
                for item in plan.get("mods", []) if isinstance(item, dict)
            }
            submitted = [
                (str(item.get("project_id") or ""), str(item.get("version_id") or ""))
                for item in mods if isinstance(item, dict) and item.get("checked") is not False
            ]
            if len(submitted) != len(mods) or any(item not in allowed for item in submitted):
                raise ValueError(ai_language.text(ai_language.language(), "choose_mods"))
            instance = self._install_ai_plan(pack_name, mc_version, loader, mods)
            self._ai_plan = None
            self._ai_request = ""
            return instance
        finally:
            self._ai_chat_lock.release()


def _apply_win11_round_corners(window):
    try:
        hwnd = ctypes.windll.user32.FindWindowW(None, window.title)
        if hwnd:
            pref = ctypes.c_int(2)
            ctypes.windll.dwmapi.DwmSetWindowAttribute(
                hwnd, 33, ctypes.byref(pref), ctypes.sizeof(pref)
            )
    except Exception:
        pass


def main():
    config_store.ensure_dirs()
    shortcut_instance_id = ""
    try:
        arg_index = sys.argv.index("--instance")
        candidate = sys.argv[arg_index + 1]
        launcher_core.get_instance(candidate)
        shortcut_instance_id = candidate
    except (ValueError, IndexError, OSError):
        pass
    api = LauncherApi(shortcut_instance_id)
    ui_path = config_store.BASE_DIR / "ui" / "index.html"

    window = webview.create_window(
        title="PCatLauncher",
        url=ui_path.as_uri(),
        width=1220,
        height=760,
        min_size=(980, 640),
        frameless=True,
        easy_drag=False,
        background_color="#0b0714",
        js_api=api,
    )
    api._window = window

    window.events.maximized += lambda: setattr(api, "_maximized", True)
    window.events.restored += lambda: setattr(api, "_maximized", False)

    def on_shown():
        _apply_win11_round_corners(window)
        # Start maximized while retaining the normal window controls and taskbar.
        api._maximized = True
        window.maximize()
        api._start_friends_bg()

    icon_path = config_store.BASE_DIR / "ui" / "pcat.ico"
    webview.start(
        on_shown,
        icon=str(icon_path) if icon_path.is_file() else None,
        debug=False,
    )
    api._stop_bg = True


if __name__ == "__main__":
    main()

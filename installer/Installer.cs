using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Resources;
using Microsoft.Win32;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Astra Launcher Setup")]
[assembly: AssemblyDescription("Installer for Astra Launcher")]
[assembly: AssemblyCompany("PurpleCat")]
[assembly: AssemblyProduct("Astra Launcher")]
[assembly: AssemblyCopyright("Copyright (c) 2026 PurpleCat")]
[assembly: AssemblyVersion("1.2.8.0")]
[assembly: AssemblyFileVersion("1.2.8.0")]
[assembly: NeutralResourcesLanguage("uk-UA")]
[assembly: ComVisible(false)]

namespace PCatInstaller
{
    [ComImport]
    [Guid("00021401-0000-0000-C000-000000000046")]
    internal class ShellLink
    {
    }

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("000214F9-0000-0000-C000-000000000046")]
    internal interface IShellLinkW
    {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cchMaxPath, IntPtr pfd, int fFlags);
        void GetIDList(out IntPtr ppidl);
        void SetIDList(IntPtr pidl);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cchMaxName);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cchMaxPath);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cchMaxPath);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
        void GetHotkey(out short pwHotkey);
        void SetHotkey(short wHotkey);
        void GetShowCmd(out int piShowCmd);
        void SetShowCmd(int iShowCmd);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cchIconPath, out int piIcon);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, int dwReserved);
        void Resolve(IntPtr hwnd, int fFlags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
    }

    public class SetupForm : Form
    {
        private const string PythonEmbedUrl = "https://www.python.org/ftp/python/3.12.8/python-3.12.8-embed-amd64.zip";
        private const string PythonExpectedSha256 = "8d3f33be9eb810f23c102f08475af2854e50484b8e4e06275e937be61ce3d2fb";
        private const string GetPipUrl = "https://bootstrap.pypa.io/get-pip.py";

        private TextBox pathBox;
        private Button browseBtn;
        private CheckBox desktopChk;
        private CheckBox startMenuChk;
        private CheckBox launchChk;
        private ProgressBar progressBar;
        private Label statusLbl;
        private Button installBtn;
        private Button cancelBtn;
        private bool isInstalling = false;
        private bool inPlaceUpdate = false;
        private int waitForProcessId = 0;

        public SetupForm()
        {
            Text = "Astra Launcher — Встановлення";
            ClientSize = new Size(520, 405);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(11, 7, 20);
            ForeColor = Color.FromArgb(245, 240, 255);
            Font = new Font("Segoe UI", 9.5f);

            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch { }

            BuildUi();
        }

        public void PrepareInPlaceUpdate(string targetDir, int processId)
        {
            inPlaceUpdate = true;
            waitForProcessId = processId;
            Text = "Astra Launcher — Оновлення";
            pathBox.Text = Path.GetFullPath(targetDir);
            desktopChk.Checked = false;
            startMenuChk.Checked = false;
            launchChk.Checked = true;
            statusLbl.Text = "Підготовка до оновлення Astra Launcher...";
            Shown += (sender, eventArgs) => BeginInvoke((Action)(() => installBtn.PerformClick()));
        }

        private static string GetDefaultInstallDirectory()
        {
            string executableDir = Path.GetDirectoryName(Application.ExecutablePath);
            string candidate = executableDir;
            if (string.Equals(Path.GetFileName(candidate), "dist", StringComparison.OrdinalIgnoreCase))
                candidate = Directory.GetParent(candidate) == null ? candidate : Directory.GetParent(candidate).FullName;

            if (Directory.Exists(candidate) &&
                File.Exists(Path.Combine(candidate, @"backend\app.py")) &&
                File.Exists(Path.Combine(candidate, @".python\pythonw.exe")))
                return candidate;

            return Directory.Exists(@"D:\")
                ? @"D:\Astra Launcher"
                : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Astra Launcher");
        }

        private void BuildUi()
        {
            var headerPanel = new Panel
            {
                Location = new Point(20, 18),
                Size = new Size(480, 84),
                BackColor = Color.FromArgb(22, 16, 41)
            };
            Controls.Add(headerPanel);

            var logoBox = new PictureBox
            {
                Location = new Point(14, 12),
                Size = new Size(60, 60),
                SizeMode = PictureBoxSizeMode.Zoom,
                BackColor = Color.Transparent
            };
            try
            {
                using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("ui/pcat_logo.png"))
                {
                    if (s != null) logoBox.Image = Image.FromStream(s);
                }
            }
            catch { }
            headerPanel.Controls.Add(logoBox);

            headerPanel.Controls.Add(new Label
            {
                Text = "Astra Launcher v1.2.8",
                Location = new Point(88, 14),
                AutoSize = true,
                Font = new Font("Segoe UI", 15f, FontStyle.Bold),
                ForeColor = Color.FromArgb(233, 213, 255)
            });

            headerPanel.Controls.Add(new Label
            {
                Text = "Офіційне завантаження Python.org + PyPI + інтерфейс Astra Launcher",
                Location = new Point(90, 46),
                Size = new Size(375, 28),
                Font = new Font("Segoe UI", 8.5f),
                ForeColor = Color.FromArgb(169, 154, 201)
            });

            Controls.Add(new Label
            {
                Text = "Папка встановлення:",
                Location = new Point(22, 118),
                AutoSize = true,
                Font = new Font("Segoe UI", 9.5f, FontStyle.Bold)
            });

            string defaultDir = GetDefaultInstallDirectory();

            pathBox = new TextBox
            {
                Text = defaultDir,
                Location = new Point(22, 144),
                Size = new Size(382, 28),
                BackColor = Color.FromArgb(16, 11, 31),
                ForeColor = Color.FromArgb(245, 240, 255),
                BorderStyle = BorderStyle.FixedSingle
            };
            Controls.Add(pathBox);

            browseBtn = new Button
            {
                Text = "Огляд...",
                Location = new Point(412, 143),
                Size = new Size(88, 28),
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(38, 25, 68),
                ForeColor = Color.FromArgb(233, 213, 255),
                Cursor = Cursors.Hand
            };
            browseBtn.FlatAppearance.BorderColor = Color.FromArgb(139, 92, 246);
            browseBtn.Click += (s, e) =>
            {
                using (var dlg = new FolderBrowserDialog())
                {
                    dlg.Description = "Оберіть папку для встановлення Astra Launcher";
                    if (Directory.Exists(pathBox.Text)) dlg.SelectedPath = pathBox.Text;
                    if (dlg.ShowDialog() == DialogResult.OK)
                    {
                        string p = dlg.SelectedPath;
                        if (!p.EndsWith("Astra Launcher", StringComparison.OrdinalIgnoreCase))
                            p = Path.Combine(p, "Astra Launcher");
                        pathBox.Text = p;
                    }
                }
            };
            Controls.Add(browseBtn);

            desktopChk = new CheckBox
            {
                Text = "Створити ярлик на Робочому столі",
                Checked = true,
                Location = new Point(22, 188),
                AutoSize = true
            };
            Controls.Add(desktopChk);

            startMenuChk = new CheckBox
            {
                Text = "Додати в меню Пуск",
                Checked = true,
                Location = new Point(22, 216),
                AutoSize = true
            };
            Controls.Add(startMenuChk);

            launchChk = new CheckBox
            {
                Text = "Запустити Astra Launcher після встановлення",
                Checked = true,
                Location = new Point(22, 244),
                AutoSize = true
            };
            Controls.Add(launchChk);

            statusLbl = new Label
            {
                Text = "Готово до встановлення (потрібен інтернет для завантаження Python).",
                Location = new Point(22, 286),
                Size = new Size(478, 22),
                ForeColor = Color.FromArgb(192, 132, 252)
            };
            Controls.Add(statusLbl);

            progressBar = new ProgressBar
            {
                Location = new Point(22, 312),
                Size = new Size(478, 18),
                Minimum = 0,
                Maximum = 100,
                Value = 0
            };
            Controls.Add(progressBar);

            cancelBtn = new Button
            {
                Text = "Скасувати",
                Location = new Point(290, 352),
                Size = new Size(96, 34),
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(26, 18, 46),
                ForeColor = Color.FromArgb(200, 190, 225),
                Cursor = Cursors.Hand
            };
            cancelBtn.FlatAppearance.BorderColor = Color.FromArgb(80, 60, 120);
            cancelBtn.Click += (s, e) => { if (!isInstalling) Close(); };
            Controls.Add(cancelBtn);

            installBtn = new Button
            {
                Text = "Встановити",
                Location = new Point(394, 352),
                Size = new Size(106, 34),
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(139, 92, 246),
                ForeColor = Color.White,
                Font = new Font("Segoe UI", 9.5f, FontStyle.Bold),
                Cursor = Cursors.Hand
            };
            installBtn.FlatAppearance.BorderSize = 0;
            installBtn.Click += OnInstallClick;
            Controls.Add(installBtn);
        }

        private void OnInstallClick(object sender, EventArgs e)
        {
            string targetDir = (pathBox.Text ?? "").Trim();
            if (string.IsNullOrEmpty(targetDir))
            {
                MessageBox.Show("Вкажи папку встановлення!", "Astra Launcher", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            isInstalling = true;
            installBtn.Enabled = false;
            browseBtn.Enabled = false;
            pathBox.Enabled = false;
            cancelBtn.Enabled = false;

            bool mkDesktop = desktopChk.Checked;
            bool mkStart = startMenuChk.Checked;
            bool doLaunch = launchChk.Checked;

            new Thread(() =>
            {
                try
                {
                    DoInstall(targetDir, mkDesktop, mkStart, doLaunch, inPlaceUpdate, waitForProcessId);
                    BeginInvoke((Action)(() =>
                    {
                        statusLbl.Text = "Встановлення завершено!";
                        progressBar.Value = 100;
                        if (!doLaunch)
                        {
                            MessageBox.Show("Astra Launcher успішно встановлено!", "Готово", MessageBoxButtons.OK, MessageBoxIcon.Information);
                        }
                        Close();
                    }));
                }
                catch (Exception ex)
                {
                    BeginInvoke((Action)(() =>
                    {
                        isInstalling = false;
                        installBtn.Enabled = true;
                        browseBtn.Enabled = true;
                        pathBox.Enabled = true;
                        cancelBtn.Enabled = true;
                        statusLbl.Text = "Помилка: " + ex.Message;
                        MessageBox.Show("Помилка встановлення:\n" + ex.Message, "Помилка", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    }));
                }
            }) { IsBackground = true }.Start();
        }

        private void UpdateProgress(string msg, int pct)
        {
            if (IsDisposed) return;
            BeginInvoke((Action)(() =>
            {
                statusLbl.Text = msg;
                progressBar.Value = Math.Min(100, Math.Max(0, pct));
            }));
        }

        private void DownloadFile(string url, string destPath)
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | SecurityProtocolType.Tls11;
            using (var http = new HttpClient())
            {
                http.DefaultRequestHeaders.Add("User-Agent", "AstraLauncher-Setup/1.2.7");
                using (var resp = http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead).GetAwaiter().GetResult())
                {
                    resp.EnsureSuccessStatusCode();
                    using (var src = resp.Content.ReadAsStreamAsync().GetAwaiter().GetResult())
                    using (var dst = File.Create(destPath))
                    {
                        src.CopyTo(dst);
                    }
                }
            }
        }

        private static string ComputeSha256(string filePath)
        {
            using (var sha = SHA256.Create())
            using (var stream = File.OpenRead(filePath))
            {
                byte[] hash = sha.ComputeHash(stream);
                var sb = new StringBuilder(hash.Length * 2);
                foreach (byte b in hash) sb.Append(b.ToString("x2"));
                return sb.ToString();
            }
        }

        private void RunPython(string exe, string args, string workDir, string pipCacheDir)
        {
            var psi = new ProcessStartInfo
            {
                FileName = exe,
                Arguments = args,
                WorkingDirectory = workDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden
            };
            psi.EnvironmentVariables["PIP_CACHE_DIR"] = pipCacheDir;
            string pipTempDir = Path.Combine(pipCacheDir, "tmp");
            Directory.CreateDirectory(pipTempDir);
            // Keep pip's temporary paths short. Deep Windows TEMP paths can cause WinError 206.
            psi.EnvironmentVariables["TEMP"] = pipTempDir;
            psi.EnvironmentVariables["TMP"] = pipTempDir;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            using (var p = Process.Start(psi))
            {
                var output = new StringBuilder();
                p.OutputDataReceived += (sender, eventArgs) => { if (eventArgs.Data != null) output.AppendLine(eventArgs.Data); };
                p.ErrorDataReceived += (sender, eventArgs) => { if (eventArgs.Data != null) output.AppendLine(eventArgs.Data); };
                p.BeginOutputReadLine();
                p.BeginErrorReadLine();
                p.WaitForExit();
                p.WaitForExit();
                if (p.ExitCode != 0)
                {
                    string logPath = Path.Combine(Path.GetDirectoryName(pipCacheDir), "pip-install-error.log");
                    try { File.WriteAllText(logPath, output.ToString(), Encoding.UTF8); } catch { }
                    string details = output.ToString();
                    if (details.Length > 1800) details = details.Substring(details.Length - 1800);
                    throw new Exception("Помилка встановлення пакетів (код " + p.ExitCode + "). Діагностика збережена у .cache\\pip-install-error.log.\r\n" + details);
                }
            }
        }

        private static bool HasRequiredPythonPackages(string exe, string workDir)
        {
            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = exe,
                    Arguments = "-c \"import webview, minecraft_launcher_lib, requests\"",
                    WorkingDirectory = workDir,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                };
                using (var process = Process.Start(psi))
                {
                    if (process == null || !process.WaitForExit(30000))
                    {
                        if (process != null) process.Kill();
                        return false;
                    }
                    return process.ExitCode == 0;
                }
            }
            catch
            {
                return false;
            }
        }

        private void DoInstall(string targetDir, bool mkDesktop, bool mkStart, bool doLaunch, bool isUpdate, int waitPid)
        {
            string existingPython = Path.Combine(targetDir, @".python\python.exe");
            string existingPythonw = Path.Combine(targetDir, @".python\pythonw.exe");
            bool existingInstall = File.Exists(Path.Combine(targetDir, @"backend\app.py")) &&
                File.Exists(existingPython) && File.Exists(existingPythonw);

            if (isUpdate)
            {
                UpdateProgress("Очікування закриття Astra Launcher...", 2);
                WaitForProcessExit(waitPid);
            }

            Directory.CreateDirectory(targetDir);
            string pyDir = Path.Combine(targetDir, ".python");
            string cacheDir = Path.Combine(targetDir, ".cache");
            string pipCache = Path.Combine(cacheDir, "pip");
            Directory.CreateDirectory(pyDir);
            Directory.CreateDirectory(cacheDir);
            Directory.CreateDirectory(Path.Combine(targetDir, "data", "instances"));
            Directory.CreateDirectory(Path.Combine(targetDir, "data", "runtime"));
            Directory.CreateDirectory(Path.Combine(targetDir, "data", "java"));

            UpdateProgress("Запис інтерфейсу та скриптів Astra Launcher...", 10);
            var asm = Assembly.GetExecutingAssembly();
            foreach (string rel in asm.GetManifestResourceNames())
            {
                if (!rel.StartsWith("backend/", StringComparison.OrdinalIgnoreCase) &&
                    !rel.StartsWith("ui/", StringComparison.OrdinalIgnoreCase)) continue;
                string destPath = Path.Combine(targetDir, rel.Replace('/', '\\'));
                Directory.CreateDirectory(Path.GetDirectoryName(destPath));
                using (var res = asm.GetManifestResourceStream(rel))
                {
                    if (res == null) throw new Exception("Відсутній ресурс: " + rel);
                    using (var fs = File.Create(destPath))
                    {
                        res.CopyTo(fs);
                    }
                }
            }

            string uninstallScriptPath = Path.Combine(targetDir, "Uninstall-AstraLauncher.ps1");
            using (Stream uninstallResource = asm.GetManifestResourceStream("Uninstall-AstraLauncher.ps1"))
            {
                if (uninstallResource == null) throw new Exception("Відсутній ресурс Uninstall-AstraLauncher.ps1.");
                using (FileStream uninstallFile = File.Create(uninstallScriptPath))
                    uninstallResource.CopyTo(uninstallFile);
            }

            string uninstallCmdPath = Path.Combine(targetDir, "Uninstall-AstraLauncher.cmd");
            File.WriteAllText(uninstallCmdPath,
                "@echo off\r\nsetlocal\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File \"%~dp0Uninstall-AstraLauncher.ps1\"\r\nendlocal\r\n",
                new UTF8Encoding(false));

            string launcherExePath = Path.Combine(targetDir, "AstraLauncher.exe");
            using (Stream launcherResource = asm.GetManifestResourceStream("AstraLauncher.exe"))
            {
                if (launcherResource == null) throw new Exception("В інсталяторі відсутній файл AstraLauncher.exe.");
                using (FileStream launcherFile = File.Create(launcherExePath))
                    launcherResource.CopyTo(launcherFile);
            }

            string pyExe = Path.Combine(pyDir, "python.exe");
            string pywExe = Path.Combine(pyDir, "pythonw.exe");
            if (isUpdate && (!File.Exists(pyExe) || !File.Exists(pywExe)))
                throw new Exception("Не знайдено вбудований Python у папці встановлення.");
            if (!File.Exists(pyExe))
            {
                UpdateProgress("Завантаження офіційного Python 3.12 з python.org...", 25);
                string pyZip = Path.Combine(cacheDir, "py312.zip");
                DownloadFile(PythonEmbedUrl, pyZip);

                UpdateProgress("Перевірка SHA-256 контрольної суми Python...", 35);
                string actualHash = ComputeSha256(pyZip);
                if (!string.Equals(actualHash, PythonExpectedSha256, StringComparison.OrdinalIgnoreCase))
                {
                    File.Delete(pyZip);
                    throw new Exception("SHA-256 завантаженого Python не збігається з офіційним!");
                }

                UpdateProgress("Розпакування Python 3.12...", 45);
                using (var archive = ZipFile.OpenRead(pyZip))
                {
                    foreach (var entry in archive.Entries)
                    {
                        string destPath = Path.GetFullPath(Path.Combine(pyDir, entry.FullName.Replace('/', '\\')));
                        if (!destPath.StartsWith(Path.GetFullPath(pyDir), StringComparison.OrdinalIgnoreCase)) continue;
                        if (entry.FullName.EndsWith("/") || entry.FullName.EndsWith("\\"))
                            Directory.CreateDirectory(destPath);
                        else
                        {
                            Directory.CreateDirectory(Path.GetDirectoryName(destPath));
                            entry.ExtractToFile(destPath, true);
                        }
                    }
                }
                File.Delete(pyZip);

            }

            // Repair the embedded runtime configuration on both fresh installs and reruns over a partial install.
            string pth = Path.Combine(pyDir, "python312._pth");
            if (File.Exists(pth))
            {
                string txt = File.ReadAllText(pth, Encoding.UTF8).TrimStart('\uFEFF').Replace("#import site", "import site");
                if (!txt.Contains("..\\backend")) txt += "\r\n..\\backend\r\n..\r\n";
                File.WriteAllText(pth, txt, new UTF8Encoding(false));
            }

            bool reuseInstalledPackages = existingInstall && HasRequiredPythonPackages(pyExe, targetDir);
            if (!isUpdate && !reuseInstalledPackages)
            {
                UpdateProgress("Налаштування pip...", 58);
                string getPip = Path.Combine(cacheDir, "get-pip.py");
                DownloadFile(GetPipUrl, getPip);
                RunPython(pyExe, "\"" + getPip + "\" --no-warn-script-location", targetDir, pipCache);

                UpdateProgress("Встановлення setuptools і wheel...", 70);
                RunPython(pyExe, "-m pip install --no-warn-script-location setuptools wheel", targetDir, pipCache);

                UpdateProgress("Встановлення pywebview, minecraft-launcher-lib та requests...", 82);
                RunPython(pyExe, "-m pip install --no-warn-script-location --no-build-isolation pywebview minecraft-launcher-lib requests", targetDir, pipCache);
            }
            else if (!isUpdate)
            {
                UpdateProgress("Використовую вже встановлені пакети Python...", 88);
            }

            try { Directory.Delete(cacheDir, true); } catch { }

            UpdateProgress("Створення AstraLauncher.exe та ярликів...", 94);
            string ico = Path.Combine(targetDir, @"ui\pcat.ico");

            if (mkDesktop)
            {
                string lnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Astra Launcher.lnk");
                CreateShortcut(lnk, launcherExePath, "", targetDir, ico);
            }
            if (mkStart)
            {
                string sm = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Astra Launcher.lnk");
                CreateShortcut(sm, launcherExePath, "", targetDir, ico);
            }

            string uninstallCommand = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"" + uninstallScriptPath + "\"";
            using (RegistryKey uninstall = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\AstraLauncher"))
            {
                uninstall.SetValue("DisplayName", "Astra Launcher", RegistryValueKind.String);
                uninstall.SetValue("Publisher", "Astra Launcher", RegistryValueKind.String);
                uninstall.SetValue("InstallLocation", targetDir, RegistryValueKind.String);
                uninstall.SetValue("DisplayIcon", ico, RegistryValueKind.String);
                uninstall.SetValue("UninstallString", uninstallCommand, RegistryValueKind.String);
                uninstall.SetValue("NoModify", 1, RegistryValueKind.DWord);
                uninstall.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }

            if (doLaunch)
            {
                UpdateProgress("Запуск Astra Launcher...", 99);
                Process.Start(new ProcessStartInfo
                {
                    FileName = launcherExePath,
                    WorkingDirectory = targetDir,
                    UseShellExecute = true
                });
            }
        }

        private static void WaitForProcessExit(int processId)
        {
            if (processId <= 0) throw new Exception("Не вдалося визначити процес Astra Launcher.");
            try
            {
                using (Process process = Process.GetProcessById(processId))
                {
                    if (!process.WaitForExit(120000))
                        throw new Exception("Astra Launcher не закрився вчасно. Спробуй оновити ще раз.");
                }
            }
            catch (ArgumentException)
            {
                // The launcher already exited before the installer started waiting.
            }
        }

        private static string GetArgument(string[] args, string name)
        {
            for (int index = 0; index + 1 < args.Length; index++)
            {
                if (string.Equals(args[index], name, StringComparison.OrdinalIgnoreCase))
                    return args[index + 1];
            }
            return "";
        }

        private static void CreateShortcut(string lnkPath, string target, string args, string workDir, string iconPath)
        {
            var link = (IShellLinkW)new ShellLink();
            link.SetPath(target);
            link.SetArguments(args);
            link.SetWorkingDirectory(workDir);
            link.SetIconLocation(iconPath, 0);
            link.SetDescription("Astra Launcher");
            var file = (IPersistFile)link;
            file.Save(lnkPath, false);
        }

        [STAThread]
        public static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            var form = new SetupForm();
            string updateDir = GetArgument(args, "--pcat-update-dir");
            if (!string.IsNullOrWhiteSpace(updateDir))
            {
                int processId;
                if (!int.TryParse(GetArgument(args, "--pcat-wait-pid"), out processId))
                {
                    MessageBox.Show("Не вдалося підготувати оновлення Astra Launcher.", "Astra Launcher", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }
                try { form.PrepareInPlaceUpdate(updateDir, processId); }
                catch (Exception error)
                {
                    MessageBox.Show("Не вдалося підготувати оновлення:\n" + error.Message, "Astra Launcher", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }
            }
            Application.Run(form);
        }
    }
}

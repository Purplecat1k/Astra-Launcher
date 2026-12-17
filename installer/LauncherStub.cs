using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Resources;
using System.Runtime.InteropServices;
using System.Windows.Forms;

[assembly: AssemblyTitle("PCatLauncher")]
[assembly: AssemblyDescription("PCatLauncher Minecraft Launcher")]
[assembly: AssemblyCompany("PurpleCat")]
[assembly: AssemblyProduct("PCatLauncher")]
[assembly: AssemblyCopyright("Copyright (c) 2026 PurpleCat")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]
[assembly: NeutralResourcesLanguage("uk-UA")]
[assembly: ComVisible(false)]

namespace PCatLauncherHost
{
    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string pyw = Path.Combine(baseDir, @".python\pythonw.exe");
            string appPy = Path.Combine(baseDir, @"backend\app.py");

            if (!File.Exists(pyw) || !File.Exists(appPy))
            {
                MessageBox.Show(
                    "Не знайдено файли .python\\pythonw.exe або backend\\app.py поруч із PCatLauncher.exe.",
                    "PCatLauncher",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return;
            }

            Process.Start(new ProcessStartInfo
            {
                FileName = pyw,
                Arguments = "\"" + appPy + "\"",
                WorkingDirectory = baseDir,
                UseShellExecute = false
            });
        }
    }
}

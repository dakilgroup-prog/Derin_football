// FPO-Setup.exe — one-click installer (Windows, .NET Framework 4.x, C# 5: built by scripts/build_installer.ps1).
//
// Double-click: unpacks the embedded payload.zip (FPO.exe launcher + built game + icon) to
// %LOCALAPPDATA%\Programs\FPO, adds Desktop and Start-menu shortcuts and an Apps & features entry, then starts
// the game. Per-user install: no administrator rights needed. Running it again updates the game in place;
// saved games live in %LOCALAPPDATA%\FPO and are kept.
// Test mode (FPO_SETUP_TEST=<dir>): installs to <dir>\app, shortcuts to <dir>\Desktop and <dir>\Programs, uninstall
// entry "FPO-test", does not start the game and closes by itself.

using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class FpoSetup
{
    static string testDir = Environment.GetEnvironmentVariable("FPO_SETUP_TEST");
    static bool testMode = !string.IsNullOrEmpty(testDir);
    static string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + (testMode ? "FPO-test" : "FPO");
    static bool tr = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "tr";
    static string installDir = testMode
        ? Path.Combine(testDir, "app")
        : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\FPO");

    static Form form;
    static Label label;
    static ProgressBar bar;

    [STAThread]
    static void Main()
    {
        Application.EnableVisualStyles();
        form = new Form();
        form.Text = tr ? "FPO Kurulumu" : "FPO Setup";
        form.ClientSize = new Size(440, 118);
        form.FormBorderStyle = FormBorderStyle.FixedDialog;
        form.MaximizeBox = false;
        form.MinimizeBox = false;
        form.StartPosition = FormStartPosition.CenterScreen;
        form.BackColor = Color.FromArgb(12, 26, 58);
        try { form.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

        label = new Label();
        label.Text = tr ? "FPO — AI Voice Soccer 3D kuruluyor…" : "Installing FPO — AI Voice Soccer 3D…";
        label.ForeColor = Color.White;
        label.Font = new Font("Segoe UI", 10.5f);
        label.SetBounds(20, 20, 400, 26);
        bar = new ProgressBar();
        bar.SetBounds(20, 60, 400, 22);
        form.Controls.Add(label);
        form.Controls.Add(bar);

        form.Shown += delegate
        {
            var t = new Thread(Install);
            t.IsBackground = true;
            t.Start();
        };
        Application.Run(form);
    }

    static void Ui(Action a)
    {
        try { form.Invoke(a); } catch { }
    }

    static void Install()
    {
        try
        {
            if (LauncherRunning())
            {
                Ui(delegate
                {
                    MessageBox.Show(form,
                        tr ? "FPO şu anda açık. Oyunu kapatıp kurulumu yeniden çalıştırın."
                           : "FPO is running. Close the game and run the installer again.",
                        "FPO", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    form.Close();
                });
                return;
            }

            Directory.CreateDirectory(installDir);
            // Fresh game folder each time, so files removed in a new version don't linger
            string gameDir = Path.Combine(installDir, "game");
            if (Directory.Exists(gameDir)) Directory.Delete(gameDir, true);

            string version = "1.0.0";
            long bytes = 0;
            using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
            using (var zip = new ZipArchive(payload, ZipArchiveMode.Read))
            {
                int total = zip.Entries.Count, done = 0;
                Ui(delegate { bar.Maximum = Math.Max(1, total); });
                string root = Path.GetFullPath(installDir) + "\\";
                foreach (ZipArchiveEntry entry in zip.Entries)
                {
                    string dest = Path.GetFullPath(Path.Combine(installDir, entry.FullName.Replace('/', '\\')));
                    if (!dest.StartsWith(root, StringComparison.OrdinalIgnoreCase)) continue;
                    if (entry.FullName.EndsWith("/"))
                    {
                        Directory.CreateDirectory(dest);
                    }
                    else
                    {
                        Directory.CreateDirectory(Path.GetDirectoryName(dest));
                        entry.ExtractToFile(dest, true);
                        bytes += entry.Length;
                        if (entry.FullName == "version.txt") version = File.ReadAllText(dest).Trim();
                    }
                    done++;
                    if (done % 20 == 0 || done == total)
                    {
                        int d = done;
                        Ui(delegate { bar.Value = d; });
                    }
                }
            }

            string exe = Path.Combine(installDir, "FPO.exe");
            string icon = Path.Combine(installDir, "fpo.ico");
            string desc = tr ? "Sesli koçluklu 3D futbol" : "3D football with voice coaching";
            string desktop = testMode ? Path.Combine(testDir, "Desktop") : Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            string programs = testMode ? Path.Combine(testDir, "Programs") : Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            Directory.CreateDirectory(desktop);
            Directory.CreateDirectory(programs);
            CreateShortcut(Path.Combine(desktop, "FPO.lnk"), exe, icon, desc);
            CreateShortcut(Path.Combine(programs, "FPO.lnk"), exe, icon, desc);

            using (RegistryKey k = Registry.CurrentUser.CreateSubKey(UninstallKey))
            {
                k.SetValue("DisplayName", "FPO — AI Voice Soccer 3D");
                k.SetValue("DisplayVersion", version);
                k.SetValue("Publisher", "FPO");
                k.SetValue("DisplayIcon", icon);
                k.SetValue("InstallLocation", installDir);
                k.SetValue("UninstallString", "\"" + exe + "\" --uninstall");
                k.SetValue("NoModify", 1, RegistryValueKind.DWord);
                k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                k.SetValue("EstimatedSize", (int)(bytes / 1024), RegistryValueKind.DWord);
            }

            Ui(delegate { label.Text = tr ? "Kuruldu. Oyun açılıyor…" : "Installed. Starting the game…"; });
            if (!testMode)
            {
                var psi = new ProcessStartInfo(exe);
                psi.WorkingDirectory = installDir;
                Process.Start(psi);
            }
            Thread.Sleep(1800);
            Ui(delegate { form.Close(); });
        }
        catch (Exception e)
        {
            Ui(delegate
            {
                MessageBox.Show(form, (tr ? "Kurulum başarısız oldu:\n\n" : "Installation failed:\n\n") + e.Message,
                    "FPO", MessageBoxButtons.OK, MessageBoxIcon.Error);
                form.Close();
            });
        }
    }

    static bool LauncherRunning()
    {
        string exe = Path.Combine(installDir, "FPO.exe");
        foreach (Process p in Process.GetProcessesByName("FPO"))
        {
            try
            {
                if (string.Equals(p.MainModule.FileName, exe, StringComparison.OrdinalIgnoreCase)) return true;
            }
            catch { }
        }
        return false;
    }

    static void CreateShortcut(string lnk, string target, string icon, string desc)
    {
        Type shellType = Type.GetTypeFromProgID("WScript.Shell");
        object shell = Activator.CreateInstance(shellType);
        object sc = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnk });
        Type t = sc.GetType();
        t.InvokeMember("TargetPath", BindingFlags.SetProperty, null, sc, new object[] { target });
        t.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, sc, new object[] { Path.GetDirectoryName(target) });
        t.InvokeMember("IconLocation", BindingFlags.SetProperty, null, sc, new object[] { icon + ",0" });
        t.InvokeMember("Description", BindingFlags.SetProperty, null, sc, new object[] { desc });
        t.InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
    }
}

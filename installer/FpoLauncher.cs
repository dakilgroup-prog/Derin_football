// FPO.exe — the installed game's launcher (Windows, .NET Framework 4.x, C# 5: built by scripts/build_installer.ps1).
//
// What it does:
//   1. Serves the built game (the "game" folder next to this exe) on http://localhost:<port>/ (18733 first).
//      localhost counts as a secure page, so the microphone and speech recognition work.
//   2. Forwards /api/* (AI chat, neural voices) to the live server, so the API key stays on the server and
//      never ships with the installer. Without internet the game still runs; AI answers then fall back.
//   3. Opens the game in an Edge (or Chrome) app window with its own profile (saves and mic permission live
//      there), and stops the server when that window is closed.
//   FPO.exe --uninstall removes the shortcuts, the Apps & features entry and the program folder.
//   FPO.exe --no-browser only runs the server (for tests). With FPO_SETUP_TEST=<dir> set, data, shortcuts and the
//   uninstall entry ("FPO-test") use that folder and --uninstall asks nothing: lets the installer be tested
//   without touching the real desktop.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Management;
using System.Net;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class FpoLauncher
{
    const string ApiBase = "https://ameborsa.com/fpo";
    const int FirstPort = 18733;
    static string testDir = Environment.GetEnvironmentVariable("FPO_SETUP_TEST");
    static bool testMode = !string.IsNullOrEmpty(testDir);
    static string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + (testMode ? "FPO-test" : "FPO");

    static string baseDir = AppDomain.CurrentDomain.BaseDirectory;
    static string gameRoot;
    static string dataDir = testMode
        ? Path.Combine(testDir, "data")
        : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FPO");
    static string profileDir;
    static bool tr = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "tr";

    static readonly Dictionary<string, string> Mime = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        { ".html", "text/html; charset=utf-8" }, { ".js", "text/javascript; charset=utf-8" },
        { ".mjs", "text/javascript; charset=utf-8" }, { ".css", "text/css; charset=utf-8" },
        { ".json", "application/json" }, { ".webmanifest", "application/manifest+json" },
        { ".glb", "model/gltf-binary" }, { ".gltf", "model/gltf+json" }, { ".bin", "application/octet-stream" },
        { ".png", "image/png" }, { ".jpg", "image/jpeg" }, { ".jpeg", "image/jpeg" }, { ".webp", "image/webp" },
        { ".gif", "image/gif" }, { ".svg", "image/svg+xml" }, { ".ico", "image/x-icon" },
        { ".hdr", "application/octet-stream" }, { ".ktx2", "image/ktx2" }, { ".wasm", "application/wasm" },
        { ".mp3", "audio/mpeg" }, { ".ogg", "audio/ogg" }, { ".wav", "audio/wav" }, { ".m4a", "audio/mp4" },
        { ".woff", "font/woff" }, { ".woff2", "font/woff2" }, { ".txt", "text/plain; charset=utf-8" },
        { ".md", "text/plain; charset=utf-8" },
    };

    [STAThread]
    static int Main(string[] args)
    {
        gameRoot = Path.GetFullPath(Path.Combine(baseDir, "game"));
        profileDir = Path.Combine(dataDir, "browser");
        Directory.CreateDirectory(dataDir);

        if (args.Length > 0 && args[0] == "--uninstall") return Uninstall();

        if (!File.Exists(Path.Combine(gameRoot, "index.html")))
        {
            Fail(tr ? "Oyun dosyaları bulunamadı. Kurulumu yeniden çalıştırın." : "The game files are missing. Run the installer again.");
            return 1;
        }

        bool firstInstance;
        using (var mutex = new Mutex(true, "FPO-Launcher-" + Environment.UserName, out firstInstance))
        {
            if (!firstInstance)
            {
                // Already running: just open another window on the running server
                int running;
                string portFile = Path.Combine(dataDir, "port.txt");
                if (File.Exists(portFile) && int.TryParse(File.ReadAllText(portFile).Trim(), out running))
                {
                    OpenWindow(running);
                }
                return 0;
            }

            ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072; // TLS 1.2
            HttpListener listener = null;
            int port = 0;
            for (int p = FirstPort; p < FirstPort + 12 && listener == null; p++)
            {
                var l = new HttpListener();
                l.Prefixes.Add("http://localhost:" + p + "/");
                try { l.Start(); listener = l; port = p; }
                catch (HttpListenerException) { l.Close(); }
            }
            if (listener == null)
            {
                Fail(tr ? "Oyun için boş bir yerel port bulunamadı." : "No free local port for the game.");
                return 1;
            }
            File.WriteAllText(Path.Combine(dataDir, "port.txt"), port.ToString());

            var serverThread = new Thread(delegate () { Serve(listener); });
            serverThread.IsBackground = true;
            serverThread.Start();

            string browser = FindBrowser();
            if (args.Length > 0 && args[0] == "--no-browser")
            {
                Thread.Sleep(Timeout.Infinite);
            }
            else if (browser == null)
            {
                Process.Start("http://localhost:" + port + "/");
                MessageBox.Show(
                    tr ? "FPO tarayıcınızda açıldı.\n\nOyunu kapatmak için Tamam'a basın."
                       : "FPO is open in your browser.\n\nClick OK to stop the game.",
                    "FPO", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            else
            {
                OpenWindow(port, browser);
                WaitForGameWindows();
            }
            try { listener.Stop(); } catch { }
        }
        return 0;
    }

    // ---------- browser window ----------

    static string FindBrowser()
    {
        string pf86 = Environment.GetEnvironmentVariable("ProgramFiles(x86)") ?? "";
        string pf = Environment.GetEnvironmentVariable("ProgramW6432") ?? Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string[] candidates =
        {
            Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(pf, @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(pf86, @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(local, @"Google\Chrome\Application\chrome.exe"),
        };
        foreach (string c in candidates) if (c.Length > 0 && File.Exists(c)) return c;
        return null;
    }

    static void OpenWindow(int port, string browser = null)
    {
        browser = browser ?? FindBrowser();
        string url = "http://localhost:" + port + "/";
        if (browser == null) { Process.Start(url); return; }
        var psi = new ProcessStartInfo(browser,
            "--app=" + url +
            " --user-data-dir=\"" + profileDir + "\"" +
            " --start-maximized --no-first-run --no-default-browser-check --autoplay-policy=no-user-gesture-required");
        psi.UseShellExecute = false;
        Process.Start(psi);
    }

    /** Returns once no browser process uses the game's profile any more (all game windows closed). */
    static void WaitForGameWindows()
    {
        Thread.Sleep(8000);
        int misses = 0;
        while (misses < 2)
        {
            Thread.Sleep(3000);
            misses = CountProfileProcesses() > 0 ? 0 : misses + 1;
        }
    }

    static int CountProfileProcesses()
    {
        try
        {
            int n = 0;
            using (var q = new ManagementObjectSearcher(
                "SELECT CommandLine FROM Win32_Process WHERE Name='msedge.exe' OR Name='chrome.exe'"))
            {
                foreach (ManagementObject o in q.Get())
                {
                    string cl = o["CommandLine"] as string;
                    if (cl != null && cl.IndexOf(profileDir, StringComparison.OrdinalIgnoreCase) >= 0) n++;
                    o.Dispose();
                }
            }
            return n;
        }
        catch
        {
            return 1; // can't tell: keep serving
        }
    }

    // ---------- local server ----------

    static void Serve(HttpListener listener)
    {
        while (listener.IsListening)
        {
            HttpListenerContext ctx;
            try { ctx = listener.GetContext(); }
            catch { return; }
            ThreadPool.QueueUserWorkItem(delegate (object state) { Handle((HttpListenerContext)state); }, ctx);
        }
    }

    static void Handle(HttpListenerContext ctx)
    {
        try
        {
            string path = Uri.UnescapeDataString(ctx.Request.Url.AbsolutePath);
            if (path.StartsWith("/api/", StringComparison.OrdinalIgnoreCase)) Proxy(ctx);
            else ServeFile(ctx, path);
        }
        catch (Exception e)
        {
            Log("request " + ctx.Request.Url + ": " + e.Message);
            try { ctx.Response.StatusCode = 500; } catch { }
        }
        finally
        {
            try { ctx.Response.Close(); } catch { }
        }
    }

    static void ServeFile(HttpListenerContext ctx, string path)
    {
        var res = ctx.Response;
        if (path == "/" || path.Length == 0) path = "/index.html";
        string full = Path.GetFullPath(Path.Combine(gameRoot, path.TrimStart('/').Replace('/', '\\')));
        if (!full.StartsWith(gameRoot + "\\", StringComparison.OrdinalIgnoreCase) || !File.Exists(full))
        {
            res.StatusCode = 404;
            return;
        }
        string type;
        res.ContentType = Mime.TryGetValue(Path.GetExtension(full), out type) ? type : "application/octet-stream";
        // index.html always fresh (it names the current bundle); hashed bundles and assets may be cached
        res.Headers["Cache-Control"] = full.EndsWith("index.html", StringComparison.OrdinalIgnoreCase) ? "no-cache" : "max-age=3600";
        using (var fs = new FileStream(full, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            res.ContentLength64 = fs.Length;
            if (ctx.Request.HttpMethod != "HEAD") fs.CopyTo(res.OutputStream);
        }
    }

    static void Proxy(HttpListenerContext ctx)
    {
        var req = ctx.Request;
        var res = ctx.Response;
        var up = (HttpWebRequest)WebRequest.Create(ApiBase + req.Url.PathAndQuery);
        up.Method = req.HttpMethod;
        up.Timeout = 30000;
        up.ReadWriteTimeout = 30000;
        up.UserAgent = "FPO-desktop";
        if (req.ContentType != null) up.ContentType = req.ContentType;
        if (req.HasEntityBody)
        {
            using (var body = new MemoryStream())
            {
                req.InputStream.CopyTo(body);
                up.ContentLength = body.Length;
                using (var s = up.GetRequestStream()) body.WriteTo(s);
            }
        }
        HttpWebResponse upRes;
        try { upRes = (HttpWebResponse)up.GetResponse(); }
        catch (WebException e)
        {
            upRes = e.Response as HttpWebResponse;
            if (upRes == null)
            {
                // offline / server unreachable: the game treats 503 as "service not available" and falls back
                res.StatusCode = 503;
                res.ContentType = "application/json";
                byte[] msg = Encoding.UTF8.GetBytes("{\"error\":\"offline\"}");
                res.OutputStream.Write(msg, 0, msg.Length);
                return;
            }
        }
        using (upRes)
        {
            res.StatusCode = (int)upRes.StatusCode;
            if (upRes.ContentType != null) res.ContentType = upRes.ContentType;
            using (var s = upRes.GetResponseStream()) s.CopyTo(res.OutputStream);
        }
    }

    // ---------- uninstall ----------

    static int Uninstall()
    {
        if (!testMode && MessageBox.Show(tr ? "FPO bu bilgisayardan kaldırılsın mı?" : "Remove FPO from this PC?",
                "FPO", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return 0;
        bool wipeSaves = !testMode && MessageBox.Show(
            tr ? "Kayıtlı oyunlar ve ayarlar da silinsin mi?" : "Also delete saved games and settings?",
            "FPO", MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes;

        string desktop = testMode ? Path.Combine(testDir, "Desktop") : Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        string programs = testMode ? Path.Combine(testDir, "Programs") : Environment.GetFolderPath(Environment.SpecialFolder.Programs);
        foreach (string link in new[] { Path.Combine(desktop, "FPO.lnk"), Path.Combine(programs, "FPO.lnk") })
        {
            try { if (File.Exists(link)) File.Delete(link); } catch { }
        }
        try { Registry.CurrentUser.DeleteSubKeyTree(UninstallKey, false); } catch { }

        // This exe is inside the folder: delete it from a short-lived cmd once we have exited
        string dir = baseDir.TrimEnd('\\');
        string cmd = "/c ping 127.0.0.1 -n 3 > nul & rmdir /s /q \"" + dir + "\"";
        if (wipeSaves) cmd += " & rmdir /s /q \"" + dataDir + "\"";
        var psi = new ProcessStartInfo("cmd.exe", cmd);
        psi.CreateNoWindow = true;
        psi.UseShellExecute = false;
        psi.WorkingDirectory = Path.GetTempPath();
        Process.Start(psi);
        if (!testMode) MessageBox.Show(tr ? "FPO kaldırıldı." : "FPO has been removed.", "FPO", MessageBoxButtons.OK, MessageBoxIcon.Information);
        return 0;
    }

    // ---------- misc ----------

    static void Fail(string msg)
    {
        Log(msg);
        MessageBox.Show(msg, "FPO", MessageBoxButtons.OK, MessageBoxIcon.Error);
    }

    static readonly object logLock = new object();
    static void Log(string msg)
    {
        try
        {
            lock (logLock)
                File.AppendAllText(Path.Combine(dataDir, "launcher.log"), DateTime.Now.ToString("s") + " " + msg + Environment.NewLine);
        }
        catch { }
    }
}

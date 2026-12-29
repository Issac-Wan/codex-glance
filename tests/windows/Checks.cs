using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using CodexGlance;

static class Checks
{
    static readonly string Work = AppDomain.CurrentDomain.BaseDirectory;
    static int checks;

    static void Require(bool value, string detail)
    {
        if (!value) throw new Exception(detail);
        ++checks;
    }

    static void Guard()
    {
        var now = DateTime.UtcNow;
        var gate = new LaunchGate();
        Require(!gate.TryBegin(now, now), "Installation must ignore the open app");
        gate.ObserveEmpty(now);
        Require(!gate.TryBegin(now.AddSeconds(-1), now), "Birth before empty baseline");
        gate.ObserveEmpty(now);
        Require(!gate.TryBegin(now, now.AddSeconds(13)), "Stale start");
        gate.ObserveEmpty(now);
        Require(!gate.TryBegin(now.AddSeconds(1), now), "Clock jump");
        gate.ObserveEmpty(now);
        Require(gate.TryBegin(now.AddSeconds(1), now.AddSeconds(2)), "Fresh start");
        Require(!gate.TryBegin(now.AddSeconds(2), now.AddSeconds(3)), "No second attempt");
        gate.RequestedRestart(now);
        gate.ObserveEmpty(now.AddSeconds(2));
        Require(!gate.TryBegin(now.AddSeconds(3), now.AddSeconds(4)), "Restart loop");
        gate.ObserveEmpty(now.AddSeconds(20));
        Require(gate.TryBegin(now.AddSeconds(23), now.AddSeconds(26)), "Later cold launch");
        gate.ObserveEmpty(now);
        gate.Reset();
        Require(!gate.TryBegin(now.AddSeconds(1), now.AddSeconds(2)), "Re-enable must not close current app");
        const string exe = @"C:\Program Files\WindowsApps\OpenAI.Codex_1_x64__2p2nqsd0c76g0\app\ChatGPT.exe";
        foreach (var url in new[] {
            "", "codex://threads/new", "codex://threads/00000000-1111-4222-8333-000000000001",
            "codex://settings", "codex://skills/"
        })
        {
            string link;
            Require(Desktop.ParseMain(Desktop.Arguments("\"" + exe + "\" " + url), exe, out link) && link == url,
                "Lossless navigation");
        }
        foreach (var tail in new[] {
            "--type=renderer", "--remote-debugging-port=9222", "codex://new?prompt=test",
            "codex://threads/new?prompt=abc", "codex://settings --something", "file.txt",
            "codex://oauth/callback", "codex://plugins/install/example", "codex://threads/not-a-thread"
        })
        {
            string link;
            Require(!Desktop.ParseMain(Desktop.Arguments("\"" + exe + "\" " + tail), exe, out link), "No replay");
        }
        Console.WriteLine("Passed cold-start gate and navigation checks");
    }

    // Restart Manager can only be tested on this freshly compiled child.
    static void Manager()
    {
        string exe = Path.Combine(Work, "Fixture.exe");
        foreach (var mode in new[] { "allow", "veto", "cancel" })
        using (var child = Process.Start(new ProcessStartInfo(exe, mode) {
            WorkingDirectory = Work, WindowStyle = ProcessWindowStyle.Hidden, UseShellExecute = false
        }))
        {
            try
            {
                child.WaitForInputIdle(4000);
                for (var i = 0; i < 40 && child.MainWindowHandle == IntPtr.Zero; i++)
                {
                    Thread.Sleep(100);
                    child.Refresh();
                }
                Require(child.MainWindowHandle != IntPtr.Zero &&
                    String.Equals(child.MainModule.FileName, exe, StringComparison.OrdinalIgnoreCase), "Own fixture only");
                var c = new Candidate(child, "");
                int attempts = 0;
                var result = Restart.Request(c, () => { attempts++; return mode != "cancel"; });
                Require(attempts == 1, "Expected one request");
                Require(result == (mode == "allow") && child.HasExited == result, "Respect a veto or cancelled request");
            }
            finally
            {
                if (!child.HasExited) child.CloseMainWindow();
                Require(child.WaitForExit(3000), "Fixture cleanup");
            }
        }
        Console.WriteLine("Passed Windows Restart Manager allow, veto and cancellation tests");
    }

    static void Installer(string worker)
    {
        string local = Path.Combine(Work, "Local 用户");
        string menu = Path.Combine(Work, "Programs");
        string login = Path.Combine(Work, "Startup");
        Directory.CreateDirectory(local);
        Directory.CreateDirectory(menu);
        Directory.CreateDirectory(login);
        // Child process environment only. Use no Windows known folders for test writes.
        Environment.SetEnvironmentVariable("LOCALAPPDATA", local);
        var files = new Installation(local, login, menu);
        bool on;
        string style;
        File.WriteAllText(files.Menu, "unrelated");
        bool protectedFile = false;
        try { files.Install("line"); }
        catch (IOException) { protectedFile = true; }
        Require(protectedFile && !Directory.Exists(files.Root) && File.ReadAllText(files.Menu) == "unrelated",
                "Do not overwrite an existing link");
        File.Delete(files.Menu);
        files.Install("line");
        files.Verify();
        files.Read(out on, out style);
        Require(on && style == "line" && File.Exists(files.Menu) && File.Exists(files.Startup), "Installation");
        Require(files.Shortcut(files.Menu, "--settings", true) &&
            files.Shortcut(files.Startup, "--watch", true), "Both shortcut targets");
        bool reinstalled = false;
        try { files.Install("glow"); reinstalled = true; } catch (IOException) { }
        Require(!reinstalled, "Never overwrite an existing directory");
        files.Save(false, "line");
        files.Read(out on, out style);
        Require(!on && style == "line" && !File.Exists(files.Startup) && File.Exists(files.Menu), "Disable");
        files.Save(true, "glow");
        files.Read(out on, out style);
        Require(on && style == "glow" && File.Exists(files.Startup), "Re-enable with theme");
        string script = Path.Combine(files.Root, @"scripts\helper.mjs");
        byte[] original = File.ReadAllBytes(script);
        File.AppendAllText(script, "// edited");
        bool changed = false;
        try { files.Verify(); } catch (IOException) { changed = true; }
        Require(changed, "Modified package stops automatic restarts");
        File.WriteAllBytes(script, original);
        EndToEnd.Run(files, worker);
        string keep = Path.Combine(files.Root, "my document.txt");
        File.WriteAllText(keep, "keep");
        using (var lockFile = File.Open(files.Exe, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            files.Uninstall("glow");
            Thread.Sleep(300);
            Require(File.Exists(files.Exe), "Cleanup waits on a locked file");
        }
        WaitFor(() => !File.Exists(Path.Combine(files.Root, "product.txt")));
        Require(File.ReadAllText(keep) == "keep" && Directory.GetFileSystemEntries(files.Root).Length == 1 &&
                !File.Exists(files.Startup) && !File.Exists(files.Menu), "Remove only owned files");
        File.Delete(keep);
        Directory.Delete(files.Root);
        files.Install("glow");
        files.Uninstall("glow");
        WaitFor(() => !Directory.Exists(files.Root));
        Require(!Directory.Exists(files.Root) && !File.Exists(files.Startup) &&
                !File.Exists(files.Menu), "Reinstall, then fully remove");
        // COM may create these empty cache directories under the test profile.
        foreach (string folder in new[] { @"Microsoft\Windows\Caches", @"Microsoft\Windows", "Microsoft" })
        {
            string path = Path.Combine(local, folder);
            if (Directory.Exists(path)) Directory.Delete(path, false);
        }
        Directory.Delete(local);
        Directory.Delete(menu);
        Directory.Delete(login);
        Console.WriteLine("Passed isolated setup, real .lnk targets, theme, enable/disable and uninstall");
    }

    static void WaitFor(Func<bool> done)
    {
        for (int i = 0; i < 120 && !done(); i++) Thread.Sleep(100);
        Require(done(), "Timed out waiting for uninstaller");
    }

    static void Windows()
    {
        foreach (bool setup in new[] { true, false })
        {
            var v = new View(setup, "glow");
            v.SetLook("line");
            if (setup) v.Checked(null);
            foreach (Status state in Enum.GetValues(typeof(Status)))
            {
                v.Update(state != Status.Disabled, state);
                var content = (FrameworkElement)v.Window.Content;
                content.Measure(new Size(v.Window.Width, Double.PositiveInfinity));
                content.Arrange(new Rect(new Size(v.Window.Width, content.DesiredSize.Height)));
                content.UpdateLayout();
                Require(content.DesiredSize.Height < 600 && content.DesiredSize.Width <= v.Window.Width, "Window fit");
                var btn = (Button)v.Window.FindName("Action");
                Require(btn.IsEnabled && btn.ActualWidth > 100 && btn.ActualHeight > 30, "Available action");
            }
            Require(v.Look == "line", "Theme selection");
        }
        Console.WriteLine("Passed setup and settings window layout checks");
    }

    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            Guard();
            Windows();
            Manager();
            Installer(args[0]);
            Console.WriteLine("Windows: " + checks + " assertions passed.");
            return 0;
        }
        catch (Exception e) { Console.Error.WriteLine(e.ToString()); return 1; }
    }
}

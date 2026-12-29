using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;
using CodexGlance;

// Only the disposable, compiled WinForms test window can be returned to
// Restart Manager. Real desktop process enumeration and launching are absent.
sealed class TestDesktop : DesktopHost, IDisposable
{
    readonly string exe, script, mode;
    Process child;
    internal volatile int starts, restored;
    internal volatile bool existing;
    internal volatile Status status;
    int input;

    internal TestDesktop(string work, string worker, string scenario)
    {
        exe = Path.Combine(work, "Fixture.exe");
        script = worker;
        mode = scenario;
    }

    internal void StartWindow()
    {
        var proc = Process.Start(new ProcessStartInfo(exe, mode) {
            UseShellExecute = false, WindowStyle = ProcessWindowStyle.Hidden,
            WorkingDirectory = Path.GetDirectoryName(exe)
        });
        proc.WaitForInputIdle(3000);
        proc.Refresh();
        child = proc;
    }

    internal override DateTime? Oldest()
    {
        if (existing || restored > 0) return DateTime.UtcNow.AddHours(-1);
        var p = child;
        return p == null || p.HasExited ? (DateTime?)null : p.StartTime.ToUniversalTime();
    }

    internal override uint LastInput() { return mode == "input" ? (uint)++input : 0; }
    internal override bool Interacted(uint before, Candidate c) { return before != LastInput(); }
    internal override bool Visible(DateTime birth) { return true; }

    internal override Candidate Inspect(string app, DateTime birth, out bool pending)
    {
        pending = false;
        var p = child;
        if (p == null || app != "Fixture" || p.HasExited ||
            !String.Equals(p.MainModule.FileName, exe, StringComparison.OrdinalIgnoreCase) ||
            p.StartTime.ToUniversalTime() != birth) return null;
        p.Refresh();
        if (p.MainWindowHandle == IntPtr.Zero) { pending = true; return null; }
        return new Candidate(p, "codex://threads/new");
    }

    internal override ProcessStartInfo Worker(string node, string folder)
    {
        starts++;
        return Runtime.Child(node, "\"" + script + "\" " + mode, folder);
    }

    internal override void Restore(string app, string link)
    {
        if (app != "Fixture" || link != "codex://threads/new") throw new Exception("Original target");
        restored++;
    }

    internal bool Exited { get { return child.HasExited; } }

    internal void Expect(Status expected)
    {
        for (int n = 0; n < 150 && status != expected; n++) Thread.Sleep(50);
        if (status != expected) throw new Exception(mode + ": expected " + expected + ", got " + status);
    }

    public void Dispose()
    {
        if (child != null)
        {
            if (!child.HasExited) child.CloseMainWindow();
            child.WaitForExit(3000);
            child.Dispose();
        }
    }
}

static class EndToEnd
{
    internal static void Run(Installation files, string script)
    {
        foreach (string mode in new[] { "normal", "veto", "input", "failed" })
        using (var host = new TestDesktop(AppDomain.CurrentDomain.BaseDirectory, script, mode))
        {
            host.existing = true;
            using (var watcher = new Watcher(files, true, "glow", s => host.status = s, host))
            {
                host.Expect(Status.Existing);
                if (host.starts != 0) throw new Exception("Existing session affected");
                host.existing = false;
                host.Expect(Status.Waiting);
                host.StartWindow();
                if (mode == "normal")
                {
                    host.Expect(Status.Inline);
                    watcher.Configure(true, "line");
                    host.Expect(Status.Connecting);
                    host.Expect(Status.Inline);
                    watcher.Configure(false, "line");
                    host.Expect(Status.Paused);
                    watcher.Configure(true, "glow");
                    host.Expect(Status.Inline);
                    if (!host.Exited || host.restored != 0) throw new Exception("Handoff");
                }
                else if (mode == "failed")
                {
                    for (int n = 0; n < 150 && host.restored == 0; n++) Thread.Sleep(50);
                    if (!host.Exited || host.restored != 1) throw new Exception("Restore exactly once");
                }
                else
                {
                    host.Expect(mode == "veto" ? Status.Declined : Status.Interaction);
                    Thread.Sleep(800);
                    if (host.Exited || host.restored != 0) throw new Exception("Veto or activity not respected");
                }
                if (host.starts != 1) throw new Exception("Repeated restart");
            }
            string log = Path.Combine(files.Root, "test-events.txt");
            if (mode == "normal")
            {
                string[] expected = { "start codex://threads/new", "glow", "close", "line", "close", "glow", "close" };
                if (!File.ReadAllLines(log).SequenceEqual(expected)) throw new Exception("Theme and cleanup order");
                File.Delete(log);
            }
            else if (File.Exists(log)) throw new Exception("Unexpected launch");
            Console.WriteLine("Passed tray / worker handoff: " + mode);
        }
    }
}

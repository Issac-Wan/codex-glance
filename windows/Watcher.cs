using System;
using System.Diagnostics;
using System.IO;
using System.Threading;

namespace CodexGlance
{
    internal enum Status
    {
        Checking, Waiting, Existing, Skipped, Starting, Connecting, Window, Ready, Inline,
        Paused, Blocked, Failed, Disabled, Armed, Interaction, Changed, Declined,
        RequestUnavailable, LaunchConflict, PortFailure, LostConnection,
        ActivationFailed, EarlyExit, WrongInstance, ArgumentsMissing, LaunchTimeout, VerificationPending,
        ResponseMissing
    }

    // Isolate the operating-system boundary. The integration tests supply a
    // disposable GUI process and a worker with simulated pages instead.
    internal class DesktopHost
    {
        internal virtual DateTime? Oldest() { return Desktop.Oldest(); }
        internal virtual uint LastInput() { return Desktop.LastInput(); }
        internal virtual bool Interacted(uint before, Candidate candidate)
        {
            // GetLastInputInfo is global to the Windows session. Input in
            // Explorer or another app must not veto a Codex launch.
            return before != LastInput() && Desktop.IsForeground(candidate);
        }
        internal virtual bool Visible(DateTime birth) { return Desktop.Visible(birth); }
        internal virtual Candidate Inspect(string app, DateTime birth, out bool pending)
        {
            return Desktop.Inspect(app, birth, out pending);
        }
        internal virtual ProcessStartInfo Worker(string node, string folder)
        {
            return Runtime.Child(node, "scripts/start.mjs --managed", folder);
        }
        internal virtual void Restore(string app, string link)
        {
            if (app == null || !File.Exists(app) || Oldest().HasValue) return;
            using (var p = Process.Start(new ProcessStartInfo(app, link) {
                WorkingDirectory = Path.GetDirectoryName(app), UseShellExecute = false
            })) { }
        }
    }

    // One background thread per tray and at most one worker. The worker has
    // an inherited pipe, not a network command interface. Closing the pipe
    // disconnects Glance without closing Codex.
    internal sealed class Watcher : IDisposable
    {
        readonly Installation files;
        readonly DesktopHost host;
        readonly Action<Status> notify;
        readonly AutoResetEvent changed = new AutoResetEvent(false);
        readonly LaunchGate gate = new LaunchGate();
        readonly Thread thread;
        volatile bool quitting;
        volatile bool enabled;
        volatile string look;
        volatile int generation;
        readonly object requestLock = new object();
        DateTime? requestedBirth;
        DateTime armedAt;
        volatile Status status = Status.Checking;

        internal Watcher(Installation files, bool enabled, string look, Action<Status> notify,
                         DesktopHost host = null)
        {
            this.files = files;
            this.host = host ?? new DesktopHost();
            this.notify = notify;
            this.enabled = enabled;
            this.look = look;
            thread = new Thread(Run) { IsBackground = true, Name = "Glance · Codex Desktop" };
            thread.Start();
        }

        internal void Configure(bool active, string style)
        {
            if (!active) CancelOnce();
            if (enabled != active) generation++;
            look = style;
            enabled = active;
            changed.Set();
        }

        // Explicit, in-memory permission for one launch after the user quits
        // the current desktop. Never close the application on this path.
        internal bool ArmOnce()
        {
            if (!enabled || quitting || (status != Status.Checking && !CanArm(status))) return false;
            DateTime? birth = host.Oldest();
            if (!birth.HasValue) return false;
            lock (requestLock)
            {
                requestedBirth = birth;
                armedAt = DateTime.UtcNow;
            }
            changed.Set();
            return true;
        }

        internal static bool CanArm(Status value)
        {
            return value == Status.Existing || value == Status.Skipped || value == Status.Interaction ||
                   value == Status.Changed || value == Status.Declined || value == Status.RequestUnavailable ||
                   value == Status.LaunchConflict || value == Status.Failed || value == Status.PortFailure ||
                   value == Status.LostConnection || value == Status.Blocked ||
                   value == Status.ActivationFailed || value == Status.EarlyExit ||
                   value == Status.WrongInstance || value == Status.ArgumentsMissing ||
                   value == Status.LaunchTimeout || value == Status.VerificationPending ||
                   value == Status.ResponseMissing;
        }

        internal void CancelOnce()
        {
            lock (requestLock) { requestedBirth = null; }
            changed.Set();
        }

        bool Requested(DateTime? nowRunning, out bool start)
        {
            start = false;
            lock (requestLock)
            {
                if (!requestedBirth.HasValue) return false;
                if (DateTime.UtcNow >= armedAt.AddMinutes(30))
                {
                    requestedBirth = null;
                    return false;
                }
                if (nowRunning.HasValue)
                {
                    // Renderer children can briefly outlive the main process.
                    // A different launch must never be restarted on this path.
                    if (nowRunning.Value != requestedBirth.Value && nowRunning.Value >= armedAt)
                    {
                        requestedBirth = null;
                        return false;
                    }
                    return true;
                }
                requestedBirth = null;
                start = true;
                return true;
            }
        }

        void Report(Status value)
        {
            if (status == value) return;
            status = value;
            notify(value);
        }

        void Run()
        {
            int epoch = generation;
            DateTime? lastChecked = null;
            while (!quitting)
            {
                try
                {
                    if (epoch != generation)
                    {
                        gate.Reset();
                        lastChecked = null;
                        epoch = generation;
                        Report(enabled ? Status.Checking : Status.Disabled);
                    }
                    if (!enabled)
                    {
                        gate.Reset();
                        Report(Status.Disabled);
                        changed.WaitOne();
                        continue;
                    }
                    DateTime? oldest = host.Oldest();
                    bool start;
                    // One reconnect per activation. No repeated restarts or
                    // arbitrary attachment to an app that started earlier.
                    bool recover = oldest.HasValue && oldest != lastChecked && Desktop.HasActivation(oldest.Value);
                    if (!oldest.HasValue && lastChecked.HasValue && Desktop.HasActivation(lastChecked.Value))
                        Desktop.Forget();
                    lastChecked = oldest;
                    if (recover)
                    {
                        gate.Reset();
                        HandleLaunch(DateTime.UtcNow, epoch, false, oldest);
                    }
                    else if (Requested(oldest, out start))
                    {
                        gate.Reset();
                        if (start && !quitting && enabled && epoch == generation)
                        {
                            Report(Status.Starting);
                            HandleLaunch(DateTime.UtcNow, epoch, true);
                        }
                        else Report(Status.Armed);
                    }
                    else if (!oldest.HasValue)
                    {
                        gate.ObserveEmpty(DateTime.UtcNow);
                        Report(Status.Waiting);
                    }
                    else if (gate.TryBegin(oldest.Value, DateTime.UtcNow))
                    {
                        HandleLaunch(oldest.Value, epoch);
                    }
                    else if (status == Status.Checking || status == Status.Waiting || status == Status.Armed)
                        Report(Status.Existing);
                }
                catch (Exception)
                {
                    gate.Reset();
                    Report(Status.Failed);
                }
                changed.WaitOne(600);
            }
        }

        bool Current(int epoch, DateTime birth)
        {
            return enabled && !quitting && epoch == generation && LaunchGate.IsFresh(birth, DateTime.UtcNow);
        }

        void HandleLaunch(DateTime birth, int epoch, bool afterExit = false, DateTime? recover = null)
        {
            Report(Status.Checking);
            files.Verify();
            string node = Runtime.Node();
            if (node == null) { Report(Status.Blocked); return; }
            using (var worker = Process.Start(host.Worker(node, files.Root)))
            {
                worker.BeginErrorReadLine();
                worker.StandardInput.AutoFlush = true;
                string app = null, link = "";
                bool closed = false, launched = false, uncertain = false;
                try
                {
                    var ready = worker.StandardOutput.ReadLineAsync();
                    uint? visibleInput = null;
                    while (Current(epoch, birth) && !ready.Wait(100))
                    {
                        if (!afterExit && !recover.HasValue && !visibleInput.HasValue && host.Visible(birth)) visibleInput = host.LastInput();
                    }
                    if (!Current(epoch, birth) || !ready.IsCompleted || ready.Result == null ||
                        !ready.Result.StartsWith("ARMED ", StringComparison.Ordinal))
                    {
                        Report(Status.Blocked);
                        return;
                    }
                    app = ready.Result.Substring(6);
                    gate.RequestedRestart(DateTime.UtcNow);
                    if (!afterExit && !recover.HasValue)
                    {
                        closed = RequestColdRestart(worker, app, birth, epoch, visibleInput, out link);
                        if (!closed) return;
                    }

                    // Allow renderer children to finish. A parallel launch wins.
                    if (recover.HasValue)
                    {
                        if (host.Oldest() != recover) { Report(Status.WrongInstance); return; }
                        Report(Status.Connecting);
                    }
                    else
                    {
                        Report(Status.Starting);
                        for (int i = 0; i < 40 && host.Oldest().HasValue; i++) Thread.Sleep(100);
                        if (host.Oldest().HasValue) { Report(Status.LaunchConflict); return; }
                    }
                    if (!enabled || quitting || epoch != generation) return;
                    string selected = look;
                    DateTime requested = recover ?? DateTime.UtcNow;
                    worker.StandardInput.WriteLine((recover.HasValue ? "finish " : "launch ") + selected + (link == "" ? "" : " " + link));
                    var started = worker.StandardOutput.ReadLineAsync();
                    if (!started.Wait(25000))
                    {
                        uncertain = true;
                        Report(Status.LaunchTimeout);
                        return;
                    }
                    string reply = started.Result ?? "";
                    if (reply.StartsWith("STARTED ", StringComparison.Ordinal))
                    {
                        launched = true;
                        int pid;
                        if (!Int32.TryParse(reply.Substring(8), out pid) || pid <= 0)
                        { Report(Status.WrongInstance); return; }
                        TrackActivation(worker, app, pid, requested, selected, recover.HasValue);
                        return;
                    }
                    if (reply != "STARTED")
                    {
                        switch (reply)
                        {
                            case "CONFLICT": Report(Status.LaunchConflict); break;
                            case "ACTIVATION_FAILED": Report(Status.ActivationFailed); break;
                            case "EARLY_EXIT": Report(Status.EarlyExit); break;
                            case "WRONG_INSTANCE": Report(Status.WrongInstance); break;
                            case "ARGUMENTS_MISSING": Report(Status.ArgumentsMissing); break;
                            case "NOT_ENABLED": Report(Status.Blocked); break;
                            case "VERIFY_FAILED": Report(Status.VerificationPending); break;
                            case "NO_REPLY": Report(Status.ResponseMissing); break;
                            default: Report(Status.Failed); break;
                        }
                        return;
                    }
                    launched = true;
                    Thread.CurrentThread.IsBackground = true;
                    Monitor(worker, selected, null);
                }
                finally
                {
                    try { worker.StandardInput.Close(); } catch (IOException) { }
                    if ((closed || (afterExit && enabled && !quitting)) && !launched && !uncertain)
                    {
                        // After a successful quit, always restore the original
                        // app when the worker could not launch it. Never retry
                        // the restart, add debug flags here, or close a new app.
                        try { host.Restore(app, link); } catch (Exception) { Report(Status.ActivationFailed); }
                    }
                    Thread.CurrentThread.IsBackground = true;
                }
            }
        }

        bool RequestColdRestart(Process worker, string app, DateTime birth, int epoch,
                                uint? visibleInput, out string link)
        {
            link = "";
            Candidate candidate = null;
            bool pending;
            do
            {
                if (!Current(epoch, birth) || worker.HasExited) break;
                candidate = host.Inspect(app, birth, out pending);
                if (!pending) break;
                changed.WaitOne(140);
            } while (true);
            if (candidate == null) { Report(Status.Skipped); return false; }
            link = candidate.Link;
            uint lastInput = visibleInput ?? host.LastInput();
            if (host.Interacted(lastInput, candidate)) { Report(Status.Interaction); return false; }
            Status issue = Status.RequestUnavailable;
            Thread.CurrentThread.IsBackground = false;
            bool closed = Restart.Request(candidate, delegate
            {
                bool waiting;
                issue = Status.Changed;
                if (!Current(epoch, birth) || worker.HasExited ||
                    !candidate.Same(host.Inspect(app, birth, out waiting))) return false;
                issue = Status.Interaction;
                if (host.Interacted(lastInput, candidate) || !Current(epoch, birth)) return false;
                issue = Status.Declined;
                return true;
            });
            if (!closed) Report(issue);
            return closed;
        }

        void TrackActivation(Process worker, string app, int pid, DateTime requested, string selected, bool recover)
        {
            try
            {
                using (var owner = Process.GetProcessById(pid))
                {
                    // Pin the OS handle for the entire connection. A PID may
                    // later be recycled; it must never transfer ownership.
                    if (owner.Handle == IntPtr.Zero || owner.HasExited)
                    { Report(Status.EarlyExit); return; }
                    if (owner.SessionId != Desktop.Session || owner.StartTime.ToUniversalTime() < requested ||
                        (recover && owner.StartTime.ToUniversalTime() != requested) ||
                        !String.Equals(owner.MainModule.FileName, app, StringComparison.OrdinalIgnoreCase))
                    { Report(Status.WrongInstance); return; }
                    if (!enabled || quitting || owner.HasExited) return;
                    worker.StandardInput.WriteLine("owned");
                    Thread.CurrentThread.IsBackground = true;
                    Monitor(worker, selected, owner);
                }
            }
            catch (ArgumentException) { Report(Status.EarlyExit); }
            catch (InvalidOperationException) { Report(Status.EarlyExit); }
            catch (System.ComponentModel.Win32Exception) { Report(Status.WrongInstance); }
        }

        void Monitor(Process worker, string selected, Process owner)
        {
            Report(Status.Connecting);
            var line = worker.StandardOutput.ReadLineAsync();
            while (!quitting)
            {
                if (owner != null && owner.HasExited)
                {
                    if (status == Status.Connecting) Report(Status.EarlyExit);
                    worker.StandardInput.Close();
                    worker.WaitForExit(4000);
                    return;
                }
                string command = enabled ? look : "pause";
                if (command != selected)
                {
                    worker.StandardInput.WriteLine(command);
                    selected = command;
                    if (enabled) Report(Status.Connecting);
                }
                if (line.IsCompleted)
                {
                    string message = line.Result;
                    if (message == null) break;
                    switch (message)
                    {
                        case "CONNECTING": Report(Status.Connecting); break;
                        case "WINDOW": Report(Status.Window); break;
                        case "READY": Report(Status.Ready); break;
                        case "INLINE": Report(Status.Inline); break;
                        case "PAUSED": Report(Status.Paused); break;
                    }
                    line = worker.StandardOutput.ReadLineAsync();
                }
                changed.WaitOne(150);
            }
            if (quitting)
            {
                worker.StandardInput.Close();
                worker.WaitForExit(4000);
            }
            else if (enabled && host.Oldest().HasValue)
                Report(status == Status.Connecting ? Status.PortFailure : Status.LostConnection);
        }

        public void Dispose()
        {
            quitting = true;
            changed.Set();
            if (thread.Join(5500)) changed.Dispose();
        }
    }
}

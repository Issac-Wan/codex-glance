using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Win32;

namespace CodexGlance
{
    // There must be an observed gap *before* a start. A failed attempt consumes
    // the whole launch, not just a PID (Electron can create a replacement PID).
    internal sealed class LaunchGate
    {
        internal static readonly TimeSpan MaxAge = TimeSpan.FromSeconds(12);
        DateTime emptySince = DateTime.MaxValue;
        DateTime retryAfter = DateTime.MinValue;
        bool armed;

        internal void Reset()
        {
            armed = false;
            emptySince = DateTime.MaxValue;
        }

        internal void ObserveEmpty(DateTime now)
        {
            if (!armed)
            {
                armed = true;
                emptySince = now;
            }
        }

        internal bool TryBegin(DateTime oldest, DateTime now)
        {
            bool eligible = armed && oldest >= emptySince && now >= retryAfter &&
                            IsFresh(oldest, now);
            Reset();
            return eligible;
        }

        internal void RequestedRestart(DateTime now)
        {
            Reset();
            retryAfter = now.AddSeconds(15);
        }

        internal static bool IsFresh(DateTime birth, DateTime now)
        {
            return birth <= now && now - birth < MaxAge;
        }

        internal static bool SafeNavigation(string link)
        {
            return link != null && link.Length <= 100 && Regex.IsMatch(link,
                @"\Acodex://(?:threads/(?:new|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})|settings|skills)/?\z");
        }
    }

    internal sealed class Candidate
    {
        internal readonly int Id;
        internal readonly DateTime Birth;
        internal readonly string Link;
        internal readonly IntPtr Window;
        internal Candidate(Process proc, string link)
        {
            Id = proc.Id;
            Birth = proc.StartTime.ToUniversalTime();
            Window = proc.MainWindowHandle;
            Link = link;
        }

        internal bool Same(Candidate other)
        {
            // Electron may swap a splash HWND for the composer between
            // checks. Both windows must independently pass MainWindowOnly.
            return other != null && Id == other.Id && Birth == other.Birth &&
                   Link == other.Link && Window != IntPtr.Zero && other.Window != IntPtr.Zero;
        }
    }

    internal static class Desktop
    {
        internal const string AppId = "OpenAI.Codex_2p2nqsd0c76g0!App";
        internal static readonly int Session = Process.GetCurrentProcess().SessionId;
        static readonly string Receipt = @"Software\IssacWan.CodexGlance.Active." + Session;

        // One volatile value for this Windows logon. Never store a port, URL,
        // conversation ID or command line. Failure only disables reconnection.
        static void Remember(Process process)
        {
            try
            {
                using (var key = Registry.CurrentUser.CreateSubKey(Receipt,
                    RegistryKeyPermissionCheck.ReadWriteSubTree, RegistryOptions.Volatile))
                    key.SetValue("Instance", process.StartTime.ToUniversalTime().ToFileTimeUtc() + "/" + process.Id);
            }
            catch (Exception) { }
        }

        internal static bool HasActivation(DateTime birth, int id = 0)
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(Receipt))
                {
                    string mark = key == null ? null : key.GetValue("Instance") as string;
                    string start = birth.ToFileTimeUtc() + "/";
                    return mark != null && (id == 0 ? mark.StartsWith(start, StringComparison.Ordinal) : mark == start + id);
                }
            }
            catch (Exception) { return false; }
        }

        internal static void Forget()
        {
            try { Registry.CurrentUser.DeleteSubKey(Receipt, false); } catch (Exception) { }
        }
        static readonly Regex StorePath = new Regex(
            @"\\OpenAI\.Codex_[^\\]+__2p2nqsd0c76g0\\app\\ChatGPT\.exe\z",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        // Do not inspect command lines during idle polling. Treat inaccessible
        // processes as ambiguous instead of turning them into an empty gap.
        internal static DateTime? Oldest()
        {
            DateTime? oldest = null;
            Process[] list = Process.GetProcessesByName("ChatGPT");
            try
            {
                foreach (Process p in list)
                {
                    try
                    {
                        if (p.SessionId != Session || !StorePath.IsMatch(p.MainModule.FileName)) continue;
                        DateTime started = p.StartTime.ToUniversalTime();
                        if (!oldest.HasValue || started < oldest.Value) oldest = started;
                    }
                    catch (InvalidOperationException) { if (!p.HasExited) throw; }
                }
            }
            finally { foreach (Process p in list) p.Dispose(); }
            return oldest;
        }

        [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern IntPtr CommandLineToArgvW(string command, out int count);
        [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        static extern int GetApplicationUserModelId(IntPtr handle, ref uint length, StringBuilder id);

        [ComImport, Guid("2E941141-7F97-4756-BA1D-9DECDE894A3D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IActivationManager
        {
            [PreserveSig]
            int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string id,
                [MarshalAs(UnmanagedType.LPWStr)] string arguments, uint options, out uint processId);
        }

        // Only activate the installed Store application. No executable, PID,
        // debugger address or port can be supplied by the caller.
        internal static int Activate(string link)
        {
            if (link != "" && !LaunchGate.SafeNavigation(link)) return 2;
            object manager = null;
            try
            {
                manager = Activator.CreateInstance(Type.GetTypeFromCLSID(
                    new Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C"), true));
                if (Oldest().HasValue) return 10;
                string args = "--remote-debugging-address=127.0.0.1 --remote-debugging-port=0";
                if (link != "") args += " " + link;
                DateTime requested = DateTime.UtcNow;
                uint pid;
                int result = ((IActivationManager)manager).ActivateApplication(AppId, args, 0, out pid);
                if (result < 0 || pid == 0 || pid > Int32.MaxValue) return Oldest().HasValue ? 16 : 11;
                using (var process = Process.GetProcessById((int)pid))
                {
                    if (process.HasExited) return 12;
                    if (process.SessionId != Session || process.StartTime.ToUniversalTime() < requested) return 13;
                    Remember(process);
                    return VerifyActivation(process, requested, link);
                }
            }
            catch (ArgumentException) { return 12; }
            catch (InvalidOperationException) { return 12; }
            catch (Exception) { return manager == null ? 11 : 16; }
            finally { if (manager != null) Marshal.FinalReleaseComObject(manager); }
        }

        // Activation can return before the Windows image loader or WMI is
        // ready. Keep the original process handle pinned for every retry.
        static int VerifyActivation(Process process, DateTime notBefore, string link)
        {
            if (process.Handle == IntPtr.Zero || process.HasExited) return 12;
            if (process.SessionId != Session || process.StartTime.ToUniversalTime() < notBefore) return 13;
            for (int attempt = 0; attempt < 40; attempt++)
            {
                if (process.HasExited) return 12;
                try
                {
                    process.Refresh();
                    var id = new StringBuilder(256);
                    uint n = (uint)id.Capacity;
                    var module = process.MainModule;
                    if (module == null || GetApplicationUserModelId(process.Handle, ref n, id) != 0)
                        throw new InvalidOperationException();
                    if (!StorePath.IsMatch(module.FileName) || id.ToString() != AppId) return 13;
                    using (var row = new ManagementObject("Win32_Process.Handle=\"" + process.Id + "\""))
                    {
                        row.Get();
                        string[] actual = Arguments(row["CommandLine"] as string);
                        if (actual == null) throw new InvalidOperationException();
                        if (actual.Length < 3 || actual.Length > 4 ||
                            !String.Equals(actual[0], module.FileName, StringComparison.OrdinalIgnoreCase) ||
                            !actual.Contains("--remote-debugging-address=127.0.0.1") ||
                            !actual.Contains("--remote-debugging-port=0") ||
                            (actual.Length == 4 && !LaunchGate.SafeNavigation(actual[3])) ||
                            (link != null && (actual.Length == 4 ? actual[3] : "") != link)) return 14;
                    }
                    if (process.HasExited) return 12;
                    Console.WriteLine("OWNED " + process.Id);
                    Console.Out.Flush();
                    return 0;
                }
                catch (Exception)
                {
                    if (process.HasExited) return 12;
                    Thread.Sleep(100);
                }
            }
            return 16;
        }

        // Recover only the exact activation already returned by Windows.
        // Never open a different instance or accept a caller-supplied PID.
        internal static int FinishActivation()
        {
            DateTime? birth = Oldest();
            if (!birth.HasValue || !HasActivation(birth.Value)) return 13;
            Process[] list = Process.GetProcessesByName("ChatGPT");
            try
            {
                foreach (Process p in list)
                {
                    if (p.SessionId != Session || p.StartTime.ToUniversalTime() != birth.Value) continue;
                    if (!HasActivation(birth.Value, p.Id)) return 13;
                    return VerifyActivation(p, birth.Value, null);
                }
                return 13;
            }
            catch (Exception) { return 13; }
            finally { foreach (Process p in list) p.Dispose(); }
        }
        [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint command);
        [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindow cb, IntPtr param);
        delegate bool EnumWindow(IntPtr h, IntPtr param);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out int pid);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        static extern int GetClassName(IntPtr h, StringBuilder name, int length);
        [StructLayout(LayoutKind.Sequential)]
        struct InputInfo { public uint Size; public uint Time; }
        [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref InputInfo value);

        internal static uint LastInput()
        {
            var info = new InputInfo { Size = (uint)Marshal.SizeOf(typeof(InputInfo)) };
            if (!GetLastInputInfo(ref info)) throw new InvalidOperationException();
            return info.Time;
        }

        internal static bool IsForeground(Candidate candidate)
        {
            int id;
            GetWindowThreadProcessId(GetForegroundWindow(), out id);
            return id == candidate.Id;
        }

        // Watch only for the appearance of the original top-level window
        // during preflight. No key values, window titles or text are read.
        internal static bool Visible(DateTime birth)
        {
            Process[] list = Process.GetProcessesByName("ChatGPT");
            try
            {
                return list.Any(p => p.SessionId == Session && p.StartTime.ToUniversalTime() == birth &&
                                     p.MainWindowHandle != IntPtr.Zero);
            }
            finally { foreach (var p in list) p.Dispose(); }
        }

        internal static string[] Arguments(string command)
        {
            if (String.IsNullOrWhiteSpace(command)) return null;
            int count;
            IntPtr argv = CommandLineToArgvW(command, out count);
            if (argv == IntPtr.Zero) return null;
            try
            {
                var args = new string[count];
                for (int i = 0; i < count; i++)
                    args[i] = Marshal.PtrToStringUni(Marshal.ReadIntPtr(argv, i * IntPtr.Size));
                return args;
            }
            finally { LocalFree(argv); }
        }

        // Refuse to replay actions, prompts, arbitrary switches, file opens or
        // authentication callbacks. No process arguments are logged or persisted.
        internal static bool ParseMain(string[] args, string app, out string link)
        {
            link = "";
            if (args == null || args.Length < 1 || args.Length > 2 ||
                !String.Equals(app, args[0], StringComparison.OrdinalIgnoreCase)) return false;
            if (args.Length == 1) return true;
            if (!LaunchGate.SafeNavigation(args[1])) return false;
            link = args[1];
            return true;
        }

        static bool MainWindowOnly(Process p)
        {
            IntPtr h = p.MainWindowHandle;
            if (h == IntPtr.Zero || !IsWindowEnabled(h) || !IsWindowVisible(h)) return false;
            var name = new StringBuilder(128);
            if (GetClassName(h, name, name.Capacity) == 0 || name.ToString() != "Chrome_WidgetWin_1")
                return false;
            int count = 0;
            bool ok = EnumWindows(delegate(IntPtr w, IntPtr unused)
            {
                int id;
                GetWindowThreadProcessId(w, out id);
                if (id == p.Id && IsWindowVisible(w) && GetWindow(w, 4) == IntPtr.Zero) count++;
                return true;
            }, IntPtr.Zero);
            return ok && count == 1;
        }

        // The authorized path comes directly from the worker's fresh Store
        // package lookup. Validate again just before requesting a restart.
        internal static Candidate Inspect(string app, DateTime first, out bool pending)
        {
            pending = false;
            if (!StorePath.IsMatch(app) || !File.Exists(app)) return null;
            var mains = new List<Candidate>();
            string query = "SELECT ProcessId,ExecutablePath,CommandLine FROM Win32_Process " +
                           "WHERE Name='ChatGPT.exe' AND SessionId=" + Session;
            using (var search = new ManagementObjectSearcher(query))
            using (var rows = search.Get())
            {
                foreach (ManagementObject row in rows)
                using (row)
                {
                    string path = row["ExecutablePath"] as string;
                    if (String.IsNullOrEmpty(path)) return null;
                    if (!StorePath.IsMatch(path)) continue;
                    if (!String.Equals(app, path, StringComparison.OrdinalIgnoreCase)) return null;
                    string[] args = Arguments(row["CommandLine"] as string);
                    if (args == null) return null;
                    if (args.Skip(1).Any(x => x.StartsWith("--type=", StringComparison.Ordinal))) continue;
                    string link;
                    if (!ParseMain(args, app, out link)) return null;
                    using (var p = Process.GetProcessById(Convert.ToInt32(row["ProcessId"])))
                    {
                        if (p.SessionId != Session || p.StartTime.ToUniversalTime() != first ||
                            !String.Equals(app, p.MainModule.FileName, StringComparison.OrdinalIgnoreCase))
                            return null;
                        uint length = 256;
                        var id = new StringBuilder((int)length);
                        int result = GetApplicationUserModelId(p.Handle, ref length, id);
                        // A direct launch can have no AppUserModelID. A different
                        // registered identity (e.g. the voice app) is never eligible.
                        if (result != 15703 && result != 15700 &&
                            (result != 0 || id.ToString() != AppId))
                            return null;
                        if (p.MainWindowHandle == IntPtr.Zero) { pending = true; continue; }
                        if (!MainWindowOnly(p)) return null;
                        mains.Add(new Candidate(p, link));
                    }
                }
            }
            return !pending && mains.Count == 1 ? mains[0] : null;
        }
    }
}

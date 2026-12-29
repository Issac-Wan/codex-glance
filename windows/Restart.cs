using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

namespace CodexGlance
{
    // Windows Restart Manager is asked to close ONE recently started GUI
    // process, identified by PID and creation FILETIME. No services or files
    // are registered. A veto, timeout or changed target ends the attempt.
    internal static class Restart
    {
        [StructLayout(LayoutKind.Sequential)]
        struct UniqueProcess
        {
            public int Id;
            public System.Runtime.InteropServices.ComTypes.FILETIME Time;
            public UniqueProcess(int id, DateTime birth)
            {
                Id = id;
                long value = birth.ToFileTimeUtc();
                Time = new System.Runtime.InteropServices.ComTypes.FILETIME
                {
                    dwLowDateTime = unchecked((int)value),
                    dwHighDateTime = (int)(value >> 32)
                };
            }
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct Info
        {
            public UniqueProcess Process;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string Name;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Service;
            public int Type;
            public uint Status;
            public uint Session;
            [MarshalAs(UnmanagedType.Bool)] public bool Restartable;
        }

        [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
        static extern int RmStartSession(out uint handle, uint flags, StringBuilder key);
        [DllImport("rstrtmgr.dll")]
        static extern int RmRegisterResources(uint handle, uint files, IntPtr fileNames,
            uint count, [In] UniqueProcess[] processes, uint services, IntPtr serviceNames);
        [DllImport("rstrtmgr.dll")]
        static extern int RmGetList(uint handle, out uint needed, ref uint count,
            [Out] Info[] info, ref uint reasons);
        [DllImport("rstrtmgr.dll")]
        static extern int RmShutdown(uint handle, uint flags, IntPtr callback);
        [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint handle);

        internal static bool Request(Candidate target, Func<bool> stillEligible)
        {
            uint handle;
            if (RmStartSession(out handle, 0, new StringBuilder(33)) != 0) return false;
            try
            {
                var identity = new UniqueProcess(target.Id, target.Birth);
                if (RmRegisterResources(handle, 0, IntPtr.Zero, 1, new[] { identity }, 0, IntPtr.Zero) != 0)
                    return false;
                uint needed, count = 1, reasons = 0;
                var list = new Info[1];
                // Restart Manager may still consider a newly shown top-level
                // window an "other" window. Allow classification to settle.
                // Only the list is refreshed. Shutdown is requested at most once.
                for (int attempt = 0; ; attempt++)
                {
                    count = 1;
                    reasons = 0;
                    if (RmGetList(handle, out needed, ref count, list, ref reasons) != 0 ||
                        reasons != 0 || count > 1) return false;
                    if (count == 1)
                    {
                        if (list[0].Session != Desktop.Session || list[0].Process.Id != target.Id ||
                            !list[0].Process.Time.Equals(identity.Time)) return false;
                        if (list[0].Type == 1) break;
                        if (list[0].Type != 2) return false;
                    }
                    if (attempt >= 5) return false;
                    System.Threading.Thread.Sleep(120);
                }
                using (var p = Process.GetProcessById(target.Id))
                {
                    if (p.StartTime.ToUniversalTime() != target.Birth || p.HasExited ||
                        !stillEligible() || p.HasExited) return false;
                    int result = RmShutdown(handle, 0, IntPtr.Zero);
                    return p.HasExited || (result == 0 && p.WaitForExit(3000));
                }
            }
            finally { RmEndSession(handle); }
        }
    }
}

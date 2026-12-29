using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;

namespace CodexGlance
{
    internal static class Runtime
    {
        internal static readonly string Self = Assembly.GetExecutingAssembly().Location;
        internal static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        internal static string Node()
        {
            var dirs = new List<string> {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                     @".cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin"),
                Path.Combine(Local, @"Programs\nodejs")
            };
            dirs.AddRange((Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'));
            foreach (string entry in dirs)
            {
                try
                {
                    string dir = entry.Trim().Trim('"');
                    if (dir.Length < 3 || dir[1] != ':' || dir[2] != '\\') continue;
                    string node = Path.Combine(dir, "node.exe");
                    if (!File.Exists(node)) continue;
                    var v = FileVersionInfo.GetVersionInfo(node);
                    if (String.Equals(v.OriginalFilename, "node.exe", StringComparison.OrdinalIgnoreCase) &&
                        (v.FileMajorPart > 22 || (v.FileMajorPart == 22 && v.FileMinorPart >= 4)))
                        return node;
                }
                catch (Exception) { /* Ignore a missing or invalid PATH entry. */ }
            }
            return null;
        }

        internal static ProcessStartInfo Child(string file, string args, string cwd)
        {
            var si = new ProcessStartInfo(file, args) {
                UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = cwd,
                RedirectStandardInput = true, RedirectStandardOutput = true,
                StandardOutputEncoding = new UTF8Encoding(false),
                RedirectStandardError = true, WindowStyle = ProcessWindowStyle.Hidden
            };
            si.EnvironmentVariables.Remove("NODE_OPTIONS");
            si.EnvironmentVariables.Remove("NODE_PATH");
            si.EnvironmentVariables.Remove("NODE_DEBUG");
            return si;
        }

        internal static string Probe()
        {
            if (Node() == null) return "未找到 Node.js 22.4 或更高版本，请先安装 Node.js。";
            try
            {
                string ps = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
                const string command = "$p=Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1; " +
                    "if ($p.PackageFamilyName -ne 'OpenAI.Codex_2p2nqsd0c76g0' -or " +
                    "!(Test-Path -LiteralPath (Join-Path $p.InstallLocation 'app\\ChatGPT.exe'))) {exit 1}";
                using (var p = Process.Start(Child(ps,
                    "-NoProfile -NonInteractive -Command \"" + command + "\"", Environment.SystemDirectory)))
                {
                    p.StandardInput.Close();
                    p.BeginErrorReadLine();
                    p.BeginOutputReadLine();
                    if (p.WaitForExit(12000) && p.ExitCode == 0) return null;
                }
            }
            catch (Exception) { }
            return "未检测到兼容的 Microsoft Store 版 Codex，请先检查安装。";
        }

        internal static byte[] Resource(string name)
        {
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            using (var bytes = new MemoryStream())
            {
                stream.CopyTo(bytes);
                return bytes.ToArray();
            }
        }
    }

    // Per-user, no admin rights. Never claim an existing directory, shortcut
    // or system-wide registration. A standalone setup also works offline.
    internal sealed class Installation
    {
        internal const string Stamp = "Codex Glance / Issac-Wan / Windows / 1";
        internal readonly string Root, Startup, Menu, Exe;
        internal string Prefs { get { return Path.Combine(Root, "settings.txt"); } }
        internal bool PluginManaged
        {
            get { return Owned && File.Exists(Prefs) && Plain(Prefs) &&
                         File.ReadAllText(Prefs).StartsWith("plugin ", StringComparison.Ordinal); }
        }
        internal bool Owned
        {
            get
            {
                string mark = Path.Combine(Root, "product.txt");
                return Directory.Exists(Root) && Plain(Root) && File.Exists(mark) &&
                       Plain(mark) && File.ReadAllText(mark) == Stamp;
            }
        }

        internal Installation(string local, string startup, string menu)
        {
            Root = Path.Combine(local, "CodexGlance");
            Exe = Path.Combine(Root, "CodexGlance.exe");
            Startup = Path.Combine(startup, "Codex Glance.lnk");
            Menu = Path.Combine(menu, "Codex Glance.lnk");
        }

        internal static Installation Current()
        {
            return new Installation(Runtime.Local, Environment.GetFolderPath(Environment.SpecialFolder.Startup),
                                    Environment.GetFolderPath(Environment.SpecialFolder.Programs));
        }

        internal static bool Plain(string path)
        {
            return (File.GetAttributes(path) & FileAttributes.ReparsePoint) == 0;
        }

        static IEnumerable<string> Payload()
        {
            return Assembly.GetExecutingAssembly().GetManifestResourceNames()
                .Where(n => n.StartsWith("bundle/", StringComparison.Ordinal))
                .Select(n => n.Substring(7).Replace('/', Path.DirectorySeparatorChar));
        }

        static byte[] Contents(string file)
        {
            return Runtime.Resource("bundle/" + file.Replace(Path.DirectorySeparatorChar, '/'));
        }

        internal void Verify()
        {
            if (!Owned || !File.Exists(Exe) || !Plain(Exe)) throw new IOException("安装目录不完整。");
            foreach (string name in Payload())
            {
                string path = Path.Combine(Root, name);
                if (!File.Exists(path) || !Plain(Path.GetDirectoryName(path)) || !Plain(path) ||
                    !Contents(name).SequenceEqual(File.ReadAllBytes(path)))
                    throw new IOException("运行文件已变更，请重新安装。");
            }
        }

        // WScript.Shell is only used for Glance's own shortcuts. Never edit
        // pinned icons, WindowsApps files, app associations or Codex settings.
        internal bool Shortcut(string file, string args, bool create)
        {
            bool exists = File.Exists(file);
            if (!exists && !create) return false;
            if (exists && !Plain(file)) throw new IOException("已跳过同名链接。");
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
            dynamic shortcut = null;
            try
            {
                shortcut = shell.CreateShortcut(file);
                if (exists)
                {
                    bool own = String.Equals((string)shortcut.TargetPath, Exe, StringComparison.OrdinalIgnoreCase) &&
                               (string)shortcut.Arguments == args;
                    if (!own && create) throw new IOException("发现其他同名快捷方式，已保留原文件。");
                    if (own && !create) File.Delete(file);
                    return own;
                }
                shortcut.TargetPath = Exe;
                shortcut.WorkingDirectory = Root;
                shortcut.Arguments = args;
                shortcut.Description = args == "--watch" ? "Codex Glance · 登录后等待 Codex 启动" : "Codex Glance · 设置";
                shortcut.IconLocation = Exe + ",0";
                shortcut.Save();
                return true;
            }
            finally
            {
                if (shortcut != null) Marshal.FinalReleaseComObject(shortcut);
                Marshal.FinalReleaseComObject(shell);
            }
        }

        internal void Install(string look, bool plugin = false)
        {
            if (Directory.Exists(Root) || File.Exists(Root) || File.Exists(Menu) || File.Exists(Startup))
                throw new IOException("安装目录或快捷方式已存在，未覆盖原文件。");
            string stage = Root + ".install-" + Guid.NewGuid().ToString("N");
            Directory.CreateDirectory(stage);
            bool moved = false;
            try
            {
                File.Copy(Runtime.Self, Path.Combine(stage, "CodexGlance.exe"));
                foreach (string file in Payload())
                {
                    string target = Path.Combine(stage, file);
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    File.WriteAllBytes(target, Contents(file));
                }
                File.WriteAllText(Path.Combine(stage, "product.txt"), Stamp);
                Directory.Move(stage, Root);
                moved = true;
                Verify();
                Shortcut(Menu, "--settings", true);
                Save(true, look, plugin);
            }
            catch
            {
                if (moved)
                {
                    Shortcut(Startup, "--watch", false);
                    Shortcut(Menu, "--settings", false);
                }
                Rollback(moved ? Root : stage);
                throw;
            }
        }

        static void Rollback(string folder)
        {
            if (!Directory.Exists(folder) || !Plain(folder)) return;
            foreach (var relative in Payload().Concat(new[] {"CodexGlance.exe", "product.txt", "settings.txt"}))
            {
                string file = Path.Combine(folder, relative);
                if (File.Exists(file) && Plain(Path.GetDirectoryName(file)) && Plain(file)) File.Delete(file);
            }
            foreach (string d in new[] {"scripts", "src", "dist", ""})
            {
                var dir = Path.Combine(folder, d);
                if (Directory.Exists(dir) && Plain(dir) && !Directory.EnumerateFileSystemEntries(dir).Any())
                    Directory.Delete(dir, false);
            }
        }

        internal void Read(out bool enabled, out string look)
        {
            if (!Owned) throw new IOException("安装目录不完整。");
            string text = File.Exists(Prefs) && Plain(Prefs) ? File.ReadAllText(Prefs) : "";
            enabled = text == "on glow" || text == "on line" || text == "plugin glow" || text == "plugin line";
            look = text == "off line" || text == "on line" || text == "plugin line" ? "line" : "glow";
        }

        internal void Save(bool enabled, string look, bool plugin = false)
        {
            if (!Owned || (look != "glow" && look != "line")) throw new IOException("无法保存设置。");
            string tmp = Prefs + "-" + Guid.NewGuid().ToString("N");
            bool hadLink = File.Exists(Startup);
            try
            {
                File.WriteAllText(tmp, (plugin ? "plugin " : enabled ? "on " : "off ") + look);
                if (enabled) Shortcut(Startup, "--watch", true);
                if (File.Exists(Prefs))
                {
                    if (!Plain(Prefs)) throw new IOException("设置文件异常。");
                    File.Replace(tmp, Prefs, null);
                }
                else File.Move(tmp, Prefs);
                if (!enabled) Shortcut(Startup, "--watch", false);
            }
            catch
            {
                if (!hadLink && enabled) Shortcut(Startup, "--watch", false);
                throw;
            }
            finally { if (File.Exists(tmp)) File.Delete(tmp); }
        }

        internal void Uninstall(string look)
        {
            Save(false, look);
            if (String.Equals(Runtime.Self, Exe, StringComparison.OrdinalIgnoreCase)) Desktop.Forget();
            string node = Runtime.Node();
            if (node == null) throw new IOException("已停用。请关闭窗口后手动删除 Glance 安装目录。");
            string script = Path.Combine(Root, @"scripts\uninstall.mjs");
            if (!Plain(Path.GetDirectoryName(script)) || !Plain(script) ||
                !File.ReadAllBytes(script).SequenceEqual(Contents("scripts/uninstall.mjs")))
                throw new IOException("卸载程序已变更，已停用。请手动删除安装目录。");
            using (var worker = Process.Start(Runtime.Child(node, "scripts/uninstall.mjs", Root)))
            {
                worker.BeginErrorReadLine();
                var ready = worker.StandardOutput.ReadLineAsync();
                if (!ready.Wait(5000) || ready.Result != "READY")
                    throw new IOException("已停用，无法验证安装目录。");
                Shortcut(Menu, "--settings", false);
                worker.StandardInput.WriteLine("remove");
                worker.StandardInput.Close();
            }
        }
    }
}

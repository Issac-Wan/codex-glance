using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Web.Script.Serialization;

namespace CodexGlance
{
    internal enum PluginState { Unknown, Enabled, Disabled, Removed }

    // Ask the installed Codex CLI for the effective user-level setting.
    // Neither parse nor write config.toml. Only its modification time and
    // the local Glance cache are used to decide when to refresh.
    internal static class NativePlugin
    {
        internal const string Id = "codex-glance@glance-local";
        static readonly string Home = Environment.GetEnvironmentVariable("CODEX_HOME") ??
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".codex");
        static readonly string Cache = Path.Combine(Home, @"plugins\cache\glance-local\codex-glance");
        internal static readonly string Market = Path.Combine(Runtime.Local, "CodexGlanceMarket");
        internal static readonly string Manifest = Path.Combine(Market, @".agents\plugins\marketplace.json");

        internal static bool Cached()
        {
            return Directory.Exists(Cache) && Directory.EnumerateDirectories(Cache).Any(folder =>
                File.Exists(Path.Combine(folder, @".codex-plugin\plugin.json")) ||
                File.Exists(Path.Combine(folder, "plugin.json")));
        }

        internal static string Revision()
        {
            return File.GetLastWriteTimeUtc(Path.Combine(Home, "config.toml")).Ticks + "/" +
                Directory.GetLastWriteTimeUtc(Cache).Ticks + "/" + Cached();
        }

        static string Cli()
        {
            var root = Path.Combine(Runtime.Local, @"OpenAI\Codex\bin");
            if (!Directory.Exists(root)) return null;
            return Directory.EnumerateDirectories(root)
                .Where(d => Installation.Plain(d))
                .Select(d => Path.Combine(d, "codex.exe"))
                .Where(f => File.Exists(f) && Installation.Plain(f))
                .OrderByDescending(f => File.GetLastWriteTimeUtc(f)).FirstOrDefault();
        }

        // No shell, no remote catalog search and no inherited project cwd.
        static string Call(string arguments)
        {
            string cli = Cli();
            if (cli == null) return null;
            using (var proc = Process.Start(Runtime.Child(cli, "plugin " + arguments, Runtime.Local)))
            {
                proc.StandardInput.Close();
                proc.BeginErrorReadLine();
                var output = proc.StandardOutput.ReadToEndAsync();
                if (!proc.WaitForExit(8000) || proc.ExitCode != 0 || !output.Wait(1500)) return null;
                return output.Result;
            }
        }

        public sealed class Entry
        {
            public string pluginId { get; set; }
            public bool installed { get; set; }
            public bool enabled { get; set; }
        }
        public sealed class Catalog
        {
            public Entry[] installed { get; set; }
            public Entry[] available { get; set; }
        }

        internal static PluginState Read()
        {
            try
            {
                var json = Call("list --marketplace glance-local --available --json");
                if (String.IsNullOrWhiteSpace(json)) return PluginState.Unknown;
                var result = new JavaScriptSerializer().Deserialize<Catalog>(json);
                if (result == null || result.installed == null) return PluginState.Unknown;
                var plugin = result.installed.SingleOrDefault(e => e.pluginId == Id && e.installed);
                if (plugin != null && Cached()) return plugin.enabled ? PluginState.Enabled : PluginState.Disabled;
                if (plugin == null && !Cached() && result.available != null &&
                    result.available.Any(e => e.pluginId == Id && !e.installed))
                    return PluginState.Removed;
            }
            catch (Exception) { }
            return PluginState.Unknown;
        }

        internal static void Register()
        {
            if (Cached() && Read() == PluginState.Enabled) return;
            if (Directory.Exists(Market) && !Installation.Plain(Market))
                throw new IOException("本地插件目录指向其他位置，已停止安装。");
            string[] names = Assembly.GetExecutingAssembly().GetManifestResourceNames()
                .Where(n => n.StartsWith("market/", StringComparison.Ordinal)).ToArray();
            foreach (var name in names)
            {
                string file = Path.Combine(Market, name.Substring(7).Replace('/', '\\'));
                byte[] contents = Runtime.Resource(name);
                if (File.Exists(file))
                {
                    if (!Installation.Plain(file) || !File.ReadAllBytes(file).SequenceEqual(contents))
                        throw new IOException("发现不同版本的本地插件源，未覆盖文件。");
                    continue;
                }
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                using (var stream = File.Open(file, FileMode.CreateNew, FileAccess.Write))
                    stream.Write(contents, 0, contents.Length);
            }
            if (Call("marketplace add \"" + Market + "\" --json") == null ||
                Call("add " + Id + " --json") == null || Read() != PluginState.Enabled)
                throw new IOException("请检查 Codex 插件管理器中 Codex Glance 是否已启用。");
        }

        internal static void Open()
        {
            string url = "codex://plugins/codex-glance?marketplacePath=" + Uri.EscapeDataString(Manifest);
            using (var process = Process.Start(new ProcessStartInfo(url) { UseShellExecute = true })) { }
        }
    }
}

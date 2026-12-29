using System;
using System.Diagnostics;
using System.IO;
using System.IO.MemoryMappedFiles;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using Forms = System.Windows.Forms;

[assembly: AssemblyTitle("Codex Glance")]
[assembly: AssemblyDescription("Codex Glance for Windows")]
[assembly: AssemblyProduct("Codex Glance")]
[assembly: AssemblyVersion("0.3.7.0")]

namespace CodexGlance
{
    internal sealed class Glance : IDisposable
    {
        readonly Application app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        readonly Installation files;
        readonly bool setup;
        const string StateMap = @"Local\IssacWan.CodexGlance.Status";
        MemoryMappedFile current;
        MemoryMappedViewAccessor snapshot;
        View view;
        Forms.NotifyIcon tray;
        Forms.ToolStripMenuItem toggle, info, once;
        Watcher watcher;
        bool enabled, closing;
        string look = "glow";
        Status state = Status.Checking;
        bool native, polling;
        string revision;
        DateTime refreshAt, missingSince;
        System.Windows.Threading.DispatcherTimer pluginTimer;

        Glance(Installation files, bool setup)
        {
            this.files = files;
            this.setup = setup;
        }

        [STAThread]
        static int Main(string[] args)
        {
            try
            {
                var files = Installation.Current();
                string action = args.Length == 0 ? "" : args[0];
                if (action == "--check")
                {
                    string issue = Runtime.Probe();
                    Console.WriteLine(issue == null ? "OK" : "UNAVAILABLE");
                    return issue == null ? 0 : 1;
                }
                if (action == "--status") return StatusReport(files);
                if (action == "--activate-store" || action == "--finish-activation")
                {
                    if (args.Length > 2 || !files.Owned || !files.PluginManaged ||
                        !String.Equals(Runtime.Self, files.Exe, StringComparison.OrdinalIgnoreCase) ||
                        NativePlugin.Read() != PluginState.Enabled) return 15;
                    if (action == "--finish-activation") return args.Length == 1 ? Desktop.FinishActivation() : 2;
                    return Desktop.Activate(args.Length == 2 ? args[1] : "");
                }
                if (action == "--install" && args.Length == 3 && args[1] == "--accept-reopen" &&
                    (args[2] == "glow" || args[2] == "line"))
                {
                    if (files.Owned || Runtime.Probe() != null) return 1;
                    NativePlugin.Register();
                    files.Install(args[2], true);
                    LaunchInstalled(files, true);
                    Console.WriteLine("Installed. Check --status for live state.");
                    return 0;
                }
                if (action != "" && action != "--watch" && action != "--settings") return 2;
                bool installed = String.Equals(Runtime.Self, files.Exe, StringComparison.OrdinalIgnoreCase);
                if (!installed && action != "") return 2;
                if (!installed && files.Owned)
                {
                    // Do not execute an arbitrary file found at the target.
                    if (!File.Exists(files.Exe) || !Installation.Plain(files.Exe) ||
                        !System.Linq.Enumerable.SequenceEqual(File.ReadAllBytes(Runtime.Self), File.ReadAllBytes(files.Exe)))
                        throw new IOException("已有其他版本。请先从开始菜单打开 Codex Glance，卸载旧版本后再安装。");
                    LaunchInstalled(files, false);
                    return 0;
                }
                bool first;
                using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset,
                    @"Local\IssacWan.CodexGlance." + (installed ? "Settings" : "Setup"), out first))
                {
                    if (!first)
                    {
                        if (action != "--watch") signal.Set();
                        return 0;
                    }
                    using (var client = new Glance(files, !installed))
                        return client.Run(action == "--watch", signal,
                            action == "--watch" && args.Length == 2 && args[1] == "--next-exit");
                }
            }
            catch (Exception e)
            {
                if (args.Length == 0 || args[0] == "--settings")
                    MessageBox.Show(e is IOException ? e.Message : "无法启动，请检查安装目录和运行环境。",
                        "Codex Glance", MessageBoxButton.OK, MessageBoxImage.Warning);
                return 1;
            }
        }

        // No status or session identifiers are stored on disk. The shared
        // view disappears when the tray exits, even after an abnormal exit.
        static int StatusReport(Installation files)
        {
            bool installed = files.Owned, active = false;
            string style = "", status = "Stopped", issue = "";
            if (installed)
            {
                files.Read(out active, out style);
                try
                {
                    using (var map = MemoryMappedFile.OpenExisting(StateMap, MemoryMappedFileRights.Read))
                    using (var value = map.CreateViewAccessor(0, 0, MemoryMappedFileAccess.Read))
                    {
                        int index = value.ReadInt32(0);
                        if (Enum.IsDefined(typeof(Status), index)) status = ((Status)index).ToString();
                        if (value.Capacity >= 8)
                        {
                            int lastCode = value.ReadInt32(4);
                            if (lastCode != 0 && Enum.IsDefined(typeof(Status), lastCode))
                                issue = " lastIssue=" + ((Status)lastCode).ToString();
                        }
                    }
                }
                catch (FileNotFoundException) { }
            }
            if (files.PluginManaged) active = NativePlugin.Read() == PluginState.Enabled;
            Console.WriteLine("installed=" + installed + " enabled=" + active + " theme=" + style +
                " native=" + files.PluginManaged +
                " startup=" + (installed && File.Exists(files.Startup)) + " status=" + status + issue);
            return installed ? 0 : 3;
        }

        static void LaunchInstalled(Installation files, bool background)
        {
            using (var process = Process.Start(new ProcessStartInfo(files.Exe, background ? "--watch" : "--settings") {
                UseShellExecute = false, WorkingDirectory = files.Root,
                WindowStyle = background ? ProcessWindowStyle.Hidden : ProcessWindowStyle.Normal
            })) { }
        }

        int Run(bool background, EventWaitHandle signal, bool nextExit)
        {
            if (!setup)
            {
                files.Read(out enabled, out look);
                native = files.PluginManaged || (enabled && NativePlugin.Cached());
                if (native)
                {
                    if (!files.PluginManaged) files.Save(true, look, true);
                    enabled = NativePlugin.Read() == PluginState.Enabled;
                }
                if (background && !native && !enabled) return 0;
                current = MemoryMappedFile.CreateNew(StateMap, 8);
                snapshot = current.CreateViewAccessor(0, 8);
                Tray();
                watcher = new Watcher(files, enabled, look, status =>
                    app.Dispatcher.BeginInvoke(new Action(() => {
                        state = status;
                        if (Watcher.CanArm(state) && state != Status.Existing)
                            snapshot.Write(4, (int)state);
                        else if (state == Status.Inline) snapshot.Write(4, 0);
                        Update();
                        if (!closing && enabled && tray.Visible && Watcher.CanArm(state) && state != Status.Existing)
                            tray.ShowBalloonTip(5500, "Codex Glance · " + View.Label(state),
                                "单击打开设置，可选择在下次完全退出后带 Glance 重开一次。", Forms.ToolTipIcon.Info);
                    })));
                if (nextExit && enabled) watcher.ArmOnce();
                if (native)
                {
                    pluginTimer = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
                    pluginTimer.Tick += (s, e) => RefreshPlugin();
                    pluginTimer.Start();
                }
            }
            if (!background) Settings();
            var registration = ThreadPool.RegisterWaitForSingleObject(signal, (s, timeout) =>
                app.Dispatcher.BeginInvoke(new Action(Settings)), null, -1, false);
            try { return app.Run(); }
            finally { registration.Unregister(null); }
        }

        async void RefreshPlugin()
        {
            if (closing || polling) return;
            polling = true;
            try
            {
                string stamp = NativePlugin.Revision();
                if (stamp == revision && DateTime.UtcNow < refreshAt) return;
                PluginState plugin = await Task.Run(() => NativePlugin.Read());
                if (closing || stamp != NativePlugin.Revision()) return;
                revision = stamp;
                bool active = plugin == PluginState.Enabled;
                refreshAt = DateTime.UtcNow.AddSeconds(plugin == PluginState.Unknown || plugin == PluginState.Removed ? 5 : 120);
                if (enabled != active)
                {
                    enabled = active;
                    watcher.Configure(active, look);
                    Update();
                }
                // A transient cache replacement is not an uninstall. Require
                // two consistent CLI reports and absence of the cached plugin.
                if (plugin == PluginState.Removed)
                {
                    if (missingSince == DateTime.MinValue) missingSince = DateTime.UtcNow;
                    else if ((DateTime.UtcNow - missingSince).TotalSeconds >= 5 && !NativePlugin.Cached())
                    {
                        files.Uninstall(look);
                        Exit();
                    }
                }
                else missingSince = DateTime.MinValue;
            }
            catch (Exception)
            {
                if (!closing)
                {
                    enabled = false;
                    watcher.Configure(false, look);
                    Update();
                    refreshAt = DateTime.UtcNow.AddSeconds(10);
                }
            }
            finally { polling = false; }
        }

        void ManagePlugin()
        {
            try { NativePlugin.Open(); }
            catch (Exception) { Settings(); view.Error("请从 Codex 插件管理器中打开 Codex Glance。"); }
        }

        void Tray()
        {
            var menu = new Forms.ContextMenuStrip();
            info = new Forms.ToolStripMenuItem("Codex Glance") { Enabled = false };
            menu.Items.Add(info);
            menu.Items.Add(new Forms.ToolStripSeparator());
            menu.Items.Add("打开设置", null, (s, e) => Settings());
            once = new Forms.ToolStripMenuItem("完全退出 Codex 后重开一次", null, (s, e) => Once());
            menu.Items.Add(once);
            toggle = new Forms.ToolStripMenuItem("停用自动加载", null, (s, e) => {
                if (native) ManagePlugin(); else Configure(!enabled, look);
            });
            menu.Items.Add(toggle);
            menu.Items.Add(new Forms.ToolStripSeparator());
            menu.Items.Add("退出 Glance", null, (s, e) => Exit());
            tray = new Forms.NotifyIcon {
                Icon = System.Drawing.Icon.ExtractAssociatedIcon(Runtime.Self),
                ContextMenuStrip = menu, Text = "Codex Glance", Visible = !native
            };
            tray.MouseClick += (s, e) => { if (e.Button == Forms.MouseButtons.Left) Settings(); };
            tray.BalloonTipClicked += (s, e) => Settings();
            Update();
        }

        void Once()
        {
            if (state == Status.Armed) watcher.CancelOnce();
            else if (enabled && Watcher.CanArm(state)) watcher.ArmOnce();
            Settings();
        }

        void Settings()
        {
            if (closing) return;
            if (view == null)
            {
                view = new View(setup, look, native);
                view.Window.Closing += (s, e) => {
                    if (closing) return;
                    e.Cancel = true;
                    app.Dispatcher.BeginInvoke(new Action(Dismiss));
                };
                view.Agree = setup ? (Action)Install : Dismiss;
                view.Dismiss = Dismiss;
                view.Theme = style => Configure(enabled, style);
                view.Toggle = () => { if (native) ManagePlugin(); else Configure(!enabled, look); };
                view.Once = Once;
                view.Remove = native ? (Action)ManagePlugin : Remove;
                if (setup) Check();
                else Update();
            }
            view.Window.Show();
            view.Window.Activate();
        }

        async void Check()
        {
            string error = await Task.Run(() => Runtime.Probe());
            if (!closing) view.Checked(error);
        }

        async void Install()
        {
            view.Installing(true);
            try
            {
                await Task.Run(() => NativePlugin.Register());
                if (closing) return;
                files.Install(look, true);
                LaunchInstalled(files, false);
                Exit();
            }
            catch (Exception e) { view.Error(e is IOException ? e.Message : "安装失败，请检查目录和快捷方式权限。"); }
            finally { if (!closing) view.Installing(false); }
        }

        void Configure(bool active, string style)
        {
            try
            {
                if (!setup)
                {
                    if (active) files.Verify();
                    files.Save(active || native, style, native);
                    enabled = active;
                    watcher.Configure(active, style);
                }
                look = style;
                if (view != null)
                {
                    if (!setup) view.Error(null);
                    view.SetLook(look);
                }
                Update();
            }
            catch (Exception)
            {
                Settings();
                view.Error("未能保存设置，请检查安装文件和登录启动项。未覆盖其他快捷方式。");
            }
        }

        void Update()
        {
            if (closing || setup) return;
            snapshot.Write(0, (int)(enabled ? state : Status.Disabled));
            string label = View.Label(enabled ? state : Status.Disabled);
            tray.Text = info.Text = "Codex Glance · " + label;
            // The plugin manager owns normal controls. Keep recovery available
            // in Start, and show the icon only for a pending user action or error.
            tray.Visible = !native || (enabled && (state == Status.Armed ||
                (Watcher.CanArm(state) && state != Status.Existing)));
            toggle.Text = native ? "在 Codex 中管理插件" : enabled ? "停用自动加载" : "启用自动加载";
            once.Visible = enabled && (state == Status.Armed || Watcher.CanArm(state));
            once.Text = state == Status.Armed ? "取消这一次重开" : "完全退出 Codex 后重开一次";
            if (view != null) view.Update(enabled, state);
        }

        void Dismiss()
        {
            if (setup) Exit();
            else view.Window.Hide();
        }

        void Remove()
        {
            if (MessageBox.Show(view.Window,
                "将移除 Glance、设置和它自己的快捷方式。Codex 会保持打开，临时调试端口将在完全退出 Codex 时关闭。",
                "卸载 Codex Glance？", MessageBoxButton.OKCancel, MessageBoxImage.Question,
                MessageBoxResult.Cancel) != MessageBoxResult.OK) return;
            try
            {
                Configure(false, look);
                files.Uninstall(look);
                Exit();
            }
            catch (Exception e)
            {
                view.Error(e is IOException ? e.Message : "未能完成卸载，请检查安装目录权限后再试。");
            }
        }

        void Exit()
        {
            closing = true;
            app.Shutdown();
        }

        public void Dispose()
        {
            closing = true;
            if (pluginTimer != null) pluginTimer.Stop();
            if (tray != null)
            {
                tray.Visible = false;
                tray.ContextMenuStrip.Dispose();
                tray.Icon.Dispose();
                tray.Dispose();
            }
            if (watcher != null) watcher.Dispose();
            if (snapshot != null) snapshot.Dispose();
            if (current != null) current.Dispose();
        }
    }
}

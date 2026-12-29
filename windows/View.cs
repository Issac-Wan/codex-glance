using System;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;

namespace CodexGlance
{
    internal sealed class View
    {
        internal readonly Window Window;
        readonly bool setup;
        readonly bool managed;
        internal string Look { get; private set; }
        internal Action Agree, Toggle, Remove, Dismiss, Once;
        internal Action<string> Theme;

        T At<T>(string name) where T : FrameworkElement { return (T)Window.FindName(name); }
        static Brush Color(string value) { return (Brush)new BrushConverter().ConvertFromString(value); }
        static Visibility Show(bool value) { return value ? Visibility.Visible : Visibility.Collapsed; }
        const string Port = "仅在可信电脑上启用。本机其他进程可能通过 127.0.0.1 临时调试端口控制 Codex。完全退出 Codex 后端口关闭。";

        internal View(bool installing, string look, bool native = false)
        {
            setup = installing;
            managed = native;
            using (var stream = new MemoryStream(Runtime.Resource("interface.xaml")))
                Window = (Window)XamlReader.Load(stream);
            At<Grid>("Header").MouseLeftButtonDown += (s, e) => {
                if (e.ButtonState == MouseButtonState.Pressed) Window.DragMove();
            };
            At<Button>("Close").Click += (s, e) => Dismiss();
            Window.PreviewKeyDown += (s, e) => { if (e.Key == Key.Escape) Dismiss(); };
            At<Button>("Action").Click += (s, e) => Agree();
            At<Button>("Switch").Click += (s, e) => Toggle();
            At<Button>("Once").Click += (s, e) => Once();
            At<Button>("Remove").Click += (s, e) => Remove();
            At<Button>("Glow").Click += (s, e) => Theme("glow");
            At<Button>("Line").Click += (s, e) => Theme("line");
            At<TextBlock>("Notice").Text = Port;
            if (setup)
            {
                At<TextBlock>("Description").Text =
                    "安装到 Codex 本地插件目录，开关由 Codex 管理。Windows 助手将随登录启动，冷启动时可能重开一次 Codex。已打开的会话会保留。";
            }
            else
            {
                At<Button>("Remove").Visibility = Visibility.Visible;
                At<Button>("Switch").Visibility = Visibility.Visible;
                At<TextBlock>("Requirement").Visibility = Visibility.Collapsed;
                At<Button>("Action").Content = "完成";
                At<Button>("Action").IsEnabled = true;
                if (native)
                {
                    At<TextBlock>("Heading").Text = "Codex 插件";
                    At<Button>("Remove").Content = "在 Codex 中管理插件";
                    At<Button>("Remove").Foreground = Color("#8BE0C7");
                    At<Button>("Switch").Visibility = Visibility.Collapsed;
                }
            }
            SetLook(look);
        }

        internal void Installing(bool busy)
        {
            At<Button>("Action").IsEnabled = !busy;
            At<Button>("Action").Content = busy ? "正在安装…" : "安装并启用";
        }

        internal void SetLook(string look)
        {
            Look = look;
            bool glow = look == "glow";
            foreach (var name in new[] {"Glow", "Line"})
            {
                var button = At<Button>(name);
                bool active = (name == "Glow") == glow;
                button.Background = active ? Color("#384350") : Brushes.Transparent;
                button.Foreground = active ? Brushes.White : Color("#AFB7C5");
                System.Windows.Automation.AutomationProperties.SetItemStatus(button, active ? "已选中" : "未选中");
            }
            foreach (var name in new[] {"Hours", "Week"})
            {
                At<Grid>(name + "Ring").Visibility = Show(glow);
                At<Border>(name + "Track").Visibility = Show(!glow);
            }
        }

        internal void Error(string message)
        {
            var box = At<TextBlock>("Problem");
            box.Text = message ?? "";
            box.Visibility = Show(!String.IsNullOrEmpty(message));
        }

        internal void Checked(string error)
        {
            Error(error);
            At<TextBlock>("Requirement").Text = error == null ? "设备已就绪  ·  仅为当前用户安装" : "运行环境需要处理";
            At<Button>("Action").IsEnabled = error == null;
        }

        internal static string Label(Status state)
        {
            switch (state)
            {
                case Status.Waiting: return "等待启动";
                case Status.Existing: return "等待下次启动";
                case Status.Armed: return "已准备重开";
                case Status.Interaction: return "检测到操作";
                case Status.Changed: return "窗口发生变化";
                case Status.Declined: return "应用未退出";
                case Status.RequestUnavailable: return "系统未允许重开";
                case Status.LaunchConflict: return "已有其他实例";
                case Status.ActivationFailed: return "系统启动失败";
                case Status.EarlyExit: return "启动后提前退出";
                case Status.WrongInstance: return "应用身份不匹配";
                case Status.ArgumentsMissing: return "启动参数未生效";
                case Status.LaunchTimeout: return "启动未确认";
                case Status.VerificationPending: return "进程核对未完成";
                case Status.ResponseMissing: return "启动结果未返回";
                case Status.PortFailure: return "未能验证端口";
                case Status.LostConnection: return "已断开";
                case Status.Skipped: return "本次已跳过";
                case Status.Starting: return "正在重开";
                case Status.Connecting: return "正在连接";
                case Status.Window: return "等待窗口";
                case Status.Ready: return "等待输入框";
                case Status.Inline: return "已内嵌";
                case Status.Blocked: return "环境异常";
                case Status.Failed: return "未连接";
                case Status.Paused:
                case Status.Disabled: return "已停用";
                default: return "正在检查";
            }
        }

        internal void Update(bool enabled, Status state)
        {
            if (setup) return;
            At<Border>("Track").Background = Color(enabled ? "#7ADDC2" : "#555F70");
            var dot = At<System.Windows.Shapes.Ellipse>("Knob");
            dot.HorizontalAlignment = enabled ? HorizontalAlignment.Right : HorizontalAlignment.Left;
            dot.Fill = enabled ? Color("#162B26") : Brushes.White;
            var tag = At<TextBlock>("State");
            tag.Text = Label(enabled ? state : Status.Disabled);
            tag.Foreground = Color(!enabled ? "#A8B0BA" :
                (Watcher.CanArm(state) && state != Status.Existing ? "#F7C18F" : "#7BDFC0"));
            string text;
            bool armed = state == Status.Armed;
            var action = At<Button>("Once");
            action.Visibility = Show(enabled && (armed || Watcher.CanArm(state)));
            action.Content = armed ? "取消这一次重开" : "完全退出 Codex 后重开一次";
            switch (state)
            {
                case Status.Inline:
                    text = "已在 Codex 输入框中检测到状态栏。切换主题后，当前窗口也会更新。"; break;
                case Status.Ready:
                    text = "已连接 Codex，打开有输入框的对话后即可显示状态栏。"; break;
                case Status.Window:
                    text = "Codex 正在启动或已收进托盘。再次打开窗口后，Glance 会自动重新连接。"; break;
                case Status.Existing:
                    text = "已保留当前 Codex。需要立即加载时，点击下方按钮，再回到 Codex 按 Ctrl + Q 完全退出。"; break;
                case Status.Armed:
                    text = "准备好后回到 Codex 按 Ctrl + Q 完全退出。Glance 会自动打开 Codex 一次，无需再点图标。30 分钟内有效。"; break;
                case Status.Interaction:
                case Status.Changed:
                case Status.RequestUnavailable:
                case Status.Declined:
                case Status.LaunchConflict:
                    text = "已保留当前窗口。要加载状态栏，点击下方按钮，再回到 Codex 按 Ctrl + Q 完全退出。"; break;
                case Status.Skipped:
                    text = "检测到正在操作、特殊启动参数或多个窗口，已保留当前会话。下次普通冷启动会再检查。"; break;
                case Status.Blocked:
                    text = "请检查 Codex Glance 插件、Microsoft Store 版 Codex 和 Node.js 22.4+。"; break;
                case Status.ActivationFailed:
                    text = "Windows 未能启动已注册的 Codex。若没有窗口，请从原图标打开 Codex。"; break;
                case Status.EarlyExit:
                    text = "Windows 已启动 Codex，但它在连接前退出了。请从原图标打开 Codex。"; break;
                case Status.WrongInstance:
                    text = "未能确认新进程属于本次启动，已停止连接。完全退出 Codex 后临时端口会关闭。"; break;
                case Status.ArgumentsMissing:
                    text = "Windows 已打开 Codex，但没有传入内嵌所需的参数。当前窗口已保留。"; break;
                case Status.LaunchTimeout:
                    text = "Windows 还没有确认启动结果。为避免打开两个窗口，Glance 已停止重试。"; break;
                case Status.VerificationPending:
                case Status.ResponseMissing:
                    text = "应用可能已启动，但助手未能核对启动结果。已保留当前窗口。"; break;
                case Status.Failed:
                case Status.PortFailure:
                case Status.LostConnection:
                    text = "未能验证连接。请完全退出 Codex 以关闭可能打开的调试端口，再正常打开。"; break;
                case Status.Starting:
                case Status.Connecting:
                    text = "正在连接本次启动的 Codex。Glance 不会重复请求重开。"; break;
                default:
                    text = "从原来的入口打开 Codex 即可。Glance 会在登录 Windows 后运行，冷启动时可能自动重开一次 Codex。"; break;
            }
            if (!enabled) text = "已关闭自动加载和登录启动。设置会保留，可随时重新启用。已开启的调试端口会在完全退出 Codex 后关闭。";
            if (!enabled && managed) text = "自动加载已暂停。请在 Codex 的插件管理器里启用 Codex Glance。助手仅等待插件状态变化，完全退出 Codex 后调试端口关闭。";
            At<TextBlock>("Description").Text = text;
        }
    }
}

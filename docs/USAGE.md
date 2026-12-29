# 使用与隐私

[返回首页](../README.md) · [静态预览](images/compact.png) · [开发指南](DEVELOPMENT.md)

## 安装与自动加载

在 Windows 10 / 11 x64 上双击 `CodexGlance-Setup.exe`，或在完整源码目录中双击 `Install.cmd`。选择微光或细轨，点击「安装并启用」。运行需要 Microsoft Store 版 Codex、.NET Framework 4.8 和 Node.js 22.4+。安装器会查找本机 Codex 运行环境中的 Node.js。

程序安装在 `%LOCALAPPDATA%\CodexGlance`。助手随当前用户登录 Windows 启动，不会在登录时主动打开 Codex。安装时已打开的窗口会保留。正常使用无需设置。插件版只在等待手动退出或需要处理连接问题时显示托盘图标。可随时从开始菜单打开 **Codex Glance** 查看状态或切换主题。

Glance 按进程识别普通冷启动，桌面、任务栏、开始菜单和搜索都可以继续使用。它会核对商店应用路径、Windows 会话、启动时间和窗口。在确认是新启动的单个窗口后，通过 Windows 重启管理器请求正常退出并重开一次。若应用拒绝、检测到交互、出现多实例或启动参数无法安全重放，本次会跳过。含提示词、授权回调或文件参数的启动不会重放。若 Codex 在 Glance 启动前就已运行，助手只会尝试恢复自己上次启动的实例。

从 0.3.0 起，通过 Codex 插件管理器管理 **Codex Glance**。程序读取本机 CLI 对 `codex-glance@glance-local` 的用户级状态，按该开关控制所有窗口。停用后会移除内嵌界面、暂停自动接入，后台助手保留以响应重新启用。完全退出 Codex 才会关闭临时调试端口。卸载后，助手会在两次确认插件不再安装且缓存已移除时清理自己的启动项和运行文件。保留本地插件源 `%LOCALAPPDATA%\CodexGlanceMarket`。如果已退出助手或插件状态不可用，清理会推迟。

如需手动恢复，在开始菜单打开 **Codex Glance**，选择「完全退出 Codex 后重开一次」。看到「已准备重开」再回到 Codex 按 **Ctrl + Q**，不要另点图标。该选项在 30 分钟内有效，仅保存在内存里，可随时取消。它不主动退出当前会话。每次新的普通冷启动仍可能需要重开，无法保证只在首次安装时重开。

Windows 助手 0.3.7 沿用 0.3.0 的插件清单。重开通过 [Windows 应用激活接口](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nf-shobjidl_core-iapplicationactivationmanager-activateapplication)完成。助手将这次启动的进程号和创建时间保存在当前用户的[临时注册表项](https://learn.microsoft.com/dotnet/api/Microsoft.Win32.RegistryOptions)中。助手重新启动或首次连接中断时，会核对同一进程、应用身份、参数和临时端口归属，匹配才尝试恢复连接。该记录不含端口、会话 ID 或对话内容，注销 Windows 后失效。

命令输出中的 `lastIssue` 是最近一次连接问题的名称，例如 `EarlyExit` 表示新进程提前退出，`ArgumentsMissing` 表示新进程没有收到必要参数。它仅保留在内存中，连接到输入框或退出助手后会清除。

设置页显示「等待下次启动」表示已保留当前实例。`Armed` 表示正等用户主动完全退出。`Ready` 表示已连接，请进入对话。`Inline` 表示检测到了挂载的状态栏。可通过 PowerShell 只读查询当前状态。

```powershell
& "$env:LOCALAPPDATA\CodexGlance\CodexGlance.exe" --status | Out-String
```

## 仅使用便携版

双击解压目录中的 `Start-Glance.cmd`。按 **1** 启用微光，按 **2** 启用细轨，按 **P** 只打开示例页，按 **Q** 退出。

便携版只为这次启动的 Codex 加载底栏，不注册登录启动项，也不接管已开放的其他调试端口。只使用便携版时，从原快捷方式启动不会加载 Glance。

完全退出 Codex 后，临时调试端口随应用关闭，辅助进程会在检测到退出后结束。若启动过程中断或报错，也请完全退出 Codex，以确保端口关闭。移除便携版只需在退出后删除解压目录。

## 本机数据与调试端口

- 启动器使用只读 Windows 命令定位 Microsoft Store 包，检查程序状态和本机端口的进程归属。它只连接本次启动的 Codex，目标限定在本机回环地址和 Codex 的应用页面。
- [Electron 的调试端口](https://www.electronjs.org/docs/latest/api/command-line-switches#--remote-debugging-portport)能让调试客户端访问页面。本机其他进程也可能利用这一能力。请勿在不可信设备上开启，勿将端口转发到网络。[Chromium 调试端口的安全背景](https://developer.chrome.com/blog/remote-debugging-port)
- Glance 从当前可见输入框识别会话，按完整 ID 匹配 `%CODEX_HOME%\sessions` 中的用量事件。未设置时使用 `%USERPROFILE%\.codex\sessions`。这些文件可能包含对话内容，Glance 在内存中提取计量字段，不向外部服务发送会话数据。
- 额度优先使用当前客户端已有的有效读数，必要时回退至当前会话的本地记录。遇到账户切换导致的歧义时，Glance 会暂时隐藏额度。读数超过十分钟或已到重置时间时，原数字会显示为 `—`。
- 预览页完全使用示例数据。无需 Node.js、调试端口或 Codex 账号。运行时没有第三方 npm 依赖。

## 常见问题

**状态栏没有出现**

请确认使用 Microsoft Store 版的 Codex Desktop。安装版请先在 Codex 的插件管理器中确认 Glance 已启用，再从开始菜单查看 Glance 连接状态。便携版请从 Glance 启动。在源码目录运行以下只读检查，确认版本、文件和 Codex 运行状态。

```powershell
node scripts/start.mjs --check
```

尝试加宽窗口，打开带输入框的对话。若其他扩展已占用同一位置，Glance 会主动让位。Codex 更新也可能改变输入框结构，此时请在 [Issues](https://github.com/Issac-Wan/codex-glance/issues) 报告版本、主题与脱敏后的界面截图。请勿上传会话文件、账号凭证或完整日志。

**缓存读数为什么是横线**

当前输入为空、压缩后尚无新请求、缺少缓存计数或计数不一致时，Glance 无法确认比例。明确记录了零命中时才显示 `0.0%`。缓存命中率按 token 数计算，与请求命中次数或账单折扣不同。

**为什么只显示一个周期**

部分账户或模型只提供一个额度窗口。Glance 按周期长度识别 5 小时和每周额度，缺失的周期不会补成 100%。窗口较窄时可悬停额度图标查看详细信息。

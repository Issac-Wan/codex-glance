<div align="center">

# Codex Glance

**在 Codex 输入框里，一眼看清上下文、缓存、速度和剩余额度。**

Windows 10 / 11 x64 · Codex Desktop · Node.js 22.4+ · [MIT](LICENSE)

[快速开始](#快速开始)　·　[使用与隐私](docs/USAGE.md)　·　[静态预览](docs/images/compact.png)　·　[开发指南](docs/DEVELOPMENT.md)

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/cache.png">
  <img src="docs/images/demo.gif" width="860" alt="Codex Glance 微光主题，依次展开缓存命中率、生成速度、5 小时和每周额度、上下文详情">
</picture>

<sub>使用示例数据在模拟输入框中录制。悬停查看详情，移开鼠标或按 Esc 收起。</sub>

</div>

## 快速开始

**Codex 本地插件 + Windows 辅助程序。** 在 Codex 插件管理器中启停 Glance，状态栏显示在输入框里。安装后可直接使用默认主题。无需替换图标，也无需运行 `npm install`。

1. 准备 Microsoft Store 版 Codex。安装器会查找 Node.js 22.4+，包括 Codex 本机运行环境中的版本。找不到时请先安装 [Node.js](https://nodejs.org/)。
2. 双击 `CodexGlance-Setup.exe`。如果下载的是源码 ZIP，请完整解压后双击 `Install.cmd`。选好[微光](docs/images/glance.png)或[细轨](docs/images/line.png)，点击 **安装并启用**。
3. 从原来的入口打开 Codex 即可。若安装前已打开 Codex，当前窗口会保留。想立即加载时，可在 Glance 里点击 **完全退出 Codex 后重开一次**。看到「已准备重开」后，在 30 分钟内回到 Codex 按 **Ctrl + Q** 完全退出，等待自动重开。

Glance 已经连过的 Codex 窗口，在助手重新启动时会自动恢复连接。恢复过程中不会关闭 Codex。状态栏位于输入框中的权限和模型之间。

**管理**　在 Codex 插件列表里找到 **Codex Glance**，可启用、停用或卸载。插件来自本机的 `glance-local` 源。需要切换主题或查看连接状态时，从 Windows 开始菜单打开 **Codex Glance**。插件版平时不显示托盘图标，等待手动退出或连接异常时才会出现。安装程序使用桌面端自带的 Codex CLI 注册插件。仅复制插件清单不会安装 Windows 辅助程序。

> [!IMPORTANT]
> 启用后，Glance 在当前用户登录 Windows 时自动运行。检测到普通冷启动时，可能请求 Codex 正常退出并重开一次。已运行的实例、无法确认的启动和含操作参数的链接会跳过。Glance 使用只监听 `127.0.0.1` 的临时 DevTools 端口，本机其他进程可能借此控制 Codex。仅在可信电脑上启用。[适用范围、隐私与退出方式](docs/USAGE.md)

只想试用一次？保留了原来的 `Start-Glance.cmd`。也可以直接打开 `docs/preview.html`，离线查看两套主题的示例数据。

## 读懂状态栏

| 指标 | 含义 |
| --- | --- |
| [上下文](docs/images/context.png) | 最近一次输入占有效上下文窗口的比例，浮窗展示估算分布和压缩次数。 |
| [缓存命中率](docs/images/cache.png) | 同一次请求的缓存输入量 ÷ 总输入量，保留一位小数。无有效读数时显示 `—`。 |
| [速度](docs/images/speed.png) | 本轮输出 token 数 ÷ 本轮耗时，含工具等待时间。折线最多保留最近 12 轮读数。 |
| [5 小时与每周额度](docs/images/glance.png) | 时钟和日历分别表示两个周期的**剩余**比例。悬停查看各自的重置时间。 |

窗口变窄时，Glance 会先收起装饰和部分读数，为模型、麦克风和停止按钮留出空间。额度以客户端提供的周期为准。

Glance 不修改 Codex 应用文件、原快捷方式或协议关联。完全退出 Codex 后，临时调试端口随应用关闭。

---

部分实现改编自 [Codex Capsule](https://github.com/mahorinpa/codex-capsule/tree/v0.4.3) 和 [agy-capsule](https://github.com/Lumidarin/agy-capsule)。感谢原作者，详见[第三方许可](THIRD-PARTY-NOTICES.txt)。

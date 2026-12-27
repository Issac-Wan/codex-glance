<div align="center">

# Codex Glance

**在 Codex 输入框里，一眼看清上下文、缓存、速度和剩余额度。**

Windows 10 / 11 · Codex Desktop · Node.js 22.4+ · [MIT](LICENSE)

[下载 ZIP](https://github.com/Issac-Wan/codex-glance/archive/refs/heads/main.zip)　·　[快速开始](#快速开始)　·　[静态预览](docs/images/compact.png)　·　[开发指南](docs/DEVELOPMENT.md)

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/cache.png">
  <img src="docs/images/demo.gif" width="860" alt="Codex Glance 微光主题，依次展开缓存命中率、生成速度、5 小时和每周额度、上下文详情">
</picture>

<sub>使用示例数据在模拟输入框中录制。鼠标悬停查看详情，单击固定，按 Esc 收起。</sub>

</div>

## 快速开始

Glance 是独立运行的社区扩展，无需安装其他插件或运行 `npm install`。

1. 准备 Microsoft Store 版 Codex 和 [Node.js](https://nodejs.org/) 22.4 或更高版本，下载并完整解压上方 ZIP。
2. 完全退出 Codex，包括系统托盘中的实例。双击 `Start-Glance.cmd`。
3. 按 **1** 使用[微光](docs/images/glance.png)，或按 **2** 使用[细轨](docs/images/line.png)。进入对话后，状态栏会出现在权限和模型之间。

只想试试手感？按 **P** 或直接打开 `docs/preview.html`，即可离线切换主题和深浅色。

> [!IMPORTANT]
> Glance 会为本次 Codex 会话开启仅监听 `127.0.0.1` 的临时 DevTools 端口。本机其他进程可能借此控制该窗口，请仅在可信设备上使用。[了解风险与退出方式](docs/USAGE.md)

## 读懂状态栏

| 指标 | 含义 |
| --- | --- |
| [上下文](docs/images/context.png) | 最近一次输入占有效上下文窗口的比例，浮窗展示估算分布和压缩次数。 |
| [缓存命中率](docs/images/cache.png) | 同一次请求的缓存输入量 ÷ 总输入量，保留一位小数。无有效读数时显示 `—`。 |
| [速度](docs/images/speed.png) | 本轮输出 token 数 ÷ 本轮耗时，含工具等待时间。折线最多保留最近 12 轮读数。 |
| [5 小时与每周额度](docs/images/glance.png) | 时钟和日历分别表示两个周期的**剩余**比例。悬停查看各自的重置时间。 |

窗口变窄时，Glance 会先收起装饰和部分读数，为模型、麦克风和停止按钮留出空间。额度以客户端提供的周期为准。

完全退出 Codex 即可结束本次运行。下次从原快捷方式启动即可恢复原界面。Glance 不修改应用文件，不注册开机任务。

---

部分实现改编自 [Codex Capsule](https://github.com/mahorinpa/codex-capsule/tree/v0.4.3) 和 [agy-capsule](https://github.com/Lumidarin/agy-capsule)。感谢原作者，详见[第三方许可](THIRD-PARTY-NOTICES.txt)。

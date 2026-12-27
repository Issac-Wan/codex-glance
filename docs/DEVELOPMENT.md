# 开发指南

[返回首页](../README.md) · [使用与隐私](USAGE.md)

运行已打包的扩展无需下载 npm 依赖。开发时请使用 Node.js 22.4+ 和本机 Chrome。也可以用 `CHROME_PATH` 指定 Chromium 可执行文件。

```powershell
npm ci
npm run build
npm run check
```

| 文件 | 职责 |
| --- | --- |
| `src/usage.mjs`、`reader.mjs`、`limits.mjs` | 按对话增量读取计量事件，合并重复记录并识别额度周期 |
| `src/metrics.mjs`、`trend.mjs` | 计算缓存比例、上下文用量、速度和趋势 |
| `src/glance.html`、`glance.css`、`renderer.mjs` | 两套主题、浮窗、键盘操作和宽度适配 |
| `src/composer.mjs`、`desktop.mjs` | 识别输入框，检查页面来源，挂载和清理界面 |
| `scripts/start.mjs`、`helper.mjs` | 核验 Windows 应用和本次启动的本机端口，管理辅助进程 |

修改源码后用 `npm run build` 重新生成 `dist/glance.js` 和 `docs/preview.html`，请勿直接修改这两个文件。提交前运行 `npm run check`。它会检查构建产物的一致性，运行合成记录测试，并用无头 Chromium 验证交互、窄窗口、会话切换与模拟桌面接入。

测试使用隔离的模拟输入框和通信通道，不读取个人会话，不启动真实 Codex。要验证桌面版本，还需按[使用指南](USAGE.md)在可信设备上手动启动，核对实际会话的上下文、缓存、两种额度和退出行为。

## 更新预览

```powershell
npm run screenshots
npm run demo
```

这两个命令分别生成高分辨率静态图和 README 动图，使用 `demo/template.html` 中的示例数据。录制时请保持示例数据与真实账户信息分离。

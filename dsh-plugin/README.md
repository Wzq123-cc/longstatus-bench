# dsh-longstatus-monitor

LongStatus 下载任务监视插件（DSH host plugin）。**自包含**：插件本身提供真实下载执行、agent 工具、状态接口和浮窗/全屏面板，不再依赖外部 `live_demo.py` 或本地服务。

- **agent 工具**：`longstatus_start_download`、`longstatus_check_download`、`longstatus_wait_download`、`longstatus_check_all`、`longstatus_wait_any`、`longstatus_cancel_download`
- **真实下载**：HTTP/HTTPS、重定向、自动重试、停滞检测、请求超时、可选 SHA-256 校验、取消；逐文件字节进度、速度、预计剩余、尝试次数
- **界面**：右下角「任务监视」浮窗；点开是当前下载摘要（已完成 x/y、当前任务进度、总预计剩余、异常数、进行中的小任务）；「全部任务」打开全屏面板（全部任务、事件时间线、保存路径、校验结果）
- **主动汇报**：工具返回 `newEvents` 与 `needsUserUpdate`，系统提示词要求 agent 在出现 HTTP 错误/重试/停滞/连接中断/校验失败/最终失败时主动告诉用户
- 工具还会引导 agent：涉及下载时优先用这些工具，而不是 shell `curl/wget` 长时间阻塞

## 使用

1. 在 DSH 图形界面安装：左侧「插件」→ 右上「添加插件」→ 输入本地目录路径：

   ```text
   C:\DSH\longstatus-bench\dsh-plugin
   ```

   点「安装」→「立即启用」。DSH 的 desktop profile 由 Electron 管理，不能用 `dsh plugin --profile desktop add ...`（CLI 会拒绝）。

2. **重启 DSH 应用**：桌面壳在启动时收集 `webserver/index-inject`，首次安装或更新 host 插件代码后需要重启（退出并重新打开 DeepSeek Harness）；不需要重装插件。

3. 让 agent 下载文件，例如：

   > 把 https://example.com/data.tar.gz 和 https://example.com/weights.bin 并发下载到 D:\datasets，并用 longstatus 监控进度，失败或重试时告诉我。

   agent 调用 `longstatus_start_download` 启动任务、`longstatus_wait_download` / `longstatus_wait_any` 等待进度或事件；你能在右下角看到实时进度。

无需启动 `live_demo.py`、不需要额外端口或外部进程。

## 当前状态

- 版本 `0.2.0`：插件已在本机 `desktop` profile 以本地 link 方式安装并启用（`~/.dsh/profiles/desktop/package.json` 依赖 + `dsh.profile.bundles` + `cordis.yml` 条目）。
- Node 测试：`cd dsh-plugin && node --test test/*.test.mjs` 覆盖下载管理（重试/停滞/校验/失败/取消/增量事件）和插件注册（工具、路由、系统提示词、注入）。
- 浏览器 e2e：用 mock DSH 页面 + 真实本地 HTTP 服务验证过浮窗卡片、全屏面板、进度/事件/完成状态（见 `preview.png`、`preview-modal.png`）。
- **已在真实 DSH 进程内验证 v0.2.0**：通过插件页关闭/重新启用触发 HMR 重载新 host 代码并刷新页面加载新 widget；6 个 `longstatus_*` 工具随后出现在 agent 工具列表中并被实际调用：启动 3 个 1MB 真实下载（其一首次 503 自动重试、其一停滞 0.5s 后恢复），工具返回 2/3→3/3 进度与新事件；三个文件 SHA-256 全部校验通过（`a.bin` 通过期望校验）；浮窗显示 `任务监视 · 3/3` 与「全部下载任务完成」，全屏面板列出 3 个任务、保存路径和事件时间线（http_error → retry → stall → resumed → success）。
- 更新流程：修改 host 代码后重启 DSH，或在插件页关闭再启用插件让 HMR 重新加载 host；随后刷新 DSH 页面加载新的 widget 注入脚本。旧版代理 `live_demo.py` 的逻辑已移除。

## 已知限制 / 后续

- 任务状态保存在 DSH host 内存：**页面刷新不影响任务**，但 DSH 进程重启会终止进行中的下载（已完成历史也不持久化）；后续可加历史持久化、断点续传。
- 插件按 host 全局共享任务列表（所有会话可见）；后续可按 session 过滤。
- 只支持简单 GET 下载；不支持自定义 headers/cookies/代理/鉴权；默认保存到 `~/.dsh/longstatus/downloads/<文件名>`。
- ETA 按当前速率估算；速率未知/停滞时显示「—/等待恢复」。
- 没有发布到 DSH 插件市场；界面只有中文；未做 Windows 以外平台的实机验证。

## 文件

- `lib/downloads.js`：下载管理（DownloadJob / DownloadManager）
- `lib/tools.js`：6 个 agent 工具与文本输出
- `lib/index.js`：插件入口：路由、工具/系统提示词注册、widget 注入
- `lib/widget.js`：原生 JS 浮窗 + 全屏面板（无构建步骤）
- `test/downloads.test.mjs`、`test/plugin.test.mjs`：Node 测试

## 开发测试

```bash
cd dsh-plugin
node --test test/*.test.mjs
```

# dsh-longstatus-monitor

把 LongStatus 实时任务监视面板嵌入 DSH Web 界面右下角的浮窗插件（host 插件，无构建依赖）。

它本身不运行任务：先把本地实时服务跑起来，插件通过 `webServer` 注册两条同源路由：

- `/dsh-longstatus/widget.js`：注入到 DSH 页面的原生 JS 浮窗
- `/dsh-longstatus/state`：服务端代理到 `http://127.0.0.1:8765/api/state`

浮窗显示：已完成 x/6 子任务、当前子任务与进度、总任务预计剩余、异常事件数；点「完整面板」会在新标签页打开完整的实时仪表盘。

## 使用

1. 启动实时服务（真实并发下载 + 真实步骤计数）：

   ```bash
   py scripts/live_demo.py --port 8765
   ```

   完整面板地址：<http://127.0.0.1:8765/>

2. 安装到 DSH profile（本地 link 方式；按你实际使用的 profile 选择 `desktop` 或 `web`）：

   ```bash
   dsh plugin --profile desktop add link:C:\DSH\longstatus-bench\dsh-plugin
   ```

3. 重启/重载 DSH 后，页面右下角会出现「任务监视」按钮。若没有出现，确认 profile 的 `cordis.yml` 里已包含 `dsh-longstatus-monitor`，并查看 DSH 日志。

环境变量 `LONGSTATUS_LIVE_URL` 可以覆盖代理目标（默认 `http://127.0.0.1:8765`）。

## 状态与限制

- 已完成独立冒烟验证：mock Cordis context 注册路由/注入脚本，以及在模拟 DSH 页面里由 `widget.js` 拉取真实 `live_demo.py` 状态并渲染；截图见 `preview.png`。
- **尚未自动安装进/重启你正在使用的 DSH**（避免打断当前会话），所以真实 DSH 进程内的显示效果需要你按上面步骤安装后验证。
- 实时服务未启动时，浮窗会提示未连接，不影响 DSH 本身。

## 文件

- `package.json`、`cordis.patch.yml`：DSH host 插件清单与 bundle 挂载声明
- `lib/index.js`：注册路由、注入 widget 脚本（`tapIndex` + `webserver/index-inject`，参考 `dsh-whale-widget` 的 host 模式）
- `lib/widget.js`：浮窗界面（原生 JS，无构建步骤）

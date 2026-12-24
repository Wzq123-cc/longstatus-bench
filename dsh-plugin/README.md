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

2. 在 DSH 图形界面安装（推荐）：左侧「插件」→ 右上「添加插件」→ 输入本地目录路径：

   ```text
   C:\DSH\longstatus-bench\dsh-plugin
   ```

   点「安装」→「立即启用」。DSH 的 desktop profile 由 Electron 管理，**不能用 `dsh plugin --profile desktop add ...`**（CLI 会拒绝）。

3. **重启 DSH 应用**后生效：桌面壳只在启动时收集注入脚本，因此首次安装需要重启（或退出后重新打开 DeepSeek Harness）；不需要重装插件。重启后页面右下角会出现「任务监视」按钮。若没有出现，确认 profile 的 `cordis.yml` 里已包含 `dsh-longstatus-monitor`。

环境变量 `LONGSTATUS_LIVE_URL` 可以覆盖代理目标（默认 `http://127.0.0.1:8765`）。

## 状态与限制

- **已安装并启用**到本机 `desktop` profile：`~/.dsh/profiles/desktop/package.json` 中已加入 `link:C:/DSH/longstatus-bench/dsh-plugin`，`dsh.profile.bundles` 已选中，`cordis.yml` 已生成条目；宿主机路由 `/dsh-longstatus/widget.js`、`/dsh-longstatus/state` 均已验证返回 200。
- 当前 DSH 进程中已通过 DevTools Console 手动加载 `/dsh-longstatus/widget.js` 验证：浮窗出现、可展开，从 `/dsh-longstatus/state` 拉到真实实时任务状态并显示 6/6 完成（截图见 `preview.png` 是独立页面版本）。
- **重启 DSH 后自动加载已验证**：重启后右下角自动出现「任务监视」浮窗；重新启动 `live_demo.py` 后点开浮窗，看到实时任务 `1/6 → 6/6`、当前子任务/预计剩余，最终显示 `6/6 全部子任务完成` 与 `用时 27.7s · 异常 3`。
- **注意**：`live_demo.py` 是独立进程，DSH 重启后需要重新运行 `py scripts/live_demo.py --port 8765`；实时服务未启动时，浮窗显示「未连接实时后端」，不影响 DSH 本身。

## 文件

- `package.json`、`cordis.patch.yml`：DSH host 插件清单与 bundle 挂载声明
- `lib/index.js`：注册路由、注入 widget 脚本（`tapIndex` + `webserver/index-inject`，参考 `dsh-whale-widget` 的 host 模式）
- `lib/widget.js`：浮窗界面（原生 JS，无构建步骤）

# 发布 dsh-longstatus-monitor 到 npm

## 包信息

| 项 | 值 |
|---|---|
| npm 包名 | `dsh-longstatus-monitor`（未加 scope，公开发布） |
| 版本 | `0.10.0`（当前功能更新；`0.9.0` 为首次发布） |
| 许可证 | MIT（仓库与插件目录都有 `LICENSE`） |
| 源码 / issue | https://github.com/Wzq123-cc/longstatus-bench |
| 包内文件 | `lib/`、`cordis.patch.yml`、`README.md`、`test/`，以及 npm 自动带上的 `package.json`、`LICENSE` |

`package.json` 已补 `repository`、`homepage`、`bugs`、`publishConfig.access=public`；`cordis.patch.yml` 是 DSH 组合包安装所需的 patch 入口，`dsh.bundle.patch` 指向它。

## 需要你本人执行的步骤

> 登录/注册 npm 账号、验证码只能你自己操作；不要把 npm token 或验证码贴进聊天。

```powershell
cd C:\DSH\longstatus-bench\dsh-plugin

# 1. 登录或注册（首次运行会引导注册；已有账号就输入用户名/密码/邮箱）
npm adduser

# 2. 确认当前登录账号
npm whoami

# 3. 发布（包名未加 scope，默认就是 public；发布时如启用了 2FA 会要求输入一次性验证码）
npm publish
```

发布前可先看一眼将要上传的内容和体积（不需要登录）：

```powershell
npm pack --dry-run
```

## 发布后验证（可以和我一起做）

```powershell
npm view dsh-longstatus-monitor version
npm view dsh-longstatus-monitor dist.tarball
```

然后在 DSH 的「插件」→「添加插件」里输入：

```text
dsh-longstatus-monitor@0.10.0
```

安装 → 立即启用 → 刷新 DSH 页面，右下角应出现「任务监视」浮窗。

## 后续发新版本

1. 修改代码 / README。
2. 在 `dsh-plugin/package.json` 提升 `version`（例如 `0.10.0` → `0.10.1`）。
3. `cd dsh-plugin && npm test` 和 `npm pack --dry-run`。
4. 提交并推送仓库：`git add -A && git commit -m "..." && git push`。
5. `npm publish`（已登录状态下无需再 adduser）。

## 常见问题

- `ENEEDAUTH` / `need auth`：还没登录，执行 `npm adduser`（或 `npm login`）。
- `EOTP`：账号开了 2FA，按提示输入验证码，或用 `npm publish --otp=<验证码>`。
- `E403` 且提示包名已存在：说明发布前名字被别人占了；此时改 `package.json` 的 `name` 后重新发布。
- 新包首次发布后 registry 里可能出现临时占位版本 `0.0.0-stage`（`stub: true`，描述为 Temporary package placeholder for staged publishing），这是 npm staged publishing 的正常占位；等处理完成后 `dist-tags.latest` 会指向正式版本（本包首次为 `0.9.0`，当前为 `0.10.0`）。
- `E409 Cannot publish over previously staged version "0.9.0"`：说明该版本已经发布过；npm 不允许覆盖同一版本号，要发新内容请先提升 `package.json` 的 `version`，不要重复执行同一个版本的 `npm publish`。
- 发布成功后会打印 `+ dsh-longstatus-monitor@0.9.0`，随后出现该包名即可（首次发布后 registry 元数据可能延迟几十秒到几分钟才可查）。
- 公司网络/代理导致超时：确认能访问 `https://registry.npmjs.org/`，必要时设置 `npm config set proxy` / `https_proxy` 后重试。
- 发布成功后短时间内 `npm view` 可能仍显示旧缓存或 404，等几十秒再试。

## 这次没有做 / 暂不覆盖

- 本包已发布到 npm，可在 DSH「插件」→「添加插件」输入 `dsh-longstatus-monitor` 安装；是否进入官方插件市场的精选/推荐位，以 DSH 实际展示为准。
- 没有替你注册 npm 账号或执行 `0.10.0` 的发布；需要登录 npm 后执行 `cd dsh-plugin && npm publish`。

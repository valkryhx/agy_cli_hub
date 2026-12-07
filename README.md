# agy_cli_hub

为 **Google Antigravity CLI (`agy`)** 打造的零依赖双行彩色 HUD 状态栏（`statusLine`），灵感源自 `claude-code-statusline` / `claude-hud`。

采用双行 **Swiss-Grid 垂直列对齐** 与低眩光 TrueColor 配色，实时展示工作区目录、Git 分支与改动统计、模型与思考强度、上下文进度条、单次 `cache / in / out` Token 明细、缓存命中率 `hit`，以及配额窗口与重置倒计时。

## 渲染效果预览

![agy_cli_hub 实机状态栏效果](show.png)

**完整会话（带套餐与配额窗口）**：

```text
agy_cli_hub  main clean  │  Gemini 4 Hydrogen · High                  │  █████░░░░░░░ 44%  444k/1M
Pro                      │  cache 160.9k  in 3.5k  out 420 · hit 99%  │  █░░░░ 11% 4h2m · █░░░░ 19% 6d5h
```

**日常会话（含 Git 改动统计与 `cold` 缓存状态）**：

```text
agy_cli_hub/src  feat/ux +18/-4 ?1  │  gemini-4-hydrogen · High  │  ███░░░░░░░░░ 29%  114.9k/400k
cache 90k  in 10k  out 890          │  hit 90% cold
```

> 窄终端下会自动关闭对齐补白并按优先级收敛次要信息，避免折行；当 `agy` 返回 `ai_credits` 时还会在套餐旁显示 `Credits <数量>`。

---

## 核心特性

- **零第三方依赖**：纯 Node.js（`statusline.cjs`）实现，无需 `npm install`，冷/热启动约 `50ms`（远低于 `agy` 的 5 秒 `statusLine` 超时限制）。
- **双行网格对齐**：自动对齐两行 `│` 分隔柱，并省略 `5h` / `7d` 冗余前缀，让第 1 行上下文条与第 2 行配额条头部对齐。
- **零子进程直读 Git 分支 + 5 秒缓存**：
  - 从 `cwd` 向上直读 `.git/HEAD` 解析分支名或短 commit hash（兼容 `.git` 文件 `gitdir:` 指针）。
  - 变更行数（`+added/-deleted`）与未跟踪文件数（`?untracked`）带 **5 秒 TTL 缓存**与 **250ms 超时保护**，大仓库不卡顿；干净工作树显示 `clean`，非 Git 目录显示 `no git`。
- **Token 遥测与缓存健康度**：
  - 解析 `current_usage` 展示 `cache / in / out` 三组三层字重对比配色。
  - 读取 `prompt_cache.hit_ratio`（缺失时自动按 `cache_read / (cache_read + in)` 推算）渲染 `hit XX%`（`>=95%` 绿、`80~94%` 琥珀、`<80%` 红），缓存过期时标记 `cold`。
- **双色系进度条**：
  - 上下文条默认使用温和冰蓝 `sky` 渐变，到达 `60%` / `80%` 自动切换暖琥珀 / 珊瑚红预警。
  - 配额条独立采用低眩光鼠尾草玉绿与中性石板灰轨道，与上下文条形成明确区分。
- **全字体兼容与安全兜底**：仅使用 `·`、`│`、`█`、`░` 四个基础字符，避免 Windows 默认终端字体缺字；空输入或非法 JSON 均以退出码 `0` 静默降级。

---

## 前置要求

1. 已安装 **Antigravity CLI (`agy`)**
2. 已安装 **Node.js**（终端可执行 `node -v`）
3. 可选：已安装 **Git**（用于统计 `+added/-deleted ?untracked`；未安装或非 Git 目录也能正常运行）

---

## 快速安装

### 方式一：使用安装脚本（推荐）

#### Windows（PowerShell）

```powershell
git clone https://github.com/valkryhx/agy_cli_hub.git
cd agy_cli_hub
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

#### macOS / Linux / Windows Git Bash

```bash
git clone https://github.com/valkryhx/agy_cli_hub.git
cd agy_cli_hub
bash ./install.sh
```

安装脚本会自动完成以下操作：
1. 将 `statusline.cjs` 复制到 `~/.gemini/antigravity-cli/statusline.cjs`（Windows 为 `%USERPROFILE%\.gemini\antigravity-cli\statusline.cjs`）。
2. 自动备份原 `settings.json` 为 `settings.json.bak`。
3. 在保留所有原有配置项的前提下，安全合并写入 `statusLine` 配置对象。

> **关于安装脚本的可选参数**：
> - `--target-dir <路径>` / `-TargetDir <路径>`：自定义安装与配置目录（默认 `~/.gemini/antigravity-cli`）。
> - `--full-access` / `-FullAccess`：**仅当你明确希望开启全自动免确认权限时使用**，会一并写入 `agentMode: "accept-edits"`、`toolPermission: "always-proceed"` 等放行配置；普通安装请勿添加此参数。

---

### 方式二：手动配置 `settings.json`

如果你只想单独使用 `statusline.cjs`，将脚本放到任意目录（例如 `~/.gemini/antigravity-cli/statusline.cjs`），然后编辑 `~/.gemini/antigravity-cli/settings.json`，合并加入 `statusLine` 对象（注意 `statusLine` 必须是 JSON 对象，且在 Windows 下路径建议使用正斜杠 `/`）：

```json
{
  "statusLine": {
    "type": "command",
    "enabled": true,
    "stack_with_default": false,
    "command": "node C:/Users/<你的用户名>/.gemini/antigravity-cli/statusline.cjs"
  }
}
```

macOS / Linux 可写为绝对路径，例如：

```json
{
  "statusLine": {
    "type": "command",
    "enabled": true,
    "stack_with_default": false,
    "command": "node /Users/<你的用户名>/.gemini/antigravity-cli/statusline.cjs"
  }
}
```

---

## 启用与验证

### 1. 让 `agy` 立即生效

外部修改 `settings.json` 不会自动热加载到已打开的会话，请在 `agy` 中执行任意一种操作：
- 在当前 `agy` 对话框输入 `/statusline enable`
- 或退出后重新启动 `agy`（可用 `agy --resume` 回到原会话）

### 2. 本地模拟测试

你可以在终端直接管道输入一段 JSON 验证渲染效果（bash / Git Bash）：

```bash
echo '{"cwd":"'"$PWD"'","model":{"display_name":"Gemini 4 Hydrogen (High)"},"account":{"plan_tier":"Pro"},"context_window":{"context_window_size":1000000,"total_input_tokens":444000,"total_output_tokens":420,"current_usage":{"input_tokens":1200,"cache_creation_input_tokens":2300,"cache_read_input_tokens":160900}},"prompt_cache":{"hit_ratio":0.986,"warm":true},"quota":{"gemini-5h":{"used_percentage":11,"reset_in":"4h2m"},"gemini-weekly":{"used_percentage":19,"reset_in":"6d5h"}}}' \
  | node ~/.gemini/antigravity-cli/statusline.cjs
```

Windows PowerShell 测试（通过标准输入传入 JSON 文件或字符串）：

```powershell
'{"cwd":"D:/git_codes/agy_cli_hub","model":{"display_name":"Gemini 4 Hydrogen (High)"},"context_window":{"context_window_size":400000,"total_input_tokens":114883}}' | node "$HOME\.gemini\antigravity-cli\statusline.cjs"
```

---

## 可选环境变量配置

| 环境变量 | 说明 | 可选值 / 示例 |
| :--- | :--- | :--- |
| `AGY_BAR_THEME`（或 `CLAUDE_BAR`） | 自定义上下文进度条低占用时的渐变主题 | `sky`（默认，温和冰蓝）、`emerald`（薄荷绿）、`aurora`（极光紫青） |
| `AGY_AUTO_COMPACT_WINDOW`（或 `CLAUDE_CODE_AUTO_COMPACT_WINDOW`） | 指定真实上下文预算分母（当其正整数且小于模型标称窗口时生效） | 例如 `400000` |
| `AGY_STATUSLINE_DEBUG` | 设为 `1` 时将 `agy` 传给 `statusLine` 的原始 JSON 写入系统临时目录 `agy-statusline-last.json` | `1` |

---

## 常见问题排查

1. **安装后底部没有显示状态栏**
   - 确认已在 `agy` 中执行 `/statusline enable` 或重启了 `agy`（`agy --resume`）。
   - 检查 `settings.json` 是否为合法 JSON，且 `statusLine` 是包含 `type: "command"`、`enabled: true`、`command: "node ..."` 的对象。
2. **想同时保留 `agy` 默认状态栏**
   - 将 `settings.json` 中的 `statusLine.stack_with_default` 改为 `true`。
3. **某些字段（如 `cache / in / out`、`hit`、`Pro`、配额条）没有显示**
   - 出于字段精简与自适应原则，只有当当前 `agy` 版本与会话 payload 传入了对应字段时才会展示；缺失的字段会自动折叠隐藏，不会占用空白列。
   - 如需排查当前 `agy` 版本传入的实际 JSON 结构，可临时在 `settings.json` 的 `command` 中开启调试（或设置环境变量 `AGY_STATUSLINE_DEBUG=1`），触发一次刷新后查看临时目录下的 `agy-statusline-last.json`。

---

## 仓库文件说明

| 文件 | 用途 |
| :--- | :--- |
| `statusline.cjs` | 核心状态栏渲染脚本（零依赖 Node.js） |
| `install.ps1` | Windows PowerShell 一键安装与 `settings.json` 合并脚本 |
| `install.sh` | macOS / Linux / Git Bash 一键安装脚本 |
| `agy-token-hud-prompt.md` | HUD 字段设计与提示词参考文档 |
| `develop_instruction.md` | 开发环境命令行规范说明 |
| `show.png` | `agy` 底部状态栏实拍渲染效果截图 |

## 致谢

视觉配色层级与缓存遥测设计参考了 [claude-code-statusline](https://github.com/valkryhx/claude-code-statusline) / [claude-hud](https://www.npmjs.com/package/claude-hud) 项目。

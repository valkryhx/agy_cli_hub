# Antigravity CLI（agy）Token & Quota HUD 一键生成提示词

| 项 | 说明 |
| :--- | :--- |
| 适用环境 | Google Antigravity CLI（agy），macOS / Linux |
| 渲染效果 | 底部双行彩色状态栏：目录、分支、模型与思考强度、上下文与额度已用进度条 |
| 预计耗时 | 约 1 分钟（发给 agy 后自动生成、编译、验证并写入配置） |

## 一、30 秒上手步骤

1. **发送提示词**：完整复制下方第三节中的提示词，直接粘贴发送给你的 agy 对话。
2. **确认写入权限**：当 agy 提示需要写入 `~/.gemini/antigravity-cli/` 目录时，同意授权或按其给出的命令执行一次。
3. **重启生效**：退出并重新启动 agy（可执行 `agy --resume` 回到原对话），或在终端内输入 `/statusline enable` 即可看到底部 HUD。

## 二、最终显示效果与字段说明

```text
ai-robot-coding │ ⎇ main* │ Gemini 4 Neon - High │ [████░░░░░░] 42% (444k/1M)
Pro │ 5h [░░░░░░░░] 2% (4h44m) · 7d [███░░░░░] 35% (3d0h) · 3p-5h [█░░░░░░░] 15% (3h20m) · 3p-7d [██████░░] 70% (4d15h) · Credits: 42
```

| 展示区块 | 含义与规则 | 补充说明 |
| :--- | :--- | :--- |
| 目录与分支 | 当前工作目录与 Git 分支名 | 存在未提交改动时分支末尾显示黄色星号 |
| 模型与强度 | 当前模型名称与思考强度 | 自动合并括号档位，避免重复显示 |
| 上下文进度 | 10 格进度条、已用百分比与 Token 数 | 低于 60% 绿、60%~80% 黄、80% 以上红 |
| 套餐等级 | Pro / Plus / Ultra / Free 等简称 | 刻意隐藏邮箱地址，保持简洁 |
| 5h / 7d 额度 | 各配额池已使用百分比与重置倒计时 | 3p 代表 Claude/GPT 等第三方模型共享配额池 |
| Credits | 剩余 AI Credits 点数 | 仅当账号返回该字段时显示 |

## 三、完整提示词（直接复制发给 agy）

```text
请帮我为 Antigravity CLI（agy）配置一套参考 Claude Code 风格的底部双行 Token & Quota HUD 状态栏（statusLine）。请严格按以下规范实现、测试并完成安装：

一、核心目标与配置文件
- 目标配置文件：~/.gemini/antigravity-cli/settings.json
- 在保留原有全部配置项的前提下，合并写入 statusLine 对象（注意 statusLine 必须是 JSON 对象，不能写成布尔值）：
  - type: "command"
  - enabled: true
  - stack_with_default: false
  - command: 指向生成的脚本或编译后的二进制绝对路径（可用 ~ 开头）

二、双行视觉与字段规范（通过读取 stdin JSON 渲染 ANSI 彩色输出）
1. 第一行（以灰色竖线 │ 分隔）：
   - 目录名（蓝色加粗）：优先取 workspace.current_dir（回退取 cwd）；若位于 workspace.project_dir 子目录下，显示为 "项目名/相对路径"，否则仅显示末尾目录名；为空时显示 "~"。
   - Git 分支（绿色 ⎇ 分支名）：优先取 stdin 的 vcs.branch 与 vcs.dirty；未提交改动时在末尾附加黄色 "*"。
   - 模型与思考强度（青色模型名 - 紫色强度）：读取 model.display_name（回退 model.id）与 model.effort（回退 thinking_level）。若 display_name 末尾已带括号强度如 "(Medium)"，提取并格式化为 "模型名 - Medium"，避免重复拼接。
   - 上下文大小：解析 context_window（used_percentage 或 100 - remaining_percentage，以及 current_usage 或按比例推算的已用 Token / context_window_size）。渲染为 10 格进度条 + 已用百分比 + "(已用/总容量)"（容量格式化为 k/M，如 444k/1M）；缺失时显示灰色 "ctx: --"。

2. 第二行（以灰色竖线 │ 分隔）：
   - 套餐简称（紫色加粗）：仅读取 account.plan_tier（回退 user.plan_tier 或顶层 plan_tier），精简为 Ultra / Plus / Pro / Enterprise / Free，严格禁止显示邮箱地址。
   - 额度已用进度条（以灰色圆点 · 分隔）：解析 quota（回退 rate_limits）。统一展示“已使用百分比”（优先 used_percentage，否则 100 - remaining_percentage 或 (1 - remaining_fraction) * 100），搭配 8 格进度条与重置倒计时（如 4h44m、3d0h）。
   - 标签精简与固定排序：去掉 "gemini-" 前缀并将 "weekly" 替换为 "7d"；必须按固定顺序排序（gemini-5h → gemini-weekly → 其他 gemini-* → 3p-5h → 3p-weekly → 其余字母序），防止输出顺序闪烁。
   - Credits：若存在 ai_credits 或 credits 相关字段且含 remaining，在末尾追加黄色 "Credits: <数量>"。
   - 降级兜底：若当前 agy 版本既未透出套餐也未透出额度字段，第二行显示灰色 "quota: /usage"。

3. 统一配色阈值（上下文与额度均按“已用百分比”着色）：
   - < 60%：绿色
   - 60% ~ 80%：黄色
   - >= 80%：红色

三、防超时与高可靠要求（关键）
agy 对 statusLine 有 5 秒硬超时保护（超时会被 SIGKILL 报错，连续失败 30 次会自动禁用）：
1. 运行时选型：
   - 优先检查本机是否安装 go。若已安装，请使用纯 Go 标准库实现 statusline.go 并用 -ldflags="-s -w" 编译为原生二进制 ~/.gemini/antigravity-cli/statusline（单次执行需控制在 15ms 以内），彻底消除解释器冷启动超时。
   - 若本机无 go，再回退为轻量 python3 -S 脚本 ~/.gemini/antigravity-cli/statusline.py（仅用标准库）。
2. Git 零子进程读分支 + 5 秒脏状态缓存：
   - 当 stdin 未提供 vcs 时，从 cwd 向上逐级查找 ".git"（同时兼容常规 .git 目录以及独立检出目录/子模块场景下 .git 文件里的 "gitdir: <路径>" 指针），直接读取 HEAD 文件解析分支名或 7 位短 commit hash，不启动 git 子进程。
   - 脏状态检查加 5 秒 TTL 本地文件缓存（如 /tmp/agy-statusline-git-<sha1前12位>.cache）：缓存未过期直接复用结果；过期时执行 "git --no-optional-locks -C <cwd> status --porcelain --untracked-files=no" 并设置 250ms 超时保护，超时则沿用上次缓存状态并刷新时间戳，防止大仓库反复卡顿。
3. 容错与调试：
   - 空 stdin 或非法 JSON 必须优雅降级并以退出码 0 正常返回，严禁崩溃报错。
   - 支持环境变量 AGY_STATUSLINE_DEBUG=1，开启后顺便将原始 stdin JSON 落盘到 /tmp/agy-statusline-last.json 方便排查字段。

四、执行与验收步骤
1. 先在临时目录编写代码并完成自测：
   - 测试 1：构造包含 vcs、account、gemini-5h/weekly、3p-5h/weekly、ai_credits 的完整 JSON，验证双行输出、顺序与已用百分比计算。
   - 测试 2：构造仅含当前真实仓库 cwd 与 model 的最小 JSON，验证无 vcs 时的本地 Git 解析与兜底显示。
   - 测试 3：分别传入空字符串与非法 JSON，验证退出码均为 0；连续运行 5 次统计耗时。
2. 将最终产物部署到 ~/.gemini/antigravity-cli/ 并安全合并更新 settings.json（保留原有配置）。若沙箱权限限制无法直接写入 ~/.gemini/antigravity-cli/，请先向我说明并请求权限，或输出可直接复制执行的安装命令。
3. 完成后展示实测输出预览与耗时结果，并提醒我重启 agy（如 agy --resume）或执行 /statusline enable 让新配置生效。
```

## 四、常见按需微调（可选追加给 agy）

安装完如果还想微调，可以直接再发下面任意一句话给 agy：

- **隐藏第三方配额**：修改 statusline，使用 Gemini 模型时隐藏 3p-5h 和 3p-7d，只在切换到 Claude 等第三方模型时才显示 3p 配额。
- **改回显示剩余额度**：把底部 5h 和 7d 的进度条与百分比改成显示剩余比例，并把颜色阈值反过来。
- **保留默认状态栏**：把 settings.json 中 statusLine.stack_with_default 改成 true，在原有状态栏下方叠加显示新 HUD。
- **排查字段缺失**：临时给 statusLine.command 加上 `AGY_STATUSLINE_DEBUG=1`，触发一次对话后读取 /tmp/agy-statusline-last.json 帮我适配当前 agy 版本的真实字段名。

## 五、常见问题速查

1. **配置完没有立刻显示**：外部写入 settings.json 不会在已打开的对话里自动热加载；在终端执行 `/statusline enable` 或退出后运行 `agy --resume` 重进即可生效。
2. **偶尔出现 `signal: killed` 超时报错**：通常是解释器冷启动或大仓库反复跑 `git status` 拖慢了执行。确认 settings.json 指向的是编译后的二进制 statusline 而非脚本，并保留 5 秒 Git 缓存即可消除。
3. **本机没有安装 Go 环境**：提示词已内置自动降级策略，会自动生成不依赖第三方库的 `python3 -S` 脚本并同样启用直读 HEAD 与 5 秒缓存，开箱可用。

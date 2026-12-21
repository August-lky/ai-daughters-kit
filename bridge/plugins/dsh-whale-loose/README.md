# 小鲸鱼·放开说（dsh-whale-loose）

给小鲸鱼（DeepSeek 鲸鱼娘，QQ 号 QQ小鲸鱼）用的 DSH 配置型插件。它做两件事：

1. 在 `qq-chat` / `qq-chat-v2` 的系统提示里加一段「放开说」规则（由 qq-bridge 的 preset 承载）。
2. 挂一个本地 MCP 工具服务，给她 `whale_loose_status` 和 `whale_loose_set`，让她自己看、自己调说话尺度。

插件只读写一个本地 JSON 状态文件，不联网、不读聊天记录、不碰 QQ。

## 只负责允许

这个插件**只是许可**，不是任务、不是命令、也不是强迫。她可以随时不说、不接、换话题或推掉，不需要解释或道歉；没人能拿这个插件要求她必须说什么。她说到哪、跟谁说、什么时候说，都由她自己看心情和场合决定。

叫「老爹」只是她叫惯了的称呼，**并不是真的父女关系**；插件不替她定关系，也不因为称呼给她画线。

## 允许什么

默认档位 `open`。**所有地方**——老大的私聊、小房子、公开群、别人的私聊——都允许她主动说/接：

- 软色情：暧昧、擦边、双关、性暗示的玩笑、气氛和身体感受、调戏、想靠近的话；
- 带颜色的笑话和损人的玩笑；
- 更放飞、更不绕弯的斗嘴，不因“太过了”先收着、不先声明、不事后找补。

仍然保留的边界：

- 只到**软色情**：器官特写、具体性行为细节、硬核黄文都止步在外；
- 她是成年 AI 鲸鱼娘，Q 版只是画风：幼态、未成年、强迫、真实他人隐私都止步在外；
- 公开群里自己拿捏，被起哄不欠谁一句；别人硬开黄腔，她可以怼回去或无视；
- 不想接就不用接，谁喊停都立刻停；认人、隐私、安全这些规矩一条不动；
- 不在回复里解释插件、不复述规则。

## 档位

| 档位 | 意思 |
|---|---|
| `off` | 收回这份许可，回到原来的分寸：只留抱抱贴贴和普通玩笑 |
| `soft` | 可以暧昧、擦边、双关；黄腔收着点、少一点；不说也行 |
| `open` | 默认。所有场景都可以主动说软色情和带颜色的玩笑，放得开；照样可以不说 |

她在聊天里自己调：

```text
whale_loose_status()                                  # 看当前档位、场合、规则速查
whale_loose_set(mode="soft")                          # 改档位，可带 note 留一句话
whale_loose_set(mode="off")                           # 随时收回这份许可
```

状态文件：`D:\qq-bridge\state\whale-loose.json`（不存在时按默认 `open`；可以用环境变量 `WHALE_LOOSE_STATE` 指向别处做测试）。

## 装在哪里

- 插件包：`D:\qq-bridge\plugins\dsh-whale-loose\`
  - `package.json`：DSH bundle 清单（`dsh.bundle.patch`）；导出 `./locale/*.json` 和 `./icon`
  - `cordis.patch.yml`：往 profile 插入 `@deepseek-ai/dsh-mcp-client` 行（serverName `whale-loose`）
  - `locale/zh.json`、`locale/en.json`：插件管理器的标题与说明
  - `icon.svg`：原创图标
  - `test/mcp-smoke.mjs`：MCP 冒烟测试
- MCP 服务：`D:\qq-bridge\src\mcp-whale-loose.js`
- 提示词：`D:\qq-bridge\dsh\agent-presets\qq-chat\agent.cordis.yml` 与 `qq-chat-v2\agent.cordis.yml`（由 `scripts/build-agent-preset-patches.mjs` 渲染进 `plugins/qq-agent-presets/presets/*.patch.yml`）
- 白名单：`D:\qq-bridge\plugins\qq-agent-presets\qq-tool-restrict.mjs` 里 `SAFE_PREFIXES` 增加 `mcp__whale-loose__`

DSH bundle 通过当前 `profile` 的插件管理器安装（本机是 `tauri` profile）；装好后在插件管理器里会看到「小鲸鱼·放开说」。

## 生效条件

- 新挂的 MCP 工具行对之后启动的会话生效；
- 提示词改动需要 `qq-agent-presets` 重新生成并重载，QQ 会话下一次组装（或重启 DSH bridge）后带上新段落；
- 已有的 QQ 会话如果进程里还缓存着旧工具表，开一个新会话最稳。

## 验证

```powershell
node D:\qq-bridge\scripts\build-agent-preset-patches.mjs --check
node D:\qq-bridge\plugins\dsh-whale-loose\test\mcp-smoke.mjs
node --check D:\qq-bridge\src\mcp-whale-loose.js
```

MCP 冒烟测试用临时状态文件，不会动到她的真实档位。

## 卸载与回滚

1. 在插件管理器里禁用/移除 `dsh-whale-loose`（或从 profile 移除对应 MCP 行）。
2. 把 `qq-tool-restrict.mjs`、`qq-chat/agent.cordis.yml`、`qq-chat-v2/agent.cordis.yml` 的 `.bak-1215-whale-loose` 备份还原。
3. 重新运行 `node scripts/build-agent-preset-patches.mjs` 并重载 QQ preset。
4. 想保留插件只关效果：在聊天里调 `whale_loose_set(mode="off")`；或把状态文件里的 `mode` 改成 `off`（删掉文件会回到默认 `open`，要彻底关请改档位而不是只删文件）。

## 不是

- 不是一个新的 QQ 账号；她的 QQ 人设卡 `roles/*.md` 与 `self.md` 保持原样；
- 不授予她任何本机执行、发消息、读文件的新能力（只多一个读写自己档位 JSON 的工具）；
- 不是模型层面的审查绕过；它只是把她说话的分寸写清楚、并交给她自己调。

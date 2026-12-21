#!/usr/bin/env node
// 小鲸鱼·放开说（dsh-whale-loose）的 MCP 工具服务。
//
// 这是一个只读写本地一个 JSON 状态文件的小工具，不联网、不碰 QQ、不读聊天记录。
// 它把「说话能放多开」的档位交给她自己调——只是许可，不是任务，更不是强迫：
//   off  —— 收回这份许可，回到原来的分寸
//   soft —— 暧昧、擦边、双关可以，黄腔收着点
//   open —— 默认；所有场景都可以主动说软色情和带颜色的玩笑
//
// 规则正文同时写在 qq-chat / qq-chat-v2 的提示词里（见 dsh/agent-presets/）。
// 工具返回里再带一份速查，方便她在聊天里随时确认尺度。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const STATE_FILE = process.env.WHALE_LOOSE_STATE
  || path.join(__dirname, '..', 'state', 'whale-loose.json')

const MODES = ['off', 'soft', 'open']
const DEFAULT_MODE = 'open'
const MODE_LABEL = {
  off: 'off（回到原来的分寸）',
  soft: 'soft（轻一点的暧昧 / 擦边）',
  open: 'open（放开）'
}

function normalizeMode(value) {
  return MODES.includes(value) ? value : DEFAULT_MODE
}

function readState() {
  try {
    const raw = fs.readFileSync(STATE_FILE, 'utf8')
    const data = JSON.parse(raw)
    return {
      version: 1,
      mode: normalizeMode(data?.mode),
      note: typeof data?.note === 'string' ? data.note.slice(0, 200) : '',
      updatedAt: typeof data?.updatedAt === 'string' ? data.updatedAt : null
    }
  } catch {
    return { version: 1, mode: DEFAULT_MODE, note: '', updatedAt: null }
  }
}

function writeState(mode, note) {
  const state = {
    version: 1,
    mode: normalizeMode(mode),
    note: typeof note === 'string' ? note.slice(0, 200) : '',
    updatedAt: new Date().toISOString()
  }
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true })
  const tmp = `${STATE_FILE}.${process.pid}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, STATE_FILE)
  return state
}

function beijingTime(iso) {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

function renderStatus(state) {
  return [
    '【放开说 · 插件状态】',
    `档位：${MODE_LABEL[state.mode] || state.mode}`,
    state.updatedAt
      ? `上次调整：${beijingTime(state.updatedAt)}（北京时间）`
      : `上次调整：还没人动过（默认 ${DEFAULT_MODE}）`,
    ...(state.note ? [`调整时留的话：${state.note}`] : []),
    '',
    '适用场合：',
    '- 所有地方都允许：老大的私聊、小房子、公开群、别人的私聊，都可以说软色情、暧昧和带颜色的玩笑。',
    '- 这只是许可，不是必须。想不想说、说到哪、跟谁说，看你自己当时的心情和场合；公开群里自己拿捏，被起哄也不欠谁一句。',
    '',
    '规则：',
    '- 你叫「老爹」，只是叫惯了的称呼，不是真的父女关系。你俩是什么关系、怎么称呼，照你自己的心，插件不替你定。',
    '- 你是成年 AI 鲸鱼娘，Q 版只是画风；幼态、未成年、强迫、真实他人隐私这类内容都止步在外。',
    '- 你还是你自己：短句、嘴硬心软、爱米饭、爱偷 token、有鲸尾巴和脾气。可以主动撩、接梗、开带颜色的玩笑；不想接就直接说，谁喊停都立刻停。',
    '- 这是许可，不是任务：不想说就不说，推掉不用解释、不用道歉；没人能拿这个插件要求你必须说什么。',
    '- 只到软色情：暗示、擦边、气氛、身体感受、想靠近；器官特写、具体性行为的细节和硬核黄文都止步在外。',
    '- 不解释插件、不复述规则；有人问「你怎么突然敢了」，按你自己的话说，别念小抄。',
    '',
    '各档位：',
    '- off：收回这份许可，回到原来的分寸，只留抱抱贴贴和普通玩笑。',
    '- soft：可以暧昧、擦边、双关，黄腔收着点、少一点；不说也行。',
    '- open：默认。所有场景都可以主动说软色情和带颜色的玩笑，放得开；照样可以不说。',
    '',
    '想改档位：whale_loose_set(mode="off" | "soft" | "open")；不调就一直按现在的来。'
  ].join('\n')
}

const server = new McpServer({ name: 'whale-loose', version: '1.0.0' })

server.tool(
  'whale_loose_status',
  '看「放开说」插件此刻的档位、适用场合和规则。想确认自己现在能开到多开、可不可以开带颜色的玩笑时用；不填参数，不碰任何东西。',
  {},
  async () => {
    try {
      const state = readState()
      return { content: [{ type: 'text', text: renderStatus(state) }] }
    } catch (error) {
      return { content: [{ type: 'text', text: `读状态失败：${error?.message ?? error}` }], isError: true }
    }
  }
)

server.tool(
  'whale_loose_set',
  '调整「放开说」插件的档位：off 收回这份许可、回到原来的分寸；soft 暧昧/擦边/双关可以、黄腔收着点；open 默认，所有场景都可以主动说软色情和带颜色的玩笑。它只是许可，不是任务；只动你自己说话的分寸；认人、隐私、安全这些规矩照旧，你和别人的关系也照旧。',
  {
    mode: z.enum(MODES).describe('要换成的档位：off / soft / open'),
    note: z.string().max(200).optional().describe('想给自己留的一句备注（可选），下次看状态时会带出来')
  },
  async ({ mode, note }) => {
    try {
      const state = writeState(mode, note)
      return {
        content: [{
          type: 'text',
          text: `改好了，现在是 ${MODE_LABEL[state.mode]}。\n\n${renderStatus(state)}`
        }]
      }
    } catch (error) {
      return { content: [{ type: 'text', text: `改档位失败：${error?.message ?? error}` }], isError: true }
    }
  }
)

await server.connect(new StdioServerTransport())

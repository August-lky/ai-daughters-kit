// MCP 冒烟测试：启动 mcp-whale-loose.js，列工具、读默认状态、改 soft、再改回 open。
// 用临时状态文件，不碰真实的 D:\qq-bridge\state\whale-loose.json。
// 运行：node D:\qq-bridge\plugins\dsh-whale-loose\test\mcp-smoke.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const serverPath = path.resolve(here, '..', '..', '..', 'src', 'mcp-whale-loose.js')
const stateFile = path.join(os.tmpdir(), `whale-loose-smoke-${process.pid}.json`)

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverPath],
  env: { ...process.env, WHALE_LOOSE_STATE: stateFile }
})
const client = new Client({ name: 'whale-loose-smoke', version: '1.0.0' })

function textOf(result) {
  return (result?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n')
}

try {
  await client.connect(transport)

  const tools = await client.listTools()
  const names = tools.tools.map((t) => t.name).sort()
  assert.deepEqual(names, ['whale_loose_set', 'whale_loose_status'], `工具清单不对：${names.join(', ')}`)

  const initial = await client.callTool({ name: 'whale_loose_status', arguments: {} })
  const initialText = textOf(initial)
  assert.ok(initialText.includes('档位：open（放开）'), '默认档位应是 open')
  assert.ok(initialText.includes('所有地方都允许'), '应说明所有场景都允许')
  assert.ok(initialText.includes('只是许可，不是必须'), '应说明只是许可而非强迫')
  assert.ok(initialText.includes('不是真的父女关系'), '应说明「老爹」只是称呼')
  assert.ok(initialText.includes('只到软色情'), '应说明软色情边界')

  const changed = await client.callTool({
    name: 'whale_loose_set',
    arguments: { mode: 'soft', note: 'smoke test' }
  })
  const changedText = textOf(changed)
  assert.ok(changedText.includes('档位：soft（轻一点的暧昧 / 擦边）'), '改成 soft 失败')
  assert.ok(changedText.includes('smoke test'), '备注没有保留')

  const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  assert.equal(saved.mode, 'soft')
  assert.equal(saved.note, 'smoke test')
  assert.ok(saved.updatedAt, '应记录更新时间')

  const statusAgain = textOf(await client.callTool({ name: 'whale_loose_status', arguments: {} }))
  assert.ok(statusAgain.includes('档位：soft'), '重新读状态应为 soft')

  await client.callTool({ name: 'whale_loose_set', arguments: { mode: 'open' } })
  const finalStatus = textOf(await client.callTool({ name: 'whale_loose_status', arguments: {} }))
  assert.ok(finalStatus.includes('档位：open（放开）'), '改回 open 失败')

  console.log('MCP smoke OK: tools list, default open, set soft, persist, set open')
} finally {
  try { await client.close() } catch {}
  try { fs.unlinkSync(stateFile) } catch {}
}

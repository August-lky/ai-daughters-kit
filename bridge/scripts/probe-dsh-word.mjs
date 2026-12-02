// 2026-11-30 老大：「iwara 这个词疑似会让妹妹的模型崩溃，用一个隔离开的 DSH 会话试试」。
// 在一个空的临时工作区里新开一个 DSH 会话（不用妹妹的预设、不进她的会话和记忆），发一句只要文字的问题，
// 读这个会话落到磁盘的记录（多帧 zstd），等这一轮结束，打印事件：有没有报错、回了什么、有没有回到一半被撤回。
// 用法：node scripts/probe-dsh-word.mjs "iwara 是什么？"
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { NodeApiClient, unwrap } from '../src/dsh-client.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
const questions = process.argv.slice(2).length ? process.argv.slice(2) : ['iwara 是什么？'];
const api = new NodeApiClient(cfg.dsh.baseUrl, undefined, { token: cfg.dsh.authToken, header: cfg.dsh.authHeader, prefix: cfg.dsh.authPrefix });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-probe-'));
const ws = unwrap(await api.workspace.create({ path: dir }), 'workspace.create');
const { sessionId } = unwrap(await api.sessions.create({ workspaceId: ws.workspace.workspaceId }), 'session.create');
console.log('临时会话', sessionId, '工作区', dir);


const base = path.join(os.homedir(), '.dsh', 'sessions');
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const find = () => { for (const d of fs.readdirSync(base)) { const f = path.join(base, d, sessionId, 'session.v4.jsonl.zstd'); if (fs.existsSync(f)) return f; } return ''; };
function read(f) {
  const b = fs.readFileSync(f), idx = [];
  let i = 0, out = '';
  while ((i = b.indexOf(MAGIC, i)) >= 0) { idx.push(i); i += 4; }
  for (let k = 0; k < idx.length; k++) { try { out += zlib.zstdDecompressSync(b.subarray(idx[k], idx[k + 1] || b.length)).toString(); } catch { /* 坏帧跳过 */ } }

  return out.trim().split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

let ev = [];
for (const [qi, question] of questions.entries()) {
  const accepted = await api.sessions.prompt({ sessionId, mode: 'queue', content: [{ type: 'text', text: `只用文字回答，不要调用任何工具。${question}` }] });
  console.log(`第 ${qi + 1} 轮提交：`, JSON.stringify(accepted?.result || accepted).slice(0, 120));
  for (let t = 0; t < 90; t++) {
    await new Promise((r) => setTimeout(r, 2000));
    const f = find();

    if (!f) continue;
    ev = read(f);
    if (ev.filter((e) => e.type === 'turn/end').length > qi) break;
  }
}
for (const e of ev.filter((x) => x.type === 'turn/end' || x.type === 'assistant/message')) console.log(String(e.type).padEnd(20), JSON.stringify(e.data?.reason || e.data?.message?.content?.filter((c) => c.type === 'text') || '').slice(0, 300));
process.exit(0);
const skip = /delivery-accepted|^step\/(start|end)$|inbox/;
for (const e of ev.filter((x) => !skip.test(x.type)).slice(-14)) console.log(String(e.type).padEnd(26), JSON.stringify(e.data ?? '').slice(0, 600));
process.exit(0);

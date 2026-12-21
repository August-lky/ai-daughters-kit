// 「她们俩」页面加三妹（2026-12-15）：后端对 who=sanmei 的读法、拒绝写操作、不漏号码；页面静态检查。
// 2026-12-16 白珑有身体了：身体、器官、汇总、衣柜改成跟姐妹俩同一套读法（这里用假的数据层确认路由把 who=sanmei 递过去、结果打码），
// 没有来源的块回 SANMEI_WHY 里的具体原因，不再是「12-16 刚接上还没画」。
// 只读：读真的 sanmei/config.json、sanmei/state/*（一个字都不写），其余依赖全是假的（姐姐端口、记忆服务端口都给 1，连不上）；
// 不起 HTTP 服务、不碰活的桥接 / 姐姐 / 三妹进程、不改 config.json。查三妹进程在不在会跑一次 PowerShell 的 Get-CimInstance（只读）。
// 用法：node scripts/test-daughters-sanmei.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createDaughtersConsole } from '../src/daughters-console.js';
import { SANMEI_WHY, SANMEI_NO_ACTION } from '../src/daughters-sanmei.js';
import { takeSanmeiOps, finishSanmeiOp } from '../src/sanmei-ops.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };

// 三妹 config 里的号码：页面上一个都不许出现
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'sanmei', 'config.json'), 'utf8'));
const SECRETS = ['selfQQ', 'ownerQQ', 'sisterQQ', 'fishQQ'].map((k) => String(cfg[k] ?? '')).filter((v) => v.length >= 5);
assert.ok(SECRETS.length > 0, 'config 里至少有一个号码可以拿来断言');
const noSecrets = (obj, where) => {
  const s = JSON.stringify(obj);

  for (const n of SECRETS) assert.ok(!s.includes(n), `${where} 里漏出了 config 里的号码（末四位 ${n.slice(-4)}）`);
};

// 假的数据层：meta / ops 用得到的几样 + 白珑的身体、器官（记下被问到的 who；有一块故意带号码，看打码）
const asked = [];
const seen = (k, v) => (who) => { asked.push([k, who]);

 return typeof v === 'function' ? v(who) : v; };
const data = {
  skew: () => 0, bjDay: () => '2026-12-15',
  organs: {
    vitals: { title: '身体', read: seen('vitals', { ok: true, who: 'sanmei', felt: { heart: `心跳平稳 ${SECRETS[0]}` }, id: Number(SECRETS[0]) }) },
    sleep: { title: '睡眠', read: seen('sleep', { ok: true, stages: { ok: true } }) },
    afterglow: { title: '心里的余温', read: seen('afterglow', { ok: false, missing: true, reason: '还没有数据（刚接上，重启后开始记）' }) },
    clinic: { title: '看病记录', read: seen('clinic', { ok: true, enabled: true, list: [] }) },
    ear: { title: '耳朵', read: seen('ear', { ok: true, total: 0, list: [] }) },
    bonds: { title: '关系', read: seen('bonds', { ok: false, missing: true, reason: '还没有数据（刚接上，重启后开始记）' }) }
  },
  pingMemory: async () => ({ ok: false, reason: '测试' }), pingDouyin: async () => ({ ok: false, reason: '测试' }),
  errors: (who) => ({ ok: true, source: `${who}.log`, mtime: 0, lines: [] }), mailbox: () => ({ ok: false, reason: '测试' }), cost: () => ({ ok: false, reason: '测试' }),
  mood: seen('mood', { ok: false, reason: '暂时读不到：她还没有调过心情' }), hormones: seen('hormones', { ok: true, keys: [], now: {}, points: [] }),
  wardrobe: { list: seen('wardrobe', { ok: true, items: [], drawer: [] }) },
  memory: () => { throw new Error('三妹的记忆不该走 data.memory'); }, outside: seen('outside', (who) => ({ ok: true, who, douyin: { ok: false, reason: '白珑没有抖音号' }, explore: { ok: true, list: [{ title: `逛到 ${SECRETS[0]}` }] }, bili: { ok: true, list: [] }, shots: { ok: true, list: [] } })) // 12-16 起读她自己的随便逛、B 站
};
const fishActs = [];
const fish = {
  hormonesEnabled: () => true, effort: () => ({ value: 'high', options: ['high'] }), online: () => ({}), context: () => [],
  now: () => ({ awake: true }), act: async (action, a) => { fishActs.push([action, a]);

 return { ok: true, message: '好' }; }
};
const dc = createDaughtersConsole({
  data, live: null, publicDir: path.join(ROOT, 'public'), isAuthed: () => true, fish, memoryPort: 1,
  sister: { port: 1, token: () => '' }, // 连不上，不打扰活的姐姐
  honestyDir: '', meetingRoot: ''
});

/** 走一遍 handle（不起服务）：返回 { status, json, raw }。 */
async function call(pathname, { method = 'GET', body = {} } = {}) {
  const url = new URL(pathname, 'http://127.0.0.1');
  const out = { status: 0, json: null, raw: '' };
  const res = { writeHead(s) { out.status = s; }, write(t) { out.raw += t; }, end(t = '') { out.raw += t; } };
  const sendJson = (obj, status = 200) => { out.status = status; out.json = obj; };

  const handled = await dc.handle({ req: { method, headers: {}, on() {} }, res, url, sendJson, readBody: async () => body, headers: {} });

  assert.equal(handled, true, `${pathname} 归这里管`);

  return out;
}

// ① 读：now / memory / ops / meta
const results = {};
{
  await dc.sanmei.refreshProc(); // 先真查一次进程（只读），下面的「在不在线」就以它为准
  const now = await dc.nowOf('sanmei');
  assert.equal(now.ok, true, `now 读得到：${now.reason || ''}`);
  assert.equal(now.who, 'sanmei');
  assert.ok(now.online && 'ok' in now.online, 'now 里有在不在线');
  assert.ok(now.profile && typeof now.profile.nickname === 'string', 'now 里有昵称');
  assert.ok(now.chats && Array.isArray(now.chats.sessions) && now.chats.count <= 15, 'now 里有最近 15 条以内的聊天，按会话分');

  for (const s of now.chats.sessions) assert.ok(/^(私聊 · |群 · [0-9a-f]{4}$|别处)/.test(s.label), `会话名只标私聊 / 群：${s.label}`);

  assert.ok(!JSON.stringify(now).includes('undefined'), 'now 里没有 undefined 字样');
  noSecrets(now, 'now');
  results.now = now;

  const viaHttp = await call('/api/daughters/now?who=sanmei');
  assert.equal(viaHttp.status, 200); assert.equal(viaHttp.json.who, 'sanmei'); noSecrets(viaHttp.json, 'GET now');

  const mem = await call('/api/daughters/memory?who=sanmei');
  assert.equal(mem.status, 200); assert.equal(mem.json.ok, true, `memory 读得到：${mem.json.reason || ''}`);
  assert.ok(Array.isArray(mem.json.newestFirst), 'memory 是本子的行（最近在前）');
  noSecrets(mem.json, 'memory');
  results.memory = mem.json;

  const ops = await dc.ops();
  assert.equal(ops.ok, true);
  assert.ok(ops.sanmei && ops.sanmei.ok === true, 'ops 里有三妹那份');
  assert.ok(ops.sanmei.model && ops.sanmei.effort, 'ops 里有模型和思考强度');
  assert.ok(Number.isInteger(ops.sanmei.thinks.hour.done) && Number.isInteger(ops.sanmei.thinks.hour.failed), 'ops 里有最近一小时想了几回');
  assert.ok(ops.online.sanmei && 'ok' in ops.online.sanmei, 'ops.online 里有三妹');
  assert.ok(ops.errors.sanmei && ops.errors.sanmei.ok, 'ops.errors 里有三妹');
  noSecrets(ops, 'ops');
  results.ops = ops.sanmei;

  const meta = await dc.meta();
  assert.equal(meta.ok, true);
  assert.deepEqual(meta.people.map((p) => p.who), ['fish', 'sister'], 'meta.people 不动（别的页按它排两位）');
  assert.ok(meta.sanmei && meta.sanmei.ok && meta.sanmei.model === cfg.model && meta.sanmei.effort === cfg.effort, 'meta 里有三妹的模型和思考强度（跟 config 一致）');
  noSecrets(meta, 'meta');
  ok('读：now / memory / ops / meta 不抛错、字段齐、不含 config 里的号码');
}

// ② 2026-12-16 她有身体了：有来源的块照常读（who=sanmei 递进数据层、结果打码）；没有来源的回具体原因
{
  for (const k of ['body', 'summary', 'vitals', 'sleep', 'wardrobe']) {
    const r = await call(`/api/daughters/${k}?who=sanmei`);
    assert.equal(r.status, 200, `${k} 不报错`);
    assert.equal(r.json.ok, true, `${k} 读得到：${r.json.reason || ''}`);
    assert.ok(!r.json.none, `${k} 不再是空结果`);
    noSecrets(r.json, k);
  }

  for (const k of ['mood', 'hormones', 'vitals', 'sleep', 'wardrobe']) assert.ok(asked.some(([x, w]) => x === k && w === 'sanmei'), `${k} 是按 who=sanmei 读的`);

  const v = (await call('/api/daughters/vitals?who=sanmei')).json;
  assert.ok(v.felt.heart.includes('•••') && v.id === null, '器官结果里的号码（字符串里的、等于号码的数字）都打掉了');
  const body = (await dc.bodyOf('sanmei'));
  assert.equal(body.ok, true); assert.equal(body.hormones.ok, true, '激素读她的');
  assert.ok(body.mood.ok === false && body.mood.reason.startsWith(SANMEI_WHY.mood), '心情：她不记分数，说具体原因（带她资料里那句）');

  const why = { afterglow: SANMEI_WHY.afterglow, clinic: SANMEI_WHY.clinic, ear: SANMEI_WHY.ear, bonds: SANMEI_WHY.bonds, beliefs: SANMEI_WHY.beliefs };

  for (const [k, reason] of Object.entries(why)) {
    const r = await call(`/api/daughters/${k}?who=sanmei`);
    assert.equal(r.status, 200, `${k} 不报错`);
    assert.equal(r.json.ok, false); assert.equal(r.json.none, true); assert.equal(r.json.reason, reason, `${k} 回具体原因`);
  }

  const out = (await call('/api/daughters/outside?who=sanmei')).json;
  assert.equal(out.ok, true);
  assert.equal(out.douyin.reason, SANMEI_WHY.douyin, '抖音她没有');
  assert.equal(out.explore.list.length, 1, '随便逛读她自己那份'); assert.ok(!JSON.stringify(out.explore).includes(SECRETS[0]), '逛的记录里号码打掉了');
  assert.equal(out.bili.reason, SANMEI_WHY.bili, 'B 站空着回原因'); assert.equal(out.shots.note, SANMEI_WHY.shots);
  assert.ok(asked.some(([x, w]) => x === 'outside' && w === 'sanmei'), '在外面玩按 who=sanmei 读');

  const rc = await call('/api/daughters/recycle?who=sanmei');
  assert.equal(rc.status, 200); assert.equal(rc.json.ok, false); assert.equal(rc.json.reason, SANMEI_WHY.recycle);
  const live = await call('/api/live/sanmei');
  assert.equal(live.status, 200); assert.ok(/event: offline/.test(live.raw) && live.raw.includes(SANMEI_WHY.live), '实时流回一条 offline');

  for (const r of Object.values(SANMEI_WHY)) assert.ok(!/刚接上|还没画/.test(r), `原因要具体：${r}`);

  const nowR = await dc.nowOf('sanmei');
  assert.ok(nowR.home && 'ok' in nowR.home, '此刻里有在家里哪');
  noSecrets(nowR, 'now（带睡眠、在哪）');
  // 12-16 器官记账：白珑的工具进程（qq-mcp.mjs 带 QQ_MCP_WHO=sanmei）记到她名下，大姐那份照旧
  const { processOwner } = await import('../src/organs/organ-log.js');
  assert.equal(processOwner('x/sister/qq-mcp.mjs', {})?.who, 'sister'); assert.equal(processOwner('x/sister/qq-mcp.mjs', { QQ_MCP_WHO: 'sanmei' })?.who, 'sanmei');
  assert.equal(processOwner('x/sister/sister.mjs', {})?.who, 'sister'); assert.equal(processOwner('x/src/bridge.js', {})?.who, 'fish'); assert.equal(processOwner('x/scripts/t.mjs', {}), null);
  ok('有来源的块（身体、汇总、器官、睡眠、衣柜、随便逛）照常读她自己那份且打码；空着的（余温、看病、耳朵、关系、信念、B 站、回收站、实时流、抖音）回具体原因；器官记账认得出她');
}

// ③ 写操作：留话、叫醒、让她睡、激素开关、思考强度 2026-12-16 都接上了（走 src/sanmei-ops.js 的文件 / 改她的 config.json，这里用临时目录，不碰真的 sanmei/）
{
  // 真的 sanmei/ 只试被拒的（参数不对、不认识的操作），不写
  for (const body of [{ action: 'hormones' }, { action: 'effort', effort: 'low' }, { action: 'effort', effort: 'max' }]) {
    const r = await call('/api/daughters/action', { method: 'POST', body: { who: 'sanmei', confirm: true, ...body } });
    assert.equal(r.status, 400, `${JSON.stringify(body)} 被拒`); assert.equal(r.json.ok, false);
  }
  const bogus = await call('/api/daughters/action', { method: 'POST', body: { who: 'sanmei', action: 'bogus', confirm: true } });
  assert.equal(bogus.status, 400); assert.equal(bogus.json.error, SANMEI_NO_ACTION, '不认识的操作给中文原因');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsanmei-act-'));
  const dc2 = createDaughtersConsole({ data, live: null, publicDir: path.join(ROOT, 'public'), isAuthed: () => true, fish, memoryPort: 1, sister: { port: 1, token: () => '' }, honestyDir: '', meetingRoot: '', sanmeiDir: tmp, sanmeiProcCheck: async () => null });
  const st = path.join(tmp, 'state');
  // 激素开关、思考强度：改临时目录里那份 config，别的字段原样留着；回话里说要重启她
  fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ model: 'm', effort: 'medium', limits: { debounceMs: 2000 }, hormones: { lv2Live: { x: 1 } } }));
  const [hs, hj] = await dc2.act({ who: 'sanmei', action: 'hormones', enabled: false });
  assert.equal(hs, 200, hj.error); assert.match(hj.message, /重启她/);
  const [es, ej] = await dc2.act({ who: 'sanmei', action: 'effort', effort: 'high' });
  assert.equal(es, 200, ej.error); assert.ok(ej.restartNeeded);
  const c2 = JSON.parse(fs.readFileSync(path.join(tmp, 'config.json'), 'utf8'));
  assert.deepEqual(c2, { model: 'm', effort: 'high', limits: { debounceMs: 2000 }, hormones: { lv2Live: { x: 1 }, enabled: false } }, '只改了两处');
  assert.equal((await dc2.act({ who: 'sanmei', action: 'effort', effort: 'low' }))[0], 400, '没有 low');
  const meta2 = await dc2.meta();
  assert.equal(meta2.effort.sanmei.effort, 'high'); assert.deepEqual(meta2.effort.sanmei.options, ['medium', 'high', 'xhigh']);
  assert.equal(meta2.hormones.sanmei, false, 'meta 里激素跟着 config');
  const [ns, nj] = await dc2.act({ who: 'sanmei', action: 'note', text: '记得吃饭' });
  assert.equal(ns, 200, nj.error); assert.ok(nj.ok);
  const notes = fs.readFileSync(path.join(st, '留言.jsonl'), 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l));
  assert.equal(notes.at(-1).text, '记得吃饭'); assert.equal(notes.at(-1).from, '老大');
  assert.equal((await dc2.act({ who: 'sanmei', action: 'note', text: '  ' }))[0], 400, '空留话被拒');
  // 假的白珑程序：五十毫秒看一次指令，做完写回
  const seenOps = [];
  const responder = setInterval(() => { for (const op of takeSanmeiOps(st)) { seenOps.push(op); finishSanmeiOp(st, op.id, { ok: true, message: `做了 ${op.action}` }); } }, 50);
  const [ws, wj] = await dc2.act({ who: 'sanmei', action: 'wake' });
  const [ss, sj] = await dc2.act({ who: 'sanmei', action: 'sleep', hours: 99 });
  clearInterval(responder);
  assert.equal(ws, 200); assert.equal(wj.message, '做了 wake');
  assert.equal(ss, 200); assert.equal(sj.message, '做了 sleep');
  assert.deepEqual(seenOps.map((o) => [o.action, o.hours ?? null]), [['wake', null], ['sleep', 14]], '让她睡的小时数夹在 0.5～14');
  fs.rmSync(tmp, { recursive: true, force: true });

  const rr = await call('/api/daughters/recycle-restore', { method: 'POST', body: { who: 'sanmei', id: 'x', confirm: true } });
  assert.equal(rr.status, 400); assert.ok(rr.json.error.startsWith(SANMEI_WHY.recycle));
  assert.equal(fishActs.length, 0, '一个都没落到小鲸鱼那边');
  // 小鲸鱼的写操作照旧
  const f = await call('/api/daughters/action', { method: 'POST', body: { who: 'fish', action: 'wake', confirm: true } });
  assert.equal(f.status, 200); assert.equal(fishActs.length, 1, '小鲸鱼的写操作照旧能用');
  const bad = await call('/api/daughters/action', { method: 'POST', body: { who: 'nobody', action: 'wake', confirm: true } });
  assert.equal(bad.status, 400); assert.equal(bad.json.error, 'who 要是 fish 或 sister', '别的 who 还是原来的报错');
  ok('写操作：三妹的激素开关、思考强度改临时目录里的 config（只改那两处、说要重启她），参数不对和回收站还原 400 + 中文原因；留话写进她的留言、叫醒 / 让她睡递到她的程序并等回话（临时目录）；小鲸鱼照旧');
}

// ④ 页面静态检查
{
  const html = fs.readFileSync(path.join(ROOT, 'public', 'daughters.html'), 'utf8');
  assert.ok(html.includes("const WHO = ['fish', 'sister', 'sanmei'];"), 'WHO 有三妹');
  assert.ok(html.includes('<button data-m="sanmei">白珑</button>'), '「看谁」有三妹');
  assert.ok(html.includes('body.mode-sanmei .row{grid-template-columns:1fr') && html.includes('body.mode-sanmei .cell[data-who="fish"]') && html.includes('body.mode-fish .cell[data-who="sanmei"]'), '单人视图的隐藏规则有三妹');
  assert.ok(html.includes('.row.cols-3{grid-template-columns:repeat(3,minmax(0,1fr))}'), '并排三栏');
  assert.ok(html.includes("['fish', 'sister', 'sanmei', 'both']"), '记住的「看谁」认三妹');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(html), '不拼 HTML');
  const scripts = [...html.matchAll(/<script( [^>]*)?>([\s\S]*?)<\/script>/g)].filter((m) => !/data-theme-dark/.test(m[1] || '')).map((m) => m[2]);
  assert.doesNotThrow(() => new vm.Script(scripts.join('\n;\n')), '页面脚本合起来语法对');
  const organ = fs.readFileSync(path.join(ROOT, 'public', 'organ.html'), 'utf8');
  assert.ok(organ.includes("const OWHO = BODY_WHO.includes(QS.get('who'))") && organ.includes('<a id="whoSanmei" href="#">白珑</a>') && organ.includes("['#whoSanmei', 'sanmei']"), '器官页认白珑（顶上能切到她）');
  const cards = fs.readFileSync(path.join(ROOT, 'public', 'daughters-cards.js'), 'utf8');
  assert.ok(cards.includes('const BODY_WHO = WHO.slice();') && !/NO_BODY|刚接上，控制台/.test(cards + html + organ), '不再有「白珑的身体 12-16 刚接上」那句');
  const home = fs.readFileSync(path.join(ROOT, 'public', 'home.html'), 'utf8');
  assert.ok(home.includes("['sanmei', '白珑的照片']"), '家页相册有白珑那本');
  ok('页面：WHO、看谁按钮、三栏和单人视图样式、器官页认白珑、没有旧占位句、相册有白珑、脚本语法');
}

// 结果摘要（已经打过码；只给条数和会话名，不贴聊天原文）
const n = results.now;
console.log('\n—— 三妹此刻 ——');
console.log(`在不在线：${n.online.ok === true ? '在线' : n.online.ok === false ? '不在线' : '说不准'}（按${n.online.by === 'process' ? '进程' : '日志'}：${n.online.reason || '—'}）`);
console.log(`最近活动：${n.lastActiveAt ? new Date(n.lastActiveAt).toISOString() : '—'}；昵称：${n.profile.nickname || '—'}；签名：${n.profile.signature || '（空）'}；心情：${n.profile.mood || '（没记）'}`);
console.log(`模型：${results.ops.model} · ${results.ops.effort}；最近一小时：想好了 ${results.ops.thinks.hour.done}，没想出来 ${results.ops.thinks.hour.failed}`);
console.log(`聊天：${n.chats.count} 条，会话：${n.chats.sessions.map((s) => `${s.label}（${s.messages.length}）`).join('，') || '没有'}`);
console.log(`本子：${results.memory.count} 条${results.memory.note ? `（${results.memory.note}）` : ''}`);
console.log(`\n三妹控制台：${passed} 组全部通过`);

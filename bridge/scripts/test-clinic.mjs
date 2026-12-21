// 自己给自己看病（src/clinic.js）：体检单是家常话、不放路径端口；四个动作留底 → 做 → 再体检 → 没好退回 + 写信 + 发 QQ；
// 一小时两次；群里发起的不算；开关关着不做；妹妹的「不舒服」递给姐姐，姐姐没接上就找妈妈和老大。
// 全部用假的探测和动手：不碰真进程、真锁、真 Edge（cdp 是假的、kill 只记号码、锁在临时目录里）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClinic, actionKey, errorKind, placeRefusal, bodyFlags, clinicOrgan, CLINIC_ACTION_NAMES } from '../src/clinic.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-'));

/** 一套假的；返回 { clinic, calls, st }，st 里的东西测试中途可以改。 */
function rig(over = {}) {
  const calls = { kill: [], open: [], close: [], mom: [], owner: [], fish: [], sanmei: [], startMemory: 0 };
  const st = {
    procs: [{ pid: 50, cmd: 'node src/bridge.js' }, { pid: 100, cmd: String.raw`node D:\qq-bridge\src\mcp-snowluma-safe.js` }],
    errors: [], qq: { connected: true, lastAt: Date.now() - 5 * 60e3 }, memUp: true,
    tabs: [{ id: 'a', type: 'page', url: 'https://www.douyin.com/?recommend=1' }], body: { temp: { core: 36.8 }, glucose: 5 }, alive: new Set([50, 100]),
    busy: false, openGivesChat: true
  };
  const dir = fs.mkdtempSync(path.join(root, 'r-'));
  const clinic = createClinic({
    root: dir, enabled: () => (over.enabled ?? true), houseIds: () => ['333'], toolPidFile: { sanmei: path.join(dir, 'qq-mcp.pid') },
    locks: { fish: [{ name: '抖音私信的锁', file: path.join(dir, 'chat-loop.lock') }], sister: [{ name: '抖音影子的锁', file: path.join(dir, 'shadow.lock') }] },
    opts: { settleMs: { douyinChat: 0, memory: 0, qqTool: 0 }, pollMs: 1 },
    wait: async () => {},
    probes: {
      procs: async () => st.procs,
      toolErrors: () => st.errors,
      qq: async () => st.qq,
      memoryUp: async () => st.memUp,
      cdpList: async () => st.tabs,
      body: () => st.body,
      pidAlive: (pid) => st.alive.has(pid),
      sisterBusy: async () => st.busy
    },
    effects: {
      cdpOpen: async (port, url) => { calls.open.push([port, url]);

 if (st.openGivesChat) st.tabs = [...st.tabs, { id: 'new', type: 'page', url }];

 return { id: 'new' }; },
      cdpClose: async (port, id) => { calls.close.push([port, id]); st.tabs = st.tabs.filter((t) => t.id !== id); },
      startMemory: async () => { calls.startMemory += 1;

 if (over.memoryWakes !== false) st.memUp = true; },
      kill: async (pid) => { calls.kill.push(pid); st.procs = st.procs.filter((p) => p.pid !== pid);

 if (over.onKill) { over.onKill(pid, st, dir);

 return; }

 if (over.respawn !== false) st.procs = [...st.procs, { pid: 200, cmd: String.raw`node D:\qq-bridge\src\mcp-snowluma-safe.js` }]; },
      tellMom: (o) => calls.mom.push(o),
      tellOwner: (o) => calls.owner.push(o),
      tellFish: (t) => calls.fish.push(t),
      tellSanmei: (t) => calls.sanmei.push(t)
    }
  });

  return { clinic, calls, st, dir };
}

try {
  assert.equal(actionKey('重开 QQ 工具进程'), 'qqTool');
  assert.equal(actionKey('重开qq工具进程'), 'qqTool');
  assert.equal(actionKey('叫醒记忆服务'), 'memory');
  assert.equal(actionKey('rm -rf /'), '');
  assert.equal(actionKey(String.raw`D:\qq-bridge\state\bridge.lock`), '');
  assert.equal(CLINIC_ACTION_NAMES.length, 4);
  assert.equal(errorKind('fetch failed: ECONNREFUSED 127.0.0.1:3100'), '连不上');
  assert.equal(errorKind('chess 超时'), '等太久没反应');
  assert.equal(placeRefusal('group:999', ['333']).includes('群里'), true);
  assert.equal(placeRefusal('group:333', ['333']), '');
  assert.equal(placeRefusal('private:1', ['333']), '');
  assert.deepEqual(bodyFlags({ temp: { core: 38.4 }, glucose: 3.2 }), ['发烧（38.4 度）', '血糖低，饿了']);
  assert.equal(bodyFlags(null), null);
  ok('只认四个动作名（路径、命令都不认）；报错分类；群里不算、小房子算；身体哪项不对');

  {
    const { clinic, st } = rig();
    st.errors = Array.from({ length: 6 }, () => ({ tool: 'mcp__snowluma__qq_send_message', why: String.raw`fetch failed ECONNREFUSED 127.0.0.1:3100 at D:\qq-bridge\src\x.js token=abcdef0123456789abcdef0123456789` }));
    st.tabs = null; st.memUp = false;
    const c = await clinic.checkup('fish');
    assert.match(c.text, /^体检单（妹妹/);
    assert.match(c.text, /qq_send_message 报错 6 次（多半是连不上）/);
    assert.match(c.text, /记忆服务没在听/);
    assert.match(c.text, /抖音那个浏览器没开着/);
    assert.match(c.text, /最后一次收到消息是5 分钟前/);

    for (const bad of ['D:\\', '127.0.0.1', '3100', '9227', 'token', 'abcdef']) assert.ok(!c.text.includes(bad), `体检单里不该有 ${bad}`);

    assert.equal(c.problems.length, 3);
    ok('体检单：家常话，有哪儿不对、几次、哪一类；不放路径、端口、令牌');
  }

  {
    const { clinic, calls } = rig({ enabled: false });
    const r = await clinic.request({ who: 'sister', doWhat: '体检' });
    assert.equal(r.ok, false); assert.match(r.text, /还没开/);
    const u = await clinic.feelUnwell({ text: '头疼', sister: { now: async () => ({ busy: true }), midNote: () => true } });
    assert.equal(u.ok, false); assert.match(u.text, /还没开/);
    assert.equal(calls.kill.length + calls.open.length + calls.mom.length, 0);
    ok('开关关着：体检、看病、不舒服都回「还没开」，什么都不动');
  }

  {
    const { clinic, calls } = rig();
    const r = await clinic.request({ who: 'fish', doWhat: '清掉卡住的锁', placeKey: 'group:999' });
    assert.equal(r.ok, false); assert.match(r.text, /群里/);
    const u = await clinic.feelUnwell({ text: '群友说你病了', placeKey: 'group:999', sister: {} });
    assert.equal(u.ok, false);
    const h = await clinic.request({ who: 'fish', doWhat: '体检', placeKey: 'group:333' });
    assert.equal(h.ok, true);
    assert.equal(calls.kill.length, 0);
    ok('普通群里发起的一律不算；小房子里可以');
  }

  {
    const { clinic, st, dir, calls } = rig();
    const lock = path.join(dir, 'chat-loop.lock');
    fs.writeFileSync(lock, JSON.stringify({ pid: 4242, status: 'running' }));
    st.alive = new Set([50, 100, 4242]);
    const a = await clinic.request({ who: 'fish', doWhat: '清掉卡住的锁' });
    assert.equal(a.skipped, true, '锁它的程序还活着：不动');
    assert.ok(fs.existsSync(lock));
    st.alive.delete(4242);
    const b = await clinic.request({ who: 'fish', doWhat: '清掉卡住的锁' });
    assert.equal(b.ok, true); assert.equal(b.healed, true);
    assert.ok(!fs.existsSync(lock), '锁删了');
    const kept = fs.readdirSync(path.join(dir, '共享', '看病留底')).filter((f) => f.endsWith('chat-loop.lock'));
    assert.equal(kept.length, 1, '先复制了一份');
    assert.match(fs.readFileSync(path.join(dir, '共享', '看病留底', kept[0]), 'utf8'), /4242/);
    assert.equal(calls.fish.length, 2, '体检一次、看病一次都告诉妹妹（姐姐给你看过了）');
    assert.match(calls.fish[1], /^姐姐给你看过了/);
    assert.equal(calls.mom.length + calls.owner.length, 0, '好了就不惊动妈妈和老大');
    ok('清掉卡住的锁：持锁的还活着不动；死了才删，删前留一份；给妹妹看完她知道');
  }

  {
    const { clinic, st, calls } = rig();
    st.openGivesChat = false; // 开了也没看到私信页 → 没好
    const r = await clinic.request({ who: 'fish', doWhat: '重开抖音私信窗口' });
    assert.equal(r.healed, false);
    assert.deepEqual(calls.open, [[9227, 'https://www.douyin.com/chat']]);
    assert.deepEqual(calls.close, [[9227, 'new']], '退回：只关自己开的那页');
    assert.equal(calls.mom.length, 1); assert.equal(calls.owner.length, 1);
    assert.match(calls.owner[0].text, /^〔看病·程序代发〕妹妹不舒服/);
    assert.ok(!/9227|127\.0\.0\.1/.test(calls.owner[0].text));
    const r2 = await clinic.request({ who: 'fish', doWhat: '重开抖音私信窗口' });
    assert.equal(r2.healed, false);
    const r3 = await clinic.request({ who: 'fish', doWhat: '重开抖音私信窗口' });
    assert.equal(r3.ok, false); assert.match(r3.text, /这一小时已经做过 2 次/);
    assert.equal(calls.open.length, 2, '第三次没再开');
    ok('没好：退回留底（只关刚开的页），给妈妈写信 + 给老大发 QQ；一小时最多两次');
  }

  {
    const { clinic, st, calls } = rig();
    st.tabs = null; // 浏览器没开：只开私信页的动作不开浏览器
    const r = await clinic.request({ who: 'sister', doWhat: '重开抖音私信窗口' });
    assert.equal(r.healed, false);
    assert.equal(calls.open.length, 0);
    assert.equal(calls.mom.length, 1);
    ok('抖音浏览器没开着：不去开浏览器，直接找妈妈和老大');
  }

  {
    const { clinic, st, calls } = rig();
    st.memUp = false;
    const r = await clinic.request({ who: 'sister', doWhat: '叫醒记忆服务' });
    assert.equal(calls.startMemory, 1); assert.equal(r.healed, true);
    const again = await clinic.request({ who: 'sister', doWhat: '叫醒记忆服务' });
    assert.equal(again.skipped, true, '已经好了就不再叫');
    const { clinic: c2, st: s2, calls: k2 } = rig({ memoryWakes: false });
    s2.memUp = false;
    const bad = await c2.request({ who: 'sister', doWhat: '叫醒记忆服务' });
    assert.equal(bad.healed, false); assert.match(bad.text, /停在原样/);
    assert.equal(k2.mom.length, 1);
    ok('叫醒记忆服务：没在听才叫；叫不起来停在原样、找妈妈');
  }

  {
    const { clinic, st, calls } = rig();
    st.errors = Array.from({ length: 6 }, () => ({ tool: 'qq_send_message', why: '超时' }));
    const r = await clinic.request({ who: 'fish', doWhat: '重开QQ工具进程' });
    assert.deepEqual(calls.kill, [100], '只停她那个工具进程，桥接（50）不碰');
    assert.equal(r.healed, true);
    assert.match(r.text, /重开了工具进程/);
    const { clinic: c2, st: s2, calls: k2 } = rig({ respawn: false });
    s2.errors = st.errors;
    const bad = await c2.request({ who: 'fish', doWhat: '重开QQ工具进程' });
    assert.equal(bad.healed, false); assert.deepEqual(k2.kill, [100]);
    assert.equal(k2.mom.length, 1);
    const { clinic: c3, st: s3, calls: k3 } = rig();
    s3.procs = [{ pid: 50, cmd: 'node src/bridge.js' }]; // 姐姐没在说话，没有工具进程是正常的
    const sk = await c3.request({ who: 'sister', doWhat: '重开QQ工具进程' });
    assert.equal(sk.skipped, true); assert.equal(k3.kill.length, 0);
    ok('重开QQ工具进程：只停自己那个，等它重新起来；起不来不再试、找妈妈；姐姐没在说话不用动');
  }

  {
    const { clinic, calls } = rig();
    const sNotes = [];
    const facts = [];
    const busy = await clinic.feelUnwell({ text: '老是想不起东西', placeKey: 'private:1', nowFact: (...a) => facts.push(a), sister: { now: async () => ({ busy: true }), midNote: (t) => { sNotes.push(t);

 return true; } } });
    assert.match(busy.text, /正在说话/);
    assert.match(sNotes[0], /妹妹说她不舒服：老是想不起东西/);
    assert.deepEqual(facts[0], ['sister', '妹妹说她不舒服：老是想不起东西', '妹妹']);
    let woke = 0;
    const idle = await clinic.feelUnwell({ text: '抖音私信收不到', nowFact: () => {}, sister: { now: async () => ({ busy: false }), wake: async () => { woke += 1;

 return { ok: true }; } } });
    assert.match(idle.text, /叫醒她了/); assert.equal(woke, 1);
    const gone = await clinic.feelUnwell({ text: '工具老报错', placeKey: 'private:1', nowFact: () => {}, sister: { now: async () => null } });
    assert.match(gone.text, /写信/);
    assert.equal(calls.mom.length, 1); assert.equal(calls.mom[0].placeKey, 'private:1');
    assert.equal(calls.owner.length, 1);
    const capped = await clinic.feelUnwell({ text: '还是不舒服', nowFact: () => {}, sister: { now: async () => ({ busy: true }), midNote: () => true } });
    assert.equal(capped.ok, false, '一小时最多递三次');
    ok('妹妹不舒服：姐姐在说话递进去、没说话叫醒、没接上找妈妈和老大；当下给姐姐记一条');
  }

  {
    const { clinic, dir } = rig();
    await clinic.request({ who: 'fish', doWhat: '体检' });
    await clinic.feelUnwell({ text: '有点晕', nowFact: () => {}, sister: { now: async () => ({ busy: true }), midNote: () => true } });
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ clinic: { enabled: false } }));
    const o = clinicOrgan(dir, 'fish');
    assert.equal(o.enabled, false);
    assert.deepEqual(o.list.map((r) => r.kind), ['unwell', 'checkup']);
    assert.deepEqual(clinicOrgan(dir, 'sister').list, []);
    ok('控制台「看病记录」：按被看的人分，新的在前，带开关状态');
  }

  {
    const fishSrc = fs.readFileSync(new URL('../src/mcp-snowluma-safe.js', import.meta.url), 'utf8');
    const sisSrc = fs.readFileSync(new URL('../sister/qq-mcp.mjs', import.meta.url), 'utf8');
    assert.match(fishSrc, /if \(cfg\.clinic\?\.enabled === true\) \{\n {2}server\.tool\(\n {4}FEEL_UNWELL_TOOL\.name/);
    assert.match(sisSrc, /if \((?:IS_SISTER && )?rootCfgClinicOn\(\)\) \{(?: \/\/[^\n]*)?\n {2}server\.tool\(\n {4}CLINIC_TOOL\.name/);
    assert.ok(!/CLINIC_TOOL/.test(fishSrc), '妹妹没有体检和看病工具');
    assert.ok(!/FEEL_UNWELL_TOOL\b(?!_SANMEI)/.test(sisSrc), '大姐那份没有妹妹的 feel_unwell');
    assert.match(sisSrc, /if \(!IS_SISTER && rootCfgClinicOn\(\)\) \{\n {2}server\.tool\(\n {4}FEEL_UNWELL_TOOL_SANMEI\.name/, '三妹的 feel_unwell 只在她那份进程里');
    assert.match(sisSrc, /z\.enum\(\['我', '妹妹', '三妹'\]\)/, '大姐的 clinic 能选三妹');
    const cfg = JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
    assert.equal(typeof cfg.clinic?.enabled, 'boolean', '配置里有开关（11-05 写的是关，11-14 由妈妈打开）');
    ok('工具开关：关着时两边都不注册；妹妹只有 feel_unwell；配置里有开关');
  }

  // ── 12-16 三妹：大姐能给她体检、动手（只两样），她自己不能动手；她不舒服递给大姐，二姐当下知道一声 ──
  {
    const { clinic, calls, st, dir } = rig({ onKill: (pid, st2, d) => { st2.procs = [...st2.procs, { pid: 303, cmd: 'node qq-mcp.mjs' }]; fs.writeFileSync(path.join(d, 'qq-mcp.pid'), '303'); } });
    st.procs = [...st.procs, { pid: 300, cmd: String.raw`"C:\node.exe"  sanmei.mjs ` }, { pid: 301, cmd: String.raw`node D:\qq-bridge\sister\qq-mcp.mjs` }, { pid: 302, cmd: String.raw`node D:\qq-bridge\sister\qq-mcp.mjs` }];
    fs.writeFileSync(path.join(dir, 'qq-mcp.pid'), '302');
    const c = await clinic.request({ who: 'sanmei', doWhat: '体检' });
    assert.match(c.text, /体检单（三妹/);
    assert.match(c.text, /她的程序：在跑/);
    assert.match(c.text, /QQ 工具进程在/);
    assert.ok(!/抖音|锁/.test(c.text), '三妹的体检单里没有抖音和锁');
    assert.match(calls.sanmei[0], /大姐给你做了个体检/);
    assert.equal(calls.fish.length, 0);
    assert.equal((await clinic.request({ who: 'sanmei', doWhat: '清掉卡住的锁' })).ok, false, '三妹没有锁');
    assert.equal((await clinic.request({ who: 'sanmei', doWhat: '重开抖音私信窗口' })).ok, false, '三妹没有抖音');
    assert.equal((await clinic.request({ who: 'sanmei', doWhat: '体检', by: 'sanmei' })).ok, false, '能动手的只有大姐');
    st.errors = Array.from({ length: 7 }, () => ({ tool: 'qq_send', why: 'timeout' }));
    const t = await clinic.request({ who: 'sanmei', doWhat: '重开QQ工具进程' });
    assert.deepEqual(calls.kill, [302], '只停三妹那份（按她的 pid 文件认），不碰大姐那份 301');
    assert.equal(t.ok, true); assert.equal(t.healed, true, '她的工具箱拉起新的（pid 文件换成新号）就算好了');
    assert.match(calls.sanmei.at(-1), /大姐给你看过了——重开QQ工具进程/);
    ok('三妹：大姐能体检、重开她的工具进程（按 pid 认，不碰大姐那份）；没有抖音和锁；别人不能给她看');
  }

  {
    const { clinic, calls } = rig();
    const facts = [];
    const sNotes = [];
    const u = await clinic.feelUnwell({ from: 'sanmei', text: '工具老报错', placeKey: 'private:1', nowFact: (...a) => facts.push(a), sister: { now: async () => ({ busy: true }), midNote: (t) => { sNotes.push(t);

 return true; } } });
    assert.match(u.text, /跟大姐说了/);
    assert.match(sNotes[0], /三妹说她不舒服：工具老报错。想给她看看，就用 clinic（who=三妹/);
    assert.deepEqual(facts[0], ['sister', '三妹说她不舒服：工具老报错', '三妹']);
    assert.deepEqual(facts[1], ['fish', '三妹说她不舒服：工具老报错（跟大姐说了）', '三妹'], '二姐知道一声');
    const f2 = [];
    await clinic.feelUnwell({ text: '头疼', nowFact: (...a) => f2.push(a), sister: { now: async () => ({ busy: true }), midNote: () => true } });
    assert.deepEqual(f2[1], ['sanmei', '二姐说她不舒服：头疼（跟大姐说了）', '二姐'], '妹妹不舒服三妹也知道一声');
    const gone = await clinic.feelUnwell({ from: 'sanmei', text: '想不起东西', nowFact: () => {}, sister: { now: async () => null } });
    assert.match(gone.text, /大姐这会儿没接上/);
    assert.equal(calls.mom.at(-1).who, 'sanmei'); assert.equal(calls.owner.at(-1).who, 'sanmei');
    for (let i = 0; i < 2; i++) await clinic.feelUnwell({ from: 'sanmei', text: '还是不舒服', nowFact: () => {}, sister: { now: async () => ({ busy: true }), midNote: () => true } });
    assert.equal((await clinic.feelUnwell({ from: 'sanmei', text: '还不舒服', nowFact: () => {}, sister: { now: async () => ({ busy: true }), midNote: () => true } })).ok, false, '三妹一小时最多三次');
    assert.equal((await clinic.feelUnwell({ text: '妹妹这边', nowFact: () => {}, sister: { now: async () => ({ busy: true }), midNote: () => true } })).ok, true, '次数各算各的');
    ok('三妹不舒服：递给大姐（在说话递进去），二姐当下知道一声；大姐没接上找妈妈和老大；次数各算各的');
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`全部通过：${passed} 组`);

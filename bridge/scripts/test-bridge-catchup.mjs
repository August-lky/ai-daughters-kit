// 2026-12-17 桥接停着时漏掉的话（src/chat-catchup.js）：连上后只补「停着那段」小房子、老爹私聊里别人说的；
// 头一回只记底；连上后先到的新消息不算漏、不重补；她自己发的、太久以前的不补；外面的群不补；重启不丢底。
// 全是假的 OneBot 记录，不碰真 QQ。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCatchup, catchupNote } from '../src/chat-catchup.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catchup-'));
const file = path.join(dir, 'chat-catchup.json');
const HOUSE = 'group:111', OWNER = 'private:222', OUT = 'group:999';
const T0 = Date.UTC(2026, 11, 16, 9, 50); // 17:50 北京
const msg = (id, sec, uid, text) => ({ message_id: id, time: Math.floor((T0 + sec * 1000) / 1000), sender: { user_id: uid, nickname: `n${uid}` }, message: [{ type: 'text', data: { text } }] });

function rig({ history = {}, now = T0 } = {}) {
  const st = { now, history, missed: [] };
  const c = createCatchup({
    file, keys: () => [HOUSE, OWNER], now: () => st.now, selfId: () => '1000',
    fetchHistory: async (key) => { if (key === 'group:bad') throw new Error('x'); return st.history[key] || []; },
    onMissed: async (key, evs) => { st.missed.push([key, evs.map((e) => e.message_id)]); }
  });

  return { c, st };
}

try {
  {
    const { c, st } = rig({ history: { [HOUSE]: [msg(1, -600, 333, '早先的')] } });
    c.arm();
    const r = await c.run();
    assert.deepEqual(r, {}, '头一回没有底：只记底，不补');
    assert.equal(st.missed.length, 0);
    ok('头一回：只记底，以前的不算漏');
  }

  {
    // 停机前最后见到 id 2（-200 秒），停着时来了 3、4（三妹、大姐）、5 是她自己发的；连上后 6 又实时到了
    let { c } = rig();
    c.seen(HOUSE, msg(2, -200, 333, '停之前'));
    c.seen(OUT, msg(90, -100, 444, '外面的群'));
    c.flush();
    ({ c } = rig({ now: T0 + 300e3 })); // 重启：新的实例从文件读底
    const r0 = rig({ now: T0 + 300e3 });
    const { st } = r0;
    ({ c } = r0);
    st.history[HOUSE] = [msg(2, -200, 333, '停之前'), msg(3, -100, 333, '饭好啦，鲸鲸快来'), msg(4, -90, 555, '软就成'), msg(5, -80, 1000, '她自己'), msg(6, 310, 333, '连上后的')];
    st.history[OWNER] = [msg(7, -50, 222, '老爹在停着时说的')];
    c.arm();
    st.now = T0 + 315e3;
    c.seen(HOUSE, msg(6, 310, 333, '连上后的')); // 连上后实时到的新消息：不能把底往后推
    const r = await c.run();
    assert.deepEqual(r[HOUSE].map((m) => m.message_id), [3, 4], '只补停着时别人说的（不含她自己、不含停之前、不含连上后的）');
    assert.equal(r[OWNER], undefined, '老爹私聊头一回只记底');
    assert.ok(!(OUT in c.book()), '外面的群不记');
    const again = await c.run();
    assert.deepEqual(again, {}, '补过的不重补');
    ok('补停着那段：别人说的按时间先后；她自己的、停之前的、连上后实时到的都不算；补过不重补；外面的群不管');
  }

  {
    const { c, st } = rig({ now: T0 + 8 * 3600e3 });
    c.seen(OWNER, msg(20, 0, 222, '底'));
    st.history[OWNER] = [msg(21, 60, 222, '七个多钟头前'), msg(22, 8 * 3600 - 600, 222, '十分钟前')];
    c.arm();
    const r = await c.run();
    assert.deepEqual(r[OWNER].map((m) => m.message_id), [22], '六小时以前的不补');
    ok('太久以前的不补（六小时）');
  }

  {
    const t = catchupNote('小房子', [{ at: T0 + 120e3, who: '三妹', text: '饭好啦，鲸鲸快来' }]);
    assert.match(t, /那几分钟小房子里说的这些你没收到/);
    assert.match(t, /- 17:52 三妹：饭好啦，鲸鲸快来/);
    assert.match(t, /回不回、怎么回你自己定/);
    ok('递给她的那段：北京时间、谁说的、原话；回不回她定');
  }

  {
    const src = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
    assert.match(src, /bot\.onGroupMessage\(async \(event\) => \{\n {4}chatCatchup\.seen\(/, '群消息一进来先记见过');
    assert.match(src, /bot\.onPrivateMessage\(async \(event\) => \{(?:\n {4}\/\/[^\n]*)*\n {4}chatCatchup\.seen\(/, '私聊一进来先记见过');
    assert.match(src, /log\(`SnowLuma 已连接：\$\{connectedUrl\}`\);\n[^\n]*\n {4}chatCatchup\.arm\(\);/, '连上那一刻记底');
    const block = src.slice(src.indexOf('const chatCatchup = createCatchup('), src.indexOf('bot.onPrivateMessage('));
    assert.ok(!/handleIncoming\(/.test(block), '补的不走 handleIncoming');
    assert.match(block, /chatLogNote\(key, who, text, at \+/, '补进聊天记录用消息自己的时间');
    assert.match(block, /sleepState\.sleeping/, '睡着就只记下，醒来再说');
    assert.match(src, /reason === 'catchup'/, '唤醒说明里有这一种');
    ok('桥接接线：收消息先记见过、连上记底、补的只记聊天记录和递一段话、睡着不叫醒');
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`全部通过：${passed} 组`);

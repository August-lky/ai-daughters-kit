// 跨会话的「同一个她」（2026-10-31 老大）：老大私聊那个会话的令牌可以替她动别的会话（唤醒设置 / 发话 / 看未读和最近消息……），
// 群会话的令牌照旧只能动自己；控制台接口、等消息、记忆等不在口子里的一律不放。
// 走真实的桥接 HTTP 回调（audit-bridge-harness 里的 VM），隔离文件、假的 QQ，不碰任何真进程。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const OWNER = 'private:123';
const GROUP = 'group:456';
const OTHER_GROUP = 'group:789';
const STRANGER = 'private:555';
const SISTER = 'private:777';
const ACTIVE = { mode: 'active' };
let failures = 0;

async function test(name, run) {
  const logs = [];
  const h = await bridgeHarness({
    config: {
      allow: { private: ['123', '555', '777'], groups: ['456', '789'] },
      knownPeople: { 777: '克劳德姐姐' },
      socialV2: { proactive: { enabled: false }, sticker: { enabled: false }, wake: { preSleepWaitEnabled: false } }
    },
    globals: { console: { log: (line) => logs.push(String(line)), error() {} } }
  });
  h.setMode('reserved2');

  for (const key of [OWNER, GROUP, OTHER_GROUP, STRANGER, SISTER]) h.getSocialV2State(key);

  const tokenOf = (key) => h.getSocialV2State(key).agentToken;
  const server = h.startConsoleServer();

  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));

  // as：'owner' / 'group' / 'other' 之类的会话 key；也可以 { token } 直接给令牌；admin=true 不带令牌（控制台）
  const request = (route, { key, body, as, token, admin = false, query = '' } = {}) => new Promise((resolve, reject) => {
    const headers = { 'x-console-token': 'fixture-console-token' };

    if (!admin) headers['x-agent-token'] = token ?? tokenOf(as);
    if (body !== undefined) headers['content-type'] = 'application/json';

    const path = `${route.startsWith('/') ? route : `/api/socialV2/${route}`}${key ? `?key=${encodeURIComponent(key)}${query}` : ''}`;
    const req = http.request({ hostname: '127.0.0.1', port: server.address().port, path, method: body === undefined ? 'GET' : 'POST', headers }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => { try { resolve({ status: res.statusCode, data: JSON.parse(data) }); } catch (error) { reject(error); } });
    });
    req.on('error', reject);
    req.setTimeout(4000, () => req.destroy(new Error('fixture HTTP request timed out')));
    req.end(body === undefined ? undefined : JSON.stringify({ key, ...body }));
  });
  const append = (key, text) => {
    h.appendSocialV2Message(key, 'fixture-person', text, text, false, false, `m-${h.getSocialV2State(key).lastUnreadSeq + 1}`, [], '789', []);

    return h.getSocialV2State(key).lastUnreadSeq;
  };

  try { await run({ h, request, append, tokenOf, logs }); console.log('PASS', name); }
  catch (error) { failures++; console.error('FAIL', name, error.stack); }
  finally { await new Promise((resolve) => server.close(resolve)); await h.close(); }
}

await test('老大私聊的令牌能改群里的唤醒设置，而且不顺手把群里的未读标成已读', async ({ h, request, append }) => {
  append(GROUP, '群友说了一句');
  const r = await request('wake-config', { key: GROUP, as: OWNER, body: { config: ACTIVE, throughSeq: 1 } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(h.getSocialV2State(GROUP).wakeConfig.mode, 'active', '群那边的唤醒设置改了');
  assert.equal(r.data.markedCount, 0, '跨会话只改设置，不确认未读');
  assert.equal(h.getSocialV2State(GROUP).unread.length, 1, '群里的未读还在');
  assert.match(r.data.crossSession, /替自己动了/, '回包里告诉她这是替自己动了别处');
});

await test('老大私聊的令牌能往群里发话（不被「发送前看一眼」压住），消息真的发到群里', async ({ h, request, logs }) => {
  const r = await request('send-message', { key: GROUP, as: OWNER, body: { messages: ['老大让我来群里说一声：晚上好'] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.sent, 1);
  assert.equal(r.data.preSendCheck, undefined);
  assert.ok(h.calls.http.some((c) => c.url.endsWith('send_group_msg') && String(c.body?.group_id) === '456' && /晚上好/.test(JSON.stringify(c.body))), '群里真的发了');
  assert.ok(logs.some((l) => l.includes('[xsession]') && l.includes('send-message')), '日志里记了一笔跨会话操作');
  assert.match(r.data.crossSession, /往别处发话/);
});

await test('老大私聊的令牌能看群里的未读和最近消息，但只是看一眼：群那边不记成「看过了」', async ({ h, request, append }) => {
  append(GROUP, '第一条');
  append(GROUP, '第二条');
  const unread = await request('unread', { key: GROUP, as: OWNER });
  assert.equal(unread.status, 200, JSON.stringify(unread.data));
  assert.equal(unread.data.messages.length, 2);
  assert.equal(unread.data.readThroughSeq, 0, '没有把群里的水位推进');
  assert.equal(h.getSocialV2State(GROUP).modelSeenSeqs?.size ?? 0, 0, '群那边没记成模型看过');
  assert.equal(unread.data.elsewhereNotes, undefined, '不往群那边消费「别处的事」');
  const recent = await request('recent', { key: GROUP, as: OWNER });
  assert.equal(recent.status, 200);
  assert.equal(h.getSocialV2State(GROUP).modelSeenSeqs?.size ?? 0, 0);
  const state = await request('state', { key: GROUP, as: OWNER });
  assert.equal(state.status, 200);
  assert.equal(state.data.unreadCount, 2);
});

await test('读类动作不读别人的私聊（陌生人的），认得的人（姐姐）和群可以；发话不受这条限制', async ({ request, append }) => {
  append(STRANGER, '陌生人的悄悄话');
  assert.equal((await request('unread', { key: STRANGER, as: OWNER })).status, 403);
  assert.equal((await request('recent', { key: STRANGER, as: OWNER })).status, 403);
  assert.equal((await request('state', { key: STRANGER, as: OWNER })).status, 403);
  assert.equal((await request('unread', { key: SISTER, as: OWNER })).status, 200, '姐姐的私聊可以看');
  assert.equal((await request('unread', { key: OTHER_GROUP, as: OWNER })).status, 200, '别的群可以看');
  const send = await request('send-message', { key: STRANGER, as: OWNER, body: { messages: ['你好'] } });
  assert.equal(send.status, 200, '往别人私聊发话是老大私聊说了算的事，照发');
});

await test('群里的令牌动不了老大私聊、也动不了别的群：设置、发话、读，一律 403', async ({ h, request, append }) => {
  append(OWNER, '老大的悄悄话');
  const before = JSON.stringify(h.getSocialV2State(OWNER).wakeConfig);

  for (const target of [OWNER, OTHER_GROUP, SISTER]) {
    assert.equal((await request('wake-config', { key: target, as: GROUP, body: { config: ACTIVE } })).status, 403, `wake-config → ${target}`);
    assert.equal((await request('send-message', { key: target, as: GROUP, body: { messages: ['偷偷发'] } })).status, target === SISTER ? 200 : 403, `send-message → ${target}（姐姐的私聊本来就是认得的人，老规矩，不在这次放开里）`);
    assert.equal((await request('unread', { key: target, as: GROUP })).status, 403, `unread → ${target}`);
    assert.equal((await request('recent', { key: target, as: GROUP })).status, 403, `recent → ${target}`);
    assert.equal((await request('state', { key: target, as: GROUP })).status, 403, `state → ${target}`);
    assert.equal((await request('group-card', { key: target, as: GROUP, body: { card: 'x' } })).status, 403, `group-card → ${target}`);
    assert.equal((await request('send-burst', { key: target, as: GROUP, body: { messages: ['a'] } })).status, target === SISTER ? 200 : 403, `send-burst → ${target}`);
  }

  assert.equal(JSON.stringify(h.getSocialV2State(OWNER).wakeConfig), before, '老大私聊的设置没被动');
  assert.equal(h.getSocialV2State(OWNER).unread.length, 1, '老大私聊的未读没被动');
});

await test('群里的令牌读不到老大私聊的原话（不经 unread / recent / state，也不经令牌互换）', async ({ request, append, tokenOf }) => {
  append(OWNER, '只给她一个人听的话');

  for (const route of ['unread', 'recent', 'state']) {
    const r = await request(route, { key: OWNER, as: GROUP });
    assert.equal(r.status, 403, route);
    assert.ok(!JSON.stringify(r.data).includes('只给她一个人听的话'), `${route} 的回包里不能带出原话`);
  }

  // 假令牌 / 令牌多抄两位以上 / 空令牌：都不行
  assert.equal((await request('unread', { key: OWNER, token: 'not-a-real-token' })).status, 403);
  assert.equal((await request('unread', { key: OWNER, token: `${tokenOf(GROUP)}zz!` })).status, 403);
});

await test('不在表里的动作老大私聊的令牌也不能跨：标已读、等消息、记忆、控制台接口、管理类', async ({ request, append }) => {
  append(GROUP, '群里一句话');
  const denyCross = [
    ['mark-read', { key: GROUP, body: {} }],
    ['wait', { key: GROUP, body: { maxWaitMs: 100 } }],
    ['memory-append', { key: GROUP, body: { category: 'activeTopic', content: 'x' } }],
    ['memory-clear', { key: GROUP, body: { category: 'activeTopic' } }],
    ['group-manage', { key: GROUP, body: { action: 'mute' } }],
    ['go-to', { key: GROUP, body: { target: OWNER, note: 'x' } }],
    ['config', { key: GROUP, body: {} }],
    ['reset', { key: GROUP, body: {} }],
    ['wake', { key: GROUP, body: {} }],
    ['repair-move', { key: GROUP, body: {} }],
    ['initial-prompt', { key: GROUP, body: { text: 'x' } }]
  ];

  for (const [route, opts] of denyCross) {
    const r = await request(route, { as: OWNER, ...opts });
    assert.equal(r.status, 403, `${route} 必须不放开，实际 HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
  }

  for (const path of ['/api/roles', '/api/whitelist', '/api/restart', '/api/console/token', '/api/role', '/api/dsh/model']) {
    const r = await request(path, { as: OWNER, body: path === '/api/roles' ? undefined : {} });
    assert.equal(r.status, 403, `${path} 对任何会话令牌都不放开`);
  }

  assert.equal((await request('mark-read', { as: OWNER, key: GROUP, body: {} })).status, 403);
});

await test('目标必须是已有的会话：老大私聊的令牌也不能凭空造出一个会话', async ({ h, request }) => {
  const r = await request('wake-config', { key: 'group:999', as: OWNER, body: { config: ACTIVE } });
  assert.equal(r.status, 403);
  assert.equal(h.socialV2.conversations.has('group:999'), false, '没有因此多出一个会话');
  const bad = await request('wake-config', { key: 'group:abc', as: OWNER, body: { config: ACTIVE } });
  assert.equal(bad.status, 403);
});

await test('目标不在当前模式的白名单里，老大私聊的令牌也过不了（各端点自己的把关照旧）', async ({ h, request }) => {
  h.cfg.allow.groups = ['789'];
  const r = await request('send-message', { key: GROUP, as: OWNER, body: { messages: ['hi'] } });
  assert.equal(r.status, 403);
  h.cfg.allow.groups = ['456', '789'];
  h.socialV2.paused = true;
  assert.equal((await request('send-message', { key: GROUP, as: OWNER, body: { messages: ['hi'] } })).status, 403, '暂停时照旧全拒');
  h.socialV2.paused = false;
});

await test('敏感词、限频照旧管着跨会话发话', async ({ h, request }) => {
  const fakeKey = ['sk-', 'abcdefghijklmnopqrstuvwxyz0123456789'].join(''); // 拆开写：免得备份 / 公开仓库的扫描把这个假密钥当成真的
  const sens = await request('send-message', { key: GROUP, as: OWNER, body: { messages: [`我的密码是 password=abc123456 ${fakeKey}`] } });
  assert.notEqual(sens.status, 200, '含敏感信息的话不能借跨会话发出去');
  assert.equal(h.calls.http.filter((c) => /send_(group|private)_msg$/.test(c.url)).length, 0, '一条都没发出去');
});

await test('旧的同会话调用照常：群自己的令牌改自己的设置（带水位确认未读）、老大私聊发自己、控制台不带令牌改设置', async ({ h, request, append }) => {
  append(GROUP, '一条');
  const read = await request('unread', { key: GROUP, as: GROUP });
  assert.equal(read.status, 200);
  assert.equal(read.data.readThroughSeq, 1, '自己看自己的，水位照推');
  const cfg = await request('wake-config', { key: GROUP, as: GROUP, body: { config: ACTIVE, throughSeq: read.data.readThroughSeq } });
  assert.equal(cfg.status, 200);
  assert.equal(cfg.data.markedCount, 1, '同会话：设置的同时确认未读，老规矩');
  assert.equal(cfg.data.crossSession, undefined, '同会话的回包里没有跨会话的话');
  const send = await request('send-message', { key: OWNER, as: OWNER, body: { messages: ['我在老大私聊里说话'] } });
  assert.equal(send.status, 200);
  assert.equal(send.data.crossSession, undefined);
  const admin = await request('wake-config', { key: GROUP, admin: true, body: { config: { mode: 'diving', infinite: true, triggers: { atMention: true } } } });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  assert.equal(h.getSocialV2State(GROUP).wakeConfig.mode, 'diving');
});

await test('其他放开的动作（作息、状态、群名片、下次醒来、表情、拍一拍）不会被令牌这一关挡：不是 403 就行（后面是 QQ 假桩）', async ({ request }) => {
  const cases = [
    ['next-wake', { key: GROUP, body: { minutes: 30, note: '去看看' } }, 200],
    ['sleep', { key: GROUP, query: '' }, null],
    ['status', { key: GROUP, body: { wording: '在发呆' } }, null],
    ['group-card', { key: GROUP, body: { card: '小鲸鱼', groupId: '456' } }, null]
  ];

  for (const [route, opts, want] of cases) {
    const r = await request(route, { as: OWNER, ...opts });
    assert.notEqual(r.status, 403, `${route} 跨会话应过令牌这一关，实际 ${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);

    if (want) assert.equal(r.status, want, route);
  }

  // 同样的动作，群令牌指向别处仍是 403
  for (const [route, opts] of [['next-wake', { key: OWNER, body: { minutes: 30 } }], ['status', { key: OWNER, body: { wording: 'x' } }], ['group-card', { key: OTHER_GROUP, body: { card: 'x' } }]]) {
    assert.equal((await request(route, { as: GROUP, ...opts })).status, 403, `群令牌 ${route} → 别处`);
  }
});

await test('静态检查：口子表里没有控制台 / 管理 / 记忆类路径，反方向没有特例', async () => {
  const src = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
  const start = src.indexOf('const OWNER_REACH_V2 = new Map([');
  const end = src.indexOf(']);', start);
  assert.ok(start > 0 && end > start, '找到 OWNER_REACH_V2 表');
  const table = src.slice(start, end);
  const paths = [...table.matchAll(/\['(\/api\/[^']+)'/g)].map((m) => m[1]);
  assert.ok(paths.length >= 10);

  for (const p of paths) {
    assert.ok(p.startsWith('/api/socialV2/'), p);
    assert.ok(!/config$|reset|states|activity|initial-prompt|repair|feedback|tool-log|memory|mark-read|wait|\/wake$|group-manage|go-to|move-house/.test(p.replace('wake-config', '').replace('next-wake', '')), `不该放开：${p}`);
  }

  // 判断函数里必须同时检查「是老大私聊的令牌」和「在表里」
  const fnStart = src.indexOf('const agentMayActOn = ');
  const fn = src.slice(fnStart, src.indexOf('\n    };', fnStart));
  assert.match(fn, /OWNER_REACH_V2\.get/);
  assert.match(fn, /from !== owner/);
});

if (failures) { console.error(`\n${failures} 组失败`); process.exit(1); }

console.log('\n跨会话测试全部通过');

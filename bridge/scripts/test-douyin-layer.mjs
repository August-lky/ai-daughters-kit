// 抖音新层（src/douyin/）测试：本机无头 Edge（临时资料目录、系统随机端口）+ 本地假页面。
// 不碰真窗口：跑前跑后核对专用 Edge（命令行带 .dsh\douyin-browser\）的进程号和 9227 上的页签一样。
// 用法：node scripts/test-douyin-layer.mjs
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFake, SELF } from './fixtures/douyin-fake.mjs';
import { DouyinPage, PageError } from '../src/douyin/page.js';
import { People } from '../src/douyin/people.js';
import { parsePublish, parseComments, parseFeed, parseVideo, person } from '../src/douyin/parse.js';
import { runShadow, newVideoIds } from '../src/douyin/shadow.js';
import { ensureEdge, ensureWindows, ensureChat, closeWatch, guardOnce, alive, wakeEdge } from '../src/douyin/sister-edge.js';
import { markUse } from '../src/douyin/edge-use.js';
import { Browser } from '../src/douyin/cdp.js';
import { lookOnce, startSisterShadow, takeLock } from '../src/douyin/sister-shadow.js';
import net from 'node:net';

const NL = String.fromCharCode(10);
const EDGE ='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name} ${detail}`); } };

function liveEdge() {
  const ps = "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | ? { $_.CommandLine -like '*\\.dsh\\douyin-browser\\*' -and $_.CommandLine -notlike '*--type=*' } | % { $_.ProcessId }";
  try { return execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim().split(/\s+/).filter(Boolean).sort().join(','); } catch { return 'unknown'; }
}
async function livePages() { try { const list = (await (await fetch('http://127.0.0.1:9227/json/list', { signal: AbortSignal.timeout(2000) })).json()).filter(t => t.type === 'page'); return { pages: list.map(t => t.id).sort().join(','), urls: list.map(t => t.url) }; } catch { return { pages: 'none', urls: [] }; } }

const before = { edge: liveEdge(), ...(await livePages()) };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-layer-'));
const edge = spawn(EDGE, ['--headless=new', `--user-data-dir=${dir}`, '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--window-size=1400,1000', 'about:blank'], { stdio: 'ignore' });
let port = 0;
for (let i = 0; i < 100 && !port; i++) { await new Promise(r => setTimeout(r, 100)); try { port = Number(fs.readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch {} }
if (!port || port === 9227 || port === 9228) { console.log('测试 Edge 没起来或端口撞了，停'); edge.kill(); process.exit(1); }
const fake = await startFake();
const open = name => DouyinPage.open({ port, name, origin: fake.origin, waitScale: 1 });

try {
  console.log('读');
  const page = await open('deepseek-douyin-test-a');
  const detail = await page.openVideo('7001');
  check('打开作品：从接口拿到作者和文案', detail.id === '7001' && detail.author.secUid === 'SEC_S1' && detail.desc.includes('7001'), JSON.stringify(detail).slice(0, 200));
  const list = await page.comments({ videoId: '7001' });
  check('读评论：走接口、带作者编号', list.source === 'api' && list.comments.length === 2 && list.comments[0].user.uid === '300', JSON.stringify(list).slice(0, 200));
  check('读评论：标签文字不混进正文（接口）', list.comments[0].text === '第一条' && list.comments[0].label === '作者赞过');

  console.log('发评论');
  fake.state.mode = 'ok';
  const sent = await page.comment({ videoId: '7001', text: '这段好舒服' });
  check('发评论：回执里有编号、作者是她自己', sent.status === 'sent' && sent.comment.cid && sent.comment.user.uid === SELF.uid, JSON.stringify(sent));
  check('短评论（少于 8 个字）也能核对上', sent.status === 'sent' && [...'这段好舒服'].length < 8);
  const wrong = await page.comment({ videoId: '9999', text: '不该发' });
  check('作品对不上就不发', wrong.status === 'not-sent' && fake.state.published.length === 1, JSON.stringify(wrong));

  fake.state.mode = 'fail';
  const refused = await page.comment({ videoId: '7001', text: '再来一句' });
  check('抖音拒绝时照抄原因、算没发', refused.status === 'not-sent' && /太频繁/.test(refused.reason), JSON.stringify(refused));
  await page.close();

  fake.state.mode = 'hang';
  const page2 = await open('deepseek-douyin-test-b');
  await page2.openVideo('7002');
  await page2.comments({ videoId: '7002' });
  page2.waitScale = 0.2; // 回执等 15 秒缩成 3 秒
  const hung = await page2.comment({ videoId: '7002', text: '等不到回执' });
  check('没回执也没看到 → 不确定，不重点', hung.status === 'uncertain' && fake.state.published.length === 1, JSON.stringify(hung));
  page2.waitScale = 1;
  await page2.close();

  console.log('回复和 @');
  fake.state.mode = 'ok';
  const page3 = await open('deepseek-douyin-test-c');
  await page3.openVideo('7003');
  await page3.comments({ videoId: '7003' });
  const reply = await page3.comment({ videoId: '7003', text: '回你一句', replyTo: '5001' });
  check('回复：回执里指向那条评论', reply.status === 'sent' && reply.comment.replyTo === '5001', JSON.stringify(reply));
  await page3.close();
  const page4 = await open('deepseek-douyin-test-d');
  await page4.openVideo('7004');
  await page4.comments({ videoId: '7004' });
  const at = await page4.comment({ videoId: '7004', text: '@老爹 快来看', mentions: [{ nickname: '老爹', uid: '100', secUid: 'SEC_OWNER' }] });
  check('@ 人：同名两个人里按编号选对', at.status === 'sent' && at.comment.mentions.some(m => m.uid === '100') && !at.comment.mentions.some(m => m.uid === '301'), JSON.stringify(at));
  const atMiss = await page4.comment({ videoId: '7004', text: '@没这人 你好', mentions: [{ nickname: '没这人', uid: '555', secUid: 'SEC_X' }] });
  check('@ 不到的人就不发', atMiss.status === 'not-sent' && /@ 不到/.test(atMiss.reason), JSON.stringify(atMiss));
  await page4.close();

  console.log('点赞收藏关注、下一条');
  const page5 = await open('deepseek-douyin-test-e');
  await page5.openVideo('7005');
  const like1 = await page5.toggle('digg', { videoId: '7005', on: true });
  const like2 = await page5.toggle('digg', { videoId: '7005', on: true });
  check('点赞：点上了；再要一次不会点成取消', like1.status === 'done' && like2.status === 'already' && fake.state.liked === true, JSON.stringify([like1, like2]));
  const unlike = await page5.toggle('digg', { videoId: '7005', on: false });
  check('取消点赞', unlike.status === 'done' && fake.state.liked === false, JSON.stringify(unlike));
  const fav = await page5.toggle('collect', { videoId: '7005' });
  const follow = await page5.toggle('follow', { videoId: '7005' });
  check('收藏、关注', fav.status === 'done' && follow.status === 'done' && fake.state.collected && fake.state.follow === 1, JSON.stringify([fav, follow]));
  await page5.tab.goto(`${fake.origin}/?recommend=1`);
  await new Promise(r => setTimeout(r, 300));
  const next = await page5.next();
  check('下一条：换到了另一条，带作者', next.id === '222' && next.author.uid === '300', JSON.stringify(next).slice(0, 160));
  await page5.close();

  console.log('页面级');
  fake.state.mode = 'verify';
  const page6 = await open('deepseek-douyin-test-f');
  let pageError = null;
  try { await page6.openVideo('7006'); } catch (error) { pageError = error; }
  check('弹验证码是页面级错误，不算到这条头上', pageError instanceof PageError && pageError.kind === 'verify', String(pageError));
  await page6.close();
  fake.state.mode = 'ok';

  console.log('页签');
  const again = await open('deepseek-douyin-test-a');
  const tabs = (await again.browser.pages()).length;
  check('同名页签复用，不新开', !again.tab.created, `tabs=${tabs}`);
  await again.close();
  console.log('影子');
  const pluginState = path.join(dir, 'plugin-state'); fs.mkdirSync(pluginState);
  const events = path.join(pluginState, 'watch-events.jsonl');
  fs.writeFileSync(events, '');
  fs.writeFileSync(path.join(pluginState, 'video-impressions.jsonl'), JSON.stringify({ videoId: '8001', title: '作品8001的文案', author: '路人甲', duration: 15 }) + NL);
  const log = path.join(dir, 'shadow.jsonl');
  const shadow = runShadow({ port, pluginState, log, origin: fake.origin, gapMs: 10, stopAt: 2 });
  await new Promise(r => setTimeout(r, 500));
  fs.appendFileSync(events, '{"at":1,"type":"watch.tool","tool":"douyin_observe","videoId":"8001"}' + NL);
  await new Promise(r => setTimeout(r, 5000));
  fs.appendFileSync(events, '{"at":2,"type":"watch.tool","tool":"douyin_next","videoId":"8002"}' + NL);
  await shadow;
  await new Promise(r => setTimeout(r, 800));
  const lines = fs.readFileSync(log, 'utf8').trim().split(NL).map(line => JSON.parse(line)).filter(item => item.type === 'shadow.video');
  check('影子跟着她看的两条走', lines.map(item => item.videoId).join() === '8001,8002', JSON.stringify(lines.map(item => item.videoId)));
  check('影子对上了插件记的标题、作者、时长', lines[0]?.compare?.title && lines[0].compare.author && lines[0].compare.duration, JSON.stringify(lines[0]?.compare));
  check('影子读到评论、没写任何原文', lines[0]?.comments?.count === 2 && !JSON.stringify(lines).includes('第一条'), JSON.stringify(lines[0]?.comments));
  check('影子跑完关了自己的页签', !(await Promise.all((await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).map(async t => t.url))).some(url => url.includes('/video/8002')));
  const log2 = path.join(dir, 'shadow2.jsonl');
  const stopPaused = new AbortController();
  const paused = runShadow({ port, pluginState, log: log2, origin: fake.origin, gapMs: 10, signal: stopPaused.signal, pause: async () => '她睡着了' });
  await new Promise(r => setTimeout(r, 500));
  fs.appendFileSync(events, '{"at":3,"type":"watch.tool","tool":"douyin_next","videoId":"8003"}' + NL);
  await new Promise(r => setTimeout(r, 4000));
  const pausedLines = fs.readFileSync(log2, 'utf8').trim().split(NL).map(line => JSON.parse(line));
  check('影子：她睡着时不看、只记一笔', pausedLines.some(item => item.type === 'shadow.paused' && item.videoId === '8003') && !pausedLines.some(item => item.type === 'shadow.video'), JSON.stringify(pausedLines.map(item => item.type)));
  stopPaused.abort(); await paused;
  fs.appendFileSync(events, '{"at":4,"type":"watch.tool","tool":"douyin_next","videoId":"8004"}' + NL);
  check('读事件：只认作品编号那几种', newVideoIds(events, 0).ids.join() === '8001,8002,8003,8004');
} catch (error) {
  fail++; console.log('  ✗ 出错：', error.stack);
}

let lastFreePort = 0;
console.log('一个 Edge 两个窗口（姐姐的样子，用临时资料目录和空闲端口）');
try {
  const freePort = await new Promise(resolve => { const srv = net.createServer().listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); }); });
  lastFreePort = freePort;
  const profile = path.join(dir, 'sister-profile');
  const extraArgs = ['--headless=new'];
  const names = { watch: 'deepseek-douyin-test-watch', chat: 'deepseek-douyin-test-chat' };
  await ensureChat({ profile, port: freePort, extraArgs, names, origin: fake.origin }); // 第一个窗口就当私信窗口，不留空白页
  const chatOnly = await ensureWindows({ port: freePort, names, origin: fake.origin });
  const b = await Browser.connect(freePort);
  const urlsOf = async () => Object.fromEntries((await b.pages()).map(t => [t.targetId, t.url]));
  check('醒来不自动开刷：默认只挂私信窗口（消息页），不开刷视频窗口', !chatOnly.watch && (await urlsOf())[chatOnly.chat.targetId]?.endsWith('/chat'), JSON.stringify(chatOnly));
  const first = await ensureWindows({ port: freePort, names, origin: fake.origin, openWatch: true });
  const again = await ensureWindows({ port: freePort, names, origin: fake.origin, openWatch: true });
  const win = async id => (await b.send('Browser.getWindowForTarget', { targetId: id })).windowId;
  check('要刷时（openWatch）：刷视频、私信各一个独立窗口', first.watch.targetId !== first.chat.targetId && first.chat.targetId === chatOnly.chat.targetId && await win(first.watch.targetId) !== await win(first.chat.targetId));
  const boundsOf = async id => (await b.send('Browser.getWindowForTarget', { targetId: id })).bounds;
  check('新开的窗口放在屏幕外（不上前台、不最小化）', (await boundsOf(first.watch.targetId)).left === -32000 && (await boundsOf(first.watch.targetId)).windowState === 'normal', JSON.stringify(await boundsOf(first.watch.targetId)));
  check('刷视频窗口去推荐流', (await urlsOf())[first.watch.targetId]?.endsWith('/?recommend=1'), JSON.stringify(Object.values(await urlsOf())));
  check('再叫一次不会多开', again.watch.targetId === first.watch.targetId && again.chat.targetId === first.chat.targetId && !again.watch.created);
  check('睡着把刷视频窗口关掉（不留空白），私信页不动', await closeWatch({ port: freePort, name: names.watch, origin: fake.origin }) && await (async () => { await new Promise(r => setTimeout(r, 800)); const h = await urlsOf(); return !h[first.watch.targetId] && h[first.chat.targetId]?.endsWith('/chat') && !Object.values(h).includes('about:blank'); })(), JSON.stringify(Object.values(await urlsOf())));
  await ensureWindows({ port: freePort, names, origin: fake.origin, openWatch: true });
  const w2 = (await ensureWindows({ port: freePort, names, origin: fake.origin, openWatch: true })).watch.targetId;
  check('醒着（onlyBlank）：在刷的刷视频窗口不关', !await closeWatch({ port: freePort, name: names.watch, origin: fake.origin, onlyBlank: true }) && Boolean((await urlsOf())[w2]));
  await closeWatch({ port: freePort, name: names.watch, origin: fake.origin });
  b.close();
  const mains = () => execFileSync('powershell', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | ? { $_.CommandLine -like '*${profile}*' -and $_.CommandLine -notlike '*--type=*' }).Count`], { encoding: 'utf8' }).trim();
  check('只有一个 Edge 主进程', mains() === '1', mains());
  const keep = o => ensureChat({ ...o, names, origin: fake.origin });
  const small = await guardOnce({ maxGB: 4, profile, port: freePort, extraArgs, memory: async () => 1.2, keep });
  check('没到门槛不动', !small.recycled);
  const big = await guardOnce({ maxGB: 4, profile, port: freePort, extraArgs, memory: async () => 4.3, keep, sleep: ms => new Promise(r => setTimeout(r, ms >= 2000 ? ms : Math.min(ms, 300))) });
  const e = await Browser.connect(freePort); const afterPages = await e.pages(); e.close();
  check('超了门槛：正常关掉、重开，只挂回私信窗口（一页、在消息页）', big.recycled && await alive(freePort) && afterPages.length === 1 && afterPages[0].url.endsWith('/chat') && mains() === '1', JSON.stringify([big, afterPages.map(t => t.url)]));
  const looked = await lookOnce({ port: freePort });
  check('姐姐影子：只读看一眼，窗口在', looked.open && looked.pages >= 1, JSON.stringify(looked));
  check('姐姐影子：窗口没开就说没开', !(await lookOnce({ port: 1 })).open);
  const root = path.join(dir, 'root'); fs.mkdirSync(root);
  await ensureWindows({ port: freePort, names, origin: fake.origin, openWatch: true });
  // 2026-12-07 老爹：刷抖音了才开、闲了就关（不再一直挂私信窗口）
  const shadowWith = (o) => startSisterShadow({ root, config: { douyin: { sisterPort: freePort } }, memory: async () => 1.1,
    chat: x => ensureChat({ ...x, profile, extraArgs, names, origin: fake.origin }), close: x => closeWatch({ ...x, name: names.watch, origin: fake.origin }), ...o });
  const logLines = () => fs.readFileSync(path.join(root, 'logs', 'douyin-shadow-sister.jsonl'), 'utf8').trim().split(NL).map(line => JSON.parse(line));
  markUse(path.join(root, 'state', 'video-tools', 'last-use-sister.json'), 'test');
  let shadow = shadowWith({ asleep: () => false });
  await shadow.tick(); shadow.stop();
  let lines = logLines();
  check('姐姐影子：在用（刚刷过）就照旧挂私信窗口', lines[0]?.type === 'sister.chat' && lines[0].chatKept && !lines[0].asleep && !lines[0].edgeStarted, JSON.stringify(lines));
  check('姐姐影子：记一笔，没到门槛不动', lines.length === 2 && lines[1].type === 'sister.look' && lines[1].open && lines[1].gb === 1.1 && lines[1].recycled === undefined, JSON.stringify(lines));
  check('姐姐影子：锁只给一份', takeLock(path.join(root, 'l.lock'), process.pid) && !takeLock(path.join(root, 'l.lock'), edge.pid));
  shadow = shadowWith({ asleep: () => false, used: () => false });
  await shadow.tick(); shadow.stop();
  lines = logLines();
  check('姐姐影子：闲了 15 分钟就把 Edge 整个关掉', lines.at(-1)?.type === 'sister.edge_closed' && lines.at(-1).why === 'idle' && lines.at(-1).ok && !await alive(freePort), JSON.stringify(lines.at(-1)));
  const before = lines.length;
  shadow = shadowWith({ asleep: () => false });
  await shadow.tick(); shadow.stop();
  check('姐姐影子：Edge 没开就不管，不替她拉起来', logLines().length === before && !await alive(freePort));
  await new Promise(r => setTimeout(r, 3000));
  const kept = await ensureChat({ profile, port: freePort, extraArgs, names, origin: fake.origin });
  const d = await Browser.connect(freePort);
  const pagesNow = await d.pages();
  check('Edge 没了：起回来，第一个窗口就当私信窗口挂在消息页，不开刷视频窗口', kept.started && pagesNow.length === 1 && pagesNow[0].url.endsWith('/chat') && pagesNow[0].targetId === kept.chat.targetId, JSON.stringify(pagesNow.map(t => t.url)));
  await d.send('Browser.close').catch(() => {}); d.close();
  for (let i = 0; i < 15 && await alive(freePort); i++) await new Promise(r => setTimeout(r, 1000));
  await new Promise(r => setTimeout(r, 3000));
  const woke = await wakeEdge({ profile, port: freePort, extraArgs, keepChat: o => ensureChat({ ...o, names, origin: fake.origin }), windows: o => ensureWindows({ ...o, names, origin: fake.origin }) });
  const f = await Browser.connect(freePort);
  const wokePages = await f.pages();
  check('要用时叫起来：私信、刷视频两个窗口都挂上', woke.started && wokePages.length === 2 && wokePages.some(t => t.url.endsWith('/chat')) && wokePages.some(t => t.url.endsWith('/?recommend=1')), JSON.stringify(wokePages.map(t => t.url)));
  check('开着再叫不会再起一个', !(await wakeEdge({ profile, port: freePort, extraArgs })).started);
  await f.send('Browser.close').catch(() => {}); f.close();
} catch (error) { fail++; console.log('  ✗ 出错：', error.stack); }

console.log('陌生人 2 次');
{
  const file = path.join(dir, 'people.json');
  const people = new People({ file, config: { douyin: { people: { owner: { uid: '100' }, sisters: { fish: { uid: '900' }, sister: { uid: '901' } }, friends: [{ uid: '200' }] } } } });
  const stranger = { uid: '300', nickname: '路人甲' };
  check('第一次、第二次可以', people.check('fish', [stranger]).ok && (people.record('fish', stranger, { kind: 'reply' }), people.check('fish', [stranger]).ok));
  people.record('fish', stranger, { kind: 'mention' });
  const third = people.check('fish', [stranger]);
  check('第三次被挡，说清楚说过几次', !third.ok && third.blocked[0].used === 2 && /2 次/.test(third.blocked[0].reason), JSON.stringify(third));
  check('姐妹各算各的', people.check('sister', [stranger]).ok);
  check('老大、朋友、姐妹不受限', ['100', '200', '901'].every(uid => { for (let i = 0; i < 3; i++) people.record('fish', { uid }, { kind: 'reply' }); return people.check('fish', [{ uid }]).ok; }));
  check('只有 secUid 的同一个人后来拿到 uid 也算到一起', (() => { const p = new People({ file: path.join(dir, 'p2.json') }); p.record('fish', { secUid: 'S9' }, { kind: 'reply' }); p.record('fish', { secUid: 'S9', uid: '909' }, { kind: 'reply' }); return !p.check('fish', [{ uid: '909', secUid: 'S9' }]).ok; })());
  check('认不出编号的就不做', !people.check('fish', [{ nickname: '谁' }]).ok);
  check('作者是 null 不崩（11-12 姐姐 douyin_next）', parseVideo({ aweme_id: '1', author: null }).author.uid === '' && person(null).nickname === '' && parseFeed({ aweme_list: [null, { aweme_id: '2', author: null }] }).length === 1);
  check('回执解析：失败带原因', parsePublish({ status_code: 8, status_msg: '评论已关闭' }).reason === '评论已关闭' && parseComments({ status_code: 0, comments: [] }).comments.length === 0);
}

fake.server.close();
// 2026-11-06：edge.kill 只杀得到启动器，真正的 Edge 进程还活着，中途出错时临时 Edge 就留在后台。走调试口正常关，两个端口都关（只碰这个测试自己的端口）
for (const p of [port, lastFreePort]) { if (!p || p === 9227 || p === 9228) continue; try { const c = await Browser.connect(p, { timeoutMs: 2000 }); await c.send('Browser.close', {}, undefined, { timeoutMs: 2000 }).catch(() => {}); c.close(); } catch { /* 已经关了 */ } }
edge.kill();
await new Promise(r => setTimeout(r, 1500));
try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
const after = { edge: liveEdge(), ...(await livePages()) };
check('真专用 Edge 进程号没变', before.edge === after.edge, `${before.edge} → ${after.edge}`);
check('9227 上没有测试留下的页签（她 / 插件自己开关页签不算）', !after.urls.some(url => url.startsWith(fake.origin)), after.urls.join());
console.log(`\n${pass} 过，${fail} 没过`);
process.exit(fail ? 1 : 0);

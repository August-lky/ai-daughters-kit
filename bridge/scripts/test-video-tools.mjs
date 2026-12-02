// 新刷视频工具（src/video-tools.js，2026-11-06）测试：开关、两边同名同参数、花费上限、陌生人 2 次、不重点、路径越界、私信优先、转调插件。
// 不碰活的：本机无头 Edge（临时资料目录、系统随机端口）+ 本地假页面；状态文件全在临时目录；工具进程真起两次，配置靠预加载只改内存里读到的。
// 跑前跑后核对：专用 Edge（9227 / 9228）进程号和页签、活的 config.json、state/douyin-people.json、logs/video-tools.jsonl 都没变。
// 用法：node scripts/test-video-tools.mjs
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startFake } from './fixtures/douyin-fake.mjs';
import { Browser } from '../src/douyin/cdp.js';
import { loadSeeNow } from '../src/eyes.js';
import { DEFAULT_FFMPEG } from '../src/image-view.js';
import { videoWatch, qqVideoToFile } from '../src/video-watch.js';
import { SOCIAL_FISH_TAB, SOCIAL_TOOLS, checkPluginUpdate, createBudget, createVideoTools, homeVideo, newerVersion, parseBiliDownload, parseVideoSource, pluginCurrentVideo, pluginRelay, registerVideoTools, videoToolNames, videoToolsMode, videoToolsOn, withFileLock } from '../src/video-tools.js';
import { parseNotices } from '../src/douyin/parse.js';
import { inboxLine, peekInbox, pendingFile } from '../src/douyin/inbox-watch.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const NAMES = ['douyin_next', 'douyin_watch', 'douyin_comments', 'douyin_comment', 'douyin_reply', 'douyin_like', 'douyin_collect', 'douyin_share', 'douyin_follow', 'douyin_dm', 'douyin_profile', 'video_watch', 'douyin_inbox', 'douyin_doctor'];
const N = NAMES.length;
const SISTER_ONLY_NAMES = ['douyin_chat_read', 'douyin_chat_observe'];
const SOCIAL_COMMON_NAMES = SOCIAL_TOOLS.fish;
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { if (ok) { pass += 1; console.log(`  ✓ ${name}`); } else { fail += 1; console.log(`  ✗ ${name} ${detail}`); } };

const textOf = (r) => (r?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
const imagesOf = (r) => (r?.content || []).filter((c) => c.type === 'image').length;
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function liveEdge() {
  const ps = String.raw`Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | ? { ($_.CommandLine -like '*\.dsh\douyin-browser\*' -or $_.CommandLine -like '*\.dsh\douyin-browser-sister\*') -and $_.CommandLine -notlike '*--type=*' } | % { $_.ProcessId }`;

  try { return execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim().split(/\s+/).filter(Boolean).sort().join(','); } catch { return 'unknown'; }
}

async function livePages(port) { try { const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) })).json()).filter((t) => t.type === 'page');

 return { ids: list.map((t) => t.id).sort().join(','), urls: list.map((t) => t.url) }; } catch { return { ids: 'none', urls: [] }; } }

const fingerprint = (file) => { try { return createHash('md5').update(fs.readFileSync(file)).digest('hex'); } catch { return 'none'; } };

const LIVE_FILES = [path.join(ROOT, 'config.json'), path.join(ROOT, 'state', 'douyin-people.json'), path.join(ROOT, 'logs', 'video-tools.jsonl'), path.join(ROOT, 'state', 'video-tools', 'budget-fish.json'), path.join(ROOT, 'state', 'video-tools', 'budget-sister.json')];
const before = { edge: liveEdge(), p9227: await livePages(9227), p9228: await livePages(9228), files: LIVE_FILES.map(fingerprint).join(',') };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-video-tools-'));
const clip = path.join(dir, 'clip.mp4');
execFileSync(DEFAULT_FFMPEG, ['-hide_banner', '-v', 'error', '-y',
  '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=4',
  '-f', 'lavfi', '-i', 'smptebars=size=640x360:rate=25:duration=4',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=8',
  '-filter_complex', '[0][1]concat=n=2:v=1[v]', '-map', '[v]', '-map', '2:a', '-pix_fmt', 'yuv420p', '-shortest', clip]);

const PEOPLE = { owner: { uid: '100', secUid: 'SEC_OWNER', nickname: '老爹' }, sisters: { fish: { uid: '900', secUid: 'SEC_SELF', nickname: '小鲸鱼' }, sister: { uid: '901', secUid: 'SEC_SIS', nickname: '克劳德' } }, friends: [{ uid: '302', secUid: 'SEC_S3', nickname: '红石🎵小屋' }] };
const CONFIG = { ownerQQ: 12_345_678, allow: { private: [87_654_321] }, douyin: { privateWords: ['真名测试'], people: PEOPLE }, videoTools: { enabled: true, perHour: 3, perDay: 50 } };

// ---------- 不用浏览器的 ----------
console.log('开关');
{
  const fake = () => { const list = [];

 return { list, tool: (name, description, shape, cb) => list.push({ name, description, shape, cb }) }; };

  for (const [label, config] of [['没有这一段', {}], ['enabled:false', { videoTools: { enabled: false } }], ['enabled 写成字符串也不算开', { videoTools: { enabled: 'true' } }]]) {
    const server = fake();
    const state = path.join(dir, `off-${label.length}`);
    const got = registerVideoTools(server, { who: 'fish', config, root: state, stateDir: state });
    check(`关着（${label}）：工具不出现、不碰文件`, got.length === 0 && server.list.length === 0 && !fs.existsSync(state) && !videoToolsOn(config), JSON.stringify(got));
  }

  const fish = fake(), sister = fake();
  const common = { config: CONFIG, root: dir, stateDir: path.join(dir, 'reg'), peopleFile: path.join(dir, 'reg', 'people.json'), logFile: path.join(dir, 'reg', 'log.jsonl') };
  const brief = (s) => s.list.map((t) => [t.name, t.description, Object.keys(t.shape).join(',')]);
  const on = registerVideoTools(fish, { who: 'fish', ...common });
  registerVideoTools(sister, { who: 'sister', ...common });
  check(`开着：${N} 个工具都在`, on.join(',') === NAMES.join(',') && fish.list.length === N, on.join(','));
  // 2026-11-11 social 档：评论那套先上，妹妹刷视频 / 分享 / 私信还是插件管，姐姐多一个 douyin_next（只文字）
  const socialCfg = { ...CONFIG, videoTools: { social: true } };
  const fishS = fake(), sisterS = fake();
  const fishSocial = registerVideoTools(fishS, { who: 'fish', ...common, config: socialCfg });
  const sisterSocial = registerVideoTools(sisterS, { who: 'sister', ...common, config: socialCfg });
  check('social 档：妹妹只挂评论那套 + 互动消息 + 自检，不挂刷、看、分享、私信', fishSocial.join(',') === SOCIAL_TOOLS.fish.join(',') && !fishSocial.some((n) => ['douyin_next', 'douyin_watch', 'video_watch', 'douyin_share', 'douyin_dm'].includes(n)) && fishSocial.includes('douyin_inbox') && fishSocial.includes('douyin_doctor'), fishSocial.join(','));
  { const { People } = await import('../src/douyin/people.js'); const pp = new People({ file: path.join(os.tmpdir(), 'no-such-people.json') });
    let kind; try { kind = pp.classify(null, 'sister'); } catch (error) { kind = `崩了：${error.message}`; }
    check('作者没读到（null）时认人不崩，当成认不出', kind === 'unknown', kind); }
  check('social 档：姐姐多一个 douyin_next，不挂新眼睛', sisterSocial.includes('douyin_next') && !sisterSocial.includes('douyin_watch') && !sisterSocial.includes('video_watch') && sisterSocial.length === fishSocial.length + 1, sisterSocial.join(','));
  { const only = { videoTools: { enabled: ['sister'], social: true } };
    check('档位：enabled 写名单只给名单里的人全开，别人照旧 social', videoToolsMode(only, 'sister') === 'all' && videoToolsMode(only, 'fish') === 'social' && videoToolNames('sister', only).includes('douyin_watch') && videoToolNames('fish', only).join(',') === SOCIAL_TOOLS.fish.join(',') && videoToolsMode(only) === 'social', `${videoToolsMode(only, 'sister')} ${videoToolsMode(only, 'fish')}`); }
  check('档位：enabled 优先，social 其次，都没有是关', videoToolsMode({ videoTools: { enabled: true, social: true } }) === 'all' && videoToolsMode(socialCfg) === 'social' && videoToolsMode({}) === 'off' && videoToolNames('fish', { videoTools: { social: 'true' } }).length === 0);
  const sameSpec = (a, b) => JSON.stringify(brief(a).filter(([n]) => SOCIAL_COMMON_NAMES.includes(n))) === JSON.stringify(brief(b).filter(([n]) => SOCIAL_COMMON_NAMES.includes(n)));
  check('social 档：共有的那些两边同名同说明同参数', sameSpec(fishS, sisterS));
  const notOnly = (s) => brief(s).filter(([n]) => !SISTER_ONLY_NAMES.includes(n)); // 2026-11-21 姐姐多读私信、看私信两个（妹妹用插件的同名工具）
  check('开着：两边同名同说明同参数（挂的时候）', JSON.stringify(notOnly(fish)) === JSON.stringify(notOnly(sister)));
  check('开着：姐姐多读私信、看私信两个，妹妹没有', SISTER_ONLY_NAMES.every((n) => brief(sister).some(([x]) => x === n) && !brief(fish).some(([x]) => x === n)));
  const source = fs.readFileSync(path.join(ROOT, 'src', 'video-tools.js'), 'utf8');
  check('代码里不拉起、不杀、不关浏览器', !/ensureEdge|msedge|Browser\.close|closeTarget|taskkill|closeTab: true/.test(source));
  const mounts = [fs.readFileSync(path.join(ROOT, 'src', 'mcp-snowluma-safe.js'), 'utf8'), fs.readFileSync(path.join(ROOT, 'sister', 'qq-mcp.mjs'), 'utf8')];
  check('两个工具进程各只挂一层', mounts.every((s) => s.match(/registerVideoTools\(server,/g)?.length === 1 && !/server\.tool\(\s*['"](?:douyin_|video_watch)/.test(s)));
}

console.log('真起两个工具进程（配置只在内存里换）');
async function listTools(script, mode) {
  const client = new Client({ name: 'test-video-tools', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, args: ['--import', pathToFileURL(path.join(ROOT, 'scripts', 'fixtures', 'video-tools-switch.mjs')).href, path.join(ROOT, script)], cwd: ROOT, stderr: 'ignore',
    env: { ...process.env, VIDEO_TOOLS_TEST: mode, DOUYIN_SISTER_SHADOW: '0', EYES_SHADOW: '0' } });

  try {
    await client.connect(transport);

    return (await client.listTools()).tools;
  } finally { await client.close().catch(() => {}); }
}

try {
  const [fishOff, sisterOff, fishOn, sisterOn] = [await listTools('src/mcp-snowluma-safe.js', 'off'), await listTools('sister/qq-mcp.mjs', 'off'), await listTools('src/mcp-snowluma-safe.js', 'on'), await listTools('sister/qq-mcp.mjs', 'on')];
  const mine = (list) => list.filter((t) => NAMES.includes(t.name));
  check('关着：妹妹的进程里一个都没有', mine(fishOff).length === 0 && fishOff.length > 20, `${mine(fishOff).length}/${fishOff.length}`);
  check('关着：姐姐的进程里一个都没有', mine(sisterOff).length === 0 && sisterOff.length > 20, `${mine(sisterOff).length}/${sisterOff.length}`);
  check(`开着：两边都是 ${N} 个`, mine(fishOn).length === N && mine(sisterOn).length === N, `${mine(fishOn).length}/${mine(sisterOn).length}`);
  const schema = (list) => JSON.stringify(mine(list).map((t) => [t.name, t.description, t.inputSchema]).sort());
  check('开着：两边 inputSchema 一字不差', schema(fishOn) === schema(sisterOn));
  check(`开着：除了这 ${N} 个，别的工具没变`, fishOn.length - N === fishOff.length && sisterOn.length - N - SISTER_ONLY_NAMES.length === sisterOff.length, `${fishOn.length}/${fishOff.length} ${sisterOn.length}/${sisterOff.length}`);
  const [fishSoc, sisterSoc] = [await listTools('src/mcp-snowluma-safe.js', 'social'), await listTools('sister/qq-mcp.mjs', 'social')];
  check('social 档真起：妹妹 9 个、姐姐 10 个，名字对', mine(fishSoc).map((t) => t.name).sort().join(',') === [...SOCIAL_TOOLS.fish].sort().join(',') && mine(sisterSoc).map((t) => t.name).sort().join(',') === [...SOCIAL_TOOLS.sister].sort().join(','), `${mine(fishSoc).map((t) => t.name)} | ${mine(sisterSoc).map((t) => t.name)}`);
  check('social 档真起：别的工具没变', fishSoc.length - SOCIAL_TOOLS.fish.length === fishOff.length && sisterSoc.length - SOCIAL_TOOLS.sister.length === sisterOff.length, `${fishSoc.length}/${fishOff.length} ${sisterSoc.length}/${sisterOff.length}`);
  const [fishPost, sisterPost] = [await listTools('src/mcp-snowluma-safe.js', 'social-post'), await listTools('sister/qq-mcp.mjs', 'social-post')];
  check('发作品开着真起：两边都多一个 douyin_post', fishPost.some((t) => t.name === 'douyin_post') && sisterPost.some((t) => t.name === 'douyin_post') && fishPost.length === fishSoc.length + 1 && sisterPost.length === sisterSoc.length + 1, `${fishPost.length}/${fishSoc.length} ${sisterPost.length}/${sisterSoc.length}`);
} catch (error) { fail += 1; console.log('  ✗ 工具进程没起来：', error?.message ?? error); }

console.log('来源、路径');
{
  const kinds = { BV1kCJ963EEH: 'bili', 'https://www.bilibili.com/video/BV1kCJ963EEH/': 'bili', '#12345': 'qq', '-2039482': 'qq', '7123456789012345678': 'douyin', 'https://www.douyin.com/video/7123456789012345678': 'douyin', '视频/a.mp4': 'file', 'qq:99': 'qq', 'file:123': 'file' };
  check('来源认得对', Object.entries(kinds).every(([s, k]) => parseVideoSource(s).kind === k), JSON.stringify(Object.keys(kinds).map((s) => parseVideoSource(s).kind)));
  const home = path.join(dir, 'home'); fs.mkdirSync(path.join(home, '视频'), { recursive: true });
  fs.copyFileSync(clip, path.join(home, '视频', 'a.mp4')); fs.copyFileSync(clip, path.join(dir, 'outside.mp4')); fs.writeFileSync(path.join(home, 'note.txt'), 'x');
  fs.mkdirSync(path.join(dir, 'away')); fs.copyFileSync(clip, path.join(dir, 'away', 'b.mp4')); fs.symlinkSync(path.join(dir, 'away'), path.join(home, '外面'), 'junction');
  check('家里的能找到', homeVideo('视频/a.mp4', [home]).endsWith('a.mp4'));
  check('路径越界：../ 拒', homeVideo('../outside.mp4', [home]) === '');
  check('路径越界：绝对路径拒', homeVideo(path.join(dir, 'outside.mp4'), [home]) === '');
  check('路径越界：链接跳出去也拒', homeVideo('外面/b.mp4', [home]) === '');
  check('B 站输出里捞文件和标题', parseBiliDownload('标题: 一条\nUP: 某人   时长: 12s   cid=1\n已下载: C:\\t\\BV1.mp4  (1.00 MB)\n').file === String.raw`C:\t\BV1.mp4`);
  const seenArgs = [];
  await qqVideoToFile({ url: 'https://example.invalid/v.mp4' }, { fetchBuffer: async (...args) => { seenArgs.push(args[2]);

 return { buffer: fs.readFileSync(clip) }; } }).then((got) => got.cleanup());
  check('QQ 视频下载不再被「不是图片」拒', seenArgs[0]?.requireImage === false);
}

console.log('互动消息、插件当前这条、查更新（不用浏览器的）');
{
  const list = parseNotices({ status_code: 0, notice_list_v2: [
    { nid_str: 'a', type: 31, create_time: 1, comment: { comment: { cid: '9', text: '回你', aweme_id: '77', user: { uid: '3', sec_uid: 'S3', nickname: '路人' } }, parent_id: '8' } },
    { nid_str: 'b', type: 33, create_time: 2, follow: { from_user: { uid: '4', sec_uid: 'S4', nickname: '新粉' }, content: '关注了你' } },
    { nid_str: 'c', type: 34, create_time: 3, aweme_id: '78', digg: { from_user: [{ uid: '5', nickname: '甲' }, { uid: '6', nickname: '乙' }] } },
    { nid_str: 'd', type: 99, create_time: 4, general_notice: { title: '系统通知标题' } },
  ] });
  check('回复你评论的：两层里取出编号、正文、作品、人，parent 是她那条', list[0].kind === 'reply' && list[0].cid === '9' && list[0].text === '回你' && list[0].videoId === '77' && list[0].user.nickname === '路人' && list[0].parentId === '8', JSON.stringify(list[0]));
  check('关注：人从 from_user 来，不把「关注了你」当正文', list[1].kind === 'follow' && list[1].user.nickname === '新粉' && list[1].text === '', JSON.stringify(list[1]));
  check('点赞几个人：算人数、作品编号', list[2].kind === 'like' && list[2].count === 2 && list[2].videoId === '78', JSON.stringify(list[2]));
  check('认不得的种类：只带标题', list[3].kind === 'other' && list[3].text === '系统通知标题');
  check('抖音回错：null', parseNotices({ status_code: 5 }) === null);

  const imp = path.join(dir, 'impressions.jsonl');
  const at = Date.parse('2026-11-11T10:00:00Z');
  fs.writeFileSync(imp, `${JSON.stringify({ at: new Date(at - 3600e3).toISOString(), videoId: '111' })}\n${JSON.stringify({ at: new Date(at - 60e3).toISOString(), videoId: '222' })}\n坏行\n`);
  check('插件最后看的那条：半小时内的才算', pluginCurrentVideo(imp, at)?.id === '222' && pluginCurrentVideo(imp, at + 40 * 60e3) === null && pluginCurrentVideo(path.join(dir, 'nope.jsonl'), at) === null);
  check('版本比较', newerVersion('1.4.6', '1.3.1') && !newerVersion('1.3.1', '1.3.1') && !newerVersion('1.2.9', '1.3.1') && newerVersion('2.0.0', '1.9.9'));

  const pkg = path.join(dir, 'pkg.json'); fs.writeFileSync(pkg, JSON.stringify({ version: '1.3.1' }));
  const cacheFile = path.join(dir, 'upd', 'cache.json'), recordFile = path.join(dir, 'upd', '记录.md');
  let fetched = 0;
  const fetchImpl = async () => { fetched += 1;

    return { ok: true, json: async () => ({ version: '1.4.6' }) }; };
  const u1 = await checkPluginUpdate({ cacheFile, localPackage: pkg, recordFile, now: at, fetchImpl });
  const u2 = await checkPluginUpdate({ cacheFile, localPackage: pkg, recordFile, now: at + 3600e3, fetchImpl });
  const u3 = await checkPluginUpdate({ cacheFile, localPackage: pkg, recordFile, now: at + 25 * 3600e3, fetchImpl });
  const rec = fs.existsSync(recordFile) ? fs.readFileSync(recordFile, 'utf8') : '';
  check('查更新：一天最多查一次，新版只记一行、不重复记', u1.latest === '1.4.6' && u1.local === '1.3.1' && u2.latest === '1.4.6' && fetched === 2 && u3.latest === '1.4.6' && rec.trim().split('\n').length === 1 && rec.includes('1.4.6'), `${fetched} ${rec}`);
  const down = await checkPluginUpdate({ cacheFile: path.join(dir, 'upd', 'c2.json'), localPackage: pkg, recordFile, now: at, fetchImpl: async () => { throw new Error('断网'); } });
  check('查不到：照实说查不到，不报错', down.local === '1.3.1' && down.latest === '');

  const root2 = path.join(dir, 'line');
  check('没有待说的：不带', JSON.stringify(inboxLine(root2, 'fish', at)) === '{}');
  fs.mkdirSync(path.dirname(pendingFile(root2, 'fish')), { recursive: true });
  fs.writeFileSync(pendingFile(root2, 'fish'), JSON.stringify({ at, n: 3, kinds: { follow: 2, reply: 1 }, nids: ['x'] }));
  const line = inboxLine(root2, 'fish', at + 60e3);
  check('有新的：只说条数和种类，不催', /抖音上有 3 条新的互动（1 条回复你的评论、2 个新关注）/.test(line.text) && !/快|记得|该/.test(line.text) && line.sig, line.text);
  check('一天以前的不说', JSON.stringify(inboxLine(root2, 'fish', at + 25 * 3600e3)) === '{}');
}

console.log('花费上限');
{
  let at = 1_000_000_000_000;
  const budget = createBudget({ file: path.join(dir, 'budget.json'), limits: { perHour: 2, perDay: 3 }, now: () => at });
  budget.note(); budget.note();
  check('到了每小时上限：只说事实', /这一小时已经看了 2 条/.test(budget.over()) && /眼睛有点累了/.test(budget.over()) && !/该|别再|不要/.test(budget.over()), budget.over());
  at += 3600e3 + 1;
  check('过了一小时缓过来', budget.over() === '');
  budget.note();
  check('到了每天上限：只说事实', /今天已经看了 3 条/.test(budget.over()), budget.over());
  at += 24 * 3600e3;
  check('过了一天清掉', budget.over() === '');
  check('默认值：120 条 / 小时，1000 条 / 天', (() => { const b = createBudget({ file: path.join(dir, 'b2.json'), now: () => at });

 for (let i = 0; i < 119; i += 1) b.note();

 const a = b.over(); b.note();

 return a === '' && /120 条/.test(b.over()); })());
}

console.log('锁、转调插件');
{
  const lock = path.join(dir, 'a.lock');
  fs.writeFileSync(lock, String(process.pid));
  const busy = await withFileLock(lock, async () => 'ran', { waitMs: 100 }).catch((error) => error.kind);
  check('别的会话占着：等不到就说忙，不硬上', busy === 'busy');
  const dead = spawn(process.execPath, ['-e', '']); await new Promise((resolve) => { dead.on('exit', resolve); });
  fs.writeFileSync(lock, String(dead.pid));
  check('持有的进程没了：算死锁，接着做', await withFileLock(lock, async () => 'ran', { waitMs: 100 }) === 'ran' && !fs.existsSync(lock));

  const fakeFetch = (route) => async (url, init) => {
    if (url.endsWith('/state')) return { json: async () => ({ token: 'T' }) };

    return route(url, init);
  };

  const bad404 = pluginRelay({ fetchImpl: fakeFetch(async () => ({ status: 404, ok: false, json: async () => ({}) })) });
  check('插件没这条路：说没发出去（现在就是这样）', (await bad404.send('conv:a', 'x')).status === 'not-sent');
  const hung = pluginRelay({ fetchImpl: fakeFetch(async () => { throw new Error('超时'); }) });
  check('递给插件后断了：不确定，不算没发', (await hung.forward('conv:a', 'u')).status === 'uncertain');
  let seen = null;
  const good = pluginRelay({ fetchImpl: fakeFetch(async (url, init) => { seen = { url, token: init.headers['x-douyin-settings-token'], body: JSON.parse(init.body) };

 return { status: 200, ok: true, json: async () => ({ sent: true }) }; }) });
  check('带令牌转调 douyin_chat_send', (await good.send('conv:a', '在吗')).status === 'sent' && seen.url.endsWith('/tool/chat-send') && seen.token === 'T' && seen.body.message === '在吗', JSON.stringify(seen));
  const maybe = pluginRelay({ fetchImpl: fakeFetch(async () => ({ status: 500, ok: false, json: async () => ({ error: '可能已经发出去了但没核对上' }) })) });
  check('插件说可能发出去了：不确定', (await maybe.send('conv:a', 'x')).status === 'uncertain');
  const notRunning = pluginRelay({ fetchImpl: async () => { throw new Error('连不上'); } });
  check('DSH 没开：没发出去', (await notRunning.send('conv:a', 'x')).status === 'not-sent');
}

// ---------- 假页面 ----------
const edgeDir = path.join(dir, 'edge');
const edge = spawn(EDGE, ['--headless=new', `--user-data-dir=${edgeDir}`, '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--window-size=1400,1000', 'about:blank'], { stdio: 'ignore' });
let port = 0;

for (let i = 0; i < 100 && !port; i += 1) { await sleep(100);

 try { port = Number(fs.readFileSync(path.join(edgeDir, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch { /* 还没起来 */ } }

if (!port || port === 9227 || port === 9228) { console.log('测试 Edge 没起来或端口撞了，停'); edge.kill(); process.exit(1); }

const fake = await startFake();
const lib = await loadSeeNow();
const fakeHear = async (_f, { start, seconds }) => ({ speech: { text: `第${start}秒起听了${seconds}秒`, events: [] }, music: null });
const watchImpl = (file, opts) => videoWatch(file, { ...opts, lib, hearImpl: fakeHear });
const fetchBuffer = async () => ({ buffer: fs.readFileSync(clip) });
const state = path.join(dir, 'state'); fs.mkdirSync(state);
const pluginState = path.join(dir, 'plugin-state'); fs.mkdirSync(pluginState);
fs.writeFileSync(path.join(pluginState, 'chat-policy.json'), JSON.stringify({ allowlist: [{ id: 'conv:owner', name: '老爹', role: 'owner', followed: true }, { id: 'conv:sis', name: '克劳德', role: 'sister', followed: true, mutual: true }, { id: 'conv:old', name: '不互关的', role: 'friend', followed: false }] }));
const relayCalls = [];
let relayStatus = 'sent';
const relay = { send: async (id, text) => { relayCalls.push(['send', id, text]);

 return { status: relayStatus, reason: '假的' }; }, forward: async (id, url) => { relayCalls.push(['forward', id, url]);

 return { status: relayStatus, reason: '假的' }; } };
const peopleFile = path.join(state, 'people.json');
const home = path.join(dir, 'home');
const make = (who, extra = {}) => createVideoTools({ who, config: CONFIG, root: dir, roots: [home], port, origin: fake.origin, tabName: `deepseek-douyin-tool-${who}`, stateDir: state, peopleFile, logFile: path.join(state, 'log.jsonl'), biliLog: path.join(state, 'bili.jsonl'), pluginState, relay: who === 'fish' ? relay : null, fetchBuffer, watchImpl, note: async () => {},
  runBili: async (id, out) => { const file = path.join(out, `${id}.mp4`); fs.copyFileSync(clip, file);

 return { file, title: '测试片', up: '某人' }; },
  call: async (action, params) => (action === 'get_msg' ? { message_id: params.message_id, group_id: 111, message: params.message_id === 7 ? [{ type: 'text', data: {} }] : [{ type: 'video', data: { url: 'https://example.invalid/q.mp4' } }] } : {}),
  ...extra });
const pageCount = async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((t) => t.type === 'page').length;
const people = () => { try { return JSON.parse(fs.readFileSync(peopleFile, 'utf8')).people; } catch { return {}; } };

const fish = make('fish');
const sister = make('sister');

try {
  console.log('刷、看');
  const pagesAtStart = await pageCount();
  const first = await fish.douyin_next({});
  check('刷第一条：开自己的窗口、去推荐流、说作者文案', /路人甲/.test(textOf(first)) && /作品111的文案/.test(textOf(first)) && !first.isError, textOf(first));
  check('多开了一个窗口', await pageCount() === pagesAtStart + 1);
  const second = await fish.douyin_next({});
  check('滑下一条：换了一条', /作品222/.test(textOf(second)), textOf(second));
  { const imp = fs.existsSync(path.join(pluginState, 'video-impressions.jsonl')) ? fs.readFileSync(path.join(pluginState, 'video-impressions.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
    check('2026-11-20：妹妹刷到的照插件格式记进观看记录（陪看、在不在刷靠它）', imp.length >= 2 && imp.every((r) => r.source === 'mama-layer' && r.videoId && r.reflection === ''), JSON.stringify(imp.slice(-1))); }
  await fish.close();
  const fishAgain = make('fish');
  const third = await fishAgain.douyin_next({});
  check('另一个进程：认回同一个页签，不再多开', /作品333/.test(textOf(third)) && await pageCount() === pagesAtStart + 1, `${textOf(third)} ${await pageCount()}`);
  await fishAgain.close();

  const seen = await fish.douyin_watch({ video: '7001' });
  check('douyin_watch：拼图 + 文案 + 第几秒 + 听到的', imagesOf(seen) >= 1 && /作品7001/.test(textOf(seen)) && /第 1 张/.test(textOf(seen)) && /听到的/.test(textOf(seen)), textOf(seen));
  const noUrl = make('fish', { fetchBuffer: async () => { throw new Error('403'); } });
  const noPicture = await noUrl.douyin_watch({ video: '7001' });
  check('下不下来：给文字，说画面没拿到，不算错', imagesOf(noPicture) === 0 && /画面没拿到/.test(textOf(noPicture)) && !noPicture.isError, textOf(noPicture));
  await noUrl.close();

  console.log('评论不限条数、陌生人 2 次');
  await fish.douyin_next({ from: 'recommend' });
  const list = await fish.douyin_comments({ video: '7100' });
  check('读评论：编号、老大标出来', /#5001 路人甲/.test(textOf(list)) && /#5002 老爹（老大）/.test(textOf(list)), textOf(list));
  const fiveDone = [];

  for (let i = 0; i < 5; i += 1) fiveDone.push(await fish.douyin_comment({ video: '7100', text: `第${i}句普通评论` }));

  check('普通评论连发 5 条：都发了，不限条数', fiveDone.every((r) => /发出去了/.test(textOf(r))) && fake.state.published.length === 5, textOf(fiveDone.at(-1)));
  check('作者发普通评论不算陌生人互动', !people().fish);
  const r1 = await fish.douyin_reply({ comment: '5001', text: '回你第一句' });
  check('回陌生人第 1 次：发了，还能说 1 次', /发出去了/.test(textOf(r1)) && /还能说 1 次/.test(textOf(r1)), textOf(r1));
  const r2 = await fish.douyin_comment({ video: '7100', text: '@路人甲 第二次是 @' });
  check('@ 陌生人第 2 次：发了，还能说 0 次', /发出去了/.test(textOf(r2)) && /还能说 0 次/.test(textOf(r2)), textOf(r2));
  const count = fake.state.published.length;
  const r3 = await fish.douyin_reply({ comment: '5001', text: '第三次' });
  check('第 3 次：工具不做，说清楚说过几次', /2 次/.test(textOf(r3)) && /没发出去/.test(textOf(r3)) && fake.state.published.length === count, textOf(r3));
  const r3b = await fish.douyin_comment({ video: '7100', text: '@路人甲 再 @ 一次' });
  check('第 3 次换成 @：一样挡', /没发出去/.test(textOf(r3b)) && fake.state.published.length === count, textOf(r3b));
  // 接口读到的记在 uid 下；换个连接只从 DOM 读到 secUid，也要认出是同一个人，次数不清零
  const domOnly = make('fish');
  await domOnly.douyin_comments({ video: '7100' });
  const r3c = await domOnly.douyin_reply({ comment: '5001', text: '换个进程再试' });
  await domOnly.close();
  check('换个进程只读到 secUid：还是同一个人，一样挡', /没发出去/.test(textOf(r3c)) && /2 次/.test(textOf(r3c)) && fake.state.published.length === count, textOf(r3c));
  const again = await fish.douyin_comment({ video: '7100', text: '不 @ 谁的普通评论还能发' });
  check('用完两次：普通评论照发', /发出去了/.test(textOf(again)), textOf(again));

  for (let i = 0; i < 3; i += 1) await fish.douyin_reply({ comment: '5002', text: `回老大${i}` });

  check('老大不受限：回 3 次都发了', !people().fish?.['uid:100'] && fake.state.published.filter((c) => c.text.startsWith('回老大')).length === 3);
  const atOwner = await fish.douyin_comment({ video: '7100', text: '@老大 快来看' });
  const atPublished = fake.state.published.at(-1);
  check('@老大：换成他的昵称，同名的人里按编号选对', /发出去了/.test(textOf(atOwner)) && atPublished.text.includes('@老爹') && !atPublished.text.includes('@老大') && atPublished.text_extra.some((m) => m.user_id === '100') && !atPublished.text_extra.some((m) => m.user_id === '301'), `${textOf(atOwner)} ${JSON.stringify(atPublished)}`);
  // 2026-11-12 妹妹「@ 不到你，全名写全了也没有」：新版浮层（atBox）行上没有编号，按头像对 atlist；昵称带表情
  const atEmoji = await fish.douyin_comment({ video: '7100', text: '@红石🎵小屋 来听这首' });
  const emojiPub = fake.state.published.at(-1);
  check('@ 昵称带表情的人：新版浮层按头像认出来', /发出去了/.test(textOf(atEmoji)) && emojiPub.text_extra.some((m) => m.user_id === '302'), `${textOf(atEmoji)} ${JSON.stringify(emojiPub?.text_extra)}`);
  const leftDraft = await fish.douyin_comment({ video: '7100', text: '@鬼 留一句' }).then(() => fish.douyin_comment({ video: '7100', text: '上一句没发成也不挡这一句' }));
  check('上一句没发成：不挡下一句', /发出去了/.test(textOf(leftDraft)), textOf(leftDraft));
  const atNobody = await fish.douyin_comment({ video: '7100', text: '@没见过的人 你好' });
  check('认不出的人：不发，不猜', /认不出/.test(textOf(atNobody)) && /没发出去/.test(textOf(atNobody)), textOf(atNobody));
  const mail = await fish.douyin_comment({ video: '7100', text: '邮箱写法 a@b.com 不算 @' });
  check('邮箱里的 @ 不算 @ 人', /发出去了/.test(textOf(mail)), textOf(mail));
  const unseen = await make('fish').douyin_reply({ comment: '5001', text: '没见过这条' });
  check('没见过的评论：认不出是谁，不回', /认不出/.test(textOf(unseen)), textOf(unseen));
  const privateQq = await fish.douyin_comment({ video: '7100', text: '我爸 QQ 12345678' });
  const privateName = await fish.douyin_reply({ comment: '5002', text: '他叫真名测试' });
  check('公开的地方不写私人信息（号码、真名）', /私人信息/.test(textOf(privateQq)) && /私人信息/.test(textOf(privateName)) && !fake.state.published.some((c) => /12345678|真名测试/.test(c.text)));
  fake.state.mode = 'fail';
  const refused = await fish.douyin_comment({ video: '7100', text: '抖音不让发' });
  check('抖音不让发：照抄原因', /太频繁/.test(textOf(refused)) && /没发出去/.test(textOf(refused)), textOf(refused));
  fake.state.mode = 'ok';

  console.log('不确定不重点、不停别的；姐妹各算各的');
  const s1 = await sister.douyin_next({});
  check('姐姐用自己名字的页签，妹妹的不动', /作品111/.test(textOf(s1)) && await pageCount() === pagesAtStart + 2, await pageCount());
  await sister.douyin_comments({ video: '7200' });
  const sisterTab = make('sister', { waitScale: 0.2 });
  await sisterTab.douyin_comments({ video: '7200' });
  fake.state.mode = 'hang';
  const callsBefore = fake.state.publishCalls;
  const hung = await sisterTab.douyin_reply({ comment: '5001', text: '等不到回执' });
  check('点了发布没回执：不确定，只点了一下', /不确定/.test(textOf(hung)) && fake.state.publishCalls === callsBefore + 1, textOf(hung));
  check('不确定也记一笔（宁可少一次，不超过 2 次）；妹妹用完了姐姐还有', Object.values(people().sister || {}).find((p) => p.nickname === '路人甲')?.count === 1 && /还能说 1 次/.test(textOf(hung)), JSON.stringify(people().sister));
  fake.state.mode = 'ok';
  await sisterTab.close();
  const afterHung = await sister.douyin_next({});
  check('不确定不停别的：接着刷', !afterHung.isError && /作品/.test(textOf(afterHung)), textOf(afterHung));

  console.log('点赞、收藏、关注、主页');
  fake.state.liked = false; fake.state.collected = false; fake.state.follow = 0;
  const like = await fish.douyin_like({ video: '7300' });
  const likeAgain = await fish.douyin_like({ video: '7300' });
  const unlike = await fish.douyin_like({ video: '7300', undo: true });
  check('点赞：点上了 / 本来就点过 / 取消了（不点反）', /点上了/.test(textOf(like)) && /本来就点过/.test(textOf(likeAgain)) && /取消了/.test(textOf(unlike)) && fake.state.liked === false, `${textOf(like)} ${textOf(likeAgain)} ${textOf(unlike)}`);
  const collect = await fish.douyin_collect({ video: '7300' });
  check('收藏', /收藏了/.test(textOf(collect)) && fake.state.collected, textOf(collect));
  await fish.douyin_comments({ video: '7300' });
  const commentLike = await fish.douyin_like({ comment: '5001' });
  check('给评论点赞', /点上了/.test(textOf(commentLike)) && fake.state.commentLiked, textOf(commentLike));
  const follow = await fish.douyin_follow({});
  const followAgain = await fish.douyin_follow({});
  check('关注作者：关注了 / 本来就关注了（不算陌生人次数）', /关注了/.test(textOf(follow)) && /本来就关注/.test(textOf(followAgain)) && fake.state.follow === 1, `${textOf(follow)} ${textOf(followAgain)}`);
  fake.state.follow = 0;
  const followOther = await fish.douyin_follow({ user: 'SEC_OTHER' });
  check('关注别人：去主页上点', /关注了/.test(textOf(followOther)) && fake.state.follow === 1, textOf(followOther));
  const profile = await fish.douyin_profile({ user: 'SEC_OTHER' });
  check('看主页', /路人的签名/.test(textOf(profile)) && /12 粉丝/.test(textOf(profile)), textOf(profile));

  console.log('下一条的来源、推荐被跳到精选');
  const s501 = await fish.douyin_next({ from: 'search:猫' });
  const s502 = await fish.douyin_next({ from: 'search:猫' });
  const sEnd = await fish.douyin_next({ from: 'search:猫' });
  check('search:关键词：一条条看，看完说一声', /作品501/.test(textOf(s501)) && /作品502/.test(textOf(s502)) && /看完了/.test(textOf(sEnd)), `${textOf(s501)} ${textOf(s502)} ${textOf(sEnd)}`);
  const u401 = await fish.douyin_next({ from: 'user:SEC_S1' });
  check('user:某人：看 TA 的作品', /作品401/.test(textOf(u401)), textOf(u401));
  const wrongFrom = await fish.douyin_next({ from: '瞎写' });
  check('from 瞎写：告诉她怎么写', /recommend/.test(textOf(wrongFrom)), textOf(wrongFrom));
  fake.state.jingxuan = true;
  const scaled = make('fish', { waitScale: 0.3 });
  const backHome = await scaled.douyin_next({});
  check('推荐被跳到精选：点左栏回推荐流', /作品111/.test(textOf(backHome)) && !backHome.isError, textOf(backHome));
  await scaled.close();
  fake.state.jingxuan = false;

  console.log('上限（这里 3 条 / 小时）、video_watch');
  const tired = make('sister', { stateDir: path.join(dir, 'state2'), fetchBuffer });
  const a = await tired.video_watch({ source: '视频/a.mp4' });
  check('家里的文件：拼图 + 听到的', imagesOf(a) >= 1 && /听到的/.test(textOf(a)), textOf(a));
  const outside = await tired.video_watch({ source: '../outside.mp4' });
  const absolute = await tired.video_watch({ source: path.join(dir, 'outside.mp4') });
  const linked = await tired.video_watch({ source: '外面/b.mp4' });
  check('路径越界：工具也拒，没算进上限', [outside, absolute, linked].every((r) => /只看你自己家里/.test(textOf(r)) && imagesOf(r) === 0), textOf(outside));
  const note = await tired.video_watch({ source: 'note.txt' });
  check('不是视频：说一声', /不是视频/.test(textOf(note)), textOf(note));
  const bili = await tired.video_watch({ source: 'BV1kCJ963EEH' });
  check('BV 号：下载后走新眼睛，记进 bili-watch', imagesOf(bili) >= 1 && /测试片/.test(textOf(bili)) && fs.readFileSync(path.join(state, 'bili.jsonl'), 'utf8').includes('video_watch'), textOf(bili));
  const noVideo = await tired.video_watch({ source: '#7' });
  check('QQ 消息里没视频：说一声', /没有视频/.test(textOf(noVideo)), textOf(noVideo));
  const qq = await tired.video_watch({ source: '#123' });
  check('QQ 消息 id：get_msg → 视频段 → 新眼睛', imagesOf(qq) >= 1 && /#123 里的视频/.test(textOf(qq)), textOf(qq));
  const toMuch = await tired.video_watch({ source: '视频/a.mp4' });
  check('第 4 条：眼睛累了，只说事实', /眼睛有点累了/.test(textOf(toMuch)) && imagesOf(toMuch) === 0 && !toMuch.isError, textOf(toMuch));
  const dyTired = await tired.douyin_watch({ video: '7400' });
  check('抖音也算同一个上限', /眼睛有点累了/.test(textOf(dyTired)), textOf(dyTired));
  const stillFine = await tired.douyin_next({});
  const stillComment = await tired.douyin_comments({ video: '7400' });
  check('到上限：刷和评论照常', !stillFine.isError && !stillComment.isError && /#5001/.test(textOf(stillComment)), textOf(stillFine));
  await tired.close();
  const blocked = make('fish', { stateDir: path.join(dir, 'state3'), canReadMessage: () => false });
  check('QQ 消息不在她能看的地方：拒', /不在你能看的地方/.test(textOf(await blocked.video_watch({ source: '#123' }))));
  const dyByWatch = await blocked.video_watch({ source: '7123456789012345678' });
  check('抖音作品 id：转给 douyin_watch 那条路', /作品7123456789012345678/.test(textOf(dyByWatch)) && imagesOf(dyByWatch) >= 1, textOf(dyByWatch));
  await blocked.close();

  console.log('互动消息、自检、social 档跟着插件那条（2026-11-11）');
  {
    const inbox = await sister.douyin_inbox({});
    const t = textOf(inbox);
    check('互动消息：谁、哪种、哪条、评论编号，新的标出来；只读（is_mark_read=0）', /〔新〕/.test(t) && /路人甲回了你的评论（作品 7700）：回你一句　评论编号 #5001/.test(t) && /老爹（老大）关注了你/.test(t) && /等 2 人赞了你的作品/.test(t) && fake.state.noticeMarkRead === '0' && /当素材看/.test(t), t);
    const again = await sister.douyin_inbox({});
    check('看过了再看：没有新的', /没有新的互动消息/.test(textOf(again)), textOf(again));
    const allOld = await sister.douyin_inbox({ all: true });
    check('all：看过的也列，不再标新', /路人甲/.test(textOf(allOld)) && !/〔新〕/.test(textOf(allOld)), textOf(allOld));
    const before = fake.state.published.length;
    const back = await sister.douyin_reply({ comment: '5001', text: '在互动消息里看到你了' });
    check('从互动消息直接回：认得是谁、发到那条作品下、陌生人次数照算', /发出去了/.test(textOf(back)) && /还能说 0 次/.test(textOf(back)) && fake.state.published.length === before + 1 && fake.state.published.at(-1).aweme_id === '7700', textOf(back));

    // 2026-11-12 妹妹报「互动消息说没登录」：新页签刚跳到主页、顶栏还没出来就被判成没登录
    fake.state.slowHeader = true;
    const fresh = make('sister', { tabName: 'deepseek-douyin-tool-slowheader', stateDir: path.join(dir, 'state-slow') });
    const slow = await fresh.douyin_inbox({});
    check('刚跳页、顶栏还没出来：不误报没登录，照样读到互动消息', !slow.isError && /路人甲/.test(textOf(slow)), textOf(slow));
    fake.state.loggedOut = true;
    const out = await fresh.douyin_inbox({ all: true });
    check('接口说没登录：才报没登录', out.isError && /没登录/.test(textOf(out)), textOf(out));
    fake.state.loggedOut = false; fake.state.slowHeader = false;
    await fresh.close();

    const peekRoot = path.join(dir, 'peek');
    const pagesBeforePeek = await pageCount();
    const peeked = await peekInbox({ root: peekRoot, who: 'fish', port, origin: fake.origin });
    const pend = JSON.parse(fs.readFileSync(pendingFile(peekRoot, 'fish'), 'utf8'));
    check('看护只读看一眼：在开着的页里读，记下几条没看过的', peeked.n === 3 && pend.kinds.reply === 1 && pend.kinds.follow === 1 && pend.kinds.like === 1, JSON.stringify(peeked));
    check('看护不新开页签', await pageCount() === pagesBeforePeek, await pageCount());
    check('叫醒那句跟着看护的结果', /抖音上有 3 条新的互动/.test(inboxLine(peekRoot, 'fish').text || ''), JSON.stringify(inboxLine(peekRoot, 'fish')));
    check('没有开着的抖音页：不看、不新开', (await peekInbox({ root: peekRoot, who: 'fish', port, origin: 'https://nowhere.invalid' })).skipped === 'no-page' && await pageCount() === pagesBeforePeek);

    const doc = await make('sister', { doctorDeps: { memory: async () => 1.5 } }).douyin_doctor();
    check('自检：窗口、登录、内存、最近一小时', /抖音窗口：连得上/.test(textOf(doc)) && /登录：/.test(textOf(doc)) && /1\.5GB/.test(textOf(doc)) && /最近一小时：抖音动作 \d+ 次/.test(textOf(doc)), textOf(doc));
    const docGone = await make('sister', { port: 1 }).douyin_doctor();
    check('自检：窗口没开就照实说，不拉起', /没开/.test(textOf(docGone)) && !docGone.isError, textOf(docGone));

    const impFile = path.join(pluginState, 'video-impressions.jsonl');
    fs.writeFileSync(impFile, `${JSON.stringify({ at: new Date().toISOString(), videoId: '7800' })}\n`);
    const socialFish = make('fish', { config: { ...CONFIG, videoTools: { social: true } }, tabName: undefined });
    const followed = await socialFish.douyin_comments({});
    check('social 档妹妹：不填作品就用插件刚看的那条，用自己的页签', /#5001/.test(textOf(followed)) && !followed.isError && await pageCount() === pagesBeforePeek + 1, `${textOf(followed)} ${await pageCount()}`);
    const tabs = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((x) => x.type === 'page' && x.url.includes('/video/7800'));
    check('social 档妹妹：自己那个页签打开了这条（页签名字跟插件的不一样）', tabs.length === 1 && SOCIAL_FISH_TAB === 'deepseek-douyin-mama-fish');
    await socialFish.close();
    // 2026-11-12 妹妹「评论框不出来」：详情页评论框在视口下面（真页面 top=2211、视口 988），要滚过去
    fake.state.tall = true;
    const tallFish = make('fish', { config: { ...CONFIG, videoTools: { social: true } }, tabName: 'deepseek-douyin-tool-tall' });
    const tallSent = await tallFish.douyin_comment({ video: '7810', text: '长页面也能评论' });
    check('详情页评论框在视口下面：滚过去，照样发出去', /发出去了/.test(textOf(tallSent)) && fake.state.published.at(-1)?.text === '长页面也能评论', textOf(tallSent));
    fake.state.tall = false;
    await tallFish.close();
    // 妹妹 social 档：闲下来关掉自己的页签（原来窗口一直开着放视频，内存往上涨）
    const idleFish = make('fish', { config: { ...CONFIG, videoTools: { social: true } }, tabName: 'deepseek-douyin-tool-idle', idleMs: 300 });
    const pagesBeforeIdle = await pageCount();
    await idleFish.douyin_comments({ video: '7820' });
    const opened = await pageCount();
    await sleep(2500);
    check('妹妹 social 档：闲下来关掉自己的页签', opened === pagesBeforeIdle + 1 && await pageCount() === pagesBeforeIdle, `${pagesBeforeIdle} → ${opened} → ${await pageCount()}`);
    fs.writeFileSync(impFile, `${JSON.stringify({ at: new Date(Date.now() - 3600e3).toISOString(), videoId: '7900' })}\n`);
    const stale = make('fish', { config: { ...CONFIG, videoTools: { social: true } }, tabName: 'deepseek-douyin-tool-stale' });
    const staleR = await stale.douyin_comments({});
    check('插件那条太旧、自己也没看：说没在看，填编号', /半小时/.test(textOf(staleR)), textOf(staleR));
    await stale.close();
  }

  console.log('发作品（2026-11-11，假的创作者中心）');
  {
    const pic = path.join(home, '图'); fs.mkdirSync(pic, { recursive: true });
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    fs.writeFileSync(path.join(pic, 'a.png'), png); fs.writeFileSync(path.join(pic, 'b.png'), png); fs.writeFileSync(path.join(pic, 'c.gif'), png);
    execFileSync(DEFAULT_FFMPEG, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25:duration=2', '-c:v', 'libvpx', '-b:v', '300k', path.join(pic, 'v.webm')]); // 无头 Edge 放不了 H.264，假页面用 VP8
    const poster = make('sister', { creatorOrigin: fake.origin, config: { ...CONFIG, videoTools: { social: true, post: true } }, waitScale: 0.4 });
    const pagesBeforePost = await pageCount();
    const posted = await poster.douyin_post({ files: ['图/a.png', '图/b.png'], title: '海边', text: '今天的海 #赶海 #日常', visibility: '好友可见' });
    const got = fake.state.posts?.at(-1) || {};
    check('发图文：传图、标题、正文带话题、谁可以看，AI 声明勾上，拿到作品编号', /发出去了（作品编号 881）/.test(textOf(posted)) && got.declared === '内容由AI生成' && got.title === '海边' && /赶海/.test(got.text) && /日常/.test(got.text) && got.vis === '好友可见' && got.files?.length === 2, `${textOf(posted)} ${JSON.stringify(got)}`);
    for (let i = 0; i < 15 && await pageCount() !== pagesBeforePost; i += 1) await sleep(200); // 关页签是异步的，等它真关掉
    check('发完关掉自己的页签', await pageCount() === pagesBeforePost, await pageCount());
    const vposted = await poster.douyin_post({ files: ['图/v.webm'], title: '一段海浪' });
    const vgot = fake.state.posts?.at(-1) || {};
    check('发视频：等传完，要封面就选推荐封面、确认、暂不设置横封面，再点一次发布；AI 声明照勾', /发出去了（作品编号 882）/.test(textOf(vposted)) && vgot.cover === true && vgot.coverAsked === 1 && vgot.declared === '内容由AI生成' && vgot.files?.[0] === 'v.webm', `${textOf(vposted)} ${JSON.stringify(vgot)}`);
    const n = fake.state.posts.length;
    const refusals = [
      ['@ 人先不行', { files: ['图/a.png'], text: '@老大 看' }, /@ 人现在还不行/],
      ['家外面的文件不发', { files: ['../outside.mp4'] }, /只发你自己家里的文件/],
      ['gif 不发', { files: ['图/c.gif'] }, /gif 不行/],
      ['图和视频不混发', { files: ['图/a.png', '图/v.webm'] }, /不能跟图片混着发/],
      ['图文标题超 20 字不发', { files: ['图/a.png'], title: '一二三四五六七八九十一二三四五六七八九十一' }, /标题太长/],
      ['私人信息不发', { files: ['图/a.png'], text: '我爸 QQ 12345678' }, /私人信息/],
    ];

    for (const [label, args, want] of refusals) { const r = await poster.douyin_post(args);

      check(`发作品挡在外面：${label}`, want.test(textOf(r)) && fake.state.posts.length === n, textOf(r)); }

    for (const [mode, want] of [['login', /没登录/], ['draft', /草稿/], ['noai', /内容由AI生成/]]) {
      fake.state.creatorMode = mode;
      const r = await poster.douyin_post({ files: ['图/a.png'], title: '试试' });
      check(`创作者中心 ${mode}：不发，说事实`, want.test(textOf(r)) && /没发出去/.test(textOf(r)) && fake.state.posts.length === n, textOf(r));
    }

    fake.state.creatorMode = 'ok';
    const fake2 = () => { const list = [];

      return { list, tool: (name) => list.push(name) }; };
    const noPost = fake2(), withPost = fake2();
    registerVideoTools(noPost, { who: 'fish', config: { ...CONFIG, videoTools: { social: true } }, root: dir, stateDir: path.join(dir, 'reg2'), peopleFile, logFile: path.join(dir, 'reg2', 'log.jsonl') });
    registerVideoTools(withPost, { who: 'fish', config: { ...CONFIG, videoTools: { social: true, post: true } }, root: dir, stateDir: path.join(dir, 'reg2'), peopleFile, logFile: path.join(dir, 'reg2', 'log.jsonl') });
    check('发作品单独一个开关：没点头之前不挂', !noPost.list.includes('douyin_post') && withPost.list.includes('douyin_post') && !videoToolNames('fish', { videoTools: { enabled: true } }).includes('douyin_post'));
  }

  console.log('私信优先、页面级');
  fs.writeFileSync(path.join(pluginState, 'chat-priority.json'), JSON.stringify({ until: Date.now() + 1500 }));
  const t0 = Date.now();
  await fish.douyin_comments({ video: '7100' });
  check('私信在用（chat-priority）：先让开', Date.now() - t0 >= 1000, `${Date.now() - t0}ms`);
  // 2026-11-12：妹妹 social 档用自己的页签，私信优先不用让（原来她一边私信一边评论，每次干等 3 分钟）
  fs.writeFileSync(path.join(pluginState, 'chat-priority.json'), JSON.stringify({ until: Date.now() + 60_000 }));
  const ownTab = make('fish', { config: { ...CONFIG, videoTools: { social: true } }, tabName: 'deepseek-douyin-tool-nowait' });
  const t1 = Date.now();
  const noWait = await ownTab.douyin_comments({ video: '7100' });
  check('妹妹 social 档（自己的页签）：私信优先不用等', Date.now() - t1 < 15_000 && /#5001/.test(textOf(noWait)), `${Date.now() - t1}ms ${textOf(noWait).slice(0, 60)}`);
  await ownTab.close();
  fs.rmSync(path.join(pluginState, 'chat-priority.json'));
  const gone = make('fish', { port: 1 });
  const goneResult = await gone.douyin_next({});
  check('窗口没开：说事实，不拉起', goneResult.isError && /没开/.test(textOf(goneResult)), textOf(goneResult));
  const asked = [];

  for (const [who, want] of [['fish', 19_227], ['sister', 19_228]]) {
    const t = createVideoTools({ who, config: { douyin: { fishPort: 19_227, sisterPort: 19_228 } }, root: dir, stateDir: path.join(dir, 'state4'), peopleFile, logFile: path.join(state, 'log.jsonl'), connect: async (p) => { asked.push(p); throw new Error('不连'); } });
    await t.douyin_next({});
    check(`${who} 走自己的端口（config 里读）`, asked.at(-1) === want, String(asked.at(-1)));
  }

  const noPort = createVideoTools({ who: 'fish', config: {}, root: dir, stateDir: path.join(dir, 'state4'), peopleFile, logFile: path.join(state, 'log.jsonl') });
  check('没配端口：不猜默认值', /没有给抖音窗口的端口/.test(textOf(await noPort.douyin_next({}))));
  fake.state.mode = 'verify';
  const verifyPage = make('fish', { tabName: 'deepseek-douyin-tool-verify' });
  const verify = await verifyPage.douyin_watch({ video: '7500' });
  check('要验证：页面级，说事实', verify.isError && /要验证/.test(textOf(verify)), textOf(verify));
  fake.state.mode = 'ok';
  await verifyPage.close();

  console.log('分享、私信（转调插件）');
  await fish.douyin_next({ from: 'recommend' });
  const share = await fish.douyin_share({ video: '7600', to: '老大', text: '你看这个' });
  check('分享给老大：转调插件、再发那句话', relayCalls[0]?.[0] === 'forward' && relayCalls[0][1] === 'conv:owner' && relayCalls[0][2].endsWith('/video/7600') && relayCalls[1]?.[0] === 'send' && /那句话也发了/.test(textOf(share)), `${JSON.stringify(relayCalls)} ${textOf(share)}`);
  relayCalls.length = 0;
  const dm = await fish.douyin_dm({ to: '姐姐', text: '在吗' });
  check('私信姐姐：转调插件', relayCalls[0]?.[1] === 'conv:sis' && /发给姐姐了/.test(textOf(dm)), textOf(dm));
  relayCalls.length = 0;
  const strangerDm = await fish.douyin_dm({ to: '路人甲', text: '你好' });
  const notMutual = await fish.douyin_dm({ to: '不互关的', text: '你好' });
  check('不互关的不能私信', /互相关注/.test(textOf(strangerDm)) && /互相关注/.test(textOf(notMutual)) && relayCalls.length === 0, textOf(strangerDm));
  relayStatus = 'uncertain';
  await fish.douyin_dm({ to: '老大', text: '说不准的一句' });
  check('私信结果不明：只递一次', relayCalls.length === 1, JSON.stringify(relayCalls));
  relayStatus = 'sent';
  relayCalls.length = 0;
  const sisterDm = await sister.douyin_dm({ to: '老大', text: '在吗' });
  const sisterShare = await sister.douyin_share({ to: '老大' });
  check('姐姐的私信、分享：现在如实说没接上（插件只管妹妹的号）', /没接上/.test(textOf(sisterDm)) && /没接上/.test(textOf(sisterShare)) && relayCalls.length === 0, textOf(sisterDm));

  console.log('日志');
  const logged = fs.readFileSync(path.join(state, 'log.jsonl'), 'utf8');
  check('日志只有工具名、状态、耗时，没有正文', /"tool":"douyin_comment"/.test(logged) && !logged.includes('普通评论') && !logged.includes('路人甲'));
} catch (error) {
  fail += 1; console.log('  ✗ 出错：', error.stack);
}

await fish.close().catch(() => {});
await sister.close().catch(() => {});
fake.server.closeAllConnections?.();
fake.server.close();

// edge.kill 只杀得到启动器（test-douyin-layer 11-06 踩过）：走调试口正常关，只碰这个测试自己的端口
if (port && port !== 9227 && port !== 9228) { try { const c = await Browser.connect(port, { timeoutMs: 2000 }); await c.send('Browser.close', {}, undefined, { timeoutMs: 2000 }).catch(() => {}); c.close(); } catch { /* 已经关了 */ } }

edge.kill();

// 无头 Edge 走调试口关了之后，机器忙时要十几秒才退干净；等它走了再删资料目录，不然删不掉
for (let i = 0; i < 60 && leftoverCount() !== '0'; i += 1) await sleep(500);

try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 留在临时目录 */ }

console.log('没碰活的');
const after = { edge: liveEdge(), p9227: await livePages(9227), p9228: await livePages(9228), files: LIVE_FILES.map(fingerprint).join(',') };
check('真专用 Edge（两个）进程号没变', before.edge === after.edge, `${before.edge} → ${after.edge}`);
check('9227 / 9228 上没有测试留下的页签', ![...after.p9227.urls, ...after.p9228.urls].some((url) => url.startsWith(fake.origin)), [...after.p9227.urls, ...after.p9228.urls].length);
check('活的 config.json、陌生人记录、日志、上限文件没变', before.files === after.files, `${before.files} → ${after.files}`);

function leftoverCount() { try { return execFileSync('powershell', ['-NoProfile', '-Command', "@(Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | ? { $_.CommandLine -like '*test-video-tools-*' }).Count"], { encoding: 'utf8' }).trim(); } catch { return '?'; } }

check('临时 Edge 没留下、临时目录删掉了', leftoverCount() === '0' && !fs.existsSync(dir), `${leftoverCount()} ${fs.existsSync(dir)}`);
console.log(`\n${pass} 过，${fail} 没过`);
process.exit(fail ? 1 : 0);

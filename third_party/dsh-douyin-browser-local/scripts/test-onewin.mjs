// 本机补丁 onewin（2026-11-05）测试：一个 Edge 里刷视频、私信两个窗口各认各的，不会抢到同一页。
// 全部是假的浏览器对象，不连任何端口、不碰真 Edge。
import { BrowserController } from '../core.mjs';
import { BrowserLauncher } from '../browser-launcher.mjs';

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name} ${detail}`); } };

function fakePage(name, url = 'https://www.douyin.com/?recommend=1') {
  const page = { name, href: url, closed: false, newWindow: false,
    url: () => page.href, isClosed: () => page.closed,
    evaluate: async (fn, arg) => { const src = String(fn); if (src.includes('window.name =') || src.includes('window.name=')) { page.name = arg; return undefined; } if (src.includes('window.name')) return page.name; return false; },
    setDefaultTimeout() {}, setDefaultNavigationTimeout() {}, on() {},
    goto: async next => { page.href = next; }, locator: () => { const l = { waitFor: async () => {}, filter: () => ({ click: async () => {} }), first: () => l }; return l; } };
  return page;
}
function fakeBrowser(pages) { const context = { pages: () => pages }; return { isConnected: () => true, contexts: () => [context], context }; }
async function connectAs(source, pages) {
  const controller = new BrowserController({ source });
  controller.browser = fakeBrowser(pages);
  controller.navigate = async () => {}; // 假页面不出视频，导航不测
  controller.newWindowPage = async () => { const page = fakePage('', 'about:blank'); page.newWindow = true; pages.push(page); return page; };
  return controller.connect();
}

console.log('私信');
{
  // 2026-11-05 晚 chatrestore：Edge 冷启动恢复出来一个没名字的 /chat 页，私信认它，不再多开一个窗口
  const restored = fakePage('', 'https://www.douyin.com/chat');
  const pages = [restored];
  const chat = await connectAs('dsh-chat', pages);
  check('冷启动恢复的 /chat 页（没名字）：私信认它、起名字，不多开窗口', chat === restored && pages.length === 1 && restored.name === 'deepseek-douyin-dsh-chat');
  const other = fakePage('', 'https://www.douyin.com/?recommend=1');
  const pages2 = [other];
  const chat2 = await connectAs('dsh-chat', pages2);
  check('没名字的推荐页不认', chat2 !== other && other.name === '');
  const watchPages = [fakePage('', 'https://www.douyin.com/chat')];
  const watch = await connectAs('dsh', watchPages);
  check('刷视频不认没名字的 /chat 页', watch !== watchPages[0]);
}
{
  // 2026-11-07 coldstart：冷启动恢复出来的残留，私信认领恢复页时清掉；有名字的、别的网站的不碰
  const closable = (...args) => { const page = fakePage(...args); page.close = async () => { page.closed = true; }; return page; };
  const blank = closable('', 'about:blank');
  const restoredVideo = closable('', 'https://www.douyin.com/video/1');
  const restored = closable('', 'https://www.douyin.com/chat');
  const namedWatch = closable('deepseek-douyin-dsh', 'https://www.douyin.com/video/2');
  const namedBlank = closable('deepseek-douyin-dsh', 'about:blank');
  const elsewhere = closable('', 'https://example.com/');
  const chat = await connectAs('dsh-chat', [blank, restoredVideo, restored, namedWatch, namedBlank, elsewhere]);
  check('冷启动：私信认恢复页，空白页和恢复的 /video 关掉', chat === restored && blank.closed && restoredVideo.closed && !restored.closed);
  check('冷启动：有名字的页、别的网站不碰', !namedWatch.closed && !namedBlank.closed && !elsewhere.closed);
  const stray = closable('', 'about:blank');
  const own = closable('deepseek-douyin-dsh-chat', 'https://www.douyin.com/chat');
  await connectAs('dsh-chat', [stray, own]);
  check('平时（私信页有名字）不清，别的页不关', !stray.closed);
  const stuck = closable('', 'about:blank');
  stuck.evaluate = async () => { throw new Error('页面卡着'); };
  const again = closable('', 'https://www.douyin.com/chat');
  await connectAs('dsh-chat', [stuck, again]);
  check('问不出名字的页不关', !stuck.closed);
}
{
  const launcher = fakePage('deepseek-douyin-launcher');
  const chat = await connectAs('dsh-chat', [launcher]);
  check('只有 launcher 页时，私信不去占它，自己开一个新窗口', chat !== launcher && chat.newWindow && launcher.name === 'deepseek-douyin-launcher');
  const own = fakePage('deepseek-douyin-dsh-chat');
  const got = await connectAs('dsh-chat', [fakePage('deepseek-douyin-launcher'), own]);
  check('有自己名字的页就用自己那页', got === own);
}
console.log('刷视频');
{
  const chatPage = fakePage('deepseek-douyin-dsh-chat');
  const launcher = fakePage('deepseek-douyin-launcher');
  const watch = await connectAs('dsh', [chatPage, launcher]);
  check('刷视频认 launcher（准备态），不碰私信页', watch === launcher && chatPage.name === 'deepseek-douyin-dsh-chat');
  const own = fakePage('deepseek-douyin-dsh');
  const got = await connectAs('dsh', [fakePage('deepseek-douyin-launcher'), own]);
  check('launcher 和自己的页都在时，先用自己的', got === own);
  const alone = fakePage('deepseek-douyin-dsh-chat');
  const fresh = await connectAs('dsh', [alone]);
  check('只有私信页时，刷视频另开一个窗口', fresh !== alone && fresh.newWindow && alone.name === 'deepseek-douyin-dsh-chat');
}
console.log('准备入口（/browser/open）');
{
  const chatPage = fakePage('deepseek-douyin-dsh-chat');
  const pages = [chatPage];
  const browser = { contexts: () => [{ pages: () => pages }] };
  const launcher = new BrowserLauncher({ getBrowser: async () => browser });
  check('准备入口不认私信页', await launcher.findPage(browser, 'deepseek-douyin-launcher') === null);
  const watch = fakePage('deepseek-douyin-dsh'); pages.push(watch);
  check('准备入口认刷视频那一页', await launcher.findPage(browser, 'deepseek-douyin-launcher') === watch);
}
console.log(`\n${pass} 过，${fail} 没过`);
process.exit(fail ? 1 : 0);

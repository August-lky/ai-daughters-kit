// 姐姐的抖音窗口（方案-抖音重做-2026-11-05.md 第八节；老大 11-05：两窗口一个 Edge 进程）。
// 起姐姐自己的那一个 Edge（资料目录 ~/.dsh/douyin-browser-sister/profile，端口 9228），里面两个窗口：
//   刷视频 deepseek-douyin-sister（打开就停在抖音首页，老大在这个窗口里登号）
//   私信   deepseek-douyin-sister-chat
// 登号是老大的事：妈妈不替他登。
//
// 用法：node scripts/douyin-sister-login.mjs         打开窗口（已经开着就不再开）
//       node scripts/douyin-sister-login.mjs --check 只读：看登没登好（窗口没开就说没开，不会去开）
import { SISTER, alive, ensureEdge, ensureWindows } from '../src/douyin/sister-edge.js';
import { Browser } from '../src/douyin/cdp.js';
import * as L from '../src/douyin/locators.js';
import { lookOnce } from '../src/douyin/sister-shadow.js';

if (process.argv.includes('--check')) {
  if (!await alive(SISTER.port)) { console.log('姐姐的抖音窗口没开。'); process.exit(0); }
  // 只读：看私信窗口（一直挂着的那个；刷视频窗口睡着会关掉）。lookOnce 不开新页
  const flags = await lookOnce({ port: SISTER.port });
  if (!flags?.onDouyin) console.log('私信那个窗口不在抖音页上。');
  else if (flags.verify) console.log('抖音在要验证，在窗口里按提示做完就好。');
  else console.log(flags.loggedIn ? '登好了：右上角有「消息」、没有「登录」按钮。' : '还没登好：右上角还是「登录」。');
  process.exit(0);
}

const { started } = await ensureEdge({ url: L.homeUrl() });
if (started) {
  // 刚起来的第一个窗口就当刷视频窗口：给它起名字，免得再多开一个
  const browser = await Browser.connect(SISTER.port);
  const first = (await browser.pages())[0];
  if (first) { const { sessionId } = await browser.send('Target.attachToTarget', { targetId: first.targetId, flatten: true }); await browser.send('Runtime.evaluate', { expression: `window.name = ${JSON.stringify(SISTER.windows.watch)}` }, sessionId); await browser.send('Target.detachFromTarget', { sessionId }); }
  browser.close();
}
await ensureWindows({ openWatch: true }); // 登号要在刷视频窗口里看到抖音首页
console.log(started ? '姐姐的抖音窗口打开了（两个窗口：刷视频、私信）。在停在抖音首页的那个窗口右上角点「登录」。' : '姐姐的抖音窗口本来就开着，两个窗口都在。');

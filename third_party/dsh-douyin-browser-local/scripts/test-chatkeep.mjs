// 本机补丁 chatkeep（2026-11-05 晚，老大）测试：醒来不自动开刷；睡着私信页不换空白、每 5 分钟确认挂着。
// 全部是假的浏览器对象和临时目录，不连任何端口、不碰真 Edge、不动插件的 state。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AutoContinue, ASLEEP_STOP_MESSAGE } from '../auto-continue.mjs';
import { BrowserController } from '../core.mjs';
import { ChatService } from '../chat-service.mjs';

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name} ${detail}`); } };

console.log('醒来不自动开刷');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatkeep-'));
  const bridge = fs.mkdtempSync(path.join(os.tmpdir(), 'chatkeep-bridge-'));
  fs.writeFileSync(path.join(bridge, 'sleep-state.json'), JSON.stringify({ sleeping: true }));
  const auto = new AutoContinue({ stateDir: dir, bridgeStateDir: bridge, getWatch: async () => { throw new Error('不该去开'); }, getController: async () => ({}) });
  auto.markStarted();
  auto.onFinished('stopped', ASLEEP_STOP_MESSAGE);
  const s = auto.read();
  check('睡着停下的那一轮：不续、不排醒来接上', s.wanted === false && s.nextAt === null && s.lastReason === 'asleep-stopped' && auto.timer === null, JSON.stringify(s));
  fs.writeFileSync(auto.file, JSON.stringify({ version: 1, enabled: true, wanted: true, nextAt: Date.now() + 60_000, lastReason: 'asleep' }));
  auto.resume();
  check('旧版本排下的「醒了接上」重启后也不接', auto.read().wanted === false && auto.timer === null);
  auto.write({ wanted: true, nextAt: Date.now(), lastReason: 'retry:x' });
  await auto.fire();
  check('别的续轮赶上她睡着：不续', auto.read().wanted === false && auto.timer === null);
  auto.dispose();
}

console.log('睡着私信页不换空白');
{
  const page = { name: 'deepseek-douyin-dsh-chat', href: 'https://www.douyin.com/?recommend=1', isClosed: () => false, url: () => page.href,
    evaluate: async () => page.name, goto: async next => { page.href = next; } };
  const controller = new BrowserController({ source: 'dsh' });
  controller.browser = { isConnected: () => true, contexts: () => [{ pages: () => [page] }] };
  const fake = (name, href) => { const p = { name, href, closed: false, isClosed: () => p.closed, url: () => p.href, evaluate: async () => p.name, close: async () => { p.closed = true; }, goto: async next => { p.href = next; } }; return p; };
  // 名字用 test-…，锁文件 tab-test-….lock 用完就删，跟插件自己的 tab-dsh 锁不撞
  const watch = fake('deepseek-douyin-test-watch', 'https://www.douyin.com/?recommend=1'), oldBlank = fake('deepseek-douyin-test-old', 'about:blank'), other = fake('', 'https://www.douyin.com/');
  controller.browser = { isConnected: () => true, contexts: () => [{ pages: () => [page, watch, oldBlank, other] }] };
  const r = await controller.leaveForSleep();
  check('私信页留在抖音上、不关', page.href.startsWith('https://www.douyin.com') && !page.closed);
  check('刷视频页直接关掉（不换空白），以前留下的空白页也关', watch.closed && oldBlank.closed && r.left === 2, JSON.stringify(r));
  check('不是她的页不动', !other.closed);
}

console.log('睡着每 5 分钟确认私信页挂着');
{
  let opened = 0;
  const service = Object.create(ChatService.prototype);
  Object.assign(service, { abort: new AbortController(), busy: false, log: () => {}, browser: { controller: { withPage: async fn => { opened++; return fn(); } } } });
  const t0 = 1_800_000_000_000;
  await service.keepPageWhileAsleep(t0);
  await service.keepPageWhileAsleep(t0 + 60_000);
  await service.keepPageWhileAsleep(t0 + 5 * 60_000);
  check('第一次就挂、5 分钟内不重复、到点再挂', opened === 2 && service.busy === false, `opened=${opened}`);
  service.browser.controller.withPage = async () => { throw new Error('Edge 没起来'); };
  const ok = await service.keepPageWhileAsleep(t0 + 20 * 60_000);
  check('挂不上只记一笔，不抛', ok === false && service.busy === false);
}

console.log(`\n${pass} 过，${fail} 没过`);
process.exit(fail ? 1 : 0);

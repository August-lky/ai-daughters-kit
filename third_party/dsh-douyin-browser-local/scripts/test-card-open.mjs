// 本机补丁（2026-11-06，cardopen）：点分享卡片拿作品号。假页面，不碰真的 Edge。
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const { ChatBrowser, workIdOf } = await import(`file://${path.join(here, '..', 'chat-browser.mjs').replaceAll('\\', '/')}`);
const ID = `msg:${'a'.repeat(64)}`;
const CHAT = 'https://www.douyin.com/chat';

function fakePage(url, { onClick = () => {} } = {}) {
  const page = new EventEmitter();
  page.current = url; page.closed = false;
  page.url = () => page.current;
  page.isClosed = () => page.closed;
  page.close = async () => { page.closed = true; };
  page.opener = async () => null;
  page.waitForLoadState = async () => {};
  page.waitForTimeout = (ms) => new Promise((r) => setTimeout(r, ms));
  page.evaluate = async () => ({});
  page.bringToFront = async () => {};
  page.context = () => ({ pages: () => [page] });
  page.waitForEvent = (name, { timeout }) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), timeout);
    page.once(name, (v) => { clearTimeout(t); resolve(v); });
  });
  page.locator = () => ({ count: async () => 1, click: async () => onClick(page) });
  return page;
}
async function open(page, media = {}) {
  const fake = {
    controller: { source: 'dsh', withPage: (fn) => fn(page), limits: () => ({ beforeAction: () => ({ allowed: true }) }) },
    select: async () => ({ contact: {}, flags: {} }), stableConversation: async () => ({ messages: [] }), markMessages: async () => {},
    publicMessages: () => [{ id: ID, media: { type: 'shared-work', safeOpenSelector: 'x', isPhotoGallery: false, ...media } }]
  };
  return ChatBrowser.prototype.openSharedVideo.call(fake, 'r', ID, { allowed: true });
}

assert.equal(workIdOf('https://www.douyin.com/video/123'), '123');
assert.equal(workIdOf('https://www.douyin.com/note/456/'), '456');
assert.equal(workIdOf('https://www.iesdouyin.com/share/video/789/?x=1'), '789');
assert.equal(workIdOf('https://www.douyin.com/chat?modal_id=11'), '11');
assert.equal(workIdOf('https://www.douyin.com/user/self?aweme_id=22'), '22');
assert.equal(workIdOf(CHAT), null);
assert.equal(workIdOf('https://www.douyin.com/video/abc'), null);
console.log('✅ 作品号：video、note、分享页、modal_id、aweme_id 都认，聊天页和非数字不算');

{ // 10-24 写过的情况：弹窗 3 秒后才出来
  let p2;
  const page = fakePage(CHAT, { onClick: (me) => { setTimeout(() => { p2 = fakePage('https://www.douyin.com/video/700'); me.emit('popup', p2); }, 3000); } });
  const r = await open(page);
  assert.equal(r.videoId, '700'); assert.equal(r.url, 'https://www.douyin.com/video/700'); assert.ok(p2.closed, '用完关掉');
  console.log('✅ 晚到的弹窗也等到，拿到号后关掉');
}
{ // 弹窗先是空白，过一会儿才跳到作品页
  const page = fakePage(CHAT, { onClick: (me) => { const p2 = fakePage('about:blank'); me.emit('popup', p2); setTimeout(() => { p2.current = 'https://www.douyin.com/note/701'; }, 500); } });
  assert.equal((await open(page)).videoId, '701');
  console.log('✅ 弹窗后跳转、图文 /note/ 都拿得到号');
}
{ // 本页浮层：不用等满 8 秒
  const page = fakePage(CHAT, { onClick: (me) => { setTimeout(() => { me.current = `${CHAT}?modal_id=702`; }, 200); } });
  const t = Date.now(), r = await open(page);
  assert.equal(r.videoId, '702'); assert.ok(Date.now() - t < 3000, `浮层到了就走，用了 ${Date.now() - t}ms`);
  console.log('✅ 本页浮层到了马上走');
}
{ // 原来就停在一个作品页上、点了没变：不能拿旧号冒充
  const r = await open(fakePage('https://www.douyin.com/video/9'));
  assert.equal(r.videoId, null); assert.ok(r.reason.includes('原详情页'), r.reason);
  console.log('✅ 点了没变不拿旧号冒充');
}
{ // 怎么都没号：照实说地址，不崩
  const r = await open(fakePage(CHAT));
  assert.equal(r.videoId, null); assert.ok(r.reason.includes('www.douyin.com/chat'), r.reason);
  console.log('✅ 真拿不到时照实说实际地址');
}
{ // 已有链接不用点
  const page = fakePage(CHAT, { onClick: () => assert.fail('不该点') });
  assert.equal((await open(page, { url: 'https://www.douyin.com/video/5', videoId: '5' })).source, 'dom-link');
  console.log('✅ 卡片带链接时不用点');
}
console.log('全部通过');
process.exit(0);

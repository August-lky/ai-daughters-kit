// 2026-11-21 姐姐的抖音私信（src/douyin/sister-dm.js）：认人（只互关）、一条消息怎么说、发一句（草稿不动、回读对不上不点、等它出现、没等到算不确定），影子记「谁发来几条」，【家·灯塔】那句。假页面，不碰真窗口。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dmContactOf, messageLine, dmSend, dmContacts } from '../src/douyin/sister-dm.js';
import { writeDmPending, dmLive } from '../src/douyin/sister-chat-shadow.js';
import { dmLine } from '../src/douyin/inbox-watch.js';
import { videoToolNames } from '../src/video-tools.js';

let n = 0;
const t = async (name, fn) => { await fn(); n += 1; console.log('ok', name); };
const config = { douyin: { people: { owner: { nickname: '某某某🐳🐠' }, sisters: { fish: { nickname: '小鲸鱼' }, sister: { nickname: '克劳德' } }, friends: [] } }, videoTools: { enabled: true } };

await t('认人：老大、妹妹（各种叫法）能私信，陌生人不行', () => {
  assert.equal(dmContactOf(config, '老爹').contact.nickname, '某某某🐳🐠');
  assert.equal(dmContactOf(config, '小鲸鱼').contact.key, 'fish');
  assert.match(dmContactOf(config, '路人甲').reason, /还没互相关注/);
  assert.equal(dmContacts(config).length, 2);
});

await t('一条消息说给她听：分享的视频给作品编号，图片让她去看', () => {
  assert.equal(messageLine({ direction: 'incoming', kind: 'text', text: '在吗' }, 3, '老大'), '#3 老大：在吗');
  assert.match(messageLine({ direction: 'incoming', kind: 'video', media: { title: '猫', videoId: '123456789' } }, 1, '妹妹'), /分享了一个视频《猫》，作品编号 123456789，想看用 douyin_watch/);
  assert.match(messageLine({ direction: 'outgoing', kind: 'image' }, 2, '老大'), /#2 你：\[图片，想看用 douyin_chat_observe\]/);
  // 2026-11-21 老大分享图片评论（妹妹那边看不到的那种）：说清楚是一张图、来自哪条视频、怎么看
  const card = messageLine({ direction: 'incoming', kind: 'text', text: '[分享评论] @至阳之入：（没读到评论文字）', media: { type: 'shared-comment', commenter: '至阳之入', commentText: null, hasImage: true, videoId: '7700670463629975802', title: '生活不易 小兔卖艺～' } }, 3, '老大');

  assert.match(card, /分享了@至阳之入 的评论：一张图，来自视频《生活不易 小兔卖艺～》（想看图用 douyin_chat_observe；视频作品编号 7700670463629975802，想看用 douyin_watch）/);
});

/** 假私信页：会话、输入框、发送按钮。onSend 决定点了发送以后会话里出现什么。 */
function fakeTab({ draft = '', echo = true, failed = false, keepText = null } = {}) {
  const state = { draft, messages: [{ direction: 'incoming', kind: 'text', text: '你好' }], clicks: 0, sent: 0 };
  const conv = () => ({ displayName: '某某某🐳🐠', messages: state.messages.map((m) => ({ ...m })), loading: false });

  return {
    state,
    async evaluate(fn) {
      const src = String(fn);

      if (src.includes('conversation-item') && !src.includes('msg-input')) return [{ displayName: '某某某🐳🐠', index: 0 }];
      if (src.includes('msg-input')) return { x: 10, y: 10, draft: state.draft };
      if (src.includes('send-msg-btn')) return { x: 50, y: 10 };

      return conv();
    },
    async clickAt(x) {
      state.clicks += 1;

      if (x === 50) { state.sent += 1;

        if (echo) state.messages.push({ direction: 'outgoing', kind: 'text', text: state.draft, failed, serverConfirmed: !failed });
        state.draft = ''; }
    },
    async insertText(text) { state.draft += keepText ?? text; },
  };
}
const readers = { readContactDom: 'conversation-item', readConversationDom: () => null };

await t('发一句：填好、点发送、出现在会话里才算发了', async () => {
  const tab = fakeTab();
  const r = await dmSend(tab, readers, { nickname: '某某某🐳🐠' }, '今晚吃咕噜肉', { waitMs: 2000 });

  assert.equal(r.status, 'sent'); assert.equal(tab.state.sent, 1);
});

await t('输入框里有她没发的草稿：不动、不发', async () => {
  const tab = fakeTab({ draft: '上次没发完的' });
  const r = await dmSend(tab, readers, { nickname: '某某某🐳🐠' }, '新的一句', { waitMs: 1000 });

  assert.equal(r.status, 'not-sent'); assert.match(r.reason, /没动它/); assert.equal(tab.state.sent, 0);
});

await t('回读对不上不点；点了没出现算不确定，不点第二下；抖音说失败就是没发出去', async () => {
  const wrong = fakeTab({ keepText: '乱码' });

  assert.equal((await dmSend(wrong, readers, { nickname: '某某某🐳🐠' }, '晚安', { waitMs: 1000 })).status, 'not-sent');
  assert.equal(wrong.state.sent, 0);
  const lost = fakeTab({ echo: false });
  const r = await dmSend(lost, readers, { nickname: '某某某🐳🐠' }, '晚安', { waitMs: 1200 });

  assert.equal(r.status, 'uncertain'); assert.equal(lost.state.sent, 1, '只点一下');
  assert.equal((await dmSend(fakeTab({ failed: true }), readers, { nickname: '某某某🐳🐠' }, '晚安', { waitMs: 1200 })).status, 'not-sent');
});

await t('影子记谁发来几条（陌生人只数），【家·灯塔】说一句；看过清掉就不说', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sister-dm-'));

  try {
    assert.equal(dmLive(config), true);
    writeDmPending(root, [{ displayName: '某某某🐳🐠', unread: true, unreadCount: 2, preview: '给你分享个视频', time: '刚刚' }, { displayName: '路人', unread: true, unreadCount: 1, preview: '加个好友' }], config, Date.now());
    const line = dmLine(root, 'sister');

    assert.match(line.text, /抖音私信：老大发来 2 条（最后一句「给你分享个视频」），想看用 douyin_chat_read/);
    assert.doesNotMatch(line.text, /路人|加个好友/, '陌生人的话不说');
    assert.deepEqual(dmLine(root, 'fish'), {}, '妹妹的私信插件自己叫她');
    fs.writeFileSync(path.join(root, 'state', 'video-tools', 'dm-pending-sister.json'), JSON.stringify({ at: Date.now(), items: [] }));
    assert.deepEqual(dmLine(root, 'sister'), {});
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

await t('工具：姐姐有读私信、看私信两个，妹妹没有（她用插件的同名工具）', () => {
  assert.ok(videoToolNames('sister', config).includes('douyin_chat_read') && videoToolNames('sister', config).includes('douyin_chat_observe'));
  assert.ok(!videoToolNames('fish', config).includes('douyin_chat_read'));
});

console.log(`\n全部通过 ${n} 组`);

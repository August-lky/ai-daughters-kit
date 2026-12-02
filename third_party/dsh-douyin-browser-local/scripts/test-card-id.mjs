// 本机补丁（2026-11-06，cardid）：分享卡片换了封面地址不换号；旧号对不上时按内容认回来，认不回来照实说。假浏览器，不碰真的 Edge。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const { messageFingerprint } = await import(`file://${path.join(here, '..', 'chat-message.mjs').replaceAll('\\', '/')}`);
const { MessageIdentityTracker } = await import(`file://${path.join(here, '..', 'message-tracker.mjs').replaceAll('\\', '/')}`);
const { ChatService } = await import(`file://${path.join(here, '..', 'chat-service.mjs').replaceAll('\\', '/')}`);

let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };
const card = (cover, extra = {}) => ({ type: 'shared-work', videoId: null, url: null, title: null, author: '策政堂', isPhotoGallery: false, resources: cover ? [{ resourceRef: cover, label: null }] : [], ...extra });

// ── 指纹 ──
{
  const row = (media) => ({ sender: 'incoming', kind: 'video', text: '', media });
  assert.equal(messageFingerprint(row(card('media:a'))), messageFingerprint(row(card('media:b'))), '有作者的卡片：封面变了还是同一张');
  assert.equal(messageFingerprint(row(card('media:a'))), messageFingerprint(row(card(null))), '封面还没加载出来也一样');
  assert.notEqual(messageFingerprint(row(card('media:a'))), messageFingerprint(row(card('media:a', { author: '别人' }))), '作者不同是两张');
  const bare = (cover) => row(card(cover, { author: null }));
  assert.notEqual(messageFingerprint(bare('media:a')), messageFingerprint(bare('media:b')), '什么都没有的卡片只能靠封面认');
  const emoji = (ref) => row({ type: 'emoji', label: null, resources: [{ resourceRef: ref, label: null }] });
  assert.notEqual(messageFingerprint(emoji('media:a')), messageFingerprint(emoji('media:b')), '表情照旧靠图认');
  ok('指纹：分享卡片不算封面，表情和没信息的卡片照旧');
}

// ── 号：窗口里同一张卡封面变了，号不变 ──
{
  const t = new MessageIdentityTracker();
  const w = (cover, more = []) => [
    { sender: 'incoming', kind: 'text', text: '看这个', media: null, order: 0, orderMode: 'relative', latestEndVerified: true },
    { sender: 'incoming', kind: 'video', text: '', media: card(cover), order: 1, orderMode: 'relative', latestEndVerified: true },
    ...more.map((text, i) => ({ sender: 'outgoing', kind: 'text', text, media: null, order: 2 + i, orderMode: 'relative', latestEndVerified: true }))
  ];
  const first = t.identify('c', w('media:a'));
  const again = t.identify('c', w('media:b', ['我先看看']));
  assert.equal(again[1].id, first[1].id, '封面地址变了、后面又多了一句，卡片还是原来的号');
  assert.equal(again[0].id, first[0].id);
  ok('号：封面变了不换号');
}

// ── observeMessage ──
{
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardid-'));
  const ID = 'conv:1', OLD = `msg:${'a'.repeat(64)}`, NEW = `msg:${'b'.repeat(64)}`;
  let window = [{ id: OLD, sender: 'incoming', kind: 'video', text: '', media: card('media:a') }];
  const captured = [];
  const browser = {
    listContacts: async () => ({ contacts: [] }),
    sendMessage: async () => ({}),
    readConversation: async () => ({ messages: window }),
    captureMessage: async (id, messageId) => { captured.push(messageId); return { conversation: { id }, frames: [{ mimeType: 'image/jpeg', data: 'x' }], messageId }; }
  };
  const svc = new ChatService({ browser, config: {}, agent: {}, stateDir });
  svc.policy.allowlist = [{ id: ID, name: '老爹', followed: true, mutual: true, isGroup: false, verifiedAt: new Date().toISOString() }];
  fs.writeFileSync(svc.policyFile, JSON.stringify(svc.policy));
  try {
    const opts = { includeWork: false };
    assert.equal((await svc.observeMessage(ID, OLD, opts)).messageId, OLD, '第一次照常');
    // 号换了：她手里还是旧号
    window = [{ id: NEW, sender: 'incoming', kind: 'video', text: '', media: card('media:zzz') }, { id: `msg:${'c'.repeat(64)}`, sender: 'outgoing', kind: 'text', text: '先看看', media: null }];
    const r = await svc.observeMessage(ID, OLD, opts);
    assert.equal(r.messageId, NEW, '旧号按内容认回来');
    assert.equal(captured.at(-1), NEW, '截图用的是现在的号');
    // 卡片翻走了
    window = [{ id: `msg:${'d'.repeat(64)}`, sender: 'outgoing', kind: 'text', text: '后来的话', media: null }];
    await assert.rejects(svc.observeMessage(ID, OLD, opts), /不在私信窗口最近的消息里/, '认不回来照实说');
    // 从没见过的号
    await assert.rejects(svc.observeMessage(ID, `msg:${'e'.repeat(64)}`, opts), /douyin_chat_read/, '没见过的号：叫她重读');
    // 真的不是卡片
    await assert.rejects(svc.observeMessage(ID, `msg:${'d'.repeat(64)}`, opts), /没有可识别的表情或作品卡片/, '文字消息还是原话');
    // 别的联系人的同款卡片不认
    svc.cardMemo.set(OLD, { recipientId: 'conv:2', key: svc.cardMemo.get(OLD).key });
    window = [{ id: NEW, sender: 'incoming', kind: 'video', text: '', media: card('media:a') }];
    await assert.rejects(svc.observeMessage(ID, OLD, opts), /不在私信窗口|douyin_chat_read/, '不跨联系人认');
    ok('observe：旧号认回来、翻走了照实说、没见过的叫她重读、文字消息原话、不跨联系人');
  } finally { fs.rmSync(stateDir, { recursive: true, force: true }); }
}

console.log(`全部通过：${passed} 组`);

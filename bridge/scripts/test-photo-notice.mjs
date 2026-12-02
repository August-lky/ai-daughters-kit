// 合照让对方也知道（src/photo-notice.js）：两人同框的照片存进相册，另一个人的「当下」多一条；发到哪说清楚；不是合照不记
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { noticeTogetherPhoto, sentPlace, noticeText } from '../src/photo-notice.js';
import { createNowFacts, renderNow } from '../src/now-facts.js';
import { albumDir } from '../src/photo-album.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'photo-notice-'));
const ids = { ownerId: '111', siblingId: '222', houseIds: ['333'], groupNames: { 444: '群B' } };

try {
  assert.deepEqual(sentPlace('private:111', ids), { text: '私聊发给了老大', scope: 'private' });
  assert.equal(sentPlace('private:222', ids).text, '私聊发给了你');
  assert.equal(sentPlace('private:999', ids).text, '私聊发给了别人');
  assert.deepEqual(sentPlace('group:333', ids), { text: '发在小房子里', scope: 'house' });
  assert.equal(sentPlace('group:444', ids).text, '发在群B里');
  assert.equal(sentPlace('group:555', ids).text, '发在一个群里');
  assert.equal(sentPlace('', ids).text, '没发出去，只存着');
  assert.equal(sentPlace('group:333', { ...ids, ok: false }).text, '想发出去但没发成，只存着');
  ok('发到哪：老大私聊 / 对方 / 别人 / 小房子 / 群名 / 没发 / 没发成，不出号码');

  const album = { file: path.join(albumDir(root), '2026-11-05-1030-合照-姐姐拍.jpg') };
  const fishNow = path.join(root, 'fish', '当下.json');
  const f = noticeTogetherPhoto({ root, who: 'sister', album, what: '深夜在灯室，我和妹妹挤在窗边看渔火，她把尾巴搭在我脚边，两个人头靠着头', key: 'private:111', ids, nowFile: fishNow, now: 1000 });
  assert.ok(f, '记上了');
  assert.ok(f.text.startsWith('姐姐拍了张你俩的合照，画面是「深夜在灯室'), f.text);
  assert.ok(f.text.includes('…」；私聊发给了老大。'), f.text);
  assert.ok(f.text.includes('共享/姐妹情深/2026-11-05-1030-合照-姐姐拍.jpg'), f.text);
  assert.ok(f.text.includes('eyes_look，file 填「姐妹情深/2026-11-05-1030-合照-姐姐拍.jpg」'), f.text);
  assert.equal(f.scope, 'private');
  assert.equal(f.source, '姐姐');
  assert.ok(f.until > 1000, '有有效期');
  const facts = createNowFacts(fishNow).valid(2000);
  assert.equal(facts.length, 1);
  const shown = renderNow(facts, { viewer: 'public', now: 2000 });
  assert.ok(shown.includes('姐姐拍了张你俩的合照') && shown.includes('〔私聊里的'), shown);
  ok('姐姐拍的合照进妹妹的当下：谁拍、画面、发给老大（别处标私聊里的）、路径和怎么看');

  // 对称：妹妹拍的、没写画面、发在小房子
  const sisNow = path.join(root, 'sister', '当下.json');
  const g = noticeTogetherPhoto({ root, who: 'fish', album: { file: path.join(albumDir(root), 'a-合照-妹妹拍.png') }, key: 'group:333', ids, nowFile: sisNow, now: 1000 });
  assert.equal(g.text, '妹妹拍了张你俩的合照；发在小房子里。图在 共享/姐妹情深/a-合照-妹妹拍.png（想看用 eyes_look，file 填「姐妹情深/a-合照-妹妹拍.png」）');
  assert.equal(g.scope, 'house');
  ok('妹妹拍的进姐姐的当下，没写画面就不提画面');

  // 不是两人同框（没存进相册）就不记；同一张记两次不重复
  assert.equal(noticeTogetherPhoto({ root, who: 'fish', album: null, nowFile: sisNow }), null);
  noticeTogetherPhoto({ root, who: 'fish', album: { file: path.join(albumDir(root), 'a-合照-妹妹拍.png') }, key: 'group:333', ids, nowFile: sisNow, now: 1500 });
  assert.equal(createNowFacts(sisNow).valid(2000).length, 1);
  assert.ok(noticeText({ who: 'fish', albumName: 'x.jpg', place: { text: '没发出去，只存着' } }).includes('没发出去'));
  ok('不是合照不记；同一句不重复记');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`全部通过：${passed} 组`);

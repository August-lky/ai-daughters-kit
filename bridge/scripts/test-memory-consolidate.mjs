// 2026-11-26 睡着时整合记忆（src/memory-consolidate.js + brain/recall.py drop_retired）：地方名、太长的天均匀挑、概括只用模型给的、私聊标注、追加进 日子/整合/。
// 临时目录、假模型，不碰真脑子。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { appendSummary, consolidateSystem, placeOf, sampleTexts, summarizeFile } from '../src/memory-consolidate.js';

let n = 0;
const t = async (name, fn) => { await fn(); n += 1; console.log('ok', name); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'consolidate-'));

await t('地方名：老爹私聊、群、私聊朋友、姐姐那边没会话段的是跟妹妹；群号打码', () => {
  assert.equal(placeOf('2026-10-20-老大'), '跟老爹私聊');
  assert.equal(placeOf('2026-10-20-群群B'), '群「群B」');
  assert.equal(placeOf('2026-10-20-群9712345678'), '群「97…」');
  assert.equal(placeOf('2026-10-24', { selfIsSister: true }), '跟小鲸鱼私聊');
  assert.equal(placeOf('2026-10-20-姐姐'), '跟姐姐私聊');
});

await t('太长的一天：均匀挑段落，不只看开头；长号码打码', () => {
  const texts = Array.from({ length: 100 }, (_, i) => `- 10:${String(i).padStart(2, '0')} **群友**：第${i}句 1324567890 ${'字'.repeat(80)}`);
  const s = sampleTexts(texts, 2000);
  assert.ok(s.length <= 2000);
  assert.match(s, /第0句/);
  assert.match(s, /第(9\d|8\d|7\d)句/, '后面的也挑到');
  assert.doesNotMatch(s, /1324567890/);
});

await t('概括：第一人称、只要模型给的那段，截断、打码；模型没给就不算', async () => {
  const seen = [];
  const chat = async (sys, user) => { seen.push({ sys, user }); return { data: { summary: '那天在群里大家聊显卡，我没怎么说话。 QQ 9876543210' } }; };
  const r = await summarizeFile(chat, { stem: '2026-10-20-群显卡群', texts: ['- 10:00 **甲**：显卡'] }, { selfName: '小鲸鱼' });
  assert.equal(r.day, '2026-10-20');
  assert.equal(r.place, '群「显卡群」');
  assert.match(r.summary, /我没怎么说话/);
  assert.doesNotMatch(r.summary, /9876543210/);
  assert.match(seen[0].sys, /第一人称/);
  assert.match(seen[0].sys, /只写原话里有的事/);
  assert.equal(await summarizeFile(async () => ({ data: {} }), { stem: '2026-10-20-老大', texts: ['x'] }, { selfName: '小鲸鱼' }), null);
  assert.match(consolidateSystem('姐姐'), /我 = 姐姐/);
});

await t('追加进 日子/整合/<月>.md：一处一节，私聊的标「（私聊）」', () => {
  const f = appendSummary(dir, { day: '2026-10-20', place: '跟老爹私聊', summary: '老爹说到公司了。', isPrivate: true });
  appendSummary(dir, { day: '2026-10-21', place: '群「显卡群」', summary: '大家聊显卡。', isPrivate: false });
  const text = fs.readFileSync(f, 'utf8');
  assert.equal(path.basename(f), '2026-10.md');
  assert.match(text, /^# 整合 2026-10/);
  assert.match(text, /## 2026-10-20 跟老爹私聊\n\n（私聊）老爹说到公司了。/);
  assert.match(text, /## 2026-10-21 群「显卡群」\n\n大家聊显卡。/);
});

await t('想起跳过已整合的（recall.py drop_retired，按文字指纹；没有已整合.json 原样）', () => {
  const py = `
import json, sys, tempfile, types
from pathlib import Path
sys.path.insert(0, r"${path.resolve('brain').replaceAll('\\', '\\\\')}")
import recall
d = Path(tempfile.mkdtemp())
brain = types.SimpleNamespace(id="t", index_dir=d)
corpus = types.SimpleNamespace(ths=["a", "b", "c"])
hits = [{"i": 0}, {"i": 1}, {"i": 2}]
assert recall.drop_retired(corpus, brain, hits) == hits
(d / "已整合.json").write_text(json.dumps({"items": {"b": {}}}), encoding="utf-8")
assert [h["i"] for h in recall.drop_retired(corpus, brain, hits)] == [0, 2]
print("ok")
`;
  assert.equal(execFileSync('python', ['-X', 'utf8', '-c', py], { encoding: 'utf8' }).trim(), 'ok');
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`整合记忆：${n} 组全过`);

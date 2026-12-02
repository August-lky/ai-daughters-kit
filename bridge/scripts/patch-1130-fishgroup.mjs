// 2026-11-30 老大：「姐妹俩在 10035 这个群的回复频率恢复到正常水平」。
// 10-30 21:49 老大定过「群D没人 @ 就不插话、不评论」：妹妹这边落成这个群的唤醒设置只认 @ 和戳（叫名字、提问、关键词、概率全关）。
// 现在改回新群的默认设置（config.json socialV2.wake 的 recommended*：@、叫名字、提到「小鲸鱼」、拍一拍、0.5% 随手看一眼），她以后想多看少看自己调。
// 桥接的会话状态在内存里，只能趁停着改（restart-now-all.sh 的 PATCH_SCRIPT）；顺手给妹妹留一句话（wake-notes 的 "*"，每个会话各交一次）。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const KEY = 'group:10035';
const f = path.join(ROOT, 'state', 'social-v2.json');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
const w = cfg.socialV2?.wake || {};
const j = JSON.parse(fs.readFileSync(f, 'utf8'));
const all = j.conversations || j;
const c = all[KEY];

if (!c?.wakeConfig) { console.log(`没找到 ${KEY} 的唤醒设置，不改`); process.exit(0); }

fs.copyFileSync(f, `${f}.bak-fishgroup-1130`);
const before = JSON.stringify(c.wakeConfig.triggers);
c.wakeConfig = {
  ...c.wakeConfig,
  mode: 'diving', infinite: true, sleepUntil: null,
  triggers: {
    ...c.wakeConfig.triggers,
    atMention: true, nameMention: w.recommendedNameMention !== false,
    keywords: Array.isArray(w.recommendedKeywords) ? w.recommendedKeywords.map(String) : ['小鲸鱼'],
    question: w.recommendedQuestion === true, poke: true, anyMessage: false,
    probability: Math.min(1, Math.max(0, Number(w.recommendedProbability) || 0.005))
  },
  noActionCount: 0
};
fs.writeFileSync(f + '.tmp', JSON.stringify(j, null, 2));
fs.renameSync(f + '.tmp', f);
console.log(`[patch-1130] ${KEY} 唤醒设置改回默认：${before} → ${JSON.stringify(c.wakeConfig.triggers)}`);

const nf = path.join(ROOT, 'state', 'wake-notes.json');
let notes = {};
try { notes = JSON.parse(fs.readFileSync(nf, 'utf8')); } catch { notes = {}; }
(notes['*'] ||= []).push({ text: '老爹说群D那个群恢复正常了：以前定的「没人 @ 就不插话」不用守了。那个群的唤醒设置改回跟新群一样——有人 @ 你、叫你名字、提到小鲸鱼、拍你都会叫你，偶尔也会路过看一眼。想多看少看、插不插话，你自己定。（这是妈妈留给你的）', onlyBootstrap: false, createdAt: Date.now() });
fs.writeFileSync(nf, JSON.stringify(notes, null, 2));
console.log('[patch-1130] 给妹妹留了话');

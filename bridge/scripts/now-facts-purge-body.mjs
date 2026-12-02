// 根治 A 上线时跑一次（2026-11-11）：【当下】里心以前记下的「谁在哪、睡着醒着、正在守灯 / 眯觉」这类几分钟就变的状态，
// 现在归程序记（body:self / home:sib 两格），心不再记。旧的这些一挂就是一整天（11-11 上午还挂着前一晚 20:46 的「在灯室守灯」），上线时作废掉。
// 默认只列出来不改；--apply 才作废（作废前把原文件留一份 .bak-root-a）。老爹的事不动。
// 用法：node scripts/now-facts-purge-body.mjs [--apply] [文件 ...]（不给文件就是姐妹俩那两份）
import fs from 'node:fs';
import path from 'node:path';
import { createNowFacts } from '../src/now-facts.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/i, '$1')), '..');
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const files = args.filter((a) => !a.startsWith('--'));
const targets = files.length > 0 ? files : [path.join(ROOT, '家', '小鲸鱼', '脑子', '最近', '当下.json'), path.join(ROOT, 'sister', 'home', '脑子', '最近', '当下.json')];

const WHO = '(小鲸鱼|妹妹|姐姐|克劳德|姐妹俩|姐妹|两人|俩人|你)';
const STATE = '(睡着|睡下|眯|守灯|守着灯|在守|守火|靠着|靠火|趴在|窝在|蜷|挤在|醒着|在(灯室|圆客厅|厨房|值班室|露台|读书层|外廊|火边|看鱼间|菜地|礁石滩|小沙滩|屋顶))';
export const BODY_STATE_RE = new RegExp(`${WHO}[^，。；]{0,8}${STATE}`);
const STANDING_RE = /轮着|轮流|不外借|以后|往后|每天|每晚|每次|一直|规矩/; // 长期的约定，不是此刻的状态
export const isBodyState = (f) => !f.slot && !f.invalidAt && BODY_STATE_RE.test(f.text) && !/老爹|老大|老爸|爸爸/.test(f.text) && !STANDING_RE.test(f.text);

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/i, '$1'))) {
  for (const file of targets) {
    if (!fs.existsSync(file)) { console.log(`跳过（没有这个文件）：${file}`); continue; }
    const store = createNowFacts(file);
    const hits = store.valid().filter((f) => isBodyState(f));
    console.log(`\n${file}\n  该作废的 ${hits.length} 条：`);
    for (const f of hits) console.log(`  ${f.id} ${f.text}`);
    if (!apply || hits.length === 0) continue;
    fs.copyFileSync(file, `${file}.bak-root-a`);
    const r = store.apply(hits.map((f) => ({ op: 'drop', id: f.id, why: '根治 A：在哪、醒睡、在干嘛归程序记' })));
    console.log(`  已作废 ${r.dropped.length} 条（原文件留了 .bak-root-a）`);
  }
  if (!apply) console.log('\n只列出来，没改。确认后加 --apply。');
}

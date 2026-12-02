// 2026-11-28 衣服会脏（src/clothes.js）：重启空档里按这几天真的样子给两人起头，写 共享/家/衣物.json。
// 外面那身从衣柜里换上那会儿算（最多三天）、贴身的从上次洗澡算、脏衣篓里几件内衣裤袜子按上回收衣服以后洗了几次澡；
// 已经在晾的（姐姐 11-27 洗的妹妹的米白羊羔绒）标成在洗，收回来才能穿。已经有这个文件就不动。
import fs from 'node:fs';
import path from 'node:path';
import { loadClothes, saveClothes } from '../src/clothes.js';

const ROOT = 'E:/qq-bridge';
const f = path.join(ROOT, '共享', '家', '衣物.json');

if (fs.existsSync(f)) { console.log('衣物.json 已经有了'); process.exit(0); }

let skew = 0;

try { skew = Number(JSON.parse(fs.readFileSync(path.join(ROOT, 'state', 'clock-skew.json'), 'utf8')).skewMs) || 0; } catch { /* 没有就当不偏 */ }

const now = Date.now() - skew;
const s = loadClothes(ROOT, now);
saveClothes(ROOT, s);

for (const who of ['fish', 'sister']) {
  const p = s[who];
  const wash = Object.entries(p.outer).filter(([, x]) => x.where === 'wash').map(([n]) => n);
  console.log(`${who}：穿着「${p.on}」${Math.round(p.outer[p.on]?.wornH || 0)} 小时；贴身的 ${Math.round((now - p.under.since) / 3600e3)} 小时没换；脏衣篓 ${Object.entries(p.drawer).map(([n, d]) => `${n} ${d.dirty}`).join('、')}${wash.length ? `；在洗：${wash.join('、')}` : ''}`);
}

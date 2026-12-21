// 工具集抄给她那份时按她自己的叫法换称呼（2026-11-05 老大：「我是她们的父亲……想怎么称呼还是让她们自己来」）。
// 权威版 workspace/工具集.md 两人共用，写的是「老大」；抄进她脑子里的 笔记/工具集.md 时换成她定的叫法。
// 别人的名字（群友237）和本子名（关于老大）不换。scripts/sync-toolset.mjs 用它；她用 home action="call" 改了叫法时也重抄一次她那份。
import fs from 'node:fs';
import path from 'node:path';
import { brainOf, PROJECT_ROOT } from './brains.js';
import { ownerCall } from './home.js';
import { RESIDENTS, brainDirOf } from './residents.js';

const OWNER_WORD = /(?<!万事屋|关于)老大/g;

/** 工具集全文 → 她那份（call 是她的叫法，老大或空就原样）。 */
export const personalToolset = (text, call) => (call && call !== '老大' ? String(text).replaceAll(OWNER_WORD, call) : String(text));

/** 她那份工具集放哪：fish → 小鲸鱼脑子，sister → 姐姐脑子；2026-12-16 白珑 → sanmei/home/脑子/笔记/工具集.md（她不在 brains.json 里，按住户表拼；原来这里会落到姐姐那份）。 */
export const toolsetTargetOf = (who, root = '') => (RESIDENTS[who] && !RESIDENTS[who].brainId
  ? path.join(brainDirOf(root || PROJECT_ROOT, who), '笔记', '工具集.md')
  : brainOf(who === 'fish' ? 'whale' : 'sister').toolset);

/** 按权威版重抄她那份（姐姐那份是系统只读：先解开、写完再设上）。返回 { file, changed }。 */
export function writeToolsetFor(root, who, { src = path.join(root, 'workspace', '工具集.md'), target = toolsetTargetOf(who, root) } = {}) {
  const text = personalToolset(fs.readFileSync(src, 'utf8'), ownerCall(who, root));
  const same = fs.existsSync(target) && fs.readFileSync(target, 'utf8') === text;

  if (!same) {
    if (fs.existsSync(target)) fs.chmodSync(target, 0o666);

    fs.writeFileSync(target, text);
  }

  if (who === 'sister' && fs.existsSync(target)) fs.chmodSync(target, 0o444);

  return { file: target, changed: !same };
}

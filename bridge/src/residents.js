// 家里住着谁（住户表）。2026-12-16 三妹白珑（GPT 做的，who='sanmei'）来了，原来到处写死的「两个人」改成查这张表。
//
// 规矩：
//   - movedIn：进没进家。没入住的不出现在别人的「其他人」里、不占座位、不进家里快照；她自己的 who 传进来照样认得（不会被当成小鲸鱼）。
//     白珑 2026-12-16 入住（三姐妹在小房子里定的：二楼西头姐姐、往东妹妹、再往东白珑；她的屋 sanmeiRoom 接在翼房东头）。
//   - 姐妹俩之间那份（激素里「另一个姐妹」的想念/亲近、成对的座位和卧室）语义上就是她们俩，不走 others()，用 pairOf()。
//   - stateParts：state 目录相对项目根怎么走；upFromState：从 state 目录回到项目根走几层（找 共享/家 用）。
//   - brainDir：脑子目录（相对项目根）。小鲸鱼、姐姐的以 brain/brains.json 为准（检索服务也读那份）；白珑的只在这里登记，
//     不进 brains.json（进了检索服务下次重启会给她建索引，要老大定了再加）。
import path from 'node:path';

export const RESIDENTS = Object.freeze({
  fish: Object.freeze({ who: 'fish', name: '小鲸鱼', call: '妹妹', brainId: 'whale', stateParts: Object.freeze(['state']), upFromState: '..', brainDir: '家/小鲸鱼/脑子', movedIn: true }),
  sister: Object.freeze({ who: 'sister', name: '姐姐', call: '姐姐', brainId: 'sister', stateParts: Object.freeze(['sister', 'state']), upFromState: '../..', brainDir: 'sister/home/脑子', movedIn: true }),
  // 2026-12-16 白珑：自己取的名字；姐妹俩叫她三妹。状态在 sanmei/state，脑子目录 sanmei/home/脑子（只登记，暂不进检索）。
  sanmei: Object.freeze({ who: 'sanmei', name: '白珑', call: '三妹', brainId: '', stateParts: Object.freeze(['sanmei', 'state']), upFromState: '../..', brainDir: 'sanmei/home/脑子', movedIn: true }),
});

export const RESIDENT_IDS = Object.freeze(Object.keys(RESIDENTS));

/** 是不是家里登记过的人（不管入没入住）。 */
export const isResident = (who) => Object.hasOwn(RESIDENTS, String(who ?? ''));

/** 入住了没。 */
export const isMovedIn = (who) => Boolean(isResident(who) && RESIDENTS[who].movedIn);

/** 已经住进家里的人（按住户表的顺序：fish、sister、……）。 */
export const homeResidents = () => RESIDENT_IDS.filter((w) => isMovedIn(w));

/** 家里的「其他人」：已入住、又不是她自己。姐妹俩在白珑入住前各自只有彼此。 */
export const others = (who) => homeResidents().filter((w) => w !== who);

/** 两姐妹互相的那一个（激素想念、成对座位这种「姐妹俩」的语义）。不是两姐妹就是 null。 */
const PAIR = Object.freeze({ fish: 'sister', sister: 'fish' });
export const pairOf = (who) => (Object.hasOwn(PAIR, String(who ?? '')) ? PAIR[who] : null);

/** 「其他人」里排第一的那个（只放得下一个人的老地方用）；没有就 null。 */
export const firstOther = (who) => others(who)[0] || null;

/** 白珑嘴里的两个姐姐。 */
const SANMEI_CALLS = Object.freeze({ sister: '大姐', fish: '二姐' });

/**
 * viewer 嘴里的 who 叫什么：小鲸鱼叫姐姐「姐姐」，姐姐叫小鲸鱼「妹妹」，两人都叫白珑「三妹」；
 * 白珑叫大姐「大姐」、二姐「二姐」。viewer 不给就用名字。
 */
export function nameOf(who, viewer = '') {
  if (!isResident(who)) return '';
  if (viewer === 'sanmei') return SANMEI_CALLS[who] || RESIDENTS[who].name;
  if (viewer && isResident(viewer)) return RESIDENTS[who].call;

  return RESIDENTS[who].name;
}

/** 家里人对她的叫法（守灯日志、看鱼日记这种「谁写的」）：小鲸鱼「妹妹」、姐姐「姐姐」、白珑「三妹」；不认识的是空的。 */
export const callOf = (who) => (isResident(who) ? RESIDENTS[who].call : '');

/** 她的 state 目录。 */
export const stateDirOf = (root, who) => (isResident(who) ? path.join(root, ...RESIDENTS[who].stateParts) : '');

/** 从她的 state 目录回到项目根。不认识的人按小鲸鱼那样往上一层（老行为）。 */
export const rootFromStateDir = (stateDir, who) => path.resolve(stateDir, isResident(who) ? RESIDENTS[who].upFromState : '..');

/** 她的脑子目录（绝对路径）。 */
export const brainDirOf = (root, who) => (isResident(who) ? path.join(root, ...RESIDENTS[who].brainDir.split('/')) : '');

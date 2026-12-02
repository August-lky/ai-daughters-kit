// 抖音新层：认人 + 陌生人每人最多互动 2 次（老大 11-05 拍板，写在代码里）。
//
// 只在视频评论区里算：她回复某人的评论、在评论里 @ 某人，各算一次。
// 不算：关注、点赞、收藏、在他作品下发普通评论、他来找她（她回他那一下才算）。
// 姐妹各算各的；不清零；老大、姐妹俩、白名单朋友不受限。
// 按抖音用户编号（uid / sec_uid）认，不按昵称（会改、会重名）。认不出编号就不做，不猜。

import fs from 'node:fs';
import path from 'node:path';

export const STRANGER_LIMIT = 2;
const WHO = new Set(['fish', 'sister']);

/** 从 config.json 的 douyin.people 读家里人和朋友的编号。 */
export function knownPeople(config = {}) {
  const people = config?.douyin?.people || {};
  const ids = item => [item?.uid, item?.secUid].filter(value => typeof value === 'string' && value);

  return {
    owner: ids(people.owner),
    sisters: { fish: ids(people.sisters?.fish), sister: ids(people.sisters?.sister) },
    friends: (people.friends || []).flatMap(ids),
  };
}

export class People {
  constructor({ file, config = {}, now = () => Date.now() } = {}) {
    if (!file) throw new TypeError('People 要给记录文件路径。');

    Object.assign(this, { file, now });
    this.known = knownPeople(config);
  }

  read() {
    try { const value = JSON.parse(fs.readFileSync(this.file, 'utf8'));

 if (value?.version === 1 && value.people) return value; } catch { /* 没有就是空的 */ }

    return { version: 1, people: {} };
  }

  write(value) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2));
    fs.renameSync(temporary, this.file);
  }

  /** owner | sister | friend | self | stranger | unknown（没编号） */
  classify(user, who) {
    // 2026-11-20：作者没读到时传进来的是 null（默认值只管 undefined），11-12 姐姐第一次 douyin_next 就崩在这（reading 'uid'）
    const ids = [user?.uid, user?.secUid].filter(Boolean);

    if (ids.length === 0) return 'unknown';

    const has = list => list.some(id => ids.includes(id));

    if (has(this.known.owner)) return 'owner';
    if (who && has(this.known.sisters[who] || [])) return 'self';
    if (has([...this.known.sisters.fish, ...this.known.sisters.sister])) return 'sister';
    if (has(this.known.friends)) return 'friend';

    return 'stranger';
  }

  key(user) { return user.uid ? `uid:${user.uid}` : `sec:${user.secUid}`; }

  entry(data, who, user) {
    // 同一个人可能先只见过 secUid、后来才拿到 uid，也可能反过来（接口读到的带 uid，DOM 退路只有 secUid）：按记下的编号比，别让他换个键次数就清零（2026-11-06）
    for (const [key, item] of Object.entries(data.people[who] || {})) if ((user.uid && item.uid === user.uid) || (user.secUid && item.secUid === user.secUid)) return { key, item };

    return { key: this.key(user), item: null };
  }

  /** 发之前问：这些人里有没有已经用完两次的陌生人。返回 { ok, blocked: [...] } */
  check(who, users = []) {
    if (!WHO.has(who)) throw new TypeError('who 只能是 fish 或 sister。');

    const data = this.read(), blocked = [];

    for (const user of users) {
      const kind = this.classify(user, who);

      if (kind === 'unknown') { blocked.push({ user, reason: '认不出这个人是谁（没有抖音编号），这次就不发了。' }); continue; }

      if (kind !== 'stranger') continue;

      const { item } = this.entry(data, who, user);

      if ((item?.count || 0) >= STRANGER_LIMIT) blocked.push({ user, used: item.count, history: item.history.slice(-STRANGER_LIMIT), reason: `你已经跟 ${item.nickname || user.nickname || 'TA'} 说过 ${item.count} 次话了，这次就不发了。` });
    }

    return { ok: blocked.length === 0, blocked };
  }

  /** 真发出去以后记一笔（只记陌生人）。kind: reply | mention */
  record(who, user, { kind, videoId = '', commentId = '' } = {}) {
    if (!WHO.has(who) || !['reply', 'mention'].includes(kind)) throw new TypeError('record 参数不对。');
    if (this.classify(user, who) !== 'stranger') return null;

    const data = this.read();
    data.people[who] ??= {};
    const { key, item } = this.entry(data, who, user);
    const next = item || { uid: user.uid || '', secUid: user.secUid || '', nickname: '', count: 0, history: [] };

    if (user.uid) next.uid = user.uid;
    if (user.secUid) next.secUid = user.secUid;
    if (user.nickname) next.nickname = user.nickname;

    next.count += 1;
    next.history.push({ at: new Date(this.now()).toISOString(), kind, videoId, commentId });
    data.people[who][key] = next;
    this.write(data);

    return next;
  }

  /** 给她看的：还剩几次。 */
  remaining(who, user) {
    const kind = this.classify(user, who);

    if (kind !== 'stranger') return kind === 'unknown' ? 0 : Infinity;

    const { item } = this.entry(this.read(), who, user);

    return Math.max(0, STRANGER_LIMIT - (item?.count || 0));
  }
}

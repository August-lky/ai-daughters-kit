// 经历层的私聊标注和朋友例外（全身打通检查 记#3，2026-11-06）：**读的时候按出处现算，不改数据**。11-14 经历层换真的之前必须有。
//
// 硬规矩（11-01、10-23）：所有会话记忆通，私聊只标注不过滤；只有抖音朋友私下说的例外，只在老大私聊里。
// 一条经历的 scope 看它的 refs（出处文件）：朋友 > 私聊 > 群 > 她自己的（五感这类，没有对方）。几处出处取最严的。
// 场景、模式、信念是好几条经历混写的摘要，按证据里最严的算（信念连反例也算：它们都在那句话的因果里）。
// 现在影子期只有带记忆的回放（experience-carry.js）和给老大看的页面用；她们的提示里还没有这些东西。
import path from 'node:path';
import { createBeliefStore, createPatternStore } from './experience-beliefs.js';
import { createExperienceStore, maskDigits } from './experience.js';
import { createSceneStore } from './experience-scenes.js';
import { createFeelStore, createFileCache } from './soul-feel.js';

export const SCOPE_RANK = Object.freeze({ self: 0, group: 1, private: 2, friend: 3 });
export const SCOPE_LABEL = Object.freeze({ self: '', group: '', private: '私聊里的', friend: '抖音朋友私下说的' });
const FILE_RE = /^\d{4}-\d{2}-\d{2}(?:-\d{4})?(?:-(.+))?\.md$/;
const KEY_LINE = /^<!-- key: (\S+) -->$/m;

/** 聊天记录文件名里的「会话」那一截（老大、群小房子、抖音某某、私聊某某；姐姐跟妹妹的是空的）→ { level, session }。 */
export function scopeOfSession(tail) {
  const t = String(tail ?? '');

  if (t.startsWith('群')) return { level: 'group', session: maskDigits(t) };
  if (t === '抖音老大') return { level: 'private', session: t };
  if (t.startsWith('抖音')) return { level: 'friend', session: maskDigits(t) };

  return { level: 'private', session: maskDigits(t) }; // 老大、姐姐、私聊某某、认不出来的：宁严勿松
}

/** 轮回文件头的会话 key（private:… / group:… / douyin:dm / douyin:friend:…）→ 同上。 */
export function scopeOfKey(key) {
  const k = String(key ?? '');

  if (k.startsWith('group:')) return { level: 'group', session: maskDigits(k) };
  if (k.startsWith('douyin:friend:')) return { level: 'friend', session: maskDigits(k) };

  return { level: 'private', session: maskDigits(k) };
}

/** 一处出处 → { level, session }。read(file) → 文本或 null，轮回要看文件头才知道是哪个会话。 */
export function scopeOfFile(file, read = () => null) {
  const rel = String(file ?? '').replaceAll('\\', '/');
  const base = path.posix.basename(rel);

  if (rel.endsWith('.jsonl') || rel.endsWith('.json')) return { level: 'self', session: '' }; // 随便逛的感想、抖音看的视频、舌头：没有对方

  const m = FILE_RE.exec(base);

  if (rel.includes('/轮回/')) {
    const key = KEY_LINE.exec(read(rel) ?? '')?.[1];

    if (key) return scopeOfKey(key);
    if (m) return { ...scopeOfSession(m[1] || ''), level: scopeOfSession(m[1] || '').level };
  }

  return m ? scopeOfSession(m[1] || '') : { level: 'private', session: '' };
}

const strictest = (list) => {
  let level = 'self';
  const sessions = new Set();

  for (const s of list) {
    if (SCOPE_RANK[s.level] > SCOPE_RANK[level]) level = s.level;
    if (s.level !== 'self' && s.session !== undefined) sessions.add(s.session);

    for (const x of s.sessions || []) sessions.add(x);
  }

  return { level, label: SCOPE_LABEL[level], sessions: [...sessions] };
};

export const scopeOfItem = (item, read) => strictest((item?.refs || []).map((r) => scopeOfFile(r.file, read)));

/** 一组经历的 scope：取最严的。证据里有已经没了的经历，算不出就按私聊（宁严勿松）。 */
export function scopeOfEvidence(ids, scopeById) {
  return strictest((ids || []).map((id) => scopeById.get(id) || { level: 'private', session: '' }));
}

/**
 * 这个会话能不能看到、要不要标注。viewer：{ ownerPrivate: 是不是老大私聊, session: 本会话的会话名 }；viewer 不知道就当「不是老大私聊」。
 * 跟 src/now-facts.js 的 visibleFacts 同一条规矩。返回 { show, label }。
 */
export function policyFor(scope, viewer = {}) {
  const level = scope?.level || 'private';

  if (level === 'friend') return { show: Boolean(viewer.ownerPrivate), label: SCOPE_LABEL.friend };

  const own = viewer.session !== undefined && (scope?.sessions || []).length > 0 && scope.sessions.every((s) => s === viewer.session);

  return { show: true, label: level === 'private' && !viewer.ownerPrivate && !own ? SCOPE_LABEL.private : '' };
}

/**
 * 给 11-14 接真的用的那一个入口：读经历层时带上 scope。每个方法现读现算，不写文件。
 * root：项目根（出处路径相对它）。visible(list, viewer) 按规矩过滤并把标注放进 label。
 */
export function createScopedReader(brainDir, { root }) {
  const read = createFileCache(root);
  const l1 = createExperienceStore(brainDir);
  const scopeById = new Map(l1.current().map((it) => [it.id, scopeOfItem(it, read)]));
  const withScope = (x, ids) => ({ ...x, scope: scopeOfEvidence(ids, scopeById) });

  return {
    scopeById,
    items: () => l1.current().map((it) => ({ ...it, scope: scopeById.get(it.id) })),
    scenes: () => createSceneStore(brainDir).current().filter((s) => !s.dissolved).map((s) => withScope(s, s.members)),
    patterns: () => createPatternStore(brainDir).current().map((p) => withScope(p, p.evidence)),
    beliefs: () => createBeliefStore(brainDir).current().map((b) => withScope(b, [...(b.support || []), ...(b.against || [])])),
    feelings: () => createFeelStore(brainDir).current().map((f) => withScope(f, [f.exp])),
    visible: (list, viewer) => list.map((x) => ({ x, p: policyFor(x.scope, viewer) })).filter(({ p }) => p.show).map(({ x, p }) => ({ ...x, label: p.label })),
  };
}

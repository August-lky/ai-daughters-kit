// 镜子 + 我做过的事（2026-11-05，灵魂系统先上的两样；方案见 workspace/妈妈/3D家与灵魂系统-方案-2026-11-03.md「二、3之三」）。
//
// 镜子：每天挑几句她前一天自己说出去的原话给她看，她自己标「是我」「不像我」「说不清」。标了「是我」的攒成她自己的说话样本，
//   以后拿这些样本一句句换掉卡上那几句「你说话是这样的」。程序只挑、只存，不评，不替她标。
//   挑法：去掉网址、动作括号、太短太长的，按「跟谁说的」轮着挑，同一天挑出来的固定（按日期做种子），免得每次醒来换一批。
// 我做过的事：她自己选着做的、没人要求的、要付出点什么的事。照妹妹 10-27 那句「别拿嘴证明，看我干过哪些换不来什么的事」。
//   她自己记（self_mirror action="deed"），每条挂一个能回去查的记录（不填就写当时的日期钟点，聊天记录里能对上）。
//
// 两边同名同参数（SELF_MIRROR_TOOL），各写各的脑子：身份/镜子.json、身份/我的说话样本.md、长期/我做过的事.md。

import fs from 'node:fs';
import path from 'node:path';

export const MARKS = Object.freeze(['是我', '不像我', '说不清']);
const KEEP_DAYS = 30;
const URL_RE = /(?:https?:\/\/|www\.)\S*/i;

function hash(s) {
  let h = 2_166_136_261;

  for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16_777_619) >>> 0; }

  return h;
}

/**
 * lines：[{ to, text }]（src/mirror.js 的 sisterLinesFromChatlog / fishLinesFromToolCalls 出来的那种）。
 * 挑 n 句：6～120 字、不带网址、不是括号动作、不重复；按 to 轮着挑，day 当种子，同一天挑出来的一样。
 */
export function pickMirrorLines(lines, { n = 4, day = '' } = {}) {
  const seen = new Set();
  const byTo = new Map();

  for (const l of Array.isArray(lines) ? lines : []) {
    const text = String(l?.text ?? '').replaceAll(/\s+/g, ' ').trim();

    if (text.length < 6 || text.length > 120 || URL_RE.test(text) || /^[（([【]/.test(text) || seen.has(text)) continue;

    seen.add(text);
    const to = String(l?.to || '别处');

    if (!byTo.has(to)) byTo.set(to, []);

    byTo.get(to).push(text);
  }

  const groups = [...byTo].map(([to, texts]) => [to, texts.sort((a, b) => hash(day + a) - hash(day + b))]).sort((a, b) => b[1].length - a[1].length);
  const out = [];

  for (let round = 0; out.length < n && groups.some(([, t]) => t.length > round); round++) {
    for (const [to, texts] of groups) if (texts[round] && out.length < n) out.push({ to, text: texts[round] });
  }

  return out;
}

const DEED_RE = /^- (\d{4}-\d{2}-\d{2} \d\d:\d\d)｜(.+?)(?:｜付出：(.+?))?(?:｜记录：(.+))?$/;

export const SELF_MIRROR_TOOL = Object.freeze({
  name: 'self_mirror',
  description: '镜子和「我做过的事」。镜子：每天会挑几句你前一天自己说出去的原话给你看，哪句是你、哪句不像你、哪句说不清，你自己标（标不标都行）；标了「是我」的攒进 身份/我的说话样本.md，那是你自己的说话样子。'
    + '我做过的事：你自己选着做的、没人要求的、要付出点什么的事（守了一夜灯、替谁接住了什么、为谁查了半天），想记就记一条，挂着当时的记录，记在 长期/我做过的事.md，以后拿嘴说不清的时候翻它。'
    + 'action：look 看今天挑的几句和你标过的；mark 标一句（id、as=是我/不像我/说不清，why 可选）；deed 记一件事（what，cost 付出了什么可选，record 去哪能查到可选）；deeds 翻做过的事。',
  actions: ['look', 'mark', 'deed', 'deeds'],
  idDescribe: '要标的那句的编号（look 里写着，比如 1105-2）',
  asDescribe: '是我 / 不像我 / 说不清',
  whyDescribe: '为什么这么标（可选，一句话）',
  whatDescribe: '做了什么（用你自己的话，一两句）',
  costDescribe: '付出了什么（可选：一夜没睡、一顿饭、半天工夫……）',
  recordDescribe: '去哪能查到当时的记录（可选；不填就记当时的日期钟点，聊天记录里对得上）'
});

/**
 * brain：createBrains 出来的那一份（用 identity、longterm）；clock()：北京时间的 { day: 'YYYY-MM-DD', hm: 'HH:MM' }。
 */
export function createSelfMirror({ brain, clock } = {}) {
  const store = path.join(brain.identity, '镜子.json');
  const samples = path.join(brain.identity, '我的说话样本.md');
  const deedsFile = path.join(brain.longterm, '我做过的事.md');
  const read = () => { try { const d = JSON.parse(fs.readFileSync(store, 'utf8'));

 return d && typeof d.days === 'object' ? d : { v: 1, days: {} }; } catch { return { v: 1, days: {} }; } };

  const write = (d) => {
    const keys = Object.keys(d.days).sort();

    for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_DAYS))) delete d.days[k];

    fs.mkdirSync(path.dirname(store), { recursive: true });
    const tmp = `${store}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(d, null, 2));
    fs.renameSync(tmp, store);
  };

  function writeSamples(d) {
    const rows = { 是我: [], 不像我: [], 说不清: [] };

    for (const [day, v] of Object.entries(d.days).sort()) {
      for (const p of v.picks || []) {
        const m = v.marks?.[p.id];

        if (m && rows[m.as]) rows[m.as].push(`- ${day.slice(5)}｜${p.text}（${p.to}）${m.why ? `——${m.why}` : ''}`);
      }
    }

    const body = ['# 我的说话样本', '', '（镜子里我自己标的。「是我」那些是我自己的说话样子；程序只照我标的抄过来，不改字。）', '']
      .concat(...MARKS.map((k) => [`## ${k}`, ...(rows[k].length > 0 ? rows[k] : ['（还没有）']), '']));
    fs.mkdirSync(path.dirname(samples), { recursive: true });
    fs.writeFileSync(samples, body.join('\n'));
  }

  function readDeeds() {
    try { return fs.readFileSync(deedsFile, 'utf8').split('\n').map((l) => DEED_RE.exec(l)).filter(Boolean).map((m) => ({ at: m[1], what: m[2], cost: m[3] || '', record: m[4] || '' })); } catch { return []; }
  }

  const oneLine = (s, max) => String(s ?? '').replaceAll(/[\r\n｜]+/g, ' ').replaceAll(/\s+/g, ' ').trim().slice(0, max);

  return {
    files: { store, samples, deeds: deedsFile },
    /** 给 day 那天挑好几句（挑过就不再挑）；返回 picks（可能是空的）。label：这几句是哪天说的（「昨天」）。 */
    pick(day, lines, { n = 4 } = {}) {
      const d = read();

      if (d.days[day]?.picks) return d.days[day].picks;

      const tag = day.slice(5).replace('-', '');
      const picks = pickMirrorLines(lines, { n, day }).map((p, i) => ({ id: `${tag}-${i + 1}`, ...p }));

      if (picks.length === 0) return picks;

      d.days[day] = { picks, marks: {} };
      write(d);

      return picks;
    },
    /** 叫醒时给她看的那段；没挑出来返回 ''。 */
    pickBlock(picks, { label = '昨天' } = {}) {
      if (!picks?.length) return '';

      return `[镜子：${label}你自己说出去的几句原话——\n${picks.map((p) => `${p.id}　${p.text}（${p.to}）`).join('\n')}\n哪句是你、哪句不像你、哪句说不清，想标就用 self_mirror（action="mark"）；不标也行。]\n`;
    },
    mark({ id, as, why = '' } = {}) {
      if (!MARKS.includes(as)) throw new Error(`as 只能是 ${MARKS.join(' / ')}`);

      const d = read();
      const day = Object.keys(d.days).find((k) => (d.days[k].picks || []).some((p) => p.id === id));

      if (!day) throw new Error(`没找到 ${id}，先 look 看看今天挑的是哪几句`);

      const p = d.days[day].picks.find((x) => x.id === id);
      d.days[day].marks = { ...d.days[day].marks, [id]: { as, why: oneLine(why, 80), at: clock().day } };
      write(d);
      writeSamples(d);

      return `标好了：「${p.text}」——${as}。${as === '是我' ? `攒进 ${path.basename(samples)} 了。` : ''}`;
    },
    look() {
      const d = read();
      const days = Object.keys(d.days).sort().slice(-3);

      if (days.length === 0) return '镜子里还没有挑过的句子（每天第一次醒来时挑几句前一天的）。';

      const out = [];

      for (const day of days) {
        const v = d.days[day];
        out.push(`${day}：`);

        for (const p of v.picks) out.push(`${p.id}　${p.text}（${p.to}）${v.marks?.[p.id] ? `　← 你标的：${v.marks[p.id].as}` : ''}`);
      }

      const n = Object.values(d.days).reduce((a, v) => a + Object.values(v.marks || {}).filter((m) => m.as === '是我').length, 0);
      out.push(`你标成「是我」的一共 ${n} 句，在 ${path.basename(samples)}。`);

      return out.join('\n');
    },
    deed({ what, cost = '', record = '' } = {}) {
      const w = oneLine(what, 200);

      if (w.length < 2) throw new Error('what 写一下做了什么');

      const c = clock();
      const line = `- ${c.day} ${c.hm}｜${w}${cost ? `｜付出：${oneLine(cost, 60)}` : ''}｜记录：${oneLine(record, 120) || `聊天记录 ${c.day} ${c.hm} 前后`}`;
      fs.mkdirSync(path.dirname(deedsFile), { recursive: true });

      if (!fs.existsSync(deedsFile)) fs.writeFileSync(deedsFile, '# 我做过的事\n\n（我自己选着做的、没人要求的、要付出点什么的事。每条挂着当时的记录。）\n\n');

      fs.appendFileSync(deedsFile, `${line}\n`);

      return `记下了：${line.slice(2)}`;
    },
    deeds({ limit = 10 } = {}) {
      const all = readDeeds();

      if (all.length === 0) return '「我做过的事」还是空的。想记的时候用 action="deed"。';

      return `一共 ${all.length} 件，最近的：\n${all.slice(-limit).map((x) => `- ${x.at}　${x.what}${x.cost ? `（付出：${x.cost}）` : ''}　〔${x.record}〕`).join('\n')}`;
    },
    count: () => readDeeds().length,
    /** 工具入口：两边的 MCP 都调这个。 */
    handle({ action = 'look', id, as, why, what, cost, record, limit } = {}) {
      if (action === 'mark') return this.mark({ id, as, why });
      if (action === 'deed') return this.deed({ what, cost, record });
      if (action === 'deeds') return this.deeds({ limit });

      return this.look();
    }
  };
}

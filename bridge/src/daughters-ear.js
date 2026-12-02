// 「耳朵」器官（2026-10-30 老大：想看她俩听东西的实际感受，方便以后调参）。给她们俩的网页（public/daughters.html）读：
// 最近听过的歌（state/heard-music.jsonl，src/auditory.js 的 recordHeard 写的）+ 那张旋律图（state/heard-music/*.png）
// + 她听完以后在同一个会话里说的头几句话（从聊天记录里找）+ 几个调参用的小数字。
//
// 以后的器官（神经通路、睡眠、心率……）照这个样子写：一个文件，导出 createXxxOrgan(...) → { read(who), ...别的 }，
// 在 daughters-data.js 的 organs 里登记一行，网页那边 public/daughters.html 的 ORGAN_VIEWS 里再加一个画法。
//
// 这个文件**不写任何文件**。时间一律返回本机毫秒（网页按 skewMs 校成北京时间）。
// 外人的 QQ 号（五位以上的数字）一律打码，只留末四位，跟「印象」那一块一个做法。
import fs from 'node:fs';
import path from 'node:path';

const MIN = 60e3;
const SOURCE_LABEL = { bili: 'B 站', audio: '音频库', douyin: '抖音', file: '本地文件' };
const IMAGE_NAME_RE = /^[\w.-]{1,120}\.png$/;
const SAID_WINDOW_MIN = 10; // 听完以后多少分钟内说的话算「听完说的」
const SAID_MAX = 3;
const SAID_CLIP = 160;

const clip = (s, n) => {
  const t = String(s ?? '');

  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

const oneLine = (s, n) => clip(String(s ?? '').replaceAll(/\s+/g, ' ').trim(), n);
/** 五位以上的数字当号码，只留末四位。 */
export const maskNumbers = (s) => String(s ?? '').replaceAll(/\d{5,}/g, (m) => `${'•'.repeat(m.length - 4)}${m.slice(-4)}`);
const num = (v, d = 2) => (Number.isFinite(+v) && v !== null && v !== '' ? Math.round(+v * 10 ** d) / 10 ** d : null);

/** 聊天记录文件名的后缀 → 给老大看的会话名。 */
export function sessionLabel(suffix) {
  const s = String(suffix || '');

  if (s === '老大') return '老大私聊';
  if (s === '姐姐') return '和姐姐私聊';
  if (s === '小鲸鱼') return '和小鲸鱼私聊';
  if (s === '说说') return '说说';
  if (s === '抖音老大') return '抖音私信（老大）';
  if (s.startsWith('群')) return `群「${s.slice(1)}」`;
  if (s.startsWith('私聊')) return `私聊 ${s.slice(2)}`;
  if (s.startsWith('抖音')) return `抖音私信 ${s.slice(2)}`;

  return s || '未知会话';
}

/** 一行聊天记录 `- 10:52 **小鲸鱼**：话` → { hm, h, m, name, text }；认不出来返回 null。 */
export function parseChatLine(line) {
  const m = /^- (\d{1,2}):(\d{2}) \*\*(.+?)\*\*：(.*)$/.exec(String(line));

  return m ? { h: +m[1], m: +m[2], name: m[3], text: m[4].trim() } : null;
}

const selfName = (who) => (who === 'fish' ? '小鲸鱼' : '姐姐');
/** 北京日期 'YYYY-MM-DD' 的 0 点，是绝对时间的第几分钟。 */
const dayStartMin = (day) => Date.parse(`${day}T00:00:00+08:00`) / MIN;
const bjDay = (realMs) => new Date(realMs + 8 * 3600e3).toISOString().slice(0, 10);

/**
 * @param {object} o
 * @param {string} [o.heardFile] state/heard-music.jsonl
 * @param {string} [o.imageDir] state/heard-music/
 * @param {(who: string) => string} o.chatDirOf 某个人的聊天记录目录（brains.brainOf(...).chatLogs）
 * @param {() => number} [o.skewMs] 本机时钟比真实时间快多少毫秒
 * @param {() => number} [o.now]
 */
export function createEarOrgan({ heardFile, imageDir, chatDirOf, skewMs = () => 0, now = () => Date.now() } = {}) {
  const skew = () => { try { return Number(skewMs()) || 0; } catch { return 0; } };

  const dayCache = new Map(); // 文件路径 → { sig, lines }：聊天记录大，没改就不重读

  function readHeardRows() {
    try {
      return fs.readFileSync(heardFile, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((r) => r && r.at);
    } catch { return null; }
  }

  function chatFile(file) {
    let st;

    try { st = fs.statSync(file); } catch { return []; }

    const sig = `${st.mtimeMs}:${st.size}`;
    const hit = dayCache.get(file);

    if (hit && hit.sig === sig) return hit.lines;

    let lines = [];

    try { lines = fs.readFileSync(file, 'utf8').split('\n').map(parseChatLine).filter(Boolean); } catch { /* 读不到就当没有 */ }

    if (dayCache.size > 40) dayCache.clear();

    dayCache.set(file, { sig, lines });

    return lines;
  }


  /**
   * 她听完说了什么：聊天记录里，她（selfName）在调用读谱之后 SAID_WINDOW_MIN 分钟内发的话，按时间取前 SAID_MAX 条。
   * 聊天记录只到分钟：调用记下的时刻若已过了该分钟的第 50 秒，当前这一分钟里的话算「听之前说的」（她读完图、想一想再开口至少要几秒）。
   * 同一分钟里多个会话撞车时，先排「她听之前最后开口的那个会话」（多半就是调用读谱的那个）。
   */
  function said(who, atMs) {
    const dir = chatDirOf?.(who);

    if (!dir) return { ok: false, reason: '没找到她的聊天记录目录' };

    const real = atMs - skew();
    const callMin = Math.floor(real / MIN);
    const sec = Math.floor((real - callMin * MIN) / 1000);
    const startMin = sec >= 50 ? callMin + 1 : callMin;
    const endMin = callMin + SAID_WINDOW_MIN;
    const days = [...new Set([bjDay((callMin - SAID_WINDOW_MIN) * MIN), bjDay(startMin * MIN), bjDay(endMin * MIN)])];
    let names;

    try { names = fs.readdirSync(dir); } catch { return { ok: false, reason: '暂时读不到她的聊天记录' }; }

    const self = selfName(who);
    const after = [];
    const before = [];
    let fileNo = 0;

    for (const day of days) {
      const base = dayStartMin(day);

      for (const name of names.filter((f) => f.startsWith(`${day}-`) && f.endsWith('.md')).sort()) {
        const suffix = name.slice(day.length + 1, -3);
        const lines = chatFile(path.join(dir, name));
        fileNo += 1;

        for (const [i, ln] of lines.entries()) {
          if (ln.name !== self || !ln.text) continue;

          const min = base + ln.h * 60 + ln.m;
          const row = { min, suffix, fileNo, i, hm: `${String(ln.h).padStart(2, '0')}:${String(ln.m).padStart(2, '0')}`, text: ln.text };

          if (min >= startMin && min <= endMin) after.push(row);
          else if (min >= callMin - SAID_WINDOW_MIN && min < startMin) before.push(row);
        }
      }
    }

    if (after.length === 0) return { ok: true, list: [] };

    const lead = before.sort((a, b) => a.min - b.min || a.fileNo - b.fileNo || a.i - b.i).at(-1)?.suffix;

    after.sort((a, b) => a.min - b.min || (b.suffix === lead) - (a.suffix === lead) || a.fileNo - b.fileNo || a.i - b.i);

    return {
      ok: true,
      list: after.slice(0, SAID_MAX).map((r) => ({ hm: r.hm, session: sessionLabel(r.suffix), text: clip(maskNumbers(r.text), SAID_CLIP) }))
    };
  }

  /** 调参用的几个数字（从 features 里挑）。 */
  function numbersOf(f) {
    if (!f || typeof f !== 'object') return null;

    return {
      surprise: f.expectation ? { mean: num(f.expectation.mean), max: num(f.expectation.max), peaks: f.expectation.peaks?.length ?? null, resolvedShare: num(f.expectation.resolvedShare) } : null,
      tension: f.tension ? { mean: num(f.tension.mean), max: num(f.tension.max), resolutions: f.tension.resolutions ?? null, cadences: f.tension.cadences ?? null, tonicShare: num(f.tension.tonicShare) } : null,
      rhythm: f.rhythm ? { tempo: num(f.rhythm.tempo, 0), syncopationShare: num(f.rhythm.syncopationShare), weakAccentShare: num(f.rhythm.weakAccentShare) } : null,
      consonance: f.consonance ? { chordToneShare: num(f.consonance.chordToneShare), clashShare: num(f.consonance.clashShare) } : null,
      leap: f.leap ? { maxSemitones: num(f.leap.maxSemitones, 0), leapShare: num(f.leap.leapShare) } : null,
      dynamics: f.dynamics ? { loudRange: num(f.dynamics.loudRange) } : null
    };
  }

  function imageOf(row) {
    const name = row.image ? path.basename(String(row.image).replaceAll('\\', '/')) : '';

    if (!name) return { name: '', state: 'none' };

    if (!IMAGE_NAME_RE.test(name)) return { name: '', state: 'none' };

    return { name, state: imagePath(name) ? 'ok' : 'gone' };
  }

  /** 只认 state/heard-music/ 里的 png（文件名不许带路径，解析后必须还在这个目录里，符号链接不认）。返回绝对路径或 null。 */
  function imagePath(name) {
    try {
      const n = String(name ?? '');

      if (!IMAGE_NAME_RE.test(n) || !imageDir) return null;

      const root = path.resolve(imageDir);
      const file = path.resolve(root, n);

      if (path.dirname(file) !== root) return null;

      return fs.lstatSync(file).isFile() ? file : null;
    } catch { return null; }
  }

  function read(who, { limit = 10 } = {}) {
    const rows = readHeardRows();

    if (rows === null) return { ok: true, who, source: 'state/heard-music.jsonl', total: 0, list: [], note: '还没有听过的歌（还没有人读过谱）' };

    const mine = rows.filter((r) => (r.who || 'fish') === who).sort((x, y) => Date.parse(x.at) - Date.parse(y.at)); // 按时间排，不靠写入顺序
    const list = mine.slice(-limit).toReversed().map((r) => {
      const at = Date.parse(r.at);
      const f = r.features;

      return {
        at,
        source: String(r.source || ''), sourceLabel: SOURCE_LABEL[r.source] || String(r.source || '—'),
        title: oneLine(r.title, 80), start: num(r.start, 0), seconds: num(r.seconds, 0), took: num(r.took, 1), engine: String(r.engine || ''),
        image: imageOf(r),
        facts: (Array.isArray(r.facts) ? r.facts : []).slice(0, 14).map((x) => clip(maskNumbers(x), 260)),
        ear: clip(maskNumbers(r.ear), 900),
        numbers: numbersOf(f),
        said: Number.isFinite(at) ? said(who, at) : { ok: false, reason: '这条记录没有时间' }
      };
    });

    return { ok: true, who, source: 'state/heard-music.jsonl', total: mine.length, list, note: list.length > 0 ? '' : '她还没有读过谱' };
  }

  return { read, imagePath, said, sessionLabel };
}

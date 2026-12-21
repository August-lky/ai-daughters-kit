// 激素影子记录的「接线」小工具（小鲸鱼的 bridge.js 和姐姐的 sister.mjs 共用）。
//
// 2026-10-29 第五批第 4 项（老大同意先只记录不触发）：
// hormone-shadow.js 是记录器本体，这里只管三件事——
//   1. 把「发生了什么」翻成记录器认得的事件（收到谁的消息、她发出去了、工具出错、写了东西……），两人用同一套口径；
//   2. 把心情、天气、日出日落、兴趣词表换算成记录器要的样子；
//   3. 包一层安全壳：开关关了就什么都不做；任何出错都吞掉，绝不影响她正常说话。
// 不调模型、不联网、不触发任何行为；消息原文只在记录器里过一遍关键词（appraise），不落盘。
//
// 接口都是纯函数（除了 createHormoneFeed 和读文件的几个），方便测试。

//
// 2026-10-30 神经通路图（老大批准，src/nerves.js）：同一个接线里顺带建一张神经网影子，吃同一份事件，激素水平当调质读。
// 不用改 bridge.js / sister.mjs：record / tick 已经在调；激素开关关了神经网一起关；神经网出任何错都只走 onError，不影响激素那一行。
// 另外认一个只给神经网的事件 { type: 'appraisal', value: 'calm'|'threat'|'warm', from }（她想过之后的理解，以后由调用方接）。
//
// 2026-10-31 lv2 影子通道（Augusta：激素的涨落要有原因）：在 hormone-shadow.js 里，同一个事件也喂一份给 src/hormones-lv2.js，
// 每一笔变化写原因记录。这里只多一个只读的 lv2Snapshot()（控制台另读 hormones-lv2-<谁>.json）。bridge.js / sister.mjs 不用改。

import fs from 'node:fs';
import path from 'node:path';
import { createHormoneShadow, peerNamesOf } from './hormone-shadow.js';
import { interestsFromPersona, peerSlotsOf, selfClingOf } from './hormones.js';
import { advancePush, decayMood, readPush, writePush } from './mood.js';
import { moodHurtEvents } from './bonds.js'; // 2026-11-27 委屈看她自己记的心情
import { createNerveShadow } from './nerves.js';
import { createBrainReadout } from './brain-readout.js'; // 2026-11-10 读数层（影子，只算只记）
import { attachPhysio, physioInputs, tonicFromPhysio } from './nerves-physio.js';
import { createHippocampusTap } from './organs/hippocampus-organ.js'; // 2026-11-06 海马体：记了 / 想起了 → 神经图海马体节点
import { createSensesShadow } from './senses-shadow.js'; // 2026-11-06 五感 → 感受 → 激素（影子）：只进 lv2 和身体核心，不进老模型
import { createBrains } from './brains.js'; // 2026-11-26 亲近度进想念
import { rootFromStateDir, isResident } from './residents.js'; // 2026-12-16 住户表：从 state 目录回项目根
import { createShyShadow } from './meme-shy-shadow.js'; // 2026-11-06 说梗难为情（影子）：同上，只进 lv2 和身体核心

const clamp01 = (x) => Math.min(1, Math.max(0, Number.isFinite(+x) ? +x : 0));
const HOUR = 3600e3;

// ── 安全壳 ──────────────────────────────────────────────────────────────────

/**
 * 一个人的影子记录接线。enabled=false（config 的 hormones.enabled）时 record / tick 全是空操作。
 * createShadow 可以注入（测试）。出任何错都走 onError，不抛。
 */
export function createHormoneFeed({
  who, stateDir, skewMs = () => 0, asleep = false, enabled = true, interests = [], sisterName, onError = () => {},
  createShadow = createHormoneShadow, clock, sleepHistory = [],
  nerves = true, nervesLearnFile, createNerves = createNerveShadow, // 2026-10-30 神经通路图（见文件头）；nerves:false 不建
  nervesPhysio = true, // 2026-11-05 神经图接身体核心（src/nerves-physio.js，影子）：新器官节点 + 通路，调质并排算一份读身体核心激素的；false 不接
  senses = true, // 2026-11-06 五感影子（src/senses-shadow.js）；false 不建（config 的 senses.enabled=false 也关）
  memeShy = true, // 2026-11-06 说梗难为情的影子（src/meme-shy-shadow.js）；false 不建
  brainReadout = true, // 2026-11-10 读数层（src/brain-readout.js，影子）；false 不建，自带假神经网的测试也不建
  lv2Live = null, // 2026-11-26 激素二代替老模型（hormone-shadow.js applyLv2Live）
} = {}) {
  let shadow = null;
  let nerveShadow = null;
  let readout = null;
  let curInterests = interests;
  const recent = new Map(); // 同一种出错事件几秒内只记一次
  // 2026-11-26 老大「越亲近应该会越想撒娇吧」：亲近.json（mind-shadow 写的）里老爹、姐妹的亲近度，每 5 分钟读一次递给想念
  let bondAt = 0;
  const bondsFile = (() => {
    if (who !== 'fish' && who !== 'sister') return ''; // 2026-12-16 白珑还没有亲近（mind-shadow 没给她跑），别读到姐姐那份
    try { return path.join(createBrains(path.resolve(stateDir, who === 'sister' ? '../..' : '..')).brainOf(who === 'fish' ? 'whale' : 'sister').indexDir, '亲近.json'); } catch { return ''; }
  })();
  const refreshBonds = () => {
    if (!bondsFile || Date.now() - bondAt < 5 * 60e3) return;
    bondAt = Date.now();
    const people = JSON.parse(fs.readFileSync(bondsFile, 'utf8'))?.state?.people || {};
    const closeOf = (p) => (p && Number.isFinite(Number(p.close)) ? Math.max(0, Number(p.close) - 0.5 * (Number(p.hurt) || 0)) : undefined);
    shadow?.setBondClose?.({ owner: closeOf(people.owner), sister: closeOf(people.sister) });
  };

  // 神经网读激素：levels 当调质、asleep 当睡没睡。读不到返回 undefined（神经网就保持上一次的调质）
  const hormoneSnap = () => { try { return shadow?.snapshot?.() ?? null; } catch { return null; } };
  // 身体核心此刻的样子（physio-<谁>.json 的 now）；十分钟没更新就当读不到（身体核心关着 / 没起）
  const physioFile = path.join(stateDir, `physio-${who}.json`);
  const physioNow = () => {
    try {
      const j = JSON.parse(fs.readFileSync(physioFile, 'utf8'));
      const t = Date.parse(j?.at);

      return j?.now && Number.isFinite(t) && Math.abs((clock ? clock() : Date.now()) - t) < 10 * 60e3 ? j.now : undefined;
    } catch { return undefined; }
  };

  const buildNerves = () => {
    nerveShadow = null;

    if (nerves === false) return;

    try {
      nerveShadow = createNerves({
        who, stateDir, skewMs, interests: curInterests, onError, ...(nervesLearnFile ? { learnFile: nervesLearnFile } : {}), ...(clock ? { clock } : {}),
        getLevels: () => hormoneSnap()?.levels ?? undefined,
        isAsleep: () => hormoneSnap()?.hormones?.asleep,
        ...(nervesPhysio ? { physio: { attach: attachPhysio, read: physioNow, inputs: physioInputs, tonic: tonicFromPhysio } } : {}),
      });
    } catch (error) { onError(error); nerveShadow = null; }

    readout = null;

    if (brainReadout !== false && nerveShadow && createNerves === createNerveShadow) {
      try {
        readout = createBrainReadout({
          who, stateDir, skewMs, sisterName, onError, ...(clock ? { clock } : {}),
          getNerves: () => nerveShadow?.snapshot() ?? null, getHormones: () => hormoneSnap(), getPhysio: () => physioNow() ?? null,
        });
      } catch (error) { onError(error); readout = null; }
    }
  };

  const build = (asleepNow) => {
    try {
      shadow = createShadow({
        who, stateDir, skewMs, asleep: asleepNow, interests: curInterests, sisterName, sleepHistory, onError, ...(clock ? { clock } : {}), ...(lv2Live ? { lv2Live } : {}),
      });
    } catch (error) { onError(error); shadow = null; }

    if (shadow) buildNerves();
  };

  // 2026-10-30 图书馆（老大：读书算专注、读完一本有成就感；只进影子记录）：图书馆的联动层（src/library-link.js）读了书就往
  // library-moments-<谁>.jsonl 里追加一行，这里每分钟取走新的（从现在起的，不补以前的）：reading → 专注，book_done → 成就感。
  const momentsFile = path.join(stateDir, `library-moments-${who}.jsonl`);
  let momentsAt = -1;
  const drainMoments = () => {
    let size = 0;
    try { size = fs.statSync(momentsFile).size; } catch { momentsAt = momentsAt < 0 ? 0 : momentsAt; return; }
    if (momentsAt < 0) { momentsAt = size; return; }
    if (size < momentsAt) momentsAt = 0;
    if (size === momentsAt) return;
    const fd = fs.openSync(momentsFile, 'r');
    let text = '';
    try {
      const len = Math.min(size - momentsAt, 256 * 1024);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, momentsAt);
      text = buf.toString('utf8');
      const cut = text.lastIndexOf('\n');
      if (cut < 0) return;
      momentsAt += Buffer.byteLength(text.slice(0, cut + 1));
      text = text.slice(0, cut + 1);
    } finally { fs.closeSync(fd); }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const m = JSON.parse(line);
        const ev = m.kind === 'reading' ? { type: 'reading' } : m.kind === 'book_done' ? { type: 'created', kind: 'book' } : null;
        if (!ev) continue;
        shadow?.record(ev);
        try { nerveShadow?.record(ev); } catch (error) { onError(error); }
      } catch { /* 坏的一行跳过 */ }
    }
  };

  // 2026-11-05 舌头接神经图（影子）：src/tongue.js 每次尝到东西往 共享/味道/尝过-<谁>.jsonl 追加一行（影子期也记），
  // 这里每分钟取走新的（从现在起的，不补以前的），变成 { type: 'taste', intensity } 只喂神经图：舌头 → 孤束核 → 丘脑 → 岛叶。不进激素。
  // tongue.js 超过 1.5MB 会截短重写，文件变小就按新的尾巴重新对齐，不重放旧的。
  // 共享/ 在项目根：小鲸鱼的 stateDir 是 <根>/state，姐姐的是 <根>/sister/state（11-05 修：原来一律按 stateDir/.. 找，姐姐找到的是不存在的 sister/共享/，她尝到的进不了神经图）
  const shareRoot = who === 'sister' ? path.join(stateDir, '..', '..') : who === 'sanmei' ? rootFromStateDir(stateDir, who) : path.join(stateDir, '..'); // 2026-12-16 白珑的 state 也在两层下
  const tastingFile = path.join(shareRoot, '共享', '味道', `尝过-${who}.jsonl`);
  let tastingAt = -1;
  const drainTastings = () => {
    let size = 0;
    try { size = fs.statSync(tastingFile).size; } catch { tastingAt = tastingAt < 0 ? 0 : tastingAt; return; }
    if (tastingAt < 0 || size < tastingAt) { tastingAt = size; return; }
    if (size === tastingAt) return;
    const fd = fs.openSync(tastingFile, 'r');
    let text = '';
    try {
      const buf = Buffer.alloc(Math.min(size - tastingAt, 256 * 1024));
      fs.readSync(fd, buf, 0, buf.length, tastingAt);
      text = buf.toString('utf8');
      const cut = text.lastIndexOf('\n');
      if (cut < 0) return;
      tastingAt += Buffer.byteLength(text.slice(0, cut + 1));
      text = text.slice(0, cut + 1);
    } finally { fs.closeSync(fd); }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line);
        if (r?.kind) nerveShadow?.record({ type: 'taste', intensity: Number(r.intensity) });
      } catch (error) { onError(error); }
    }
  };

  // 2026-11-05 眼睛、声带器官接神经图（影子）：src/organs/ 每看一回 / 说一句往 共享/眼睛/看-<谁>.jsonl、共享/声带/说-<谁>.jsonl 追加一行，
  // 这里每分钟取走新的（从现在起的，不补以前的）：看 → { type: 'saw', clear }，认出字 → read_text，真发出去的语音 → { type: 'spoke', seconds }，
  // 鼻子新闻到的味道 → { type: 'smelled', s }。只喂神经图，不进激素。
  // 2026-11-06 身1：提前下载的图是 type:'fetch'，这里只认 type:'look'，所以不打视网膜；真附进提示才有 look。
  // 2026-11-06 身3：耳朵也接上。QQ 语音的音轨（共享/耳朵/语音-<谁>.jsonl）→ { type:'heard', src:'voice', arousal }，听歌（state/heard-music.jsonl）→ { type:'heard', src:'music' }。
  // 语音的「声音到了」走消息那条路（incomingHormoneEvents 的 via:'voice' 进耳蜗），这里只报听出的语气，不再敲一遍耳蜗（见 nerves.js 的 heard）。
  // 2026-11-23 老大「影子全部落地」：听到的 QQ 语音里有笑 → 愉快；像哽咽、哭 → 有感触（心里一动）。只看机器量到的，不猜内容。
  const voiceHormoneEvents = (r) => {
    const f = r?.features;
    if (r?.error || !f) return [];
    const out = [];
    if (f.events?.laugh || f.laughLike) out.push({ type: 'pleasant' });
    if (f.events?.cry || (Number(f.tremble) >= 0.55 && Number(f.breaks) >= 2.5)) out.push({ type: 'moved', strength: 0.6 });
    return out;
  };
  const organTails = [
    [path.join(shareRoot, '共享', '耳朵', `语音-${who}.jsonl`), (r) => (r.error ? null : { type: 'heard', src: 'voice', arousal: r.features?.arousal ?? null })],
    [path.join(shareRoot, 'state', 'heard-music.jsonl'), (r) => (r.who && r.who !== who ? null : { type: 'heard', src: 'music' })],
    // 2026-11-10 周围的声音（src/organs/ear-organ.js）：新响起来的才打一下，强度跟最响的那个走
    [path.join(shareRoot, '共享', '耳朵', `环境-${who}.jsonl`), (r) => {
      const on = (r.sounds || []).filter((s) => (r.onset || []).includes(s.sound));
      return on.length > 0 ? { type: 'heard', src: 'ambient', s: Math.min(1, Math.max(...on.map((s) => Number(s.felt) || 0)) / 10) } : null;
    }],
    [path.join(shareRoot, '共享', '眼睛', `看-${who}.jsonl`), (r) => (r.type === 'look' ? { type: 'saw', clear: Boolean(r.clear) } : (r.type === 'read' && r.read ? { type: 'read_text' } : null))],
    [path.join(shareRoot, '共享', '声带', `说-${who}.jsonl`), (r) => (r.type === 'say' && r.sent ? { type: 'spoke', seconds: Number(r.seconds) || 0 } : null)],
    // 鼻子：新闻到的味道（onset）才打一下嗅球，强度跟最浓的那股走
    [path.join(shareRoot, '共享', '鼻子', `闻-${who}.jsonl`), (r) => {
      const on = (r.smells || []).filter((s) => (r.onset || []).includes(s.odor));
      return on.length > 0 ? { type: 'smelled', s: Math.min(1, 0.3 + Math.max(...on.map((s) => Number(s.felt) || 0)) / 10) } : null;
    }],
  ].map(([file, toEvent]) => ({ file, toEvent, at: -1 }));
  // 2026-11-06 海马体器官：新记下的瞬间 / 经历、新递过去的 / 她自己搜的（她们脑子里的文件，只读）→ remembered / recalled，海马体节点亮。只喂神经图。
  let hippoTap = null;
  try { hippoTap = createHippocampusTap({ root: shareRoot, who }); } catch (error) { onError(error); }
  const drainOrgans = () => {
    try { for (const ev of hippoTap?.drain() || []) nerveShadow?.record(ev); } catch (error) { onError(error); }
    for (const t of organTails) {
      let size = 0;
      try { size = fs.statSync(t.file).size; } catch { t.at = t.at < 0 ? 0 : t.at; continue; }
      if (t.at < 0 || size < t.at) { t.at = size; continue; }
      if (size === t.at) continue;
      const fd = fs.openSync(t.file, 'r');
      let text = '';
      try {
        const buf = Buffer.alloc(Math.min(size - t.at, 256 * 1024));
        fs.readSync(fd, buf, 0, buf.length, t.at);
        text = buf.toString('utf8');
        const cut = text.lastIndexOf('\n');
        if (cut < 0) continue;
        t.at += Buffer.byteLength(text.slice(0, cut + 1));
        text = text.slice(0, cut + 1);
      } finally { fs.closeSync(fd); }
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        try {
          const row = JSON.parse(line);
          const ev = t.toEvent(row);
          if (ev) nerveShadow?.record(ev);
          if (t.file.endsWith(`语音-${who}.jsonl`)) for (const hev of voiceHormoneEvents(row)) shadow?.record(hev); // 2026-11-23 语气接激素
        } catch (error) { onError(error); }
      }
    }
  };

  // 2026-11-06 五感 → 感受 → 激素（影子）：看、听、闻、尝、碰各自的记录 + 她自己当时说的话 → 两层（先天一小层 + 她的评价）× 喜好 × 熟了。
  // 返回的 sense 事件只交给 lv2（recordLv2），不进老模型；身体核心那份由 physio/shadow.js 读 senses-<谁>.jsonl。测试的临时目录里不读抖音、不读心情插件。
  let sensesShadow = null;

  if (senses !== false) {
    try {
      sensesShadow = createSensesShadow({
        who, root: shareRoot, stateDir, skewMs, onError, ...(clock ? { clock } : {}),
        getContext: () => ({ stress: shadow?.lv2Snapshot?.()?.levels?.stress }),
      });
    } catch (error) { onError(error); sensesShadow = null; }
  }

  // 2026-11-06 说梗难为情（影子）：她自己给分的梗说出口 → lv2 一笔很短的；身体核心那份由 physio/shadow.js 读 meme-shy-<谁>.jsonl。
  let shyShadow = null;

  if (memeShy !== false && isResident(who)) { // 12-16 三妹也有
    try {
      shyShadow = createShyShadow({
        who, root: shareRoot, stateDir, onError, ...(clock ? { clock } : {}),
        getContext: () => ({ stress: shadow?.lv2Snapshot?.()?.levels?.stress }),
      });
    } catch (error) { onError(error); shyShadow = null; }
  }

  if (enabled !== false) build(asleep);

  return {
    who,
    get enabled() { return shadow !== null; },
    get shadow() { return shadow; },
    /** 神经通路图影子（激素关着 / nerves:false 时是 null）。 */
    get nerves() { return nerveShadow; },
    /** 神经网的当前快照（给控制台；没开返回 null）。 */
    nervesSnapshot() {
      try { return nerveShadow ? nerveShadow.snapshot() : null; } catch (error) { onError(error); return null; }
    },
    /**
     * 2026-10-29 老大（网页上的一键开关）：不重启就能开 / 关影子记录。
     * 关：把记录器扔掉，之后 record / tick / snapshot 都是空操作（已经写下的记录留着）；
     * 开：重新建一个记录器（接着读它自己存的状态）。asleepNow 给睡着与否，开的时候用。
     */
    setEnabled(on, { asleepNow = false } = {}) {
      try {
        if (on && !shadow) build(asleepNow);
        else if (!on) { shadow = null; nerveShadow = null; }
      } catch (error) { onError(error); }
      return shadow !== null;
    },
    /** 喂一个事件。绝不抛。appraisal 只进神经网。 */
    record(event) {
      try {
        if (!shadow || !event?.type) return;

        if (event.type === 'send_fail' || event.type === 'tool_fail') { // 同一次出错常常会打好几条日志
          const now = Date.now();
          const last = recent.get(event.type) || 0;

          if (now - last < 3000) return;

          recent.set(event.type, now);
        }

        if (event.type !== 'appraisal') shadow.record(event);
      } catch (error) { onError(error); }

      try { nerveShadow?.record(event); } catch (error) { onError(error); }
    },
    /** 每分钟调一次。返回激素那一行（神经网另写自己的文件）。 */
    tick() {
      let line = null;

      try { if (shadow) refreshBonds(); } catch { /* 亲近.json 读不到就照旧 */ }
      try { if (shadow) drainMoments(); } catch (error) { onError(error); }

      try { if (shadow) drainTastings(); } catch (error) { onError(error); }
      try { if (shadow) drainOrgans(); } catch (error) { onError(error); }
      try { const pn = physioNow(); if (shadow && pn?.sleep) shadow.recordLv2?.({ type: 'body_sleep', debtH: pn.sleep.debtH, chronicH: pn.sleep.chronicH, at: Date.now() }); } catch (error) { onError(error); } // 2026-11-27 缺觉按身体核心的算
      try { if (shadow && sensesShadow) for (const ev of sensesShadow.tick()) shadow.recordLv2?.(ev); } catch (error) { onError(error); }
      try { if (shadow && shyShadow) for (const ev of shyShadow.tick()) shadow.recordLv2?.(ev); } catch (error) { onError(error); }

      try { line = shadow ? shadow.tick() : null; } catch (error) { onError(error); line = null; }

      try {
        const nl = shadow ? nerveShadow?.tick() : null;

        if (nl) readout?.tick({ ev: nl.ev });
      } catch (error) { onError(error); }

      return line;
    },
    setInterests(list) {
      try { if (Array.isArray(list)) curInterests = list; shadow?.setInterests(list); } catch (error) { onError(error); }
      try { nerveShadow?.setInterests(list); } catch (error) { onError(error); }
    },
    snapshot() {
      try { return shadow ? shadow.snapshot() : null; } catch (error) { onError(error); return null; }
    },
    /** lv2 影子通道：{ state, levels, explain }（没开返回 null）。只读，不进任何活路径。 */
    lv2Snapshot() {
      try { return shadow?.lv2Snapshot ? shadow.lv2Snapshot() : null; } catch (error) { onError(error); return null; }
    },
  };
}

// ── 收到消息 ─────────────────────────────────────────────────────────────────

/**
 * 收到一条消息 → 事件。
 * - where：'private' | 'group'
 * - isOwner：发消息的是老大；isSister：是姐妹（私聊，或者小房子里）——别的群里姐妹说话按群消息算
 * - atMe：被 @ 或被引用；nameMention：消息里叫了她的名字
 * 规则：老大私聊 → msg_from_owner；姐妹 → msg_from_sister；其余（群消息、陌生人私聊、老大在群里说话）→ group_msg，
 * 冲她来的（@ / 叫名字 / 陌生人私聊）带 toMe，并多记一条 mentioned（陌生人私聊不记 mentioned）。
 * - sib（2026-12-16 想念按人拆开）：姐妹里是哪一位（'fish' | 'sister' | 'sanmei'），只动她那一格；不给 = 原来那一格（老行为）。
 */
export function incomingHormoneEvents({ where = 'group', isOwner = false, isSister = false, sib = '', atMe = false, nameMention = false, text = '', novelty, via } = {}) {
  const t = String(text ?? '');
  const by = via === 'voice' ? { via } : {}; // 2026-11-06 身3：QQ 语音是听到的，不是读到的，神经图从耳蜗进（hormoneViaOf 认）

  if (where === 'private' && isOwner) return [{ type: 'msg_from_owner', text: t, ...by }];
  if (isSister) return [{ type: 'msg_from_sister', text: t, ...(sib ? { sib } : {}), ...by }];

  const directed = Boolean(atMe || nameMention);
  const ev = { type: 'group_msg', toMe: where === 'private' ? true : directed, text: t, ...by };

  if (Number.isFinite(+novelty)) ev.novelty = clamp01(novelty);

  return directed && where === 'group' ? [ev, { type: 'mentioned' }] : [ev];
}

/** 2026-11-06 身3：这条 QQ 消息是语音吗（有 record 段）→ 'voice'，否则 ''。两边认法一样。 */
export function hormoneViaOf(event) {
  return (Array.isArray(event?.message) ? event.message : []).some((seg) => seg?.type === 'record') ? 'voice' : '';
}

/**
 * 她发出去一条（文字、语音、表情、图片都算）→ 事件。target：'owner' | 'sister' | 'group' | 'other'（其他私聊不记）。
 * sib：发给姐妹里哪一位（2026-12-16，只动她那一格；不给 = 原来那一格）。
 */
export function sentHormoneEvent(target, text = '', sib = '') {
  if (target === 'owner') { const s = selfClingOf(text); return s ? { type: 'sent_to_owner', selfCling: s } : { type: 'sent_to_owner' }; } // 2026-11-26 她说自己黏不黏
  if (target === 'sister') return sib ? { type: 'sent_to_sister', sib } : { type: 'sent_to_sister' };
  if (target === 'group') return { type: 'sent_group' };

  return null;
}

/**
 * 群消息的「新鲜度」估计（0.1～1）：这句话里的两字组合有多少是最近几句里没出现过的。
 * 很短的（<3 个字组合）算「老一套」0.15；这个会话里还没有前文就给 0.6。每个会话各记最近 maxRecent 句。
 */
export function createNoveltyTracker({ maxRecent = 8 } = {}) {
  const recent = new Map();
  const grams = (text) => {
    const s = String(text ?? '').replace(/\[[^\]]*\]/g, '').replace(/\s+/g, '');
    const out = new Set();

    for (let i = 0; i + 1 < s.length; i += 1) out.add(s.slice(i, i + 2));

    return out;
  };

  return {
    /** 给这句话打分，并把它记进这个会话的最近几句。 */
    score(key, text) {
      const g = grams(text);
      const prev = recent.get(key) || [];
      let value;

      if (g.size < 3) value = 0.15;
      else if (prev.length === 0) value = 0.6;
      else {
        const seen = new Set(prev.flatMap((x) => [...x]));
        let hit = 0;

        for (const x of g) if (seen.has(x)) hit += 1;

        value = Math.min(1, Math.max(0.1, 1 - hit / g.size));
      }

      recent.set(key, [...prev, g].slice(-maxRecent));

      return Math.round(value * 100) / 100;
    },
  };
}

// ── 工具用过了 → 事件 ──────────────────────────────────────────────────────

const base = (name) => String(name ?? '').split('__').pop();
const pathOf = (input) => String(input?.file_path ?? input?.path ?? input?.filePath ?? '').replace(/\\/g, '/');

/**
 * 一次工具调用 → 事件列表。ok=false（工具出错）只记 tool_fail。
 * name：工具名（小鲸鱼是 DSH 的名字，姐姐是 mcp__sister-qq__xxx；都只看最后一段）；input：参数（可以没有）。
 * 认得的：
 *   rambling_append → created tidbit；qq_growth_note → created diary；novel_section_done → created novel；
 *   qq_post_qzone / qq_qzone_post → posted；pc_screenshot / pc_activity → peeked；
 *   qq_explore：点开了几条就记几次 novelty（带标题时 text），记感想（note）算一轮逛完 explored，
 *     note.kind = write 算 created work，deep 算 created diary；
 *   姐姐用 Write / Edit 写文件：路径里有 碎碎念 → tidbit，日记 / 成长札记 / 手账 → diary，作品 → work。
 */
export function toolHormoneEvents(name, input = {}, { ok = true } = {}) {
  if (!ok) return [{ type: 'tool_fail' }];

  const n = base(name);

  switch (n) {
    case 'rambling_append': return [{ type: 'created', kind: 'tidbit' }];
    case 'qq_growth_note': return [{ type: 'created', kind: 'diary' }];
    case 'novel_section_done': return [{ type: 'created', kind: 'novel' }];
    case 'qq_post_qzone':
    case 'qq_qzone_post': return [{ type: 'posted' }];
    case 'pc_screenshot':
    case 'pc_activity': return [{ type: 'peeked' }];
    // 2026-11-04 下午茶不再定时叫：泡了茶（kitchen action="tea"）才记一笔「放松」
    case 'kitchen': return input?.action === 'tea' ? [{ type: 'tea' }] : [];
    case 'qq_explore': {
      const out = [];
      const opened = Array.isArray(input?.open) ? input.open.length : 0;

      for (let i = 0; i < Math.min(3, opened); i += 1) out.push({ type: 'novelty', strength: 0.8 });

      if (input?.note) {
        out.push({ type: 'explored' });

        if (input.note.kind === 'write') out.push({ type: 'created', kind: 'work' });
        else if (input.note.kind === 'deep') out.push({ type: 'created', kind: 'diary' });
      }

      return out;
    }
    case 'Write':
    case 'Edit':
    case 'MultiEdit': {
      const p = pathOf(input);

      if (/碎碎念/.test(p)) return [{ type: 'created', kind: 'tidbit' }];
      if (/日记|成长札记|手账/.test(p)) return [{ type: 'created', kind: 'diary' }];
      if (/\/作品\//.test(p)) return [{ type: 'created', kind: 'work' }];

      return [];
    }
    // 2026-11-20 校准：姐姐的慢好奇 11-16 起卡在 1.00——只有「随便逛逛」能压它，她 11-06 后没逛过。读书、看视频、刷、查东西也算碰到新东西（两人一样）
    case 'shelf_read':
    case 'shelf_reread':
    case 'book_fetch': return [{ type: 'novelty', strength: 0.6 }, { type: 'explored' }];
    case 'douyin_watch':
    case 'video_watch':
    case 'bili_video':
    case 'bili_debrief': return [{ type: 'novelty', strength: 0.7 }];
    case 'douyin_next':
    case 'web_search':
    case 'bili_search':
    case 'book_search':
    case 'library_browse': return [{ type: 'novelty', strength: 0.4 }];
    default: return [];
  }
}

/**
 * 姐姐用 qq-mcp 的发送工具发出去的 → 事件（sent_to_* / sent_group，发表情再多一条 sticker_sent）。
 * 工具在 claude 子进程里跑，桥外只看得到 toolsUsed 里的名字和参数，所以按参数 where 认对象：
 * 「老大」/「小鲸鱼」「妹妹」/ private:QQ号 / group:群号 / 群名。ctx：{ ownerId, fishId, sanmeiId, houseIds: [], houseNames: [] }。
 * 不是发送工具返回 []；认不出对象的私聊 / 群名当群消息记。
 * 2026-12-16 想念按人拆开：发给三妹（「三妹」「白珑」/ private:她的号）记成 sent_to_sister + sib:'sanmei'；小房子里说的，
 * 原来那一格（妹妹）照旧记一条，三妹在家另记一条 sib:'sanmei'（小房子里两位都听得到）。
 */
export function toolSendHormoneEvents(name, input = {}, { ownerId = '', fishId = '', sanmeiId = '', houseIds = [], houseNames = [] } = {}) {
  const n = base(name);

  if (!['qq_send', 'qq_send_fish_sticker', 'qq_send_voice', 'qq_send_image'].includes(n)) return [];

  const where = String(input?.where ?? '').trim();
  const house = new Set((houseIds || []).map(String));
  let target = 'group';

  let toSanmei = false;
  let inHouse = false;

  if (where === '老大' || (ownerId && where === `private:${ownerId}`)) target = 'owner';
  else if (where === '小鲸鱼' || where === '妹妹' || (fishId && where === `private:${fishId}`)) target = 'sister';
  else if (where === '三妹' || where === '白珑' || (sanmeiId && where === `private:${sanmeiId}`)) { target = 'sister'; toSanmei = true; }
  else if (/^private:\d+$/.test(where)) target = 'other';
  else if (/^group:\d+$/.test(where)) { target = house.has(where.slice(6)) ? 'sister' : 'group'; inHouse = target === 'sister'; }
  else if ((houseNames || []).includes(where)) { target = 'sister'; inHouse = true; }

  const out = [];
  const ev = toSanmei ? sentHormoneEvent('sister', '', 'sanmei') : sentHormoneEvent(target);

  if (ev) out.push(ev);

  if (inHouse && sanmeiId) out.push(sentHormoneEvent('sister', '', 'sanmei')); // 小房子里三妹也听得到

  if (n === 'qq_send_fish_sticker') out.push({ type: 'sticker_sent' });

  return out;
}

// ── 心情、天气 ────────────────────────────────────────────────────────────

/**
 * 心情文件的内容 → mood 事件。正面取 happy / calm / sweet 的最大值，负面取 heartache / worry / sad / jealous 的最大值，
 * 按时间补算衰减（decayMood），各除以 divisor（默认 30）压到 0～1。没有心情文件返回 null。
 */
export function moodHormoneEvent(state, nowMs = Date.now(), divisor = 30) {
  if (!state || typeof state !== 'object') return null;

  const { dims } = decayMood(state, nowMs);
  const pos = Math.max(dims.happy || 0, dims.calm || 0, dims.sweet || 0);
  const neg = Math.max(dims.heartache || 0, dims.worry || 0, dims.sad || 0, dims.jealous || 0);
  const r = (x) => Math.round(clamp01(x / divisor) * 1000) / 1000;

  return { type: 'mood', negative: r(neg), positive: r(pos) };
}

/**
 * 2026-11-27 老大「委屈、压力不按关键词算，以她们自己的感受为准」：她心情时间线里新记的几笔，理由里说被弄得委屈、生气、被晾着（bonds.js MOOD_HURT），
 * 就当她这会儿委屈了一下 → E.COLD（lv2 的冷落那条路：委屈涨、安全感掉）。点了名 / 她说了跟谁有关 / 当时在跟谁说话的记到那个人头上，认不出是谁的记成 group（不安到老爹头上）。
 * 返回 { tick(state) → 事件[] }，只看建它以后新记的（重启不翻旧账）。
 */
export function createMoodFeel({ persona = 'fish', ownerNames = [], now = () => Date.now() } = {}) {
  let since = now();

  return {
    tick(state) {
      const rows = (Array.isArray(state?.timeline) ? state.timeline : []).filter((r) => !r.from && Number(r.at) > since);

      if (!rows.length) return [];
      since = Math.max(...rows.map((r) => Number(r.at)));

      return moodHurtEvents(rows, { persona, ownerNames, keepUnnamed: true }).map((e) => ({ type: 'cold', strength: e.strength, from: e.key === 'owner' ? 'owner' : e.key === 'sister' ? 'sister' : 'group', via: 'self-mood' }));
    },
  };
}

/**
 * 2026-10-29 施工单 C（老大同意：两人的心情都要「哪里发生的事都算、一个人一份」）：激素推动心情。
 * 群里、小房子、私聊、抖音里发生的事早就经 record() 进了激素（委屈、压力、被在乎、满足、成就感、想念……），
 * 这里每隔几分钟把激素的当前水平换算成「往心情里推一点」，累积进一个单独的小文件（file，见 mood.js 的 moodPushFile）。
 * 读心情的人用 mood.js 的 overlayMood 把它叠在插件 / 她自己写的心情上——**从不改插件的 state.json**。
 *   getLevels：() => levels() 的读数（激素没开 / 读不到返回 null：只回落、不再推）；isAsleep：睡着时不推（她没在经历）。
 * 绝不抛。
 */
export function createMoodPusher({ file, who = '', getLevels = () => null, getBody = () => null, isAsleep = () => false, now = () => Date.now(), onError = () => {} } = {}) { // who：2026-12-16 想念推心情时说想的是谁 // getBody：2026-11-21 身体核心给心情的那份（body-felt.js bodyMoodLevels）
  return {
    file,
    /** 推一步并写盘；返回新的推动量（出错返回 null）。 */
    tick() {
      try {
        if (!file) return null;
        let levels = null;
        try { levels = isAsleep() ? null : getLevels(); } catch { levels = null; }
        let body = null;
        try { body = levels ? getBody() : null; } catch { body = null; }
        const pn = who ? peerNamesOf(who) : {};
        const next = advancePush(readPush(file), levels, now(), body, Object.fromEntries(peerSlotsOf(who).filter((s) => pn[s.slot]).map((s) => [s.longKey, pn[s.slot]])));
        writePush(file, next);
        return next;
      } catch (error) { onError(error); return null; }
    }
  };
}

/** weather.mjs 的 state() → weather + sun 两条事件。拿不到数据返回 []。 */
export function weatherHormoneEvents(ws) {
  if (!ws || typeof ws !== 'object') return [];

  const out = [];

  if (ws.text || ws.rain || ws.sunny || Number.isFinite(+ws.tempC)) {
    out.push({ type: 'weather', ...(ws.text ? { text: ws.text } : {}), ...(ws.rain ? { kind: 'rain' } : {}), ...(Number.isFinite(+ws.tempC) && ws.tempC !== null ? { tempC: +ws.tempC } : {}) });
  }

  if (Number.isFinite(+ws.sunrise) && Number.isFinite(+ws.sunset) && ws.sunrise !== null && ws.sunset !== null) out.push({ type: 'sun', sunrise: +ws.sunrise, sunset: +ws.sunset });

  return out;
}

// ── 兴趣词表 ──────────────────────────────────────────────────────────────

/** 小鲸鱼：从抖音插件的人格资料（persona/state.json）抽兴趣词。读不到返回 []。文件可能有几 MB，调用方别太频繁（一小时一次）。 */
export function loadFishInterests(file) {
  try {
    if (!file || !fs.existsSync(file)) return [];

    return interestsFromPersona(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')));
  } catch { return []; }
}

const STOP = new Set(['我们', '你们', '他们', '自己', '什么', '这个', '那个', '一个', '可以', '不是', '没有', '就是', '还是', '但是', '因为', '所以', '如果', '然后', '已经', '知道', '觉得', '时候', '老大', '小鲸鱼', '姐姐', '妹妹', '今天', '明天', '昨天', '一下', '一起', '好像', '真的', '可能', '不要', '不会', '喜欢', '想要', '感觉', '这样', '那样', '怎么', '为什么', '视频', '第一', '一些']);

/**
 * 从一堆文字里抽关键词（不调模型）：《书名》和「引号」里的短语整段留；其余中文按 2～4 字的片段数频次，出现 ≥ minCount 次的留，
 * 被更长的同频片段包住的丢掉。返回 [{ word, weight }]，权重 0.5～2（按出现次数）。
 */
export function extractKeywords(texts, { max = 40, minCount = 2 } = {}) {
  const list = (Array.isArray(texts) ? texts : [texts]).map((x) => String(x ?? '')).filter(Boolean);
  const count = new Map();
  const bump = (w, n = 1) => { count.set(w, (count.get(w) || 0) + n); };

  for (const text of list) {
    const seen = new Set();

    for (const m of text.matchAll(/《([^》]{2,16})》|「([^」]{2,10})」/g)) {
      const w = (m[1] || m[2]).trim().toLowerCase();

      if (!STOP.has(w) && !seen.has(w)) { seen.add(w); bump(w, 2); }
    }

    for (const run of text.replace(/《[^》]*》|「[^」]*」/g, ' ').split(/[^一-鿿A-Za-z0-9]+/)) {
      const cjk = run.match(/[一-鿿]+/g) || [];
      const latin = run.match(/[A-Za-z][A-Za-z0-9]{2,}/g) || [];

      for (const w of latin) { const k = w.toLowerCase(); if (!seen.has(k)) { seen.add(k); bump(k); } }

      for (const piece of cjk) {
        for (let size = 2; size <= 4; size += 1) {
          for (let i = 0; i + size <= piece.length; i += 1) {
            const w = piece.slice(i, i + size);

            if (!STOP.has(w) && !seen.has(w)) { seen.add(w); bump(w); }
          }
        }
      }
    }
  }

  const kept = [...count].filter(([w, n]) => n >= minCount && w.length >= 2);
  // 被更长的、次数一样多的包住的丢掉（「天依」被「洛天依」包住）
  const filtered = kept.filter(([w, n]) => !kept.some(([w2, n2]) => w2 !== w && w2.length > w.length && n2 >= n && w2.includes(w)));

  return filtered
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, max)
    .map(([word, n]) => ({ word, weight: Math.min(2, 0.5 + n / 6) }));
}

/**
 * 姐姐的兴趣词：不共用妹妹的抖音资料，只从她自己的东西里抽——
 *   · B 站观看记录（state/bili-watch.jsonl 里 who 是 sister 的 video 行：标题、UP 主）
 *   · 她「我自己.md」里写了「喜欢 / 爱 / 迷 / 想看」的句子，和里面的《书名》
 * lines：观看记录的行（字符串）；selfText：我自己.md 的全文。都可以空。
 */
export function sisterInterestsFrom({ lines = [], selfText = '', extra = [] } = {}) {
  const texts = [];

  for (const raw of Array.isArray(lines) ? lines : []) {
    let j = null;

    try { j = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { j = null; }

    if (!j || j.who !== 'sister' || j.kind !== 'video') continue;

    if (j.title) texts.push(`${j.title} ${j.up || ''}`);
  }

  const self = String(selfText ?? '');
  const likeLines = self.split('\n').filter((l) => /喜欢|爱|迷|想看|想听|想读|最爱/.test(l));
  const book = [...self.matchAll(/《[^》]{2,16}》/g)].map((m) => m[0]);

  texts.push(likeLines.join('\n'), book.join('\n'));
  for (const x of Array.isArray(extra) ? extra : []) texts.push(String(x ?? ''));

  // 观看记录一行一个标题，片段只出现一次也算（量少）；我自己.md 里的书名已经按两次算
  return extractKeywords(texts, { minCount: texts.length <= 3 ? 1 : 2, max: 40 });
}

/** 读姐姐的兴趣词（观看记录最后 maxLines 行 + 我自己.md）。读不到的文件当空。 */
export function loadSisterInterests({ biliFile, selfFile, extraFiles = [], maxLines = 300 } = {}) {
  let lines = [];
  let selfText = '';
  const extra = [];

  try { lines = fs.readFileSync(biliFile, 'utf8').split('\n').filter(Boolean).slice(-maxLines); } catch { /* 没有记录 */ }
  try { selfText = fs.readFileSync(selfFile, 'utf8'); } catch { /* 还没写 */ }

  for (const f of extraFiles) {
    try {
      for (const raw of fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).slice(-100)) {
        try { const j = JSON.parse(raw); extra.push(`${j.title || ''} ${j.source || ''}`); } catch { /* 坏行 */ }
      }
    } catch { /* 没有就算了 */ }
  }

  return sisterInterestsFrom({ lines, selfText, extra });
}

export const HORMONE_REFRESH = Object.freeze({ weatherMs: 30 * 60e3, interestsMs: HOUR, moodMs: 5 * 60e3 });

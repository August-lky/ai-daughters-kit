// 3D 家：声音（2026-11-06 老大：「在 3D 场景的家里添加海浪声、海鸥叫声、事件时对应的声音、雨声、蝉鸣、游轮汽笛声」）。
// 全部用 Web Audio 现合成，不下载、不放音频文件。「此刻该有什么声、多响」由 logic.js 的 soundscape 算（底下是 ambient.js，跟她们耳朵听到的同一份），这里只管发声。
// 浏览器要求先点一下才能出声，所以默认关着，点「声音」才开；开过的下次在页面上点一下就接着响。页面藏到后台时停。
const FADE = 1.2; // 底噪换音量的时间（秒）
const lerp = (a, b, k) => a + (b - a) * k;

/** 下一次响在多少秒后：every 上下浮动三成，听着不像定时器。 */
export const nextCue = (every, rand = Math.random()) => every * (0.7 + 0.6 * rand);
/** muffle 0 外面、1 屋里闷一层、2 看鱼间水下 → 总闷音的截止频率（响度已经按地点算过，这里只管闷不闷）。 */
export const muffleOf = (level) => [{ cutoff: 16_000 }, { cutoff: 1100 }, { cutoff: 380 }][level] ?? { cutoff: 16_000 };
const GULL_FULL = 0.4, BIRD_FULL = 0.25; // 海鸥、鸟这么响算满音量

function noiseBuffer(ctx, seconds = 4) {
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate), d = buf.getChannelData(0);
  let last = 0;

  for (let i = 0; i < d.length; i++) { last = last * 0.86 + (Math.random() * 2 - 1) * 0.14; d[i] = last * 2.6; } // 偏低频的噪声，比白噪声软

  return buf;
}

export function createSound({ AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext, doc = globalThis.document } = {}) {
  let ctx = null, master = null, muffle = null, analyser = null, noise = null, layers = null, timer = 0;
  let scape = null, gullAt = 0, birdAt = 0, loud = 1; // loud：这一声按地点的响度
  const cues = new Map(); // 事件 key → 下次响的时刻（ctx 秒）

  /** 一路一直响的噪声：过滤器 + 音量，音量由 setLayer 慢慢推。 */
  function bed(type, freq, q = 0.7) {
    const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true; src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const filter = ctx.createBiquadFilter(); filter.type = type; filter.frequency.value = freq; filter.Q.value = q;
    const gain = ctx.createGain(); gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(muffle); src.start();

    return { gain, filter };
  }

  const setLayer = (layer, v) => layer.gain.gain.setTargetAtTime(v, ctx.currentTime, FADE);

  /** 一次短音：噪声过一道滤波，按包络响一下。 */
  function burst({ at, type = 'bandpass', freq = 800, q = 1, peak = 0.3, attack = 0.02, hold = 0, release = 0.3, sweepTo = 0 }) {
    const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, at); f.Q.value = q;

    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, at + attack + hold + release);

    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, at);
    const top = peak * loud;

    g.gain.exponentialRampToValueAtTime(top, at + attack); g.gain.setValueAtTime(top, at + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + hold + release);
    src.connect(f).connect(g).connect(muffle); src.start(at, Math.random() * 3); src.stop(at + attack + hold + release + 0.05);
  }

  /** 一次音调：频率走 path（[相对秒, Hz]），按包络响一下。 */
  function tone({ at, wave = 'sine', path, peak = 0.2, attack = 0.02, release = 0.1, lowpass = 0 }) {
    const end = path.at(-1)[0], o = ctx.createOscillator(); o.type = wave;
    o.frequency.setValueAtTime(path[0][1], at);

    for (const [dt, hz] of path.slice(1)) o.frequency.exponentialRampToValueAtTime(hz, at + dt);

    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, at);
    const top = peak * loud;

    g.gain.exponentialRampToValueAtTime(top, at + attack); g.gain.setValueAtTime(top, at + Math.max(attack, end - release));
    g.gain.exponentialRampToValueAtTime(0.0001, at + end);
    let out = o;

    if (lowpass) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lowpass; out = o.connect(f); }

    out.connect(g).connect(muffle); o.start(at); o.stop(at + end + 0.05);
  }

  const voices = {
    horn({ pitch = 70, long = false }, at) { // 汽笛：两根差一点的低音拍出「呜——」，雾笛更长
      const len = long ? 5 : 2.6;

      for (const m of [1, 1.006, 2.01]) tone({ at, wave: 'sawtooth', path: [[0, pitch * m], [len, pitch * m * 0.985]], peak: m > 2 ? 0.05 : 0.13, attack: 0.35, release: 0.8, lowpass: 520 });
    },
    gull(_, at) { // 海鸥：一串往下滑的高音，一声比一声短
      const n = 2 + Math.floor(Math.random() * 3);

      for (let i = 0; i < n; i++) {
        const t0 = at + i * (0.26 + Math.random() * 0.1), top = 1650 + Math.random() * 450;
        tone({ at: t0, wave: 'triangle', path: [[0, top * 0.82], [0.05, top], [0.22 - i * 0.015, top * 0.62]], peak: 0.05, attack: 0.02, release: 0.08 });
      }
    },
    goose(_, at) { // 大雁：几声方波「嘎」
      for (let i = 0; i < 3; i++) tone({ at: at + i * 0.42 + Math.random() * 0.1, wave: 'square', path: [[0, 300], [0.1, 410], [0.24, 330]], peak: 0.035, release: 0.08, lowpass: 1300 });
    },
    chirp(_, at) { for (let i = 0; i < 4; i++) tone({ at: at + i * 0.16, path: [[0, 3100], [0.05, 4200], [0.09, 3300]], peak: 0.03, attack: 0.008, release: 0.04 }); },
    splash(_, at) { burst({ at, freq: 1500, q: 0.6, peak: 0.16, attack: 0.03, release: 0.55, sweepTo: 500 }); },
    crash(_, at) { burst({ at, type: 'lowpass', freq: 2200, peak: 0.34, attack: 0.5, hold: 0.25, release: 1.7, sweepTo: 420 }); },
    thunder(_, at) { // 雷：一声脆响，后面长长地滚过去
      burst({ at, type: 'lowpass', freq: 1700, peak: 0.3, attack: 0.01, release: 0.5, sweepTo: 300 });
      burst({ at: at + 0.25, type: 'lowpass', freq: 240, peak: 0.55, attack: 0.3, hold: 0.8, release: 3.2, sweepTo: 60 });
    }
  };

  /** 蝉：一段高频嘶嘶，25 下/秒地抖，叫一阵歇一阵。 */
  function cicadaPhrase(at, level) {
    const len = 4 + Math.random() * 4, src = ctx.createBufferSource(); src.buffer = noise; src.loop = true; src.playbackRate.value = 2.4;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 4700 + Math.random() * 500; f.Q.value = 7;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(level, at + 0.9);
    g.gain.setValueAtTime(level, at + len - 1); g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    const trem = ctx.createGain(); trem.gain.value = 0.55;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 25; const depth = ctx.createGain(); depth.gain.value = 0.45;
    lfo.connect(depth).connect(trem.gain);
    src.connect(f).connect(trem).connect(g).connect(muffle);
    src.start(at); lfo.start(at); src.stop(at + len + 0.05); lfo.stop(at + len + 0.05);

    return len;
  }

  function build() {
    ctx = new AudioCtx();
    noise = noiseBuffer(ctx);
    master = ctx.createGain(); master.gain.value = 0.8;
    muffle = ctx.createBiquadFilter(); muffle.type = 'lowpass'; muffle.frequency.value = 16_000;
    analyser = ctx.createAnalyser(); analyser.fftSize = 1024;
    muffle.connect(master); master.connect(analyser); analyser.connect(ctx.destination);
    layers = {
      waveLow: bed('lowpass', 340), waveHigh: bed('bandpass', 1100, 0.5), wind: bed('bandpass', 620, 1.4), rain: bed('highpass', 2300), engine: bed('lowpass', 70)
    };
  }

  function pushBeds(now) {
    const swell = 0.5 + 0.5 * Math.sin(now * 0.55) * Math.sin(now * 0.13 + 1); // 一阵一阵的浪
    setLayer(layers.waveLow, scape.waves * lerp(0.28, 0.62, swell));
    setLayer(layers.waveHigh, scape.waves * lerp(0.02, 0.13, swell * swell));
    setLayer(layers.wind, scape.wind * (0.1 + 0.08 * Math.sin(now * 0.31)));
    layers.wind.filter.frequency.setTargetAtTime(520 + 260 * Math.sin(now * 0.17), now, 2);
    setLayer(layers.rain, scape.rain * 0.16);
    setLayer(layers.engine, scape.engine * 0.5);
  }

  function cueEvents(now) {
    const keep = new Set(['cicada']);
    for (const ev of scape.events) {
      keep.add(ev.key);
      if (!cues.has(ev.key)) cues.set(ev.key, now + Math.min(4, ev.every * 0.2)); // 刚发生就快点响，别等一整轮
      if (now >= cues.get(ev.key)) { loud = ev.level ?? 1; voices[ev.kind]?.(ev, now + 0.05); loud = 1; cues.set(ev.key, now + nextCue(ev.every)); }
    }
    for (const k of cues.keys()) if (!keep.has(k)) cues.delete(k);
  }

  function cueAmbient(now) {
    if (scape.gulls > 0 && now >= gullAt) {
      loud = Math.min(1, scape.gulls / GULL_FULL);

      if (gullAt) voices.gull(null, now + 0.05); // 第一轮只定时间，开声音那一刻不叫

      loud = 1;
      gullAt = now + nextCue(30 / Math.max(0.4, scape.gulls));
    }

    if (scape.birds > 0 && now >= birdAt) {
      loud = Math.min(1, scape.birds / BIRD_FULL);

      if (birdAt) voices.chirp(null, now + 0.05);

      loud = 1;
      birdAt = now + nextCue(9);
    }

    if (scape.cicada > 0 && now >= (cues.get('cicada') ?? 0)) cues.set('cicada', now + cicadaPhrase(now + 0.05, scape.cicada * 0.09) + 2 + Math.random() * 5);
  }

  /** 每秒走一次：把底噪推到位，到点的事件响一声。 */
  function step() {
    if (!ctx || ctx.state !== 'running' || !scape) return;
    pushBeds(ctx.currentTime); cueEvents(ctx.currentTime); cueAmbient(ctx.currentTime);
  }

  function apply() {
    if (!ctx || !scape) return;

    const m = muffleOf(scape.muffle);
    muffle.frequency.setTargetAtTime(m.cutoff, ctx.currentTime, 0.25);
  }

  const onVisible = () => {
    if (!ctx) return;
    if (doc?.hidden) ctx.suspend();
    else if (api.on) ctx.resume();
  };

  doc?.addEventListener?.('visibilitychange', onVisible);

  const api = {
    on: false,
    /** 打开：要在用户点击里调，浏览器才放声。 */
    async enable() {
      if (!ctx) build();

      api.on = true;
      await ctx.resume();
      apply(); step();
      clearInterval(timer); timer = setInterval(step, 1000);
    },
    async disable() { api.on = false; clearInterval(timer);

 if (ctx) await ctx.suspend(); },
    update(next) { scape = next; apply();

 if (api.on) step(); },
    /** 老爹回家、出门：门响一声（真发生了才调）。 */
    door() {
      if (!ctx || !api.on) return;

      const at = ctx.currentTime + 0.05;
      tone({ at, wave: 'sawtooth', path: [[0, 170], [0.45, 250], [0.7, 205]], peak: 0.025, attack: 0.12, release: 0.2, lowpass: 900 }); // 门轴吱呀
      burst({ at: at + 0.72, type: 'lowpass', freq: 240, peak: 0.42, attack: 0.008, release: 0.22 }); // 关上那一下
    },
    /** 看现在有没有在响（开发和测试用）。 */
    level() {
      if (!analyser) return 0;

      const d = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(d);

      return Math.sqrt(d.reduce((a, v) => a + v * v, 0) / d.length);
    },
    get state() { return { on: api.on, ctx: ctx?.state ?? 'none', scape }; },
    voices
  };

  return api;
}

// 画画（2026-10-30 老大：「画一个我看看你眼里现在的黄昏」，小鲸鱼说「我没画笔」；以前那幅是她自己在电脑浏览器里摁 canvas
// 画的，要开页面、写一大段脚本、截图、再找图发，没有一件是顺手的，工具集里也没写，她就以为自己没有画笔了）。
// 现在做成一个正经的工具，两个人同名同参数：draw_picture。她们写一段 SVG（或带 canvas 的一小段 HTML），
// 这里在本机用 Edge 的无头模式把它画成 PNG，存一份进脑子（作品/画/），需要时发到当前会话，或者只存不发、把图给她自己看。
//
// 跟抖音专用 Edge（调试端口 9227 那个）完全隔开：
//   · 每次都是新的、独立的临时 user-data-dir，不开任何调试端口（不用 --remote-debugging-port / -pipe），不连、不复用、不关别人的 Edge；
//   · 只会结束「自己这一趟启动的那个进程」，以及命令行里带这一趟随机目录名的残留（见 sweepLeftovers）；
//   · 页面里不让联网（内容安全策略 default-src 'none'），只能用画出来的东西和系统自带字体。
// 纯函数 + 可注入的 spawn / kill，测试里不会碰任何真进程（见 scripts/test-draw.mjs）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { shrinkImage } from './image-shrink.js';

export const DRAW_LIMITS = Object.freeze({
  minSide: 64,
  maxSide: 2400,
  maxPixels: 4_000_000,
  defaultWidth: 1024,
  defaultHeight: 768,
  maxSourceBytes: 300 * 1024, // svg / html 代码最长
  timeoutMs: 15_000, // 画一张最多等多久
  sendMaxBytes: 700 * 1024, // 发出去的图最大（桥接请求体上限 1MB，base64 还要涨三成）
  perHour: 40 // 一小时最多画几张（防止停不下来地刷）
});

/** 给她看的话：家常话，告诉她下一步怎么办。 */
export class DrawError extends Error {
  constructor(message, reason = '') {
    super(message);
    this.name = 'DrawError';
    this.reason = reason; // 给日志和测试看的细分原因，不给她看
  }
}

const EDGE_CANDIDATES = (env) => [
  path.join(env['ProgramFiles(x86)'] || String.raw`C:\Program Files (x86)`, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  path.join(env.ProgramFiles || String.raw`C:\Program Files`, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  path.join(env.LOCALAPPDATA || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
];

/** 找本机的 Edge。configured 是 config.json 里 draw.edgePath（可不填）。找不到返回 ''。 */
export function findEdge({ env = process.env, exists = fs.existsSync, configured = '' } = {}) {
  for (const p of [configured, ...EDGE_CANDIDATES(env)]) {
    if (p && exists(p)) return p;
  }

  return '';
}

const clampSide = (n, fallback) => {
  const v = Math.round(Number(n));

  if (!Number.isFinite(v) || v <= 0) return fallback;

  return Math.min(DRAW_LIMITS.maxSide, Math.max(DRAW_LIMITS.minSide, v));
};

/** 从 SVG 自己写的 viewBox / width / height 猜画布尺寸；猜不出返回 null。 */
export function sizeFromSvg(svg) {
  const tag = /<svg\b[^>]*>/i.exec(String(svg || ''))?.[0] || '';
  const vb = /\bviewBox\s*=\s*["']\s*(-?[\d.]+)[\s,]+(-?[\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(tag);

  if (vb && Number(vb[3]) > 0 && Number(vb[4]) > 0) return { width: Number(vb[3]), height: Number(vb[4]) };

  const w = /\bwidth\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i.exec(tag);
  const h = /\bheight\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i.exec(tag);

  if (w && h && Number(w[1]) > 0 && Number(h[1]) > 0) return { width: Number(w[1]), height: Number(h[1]) };

  return null;
}

/**
 * 定画布大小：她给了 width / height 就用（夹在范围里）；SVG 自己有比例就按它的比例（宽取 1024 左右）；都没有 1024×768。
 * 总像素超过上限时等比缩小。
 */
export function resolveSize({ width, height, svg } = {}) {
  let w = Number(width) > 0 ? clampSide(width, 0) : 0;
  let h = Number(height) > 0 ? clampSide(height, 0) : 0;

  if (!w || !h) {
    const guess = svg ? sizeFromSvg(svg) : null;

    if (guess) {
      const ratio = guess.height / guess.width;

      if (w) h = clampSide(w * ratio, DRAW_LIMITS.defaultHeight);
      else if (h) w = clampSide(h / ratio, DRAW_LIMITS.defaultWidth);
      else {
        w = guess.width >= DRAW_LIMITS.minSide && guess.width <= DRAW_LIMITS.maxSide ? clampSide(guess.width, DRAW_LIMITS.defaultWidth) : DRAW_LIMITS.defaultWidth;
        h = clampSide(w * ratio, DRAW_LIMITS.defaultHeight);
      }
    }
  }

  w ||= DRAW_LIMITS.defaultWidth;
  h ||= DRAW_LIMITS.defaultHeight;

  if (w * h > DRAW_LIMITS.maxPixels) {
    const k = Math.sqrt(DRAW_LIMITS.maxPixels / (w * h));
    w = clampSide(w * k, w);
    h = clampSide(h * k, h);
  }

  return { width: w, height: h };
}

/** 背景色只收安全的写法（颜色名、#十六进制、rgb()/hsl()、transparent），别的一律当白色。 */
export function safeBackground(bg) {
  const s = String(bg ?? '').trim();

  if (!s) return '#ffffff';
  if (/^#[0-9a-f]{3,8}$/i.test(s)) return s;
  if (/^[a-z]{3,20}$/i.test(s)) return s;
  if (/^(rgb|rgba|hsl|hsla)\([\d.%,\s/-]+\)$/i.test(s)) return s;

  return '#ffffff';
}

/** 检查她给的源码，返回 { kind, source }；不对就抛 DrawError（话是给她看的）。 */
export function checkSource({ svg, html } = {}) {
  const s = typeof svg === 'string' ? svg.trim() : '';
  const h = typeof html === 'string' ? html.trim() : '';

  if (!s && !h) throw new DrawError('要画什么得给我：svg 里写一段 SVG（带 <svg ...> 标签），或者 html 里写一小段带 canvas 的网页，两个填一个就行。', 'empty');
  if (s && h) throw new DrawError('svg 和 html 只填一个就好：画图形用 svg，要写脚本一点点画（canvas）用 html。', 'both');

  const source = s || h;

  if (Buffer.byteLength(source, 'utf8') > DRAW_LIMITS.maxSourceBytes) {
    throw new DrawError(`代码太长了（超过 ${Math.round(DRAW_LIMITS.maxSourceBytes / 1024)} KB）。可以把图画简单一点，重复的部分用循环或 <use> 来画。`, 'too-long');
  }

  if (s && !/<svg[\s/>]/i.test(s)) {
    throw new DrawError('svg 里需要有 <svg ...> 标签（比如 <svg viewBox="0 0 800 600" xmlns="http://www.w3.org/2000/svg">…</svg>）。要用 canvas 一笔一笔画的话，把代码放进 html 参数。', 'no-svg-tag');
  }

  return { kind: s ? 'svg' : 'html', source };
}

// 页面里不许联网：只能用 data: / blob: 图片、行内样式和脚本。
const CSP = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; media-src data: blob:";

// 2026-11-06 老大批的三支笔（public/vendor/draw/，都是 MIT，来历见那里的 README）：每张画都原样内联进页面，在页面里是全局变量。
// rough.js 本身就是 var rough=…；另外两个是 CommonJS 写法，套一层 module / exports 再挂到 window 上。
const VENDOR_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'vendor', 'draw');
export const DRAW_PENS = Object.freeze([
  { file: 'rough.js', globals: ['rough'] },
  { file: 'perfect-freehand.cjs.js', globals: ['getStroke', 'getStrokePoints', 'getStrokeOutlinePoints'], cjs: true },
  { file: 'simplex-noise.cjs.js', globals: ['createNoise2D', 'createNoise3D', 'createNoise4D'], cjs: true }
]);
let vendorCache = null;

/** 三支笔拼成一段 <script>（读一次就缓存）；文件缺了就少那一支，画照样能画。 */
export function vendorScripts({ dir = VENDOR_DIR, read = (f) => fs.readFileSync(f, 'utf8') } = {}) {
  if (vendorCache && dir === VENDOR_DIR) return vendorCache;
  const parts = [];
  for (const pen of DRAW_PENS) {
    let code = '';
    try { code = read(path.join(dir, pen.file)); } catch { continue; }
    code = code.replace(/^\/\/# sourceMappingURL=.*$/m, '').replaceAll('</script', '<\\/script');
    parts.push(pen.cjs
      ? `(function(){var module={exports:{}},exports=module.exports;\n${code}\n;${pen.globals.map((g) => `window.${g}=module.exports.${g};`).join('')}})();`
      : code);
  }
  const out = parts.length > 0 ? `<script>${parts.join('\n')}</script>` : '';
  if (dir === VENDOR_DIR) vendorCache = out;
  return out;
}

/** 拼出要交给 Edge 的整页 HTML。 */
export function buildDocument({ kind, source, width, height, background = '#ffffff', pens = vendorScripts() }) {
  const bg = safeBackground(background);
  const style = `html,body{margin:0;padding:0;width:${width}px;height:${height}px;overflow:hidden;background:${bg}}${
     kind === 'svg' ? `body>svg{display:block;width:${width}px;height:${height}px}` : ''}`;
  const head = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><style>${style}</style>${pens}`;

  if (kind === 'svg') return `${head}<body>${source.replace(/^<\?xml[^>]*\?>/i, '')}</body>`;

  // html：去掉她自己写的 doctype（我们已经放了一个在最前面，不然会掉进怪异模式）
  return head + source.replace(/^\uFEFF/, '').replace(/^<!doctype[^>]*>/i, '');
}

/** PNG 的宽高（读文件头）；不是 PNG 返回 null。 */
export function pngSize(buf) {
  if (!buf || buf.length < 24 || buf.readUInt32BE(0) !== 0x89_50_4e_47) return null;

  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/** 页面脚本的报错（Edge 的控制台日志里挑出来，最多 3 条）。 */
export function consoleErrorsFrom(stderrText) {
  const out = [];

  for (const m of String(stderrText || '').matchAll(/CONSOLE[:\d]*\]\s+"((?:Uncaught|[A-Za-z]*Error)[^"]{0,200})"/g)) {
    const line = m[1].replaceAll(/\s+/g, ' ').trim();

    if (line && !out.includes(line)) out.push(line);
    if (out.length >= 3) break;
  }

  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 只清理命令行里带这一趟随机目录名的 Edge 残留（别的 Edge 一概不碰）。 */
export function sweepLeftovers(marker, { execFileImpl = execFile, timeoutMs = 8000 } = {}) {
  return new Promise((resolve) => {
    // 目录名是我们自己生成的 qqbridge-draw-十六进制，长度不够就不动手，宁可留着残留也不误伤。
    if (!/^qqbridge-draw-[0-9a-f]{12,}$/.test(String(marker))) return resolve(false);

    const script = `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${marker}') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;

    try {
      execFileImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: timeoutMs }, () => resolve(true));
    } catch { resolve(false); }
  });
}

function killTree(pid, { execFileImpl = execFile } = {}) {
  return new Promise((resolve) => {
    if (!Number.isInteger(pid) || pid <= 0) return resolve(false);

    try { execFileImpl('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 8000 }, () => resolve(true)); } catch { resolve(false); }
  });
}

async function removeDir(dir) {
  for (let i = 0; i < 4; i += 1) {
    try { fs.rmSync(dir, { recursive: true, force: true });

 return; } catch { await sleep(300); }
  }
}

// 一次只画一张（Edge 启动有点重，叠起来没必要）；排队的等前一张画完。
let renderChain = Promise.resolve();

/**
 * 在本机把 SVG / HTML 画成 PNG。返回 { png, width, height, ms, scriptErrors }。
 * 出错一律抛 DrawError，message 是给她看的家常话。
 * 可注入：spawnImpl（假 Edge）、killImpl（假结束进程）、sweepImpl（假清残留）、tmpRoot。
 */
export function renderPicture(opts = {}) {
  const run = renderChain.then(() => renderOnce(opts));
  renderChain = run.catch(() => {});

  return run;
}

async function renderOnce({
  svg, html, width, height, background, edgePath = '', timeoutMs = DRAW_LIMITS.timeoutMs,
  spawnImpl = spawn, killImpl = killTree, sweepImpl = sweepLeftovers, tmpRoot = os.tmpdir(), env = process.env, exists = fs.existsSync
} = {}) {
  const { kind, source } = checkSource({ svg, html });
  const size = resolveSize({ width, height, svg: kind === 'svg' ? source : '' });
  const edge = findEdge({ env, exists, configured: edgePath });

  if (!edge) throw new DrawError('这台电脑上找不到 Edge 浏览器，画不了图。可以先用文字把画面讲给老大听，或者告诉老大一声让她帮忙看看。', 'no-edge');

  const marker = `qqbridge-draw-${crypto.randomBytes(8).toString('hex')}`;
  const dir = path.join(tmpRoot, marker);
  const started = Date.now();
  let child = null;
  let clean = false; // 正常退出且画出了图：不用再清残留（省掉一次 PowerShell）

  try {
    fs.mkdirSync(path.join(dir, 'profile'), { recursive: true });
    const inFile = path.join(dir, 'in.html');
    const outFile = path.join(dir, 'out.png');
    fs.writeFileSync(inFile, buildDocument({ kind, source, ...size, background }), 'utf8');
    const args = [
      '--headless', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      '--run-all-compositor-stages-before-draw', '--virtual-time-budget=500',
      '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
      '--disable-background-networking', '--disable-component-update', '--disable-breakpad',
      '--enable-logging=stderr', '--v=0',
      `--user-data-dir=${path.join(dir, 'profile')}`,
      `--window-size=${size.width},${size.height}`,
      `--screenshot=${outFile}`,
      pathToFileURL(inFile).href
    ];
    let stderr = '';
    const outcome = await new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };

      const timer = setTimeout(() => finish({ timeout: true }), timeoutMs);

      try {
        child = spawnImpl(edge, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      } catch (error) { return finish({ spawnError: error }); }

      child.stderr?.on?.('data', (d) => { if (stderr.length < 200_000) stderr += String(d); });
      child.on?.('error', (e) => finish({ spawnError: e }));
      // 'close' 在日志管道读完之后才来；只有 'exit' 先到时再多等一小会儿，让脚本报错的日志也收进来
      child.on?.('close', (code) => finish({ code }));
      child.on?.('exit', (code) => setTimeout(() => finish({ code }), 400));
    });

    if (outcome.timeout || outcome.spawnError) {
      // 超时：画是画出来了、只是进程没退的情况也算成功（文件在、PNG 头对）
      const maybe = fs.existsSync(outFile) ? fs.readFileSync(outFile) : null;

      if (outcome.timeout && maybe && pngSize(maybe)) {
        return { png: maybe, ...pngSize(maybe), ms: Date.now() - started, scriptErrors: consoleErrorsFrom(stderr) };
      }

      if (outcome.spawnError) throw new DrawError('Edge 没能启动，这一张没画出来。可以过一会儿再试一次。', 'spawn-failed');

      throw new DrawError(`画了超过 ${Math.round(timeoutMs / 1000)} 秒还没好，多半是脚本里有个停不下来的循环，或者画得太复杂。可以画简单一点、或者少放点东西再试。`, 'timeout');
    }

    if (!fs.existsSync(outFile)) {
      const errs = consoleErrorsFrom(stderr);
      throw new DrawError(`这一张没画出来（Edge 退出了但没有留下图）${errs.length > 0 ? `；页面里的脚本报了错：${errs.join('；')}` : ''}。可以检查一下代码，再试一次。`, 'no-output');
    }

    clean = outcome.code === 0;
    const png = fs.readFileSync(outFile);
    const got = pngSize(png);

    if (!got) throw new DrawError('画出来的东西不是一张完整的图，可以再试一次。', 'bad-png');

    return { png, width: got.width, height: got.height, ms: Date.now() - started, scriptErrors: consoleErrorsFrom(stderr), requested: size };
  } finally {
    // 不管成败：先结束自己启动的那个进程，再清这一趟留下的残留，最后删临时目录
    if (child?.pid && child.exitCode == null) await killImpl(child.pid)?.catch?.(() => {});
    if (!clean) await sweepImpl(marker)?.catch?.(() => {});

    await removeDir(dir);
  }
}

// ── 存进脑子 ─────────────────────────────────────────────────────────────

/** 北京时间（校正过时钟偏差）：{ day: '2026-10-30', hm: '16:12' }。 */
export function bjNow(skewMs = 0, nowMs = Date.now()) {
  const d = new Date(nowMs - (Number.isFinite(skewMs) ? skewMs : 0) + 8 * 3600e3);
  const iso = d.toISOString();

  return { day: iso.slice(0, 10), hm: iso.slice(11, 16) };
}

/** 标题 → 能当文件名的短名字（中文、字母、数字、空格和 -_，最多 24 个字）；空了就叫「无题」。 */
export function safeTitle(title, fallback = '') {
  const t = String(title || fallback || '')
    .replaceAll(/[\\/:*?"<>|\u0000-\u001F]/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 24)
    .trim();

  return t || '无题';
}

/**
 * 作品/画/ 里下一个没被占用的文件名：<日期>-<标题>.png，重名加 -2、-3。
 * 上色时（2026-11-06）label 是「草稿」：<日期>-<标题>-草稿.png，同一个编号的「-成品」也空着才用，好让一对草稿 / 成品编号一样。
 */
export function nextPicturePath(dir, day, title, exists = fs.existsSync, { label = '', ext = '.png', pairLabel = '' } = {}) {
  const tail = label ? `-${label}` : '';

  for (let i = 1; i < 200; i += 1) {
    const stem = `${day}-${title}${i === 1 ? '' : `-${i}`}`;
    const f = path.join(dir, `${stem}${tail}${ext}`);

    if (!exists(f) && !(pairLabel && ['.png', '.jpg', '.webp'].some((e) => exists(path.join(dir, `${stem}-${pairLabel}${e}`))))) return f;
  }

  return path.join(dir, `${day}-${title}-${Date.now()}${tail}${ext}`);
}

/**
 * 画好的图存一份进脑子：<作品>/画/<日期>-<标题>.png，再在 <作品>/画/画册.md 里记一行说明。
 * 返回 { file, rel }（rel 是相对脑子的路径，给她看）。存不下不影响发图，调用方自己决定怎么说。
 * 上色（2026-11-06）：草稿 label='草稿'，成品 label='成品'、ext 按图的格式、file 直接给（跟草稿同一个编号）；画册那行带【tag】。
 */
export function savePicture({ worksDir, png, title, caption = '', width, height, skewMs = 0, nowMs = Date.now(), brainDir = '', label = '', ext = '.png', tag = '', file: fixedFile = '' }) {
  const { day, hm } = bjNow(skewMs, nowMs);
  const dir = path.join(worksDir, '画');
  fs.mkdirSync(dir, { recursive: true });
  const name = safeTitle(title, caption);
  const file = fixedFile && !fs.existsSync(fixedFile) ? fixedFile : nextPicturePath(dir, day, name, fs.existsSync, { label, ext, pairLabel: label === '草稿' ? '成品' : '' });
  fs.writeFileSync(file, png);
  const album = path.join(dir, '画册.md');
  const line = `- ${day} ${hm} 《${name}》 ${tag ? `【${tag}】 ` : ''}${path.basename(file)}（${width}×${height}）${caption ? ` —— ${String(caption).replaceAll(/\s+/g, ' ').trim().slice(0, 200)}` : ''}\n`;

  if (!fs.existsSync(album)) fs.writeFileSync(album, '# 我画的画\n\n每画一张记一行：日期 时间 《名字》 文件名 —— 一句说明。\n\n', 'utf8');

  fs.appendFileSync(album, line, 'utf8');
  const base = brainDir || path.dirname(worksDir);

  return { file, rel: path.relative(base, file).split(path.sep).join('/') };
}

// ── 画得太勤时拦一下 ─────────────────────────────────────────────────────

/** 一小时最多 perHour 张的计数器（进程内）。take() 返回 { ok, waitMin }。 */
export function createDrawLimiter({ perHour = DRAW_LIMITS.perHour, now = () => Date.now() } = {}) {
  const stamps = [];

  return {
    take() {
      const t = now();

      while (stamps.length > 0 && t - stamps[0] > 3600e3) stamps.shift();

      if (stamps.length >= perHour) return { ok: false, waitMin: Math.max(1, Math.ceil((3600e3 - (t - stamps[0])) / 60e3)) };

      stamps.push(t);

      return { ok: true, waitMin: 0 };
    }
  };
}

// ── 两个人共用的工具说明（同名同参数）─────────────────────────────────────────

export const DRAW_TOOL = Object.freeze({
  name: 'draw_picture',
  description:
    '画一幅画。可以自己写一段 SVG（用 svg 参数：<svg viewBox="0 0 800 600" xmlns="http://www.w3.org/2000/svg">…</svg>，画色块、渐变、圆、路径、文字都行），'
    + '或者写一小段带 <canvas> 的网页（用 html 参数，一笔一笔用脚本画）。两个填一个。电脑上画好变成 PNG 图片，自动存进你脑子的「作品/画」里，'
    + '默认也发到当前会话；只想自己先看看（不发出去）就把 send 设成 false，画好的图会直接给你看，满意了再调一次、file 填那张的文件名，就能把它发出去（不用重画）。'
    + '画的时候不能联网（用不了网上的图片和字体），中文字用系统自带字体就行。画布默认 1024×768，也可以用 width / height 改（64 到 2400）。'
    + '页面里还备好了三支笔，脚本里直接用：rough（手绘那种毛糙的线和填充，像铅笔蜡笔）、getStroke（有粗细变化的笔刷线）、createNoise2D（噪声，画云、水波、纸纹）；'
    + '用法、叠层、渐变、纸纹滤镜都写在工具集的「画画小手册」里。'
    + '想画一幅正经的画：先照旧画一张草稿（定好构图、画什么、什么颜色），再填 paint：style 写画法，想画什么风格就写什么，没有固定的（素描、速写、彩铅、油画、厚涂、版画、蜡笔、水墨、漫画、水彩……也可以自己写），note 写想要的感觉。'
    + '电脑会照着你的草稿，按这个画法把笔触、光影、质感画出来，构图和颜色都跟着你的草稿走（素描、速写这种黑白的画法只照草稿的明暗）。草稿和成品都存进画册；默认发成品，想发草稿就把 paint 的 pick 设成 draft。'
    + '上色每天能上几张有上限（会告诉你还剩几张）；上不成色会说原因，草稿照样存好、照样能发。'
    + 'title 是这幅画的名字（存文件用），caption 是一句说明（只记在你的画册里，不会自动发出去，想说什么另外发消息）。'
    + '一张最多等 15 秒（上色另算，要多等一会儿），画不出来会告诉你原因。',
  parameters: {
    svg: 'SVG 代码（要有 <svg …> 标签）。与 html 二选一',
    html: '一小段网页代码，可以带 <canvas> 和脚本。与 svg 二选一',
    title: '画的名字，用来存文件（最多 24 个字，可不填）',
    caption: '一句说明，记进画册（可不填；不会发出去）',
    width: '画布宽，64 到 2400，默认 1024（SVG 自带比例时按它的比例）',
    height: '画布高，64 到 2400，默认 768',
    background: '背景色，默认白色，比如 "#101030" 或 "black"',
    send: '要不要发到当前会话，默认 true；false = 只存不发，把图给你自己看',
    paint: '上色（可选）：把这张当草稿，照你写的画法画成一幅完整的画。style 必填，note、pick 可不填',
    file: '不画新的，把「作品/画」里已经画好的那张发出去：填文件名，比如「2026-11-06-黄昏-成品.jpg」（填了就不用写 svg / html，也不占上色的张数）'
  },
  paintFields: {
    style: '画法，什么风格都行：素描、速写、彩铅、油画、厚涂、版画、蜡笔、水墨、漫画、水彩……也可以自己写（最多 30 个字）',
    note: '想要的感觉，比如「傍晚的光暖一点，海面有点雾」（可不填）',
    pick: '默认发哪张：painted = 成品（默认），draft = 草稿'
  }
});

const kbOf = (n) => Math.round(n / 1024);

/** 发出去之前：太大就缩小。缩不动返回 null。 */
async function fitForSend(buffer, mime, shrink) {
  if (buffer.length <= DRAW_LIMITS.sendMaxBytes) return { buffer, mime, shrunk: false };

  const small = await shrink(buffer, { maxBytes: DRAW_LIMITS.sendMaxBytes - 50 * 1024, maxSide: 1600, quality: 4 }).catch(() => null);

  return small?.buffer && small.buffer.length <= DRAW_LIMITS.sendMaxBytes ? { buffer: small.buffer, mime: small.mimeType || 'image/jpeg', shrunk: true } : null;
}

const IMAGE_MIME = (buf) => (buf[0] === 0x89 ? 'image/png' : buf[0] === 0xff ? 'image/jpeg' : buf.subarray(0, 4).toString() === 'RIFF' ? 'image/webp' : '');

/** file：不画新的，把「作品/画」里已经画好的那张拿出来发（2026-11-06，send:false 先看过、或者上色没成想发草稿时用）。 */
export async function resendPicture({ worksDir, brainDir = '', file, shrink = shrinkImage, send = true }) {
  const want = String(file || '').trim();
  const base = path.basename(want);

  if (!base || base !== want || !/\.(png|jpe?g|webp)$/i.test(base)) throw new DrawError('file 只填「作品/画」里那张图的文件名（不带路径），比如「2026-11-06-黄昏-成品.jpg」。', 'bad-file');

  const dir = path.join(worksDir || '', '画');
  const f = path.join(dir, base);

  if (!worksDir || !fs.existsSync(f)) {
    let have = [];

    try { have = fs.readdirSync(dir).filter((n) => /\.(png|jpe?g|webp)$/i.test(n)).sort().slice(-6); } catch { /* 还没画过 */ }

    throw new DrawError(`「作品/画」里没有「${base}」。${have.length > 0 ? `最近的几张：${have.join('、')}` : '那里还没有画。'}`, 'no-file');
  }

  const buf = fs.readFileSync(f);
  const mime = IMAGE_MIME(buf);

  if (!mime) throw new DrawError(`「${base}」不是一张能发的图。`, 'bad-file');

  const fit = await fitForSend(buf, mime, shrink);

  if (!fit && send !== false) throw new DrawError(`「${base}」有 ${kbOf(buf.length)} KB，太大发不出去。`, 'too-big');

  const { imageSize } = await import('./photo-album.js');
  const px = imageSize(buf);
  const out = fit || { buffer: buf, mime, shrunk: false };
  const saved = { file: f, rel: path.relative(brainDir || path.dirname(worksDir), f).split(path.sep).join('/') };

  return { ok: true, resend: true, png: buf, width: px?.w || 0, height: px?.h || 0, ms: 0, saved, saveError: '', sendBuffer: out.buffer, sendMime: out.mime, shrunk: out.shrunk, scriptErrors: [], views: [{ label: '', buffer: out.buffer, mime: out.mime }], sentSaved: saved };
}

/**
 * 工具的主流程（两边的 MCP 都调它）：画 → 存 → 给出「要发的那份」。
 * 不发图、不碰会话，发图由调用方按各自的方式做。返回
 *   { ok: true, png, width, height, ms, saved: { file, rel } | null, saveError, sendBuffer, sendMime, shrunk, scriptErrors, views, sentSaved }
 * 或抛 DrawError。views 是 send:false 时给她看的图（上色时草稿、成品两张）。
 * 上色（args.paint，2026-11-06）：ctx 里要有 root、who（fish / sister）、paintCfg（config 的 draw.paint）；结果多一个 paint，
 * 上色没成时 hold = true（她想要的是成品，草稿先不替她发出去，告诉她怎么发草稿）。
 */
export async function makePicture(args = {}, ctx = {}) {
  const {
    worksDir, brainDir = '', skewMs = 0, limiter = null, edgePath = '', render = renderPicture, shrink = shrinkImage, save = savePicture, log = () => {},
    root = '', who = '', paintCfg = {}, paint: paintImpl = null, nowMs = Date.now()
  } = ctx;
  const { svg, html, title, caption, width, height, background, send = true, paint, file } = args;

  if (file) {
    if (svg || html) throw new DrawError('file 是把画好的那张再发一次，跟 svg / html 别一起填：要画新的就不填 file。', 'file-and-source');

    return resendPicture({ worksDir, brainDir, file, shrink, send });
  }

  checkSource({ svg, html }); // 先查源码，白白占一次额度没必要
  const style = paint ? String(paint.style ?? '').trim().slice(0, 30) : '';

  if (paint && !style) throw new DrawError('要上色的话，paint 里写一下 style（画法），比如「水彩」「油画」「厚涂」「铅笔」「版画」「蜡笔」，也可以自己写。', 'no-style');

  if (limiter) {
    const t = limiter.take();

    if (!t.ok) throw new DrawError(`这一小时已经画了不少了，歇一会儿吧，大约 ${t.waitMin} 分钟后再画。`, 'limit');
  }

  const r = await render({ svg, html, width, height, background, edgePath });

  if (paint) return paintAfterDraft({ r, style, paint, title, caption, send }, { worksDir, brainDir, skewMs, shrink, save, log, root, who, paintCfg, paintImpl, nowMs });

  let saved = null;
  let saveError = '';

  if (worksDir) {
    try { saved = save({ worksDir, brainDir, png: r.png, title, caption, width: r.width, height: r.height, skewMs }); } catch (error) { saveError = error?.message ?? String(error); log(`画存不进脑子：${saveError}`); }
  }

  let sendBuffer = r.png;
  let sendMime = 'image/png';
  let shrunk = false;

  if (r.png.length > DRAW_LIMITS.sendMaxBytes) {
    const small = await shrink(r.png, { maxBytes: DRAW_LIMITS.sendMaxBytes - 50 * 1024, maxSide: 1600, quality: 4 }).catch(() => null);

    if (small?.buffer && small.buffer.length <= DRAW_LIMITS.sendMaxBytes) { sendBuffer = small.buffer; sendMime = small.mimeType || 'image/jpeg'; shrunk = true; }
    else if (send !== false) throw new DrawError(`图有 ${Math.round(r.png.length / 1024)} KB，太大发不出去。可以把 width / height 改小一点，或者少画些细碎的东西再来；已经存进脑子里了。`, 'too-big');
  }

  return { ok: true, png: r.png, width: r.width, height: r.height, ms: r.ms, saved, saveError, sendBuffer, sendMime, shrunk, scriptErrors: r.scriptErrors || [], views: [{ label: '', buffer: sendBuffer, mime: sendMime }], sentSaved: saved };
}

/** 上色那一段：草稿存好 → 交给 Seedream → 成品存好（跟草稿同一个编号）→ 挑出要发的那张。上色没成不抛错，草稿照样在。 */
async function paintAfterDraft({ r, style, paint, title, caption, send }, { worksDir, brainDir, skewMs, shrink, save, log, root, who, paintCfg, paintImpl, nowMs }) {
  const saveOne = (o) => {
    if (!worksDir) return { saved: null, saveError: '' };

    try { return { saved: save({ worksDir, brainDir, title, caption, skewMs, nowMs, ...o }), saveError: '' }; } catch (error) {
      const m = error?.message ?? String(error);
      log(`画存不进脑子：${m}`);

      return { saved: null, saveError: m };
    }
  };
  const draft = saveOne({ png: r.png, width: r.width, height: r.height, label: '草稿', tag: '草稿' });
  let painted = null;
  let paintError = '';

  try {
    let impl = paintImpl;

    if (!impl) ({ paintPicture: impl } = await import('./draw-paint.js'));
    const p = await impl({ root, who, png: r.png, style, note: paint.note || '', title, caption, width: r.width, height: r.height, cfg: paintCfg, nowMs: nowMs - skewMs });
    const ext = p.mime === 'image/png' ? '.png' : p.mime === 'image/webp' ? '.webp' : '.jpg';
    const pairFile = draft.saved ? draft.saved.file.replace(/-草稿\.png$/, `-成品${ext}`) : '';
    painted = { ...p, ...saveOne({ png: p.buffer, width: p.width, height: p.height, label: '成品', ext, tag: `成品·${style}`, file: pairFile }) };
  } catch (error) {
    paintError = error instanceof DrawError ? error.message : `上色的时候出了点岔子（${String(error?.message ?? error).slice(0, 80)}），可以过一会儿再试。`;
    log(`上色没成（${error?.reason || 'other'}）：${paintError}`);
  }

  const wantDraft = paint.pick === 'draft';
  const pick = painted && !wantDraft ? 'painted' : 'draft';
  const hold = !painted && !wantDraft; // 她要的是成品、没上成色：草稿先不替她发出去
  const draftFit = await fitForSend(r.png, 'image/png', shrink);
  const paintedFit = painted ? await fitForSend(painted.buffer, painted.mime, shrink) : null;
  const chosen = pick === 'painted' ? paintedFit : draftFit;

  if (!chosen && send !== false && !hold) {
    throw new DrawError(`要发的那张有 ${kbOf(pick === 'painted' ? painted.buffer.length : r.png.length)} KB，太大发不出去。可以把 width / height 改小一点再来；${painted ? '草稿和成品' : '草稿'}都已经存进脑子里了。`, 'too-big');
  }

  const views = [{ label: '草稿', ...(draftFit || { buffer: r.png, mime: 'image/png', shrunk: false }) }];

  if (painted) views.push({ label: `成品（${style}）`, ...(paintedFit || { buffer: painted.buffer, mime: painted.mime, shrunk: false }) });

  const out = chosen || views[pick === 'painted' ? 1 : 0];

  return {
    ok: true, png: r.png, width: r.width, height: r.height, ms: r.ms, saved: draft.saved, saveError: draft.saveError,
    sendBuffer: out.buffer, sendMime: out.mime, shrunk: Boolean(chosen?.shrunk), scriptErrors: r.scriptErrors || [], views, hold,
    sentSaved: pick === 'painted' ? painted.saved : draft.saved,
    paint: {
      style, pick, wantDraft, error: paintError,
      painted: painted && { width: painted.width || 0, height: painted.height || 0, bytes: painted.buffer.length, mime: painted.mime, saved: painted.saved, saveError: painted.saveError, left: painted.left }
    }
  };
}

/** 画好之后给她看的那句话（两边一样）。sent：已经发出去了（写发到哪）。 */
export function pictureReport(res, { sent = '' } = {}) {
  if (res.resend) {
    const name = path.basename(res.saved.file);

    return `${sent ? `把「${name}」发到${sent}了` : `这是「${name}」`}（${res.width ? `${res.width}×${res.height}，` : ''}约 ${kbOf(res.png.length)} KB）。${res.shrunk ? '发出去的是缩小后的版本，脑子里存的是原图。' : ''}`;
  }

  if (res.paint) return paintReport(res, { sent });

  const kb = Math.round(res.png.length / 1024);
  const parts = [`画好了（${res.width}×${res.height}，约 ${kb} KB）`];

  if (sent) parts.push(`已发到${sent}`);
  if (res.saved) parts.push(`存进脑子了：${res.saved.rel}`);
  else if (res.saveError) parts.push('这回没能存进脑子（图本身是好的）');

  let text = `${parts.join('；')  }。`;

  if (res.shrunk) text += '发出去的是缩小后的版本，脑子里存的是原图。';
  if (res.scriptErrors?.length) text += `\n页面脚本报了错：${res.scriptErrors.join('；')}。画面可能画到一半停了，可以看一眼图，不对就改一下代码再画。`;

  return text;
}

function savedText(saved, saveError) {
  if (saved) return `，存在 ${saved.rel}`;

  return saveError ? '，这回没能存进脑子（图本身是好的）' : '';
}

const fileName = (s) => (s?.file ? path.basename(s.file) : '');

function paintReport(res, { sent = '' }) {
  const p = res.paint;
  let text = `草稿画好了（${res.width}×${res.height}，约 ${kbOf(res.png.length)} KB）${savedText(res.saved, res.saveError)}。`;

  if (p.painted) text += `\n照草稿用「${p.style}」上好色了（${p.painted.width ? `${p.painted.width}×${p.painted.height}，` : ''}约 ${kbOf(p.painted.bytes)} KB）${savedText(p.painted.saved, p.painted.saveError)}；今天还能上色 ${p.painted.left} 张。`;
  else text += `\n上色没成：${p.error}草稿照样存好了，也能发。`;

  if (sent) text += `\n已发到${sent}，发的是${p.pick === 'painted' ? '成品' : '草稿'}。`;
  if (res.shrunk) text += '发出去的是缩小后的版本，脑子里存的是原图。';
  if (res.scriptErrors?.length) text += `\n页面脚本报了错：${res.scriptErrors.join('；')}。草稿可能画到一半停了，可以看一眼，不对就改一下代码再画。`;

  return text;
}

/** send:false（或上色没成、先没发）时，告诉她下一步怎么发（两边一样）。 */
export function previewHint(res) {

  if (res.paint) {
    const draft = fileName(res.saved);
    const painted = fileName(res.paint.painted?.saved);
    const head = res.hold ? '这回先没发出去，上面是草稿。' : `这回没发出去，上面是草稿${painted ? '和成品' : ''}。`;

    if (!draft && !painted) return `${head}这回没存进脑子，想发的话得重新画一张。`;

    const files = [painted && `成品是「${painted}」`, draft && `草稿是「${draft}」`].filter(Boolean).join('，');

    return `${head}想发哪张就再调一次 draw_picture，file 填它的文件名（${files}），不用重画，也不占上色的张数。`;
  }

  if (res.resend) return '这回没发出去，上面就是那张；要发就再调一次，send 不用写。';

  if (fileName(res.saved)) return `这回没发出去，上面是画好的样子；满意了就再调一次 draw_picture，file 填「${fileName(res.saved)}」把它发出去（不用重画），不满意改改代码再画。`;

  return '这回没发出去，上面是画好的样子；满意了就再调一次 draw_picture（send 不用写）把它发出去，不满意改改代码再画。';
}

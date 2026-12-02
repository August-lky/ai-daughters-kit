// 3D 家开发用的小服务：public/ 的页面和模块读本地文件（改了刷新就看到，不用重启桥接），家的数据只读转给运行中的控制台。
// 只听 127.0.0.1、只认 GET（渲染拍照参考图的存盘除外），令牌读 state/console-token，不进页面。别的接口一律回「开发服务没有这个」。
//   node scripts/home3d-dev.mjs [端口，默认 3199]   然后打开 http://127.0.0.1:3199/home3d.html
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.argv[2]) || 3199;
const CONSOLE = process.env.CONSOLE_URL || 'http://127.0.0.1:3100';
const PROXIED = new Set(['/api/daughters/home', '/api/daughters/meta']);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png' };

/** ev=句子;句子：页面地址带上这个，就当这几件海上的事几分钟前刚发生（只改这一次回给页面的，不碰她们）。 */
function withTestEvents(body, ev) {
  const snap = JSON.parse(body);
  const texts = ev.split(';').filter(Boolean);
  snap.events = texts.map((text, i) => ({ at: snap.realNow - (texts.length - i) * 180e3, kind: 'test', text }));

  return JSON.stringify(snap);
}

async function proxy(res, pathname, searchParams) {
  const token = fs.readFileSync(path.join(ROOT, 'state', 'console-token'), 'utf8').trim();
  const r = await fetch(CONSOLE + pathname, { headers: { 'x-console-token': token } });
  const body = await r.text(), ev = searchParams.get('ev');
  res.writeHead(r.status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(ev && r.ok ? withTestEvents(body, ev) : body);
}

function serve(res, pathname) {
  const file = path.normalize(path.join(PUBLIC, decodeURIComponent(pathname)));

  if (!file.startsWith(PUBLIC + path.sep) || !TYPES[path.extname(file)] || !fs.existsSync(file)) { res.writeHead(404); res.end('没有这个文件');

 return; }

  res.writeHead(200, { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-store' });
  res.end(fs.readFileSync(file));
}

/** 拍照参考图存盘（public/home3d/photo-refs.js 用）：只收本页发来的 JPEG，只写 共享/家/参考图/<key>.jpg。 */
async function saveRef(req, res, key) {
  const here = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);

  if (!here.has(req.headers.origin) || !/^[\w-]{1,40}$/.test(key || '')) { res.writeHead(403); res.end();

 return; }
  const chunks = [];

  for await (const c of req) chunks.push(c);
  const m = /^data:image\/jpeg;base64,(.+)$/.exec(Buffer.concat(chunks).toString('latin1'));

  if (!m) { res.writeHead(400); res.end();

 return; }
  const dir = path.join(ROOT, '共享', '家', '参考图');

  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${key}.jpg`), Buffer.from(m[1], 'base64'));
  res.writeHead(200); res.end('ok');
}

http.createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1');

  try {
    if (req.method === 'POST' && pathname === '/__save-ref') { await saveRef(req, res, searchParams.get('key'));

 return; }

    if (req.method !== 'GET') { res.writeHead(405); res.end();

 return; }

    if (PROXIED.has(pathname)) { await proxy(res, pathname, searchParams);

 return; }

    if (pathname.startsWith('/api/')) { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: false, reason: '开发服务没有这个接口' }));

 return; }

    serve(res, pathname);
  } catch (error) { res.writeHead(502); res.end(String(error.message || error)); }
}).listen(PORT, '127.0.0.1', () => console.log(`http://127.0.0.1:${PORT}/home3d.html`));

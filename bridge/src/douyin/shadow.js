// 抖音新层的影子（方案第七节第 1 步）：她照常用插件刷；她每刷到一条，新层在自己的后台页签里打开同一条，
// 只读：作品信息、评论、（隔一阵）新眼睛看一遍。只往日志里记数字和对不对得上，不记任何人的评论原文、不给她看。
//
// 绝不做：点赞、评论、关注、私信；关 / 杀浏览器；碰别人的页签。私信在用时让开。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DouyinPage, PageError } from './page.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** 读插件事件文件里 offset 之后新出现的作品编号。 */
export function newVideoIds(file, offset) {
  let size = 0;

  try { size = fs.statSync(file).size; } catch { return { ids: [], offset: 0 }; }

  if (size < offset) offset = 0; // 日志滚了
  if (size === offset) return { ids: [], offset };

  const fd = fs.openSync(file, 'r');

  try {
    const length = Math.min(size - offset, 1_000_000), buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, size - length);
    const ids = [];

    for (const line of buffer.toString('utf8').split('\n')) {
      const match = /"type":"watch\.tool","tool":"douyin_(?:next|open|observe|status)","videoId":"(\d{1,64})"/.exec(line);

      if (match && ids.at(-1) !== match[1]) ids.push(match[1]);
    }

    return { ids, offset: size };
  } finally { fs.closeSync(fd); }
}

/** 插件那边对这条记下的（标题、作者昵称、时长），用来对照。 */
export function pluginImpression(file, videoId) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    const lines = text.slice(-400_000).split('\n').reverse();

    for (const line of lines) { if (!line.includes(videoId)) continue;

 const value = JSON.parse(line);

 if (value.videoId === videoId) return { title: String(value.title || ''), author: String(value.author || ''), duration: Number(value.duration) || 0 }; }
  } catch { /* 没有就算了 */ }

  return null;
}

const same = (a, b) => String(a || '').replaceAll(/\s+/g, '').slice(0, 30) === String(b || '').replaceAll(/\s+/g, '').slice(0, 30);

/** 看一条：打开、读作品、读评论，可选新眼睛。返回一条日志（只有数字和对错）。 */
export async function shadowOne(page, videoId, { impression = null, watch = null } = {}) {
  const record = { at: new Date().toISOString(), videoId };
  const t0 = Date.now();

  try {
    const detail = await page.openVideo(videoId);
    record.detail = { ok: !detail.partial, ms: Date.now() - t0, hasAuthorId: Boolean(detail.author?.uid || detail.author?.secUid), descChars: detail.desc.length, duration: detail.duration, playUrls: detail.playUrls?.length || 0, isAd: detail.isAd || false };

    if (impression) record.compare = { title: same(detail.desc, impression.title), author: same(detail.author?.nickname, impression.author), duration: Math.abs((detail.duration || 0) - impression.duration) <= 2 };

    const t1 = Date.now();
    const list = await page.comments({ videoId });
    record.comments = { source: list.source, count: list.comments.length, withAuthorId: list.comments.filter(item => item.user?.uid || item.user?.secUid).length, ms: Date.now() - t1 };

    if (watch && detail.playUrls?.length) {
      const t2 = Date.now();

      try { const seen = await watch(detail); record.watch = { ...seen, ms: Date.now() - t2 }; } catch (error) { record.watch = { error: String(error?.message ?? error).slice(0, 160), ms: Date.now() - t2 }; }
    }
  } catch (error) {
    record.error = { kind: error instanceof PageError ? error.kind : 'other', message: String(error?.message ?? error).slice(0, 160) };
  }

  record.ms = Date.now() - t0;

  return record;
}

/**
 * 跑影子：一直跟着插件的事件文件走。
 * o.port 专用 Edge 端口；o.pluginState 插件 state 目录；o.log 影子日志；o.watch(detail) 可选（下载 + 新眼睛）
 * o.gapMs 两条之间至少隔多久（别跟她抢）；o.watchEvery 每几条看一次画面
 */
// pause()：为真就这一条不看（桥接传「她睡着了 / Edge 快到看门程序的门槛」）。每条看完就关临时页签，不常驻。
export async function runShadow({ port, pluginState, log, origin, watch = null, gapMs = 20_000, watchEvery = 5, stopAt = Infinity, signal, pause = async () => '' } = {}) {
  const events = path.join(pluginState, 'watch-events.jsonl');
  const impressions = path.join(pluginState, 'video-impressions.jsonl');
  const chatPriorityFile = path.join(pluginState, 'chat-priority.json');
  let offset = 0;

 try { offset = fs.statSync(events).size; } catch { /* 从头 */ }

  let page = null, done = 0, last = '';
  const write = value => { try { fs.mkdirSync(path.dirname(log), { recursive: true }); fs.appendFileSync(log, `${JSON.stringify(value)}\n`); } catch { /* 记不下就算了 */ } };

  write({ at: new Date().toISOString(), type: 'shadow.start', pid: process.pid, host: os.hostname() });

  while (!signal?.aborted && done < stopAt) {
    const found = newVideoIds(events, offset); offset = found.offset;
    const id = found.ids.at(-1);

    if (!id || id === last) { await sleep(3000); continue; }

    last = id;

    const why = await Promise.resolve(pause()).catch(() => '');

    if (why) { write({ at: new Date().toISOString(), type: 'shadow.paused', videoId: id, why: String(why).slice(0, 60) }); await sleep(gapMs); continue; }

    try { page = await DouyinPage.open({ port, name: 'deepseek-douyin-mama-shadow', origin, chatPriorityFile }); }
    catch (error) { write({ at: new Date().toISOString(), type: 'shadow.no_browser', message: String(error?.message ?? error).slice(0, 120) }); page = null; await sleep(30_000); continue; }

    let record;

    try { record = await shadowOne(page, id, { impression: pluginImpression(impressions, id), watch: watch && done % watchEvery === 0 ? watch : null }); }
    finally { await page.close({ closeTab: true }).catch(() => {}); page = null; } // 临时页签用完就关
    write({ type: 'shadow.video', ...record });

    done++;
    await sleep(gapMs);
  }

  await page?.close({ closeTab: true }).catch(() => {});
  write({ at: new Date().toISOString(), type: 'shadow.stop', done });
}

// 抖音新层：在专用 Edge 里自己的页签上做事。
//
// 规矩（方案-抖音重做-2026-11-05.md 第二节）：
// - 读和核对看页面自己的接口返回（Network 事件），点按钮只是手段；
// - 只用自己名字的页签，不认领、不关别人的页签，不拉起 / 不杀浏览器；
// - 页面级的问题（没登录、要验证、窗口没了、没加载完）和「这一条」的问题分开报；
// - 点下「发布」之后结果再不明也不重点，只去读一遍核对；
// - 私信优先：插件的 chat-priority.json 还没过期就先等。

import fs from 'node:fs';
import { Browser } from './cdp.js';
import * as L from './locators.js';
import { parseDetail, parseFeed, parseComments, parsePublish, parseAction, parseProfile, parseNotices, parseAtList } from './parse.js';

export class PageError extends Error {
  constructor(message, kind = 'page') { super(message); this.kind = kind; }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export class DouyinPage {
  /**
   * @param {object} o
   * @param {number} o.port  专用 Edge 的 CDP 端口（必填，没有默认值）
   * @param {string} o.name  自己页签的名字，前缀要是 deepseek-douyin-（睡着时桥接会把它换成空白页）
   * @param {string} [o.chatPriorityFile] 插件的 chat-priority.json；不给就不等私信
   */
  static async open({ port, name, newWindow = false, origin = L.ORIGIN, chatPriorityFile = '', connect = Browser.connect, now = () => Date.now(), waitScale = 1 } = {}) {
    if (!/^deepseek-douyin-[a-z0-9-]+$/.test(name || '')) throw new TypeError('页签名字要以 deepseek-douyin- 开头。');

    const browser = await connect(port);
    const tab = await browser.ownTab(name, { newWindow });
    const page = new DouyinPage({ browser, tab, origin, chatPriorityFile, now, waitScale });
    await page.listen();

    return page;
  }

  constructor({ browser, tab, origin, chatPriorityFile, now, waitScale }) {
    Object.assign(this, { browser, tab, origin, chatPriorityFile, now, waitScale, responses: [], waiters: new Set(), requests: new Map(), queue: Promise.resolve() });
  }

  ms(value) { return Math.max(1, Math.round(value * this.waitScale)); }

  async listen() {
    await this.tab.send('Network.enable', { maxResourceBufferSize: 8_000_000 });
    await this.tab.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    this.tab.on('Network.responseReceived', ({ requestId, response }) => {
      const kind = Object.entries(L.API).find(([, pattern]) => pattern.test(response.url))?.[0];

      if (kind) this.requests.set(requestId, { kind, url: response.url, status: response.status });
    });
    this.tab.on('Network.loadingFinished', async ({ requestId }) => {
      const request = this.requests.get(requestId);

 if (!request) return;

      this.requests.delete(requestId);
      let json = null;

      for (let attempt = 0; attempt < 2 && !json; attempt++) { try { const body = await this.tab.send('Network.getResponseBody', { requestId }, { timeoutMs: 8000 }); json = JSON.parse(body.base64Encoded ? Buffer.from(body.body, 'base64').toString('utf8') : body.body); } catch { await sleep(this.ms(200)); } } // 拿不到就当没有

      if (!json) return;

      const item = { ...request, json, at: this.now() };
      this.responses.push(item);

 if (this.responses.length > 60) this.responses.shift();

      for (const waiter of this.waiters) if (waiter.kind === item.kind && waiter.test(item.json)) { this.waiters.delete(waiter); waiter.resolve(item.json); }
    });
  }

  /** 等某种接口返回（since 之后的）。test 返回 true 才算。超时给 null。 */
  waitFor(kind, test = () => true, timeoutMs = 15_000, since = 0) {
    const hit = this.responses.find(item => item.kind === kind && item.at >= since && test(item.json));

    if (hit) return Promise.resolve(hit.json);

    return new Promise(resolve => {
      const waiter = { kind, test, resolve };
      this.waiters.add(waiter);
      setTimeout(() => { if (this.waiters.delete(waiter)) resolve(null); }, this.ms(timeoutMs));
    });
  }

  /** 一个页签同一时刻只做一件事。 */
  run(task) {
    const next = this.queue.catch(() => {}).then(task);
    this.queue = next.catch(() => {});

    return next;
  }

  async yieldToChat(maxMs = 180_000) {
    if (!this.chatPriorityFile) return;

    const started = this.now();

    for (;;) {
      let until = 0;

      try { until = Number(JSON.parse(fs.readFileSync(this.chatPriorityFile, 'utf8')).until) || 0; } catch { return; }

      if (until <= this.now() || this.now() - started > maxMs) return;

      await sleep(this.ms(2000));
    }
  }

  /** 页面级检查：不对就抛 PageError，不算到哪条作品头上。 */
  async assertPage() {
    let flags;

    try { flags = await this.tab.evaluate(L.pageFlags, this.origin); } catch { throw new PageError('抖音窗口这会儿打不开（页面没响应）。', 'gone'); }

    if (!flags.onDouyin) return flags; // 空白页（睡着换下来的）由调用方先 goto
    if (flags.verify) throw new PageError(`抖音要验证（弹了验证码），要老大在窗口里处理。（${flags.verifyBy}）`, 'verify');

    // 2026-11-12 妹妹报「互动消息说没登录」：刚跳到主页时 readyState 已经 complete，可顶栏（im-entry）还没渲染出来，就被当成没登录。
    // 现在：顶栏没出来就等它最多 8 秒；看得见登录按钮才算没登录；还拿不准就不拦，让后面按接口回执说话。
    if (!flags.loggedIn && !flags.loading) {
      const settled = await this.waitUntil(async () => { const f = await this.tab.evaluate(L.pageFlags, this.origin);

        return (f.loggedIn || f.loginButton || f.verify) && f; }, 8000, 400);

      if (settled?.verify) throw new PageError(`抖音要验证（弹了验证码），要老大在窗口里处理。（${settled.verifyBy}）`, 'verify');
      if (settled?.loginButton && !settled.loggedIn) throw new PageError('抖音没登录。', 'login');

      return settled || flags;
    }

    return flags;
  }

  async waitUntil(fn, timeoutMs, stepMs = 250) {
    const end = this.now() + this.ms(timeoutMs);

    for (;;) { const value = await fn().catch(() => null);

 if (value) return value; if (this.now() >= end) return null;

 await sleep(this.ms(stepMs)); }
  }

  async mute() { await this.tab.evaluate(L.muteAll).catch(() => {}); }

  // ---------- 读 ----------

  /** 打开一条作品。返回作品信息（接口）；接口没来就退回 DOM 的编号。 */
  openVideo(id) {
    return this.run(async () => {
      if (!/^\d{1,64}$/.test(String(id))) throw new PageError('作品编号不对。', 'input');

      await this.yieldToChat();
      const since = this.now();
      await this.tab.goto(L.videoUrl(id, this.origin));
      await this.mute();
      await this.assertPage();
      const json = await this.waitFor('detail', value => value?.aweme_detail?.aweme_id === String(id), 30_000, since);
      const detail = parseDetail(json);

      if (detail) return detail;

      const dom = await this.waitUntil(async () => { const v = await this.tab.evaluate(L.currentVideo);

 return v.vid === String(id) && v; }, 10_000);

      if (!dom) { await this.assertPage(); throw new PageError('作品打不开（30 秒没加载出来）。', 'load'); }

      return { id: String(id), desc: '', author: { uid: '', secUid: '', nickname: '' }, duration: dom.duration, partial: true };
    });
  }

  /** 推荐流 / 详情页里滑到下一条。返回新的那条。 */
  next() {
    return this.run(async () => {
      await this.yieldToChat();
      const before = await this.tab.evaluate(L.currentVideo).catch(() => null);

      if (!before?.vid) return this.goHome();

      const since = this.now();

      for (let attempt = 0; attempt < 3; attempt++) {
        const button = await this.tab.evaluate(L.actionButton, 'next', before.vid);

        await (button ? this.tab.clickAt(button.x, button.y) : this.tab.key('ArrowDown', 'ArrowDown', 40));
        const after = await this.waitUntil(async () => { const v = await this.tab.evaluate(L.currentVideo);

 return v.vid && v.vid !== before.vid && v; }, 8000);

        if (after) { await this.mute();

 return this.describe(after.vid, since); }
      }

      await this.assertPage();
      throw new PageError('滑不到下一条（页面没动）。', 'stuck');
    });
  }

  /** 回推荐流，返回正在放的那条。推荐地址被跳到「精选」时点左栏「推荐」（方案十四「待补」）。只在 run 里调。 */
  async goHome() {
    const since = this.now();
    const playing = async () => { const v = await this.tab.evaluate(L.currentVideo);

      return v.vid && v; };

    await this.tab.goto(L.homeUrl(this.origin));
    await this.mute();
    await this.assertPage();
    let first = await this.waitUntil(playing, 8000);

    if (!first) {
      const nav = await this.tab.evaluate(L.recommendNav).catch(() => null);

      if (nav) await this.tab.clickAt(nav.x, nav.y);

      first = await this.waitUntil(playing, 22_000);
    }

    if (!first) throw new PageError('推荐页没加载出来。', 'load');

    await this.mute();

    return this.describe(first.vid, since);
  }

  /** 回推荐流（2026-11-06 douyin_next 从详情页 / 主页回来用）。 */
  home() { return this.run(async () => { await this.yieldToChat();

    return this.goHome(); }); }

  /** 打开一个列表页（搜索 / 某人主页），听它的列表接口，返回这一页的作品（2026-11-06 douyin_next 的 search: / user:）。 */
  listFrom(kind, url) {
    return this.run(async () => {
      await this.yieldToChat();
      const since = this.now();
      await this.tab.goto(url);
      await this.mute();
      await this.assertPage();

      return parseFeed(await this.waitFor(kind, () => true, 25_000, since));
    });
  }

  /** 某条作品的信息：先找推荐流 / 详情接口里已经有的。 */
  async describe(vid, since = 0) {
    for (const item of [...this.responses].reverse()) {
      if (item.kind === 'detail' && item.json?.aweme_detail?.aweme_id === vid) return parseDetail(item.json);
      if (item.kind === 'feed') { const hit = parseFeed(item.json).find(video => video.id === vid);

 if (hit) return hit; }
    }

    const json = await this.waitFor('detail', value => value?.aweme_detail?.aweme_id === vid, 5000, since);

    return parseDetail(json) || { id: vid, desc: '', author: { uid: '', secUid: '', nickname: '' }, partial: true };
  }

  /** 读评论。先看接口，接口没来就读 DOM（DOM 读不到作者编号的那几条标 partial）。 */
  comments({ videoId, more = false } = {}) {
    return this.run(async () => {
      const current = await this.tab.evaluate(L.currentVideo);

      if (videoId && current.vid !== String(videoId)) throw new PageError('当前页面不是这条作品，先 openVideo。', 'input');

      const since = this.now();
      const matches = value => !videoId || !value?.comments?.length || value.comments[0].aweme_id === String(videoId);

      // 2026-11-06：评论区已经开着就不再点图标（再点一下就收起来了）；连接是刚连上的话接口回执已经错过，不干等 25 秒，直接读 DOM
      const shown = !more && (await this.tab.evaluate(L.commentRowsDom).catch(() => [])).length > 0;

      if (more) await this.tab.evaluate(L.scrollComments);
      else if (!current.detailPage && !shown && !(await this.tab.evaluate(L.commentInput)).found) { const toggle = await this.tab.evaluate(L.actionButton, 'comment', current.vid);

 if (toggle) await this.tab.clickAt(toggle.x, toggle.y); }

      const fresh = await this.waitFor('comments', matches, shown ? 2000 : 25_000, more ? since : 0);
      const parsed = parseComments(fresh);

      if (parsed) return { ...parsed, source: 'api' };

      const rows = await this.waitUntil(async () => { const list = await this.tab.evaluate(L.commentRowsDom);

 return list.length && list; }, 10_000);

      return { comments: (rows || []).map(row => ({ cid: row.cid, text: row.text, user: { uid: '', secUid: row.secUid, nickname: row.nickname }, partial: true })), hasMore: true, source: 'dom' };
    });
  }

  profile(secUid) {
    return this.run(async () => {
      await this.yieldToChat();
      const since = this.now();
      await this.tab.goto(L.userUrl(secUid, this.origin)); await this.mute(); await this.assertPage();
      const json = await this.waitFor('profile', value => value?.user?.sec_uid === secUid, 25_000, since);
      const profile = parseProfile(json);

      if (!profile) throw new PageError('主页打不开（没加载出来）。', 'load');

      return profile;
    });
  }

  /** 同源只读 GET（2026-11-11）。不在抖音上就先去她自己的主页（不自动放视频）。只在 run 里调。 */
  async getJson(pathAndQuery, { timeoutMs = 20_000 } = {}) {
    const flags = await this.tab.evaluate(L.pageFlags, this.origin).catch(() => null);

    if (!flags?.onDouyin) { await this.tab.goto(L.selfUrl(this.origin)); await this.mute(); }

    await this.assertPage();
    const out = await this.tab.evaluate(L.sameOriginGet, pathAndQuery, this.ms(timeoutMs));

    if (!out || out.error) throw new PageError(`抖音这会儿没回话（${out?.error || '读不到'}）。`, 'load');

    let json;

    try { json = JSON.parse(out.text); } catch { throw new PageError(out.text ? '抖音回的东西读不懂（可能要验证）。' : '抖音回了个空的（可能要验证，或者没登录）。', 'load'); }

    // 登没登录按接口说的算（status_code 8 / 写着未登录），不按页面上猜
    if (json?.status_code === 8 || /未登录|请登录|登录后/.test(String(json?.status_msg || ''))) throw new PageError('抖音没登录。', 'login');

    return json;
  }

  /** 互动消息（只读，不标已读）。 */
  notices({ group = 700, count = 30 } = {}) {
    return this.run(async () => {
      await this.yieldToChat();
      const json = await this.getJson(L.noticePath(group, count));
      const list = parseNotices(json);

      if (!list) throw new PageError(`抖音不给读互动消息（${String(json?.status_msg || json?.status_code).slice(0, 60)}）。`, 'load');

      return list;
    });
  }

  // ---------- 写 ----------

  /**
   * 发评论 / 回复。返回 { status: 'sent' | 'not-sent' | 'uncertain', comment?, reason? }。
   * mentions：[{ nickname, uid?, secUid? }]，text 里对应写 @昵称；在联想里按编号选对人。
   */
  comment({ videoId, text, replyTo = '', mentions = [] } = {}) {
    return this.run(async () => {
      const clean = String(text || '').trim();

      if (!clean) return { status: 'not-sent', reason: '说什么呢？评论不能为空。' };
      if ([...clean].length > 1000) return { status: 'not-sent', reason: '太长了，抖音评论放不下。' };

      await this.yieldToChat();
      await this.assertPage();
      const current = await this.tab.evaluate(L.currentVideo);

      if (String(videoId) !== current.vid) return { status: 'not-sent', reason: '当前页面不是这条作品（先打开它）。' };

      // 1. 回复的话先点那条评论的「回复」；否则点输入框（两段式：占位框 → DraftJS）
      if (replyTo) {
        const button = await this.tab.evaluate(L.replyButton, String(replyTo));

        if (!button) return { status: 'not-sent', reason: '在页面上找不到要回复的那条评论（可能要先 douyin_comments 翻到它）。' };

        await this.tab.clickAt(button.x, button.y);
      } else {
        // 2026-11-06：输入框已经在（评论区开着）就不点图标，点了反而收起来
        if (!current.detailPage && !(await this.tab.evaluate(L.commentInput)).found) { const toggle = await this.tab.evaluate(L.actionButton, 'comment', current.vid);

 if (toggle) await this.tab.clickAt(toggle.x, toggle.y); }

        const shell = await this.waitUntil(async () => { const input = await this.tab.evaluate(L.commentInput);

 return input.found && input; }, 20_000);

        if (!shell) return { status: 'not-sent', reason: '评论框没出来（这条可能关了评论，或者页面还没加载完）。' };
        if (shell.reply) return { status: 'not-sent', reason: '输入框还停在回复别人的状态，这次没发。' };

        await this.tab.clickAt(shell.x, shell.y);
      }

      const editor = await this.waitUntil(async () => { const input = await this.tab.evaluate(L.commentInput);

 return input.editing && input; }, 5000);

      if (!editor) return { status: 'not-sent', reason: '点了评论框，编辑器没出来。' };
      if (editor.text) return { status: 'not-sent', reason: '评论框里已经有没发的字，先留着没动。' };
      if (!editor.focused) await this.tab.clickAt(editor.x, editor.y);

      // 2. 输入（@ 的部分在联想里按编号选人）
      await this.tab.evaluate(L.markInputArea);
      const typed = await this.typeWithMentions(clean, mentions);

      if (!typed.ok) return { status: 'not-sent', reason: typed.reason };

      // 3. 找发布键、点一次。点下之后不管怎样都不再点第二次
      const send = await this.waitUntil(async () => { const button = await this.tab.evaluate(L.sendButton);

 return button.count === 1 && button; }, 5000);

      if (!send) return { status: 'not-sent', reason: '字输进去了，可没找到发布键（字还留在框里）。' };

      const since = this.now();
      await this.tab.clickAt(send.x, send.y);

      // 4. 核对：发评论回执 → 评论列表里找 → 不确定
      const receipt = await this.waitFor('publish', () => true, 15_000, since);

      if (receipt) {
        const result = parsePublish(receipt);

        if (result.ok) return { status: 'sent', comment: result.comment };

        return { status: 'not-sent', reason: `抖音没让发：${result.reason}` };
      }

      const after = await this.tab.evaluate(L.commentInput).catch(() => null);
      const rows = await this.tab.evaluate(L.commentRowsDom).catch(() => []);
      const seen = rows.find(row => row.text === clean);

      if (seen && after && !after.text) return { status: 'sent', comment: { cid: seen.cid, text: clean, user: { uid: '', secUid: seen.secUid, nickname: seen.nickname }, partial: true } };

      return { status: 'uncertain', reason: '点了发布，可没等到抖音的回执，也还没在评论里看到。过一会儿用 douyin_comments 看一眼。' };
    });
  }

  async typeWithMentions(text, mentions) {
    // 把 text 按 @昵称 切开：普通字直接输；@ 的那段输完等联想，选编号对得上的那一项
    const wanted = new Map(mentions.map(item => [item.nickname, item]));
    const names = [...wanted.keys()].sort((a, b) => b.length - a.length).map(name => name.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`));
    const parts = names.length > 0 ? text.split(new RegExp(`([@＠](?:${names.join('|')}))`)) : [text];

    for (const part of parts) {
      if (!part) continue;

      const match = /^[@＠](.+)$/.exec(part);
      const person = match && wanted.get(match[1]);

      if (!person) { await this.tab.insertText(part); continue; }

      // 2026-11-12 妹妹「@ 不到你，全名写全了也没有」：新版浮层（atBox）行上没有编号，原来只认带编号的行。
      // 现在：只打名字里的普通字（表情去掉，最多 8 个字）筛一下；行的编号按头像对 familiar/atlist 接口；对不上编号时，名字（去表情、去空格）正好对上唯一一行才算；都不行就不 @，宁可不 @ 也不 @ 错人。
      const plain = [...String(person.nickname).replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '').replace(/\s+/g, '')].slice(0, 8).join('');
      const since = this.now();
      await this.tab.insertText('@');

      if (plain) await this.tab.insertText(plain);

      const candidates = await this.waitUntil(async () => { const list = await this.tab.evaluate(L.mentionCandidates);

 return list.length && list; }, 6000);

      await this.waitFor('atlist', () => true, 1500, since - 60_000);
      const known = [...this.responses].filter(item => item.kind === 'atlist').flatMap(item => parseAtList(item.json));
      const byAvatar = new Map();

      for (const u of known) for (const key of u.avatars) byAvatar.set(key, u);

      const norm = s => String(s || '').replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '').replace(/\s+/g, '');
      const rows = (candidates || []).map(item => { const u = !item.secUid && !item.uid && item.avatar ? byAvatar.get(item.avatar) : null;

        return u ? { ...item, uid: u.uid, secUid: u.secUid } : item; });
      const sameId = item => (person.secUid && item.secUid === person.secUid) || (person.uid && item.uid === person.uid);
      const pick = rows.filter(sameId);
      const named = rows.filter(item => norm(item.name) === norm(person.nickname));
      const otherIdSameName = named.some(item => (item.uid || item.secUid) && !sameId(item));
      const choice = pick.length === 1 ? pick[0] : pick.length === 0 && named.length === 1 && !otherIdSameName && !(named[0].uid || named[0].secUid) ? named[0] : null;

      if (!choice) return { ok: false, reason: `@ 不到「${person.nickname}」（联想里没有对得上的人，字还留在框里）。` };

      await this.tab.clickAt(choice.x, choice.y);
      await sleep(this.ms(300));
    }

    const input = await this.tab.evaluate(L.commentInput);

    if (!input.text) return { ok: false, reason: '字没输进去。' };

    return { ok: true };
  }

  /** 点赞 / 收藏 / 关注（作者）。不连点：先看接口回执，回执说已经是那个状态就算成。 */
  toggle(kind, { videoId, on = true } = {}) {
    return this.run(async () => {
      const apiKind = { digg: 'digg', collect: 'collect', follow: 'follow' }[kind];

      if (!apiKind) throw new TypeError('toggle 只有 digg / collect / follow。');

      await this.yieldToChat();
      await this.assertPage();
      const current = await this.tab.evaluate(L.currentVideo);

      if (videoId && String(videoId) !== current.vid) return { status: 'not-done', reason: '当前页面不是这条作品（先打开它）。' };

      // 先看现在是什么状态：已经是想要的就不点（点赞再点一下就是取消）
      const info = await this.describe(current.vid);
      const now = kind === 'digg' ? info.liked : kind === 'collect' ? info.collected : info.author?.followStatus > 0;

      if (!info.partial && now === on) return { status: 'already' };
      if (info.partial) return { status: 'not-done', reason: '读不到这条现在点没点过，怕点反了，这次没点。' };

      const button = await this.tab.evaluate(L.actionButton, kind, current.vid);

      if (!button) return { status: 'not-done', reason: kind === 'follow' ? '这条的作者没有关注按钮（可能已经关注了）。' : '按钮没找到（可能被挡住了）。' };

      const since = this.now();
      await this.tab.clickAt(button.x, button.y);
      const receipt = await this.waitFor(apiKind, () => true, 10_000, since);

      if (!receipt) return { status: 'uncertain', reason: '点了，可没等到抖音的回执。' };

      const result = parseAction(receipt);

      if (!result.ok) return { status: 'not-done', reason: `抖音没让点：${result.reason}` };

      // 记住新状态，下一次 toggle 不拿旧的详情去判断
      const cached = [...this.responses].reverse().find(item => item.kind === 'detail' && item.json?.aweme_detail?.aweme_id === current.vid)?.json.aweme_detail;

      if (cached) { if (kind === 'digg') cached.user_digged = on ? 1 : 0; else if (kind === 'collect') cached.collect_stat = on ? 1 : 0; else if (cached.author) cached.author.follow_status = on ? 1 : 0; }

      return { status: 'done', ...result };
    });
  }

  /** 给评论点赞 / 取消（2026-11-06）。跟 toggle 一样不连点：读不到现在的状态就不点。 */
  toggleComment(cid, { on = true } = {}) {
    return this.run(async () => {
      await this.yieldToChat();
      await this.assertPage();
      const raw = [...this.responses].reverse().filter(item => item.kind === 'comments').flatMap(item => item.json?.comments || []).find(item => String(item.cid) === String(cid));

      if (!raw) return { status: 'not-done', reason: '读不到这条评论现在点没点过，怕点反了，这次没点（先 douyin_comments 再试）。' };
      if (Boolean(raw.user_digged) === on) return { status: 'already' };

      const button = await this.tab.evaluate(L.commentLikeButton, String(cid));

      if (!button) return { status: 'not-done', reason: '这条评论的赞图标没找到（可能要先翻到它）。' };

      const result = await this.clickForReceipt(button, 'commentDigg');

      if (result.status === 'done') raw.user_digged = on ? 1 : 0;

      return result;
    });
  }

  /** 在主页上关注 / 取关（2026-11-06，要关注的不是当前这条的作者时用）。先看主页接口里的状态，不点反。 */
  followProfile(secUid, { on = true } = {}) {
    return this.run(async () => {
      await this.yieldToChat();
      const since = this.now();
      await this.tab.goto(L.userUrl(secUid, this.origin));
      await this.mute();
      await this.assertPage();
      const profile = parseProfile(await this.waitFor('profile', value => value?.user?.sec_uid === secUid, 25_000, since));

      if (!profile) throw new PageError('主页打不开（没加载出来）。', 'load');
      if ((profile.followStatus > 0) === on) return { status: 'already' };

      const button = await this.waitUntil(() => this.tab.evaluate(L.profileFollowButton), 8000);

      if (!button) return { status: 'not-done', reason: '主页上没找到关注按钮。' };

      return this.clickForReceipt(button, 'follow');
    });
  }

  /** 点一下、等回执。没回执就是不确定，不点第二下。 */
  async clickForReceipt(button, kind) {
    const since = this.now();
    await this.tab.clickAt(button.x, button.y);
    const receipt = await this.waitFor(kind, () => true, 10_000, since);

    if (!receipt) return { status: 'uncertain', reason: '点了，可没等到抖音的回执。' };

    const result = parseAction(receipt);

    return result.ok ? { status: 'done', ...result } : { status: 'not-done', reason: `抖音没让点：${result.reason}` };
  }

  /** closeTab：影子跑完把自己的页签也关了（只关自己名字的那个）。 */
  async close({ closeTab = false } = {}) { await (closeTab ? this.tab.closeIfOwn() : this.tab.detach()); this.browser.close(); }
}

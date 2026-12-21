// 抖音新层：最小的 CDP 客户端（Node 自带 WebSocket，不加依赖）。
// 只做三件事：连浏览器、开 / 认自己的页签、在页签上收发命令和事件。
// 端口必须由调用方给（真窗口 9227 / 姐姐 9228 写在 config 里，测试给自己的端口），这里没有默认值。

import { OFFSCREEN } from './edge-use.js';

export class CdpError extends Error {}

// 2026-11-23：Edge 158 不认 --remote-debugging-address，调试口按 localhost 开，换内存重启后姐姐的窗口开在 [::1]:9228，
// 只问 127.0.0.1 就以为「窗口没起来」，每几分钟再起一次 Edge（同一个资料目录只会在已开的里多弹一个空白页）。两个地址都问，记住哪个通。
const hostOf = new Map();
export async function cdpHost(port, { fetchImpl = fetch, timeoutMs = 2000 } = {}) {
  const order = [...new Set([hostOf.get(port), '127.0.0.1', '[::1]'].filter(Boolean))];
  for (const host of order) {
    try { if ((await fetchImpl(`http://${host}:${port}/json/version`, { signal: AbortSignal.timeout(timeoutMs) })).ok) { hostOf.set(port, host); return host; } } catch { /* 这个地址不通 */ }
  }
  return '';
}

export class Browser {
  static async connect(port, { host: hostIn, timeoutMs = 5000, fetchImpl = fetch } = {}) {
    if (!Number.isSafeInteger(port) || port < 1) throw new CdpError('没有给抖音窗口的端口。');

    const host = hostIn || await cdpHost(port, { fetchImpl }) || '127.0.0.1';

    const signal = AbortSignal.timeout(timeoutMs);
    let version;

    try { version = await (await fetchImpl(`http://${host}:${port}/json/version`, { signal })).json(); }
    catch { throw new CdpError('抖音窗口没开（连不上）。'); }

    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new CdpError('抖音窗口连不上（超时）。')), timeoutMs);
      ws.addEventListener('open', () => { clearTimeout(timer); resolve(); });

      ws.onerror = () => { clearTimeout(timer); reject(new CdpError('抖音窗口连不上。')); };
    });

    return new Browser(ws, { host, port });
  }

  constructor(ws, { host, port }) {
    Object.assign(this, { ws, host, port, nextId: 0, pending: new Map(), listeners: new Set(), closed: false });
    ws.onmessage = event => this.dispatch(JSON.parse(event.data));
    ws.addEventListener('close', () => { this.closed = true;

 for (const { reject } of this.pending.values()) reject(new CdpError('抖音窗口断开了。'));

 this.pending.clear(); });
  }

  dispatch(message) {
    if (message.id && this.pending.has(message.id)) {
      const { resolve, reject } = this.pending.get(message.id); this.pending.delete(message.id);

      if (message.error) reject(new CdpError(message.error.message || 'CDP 出错')); else resolve(message.result);

      return;
    }

    if (message.method) for (const listener of this.listeners) listener(message);
  }

  send(method, params = {}, sessionId, { timeoutMs = 30_000 } = {}) {
    if (this.closed) return Promise.reject(new CdpError('抖音窗口断开了。'));

    const id = ++this.nextId;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new CdpError(`${method} 超时`)); }, timeoutMs);
      this.pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  on(listener) { this.listeners.add(listener);

 return () => this.listeners.delete(listener); }

  async pages() {
    const { targetInfos } = await this.send('Target.getTargets');

    return targetInfos.filter(item => item.type === 'page');
  }

  /** 认自己名字的页签（window.name），没有就后台新开一个。不认领、不关别人的页签。 */
  /** newWindow：没有这个名字的页时开一个独立窗口（老大 11-05：刷视频、私信各一个窗口，同一个 Edge）；否则后台页签（影子临时用）。 */
  // adopt(info)：名字丢了（跨站跳转会清 window.name）但确实是这个窗口时，由调用方认回来，不再开一个。
  // 2026-11-06 老大：姐姐那边会多开一个私信窗口。原来页面 5 秒没回话就当「不是我的」，转头新开。现在开独立窗口时，有页面没回话就这轮不开，下一轮再看。
  async ownTab(name, { url = 'about:blank', newWindow = false, adopt = null } = {}) {
    // 先轻轻看一眼每个页签叫什么（不开 Runtime / Page，最多等 5 秒，卡住就跳过）——她的页签正放着视频时 enable 可能半天不回
    const unnamed = [];
    let silent = 0;

    for (const info of await this.pages()) {
      const sessionId = await this.send('Target.attachToTarget', { targetId: info.targetId, flatten: true }, undefined, { timeoutMs: 5000 }).then(r => r.sessionId).catch(() => null);

      if (!sessionId) { silent += 1;

        continue; }

      const current = await this.send('Runtime.evaluate', { expression: 'window.name', returnByValue: true }, sessionId, { timeoutMs: 5000 }).then(r => r.result?.value ?? '').catch(() => null);

      await this.send('Target.detachFromTarget', { sessionId }, undefined, { timeoutMs: 5000 }).catch(() => {});

      if (current === name) { const tab = await Tab.attach(this, info.targetId);

        tab.mine = true;

        return tab; }

      if (current === null) silent += 1;
      else if (!current) unnamed.push(info);
    }

    const orphan = adopt ? unnamed.find(info => adopt(info)) : null;

    if (orphan) {
      const tab = await Tab.attach(this, orphan.targetId);
      await tab.evaluate(`window.name = ${JSON.stringify(name)}`);
      tab.adopted = true; tab.mine = true;

      return tab;
    }

    if (newWindow && silent) throw new CdpError(`有 ${silent} 个窗口没回话，这轮先不新开，免得开重了。`);

    const { targetId } = await this.send('Target.createTarget', newWindow ? { url, newWindow: true } : { url, background: true });
    if (newWindow) await this.parkWindow(targetId); // 2026-12-07 老爹：新开的窗口也放到屏幕外，不上前台（见 edge-use.js）
    const tab = await Tab.attach(this, targetId);
    await tab.evaluate(`window.name = ${JSON.stringify(name)}`);
    tab.created = true; tab.mine = true;

    return tab;
  }

  /** 2026-12-07 老爹：抖音窗口不上前台。放到屏幕外（不最小化：最小化页面就不出画面了，见 edge-use.js）。查不到窗口就算了。 */
  async parkWindow(targetId) {
    try {
      const { windowId, bounds } = await this.send('Browser.getWindowForTarget', { targetId }, undefined, { timeoutMs: 5000 });

      if (bounds?.windowState && bounds.windowState !== 'normal') await this.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } }, undefined, { timeoutMs: 5000 });
      if (bounds?.left !== OFFSCREEN.left || bounds?.top !== OFFSCREEN.top) await this.send('Browser.setWindowBounds', { windowId, bounds: { left: OFFSCREEN.left, top: OFFSCREEN.top } }, undefined, { timeoutMs: 5000 }); // 只挪位置、不改大小

      return true;
    } catch { return false; }
  }

  close() { if (!this.closed) this.ws.close();

 this.closed = true; }
}

export class Tab {
  static async attach(browser, targetId) {
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
    const tab = new Tab(browser, targetId, sessionId);
    await tab.send('Runtime.enable');
    await tab.send('Page.enable');
    // 2026-12-07：窗口放在屏幕外、不是前台窗口时页面拿不到焦点，往评论框里输字会落空（「字没输进去」）。让页面当自己有焦点。
    await tab.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});

    return tab;
  }

  constructor(browser, targetId, sessionId) { Object.assign(this, { browser, targetId, sessionId }); }

  send(method, params = {}, options) { return this.browser.send(method, params, this.sessionId, options); }

  /** 只收这个页签的事件。 */
  on(method, listener) { return this.browser.on(message => { if (message.sessionId === this.sessionId && message.method === method) listener(message.params); }); }

  /** 在页面里跑一段表达式或函数（函数会带参数序列化进去），拿回 JSON 值。 */
  async evaluate(fnOrExpr, ...args) {
    const expression = typeof fnOrExpr === 'function' ? `(${fnOrExpr})(...${JSON.stringify(args)})` : fnOrExpr;
    const result = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });

    if (result.exceptionDetails) throw new CdpError(`页面脚本出错：${result.exceptionDetails.exception?.description?.split('\n')[0] || result.exceptionDetails.text}`);

    return result.result?.value;
  }

  async goto(url, { timeoutMs = 30_000 } = {}) {
    const loaded = new Promise(resolve => { const off = this.on('Page.loadEventFired', () => { off(); resolve(); }); setTimeout(() => { off(); resolve(); }, timeoutMs); });
    await this.send('Page.navigate', { url });
    await loaded;
  }

  /** 真鼠标点一下（isTrusted），坐标是视口里的。 */
  async clickAt(x, y) {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
  }

  async insertText(text) { await this.send('Input.insertText', { text }); }

  async key(key, code = key, keyCode = 0) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
  }

  async detach() { await this.browser.send('Target.detachFromTarget', { sessionId: this.sessionId }).catch(() => {}); }

  /** 只关自己名字的页签（ownTab 认出来或新开的）。 */
  async closeIfOwn() { if (this.mine) await this.browser.send('Target.closeTarget', { targetId: this.targetId }).catch(() => {}); }
}

// 本机补丁（2026-11-06，contactscroll）：联系人这一屏没有时先滚着找。假页面 + 假 DOM，不碰真的 Edge。
// contactListScroll / readContactDom 是真函数，跑在这里造的 document 上；三种列表都测：只渲染一屏、懒加载、全渲染。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { ChatBrowser } = await import(
  `file://${path.join(here, "..", "chat-browser.mjs").replaceAll("\\", "/")}`
);
const STEPS = 40;
const ROW_H = 100,
  VIEW_H = 500;

const people = (n) =>
  Array.from({ length: n }, (_, i) => ({
    name: `人${i}`,
    avatar: `https://p3.example/aweme-avatar/a${i}.jpeg`,
  }));
const idOf = (p) =>
  `conv:${createHash("sha256")
    .update(`${p.name}\0${new URL(p.avatar).pathname}`)
    .digest("hex")}`;

function rowEl(person, box) {
  const attrs = {};

  return {
    person,
    parentElement: box,
    getAttribute: (k) => attrs[k] ?? null,
    setAttribute: (k, v) => {
      attrs[k] = v;
    },
    querySelector: (sel) => {
      if (/conversation-name|ConversationItemtitle/.test(sel))
        return { textContent: person.name };
      if (/img/.test(sel)) return { getAttribute: () => person.avatar };

      return null;
    },
  };
}

// mode：virtual 只渲染看得见的（滚走的元素就没了）；lazy 滚到底才多加载一批；all 全渲染。
function fakeSite(
  list,
  { mode = "virtual", top = 0, open = null, lateTicks = 0, batch = 10 } = {},
) {
  const site = {
    list,
    open,
    clicks: [],
    sets: 0,
    ticks: 0,
    loaded: mode === "lazy" ? batch : list.length,
    windowCache: new Map(),
  };
  const dialog = { parentElement: null };
  let scrollTop = top;
  const box = {
    parentElement: dialog,
    clientHeight: VIEW_H,
    overflowY: "auto",
    get scrollHeight() {
      return site.loaded * ROW_H;
    },
    get scrollTop() {
      return scrollTop;
    },
    set scrollTop(v) {
      site.sets += 1;
      scrollTop = Math.max(
        0,
        Math.min(v, Math.max(0, box.scrollHeight - VIEW_H)),
      );
      site.windowCache.clear();
    },
  };
  site.box = box;
  site.dialog = dialog;
  site.rendered = () => {
    if (site.ticks < lateTicks)
      return (
        site.windowCache.get("late") ??
        (site.windowCache.set(
          "late",
          list.slice(0, 1).map((p) => rowEl(p, box)),
        ),
        site.windowCache.get("late"))
      );

    const from = mode === "virtual" ? Math.floor(scrollTop / ROW_H) : 0;
    const to =
      mode === "virtual"
        ? Math.ceil((scrollTop + VIEW_H) / ROW_H)
        : site.loaded;
    const out = [];

    for (let i = from; i < Math.min(to, site.loaded); i += 1) {
      if (!site.windowCache.has(i))
        site.windowCache.set(i, rowEl(list[i], box));

      out.push(site.windowCache.get(i));
    }

    return out;
  };

  dialog.querySelector = () => site.rendered()[0] ?? null;
  dialog.querySelectorAll = () => site.rendered();
  site.tick = () => {
    site.ticks += 1;

    if (
      mode === "lazy" &&
      scrollTop + VIEW_H >= box.scrollHeight - 1 &&
      site.loaded < list.length
    )
      site.loaded = Math.min(list.length, site.loaded + batch);
  };

  return site;
}

function fakePage(site) {
  const page = {
    evaluate: async (fn, arg) =>
      fn.name === "readChatIdentityDom"
        ? {
            displayName: site.open?.name,
            avatar: site.open ? new URL(site.open.avatar).pathname : "",
          }
        : fn(arg),
    waitForTimeout: async () => {
      site.tick();
      site.onTick?.();
    },
    waitForFunction: async () => {},
    locator: (sel) => {
      const marked = /data-deepseek-chat-id="([^"]+)"/.exec(sel)?.[1];
      const matches = () =>
        site.rendered().filter((r) => r.getAttribute("data-deepseek-chat-id") === marked);

      if (marked)
        return {
          count: async () => matches().length,
          click: async () => {
            const m = matches();
            assert.equal(m.length, 1, "点的时候这一行必须还在");
            site.clicks.push(m[0].person.name);
            site.open = m[0].person;
          },
        };
      if (/backBtn/.test(sel)) return { count: async () => 0 };

      return {
        first: () => ({ waitFor: async () => {} }),
        nth: (i) => ({
          evaluate: async (fn, value) => fn(site.rendered()[i], value),
        }),
      };
    },
  };

  return page;
}

function browserOn(site) {
  globalThis.document = { querySelector: () => site.dialog };
  globalThis.location = { href: "https://www.douyin.com/chat" };
  globalThis.getComputedStyle = (e) => ({
    overflowY: e.overflowY ?? "visible",
  });
  const b = Object.create(ChatBrowser.prototype);
  b.contacts = new Map();
  b.following = null;
  b.dialog = async () => ({ blocked: false });
  const page = fakePage(site);
  b.controller = { withPage: (fn) => fn(page) };

  return { b, page };
}

{
  // 这一屏就有：一下都不滚
  const list = people(40),
    site = fakeSite(list),
    { b, page } = browserOn(site);
  const r = await b.select(page, idOf(list[2]));
  assert.equal(r.contact.displayName, "人2");
  assert.deepEqual(site.clicks, ["人2"]);
  assert.equal(site.sets, 0);
  assert.ok(!("restoreList" in r.flags), "flags 里不带函数");
  console.log("✅ 这一屏有：不滚");
}

{
  // 只渲染一屏，要找的在下面：滚到、点到、滚回原位
  const list = people(40),
    site = fakeSite(list),
    { b, page } = browserOn(site);
  const r = await b.select(page, idOf(list[30]));
  assert.equal(r.contact.displayName, "人30");
  assert.deepEqual(site.clicks, ["人30"]);
  assert.equal(site.open, list[30]);
  assert.equal(site.box.scrollTop, 0, "滚回原位");
  console.log("✅ 只渲染一屏：滚到下面找到、点开、滚回原位");
}

{
  // 原位不在顶上、要找的在上面：从头找，回到原来的位置
  const list = people(40),
    site = fakeSite(list, { top: 1500 }),
    { b, page } = browserOn(site);
  await b.select(page, idOf(list[1]));
  assert.deepEqual(site.clicks, ["人1"]);
  assert.equal(site.box.scrollTop, 1500);
  console.log("✅ 列表原来滚在中间、要找的在上面：找得到，回到原来的位置");
}

{
  // 懒加载：滚到底才多出来
  const list = people(35),
    site = fakeSite(list, { mode: "lazy" }),
    { b, page } = browserOn(site);
  await b.select(page, idOf(list[33]));
  assert.deepEqual(site.clicks, ["人33"]);
  assert.equal(site.box.scrollTop, 0);
  console.log("✅ 懒加载：滚到底加载出来再找到");
}

{
  // 全渲染但在屏外：本来就读得到，不用滚
  const list = people(40),
    site = fakeSite(list, { mode: "all" }),
    { b, page } = browserOn(site);
  await b.select(page, idOf(list[39]));
  assert.equal(site.sets, 0);
  console.log("✅ 全渲染：读得到就不滚");
}

{
  // 列表一时没刷全（11-01 那种几分钟就回来）：不能滚，等一下也算数
  const list = people(3),
    site = fakeSite(list, { mode: "all", lateTicks: 2 }),
    { b, page } = browserOn(site);
  await b.select(page, idOf(list[1]));
  assert.deepEqual(site.clicks, ["人1"]);
  console.log("✅ 列表一时没刷全：等到了就找到");
}

{
  // 真没有：原话报错、滚动有上限、回到原位、不点任何东西
  const list = people(2000),
    gone = {
      name: "不在的人",
      avatar: "https://p3.example/aweme-avatar/x.jpeg",
    };
  const site = fakeSite(list, { top: 300 }),
    { b, page } = browserOn(site);
  await assert.rejects(
    b.select(page, idOf(gone)),
    /指定联系人已变化或属于群聊/,
  );
  assert.equal(site.box.scrollTop, 300);
  assert.deepEqual(site.clicks, []);
  assert.ok(site.sets <= STEPS + 2, `滚了 ${site.sets} 次，上限 ${STEPS}`);
  console.log("✅ 真没有：照报原话，滚动有上限，回到原位，没点东西");
}

{
  // 短列表滚到底：不白滚满上限
  const list = people(8),
    gone = {
      name: "不在的人",
      avatar: "https://p3.example/aweme-avatar/x.jpeg",
    };
  const site = fakeSite(list),
    { b, page } = browserOn(site);
  await assert.rejects(b.select(page, idOf(gone)), /指定联系人已变化/);
  assert.ok(site.ticks <= 10, `到底后很快收手，等了 ${site.ticks} 拍`);
  assert.equal(site.box.scrollTop, 0);
  console.log("✅ 短列表滚到底就收手");
}

{
  // 已经开着的会话在屏外：不点、选中的不变、滚回原位
  const list = people(40),
    site = fakeSite(list, { open: list[25] }),
    { b, page } = browserOn(site);
  const r = await b.select(page, idOf(list[25]));
  assert.equal(r.contact.displayName, "人25");
  assert.deepEqual(site.clicks, []);
  assert.equal(site.open, list[25]);
  assert.equal(site.box.scrollTop, 0);
  console.log("✅ 已开着的会话在屏外：不点、选中不变、滚回原位");
}

{
  // 找的时候只滚不点：开着别的会话，找的人不在，开着的还是原来那个
  const list = people(40),
    site = fakeSite(list, { open: list[1] }),
    { b, page } = browserOn(site);
  await assert.rejects(
    b.select(
      page,
      idOf({
        name: "不在的人",
        avatar: "https://p3.example/aweme-avatar/x.jpeg",
      }),
    ),
    /指定联系人已变化/,
  );
  assert.equal(site.open, list[1]);
  console.log("✅ 没找到时选中的会话不变");
}

{
  // 中途停止：抛出去，也滚回原位
  const list = people(2000),
    site = fakeSite(list, { top: 700 }),
    { b, page } = browserOn(site);
  const ctl = new AbortController();
  site.onTick = () => {
    if (site.ticks === 3) ctl.abort(new Error("用户停止"));
  };

  await assert.rejects(
    b.select(
      page,
      idOf({
        name: "不在的人",
        avatar: "https://p3.example/aweme-avatar/x.jpeg",
      }),
      ctl.signal,
    ),
    /用户停止/,
  );
  assert.equal(site.box.scrollTop, 700);
  console.log("✅ 中途停止：滚回原位");
}

{
  // 不找人的 listContacts：跟原来一样一下都不滚
  const list = people(40),
    site = fakeSite(list),
    { b } = browserOn(site);
  const r = await b.listContacts({ verifyFollowing: false });
  assert.equal(site.sets, 0);
  assert.equal(r.contacts.length, 5);
  assert.ok(!("restoreList" in r));
  console.log("✅ listContacts 不滚");
}

{
  // 滚回去时页面没了：不盖住原来的结果
  const list = people(40),
    site = fakeSite(list),
    { b, page } = browserOn(site);
  const real = page.evaluate;
  page.evaluate = async (fn, arg) => {
    if (fn.name === "contactListScroll" && site.clicks.length > 0)
      throw new Error("页面没了");

    return real(fn, arg);
  };

  const r = await b.select(page, idOf(list[30]));
  assert.equal(r.contact.displayName, "人30");
  console.log("✅ 滚回去失败不影响结果");
}

console.log("全部通过");
process.exit(0);

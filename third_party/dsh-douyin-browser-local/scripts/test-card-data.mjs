// 本机补丁（2026-11-07，cardfiber）：/chat 上的分享卡片从 React 数据拿作品号，不靠点开。假 DOM、假浏览器，不连真 Edge。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const load = (name) =>
  import(`file://${path.join(here, "..", name).replaceAll("\\", "/")}`);
const { readConversationDom, ChatBrowser } = await load("chat-browser.mjs");
const { messageFingerprint } = await load("chat-message.mjs");
const { MessageIdentityTracker } = await load("message-tracker.mjs");
const { ChatService } = await load("chat-service.mjs");

let passed = 0;
const ok = (name) => {
  passed += 1;
  console.log(`✅ ${name}`);
};

// ── 读页：真的 readConversationDom 跑在一个照 11-07 真页面结构搭的假 DOM 上 ──
const el = (props = {}) => ({
  getBoundingClientRect: () => ({
    width: 10,
    height: 10,
    right: 10,
    bottom: 10,
    left: 0,
    top: 0,
  }),
  getAttribute: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  closest: () => null,
  matches: () => false,
  textContent: "",
  ...props,
});
function readCard(fiber, { author = "作者", photosTag = false } = {}) {
  const cover = el({
    getAttribute: (k) =>
      k === "src" ? "https://example.test/cover.jpg" : null,
  });
  const share = el({
    querySelector: (s) => {
      if (s.includes("authorName")) return el({ textContent: author });
      if (s.includes("photosTag") && !s.includes(":not"))
        return photosTag ? el() : null;
      if (s.includes("awemeContainer")) return cover;

      return null;
    },
    ...(fiber ? { __reactFiber$test: fiber } : {}),
  });
  const box = el({ matches: () => true, querySelector: () => null });
  const node = el({
    matches: (s) => s === '[data-e2e="msg-item-content"]',
    closest: (s) => (s.includes("messageMessageBox") ? box : null),
    querySelector: (s) =>
      s === ".MessageItemShareAwemecontainer" ? share : null,
    querySelectorAll: () => [],
  });
  const root = el({
    querySelector: () => null,
    querySelectorAll: (s) => (s.includes("msg-item-content") ? [node] : []),
  });
  const header = el({ closest: () => root, querySelector: () => null });
  const dialog = el({
    querySelectorAll: (s) => (s.includes("ChatHeaderuser") ? [header] : []),
  });
  Object.assign(globalThis, {
    document: { querySelector: () => dialog },
    location: { href: "https://www.douyin.com/chat" },
    innerWidth: 1000,
    innerHeight: 1000,
    getComputedStyle: () => ({ visibility: "visible", display: "block" }),
  });

  return readConversationDom().messages[0];
}

const ID = "7570000000000000001";
const fiberOf = (content) => ({
  memoizedProps: {},
  return: {
    memoizedProps: { message: { isMyMessage: false, parsedContent: content } },
    return: null,
  },
});
const row = (m) => ({
  sender: m.sender,
  kind: m.kind,
  text: m.text,
  media: m.media,
});

{
  const card = readCard(
    fiberOf({
      itemId: ID,
      content_title: "一个视频 #标签",
      content_name: "作者",
    }),
  );
  assert.equal(card.kind, "video");
  assert.equal(card.media.videoId, ID);
  assert.equal(card.media.url, `https://www.douyin.com/video/${ID}`);
  assert.equal(card.media.title, "一个视频 #标签");
  assert.equal(card.media.publicUrlSource, "card-data");
  assert.deepEqual(card.media.fromData, ["videoId", "url", "title"]);
  ok("读页：卡片 React 数据里的作品号、标题读得到（真页面上就是这个路径）");
}

{
  const nearest = readCard({
    memoizedProps: { message: { parsedContent: { itemId: ID } } },
    return: fiberOf({ itemId: "7570000000000000002" }),
  });
  assert.equal(nearest.media.videoId, ID, "多层都有时认离卡片最近的那层");

  for (const fiber of [
    null,
    fiberOf({ itemId: "abc" }),
    fiberOf({ itemId: null }),
    fiberOf({ itemId: 12 }),
  ]) {
    const card = readCard(fiber);
    assert.equal(card.media.videoId, null);
    assert.equal(card.media.url, null);
    assert.equal(card.media.publicUrlSource, null);
  }

  assert.equal(
    readCard(fiberOf({ itemId: ID, content_title: 123 })).media.title,
    null,
    "标题不是字符串也不崩",
  );
  ok("读页：认最近一层；没数据、号不对不瞎填");
}

// ── 号不变：有数据和没数据是同一张卡（不然老卡片全换号，水位对不上）──
{
  const withData = readCard(fiberOf({ itemId: ID, content_title: "标题" }));
  const without = readCard(null);
  assert.equal(
    messageFingerprint(row(withData)),
    messageFingerprint(row(without)),
    "补上的字段不进指纹",
  );
  const bare = { author: "" };
  const coverOnly = readCard(null, bare),
    coverData = readCard(fiberOf({ itemId: ID }), bare);
  assert.equal(
    messageFingerprint(row(coverData)),
    messageFingerprint(row(coverOnly)),
    "没作者的卡片也一样，还是靠封面认",
  );
  const shape = (media) => ({
    sender: "incoming",
    kind: "video",
    text: "",
    media,
    order: 0,
    orderMode: "relative",
    latestEndVerified: true,
  });
  const first = new MessageIdentityTracker().identify("c", [
    shape(without.media),
  ]);
  const again = new MessageIdentityTracker().identify("c", [
    shape(withData.media),
  ]);
  assert.equal(first[0].id, again[0].id, "换上新代码后同一张老卡片号不变");
  ok("消息号：补上作品号后老卡片不换号");
}

// ── 打开卡片：有号就不点；图文标记带回去 ──
const MSG = `msg:${"a".repeat(64)}`;
function openCard(media) {
  const page = {
    locator: () => ({
      count: async () => 1,
      click: async () => assert.fail("有作品号就不该点卡片"),
    }),
    url: () => "https://www.douyin.com/chat",
  };
  const fake = {
    controller: {
      source: "dsh-chat",
      withPage: (fn) => fn(page),
      limits: () => assert.fail("有作品号不用查额度"),
    },
    select: async () => ({ contact: {}, flags: {} }),
    stableConversation: async () => ({ messages: [] }),
    markMessages: async () => {},
    publicMessages: () => [
      {
        id: MSG,
        media: { type: "shared-work", safeOpenSelector: "x", ...media },
      },
    ],
  };

  return ChatBrowser.prototype.openSharedVideo.call(fake, "r", MSG, {
    allowed: true,
  });
}

{
  const r = await openCard({
    videoId: ID,
    url: `https://www.douyin.com/video/${ID}`,
    publicUrlSource: "card-data",
    isPhotoGallery: false,
  });
  assert.equal(r.videoId, ID);
  assert.equal(r.url, `https://www.douyin.com/video/${ID}`);
  assert.equal(r.source, "card-data");
  assert.equal(r.opened, false);
  assert.equal(
    (
      await openCard({
        videoId: ID,
        url: "https://www.douyin.com/video/1",
        isPhotoGallery: true,
      })
    ).isPhotoGallery,
    true,
    "图文标记要带回去，不然当视频去放",
  );
  ok("打开：有作品号不点卡片，直接给链接");
}

// ── observeMessage 全程：轮次过期自己开、采样、图文不放、开不出来照实说 ──
{
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "cardfiber-"));
  const ME = "conv:1";
  const media = (extra = {}) => ({
    type: "shared-work",
    videoId: ID,
    url: `https://www.douyin.com/video/${ID}`,
    title: "标题",
    author: "作者",
    isPhotoGallery: false,
    publicUrlSource: "card-data",
    ...extra,
  });
  let card = media();
  const browser = {
    listContacts: async () => ({ contacts: [] }),
    sendMessage: async () => ({}),
    readConversation: async () => ({
      messages: [
        { id: MSG, sender: "incoming", kind: "video", text: "", media: card },
      ],
    }),
    captureMessage: async (id, messageId) => ({
      conversation: { id },
      messageId,
      frames: [{ mimeType: "image/jpeg", data: "cover" }],
    }),
    openSharedVideo: async () => ({
      opened: false,
      videoId: card.videoId,
      url: card.url,
      source: card.publicUrlSource,
      isPhotoGallery: card.isPhotoGallery,
    }),
  };
  const svc = new ChatService({ browser, config: {}, agent: {}, stateDir });
  svc.policy.allowlist = [
    {
      id: ME,
      name: "老爹",
      followed: true,
      mutual: true,
      isGroup: false,
      verifiedAt: new Date().toISOString(),
    },
  ];
  fs.writeFileSync(svc.policyFile, JSON.stringify(svc.policy));
  const calls = [];
  let ensured = 0,
    allowAfterEnsure = true;
  const inspector = {
    source: "dsh",
    limits: () => ({
      state: () => ({
        allowed: false,
        reason: "本轮刷视频时间已用完，请显式开始新一轮。",
      }),
      ensureSession: (source) => {
        ensured += 1;
        assert.equal(source, "dsh");

        return allowAfterEnsure
          ? { allowed: true }
          : { allowed: false, reason: "当前不在允许刷视频的时间段。" };
      },
    }),
    execute: async (name, args, options) => {
      calls.push(name);

      if (name === "douyin_open_video") assert.equal(args.url, card.url);
      if (name === "douyin_observe") assert.equal(options?.noAudio, true, "看卡片不转写音频：转出来没人用，白等约 20 秒");
      if (name === "douyin_observe")
        return {
          state: { video: { id: card.videoId } },
          observation: { videoId: card.videoId },
          frames: [
            { mimeType: "image/jpeg", data: "f1" },
            { mimeType: "image/jpeg", data: "f2" },
            { mimeType: "image/jpeg", data: "f3" },
          ],
        };

      return {};
    },
    pauseForLimits: async () => {},
  };
  svc.inspectorPromise = Promise.resolve(inspector);

  try {
    const r = await svc.observeMessage(ME, MSG);
    assert.equal(ensured, 1, "过期的轮次先自己开");
    assert.deepEqual(calls, [
      "douyin_open_video",
      "douyin_observe",
      "douyin_pause",
    ]);
    assert.equal(r.frames.length, 4, "封面 + 三张实际画面");
    assert.equal(
      r.understandingScope,
      "card-cover-and-three-second-video-sampling",
    );
    assert.equal(r.sharedWork.videoId, ID);
    ok("observe：轮次过期也能看，拿到封面和三张实际画面");
    // 她把 opened:false 读成「卡片没打开」：没点卡片时 note 要说清楚；真点开的不说
    assert.match(r.note, /没点卡片.*opened 是 false，不是没打开/);
    {
      const realOpen = browser.openSharedVideo;
      browser.openSharedVideo = async (...args) => ({ ...(await realOpen(...args)), opened: true });
      const clicked = await svc.observeMessage(ME, MSG);
      assert.doesNotMatch(clicked.note, /没点卡片/);
      browser.openSharedVideo = realOpen;
    }
    ok("observe：没点卡片时 note 说明 opened:false 的意思");
    // 封面截图超时（11-07 05:17 真碰到）：有作品链接就接着看视频，照实说封面没截到
    {
      const realCapture = browser.captureMessage;
      browser.captureMessage = async () => { throw new Error("page.screenshot: Timeout 5000ms exceeded."); };
      calls.length = 0;
      const noCover = await svc.observeMessage(ME, MSG);
      assert.deepEqual(calls, ["douyin_open_video", "douyin_observe", "douyin_pause"], "封面没截到也接着看");
      assert.equal(noCover.frames.length, 3, "只有三张实际画面");
      assert.match(noCover.note, /封面这次没截到/);
      assert.equal(noCover.understandingScope, "card-cover-and-three-second-video-sampling");
      const cardBefore = card;
      card = media({ url: null, videoId: null });
      await assert.rejects(svc.observeMessage(ME, MSG), /page\.screenshot/, "没有作品链接时照实报错");
      card = cardBefore;
      browser.captureMessage = realCapture;
      ok("observe：封面截不到也能看视频，没有链接才报错");
    }


    calls.length = 0;
    card = media({ isPhotoGallery: true });
    const gallery = await svc.observeMessage(ME, MSG);
    assert.deepEqual(calls, [], "图文不去放视频");
    assert.match(gallery.note, /图文/);
    ok("observe：图文作品不去放");

    calls.length = 0;
    card = media();
    allowAfterEnsure = false;
    const denied = await svc.observeMessage(ME, MSG);
    assert.deepEqual(calls, []);
    assert.match(
      denied.note,
      /不在允许刷视频的时间段/,
      "开不出来的真实原因告诉她",
    );
    ok("observe：开不出来照实说原因");
  } finally {
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
}

// ── capture：noAudio 真的不录音；不带它照旧录（2026-11-07 cardaudio）──
{
  const { BrowserController } = await load("core.mjs");
  const run = async (options) => {
    let audioCalls = 0;
    const fake = {
      source: "verification",
      state: async () => ({ video: { id: "1", live: false, paused: false, time: 0, viewport: { x: 0, y: 0, width: 0, height: 0 } } }),
      checkVideoLimits: async () => {},
      observeAudio: async () => { audioCalls += 1; return { text: "" }; },
    };
    const result = await BrowserController.prototype.capture.call(fake, 3, undefined, options);
    return { audioCalls, result };
  };
  const quiet = await run({ noAudio: true });
  assert.equal(quiet.audioCalls, 0, "noAudio 不录");
  assert.match(quiet.result.observation.note, /这次没有录音/);
  assert.equal((await run({})).audioCalls, 1, "她自己 douyin_observe 照旧录音转写");
  ok("capture：看卡片不录音，她自己采样照旧");
}

// ── connect：去具体作品页时不先开推荐页（冷启动 49.5 秒 → 12.4 秒）；她刷推荐流照旧 ──
{
  const { BrowserController } = await load("core.mjs");
  const run = async (options) => {
    const visited = [];
    const page = {
      url: () => "about:blank", isClosed: () => false, evaluate: async () => "deepseek-douyin-dsh",
      setDefaultTimeout: () => {}, setDefaultNavigationTimeout: () => {},
    };
    const fake = {
      source: "dsh", page: null, attachAwemeListener: () => {},
      browser: { isConnected: () => true, contexts: () => [{ pages: () => [page] }] },
      navigate: async (url) => { visited.push(url); },
    };
    await BrowserController.prototype.connect.call(fake, undefined, options);
    return visited;
  };
  assert.deepEqual(await run({ skipFeed: true }), [], "空白页 + 马上去作品页：不开推荐页");
  assert.equal((await run()).length, 1, "其他情况照旧先开推荐页");
  ok("connect：去作品页不先开推荐页，刷推荐流照旧");
}

// ── 诊断记录：写不进去也不影响工具，不记内容 ──
{
  const { traceTool } = await load("tool-timing.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cardtrace-"));
  try {
    traceTool(dir, { name: "douyin_observe", source: "dsh", queueMs: 5, runMs: 7, error: new Error("第一行\n第二行不要") });
    const row = JSON.parse(fs.readFileSync(path.join(dir, "tool-timing.jsonl"), "utf8"));
    assert.equal(row.queueMs, 5); assert.equal(row.error, "第一行");
    traceTool(path.join(dir, "不存在", "目录"), { name: "x", source: "y", queueMs: 0, runMs: 0 });
    ok("诊断记录：只记耗时和报错首行，写不进去不抛错");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

console.log(`全部通过（${passed} 组）`);
process.exit(0);

// 「我有什么」（src/what-i-have.js）和「叫醒、闲着的提示里不再列菜单」的测试。
// 只用临时目录里的家、厨房和读书笔记，不碰活的 共享/家/。跑法：node scripts/test-what-i-have.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { whatIHave, changeBlock, doingFacts, homeFacts, kitchenFacts, readingFacts, TITLE } from '../src/what-i-have.js';
import { addItems } from '../src/kitchen.js';
import { HOME_DIR_NAME } from '../src/home.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOOLSET = fs.readFileSync(path.join(ROOT, 'workspace', '工具集.md'), 'utf8');
let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'what-i-have-'));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const chars = (s) => [...String(s).trim()].length;
// 菜单 / 推荐 / 排序 / 引用老大的说法：清单里一句都不该有
const MENU_WORDS = ['可以去', '比如', '都行', '推荐', '乐子', '老大说过', '他说过', '最好', '先去', '建议'];
const NOW = Date.UTC(2026, 10, 4, 4);

try {
  {
    const r = whatIHave(tmp, 'fish', { toolsetText: TOOLSET });
    assert.ok(r.text.startsWith(TITLE));
    assert.ok(!fs.existsSync(path.join(tmp, HOME_DIR_NAME, '厨房.json')), '厨房没开过：不替她种厨房');
    assert.equal(kitchenFacts(tmp), '');
    for (const w of MENU_WORDS) assert.ok(!r.text.includes(w), `清单里不该有「${w}」`);
    ok('整份清单：标题在前，只摆事实，没有菜单 / 推荐 / 「老大说过」；厨房没开过就不提、也不替她种');
  }

  {
    const r = whatIHave(tmp, 'fish', { toolsetText: TOOLSET });
    assert.ok(!/身体里：|脑子里：|海马体|心脏/.test(r.text), '身体、脑区先不放');
    assert.match(homeFacts(), /^家：灯塔的家，塔底到塔顶 \d+ 层、\d+ 处屋子（home 看）$/);
    assert.ok(!/圆客厅|壁炉/.test(r.text), '屋子陈设不逐间列');
    ok('短：没有身体和脑区，家一行（屋子 home 看）');
  }

  {
    addItems(tmp, 'owner', [{ name: '牛奶', qty: 1, unit: '盒' }], { now: NOW, skewMs: 0 });
    const k = kitchenFacts(tmp, NOW, { skewMs: 0 });
    assert.match(k, /^厨房：.*冰箱.*都有东西.*（kitchen 看）$/);
    assert.ok(!/牛奶|\d+ ?(盒|毫升)/.test(k), '一行，只说哪几处有东西，不逐样、不写数量');
    ok('厨房：开过之后一行，哪几处有东西、桌上剩几道菜（kitchen 看）');
  }

  {
    const dir = path.join(tmp, '读书');
    fs.mkdirSync(dir, { recursive: true });
    const old = path.join(dir, '旧书.md');
    fs.writeFileSync(old, 'x');
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400e3);
    fs.utimesSync(old, tenDaysAgo, tenDaysAgo);
    assert.equal(readingFacts(dir), '', '十天没动的不算在读');
    fs.writeFileSync(path.join(dir, '小王子.md'), 'x');
    assert.equal(readingFacts(dir), '在读《小王子》');
    const r = whatIHave(tmp, 'fish', { toolsetText: TOOLSET, readingDir: dir, kitchenOpts: { skewMs: 0 } });
    assert.match(r.text, /· 最近在做的：在读《小王子》/);
    assert.ok(chars(r.text) <= 400, `整份 400 字以内（现在 ${chars(r.text)}）`);
    ok('最近在做的：脑子里 日子/读书/ 最近动过的那本；连厨房、读书一起整份 400 字以内');
  }

  {
    const fish = doingFacts(TOOLSET, 'fish');
    const sister = doingFacts(TOOLSET, 'sister');
    assert.ok(fish.includes('刷抖音'));
    assert.ok(sister.includes('刷抖音'), '2026-11-20 起姐姐也能刷抖音（新层全套）');
    assert.ok(sister.includes('茶柜（随时能泡）') && fish.includes('茶柜（随时能泡）'), '2026-11-04：茶随时能泡，两人都有');
    assert.ok(fish.includes('找姐姐') && sister.includes('找妹妹'), '称呼按看的人换');
    assert.ok(fish.includes('找老爹或去群里说话') && sister.includes('找老大或去群里说话'), '2026-11-05：找他那条按各自的叫法（没定过妹妹老爹、姐姐老大）');
    for (const w of ['逛 B 站', '上网', '读书', '读谱', '写碎碎念', '合写小说', '拍照', '下厨']) {
      assert.ok(fish.includes(w), `妹妹有 ${w}`);
      assert.ok(sister.includes(w), `姐姐有 ${w}`);
    }
    assert.ok(!fish.some((x) => /看不懂|同一个你|签名|梗本|翻聊天记录/.test(x)), '说明性的条目不算会做的事');
    assert.ok(fish.indexOf('找老爹或去群里说话') < fish.indexOf('逛 B 站') && fish.indexOf('逛 B 站') < fish.indexOf('写碎碎念'), '照工具集原来的顺序');
    assert.match(whatIHave(tmp, 'sister', { toolsetText: TOOLSET }).lines[0], /^· 会做的事：找老大或去群里说话、/);
    ok('会做的事：从工具集按 🐳 / 📖 筛出来换成短名，一行，照原来的顺序，不排序');
  }

  {
    const a = whatIHave(tmp, 'fish', { toolsetText: TOOLSET, now: NOW, kitchenOpts: { skewMs: 0 } });
    assert.equal(changeBlock(null, a), a.text, '第一次：整份');
    assert.equal(changeBlock(a.lines, a), '', '没变：不发');
    const b = { ...a, lines: [...a.lines.filter((l) => !l.startsWith('· 厨房')), '· 厨房：米缸都有东西（kitchen 看）'] };
    const d = changeBlock(a.lines, b);
    assert.match(d, /【我有什么 · 之后变了的】/);
    assert.match(d, /米缸都有东西/);
    assert.match(d, /不再是：厨房：冰箱/);
    assert.ok(d.length < a.text.length / 2, '改了一行只发那一行');
    const c = { text: '【我有什么】x\n· 全新\n\n', lines: ['· 全新'] };
    assert.equal(changeBlock(a.lines, c), c.text, '改动超过六成：整份');
    ok('每个会话给一次：没变不发，改了只发改了的几行，改太多整份');
  }

  {
    const bridge = read('src/bridge.js');
    const sister = read('sister/sister.mjs');
    const freedom = read('src/freedom.js');
    assert.match(bridge, /import \{ whatIHave \} from '\.\/what-i-have\.js'/);
    assert.match(bridge, /freshDiffV2\(key, 'whatIHave'/);
    assert.match(bridge, /readingDir: path\.join\(WHALE_BRAIN\.days, '读书'\)/);
    assert.match(sister, /import \{ whatIHave, changeBlock as haveChangeBlock \} from '\.\.\/src\/what-i-have\.js'/);
    assert.match(sister, /readingDir: path\.join\(SISTER_BRAIN\.days, '读书'\)/);
    assert.match(sister, /st\.haveShown = null;/, '姐姐换新会话时整份重给');
    assert.match(sister, /haveChangeBlock\(whole \? null : prev\.lines, have\)/);
    ok('接线：妹妹每个会话走 freshDiffV2，姐姐走 changeBlock，换新会话整份重给，各读各的读书笔记');

    // 改过的那几句：原来的菜单一句都不能留
    const GONE = [
      [bridge, '插不上、没兴趣、或者已经聊完了，也可以自己去找点事做'],
      [bridge, 'github.com/trending'],
      [bridge, '划走去忙自己的（刷视频、写碎碎念、发呆都行）'],
      [bridge, '然后去做点别的——qq_explore'],
      [bridge, '· 还想刷抖音 → douyin_watch_start'],
      [bridge, '· 不想玩了也行：去群里看看、找主人说话、写碎碎念'],
      [bridge, '想去群里翻翻大家在聊什么（qq_get_recent_messages）、找主人说句话、写两句碎碎念都行'],
      [bridge, '你准备去干别的（刷视频、看群、写本子、发呆）'],
      [bridge, '找个话题、分享你刚看到的、问一句都行'],
      [freedom, '找老大、刷抖音、写东西、发呆、接着睡都行'],
      [sister, '想玩的话下面这些也都可以'],
      [sister, '想干什么你自己定：找人说话、逛逛、读首歌的谱'],
      [sister, '想干什么你自己定：找人说话、逛逛、写点东西']
    ];
    for (const [src, s] of GONE) assert.ok(!src.includes(s), `不该还有：${s}`);

    // 更一般的：给她看的字符串里，不该有三样以上的「做 A、做 B、做 C」连着列（注释不算）
    const ACTS = '(?:刷抖音|刷视频|写碎碎念|找主人|找老大|去群里看看|发呆|写东西|逛逛|上网逛|看星星|读谱|找人说话)';
    const LIST_RE = new RegExp(`${ACTS}[^。\\n]{0,12}[、，/]${ACTS}[^。\\n]{0,12}[、，/]${ACTS}`);
    const offenders = [];
    for (const [name, src] of [['bridge.js', bridge], ['sister.mjs', sister], ['freedom.js', freedom]]) {
      src.split('\n').forEach((l, i) => {
        if (/^\s*(\*|\/\*)/.test(l)) return;
        const code = l.replace(/\/\/.*$/, '');
        if (LIST_RE.test(code)) offenders.push(`${name}:${i + 1} ${code.trim().slice(0, 80)}`);
      });
    }
    assert.deepEqual(offenders, [], `还有菜单式的句子：\n${offenders.join('\n')}`);

    // 改过的提示里保留了「她自己定」
    // 2026-12-02 跟上 11-21 改动：主动机会改由激素叫醒（hormone-wake.js），原因那句换成「没人找你，是你自己想来看看」；「你自己定」不变
    assert.match(bridge, /【主动机会】\$\{key\}\\n原因：没人找你，是你自己想来看看。[^`]*做什么、做不做，你自己定。/);
    assert.match(bridge, /【抖音今天刷够了】\$\{what\}\\n接下来做什么、跟不跟\$\{OWN\(\)\}说今天看了些什么，你自己定。/);
    assert.match(sister, /\[干什么、干不干，你自己定；手边有什么见【我有什么】。写法：/);
    ok('改过的提示：原来的菜单一句不剩，没有三样连着列的活动清单，只说「你自己定」');
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\n${passed} 组全过`);

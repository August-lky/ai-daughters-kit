// 她们的状态：实际在哪、3D 里站哪、文字怎么说、拍照背景取哪张，四处要对得上（2026-11-08 老大：「检查一下避免又出现这个 bug」）。
// 全部读同一份「在哪」，这里把每一种位置都过一遍；临时目录，不碰真家。
// 户型或家具改了，这里的「参考图比图纸旧」会报错，重新渲染：
//   打开 http://localhost:3199/home3d.html（preview_start home3d-dev），在页面里执行
//   const m = await import('/home3d/photo-refs.js');
//   await m.renderPhotoRefs(window.__home3d, (key, data) => fetch('/__save-ref?key=' + key, { method: 'POST', body: data }));
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { placeOf, LAYOUT, ROOM_SPOTS } from '../public/home3d/logic.js';
import { ROOMS } from '../public/home3d/interior.js';
import { SEATS } from '../public/home3d/interior.js';
import { photoViews, photoViewOf } from '../public/home3d/photo-views.js';
import { spotIn, faceIn, photoScene } from '../src/home-space.js';
import { HOUSE, ROOM_IDS, HOME_DIR_NAME, placeFor, reportWhere, goTo, fallAsleep, placeText, readWhere, roomNow, sitDown, lookAround, homeLine } from '../src/home.js';
import { layoutRefFile, writesElsewhere, buildPrompt, sceneOf, timeLine, TAIL_LINE } from '../src/photo.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'home-sync-'));
let n = 0;
const ok = (m) => { n++; console.log(`  ✓ ${m}`); };

const place3d = (where, side = 0) => placeOf(where, side, LAYOUT, { open: ROOMS[where.room]?.floor ?? null, rooms: ROOMS });
const near = (a, b, msg) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6, `${msg}：${a} ≠ ${b}`);

/** 3D 里她站的地方 = 她被告诉的地方 = 拍照取景的地方，脸朝向也一样。 */
function sameEverywhere(where, label) {
  const p = place3d(where), v = photoViewOf(where.room, where), s = spotIn(where.room, where);

  assert.ok(v, `${label}：没有取景`);

  if (p.lying && ROOMS[where.room]?.bed) assert.ok(Math.hypot(p.at[0] - s[0], p.at[2] - s[1]) < 0.15, `${label} 床上`); // 躺在床当中，比床心偏 0.1
  else near([p.at[0], p.at[2]], s, `${label} 3D ≠ 她被告诉的`);

  near(s, v.at, `${label} 她被告诉的 ≠ 拍照取景`);

  if (!p.lying) assert.equal(faceIn(where.room, where), v.face, `${label} 朝向`);
}

{
  for (const id of ROOM_IDS) assert.ok(ROOMS[id] || ROOM_SPOTS[id], `${id}：家里有这屋，3D 没有`);
  for (const [id, r] of Object.entries(ROOMS)) if (HOUSE.rooms[id]) assert.equal(place3d({ room: id }).floor, r.floor, `${id} 楼层`);

  ok('家里每间屋 3D 都有，楼层一致');
}

{
  for (const id of ROOM_IDS) sameEverywhere({ room: id }, id);
  for (const s of SEATS) {
    const w = { room: s.room, spot: s.n };

    if (ROOMS[s.room]) { sameEverywhere(w, s.n); near(spotIn(s.room, w), s.at, `${s.n} 没坐到自己的座位上`); } else { const p = place3d(w), v = photoViewOf(s.room, w); near([p.at[0], p.at[2]], s.at, `${s.n} 3D 没坐到位`); near(v.at, s.at, `${s.n} 拍照取景 ≠ 座位`); }
    assert.equal(place3d(w).sitting, true, `${s.n} 3D 里没坐着`);
  }

  // 11-10 两人同坐一个只能坐一人的座位：后坐的往前靠、抬高，不叠在同一点
  { const seat = SEATS.find((s) => s.n === '晃晃椅'), w = { room: seat.room, spot: seat.n, shared: true }, a = place3d(w, 0), b = place3d(w, 1), f = (seat.face * Math.PI) / 180;

    assert.ok(a.at[1] > b.at[1] + 0.1, '后坐的高一点');
    assert.ok(Math.hypot(a.at[0] - b.at[0], a.at[2] - b.at[2]) > 0.25, '不叠在同一点');
    assert.ok((a.at[0] - b.at[0]) * Math.sin(f) - (a.at[2] - b.at[2]) * Math.cos(f) > 0.2, '往座位朝向前靠');
    assert.ok(place3d({ ...w, shared: undefined }, 0).at[1] === b.at[1], '一个人坐时跟原来一样'); }

  for (const id of ['sisterRoom', 'fishRoom', 'owner']) sameEverywhere({ room: id, doing: 'sleep', spot: '床上' }, `${id} 床上`);

  ok('3D 站位 = 告诉她的位置 = 拍照取景：默认位置、每个座位、每张床');
}

{
  // 程序按在做的事放的位置：写的家具这间屋得真有
  const known = (room, spot) => {
    if (/^(火边|床上|灶台边|栏杆边|两间屋中间)/.test(spot)) return true;

    return Boolean(ROOMS[room]?.spots?.some(([re]) => re.test(spot)));
  };

  for (const who of ['fish', 'sister']) {
    for (const doing of ['sleep', 'watch', 'tea', 'douyin', 'cowatch', 'read', 'write', 'owner', 'house', 'sisters', 'group', 'idle']) {
      for (let h = 0; h < 24; h++) {
        const p = placeFor(who, doing, Date.UTC(2026, 10, 8, h));

        assert.ok(known(p.room, p.spot || ''), `${who} ${doing} ${h}点：${p.room} 的「${p.spot}」3D 里没有`);
        sameEverywhere({ room: p.room, spot: p.spot, doing }, `${who} ${doing}`);
      }
    }
  }

  ok('按在做的事放的位置：每句写的家具那间屋真有，四处一致');
}

{
  const r = fs.mkdtempSync(path.join(tmp, 'a-')), t0 = Date.UTC(2026, 10, 8, 6);
  const shown = (w) => `${HOUSE.rooms[w.room].name} · ${w.pose || w.text}`; // 3D 名牌和信息卡的写法（main.js / ui.js）

  fs.mkdirSync(path.join(r, HOME_DIR_NAME), { recursive: true });
  // 刚挪过去：名牌和她自己看到的一样
  goTo(r, 'fish', 'kitchen', { why: '擦灶台', now: t0 });
  const w1 = readWhere(r, 'fish');

  assert.equal(shown(w1), '厨房 · 擦灶台');
  assert.match(lookAround(r, 'sister', t0), /妹妹在厨房（擦灶台）/, '对方看到的跟 3D 名牌同一句');
  assert.match(homeLine(r, 'sister', t0).text, /妹妹在厨房（擦灶台/);
  assert.equal(roomNow(r, 'kitchen', t0).people[0].text, '擦灶台');
  // 不写原因地挪过去：不把上一句（比如「睡着」）带过去
  reportWhere(r, 'sister', 'sleep', t0);
  goTo(r, 'sister', 'living', { now: t0 + 60e3 });
  assert.equal(readWhere(r, 'sister').text, '待着');
  // 守灯：人不在灯跟前不写守灯
  goTo(r, 'fish', 'kitchen', { why: '擦灶台', now: t0 });
  assert.notEqual(reportWhere(r, 'fish', 'watch', t0 + 60e3).text, '守灯');
  goTo(r, 'fish', 'watchRoom', { why: '上去', now: t0 + 2 * 60e3 });
  assert.equal(reportWhere(r, 'fish', 'watch', t0 + 3 * 60e3).text, '守灯');
  ok('文字：3D 名牌、她自己、对方看到的是同一句；旧话不跟着挪，人不在灯跟前不写守灯');
}

{
  const r = fs.mkdtempSync(path.join(tmp, 'b-')), t0 = Date.UTC(2026, 10, 8, 6);

  fs.mkdirSync(path.join(r, HOME_DIR_NAME), { recursive: true });
  // 原地睡着：写着靠在火边睡着，3D 里不能站着
  goTo(r, 'fish', 'living', { why: '烤火', now: t0, spot: '火边' });
  fallAsleep(r, 'fish', { where: 'here', now: t0 + 60e3 });
  const w = readWhere(r, 'fish');

  assert.equal(w.pose, '靠在火边睡着了');
  assert.equal(placeText(w), '圆客厅，靠在火边睡着了');
  assert.equal(place3d(w).lying, true, '3D 躺倒');
  assert.equal(roomNow(r, 'living', t0 + 60e3).people[0].text, '靠在火边睡着了', '屋子卡片跟名牌同一句');
  // 坐着睡着：还在那张椅子上
  goTo(r, 'sister', 'sisterRoom', { why: '歇着', now: t0, spot: '晃晃椅上' });
  fallAsleep(r, 'sister', { where: 'here', now: t0 + 60e3 });
  const s = readWhere(r, 'sister');

  assert.equal(s.room, 'sisterRoom');
  assert.ok(place3d(s).lying, '卧室原地睡下算回床');
  // 床上：躺着，位置和拍照一致
  reportWhere(r, 'fish', 'sleep', t0 + 2 * 60e3);
  sameEverywhere({ room: 'fishRoom', doing: 'sleep', spot: '床上' }, '床上');
  assert.equal(place3d({ room: 'gallery', doing: 'sleep' }).lying, true, '外廊睡着也躺着');
  // 一张床两个人：错开
  const a = placeOf({ room: 'fishRoom', doing: 'sleep', shared: true }, 0, LAYOUT, { open: 2, rooms: ROOMS }), b = placeOf({ room: 'fishRoom', doing: 'sleep', shared: true }, 1, LAYOUT, { open: 2, rooms: ROOMS });

  assert.notEqual(a.at[0], b.at[0]);
  sitDown(r, 'fish', '沙发', { now: t0 + 3 * 60e3 });
  sameEverywhere(readWhere(r, 'fish'), '坐沙发');
  ok('睡着：写的和 3D 的姿势一致，挤一张床错开');
}

{
  const dir = path.join(ROOT, HOME_DIR_NAME, '参考图'), views = photoViews(), keys = new Set(views.map((v) => v.key.toLowerCase()));

  assert.equal(keys.size, views.length, '参考图文件名撞了（Windows 不分大小写）');
  const plan = Math.max(...['plan.js', 'interior.js', 'photo-views.js'].map((f) => fs.statSync(path.join(ROOT, 'public', 'home3d', f)).mtimeMs));

  for (const v of views) {
    const f = path.join(dir, `${v.key}.jpg`);

    assert.ok(fs.existsSync(f), `少一张参考图：${v.key}`);
    assert.ok(fs.statSync(f).mtimeMs >= plan, `参考图比图纸旧：${v.key}（重新渲染，见文件开头）`);
  }

  assert.ok(layoutRefFile(ROOT, 'fishroom', { spot: '弧形大沙发' }).endsWith('fishroom-0.jpg'));
  assert.ok(layoutRefFile(ROOT, 'fishRoom', { doing: 'sleep' }).endsWith('fish_room-bed.jpg'));
  assert.equal(layoutRefFile(tmp, 'kitchen', null), '', '没有图就不带');
  ok(`参考图：${views.length} 个取景都有图，不比图纸旧，按她在哪挑得对`);
}

{
  assert.equal(writesElsewhere('窝在沙发上抱着靠枕', 'fishroom'), false);
  assert.equal(writesElsewhere('在厨房长桌边吃面', 'kitchen'), false);
  assert.equal(writesElsewhere('在沙滩上踩水', 'kitchen'), true);
  assert.equal(writesElsewhere('在读书层翻书', 'kitchen'), true);
  const p = buildPrompt({ who: 'fish', kind: 'selfie', what: '笑', scene: '厨房', layoutRef: 2 });

  assert.match(p, /图2是这间屋子的三维布局示意图/);
  assert.ok(p.indexOf('图2是这间屋子') < p.indexOf('场景：'));
  assert.match(p, /脸（最要紧）：蓝发女孩的脸完全照设定图的二次元/);
  assert.ok(p.indexOf('脸（最要紧）') > p.indexOf('画风：'), '压脸那段在画风后面');
  assert.doesNotMatch(buildPrompt({ who: 'fish', what: '笑', style: 'real', layoutRef: 2 }), /脸（最要紧）/, '她自己要写实就不压');
  assert.doesNotMatch(buildPrompt({ who: 'fish', what: '笑' }), /脸（最要紧）/, '没带图不多写');
  assert.ok(p.includes(TAIL_LINE), '妹妹入镜点明一条尾巴');
  assert.doesNotMatch(buildPrompt({ who: 'sister', kind: 'selfie', what: '笑' }), /布局示意图|尾巴：/, '不带图不提；姐姐自拍没有尾巴那句');
  assert.ok(buildPrompt({ who: 'sister', kind: 'them', what: '笑' }).includes(TAIL_LINE), '姐姐拍妹妹');
  const r = fs.mkdtempSync(path.join(tmp, 'c-')), t0 = Date.UTC(2026, 10, 8, 6);

  fs.mkdirSync(path.join(r, HOME_DIR_NAME), { recursive: true });
  sitDown(r, 'fish', '沙发', { now: t0 });
  const sc = sceneOf(r, 'fish', 'selfie', t0, '');

  assert.match(sc, /看鱼间的弧形大沙发/);
  assert.doesNotMatch(sc, /泡在海面下|鱼游过去/, '陈设不再列进去');
  assert.doesNotMatch(sc, /外面|潮/, '背景没有窗就不提外面');
  assert.equal(sceneOf(r, 'fish', 'selfie', t0, '自己写的场景'), '自己写的场景');
  assert.match(photoScene('reading', { spot: '朝海的窗台座' }), /朝海的大窗[^。]*镜头后面[^。]*也看不到窗外/, '坐窗台座面朝窗');
  assert.match(photoScene('fishroom', { spot: '弧形大沙发' }), /没有窗/);
  const noWin = timeLine(r, t0, 0, { noWindow: true });

  assert.match(noWin, /背景里没有窗/);
  assert.doesNotMatch(noWin, /窗外/, '背景没窗就别提窗外');
  ok('提示词：带图才写布局那段，排在场景前；另写地方就不带；陈设不再列进背景');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`状态同步 ${n} 组全过`);

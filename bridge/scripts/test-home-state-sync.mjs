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
import { placeOf, LAYOUT, ROOM_SPOTS, OUTDOOR_PLACES, reclineOf } from '../public/home3d/logic.js';
import { freeOffset, bodyBlocked } from '../public/home3d/spot-free.js';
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

  for (const id of ['sisterRoom', 'fishRoom', 'sanmeiRoom', 'owner']) sameEverywhere({ room: id, doing: 'sleep', spot: '床上' }, `${id} 床上`); // 12-16 三妹的床

  ok('3D 站位 = 告诉她的位置 = 拍照取景：默认位置、每个座位、每张床');
}

{
  // 程序按在做的事放的位置：写的家具这间屋得真有
  const known = (room, spot) => {
    if (/^(火边|床上|灶台边|栏杆边|两间屋中间)/.test(spot)) return true;

    return Boolean(ROOMS[room]?.spots?.some(([re]) => re.test(spot)));
  };

  for (const who of ['fish', 'sister']) {
    for (const doing of ['sleep', 'watch', 'tea', 'douyin', 'cowatch', 'read', 'write', 'owner', 'house', 'sisters', 'sanmeiTalk', 'group', 'idle']) {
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

// 2026-12-16 老大：「三个人在长桌边吃番茄鸡蛋面，3D 里却站在灶台前」——spot 空着、只有那句话写了地方。家里全部排查一遍（样本都是在哪、动静、两边会话里真说过的话）。
// 认法在 logic.js 的 indoorPick / outdoorPick：3D、她看到的四周（spotIn）、拍照取景三处同一份。
const said = (room, text, who = 'fish', more = {}) => ({ room, spot: '', text, who, ...more });
const seatRow = (room, re) => ROOMS[room].spots.findIndex(([r]) => String(r) === String(re));
const rowOf = (room, w) => { const v = photoViewOf(room, w); const m = /-(\d+)(?:-|$)/.exec(v.key.replace(/^[a-z_]+/, '')); return m ? Number(m[1]) : -1; };
/** 几个人挤一处：照 people.js 的办法（3D 里半米内就标 together）错开，返回每个人的 placeOf。 */
const crowd = (ws) => { const base = ws.map((w) => place3d(w));

  return ws.map((w, k) => placeOf({ ...w, together: base.some((b, j) => j !== k && Math.hypot(b.at[0] - base[k].at[0], b.at[2] - base[k].at[2]) < 0.5) }, { fish: 0, sister: 1, sanmei: 2 }[w.who], LAYOUT, { open: ROOMS[w.room]?.floor ?? null, rooms: ROOMS, freeOff: freeOffset })); };
const apart = (ps, label) => { for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) assert.ok(Math.hypot(ps[i].at[0] - ps[j].at[0], ps[i].at[2] - ps[j].at[2]) > 0.35, `${label}：第 ${i + 1}、${j + 1} 个人叠在一起`);
  for (const p of ps) if (p.inside) assert.ok(!bodyBlocked(ROOMS[p.room].floor, p.at[0], p.at[2], p.at[1]), `${label}：有人插进家具里`); };

{ // 一、话里点了家具，3D 落在默认点
  const bench = seatRow('kitchen', /长凳|长桌/);

  for (const [room, text, who, row, sit] of [
    ['kitchen', '在长桌边吃番茄鸡蛋面', 'fish', bench, true], // 在哪-*.json 12-16 原样
    ['kitchen', '下厨房，热一碗冰箱里的鸡汤，坐长凳等米粉', 'sister', bench, true],
    ['kitchen', '下楼倒长桌上昨晚那杯可可，顺手把锅碗洗了', 'sister', seatRow('kitchen', /水槽|洗碗|[碗杯碟盘锅].{0,12}洗(?!手)|洗.{0,3}[碗杯碟盘锅]/), false], // 说了好几样认最后那样
    ['kitchen', '去厨房做晚饭', 'fish', ROOMS.kitchen.spots.length - 1, false],
    ['wc', '下楼上个厕所，二十六前回窗台座', 'sister', 1, false], // 一楼卫生间原来只认淋浴
    ['wc', '吃完了，憋得慌，去趟一楼卫生间', 'sister', 1, false],
    ['wc', '洗脸', 'fish', 2, false],
    ['bath', '在浴缸里泡澡（放了浴盐），洗头', 'fish', 0, true],
    ['bath', '在二楼淋浴间冲澡，洗头', 'fish', 1, false],
    ['bath', '跟她并排上二楼浴室刷牙', 'sister', 3, false],
    ['laundry', '去洗衣间开二号机', 'fish', 0, false],
    ['sisterRoom', '倒完垃圾洗手，上楼回屋换衣服，再去抱两人的脏衣', 'sister', ROOMS.sisterRoom.spots.length - 1, false],
    ['reading', '回窗台座坐着，等江豚、也等老爹到家', 'fish', 0, true]
  ]) {
    const w = said(room, text, who), p = place3d(w);

    assert.equal(rowOf(room, w), row, `${room}「${text}」认错了地方`);
    assert.equal(Boolean(p.sitting), sit, `${room}「${text}」${sit ? '该坐着' : '该站着'}`);
    sameEverywhere(w, text);
  }

  // 衣柜前（wardrobe.js 换衣服写的 spot）原来落在屋当中
  sameEverywhere({ room: 'fishRoom', spot: '衣柜前', who: 'fish' }, '衣柜前');
  assert.ok(Math.hypot(spotIn('fishRoom', { spot: '衣柜前' })[0] - ROOMS.fishRoom.spot[0], spotIn('fishRoom', { spot: '衣柜前' })[1] - ROOMS.fishRoom.spot[1]) > 1, '衣柜前不在屋当中');
  ok('话里点的家具（长桌、长凳、水槽、灶台、马桶、洗手池、浴缸、淋浴、洗衣机、衣柜、窗台座）：3D、四周、拍照同一处');
}

{ // 二、姿势：说吃饭喝茶看书坐着却站着；说回屋躺下却站着；睡着平躺在地上
  for (const [room, text, who] of [['living', '去客厅坐会儿，等汤好', 'fish'], ['living', '跟姐姐一起喝下午茶', 'fish'], ['reading', '吃完早饭上来，靠窗坐着等中午', 'fish'], ['fishroom', '跟妹妹一起喝下午茶', 'sister'], ['kitchen', '下楼吃早饭，看姐姐熬的粥', 'fish'], ['watchRoom', '上值班室，坐她旁边，陪她守灯', 'sister'], ['owner', '在老大屋里喝下午茶', 'fish']]) {
    const w = said(room, text, who);

    assert.ok(place3d(w).sitting, `${room}「${text}」该坐着`);
    sameEverywhere(w, text);
  }

  for (const [room, text] of [['kitchen', '坐僵了，下楼走走，顺手把洗好的碗收了'], ['kitchen', '上完厕所去厨房切肉'], ['living', '吃撑了，跟她出去门廊站会儿消消食']]) assert.ok(!place3d(said(room, text)).sitting, `${room}「${text}」站着`);

  for (const text of ['回屋躺下，明早再起', '交班了，下楼睡', '回屋躺会儿，下午起来泡米粉']) { const w = said('fishRoom', text);

    assert.ok(place3d(w).lying, `「${text}」该躺床上`);
    sameEverywhere(w, text);
    assert.match(photoViewOf('fishRoom', w).key, /-bed$/, `「${text}」拍照也在床上`); }

  for (const text of ['刚睡醒', '下楼去姐姐屋拿叠好的床单', '上楼去叫她，这回是真的该起了']) assert.ok(!place3d(said('sisterRoom', text)).lying, `「${text}」不躺`);

  // 值班室没有床：睡着了、说了躺一会儿，躺到自己那把躺椅上放倒（原来平躺在地上）；椅子也跟着放倒
  for (const who of ['fish', 'sister', 'sanmei']) { const w = { room: 'watchRoom', who, doing: 'sleep' }, p = place3d(w);

    assert.ok(p.reclined && !p.lying, `${who} 值班室睡着在躺椅上`);
    sameEverywhere({ ...w, doing: undefined, asleep: true }, `${who} 值班室睡着`);
    assert.equal(reclineOf({ [who]: w }, ROOMS)[`watchRoom:${who}`], true, `${who} 的躺椅放倒了`); }

  assert.ok(place3d(said('watchRoom', '上楼回值班室，裹毯子接着睡')).reclined, '说了接着睡：躺椅放倒');
  ok('姿势：吃喝看书坐着、走走站着、回屋躺下在床上、值班室睡着在躺椅上');
}

{ // 三、外面：活动写的 spot、她那句话
  for (const [room, spot, name] of [['meadow', '长椅上', '草地上的长椅'], ['beach', '躺垫上', '沙滩躺垫'], ['lookout', '长椅上', '望海崖的长椅']]) { // activity 晒太阳写的 spot 原来对不上名字，站在默认点
    const w = { room, spot, who: 'fish' }, p = place3d(w), at = OUTDOOR_PLACES[name].at;

    assert.ok(p.sitting && Math.hypot(p.at[0] - at[0], p.at[2] - at[1]) < 1e-6, `${room} ${spot} 坐到${name}`);
    sameEverywhere(w, `${room} ${spot}`);
  }

  assert.ok(place3d({ room: 'grove', spot: '吊床上', who: 'fish' }).reclined, '吊床上半躺着');

  for (const [room, text, who, name] of [['lamp', '上灯室跟她吃晚饭', 'sister', '灯室的躺椅'], ['lamp', '洗了手上楼，回灯室坐橘椅子', 'sister', '灯室的躺椅'], ['lamp', '在小圆几上吃清炒青菜', 'fish', '灯室的躺椅'], ['rooftop', '上天台收床单', 'fish', '晾衣架旁'], ['rooftop', '上屋顶找她，坐会儿再下去调汤', 'sister', '躺椅上'], ['terrace', '上露台坐会儿，晒晒下午的太阳', 'fish', '露台的椅子'], ['beach', '码完碗上完厕所，下沙滩找她，占那半块垫子', 'sister', '沙滩躺垫']]) {
    const w = said(room, text, who), mine = OUTDOOR_PLACES[name].seats?.[who] ?? OUTDOOR_PLACES[name].at, p = place3d(w);

    assert.ok(Math.hypot(p.at[0] - mine[0], p.at[2] - mine[1]) < 1e-6, `${room}「${text}」该在${name}`);
    sameEverywhere(w, text);
  }

  assert.ok(place3d(said('lamp', '上灯室跟她吃晚饭', 'sanmei')).sitting, '灯室有三妹的白懒人沙发了（12-16）：坐上去');
  assert.ok(!place3d(said('lamp', '上灯室，东窗边把窗台给她空着，站后头等她', 'sister')).sitting, '说了站着就站着');
  // 外廊：3D 一直坐自己那把，拍照和四周原来按外廊正南那一点算
  for (const who of ['fish', 'sister']) { sameEverywhere({ room: 'gallery', who }, `${who} 外廊`);
    assert.match(photoViewOf('gallery', { room: 'gallery', who }).key, new RegExp(`-${who}$`)); }

  assert.equal(place3d({ room: 'gallery', who: 'fish', chairsIn: true }).sitting, false, '椅子搬进值班室了：站着');
  ok('外面：晒太阳的长椅躺垫、吊床半躺、灯室吃饭坐躺椅、天台收床单在晾衣架、外廊坐自己那把，三处一致');
}

{ // 四、spot 写的是别屋的家具：认她那句话，再不行站这屋默认的地方，不乱落
  const k = ROOMS.kitchen, p = place3d({ room: 'kitchen', spot: '沙发', text: '待着', who: 'fish' });

  assert.ok(p.inside && Math.hypot(p.at[0] - k.spot[0], p.at[2] - k.spot[1]) < 1e-6, '厨房写沙发：站厨房默认的地方');
  sameEverywhere({ room: 'kitchen', spot: '沙发', text: '在长桌边吃面', who: 'fish' }, '厨房写沙发但话里是长桌');
  assert.ok(place3d({ room: 'kitchen', spot: '沙发', text: '在长桌边吃面', who: 'fish' }).sitting, '认话里的长桌，坐长凳');
  ok('spot 写了别屋的家具：认话里的，不行就站这屋默认的地方');
}

{ // 五、三个人挤一处：不叠、不插进家具；一个人时不挪
  for (const [room, text] of [['kitchen', '在长桌边吃番茄鸡蛋面'], ['living', '跟姐姐一起喝下午茶'], ['fishroom', '跟妹妹一起喝下午茶'], ['reading', '上读书层，坐她边上听她念'], ['kitchen', '下楼洗碗'], ['wc', '上厕所'], ['sisterRoom', '她今天说不了话，我上来屋里坐着陪她']]) apart(crowd(['fish', 'sister', 'sanmei'].map((who) => said(room, text, who))), `${room}「${text}」`);

  const solo = crowd(['fish', 'sister'].map((who) => said('sisterRoom', '我上来屋里坐着陪她', who)));

  assert.ok(solo[0].sitting && !solo[1].sitting, '晃晃椅只坐一个人：后来的站旁边');
  const alone = place3d(said('kitchen', '在长桌边吃番茄鸡蛋面', 'sister'), 1);

  assert.deepEqual([alone.at[0], alone.at[2]], spotIn('kitchen', said('kitchen', '在长桌边吃番茄鸡蛋面', 'sister')), '一个人坐长凳不往旁边挪');
  ok('几个人挤一处：长凳、坐垫、沙发、水槽、马桶前三个人都不叠、不插家具；只坐一人的座后来的站旁边；一个人不挪');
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

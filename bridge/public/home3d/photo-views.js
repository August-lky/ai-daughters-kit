// 拍照参考图的取景（2026-11-08 老大：自拍要带 3D 家的参考图）：她在家里能待的每个位置，手机举在哪、往哪拍。
// 纯数据，不依赖 Three.js。两边用同一份：photo-refs.js 在浏览器里照这个渲染图，src/photo.js 拍照时照这个挑图，所以 3D 里她站哪、照片背景就是哪。
import { ROOMS } from './interior.js';
import { LAYOUT, OUTDOOR_PLACES, ROOM_SPOTS } from './logic.js';

/** 跟生图的尺寸同比例（720×1280 竖拍）。off：手机离她多远（伸长胳膊），stand / sitUp：站着的眼高、坐下时眼比座面高多少。 */
export const PHOTO_CAM = Object.freeze({ w: 720, h: 1280, fov: 80, off: 0.6, stand: 1.45, sitUp: 0.62 });
/** 竖拍时画面左右的张角（度）：背景里左右多宽算拍得到。 */
export const PHOTO_HFOV = Math.round((2 * Math.atan(Math.tan((PHOTO_CAM.fov * Math.PI) / 360) * (PHOTO_CAM.w / PHOTO_CAM.h)) * 180) / Math.PI);

// fishroom（看鱼间）和 fishRoom（妹妹的屋）在 Windows 上是同一个文件名，存图的名字要分开
const fileKey = (room) => room.replaceAll(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const asleepOf = (where) => where?.doing === 'sleep' || Boolean(where?.asleep);

function indoorView(room, key, at, face, { seat = 0, lying = false, top = 0 } = {}) {
  const y = LAYOUT.floors[ROOMS[room].floor];

  return { key, room, floor: ROOMS[room].floor, at, face, seat, lying, y, eye: y + (lying ? top + 0.75 : seat ? seat + PHOTO_CAM.sitUp : PHOTO_CAM.stand) };
}

function outdoorView(room) {
  const o = ROOM_SPOTS[room];

  return { key: fileKey(room), room, floor: null, at: [o.at[0], o.at[2]], face: o.face, seat: 0, lying: false, y: o.at[1], eye: o.at[1] + PHOTO_CAM.stand, outdoor: true };
}

const PLACE_NAMES = Object.keys(OUTDOOR_PLACES);

/** 外面的具体位置（排球场、吊床、长椅……）。 */
// 2026-11-12 一人一把的座位（灯室、值班室的躺椅，屋顶躺椅、露台椅子）：各拍各的那把，图名后面带 -sister / -fish
const WHO = ['sister', 'fish'];

function placeView(name, who = '') {
  const p = OUTDOOR_PLACES[name], seat = p.h || 0, mine = who && p.seats?.[who];

  return { key: `${fileKey(p.room)}-p${PLACE_NAMES.indexOf(name)}${mine ? `-${who}` : ''}`, room: p.room, floor: null, at: mine ? [mine[0], mine[1]] : [p.at[0], p.at[1]], face: mine ? mine[2] : p.face, seat, lying: false, y: p.y, eye: p.y + (seat ? seat + PHOTO_CAM.sitUp : PHOTO_CAM.stand), outdoor: true };
}

/** 她这会儿（where：在哪-*.json 那一份）的取景；不认识的屋子回 null。判断规则跟 logic.placeOf 一样：睡着有床就在床上，写了 spot 认 spots，都没有站默认位置。 */
export function photoViewOf(room, where = null) {
  const r = ROOMS[room];

  if (!r) {
    if (OUTDOOR_PLACES[where?.spot]?.room === room) return placeView(where.spot, where?.who);

    return ROOM_SPOTS[room] ? outdoorView(room) : null;
  }

  if (asleepOf(where) && r.bed) return indoorView(room, `${fileKey(room)}-bed`, [r.bed[0], r.bed[1]], 180, { lying: true, top: r.bed[2] });

  const i = where?.spot ? (r.spots || []).findIndex(([re]) => re.test(String(where.spot))) : -1;

  if (i >= 0) { const [, x, z, face, seat = 0, , seats] = r.spots[i], mine = seats?.[where?.who];

    if (mine) return indoorView(room, `${fileKey(room)}-${i}-${where.who}`, [mine[0], mine[1]], mine[2], { seat });

 return indoorView(room, `${fileKey(room)}-${i}`, [x, z], face, { seat }); }

  return indoorView(room, fileKey(room), [r.spot[0], r.spot[1]], r.face);
}

/** 全部取景，渲染参考图时一张张拍。 */
export function photoViews() {
  const out = [];

  for (const [room, r] of Object.entries(ROOMS)) {
    out.push(indoorView(room, fileKey(room), [r.spot[0], r.spot[1]], r.face));

    for (const [i, [, x, z, face, seat = 0, , seats]] of (r.spots || []).entries()) { out.push(indoorView(room, `${fileKey(room)}-${i}`, [x, z], face, { seat }));

      for (const who of WHO) if (seats?.[who]) out.push(indoorView(room, `${fileKey(room)}-${i}-${who}`, [seats[who][0], seats[who][1]], seats[who][2], { seat })); }

    if (r.bed) out.push(indoorView(room, `${fileKey(room)}-bed`, [r.bed[0], r.bed[1]], 180, { lying: true, top: r.bed[2] }));
  }

  for (const room of Object.keys(ROOM_SPOTS)) out.push(outdoorView(room));
  for (const name of PLACE_NAMES) { out.push(placeView(name));

    for (const who of WHO) if (OUTDOOR_PLACES[name].seats?.[who]) out.push(placeView(name, who)); }

  return out;
}

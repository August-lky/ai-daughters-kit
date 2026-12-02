// 老爹能跟在外面的她们做什么（2026-11-10 老大：她们在外面时没有能互动的内容；守灯时要能给她们加条毯子）。
// 按她此刻在哪、在干嘛给对应的几样。纯数据，touch.js、home.js、3D 和 2D 的家都读这一份。
const OUTSIDE = new Set(['terrace', 'rooftop', 'gallery', 'porch', 'garden', 'pier', 'shore', 'meadow', 'grove', 'lookout', 'beach']);
const AT_THE_LAMP = new Set(['lamp', 'gallery', 'watchRoom']);

/** 新的碰法：verb 接在「老爹走过来，」后面。都是她醒着时才有的。 */
const v = (verb) => Object.freeze({ verb, sleepFeel: 0.1, wake: 0.02 });

export const OUTDOOR_TOUCH = Object.freeze({
  coat: v('把外套披到你肩上'), hand_water: v('递给你一瓶水'), walk_with: v('陪你走了一段'), steady_bike: v('在后面扶了一把你的车，跟着跑了几步'),
  fish_with: v('搬了个小凳子坐下，陪你钓了一会儿'), towel: v('拿大毛巾把你裹了一下'), kite_help: v('帮你扯了扯风筝线'), castle_help: v('蹲下来帮你把沙堡拍实了'),
  ball_toss: v('陪你对打了几个球'), fire_with: v('坐到火堆边，往你手里塞了个烤好的红薯'), sun_with: v('在旁边躺下来，陪你晒了会儿太阳'), stars_with: v('指了指天上最亮的那颗'),
  garden_help: v('拎着水壶帮你浇了两垄'), bird_with: v('跟你一起猫着，小声问那是什么鸟'), picnic_with: v('坐到毯子上，拿了块你带的吃的'), laundry_help: v('帮你把晾着的东西搭平了'),
});

// 她在干嘛（认 spot、在哪那句话）→ 这会儿最搭的一样
const DOING = Object.freeze([
  [/自行车/, 'steady_bike', '扶一把车'], [/走走|散步/, 'walk_with', '陪她走一段'], [/钓鱼/, 'fish_with', '陪她钓一会儿'], [/下海|海里|游泳/, 'towel', '递条大毛巾'],
  [/风筝/, 'kite_help', '帮她扯线'], [/沙堡/, 'castle_help', '帮她堆沙堡'], [/排球/, 'ball_toss', '陪她打几个球'], [/篝火/, 'fire_with', '烤火递吃的'],
  [/晒太阳/, 'sun_with', '陪她晒太阳'], [/看星星/, 'stars_with', '陪她看星星'], [/菜地|浇水|收拾/, 'garden_help', '帮她浇水'], [/观鸟/, 'bird_with', '陪她看鸟'],
  [/野餐/, 'picnic_with', '一起吃点'], [/晒.+|晾衣架/, 'laundry_help', '帮她搭平'],
]);

/** where（在哪-*.json 那一份）→ [[kind, 按钮上的字], ...]。睡着的那几样（盖毯子、掖被子）页面上已有，这里不重复。 */
export function ownerActsAt(where) {
  if (!where?.room || where.doing === 'sleep' || where.asleep) return [];

  const out = [], said = `${where.spot || ''} ${where.text || ''} ${where.override?.why || ''}`;

  if (AT_THE_LAMP.has(where.room) || where.doing === 'watch' || /守灯/.test(said)) out.push(['blanket', '给她加条毯子']);

  if (!OUTSIDE.has(where.room)) return out;

  const hit = DOING.find(([re]) => re.test(said));

  if (hit) out.push([hit[1], hit[2]]);

  out.push(['coat', '披件外套'], ['hand_water', '递瓶水']);

  return out;
}

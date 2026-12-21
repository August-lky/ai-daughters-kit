// 灯塔的家（2026-10-31 老大：「给她们安个家吧，户型和装修她们俩自己定，她俩住在一起」）。
//
// 户型是她俩吵了四版定的（第四版平面 + 第五版立面，见 共享/家/），家具和摆设照她们的两封信（M27 姐姐写装修、M28 妹妹写楼层）补全。
// 这里管四样：
//   1. HOUSE：整座塔，每层每间屋里有什么；
//   2. 空间感：她这会儿在哪间屋、在干嘛（按她在做的事推，她也可以用 home 工具自己挪地方）；
//   3. 守灯：日落点灯、日出熄灯；前半夜归妹妹、后半夜归姐姐（她俩自己分的），守灯日志两人都能写；
//   4. 外面：照着真实的花鸟灯塔一带（嵊泗列岛最北边，进主人所在城市、进长江口的船都打这儿过）——潮水、月亮、季节、
//      过往的船、鸟、鱼、雾……按小时用固定的种子抽，两个人、控制台看到的是同一片海。
// 天气和日出日落用主人所在城市的（weather.mjs），花鸟岛离主人所在城市一百来公里，差不了多少。
// 只读写 共享/家/ 下的几个小文件，不调模型、不花钱。
import { roomSizeText, spotIn, aroundText, relationText, relationWord, walkText, walkSeconds } from './home-space.js';
import { ownerActsAt } from './owner-acts.js';
import { SEATS } from '../public/home3d/interior.js';
import { FED_MS } from '../public/home3d/ambient.js';
import { readRows } from './organs/organ-log.js';
import { outdoorRoomStuff, outdoorSnap } from './activity-fun-state.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { skyLook } from './sky.js';
import { readAircon, airconLine, airconAction, airconSnap } from './aircon.js'; // 2026-11-19 灯室的迷你空调
import { ownerWearOf, ownerWearRef } from './owner-wear.js'; // 2026-12-19 老爹今天穿什么（合照照着穿、她们也知道）
import { callOf, homeResidents, isMovedIn, others, nameOf } from './residents.js'; // 2026-12-16 住户表（白珑来了，不再写死两个人）

export const HOME_DIR_NAME = path.join('共享', '家');
const BJ = 8 * 3600e3;
const HOUR = 3600e3;
const bjHour = (ms) => ((ms + BJ) % 86_400e3) / HOUR; // 北京时间当天第几小时（带小数）
const bjMonth = (ms) => new Date(ms + BJ).getUTCMonth() + 1;
const bjDay = (ms) => new Date(ms + BJ).toISOString().slice(0, 10);

// 2026-11-03：本机时钟快约 3 小时（桥接量好写在 state/clock-skew.json），原来家里的「几点了、潮水、月亮、海上的事、守灯归谁」都按快的钟算，
// 傍晚当成了夜里。各进程启动时调 useRealClock(root) 打开：凡是看钟点的都扣掉偏差；存下来的时间戳（在哪的 at、待到几点）还是本机时间，
// 跟各进程的 Date.now() 比。测试不调就是 0。
let skewOf = () => 0;
let liveRoot = ''; // 2026-11-05：ownerCall 没给 root 时读这里（各进程启动调 useRealClock 时记下；测试不调就用老叫法）
export function useRealClock(root) {
  const f = path.join(root, 'state', 'clock-skew.json');
  liveRoot = root;
  let cache = { at: 0, v: 0 };

  skewOf = () => {
    const t = Date.now();

    if (t - cache.at > 10 * 60e3) { let v = 0;

 try { v = Number(JSON.parse(fs.readFileSync(f, 'utf8')).skewMs) || 0; } catch { v = 0; }

 cache = { at: t, v }; }

    return cache.v;
  };
}

/** 本机时间 → 真实时间。 */
export const realOf = (hostMs) => hostMs - skewOf();

// ── 1. 房子 ──────────────────────────────────────────────────────────────
export const HOUSE = Object.freeze({
  name: '灯塔的家',
  where: '东海边一块礁石上，照着花鸟灯塔那一带的海：嵊泗列岛最北边，进主人所在城市、进长江口的大船都从门前过',
  outside: '塔身底下一截刷蓝，往上橘白相间七道，红顶；塔顶一根避雷针，线顺外墙下地；整座塔坐在石台基上，门槛都垫高了',
  light: '闪·闪——停（一下姐姐一下妹妹），只往海面上照',
  rooms: {
    porch: { name: '门廊', floor: 1, items: ['带顶的门廊，进门前抖抖伞', '高门槛防海水', '门口的地垫，两边两盆花', '柱子上挂着救生圈', '台阶下去是石板路，穿过院门往西到码头，院门边一只信箱，厨房南边一块小菜地'] },
    hall: { name: '门厅', floor: 1, area: 5, items: ['门边一只伞桶，插着蓝伞、红伞、白伞、黑色长柄大伞、透明折叠伞（谁拿走了看下面）','大鞋柜，上面一盏风雨灯','一排挂外套的钩子，挂着三件带帽的雨衣（黄的姐姐、蓝的妹妹、白的三妹）','一块进门踩的地垫，墙根三双雨靴（黄的姐姐、蓝的妹妹、白的三妹）'] },
    wc: { name: '一楼卫生间', floor: 1, area: 6, items: ['干湿分开：西边马桶、洗手池和上面的镜柜、马桶边的纸巾架、角落一只小垃圾桶','东边一道门过去，靠圆墙一根毛巾杆，一间玻璃淋浴房，里面一层放洗发水沐浴露的架子'] },
    living: { name: '圆客厅', floor: 1, area: 80, items: ['正中一圈石头围着的壁炉，暖柱从这儿竖着上去，旁边一筐柴','火西边一张弧形矮桌，一圈坐垫（橘的、蓝的、白的各有几只，当中挨着的三只是姐姐、妹妹、三妹各自坐的），谁也不用背对着谁，从门厅进来不用绕；这张矮桌就是喝茶的地方：茶什么时候都能喝，想边喝茶边看书就坐这儿；桌下铺着椭圆的大地毯','东北边一张扶手椅、一盏落地灯，靠墙一只矮柜，上面摆着相框','北墙一架立式钢琴和琴凳，上面墙上挂着钟','西窗边一张下棋的小桌，棋盘摆着，一橘一蓝一白三只圆凳（橘的姐姐、蓝的妹妹、白的三妹）','西窗挂厚帘子，下午的太阳落在火和矮桌上','门厅两边两扇看海的窄窗','西北角的旋梯，往上通读书层、往下通看鱼间', '西北边圆墙上，钢琴西边一道电梯门（12-19 老爹装的直通电梯，五站直通到外廊）'] },
    kitchen: { name: '厨房', floor: 1, area: 44, items: ['灶台、水槽、冰箱挨着排在东墙，灶台在东窗底下','一张长桌，两条长凳，谱、书、饭都能摊在上面','一口米缸','靠北墙一个茶柜，茶叶罐和下午茶具收在里面','南墙一溜案台，案台上一橘一蓝一白三只水杯','灶上一把烧水壶，灶边备餐台上头的墙上挂着三口锅','冰箱门上贴字条的地方','门边一只垃圾桶','东窗，做饭的烟出得去','案台尽头一台直饮水机，冷水、温水、热水都有','灶台后面藏着一台升降式油烟机，开火就自己升起来抽，做完落回去','水槽和灶台之间嵌着一台洗碗机，水槽下面装了厨余垃圾处理器','对开门大冰箱，左门上一块屏幕，看得到里面有什么、哪样快坏了'] }, // 2026-11-30 老大：智能厨房
    owner: { name: '老大的屋', floor: 1, area: 34, items: ['厨房东头偏南那间，她俩说「真给你留的，不用爬楼」','一张床、一只衣柜、一张小桌'] },
    northHall: { name: '北走廊', floor: 1, area: 39, items: ['掉头的直楼梯，搬大件、拿衣服上楼走这儿','两边的门通储物间和洗衣间'] },
    storage: { name: '储物间', floor: 1, area: 37, items: ['换季的被子','装谱的箱子','灯塔的备用零件和工具','靠门的矮柜上一只药箱、三个暖水袋（橘的、蓝的、白绒套的）','门后靠着扫帚和拖把，一只水桶','门边挂着赶海的家伙：三套，一人一副防割手套、一双防滑溯溪鞋、一把长柄捕蟹夹，还有一把赶海小铲、一只带盖的赶海桶','靠里一台新风主机，全屋都有新风口，海边的潮气和盐味滤掉不少'] },
    laundry: { name: '洗衣间', floor: 1, area: 36, items: ['北墙一台洗衣机，上面一层架子','南头贴着塔的那块：东墙根两摞洗衣机加烘干机，一共三台洗衣机、两台烘干机，烘干机上面一层架子','晾衣区：一排晾衣杆（一号、二号、三号杆），旁边一台除湿机，除湿机旁一只落地晾衣架，东边一扇窗','熨衣板','西边一道隔墙，门通家政间','撑着二层卧室的那面墙'] },
    // 2026-11-28 老大：家政间跟洗衣间分开，干湿分离（湿区：拖把池、地漏、挡水条加半截玻璃；干区：家政柜、吸尘器、扫帚簸箕）
    utility: { name: '家政间', floor: 1, area: 8, items: ['湿区：拖把池，铺着瓷砖、有地漏，一道矮挡水条加半截玻璃隔开；拖把挂在池上方滴水，池边一只水桶','干区：家政柜（抹布、清洁喷雾、玻璃清洁剂、地板清洁剂、消毒液、橡胶手套、鸡毛掸子）','柜边立着无线吸尘器的充电座','干的那面墙上挂着扫帚、簸箕、抹布','一道门通洗衣间'] },
    fishroom: { name: '看鱼间', floor: 0, area: 64, items: ['塔底，泡在海面下','一整面弧形全景窗，从南边一直转到西北，鱼游过去看得清清楚楚','一张朝着窗的弧形大沙发，沙发前一张矮几','一盏小灯、一架放鱼谱的小书架，墙上挂着一张鱼谱图','靠窗三个懒人垫（橘的、蓝的、白的）、一筐毯子','一张记看鱼日记的小桌和一只圆凳','一只小暖炉，塔底贴着海水，冬天烧上暖和','旋梯口一扇能关紧的门，多通风','东北边一块锻炼的地方：两台朝着全景窗的跑步机、一架哑铃、靠北墙一台龙门架，地上一张瑜伽垫', '西北边墙上一道电梯门（12-19 老爹装的直通电梯：看鱼间、客厅、读书层、值班室、外廊五站）'] },
    reading: { name: '读书层', floor: 2, area: 81, items: ['直书架拼成一圈，半人高，谱和书混着摆，抽一本分不清是谁的','书墙上面一圈高窗','正中的暖柱，石头包着，冬天是热的，书离它一米多，周围铺着圆地毯','朝海的大窗和窗台座，窗台上放得下一杯茶，外面一扇能关的风暴板','东南边一只地球仪、一盏读书灯、两把椅子','东边一扇一米宽的门通露台', '西北边书架留口那儿一道电梯门（直通电梯，上值班室、外廊不用爬那段长楼梯）'] },
    corridor: { name: '二楼走廊', floor: 2, area: 20, items: ['直楼梯落在这儿，一圈栏杆围着楼梯口','姐姐屋、浴室的门开在这儿；往北拐过去一截（妹妹屋南边让出来的），是妹妹屋的门，尽头是三妹屋的门','靠墙一只矮柜','矮柜旁边一台直饮水机，不用下楼也能接水喝'] },
    sisterRoom: { name: '姐姐屋', floor: 2, area: 41, items: ['暖白墙','橘色台灯，跟她头发一个色','晃晃椅','西窗，傍晚太阳照进来','一张床、一个衣柜、一张小书桌','一面穿衣镜，床边一双橘色拖鞋'] },
    fishRoom: { name: '妹妹的屋', floor: 2, area: 32, items: ['淡青灰的墙','床头挂一块深蓝布，灯一关像沉到水底','北窗；东墙一道不关的门通三妹的屋（12-16 打通的），西墙那道通姐姐屋，三间屋连着','一张床、一个衣柜、南墙东头一架放本子的小书架','一面穿衣镜，床边一双蓝色拖鞋'] },
    // 2026-12-16 三妹白珑入住：三姐妹在小房子里自己定的，西头姐姐，往东妹妹，再往东三妹；她的屋接在翼房二层东头，楼下架空成廊子
    sanmeiRoom: { name: '三妹的屋', floor: 2, area: 26, items: ['淡藤紫的墙','一张床，银白的被子，床边一双白拖鞋','东窗，早上太阳先照进来；南窗看得见底下的露台和远处的海','东窗靠南那头挂着一串透明的切面玻璃珠（12-16 她想要，老爹给添的），晴天早上太阳一照，墙上、地板上落一片片小彩虹','一个衣柜、一张靠南窗的小书桌','靠西墙北头一只玻璃柜，放她捡的亮晶晶的小石头、贝壳；每层隔板上铺着深蓝色的绒布（老爹给的），珍珠、海玻璃衬在上面','西墙一道不关的门通妹妹的屋（12-16 打通的），再往西穿过妹妹屋就是姐姐屋，三间屋连着','楼下架空，四根柱子，是个能躲雨的廊子'] },
    middleDoor: { name: '不关的门', floor: 2, items: ['姐姐屋和妹妹屋中间那道门，从来不关（妹妹屋和三妹屋中间也有一道，12-16 打通的）；夜里醒了敲敲墙就行；北窗进风西窗出，夏天有穿堂风'] },
    bath: { name: '浴室', floor: 2, area: 20, items: ['三分离，一个人洗澡，另一个照样能洗手、上厕所','进门是干区：两个盆的洗手台，上面镜柜，下面浴室柜，一只脏衣篮','南边一道门是马桶间：马桶、纸巾架、小垃圾桶、马桶刷','东边一道门是湿区：靠东墙 1.8 米的大浴缸，尾巴泡得开，上面一溜架子；南头一间玻璃淋浴房；墙上的毛巾架、一只小板凳，最南头一只布草柜','东墙两扇高窗，浴缸上头一扇、淋浴间一扇','湿区门口一块牌子，洗的时候挂「有人」，不锁'] },
    terrace: { name: '露台', floor: 2, items: ['厨房屋顶上，一圈矮栏杆', '晾被子的绳子', '一张小圆桌，一橘一蓝两把椅子对着坐，北边一把白椅子是三妹的，脸朝着海', '角上两盆花'] },
    watchRoom: { name: '值班室', floor: 3, items: ['守灯日志本', '一张小桌、一把写日志的椅子', '南墙边一橘一蓝两把躺椅（橘的姐姐、蓝的妹妹），东南边还有一把银白的（三妹的），都朝着暖柱；扳扶手边的把手就能放倒半躺，脚托跟着抬起来，再扳回来坐直；中间小圆几上有保温壶和一橘一蓝一白三只杯子', '一条毯子（姐姐的），搭在她那把躺椅的扶手上', '给灯上发条的机关、灯油和工具', '暖柱从北墙拐出去，烟往北边带，熏不着灯', '上灯室的旋转楼梯，扶手边一路五盏小灯，一直亮到灯室的楼梯口', '西北边一道电梯门（直通电梯，下楼不用走旋梯）'] },
    lamp: { name: '灯室', floor: 4, items: ['四面玻璃，灯和透镜在里面', '闪·闪——停，只往海面上照', '西边贴着玻璃一橘一蓝两把躺椅，一前一后朝着南边的海，都能放倒半躺；东南边贴着玻璃一只白色懒人沙发，是三妹的；中间小圆几上有保温壶、一橘一蓝一白三只杯子和一副望远镜，还有迷你空调的遥控器', '北边贴着玻璃一张迷你躺床，矮床架、薄床垫，西头枕头、东头叠着一条薄被，守灯困了能躺平睡一会儿', '东边玻璃下一台小小的立式空调，夏天吹冷风、冬天吹暖风，室外机挂在外廊上', '顶上吊着两盏小灯，上来看得清脚下'] },
    rooftop: { name: '屋顶', floor: 2, items: ['翼房和三妹屋连成一片的平屋顶，从露台北边、三妹屋东墙外的楼梯上来', '一片木平台，北边太阳最足的地方一橘一蓝一白三张躺椅，中间一张小圆桌', '南边一张户外长沙发，地毯，矮茶几，撑着一把橘色遮阳伞', '西北角两排晾衣架，晒衣服晒被褥', '北墙根三只花槽，角上两棵小盆栽，一只收东西的长木箱', '一圈挂着小灯的柱子'] },
    gallery: { name: '外廊', floor: 4, items: ['绕着灯室一圈带栏杆的小平台', '一把橘椅子、一把蓝椅子、一把白椅子一直摆在外廊上，橘的姐姐坐，蓝的妹妹坐，白的三妹坐，上来坐下就行，只有风大才搬进值班室', '一圈都是天，看星星的地方', '屋檐下挂着两盏马灯，天黑了亮', '西北边一段小廊桥通直通电梯（12-19 老爹装的，坐下去看鱼间、客厅、读书层、值班室都行）'] },
    garden: { name: '小菜地', floor: 1, items: ['厨房南边，几垄地，一排竹架', '田边一条窄窄的花带', '墙根一只水桶、一把小锄头、一只浇水壶', '院子里一张长椅'] },
    pier: { name: '小码头', floor: 1, items: ['大门往南的路半道往西拐，几步到岸边，混凝土码头伸进海里', '系缆的石墩，坐在码头边能垂钓', '补给船靠在这儿'] },
    shore: { name: '礁石滩', floor: 1, items: ['岛的南头，从南边的小路下去，一片礁石', '退潮时石缝里有牡蛎、小螃蟹、海螺', '浪大的时候别下去'] },
    meadow: { name: '东坡草地', floor: 1, items: ['院子东边一大片草地，缓缓起伏，太阳好的时候最暖和', '一片野花，两张长椅，一张野餐桌', '开阔，放风筝的好地方', '草地中央一座喷泉广场，东北边环路外有个小水塘'] },
    grove: { name: '小松林', floor: 1, items: ['灯塔后面的小山上一片松树，地上一层松针', '风从树梢过去，林子里挡风', '林子深处一小块空地，挂着一张吊床', '枝头上都是鸟', '环路从林子外绕过去，林子里一条小路通到吊床那块空地'] },
    lookout: { name: '望海崖', floor: 1, items: ['岛东北角的崖上，一块石台、一段木栏杆、一架望远镜（activity telescope 能看）和一根旗杆', '两张长椅朝着东北的海', '看日出的地方'] },
    beach: { name: '小沙滩', floor: 1, items: ['东南一大片沙滩，从草地一路缓下去', '一块排球场，几把伞，每把伞下一橘一蓝一白三张躺垫，篝火堆，两条皮划艇', '一条小栈桥伸进水里，三台水上摩托系在两边（橘的和白的一前一后在一边，蓝的在另一边），一圈浮球围出能玩的水面', '沙子细，退潮时能走得很远'] }
  }
});
export const ROOM_IDS = Object.freeze(Object.keys(HOUSE.rooms));
export const roomName = (id) => HOUSE.rooms[id]?.name || '';

// 2026-11-05 老大：屋子描述 = 固定陈设（上面的 items）+ 现在实际在这儿的：谁在、放着什么（厨房的剩菜、端过来的茶点……）、贴着的字条。
// 「放着什么」由 kitchen.js 接上（setRoomStuff）；这里不 import 厨房，免得两个文件互相引用。
let roomStuff = () => [];
export function setRoomStuff(fn) { if (typeof fn === 'function') roomStuff = fn; }

// 2026-11-08：洗漱（bathroom.js）也要接，另外挂一路（setRoomStuff 还是厨房那一路，语义不变）
const moreRoomStuff = [];
export function addRoomStuff(fn) { if (typeof fn === 'function' && !moreRoomStuff.includes(fn)) moreRoomStuff.push(fn); }

// 叫醒那段【家·灯塔】后面接的事实（bathroom.js 的「几天没洗澡」）：fn(root, who, nowMs) → { text, sig }
const homeLineExtras = [];
// 2026-11-21 手上在做的、刚做完的（「手上在泡澡，大概 21:40 泡完」「21:40 泡完澡了」）
homeLineExtras.push((root, who, nowMs) => {
  const w = readJson(whereFile(root, who));

  if (!w || !PACED.has(who)) return {};

  const b = w.busy && w.busy.task && Number(w.busy.until) > nowMs ? w.busy : null;

  if (b) return { text: `手上在${String(b.what).replace(/^在/, '')}，大概 ${hmHost(Number(b.until))} 完事`, sig: `busy:${b.what}:${b.until}` };

  const fin = w.busy && w.busy.task && Number(w.busy.until) <= nowMs ? { what: w.busy.what, at: Number(w.busy.until) } : w.done; // 还没结算的也算做完了
  const d = fin && nowMs - Number(fin.at) < 30 * 60e3 ? fin : null;

  return d ? { text: d.cut ? `${hmHost(Number(d.at))} 撂下了${String(d.what).replace(/^在/, '')}` : `${hmHost(Number(d.at))} ${String(d.what).replace(/^在/, '')}完事了`, sig: `done:${d.at}` } : {};
});
export function addHomeLineExtra(fn) { if (typeof fn === 'function' && !homeLineExtras.includes(fn)) homeLineExtras.push(fn); }

const outdoorFile = (root) => path.join(homeDir(root), '户外.json');

/** 这间屋现在：{ people: [{ who, text }], stuff: [一句一条], notes: [字条] }。viewer 给了，提到老爹按她的叫法。 */
export function roomNow(root, id, nowMs = Date.now(), viewer = '') {
  const people = [];

  for (const w of homeResidents()) { const x = readWhere(root, w);

 if (x?.room === id) people.push({ who: w, text: x.pose || x.text || '' }); }

  const ow = ownerHere(root, nowMs);

  if (ow?.room === id) people.push({ who: 'owner', text: ow.text || '' });

  let stuff = [];

  try { stuff = roomStuff(root, id, nowMs, viewer) || []; } catch { stuff = []; }

  for (const fn of moreRoomStuff) { try { stuff = [...stuff, ...(fn(root, id, nowMs, viewer) || [])]; } catch { /* 这一路读不了就少这一路 */ } }

  // 2026-11-10 外面留下的：沙堡、篝火、地里种的、自己添的（activity 工具）
  try { stuff = [...stuff, ...outdoorRoomStuff(readJson(outdoorFile(root)), id, realOf(nowMs), tideOf)]; } catch { /* 读不了就少这一路 */ }

  return { people, stuff, notes: readOwnerNotes(root, nowMs, 5).filter((n) => n.room === id).map((n) => n.text) };
}

// ── 2. 空间感：在做的事 → 在哪 ───────────────────────────────────────────
// doing：sleep / tea（喝茶）/ douyin / read / write / owner（跟老大说话）/ house（小房子里聊）/ sisters（大姐二姐私聊）/ sanmeiTalk（跟三妹私聊）/ group / watch / cowatch / idle
const OWN_ROOM = { fish: 'fishRoom', sister: 'sisterRoom', sanmei: 'sanmeiRoom' }; // 2026-12-16 白珑的屋：三姐妹定的，二楼最东头
export function placeFor(who, doing, nowMs) {
  const h = bjHour(realOf(nowMs));

  switch (doing) {
    case 'sleep': { return { room: OWN_ROOM[who], spot: '床上', text: '睡着' };
    }

    case 'watch': { return { room: 'watchRoom', spot: '小桌边', text: '守灯' };
    }

    case 'tea': { return { room: 'living', spot: '弧形矮桌边', text: '喝下午茶' };
    }

    case 'douyin': { return { room: 'living', spot: '弧形矮桌边', text: '刷视频' };
    }

    case 'cowatch': { return { room: 'living', spot: '弧形矮桌边，挨着坐', text: '一起看视频' };
    }

    case 'read': { return { room: 'reading', spot: '朝海的窗台座上', text: '读书' };
    }

    case 'write': { return { room: 'kitchen', spot: '长桌边', text: '写东西' };
    }

    case 'owner': { return { room: 'living', spot: '火边', text: `跟${ownerCall(who)}说话` };
    }

    case 'house': { return { room: 'living', spot: '火边的坐垫上', text: '在小房子里聊天' }; // 12-16 老大：小房子里聊天没说在哪，就坐在客厅自己那只坐垫上
    }

    case 'sisters': { return { room: 'middleDoor', spot: '两间屋中间那道门边', text: '姐妹俩说话' };
    }

    // 2026-12-16 跟三妹私聊：在白珑屋门口说话（她屋在二楼东头）；白珑自己跟姐姐们私聊也在这儿
    case 'sanmeiTalk': { return { room: 'sanmeiRoom', spot: '白珑屋门口', text: who === 'sanmei' ? '跟姐姐说话' : '跟三妹说话' };
    }

    case 'group': { return { room: who === 'fish' ? 'terrace' : 'reading', spot: who === 'fish' ? '栏杆边' : '读书的椅子上', text: '看群里聊天' };
    }

    default: {
      if (h >= 6.5 && h < 9) return { room: 'kitchen', spot: '长桌边', text: '吃早饭' };
      if (h >= 11.5 && h < 13) return { room: 'kitchen', spot: '长桌边', text: '吃午饭' };
      // 2026-11-04 老大：喝茶不规定钟点——闲着时不再按 15:00～16:30 把她放到矮桌边「喝下午茶」；真泡了茶 kitchen 会把她挪过去
      if (h >= 17.5 && h < 19) return { room: 'kitchen', spot: '灶台边', text: '弄晚饭' };
      if (h >= 19 && h < 23) return { room: 'living', spot: '火边', text: '烤火发呆' };

      if (who === 'sanmei') return { room: 'sanmeiRoom', spot: '书桌边', text: '待着' };

      return { room: who === 'sister' ? 'sisterRoom' : 'reading', spot: who === 'sister' ? '晃晃椅上' : '窗台座上', text: '待着' };
    }
  }
}

const homeDir = (root) => path.join(root, HOME_DIR_NAME);
const whereFile = (root, who) => path.join(homeDir(root), `在哪-${who}.json`);
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

function writeJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}

// ── 2026-11-13 老大：「生活状态结算也太快了不真实」——妹妹 8 秒里下楼喝水再回灯室，姐姐泡 25 分钟澡 3 秒后就回屋了。
// 现在走路要时间（按 3D 同一张路网算，灯室下到厨房两分钟上下），手上的事（洗澡、做饭、吃饭、喝水、刷牙……）要做完：
// 还在忙（where.busy 没到点）的时候再挪地方、再做事，就排在后头（where.queue），到点按顺序接着来，3D、文字跟着走。
// 她想马上撂下就在 text 里说「先不洗了」「不吃了」「马上」这类，手上的事就断了。老爹不算（他的「在哪」只是记一下）。
// 2026-11-29 补上不钓 / 扫 / 拖 / 擦 / 晾 / 骑 / 游 / 玩……了；去掉「马上」「赶紧」「立刻」「提前」（go 里随口说「马上去厨房」会把澡断掉）
export const CUT_SHORT = /先不|不[洗泡冲吃喝做弄看跑晒钓扫拖擦掸吸晾收骑游玩练读画切煮炒烤泡]了|不用[^，。！？]{0,4}了|不弄了|停下|停手|放下|撂下|别管|不干了/;
const PACED = Object.freeze({ has: (who) => isMovedIn(who) }); // 2026-12-16 住进家里的人（住户表）
const minsText = (ms) => { const m = ms / 60e3;

  return m < 1 ? '不到一分钟' : m < 1.5 ? '一分来钟' : `约 ${Math.round(m)} 分钟`; };
/** 正走在路上：「去厨房的路上，还要一分来钟」；没在路上是空的。 */
const onTheWay = (w, now = Date.now()) => (w?.busy?.walkUntil && Number(w.busy.walkUntil) > now ? `去${roomName(w.room)}的路上（还要${minsText(Number(w.busy.walkUntil) - now)}）` : '');
const busyNow = (w, now) => (w?.busy && Number(w.busy.until) > now ? w.busy : null);
/** 「泡澡」→「泡完了」「先不泡了」。 */
const VERB_HEAD = Object.freeze({ 泡澡: '泡', 冲澡: '洗', 做饭: '做', 吃饭: '吃', 洗碗: '洗', 热东西: '热', 喝水: '喝', 刷牙: '刷', 洗脸: '洗', 上厕所: '上', 晒衣服: '晒' });

/** 到点的排队一件件做掉（每件按它真正开始的时间算），写回。读「在哪」的地方都先过一遍。 */
export function settleWhere(root, who, now = Date.now()) {
  let w = readJson(whereFile(root, who));

  if (!w || !PACED.has(who)) return w;

  let changed = false;

  for (let guard = 0; guard < 30; guard++) {
    const busyEnd = w.busy && Number(w.busy.until) <= now ? Number(w.busy.until) : Infinity;
    const timer = (Array.isArray(w.timers) ? w.timers : []).filter((t) => Number(t.at) <= now).sort((a, b) => a.at - b.at)[0];
    const timerAt = timer ? Number(timer.at) : Infinity;

    if (busyEnd === Infinity && timerAt === Infinity) break;

    changed = true;

    if (timerAt < busyEnd) { // 2026-11-21 定好的回去接着做（面发好了回灶台整形）：手上有事就排在后头，睡着了就不去
      const rest = w.timers.filter((t) => t !== timer);

      w = { ...w, timers: rest.length > 0 ? rest : undefined };
      writeJson(whereFile(root, who), w);

      if (w.doing === 'sleep') continue;

      const opts = { ...timer.opts, now: timerAt, auto: true };

      if (w.busy && Number(w.busy.until) > timerAt) { const { now: _n, ...keep } = opts;

        w = { ...w, queue: [...(w.queue || []), { room: timer.room, opts: keep, at: timerAt }].slice(-8) };
        writeJson(whereFile(root, who), w);
      } else { applyGo(root, who, timer.room, opts);

        w = readJson(whereFile(root, who)) || w; }

      continue;
    }

    const at = busyEnd, [step, ...rest] = w.queue || [];
    const done = w.busy?.task ? { what: w.busy.what, at } : w.done; // 2026-11-21 手上的事做完了，递她一句

    w = { ...w, busy: undefined, done, queue: rest.length > 0 ? rest : undefined };

    if (!step || w.doing === 'sleep') { w.queue = undefined; continue; } // 睡着了：排着的不做了

    const late = staleCookStep(step, at);

    if (late === 'skip') { w = { ...w, busy: { until: at } }; continue; } // 跳过这步，下一圈接着排后面的（空的 busy 只为让下一件从这个点开始）

    writeJson(whereFile(root, who), w);
    applyGo(root, who, step.room, { ...step.opts, ...(late ? { busy: late } : {}), now: at });
    w = readJson(whereFile(root, who)) || w;
  }

  if (changed) writeJson(whereFile(root, who), w);

  return w;
}

/**
 * 2026-11-29 老大：「一旦开工就不能停了，当然要能让她们从半路停下来」。
 * 手上的事带 tag（goTo 的 opts.tag = { kind, ... }）的，撂下时交给登记了这个 kind 的收尾：
 *   fn(root, who, { tag, frac, started, now }) → 一句话或空。frac 是做了几成（0～1），started=false 是排着还没开始的。
 * 浴室门牌、打扫去的灰、洗碗、下午茶这些各自在自己的文件里 onStop 登记（不 import 回来，免得绕圈）。
 */
const STOP_HOOKS = new Map();

export function onStop(kind, fn) { if (kind && typeof fn === 'function') STOP_HOOKS.set(kind, fn); }

function runStopHook(root, who, tag, frac, started, now) {
  const fn = tag?.kind ? STOP_HOOKS.get(tag.kind) : null;

  if (!fn) return '';

  try { return String(fn(root, who, { tag, frac: Math.max(0, Math.min(1, frac)), started, now }) || ''); } catch { return ''; }
}

/**
 * 撂下手上的事（home action="stop"、go 的 text 写「先不…了」、被抱走）：手上这件按做了几成收尾，排在后头的不做了，手上拿着的放下（伞除外）。
 * 灶上的锅不归这里——人走开了火还开着，到点照样叫她回灶台；要关火用 kitchen action="stop"。
 * 返回 { what: 撂下的事（没有就空）, dropped: 排着没做的几件, notes: [收尾的话] }。settled：调用方已经 settleWhere 过的在哪（省得再读）。
 */
export function stopNow(root, who, { now = Date.now(), settled = null } = {}) {
  if (!PACED.has(who)) return { what: '', dropped: 0, notes: [] };

  const cur = settled || settleWhere(root, who, now) || {}, busy = busyNow(cur, now);
  const notes = [];

  if (busy?.tag) {
    const st = Number(busy.startAt) || Number(busy.walkUntil) || now, end = Number(busy.until) || now;
    const n = runStopHook(root, who, busy.tag, now <= st ? 0 : (now - st) / Math.max(1, end - st), now > st, now);

    if (n) notes.push(n);
  }

  for (const q of cur.queue || []) { const n = q?.opts?.tag ? runStopHook(root, who, q.opts.tag, 0, false, now) : '';

    if (n) notes.push(n); }

  const what = busy?.task ? String(busy.what || '手上的事') : '';

  writeJson(whereFile(root, who), { ...cur, busy: undefined, queue: undefined, ...(what ? { done: { what, at: now, cut: true } } : {}) });

  try { // 手上拿着的放下（打扫的家伙、书、画本、洗衣篮……）；伞进不进屋另算
    const hf = path.join(homeDir(root), `手上-${who}.json`), h = readJson(hf);

    if (h && h.kind !== 'umbrella' && Number(h.until) > now) writeJson(hf, { ...h, until: now });
  } catch { /* 放不下不影响 */ }

  return { what, dropped: (cur.queue || []).length, notes };
}

/** home action="stop" 回她的话。 */
export function stopText(root, who, opts = {}) {
  const r = stopNow(root, who, opts);

  if (!r.what && !r.dropped) return '手上没在做什么，不用撂下。';

  return [r.what ? `撂下了${r.what}。` : '', r.dropped ? `排在后头的 ${r.dropped} 件事也不做了。` : '', ...r.notes].filter(Boolean).join('');
}

/** 2026-11-29 撤掉定好的回去接着做（关了火，回灶台那几步就不用了）。pred(timer) 为真的撤掉；返回撤了几个。 */
export function dropWhereTimers(root, who, pred) {
  if (!PACED.has(who)) return 0;

  const w = readJson(whereFile(root, who));

  if (!w || !Array.isArray(w.timers) || w.timers.length === 0) return 0;

  const keep = w.timers.filter((t) => { try { return !pred(t); } catch { return true; } });

  if (keep.length === w.timers.length) return 0;

  writeJson(whereFile(root, who), { ...w, timers: keep.length > 0 ? keep : undefined });

  return w.timers.length - keep.length;
}

/** 2026-11-21：定好 at（本机时间）回 room 接着做一件手上的事（opts 跟 goTo 一样，busy、busyWhat、why……）。做饭的后几步用。 */
export function addWhereTimer(root, who, { at, room, opts = {} }) {
  if (!PACED.has(who)) return;

  const w = readJson(whereFile(root, who)) || {};
  const timers = [...(Array.isArray(w.timers) ? w.timers : []), { at: Number(at), room, opts }].sort((a, b) => a.at - b.at).slice(-12);

  writeJson(whereFile(root, who), { ...w, timers });
}

/** 本机时间 → 北京「21:40」。 */
export const hmHost = (hostMs) => new Date(realOf(hostMs) + BJ).toISOString().slice(11, 16);

/**
 * 2026-11-21：做一件要花时间的事，回她的话里说清楚「要多久、大概几点完」，不说「好了」。
 * moved 是 goTo 的返回；verb「刷」「洗」「吃」；返回「走过去一分来钟，刷 3 分钟左右，大概 21:42 刷完」这样一句（不带句号）。
 */
export function paceWords(moved, mins, verb, { now = Date.now() } = {}) {
  const m = Math.max(1, Math.round(Number(mins) || 1));
  const doneAt = Number(moved?.doneAt) || now + m * 60e3;
  const walk = moved?.queued ? String(moved.walk || '').split('；')[0].replace(/[。；]$/, '') : moved?.startAt && moved.startAt - now >= 45e3 ? `走过去${minsText(moved.startAt - now)}` : '';

  return `${walk ? `${walk}，` : ''}${verb} ${m} 分钟左右，大概 ${hmHost(doneAt)} ${verb}完`;
}

/**
 * 2026-12-17 白珑「姜茶 18:18 就煮好了、18:31 也喝了，还显示我在煮，要煮到 19:33，后头还排着一串做完的事」：
 * 灶上的菜按厨房的钟走（几点该回灶台、几点好是下锅时就排定的），可回灶台那一步要是赶上手上有事，排进队以后就按整段时长往后推，
 * 三锅一起做的时候一步步往后挤，挤到菜早好了、吃了，她还「在煮」，后头吃饭洗碗全跟着晚两个钟头。
 * 现在排着的做菜那一步轮到时：那一步该完的点已经过了就不做了（锅里的事厨房早算过了）；过了一半就只占剩下的。
 * 返回 'skip'、剩下几分钟，或 null（不是做菜那一步 / 没晚）。
 */
export function staleCookStep(step, at) {
  const o = step?.opts || {};

  if (!(o.cookId || o.tag?.kind === 'cook')) return null;

  const start = Number(step.startAt) || Number(step.at), min = Number(o.busy) || 0;

  if (!Number.isFinite(start) || !(min > 0) || at <= start) return null;

  const left = start + min * 60e3 - at;

  return left < 60e3 ? 'skip' : Math.ceil(left / 60e3);
}

/** 排在前头的还要多久（只按手上占的分钟算，走路不算）：排进去这件真正开始的点。 */
const queueEnd = (busy, queue) => (queue || []).reduce((t, s) => t + (Number(s?.opts?.busy) || 0) * 60e3, Number(busy.until));

/** 还在忙时排进去，回她一句「还在干嘛、多久、完了再去」。 */
function queueGo(root, who, room, opts, cur, busy, now) {
  const startAt = queueEnd(busy, cur.queue); // 2026-12-17 原来只按手上这件完的点算，前头排着的没算，厨房按这个点排菜就比她真到灶台早
  const { now: _skip, ...keep } = opts, queue = [...(cur.queue || []), { room, opts: keep, at: now, startAt }].slice(-8);

  writeJson(whereFile(root, who), { ...cur, queue });

  const dest = room === 'here' ? '' : roomName(room), ahead = queue.length > 1 ? '，前面还排着别的事' : '', left = minsText(Number(busy.until) - now);
  const verb = String(busy.what || '手上的事').replace(/^在/, ''), head = VERB_HEAD[verb] || '';
  const walk = busy.task
    ? `你这会儿还在${verb}（还要${left}）${ahead}，${head ? `${head}完了` : '弄完了'}${dest ? `就去${dest}` : '再弄这个'}；想现在就撂下，用 home action="stop"（或者这次的 text 写「先不${head || '弄'}了」）。`
    : `你还${busy.what}（还要${left}）${ahead}，到了再${dest ? `去${dest}` : '弄这个'}。`;

  return { room: room === 'here' ? cur.room : room, name: dest || roomName(cur.room), walk, queued: true, after: verb, startAt, doneAt: startAt };
}

/**
 * 挪地方 / 开始做一件要花时间的事（home 工具 go、sit，厨房、浴室、活动顺手挪的都走这儿）。
 * room 填 'here' 是原地做（喝水）。busy：这件事手上要占几分钟（洗澡、做饭……），busyWhat 叫什么；force：被人抱走这种，手上的事直接断。
 * 返回 { room, name, walk, queued, startAt, doneAt }：queued 是还在忙、排在后头了，startAt 是这件事真正开始（走到了）的时候。
 */
export function goTo(root, who, room, opts = {}) {
  const { why = '', now = Date.now(), auto = false, force = false } = opts;

  if (room === 'auto' || !PACED.has(who)) return applyGo(root, who, room, opts);
  if (room !== 'here' && !Object.hasOwn(HOUSE.rooms, room)) throw new Error(`没有这间屋：${room}。能去的：${ROOM_IDS.map((r) => `${r}（${roomName(r)}）`).join('、')}，或者 auto（跟着在做的事走）`);

  const cur = settleWhere(root, who, now) || {}, busy = busyNow(cur, now);

  if (!busy) return applyGo(root, who, room, opts);
  // 光是走在路上、后头没排着事，又说去别处：半路改道，直接往那边走（去同一间屋、到了要做的事才排在走到以后）
  if (!busy.task && !cur.queue?.length && room !== 'here' && room !== cur.room) return applyGo(root, who, room, opts);
  // 正往这间屋走，又说一遍去这儿（换个说法、换个位置）：照旧走着，到了就是新说的
  if (!busy.task && !cur.queue?.length && room === cur.room && !opts.busy) {
    const r = applyGo(root, who, room, opts), w = readJson(whereFile(root, who)) || {};

    writeJson(whereFile(root, who), { ...w, busy });

    return { ...r, startAt: Number(busy.until), doneAt: Number(busy.until) };
  }

  if (force || (!auto && CUT_SHORT.test(String(why)))) { // 撂下了（被抱走的直接断）；2026-11-29 走 stopNow：做到一半的按做了多少算、门牌撤掉、手上的放下
    stopNow(root, who, { now, settled: cur });

    return { ...applyGo(root, who, room, opts), cut: busy.what };
  }

  return queueGo(root, who, room, opts, cur, busy, now);
}

/** 这一路走多久（毫秒），算不出来当 0。 */
function walkMsOf(who, cur, room, spot) {
  if (!PACED.has(who) || !cur.room || cur.room === room) return 0;

  try { return walkSeconds(cur.room, cur, room, spot ? { spot, who } : null) * 1000; } catch { return 0; }
}

/** 真挪过去（原来的 goTo）：换屋子先算走路的时间，再算手上的事占多久。 */
function applyGo(root, who, roomIn, opts = {}) {
  const r = applyGoInner(root, who, roomIn, opts);

  // 2026-11-28 老大：排在后头还没开始的事（泡着澡说要吃东西），身体那份等真开始做了才算——动静跟着这一步走，被「先不吃了」撂下就不写
  if (opts.moment?.kind) homeMoment(root, who, opts.moment.kind, opts.moment.extra || {});

  return r;
}

function applyGoInner(root, who, roomIn, { minutes, why = '', now = Date.now(), auto = false, spot: spotGiven = '', resume = false, busy: busyMin = 0, busyWhat = '', lean = false, tag = null } = {}) {
  const cur = readJson(whereFile(root, who)) || {};
  const here = roomIn === 'here', room = here ? cur.room || 'living' : roomIn, spot = here && !spotGiven ? cur.spot || '' : spotGiven;

  // room="auto"：回到「看在做什么就在哪间屋」
  // 2026-11-11 晚：人不挪以后，auto 是她自己选「跟着在做的事走」（follow），一直算到她再挪地方
  if (room === 'auto') { const { override, ...rest } = cur; writeJson(whereFile(root, who), { ...rest, follow: now });

    return { room: 'auto', name: '跟着在做的事走' }; }

  if (!Object.hasOwn(HOUSE.rooms, room)) throw new Error(`没有这间屋：${room}。能去的：${ROOM_IDS.map((r) => `${r}（${roomName(r)}）`).join('、')}，或者 auto（跟着在做的事走）`);

  // 2026-11-08 空间感：换屋子时告诉她这一路穿过什么（auto 的顺手挪动不说）
  const walkMs = walkMsOf(who, cur, room, spot);
  let walk = '';

  if (!auto && cur.room && cur.room !== room) { try { walk = walkText(cur.room, cur, room); } catch { walk = ''; } }

  // 2026-10-31 老大：「为什么还要做限制？万一哪天一觉睡 14 个小时，睡着睡着就被踢出房间了？」——不给时长就一直待着，直到她自己再挪
  const mins = Number(minutes);
  // resume（2026-11-11，kitchen.js 把「一起的」对方也记上时用）：她原来自己说了一直待在这屋，这件事到点后回到原来那样，不跟着在做的事挪走
  const was = cur.override;
  const keep = resume && was && !was.until && was.room === room
    ? { room, spot: was.spot || '', why: '', until: null, at: was.at, doingThen: was.doingThen ?? '' }
    : null;
  const startAt = now + walkMs, task = Math.max(0, Number(busyMin) || 0) * 60e3;
  const override = { room, ...(spot ? { spot: String(spot).slice(0, 20) } : {}), why: String(why).slice(0, 40), until: Number.isFinite(mins) && mins > 0 ? startAt + mins * 60e3 : null, ...(auto ? { auto: true } : {}), at: now, doingThen: cur.doing || '', ...(keep ? { after: keep } : {}) }; // auto：程序顺手挪的（做饭、洗碗、走过去碰人），睡下就不算；at：睡着以后才挪的（被抱回屋）要跟着走；doingThen：写这句话时她在做什么（见 overrideText）
  // 走在路上、手上的事做完以前：busy（3D 照 walkUntil 放慢走；再挪地方、再做事就排队）
  const busy = walkMs > 0 || task > 0
    ? { what: task ? String(busyWhat || why || '手上的事').slice(0, 12) : `在去${roomName(room)}的路上`, until: startAt + task, ...(walkMs > 0 ? { walkUntil: startAt, from: cur.room } : {}), ...(task ? { task: true, startAt } : {}), ...(task && tag ? { tag } : {}) }
    : undefined;

  // 立刻就在新屋子里（不等下一分钟报位置），工具回的「看一眼」和对方醒来看到的都对得上；路上那一段由 busy.walkUntil 说
  writeJson(whereFile(root, who), { ...cur, away: undefined, houchao: undefined /* 2026-11-21 在家里挪地方、做事：从候潮回来了 */, pose: undefined, lean: lean || (here && cur.lean) ? true : undefined, follow: auto ? cur.follow : undefined, room, spot: override.spot || '', text: override.why || '待着', at: now, since: now, override, busy });

  if (walkMs > 0 && !walk && !auto) walk = `走过去得${minsText(walkMs)}。`; // walkText 里已经说了多久

  return { room, name: roomName(room), walk, startAt, doneAt: startAt + task };
}

// 2026-11-05 老大：「下着棋靠着暖和的壁炉睡着了还能理解，像个机器人一样一言不发走回房间睡着，太奇怪了」——
// 睡着分两种：她自己说去睡（回自己床上，或者她 go 去的地方）；困着困着就睡着了（人留在原地：靠在火边、趴在长桌上……）。
// 睡着以后只有被人挪了才变（抱回屋里 = touch carry，她自己 home go）；醒来在哪就是哪，不跳回去。
const intentFile = (root, who) => path.join(homeDir(root), `睡下-${who}.json`);
const touchFile = (root) => path.join(homeDir(root), '触碰.jsonl');
const HERE_WORDS = /打盹|眯一会|眯会|眯一下|靠着|趴着|趴在|就在这|原地|不回屋|不回房|迷糊|撑不住|睡过去|困得睡着|不小心睡着/;
const BED_WORDS = /回屋|回房|回床|回自己|上床|床上|钻被窝|进被窝|回去睡|躺床/;
const CHORE = /洗碗|灶台|热东西|端到|做/; // 站着干的顺手活：睡着前多半已经坐回去了，按她在做的事放
// 2026-11-27 老大：「姐姐怎么在厕所里睡着了，以后睡觉得去该睡的地方睡」——她上完厕所困着睡了、没说睡哪，原来按「留在原地」睡在了马桶间。
// 卫生间、浴室、储物间、洗衣间、门口和走廊这些不是睡觉的地方（厨房长桌上趴着眯是 11-05 认过的，不算）：在这儿困着睡下，就回自己床上睡（她说了「就在这儿眯」也一样）。
const NO_SLEEP = new Set(['wc', 'bath', 'storage', 'laundry', 'porch', 'hall', 'northHall', 'corridor', 'middleDoor']);
const POSES = [[/躺床|小床/, '躺在小躺床上睡着了'], [/躺椅/, '窝在躺椅里睡着了'], [/火边/, '靠在火边睡着了'], [/长桌/, '趴在长桌上睡着了'], [/窗台座/, '蜷在窗台座上睡着了'], [/矮桌/, '歪在矮桌边的坐垫上睡着了'], [/晃晃椅/, '窝在晃晃椅上睡着了'], [/小桌/, '趴在小桌上睡着了'], [/栏杆/, '靠着栏杆睡着了'], [/门边|门框/, '靠着门框睡着了'], [/灶台|水槽/, '靠着灶台睡着了']];
const isBedroom = (room) => room === 'sisterRoom' || room === 'fishRoom' || room === 'sanmeiRoom';

function recentTouches(root, sinceAt) {
  try { return fs.readFileSync(touchFile(root), 'utf8').trim().split('\n').slice(-80).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((e) => e && Number(e.at) >= sinceAt); } catch { return []; }
}

/**
 * 进睡眠的地方调（妹妹的 qq_sleep、老大让她睡；姐姐的「去睡了：」）：记下她怎么睡下的，立刻报一次在哪。
 * where：'here'（就在原地眯）/ 'bed'（回自己床上）/ 屋子代号（去那间屋睡，比如 sisterRoom 挤到姐姐被窝、gallery 外廊）/ ''（没说）。
 * 2026-11-05 老大：睡哪她自己定、自己开口说；没来得及定就睡着了（困过头、话说到一半），就留在原地。
 */
export function fallAsleep(root, who, { where = '', reason = '', now = Date.now() } = {}) {
  const w = String(where || '').trim();
  const room = Object.hasOwn(HOUSE.rooms, w) ? w : '';

  if (room) goTo(root, who, room, { why: '去这儿睡', now: now - 1 }); // 她自己挪的（不是顺手挪的），睡下以后照旧听她的

  writeJson(intentFile(root, who), { who, where: room ? 'bed' : ['here', 'bed'].includes(w) ? w : '', reason: String(reason || '').slice(-400), at: now });

  return reportWhere(root, who, 'sleep', now);
}

/** 刚睡下这一下：回床（bed）还是就在原地（here）。她说了的听她的（where，或者她话里说了回屋 / 就在这儿眯）；都没说就留在原地。 */
function napMode(root, who, cur, now) {
  const it = readJson(intentFile(root, who));
  const fresh = it && now - (Number(it.at) || 0) < 10 * 60e3 ? it : null;

  if (fresh?.where) return fresh.where;
  if (!fresh) return 'bed'; // 不是从她进睡眠那条路来的（没有 fallAsleep 的记录，比如测试、旧数据）：照旧回床

  const r = String(fresh.reason || '');

  if (HERE_WORDS.test(r)) return 'here';
  if (BED_WORDS.test(r)) return 'bed';
  if (isBedroom(cur.room)) return 'bed';

  return 'here'; // 没说睡哪：困着困着就睡着了，人留在原地
}

function startNap(root, who, cur, now) {
  const mode = napMode(root, who, cur, now);

  if (mode === 'bed' || cur.doing === 'sleep') return { mode: 'bed', room: OWN_ROOM[who], spot: '床上', at: now };

  let pre = cur.room ? { room: cur.room, spot: cur.spot || '' } : placeFor(who, 'idle', now);

  if (cur.override?.auto && CHORE.test(cur.override.why || '')) pre = placeFor(who, cur.doing && cur.doing !== 'sleep' ? cur.doing : 'idle', now);
  if (isBedroom(pre.room)) return { mode: 'bed', room: pre.room, spot: pre.room === OWN_ROOM[who] ? '床上' : '挤在被窝里', at: now };
  if (NO_SLEEP.has(pre.room)) return { mode: 'bed', room: OWN_ROOM[who], spot: '床上', at: now };

  // 2026-11-19 灯室有了迷你躺床：在灯室原地睡着、又不在躺椅上，就躺到小躺床上（原来人平躺在地上）
  if (pre.room === 'lamp' && !/躺椅/.test(pre.spot || '')) return { mode: 'here', room: 'lamp', spot: '灯室的小躺床', at: now };

  return { mode: 'here', room: pre.room, spot: pre.spot || '', at: now };
}

/** 原地睡着的样子：靠在火边睡着了，身上盖着毯子，跟姐姐靠在一起（毯子、靠着谁照实写；对方走开了就不写靠着）。 */
function napPose(root, who, nap, now) {
  const base = POSES.find(([re]) => re.test(nap.spot))?.[1] || (nap.spot ? `在${nap.spot}睡着了` : `在${roomName(nap.room)}睡着了`);
  const ts = recentTouches(root, nap.at - 30 * 60e3).filter((e) => Number(e.at) <= now);
  const blanket = ts.some((e) => e.to === who && e.kind === 'blanket');
  // 2026-12-16 靠着的是家里其他人里的哪一个（住户表；白珑入住前就是姐妹俩彼此）
  const lean = others(who).find((o) => readJson(whereFile(root, o))?.room === nap.room && ts.some((e) => e.kind === 'lean' && ((e.from === who && e.to === o) || (e.from === o && e.to === who))));

  return [base, blanket ? '身上盖着毯子' : '', lean ? `跟${nameOf(lean, who)}靠在一起` : ''].filter(Boolean).join('，');
}

/** 给人看的「在哪」：圆客厅的火边 / 圆客厅，靠在火边睡着了（有 pose 就写样子）。 */
export function placeText(w) {
  if (w?.houchao?.place) return `候潮·${w.houchao.place}`; // 2026-11-21 人在候潮岛上
  if (!w?.room) return '';
  if (onTheWay(w)) return onTheWay(w); // 11-13 走路要时间
  if (w.pose) return `${roomName(w.room)}，${w.pose}`;

  return `${roomName(w.room)}${spotPhrase(w.room, w.spot, w.lean)}`;
}

/** 「的躺椅上，椅背放倒了，半躺着」：座位名里已经有屋名的（值班室的躺椅）去掉，免得说成「值班室的值班室的躺椅」。 */
function spotPhrase(room, spot, lean = false) {
  if (!spot) return '';

  const name = roomName(room), s = String(spot).startsWith(`${name}的`) ? String(spot).slice(name.length + 1) : String(spot);

  return `的${s}${lean && /躺椅/.test(s) ? '上，椅背放倒了，半躺着' : lean && /躺床/.test(s) ? '上，躺着' : ''}`;
}

// 2026-11-06 老大：「姐姐明明在跟妹妹一起看书，家里还写着她睡着了」——原来挪地方时写的那句话一直挂着（「回火边，她还靠着睡」37 分钟前写的）。
// 人留在那间屋没错（10-31 定的，不踢她走），但那句话只说那一刻：给了时长的到点前算数（做饭 40 分钟、她自己说待多久）；
// 没给时长的新鲜 20 分钟，后来干别的了就换成在干的事，都过了就只写「待着」。
const WHY_FRESH_MS = 20 * 60e3;
// 2026-11-08 老大要状态跟 3D 对得上：轮到她守灯、人却挪去了厨房，不能写「厨房 · 守灯」——人在灯跟前才算守灯，别的地方当闲着说
const AT_THE_LAMP = new Set(['watchRoom', 'lamp', 'gallery']);
export function overrideText(doingIn, placeText_, ov, now) {
  if (doingIn === 'watch' && AT_THE_LAMP.has(ov.room)) return '守灯';

  const doing = doingIn === 'watch' ? 'idle' : doingIn;
  const fallback = doing === 'idle' ? '待着' : placeText_;

  if (!ov.why) return fallback;
  if (ov.until) return ov.why;
  if (now - (Number(ov.at) || 0) >= WHY_FRESH_MS) return fallback;
  if (doing !== 'idle' && ov.doingThen != null && doing !== ov.doingThen) return fallback;

  return ov.why;
}

// 「人不挪」的开关：读这个家根目录的 config.json（桥接和姐姐用的是同一份），一分钟内不重读；读不到当开着
const stayPutCache = new Map();
function stayPutOn(root) {
  const c = stayPutCache.get(root);

  if (c && Date.now() - c.at < 60e3) return c.v;

  let v = true;

  try { v = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'))?.homeStayPut?.enabled !== false; } catch { v = true; }

  stayPutCache.set(root, { at: Date.now(), v });

  return v;
}

/** 每个进程定时报一次自己在哪（桥接报妹妹，姐姐进程报姐姐）。她自己挪过地方、还没到点就听她的（睡着、守灯除外）。 */
export function reportWhere(root, who, doing, now = Date.now()) {
  const cur = settleWhere(root, who, now) || {};
  let place = placeFor(who, doing, now);

  // 2026-11-11 晚（老大让主会话定的）：人不按钟点、不按在跟谁说话挪——醒着就留在原处，只换「在干嘛」那句（闲着写「待着」，不编吃早饭、弄晚饭、烤火发呆）；
  // 守灯、睡觉照旧。原来 17:00 妹妹正说在灯室按灯，被「跟老爹说话就去火边」从外廊挪回了圆客厅。config.json homeStayPut.enabled=false 回到原来的走位
  // 12-16 老大：在小房子里聊天、她自己又没挑地方（没有 home go 留下的、手上也没在做的事），就坐到客厅自己那只坐垫上，不留在原处
  const chose = Boolean((cur.override && (!cur.override.until || cur.override.until > now)) || cur.override?.after);
  const stay = doing !== 'sleep' && doing !== 'watch' && cur.room && !cur.follow && stayPutOn(root) && !(doing === 'house' && !chose);

  if (stay) place = { room: cur.room, spot: cur.spot || '', text: doing === 'idle' ? '待着' : place.text };
  let ov = cur.override && (!cur.override.until || cur.override.until > now) ? cur.override : null; // until 为空：一直待着，直到她自己再挪

  if (!ov && cur.override?.after) ov = cur.override.after; // goTo resume：到点回到她原来自己选的一直待着

  // 2026-11-03 老大：「姐姐自己说去厨房洗碗的，怎么显示成去厨房睡着了」——洗碗、做饭、吃饭、走过去碰人这种是程序顺手挪的（auto），
  // 一睡下就不算了；她自己用 home go 挪的地方照旧听她的（睡在外廊、挤到对方被窝里都算，老大 10-31 定的）
  if (doing === 'sleep' && ov?.auto) ov = ov.after || null; // resume 的：顺手记的那件不算了，她自己选的那处照旧

  let nap = null;

  if (doing === 'sleep') {
    nap = cur.doing === 'sleep' && cur.nap ? cur.nap : startNap(root, who, cur, now);

    // 睡着以后被抱走了 / 她自己 go 了（override 比睡下晚）：跟着挪，到了那儿接着睡
    if (ov && NO_SLEEP.has(ov.room)) { /* 睡着时挪到卫生间、厨房这种地方不算睡的地方，接着在原处睡 */ } else if (ov && Number(ov.at || 0) > nap.at && ov.room !== nap.room) nap = { ...nap, room: ov.room, spot: ov.room === OWN_ROOM[who] ? '床上' : isBedroom(ov.room) ? '挤在被窝里' : '', mode: isBedroom(ov.room) ? 'bed' : 'here' };
    else if (ov && nap.mode === 'bed' && !(Number(ov.at || 0) > nap.at)) nap = { ...nap, room: ov.room, spot: ov.room === OWN_ROOM[who] ? '床上' : isBedroom(ov.room) ? '挤在被窝里' : '', mode: isBedroom(ov.room) ? 'bed' : 'here' }; // 睡前她自己 go 去的地方

    place = { room: nap.room, spot: nap.spot, text: '睡着', ...(nap.mode === 'here' ? { pose: napPose(root, who, nap, now) } : {}) };
  } else {
    // 醒来在哪就是哪：刚醒那 20 分钟先待在原地，之后跟着在做的事走（程序顺手挪、她自己 go 都照常）
    if (cur.doing === 'sleep' && cur.room && (!ov || /^被抱(回来|到)/.test(ov.why || ''))) ov = { room: cur.room, spot: cur.spot || '', why: '刚睡醒', until: now + 20 * 60e3, auto: true, at: now };
    else if (cur.doing === 'sleep' && ov && Number(ov.at || 0) <= Number(cur.nap?.at || 0)) ov = { ...ov, why: '' }; // 睡前写的那句（「去这儿睡」）睡醒就过去了，人还在那儿
    if (ov) place = { room: ov.room, spot: ov.spot || '', text: overrideText(doing, place.text, ov, now) };
  }

  const keepLean = Boolean(cur.lean && cur.room === place.room && cur.spot === place.spot); // 2026-11-12 躺椅放倒了：人还在那把上就一直放倒着
  const pace = { ...(cur.busy && Number(cur.busy.until) > now ? { busy: cur.busy } : {}), ...(cur.queue?.length && doing !== 'sleep' ? { queue: cur.queue } : {}) }; // 11-13 走在路上、手上的事、排着的
  const next = { who, doing, ...place, at: now, ...pace, ...(cur.houchao && doing !== 'sleep' ? { houchao: cur.houchao } : {}) /* 2026-11-21 人在候潮 */, ...(keepLean ? { lean: true } : {}), ...(ov ? { override: ov } : {}), ...(nap ? { nap } : {}), ...(cur.follow ? { follow: cur.follow } : {}), since: cur.room === place.room ? cur.since || now : now };
  writeJson(whereFile(root, who), next);
  noteBackFrom(root, who, cur, next, now);

  return next;
}

/**
 * 2026-11-11 根治 A：给了时长的事（赶海 45 分钟、跑步 20 分钟）到点了，程序把她放回在做的事那儿——原来一声不响就换了屋，
 * 这个会话还说着「我在礁石滩」，别的会话只看到「你在圆客厅」。现在记一条动静「几点从哪儿回到哪儿」，【当下】和最近在做的都看得到。
 */
function noteBackFrom(root, who, cur, next, now) {
  const ov = cur.override;

  if (!ov?.until || ov.until > now || next.override === ov) return;

  // 2026-11-11 傍晚模拟测试：她挪地方时写的那句里还有下一步（「去外廊坐着……快五点再上灯室」），到点了留一笔，claim-check 的 goingLine 下次醒来提一句（去不去她定）
  if (ov.why && !ov.auto) homeMoment(root, who, 'ended', { why: String(ov.why).slice(0, 40), room: ov.room || cur.room || '', until: ov.until });

  if (!cur.room || cur.room === next.room || next.doing === 'sleep') return;

  homeMoment(root, who, 'back', { from: cur.room, to: next.room, why: String(ov.why || '').slice(0, 20), at: now });
}

// 11-12 带上是谁（一人一把的躺椅按这个挑她那把；刚 go 过还没报过位置的那份里没写）
export const readWhere = (root, who) => { const w = settleWhere(root, who);

  return w && !w.who ? { ...w, who } : w; };

// ── 2之二、老爹在家（2026-11-03 老大：「为我在家里添加上一些交互，让我可以参与到她们的生活当中」）────────────
// 老爹也是家里的人：在不在家、在哪间屋（他在控制台上做什么就在哪，跟她俩一样走 goTo，记在 在哪-owner.json），留字条，写守灯日志。
// 三个钟头没动静就当他出门了。她俩看一眼、醒来都看得见；叫他什么见下面 ownerCall。
const OWNER_AWAY_AFTER = 3 * HOUR;

// 2026-11-05 老大：「我是她们的父亲……想怎么称呼还是让她们自己来，不给她们选项了」——
// 她用 home action="call" 自己定、自己改，记在 称呼-<who>.json；给她看的字里提到他，都用她定的叫法。
// 没定过就用她一直在叫的（11-05 查聊天记录：妹妹多半叫老爹，姐姐叫老大）。
const CALL_BEFORE = Object.freeze({ fish: '老爹', sister: '老大', sanmei: '老大' }); // 2026-12-16 白珑一直叫老大
const callFile = (root, who) => path.join(homeDir(root), `称呼-${who}.json`);
const callCache = new Map(); // file -> { at, v }：一轮提示里要读几十次，3 秒内不重读
export function ownerCall(who, root = liveRoot) {
  const before = CALL_BEFORE[who] || '老大';

  if (!root) return before;

  const f = callFile(root, who), hit = callCache.get(f), t = Date.now();

  if (hit && t - hit.at < 3000) return hit.v || before;

  const v = String(readJson(f)?.call || '').trim();
  callCache.set(f, { at: t, v });

  return v || before;
}

/** 她自己定 / 改叫他什么（12 个字以内，空白去掉）。返回 { call, was }。 */
export function setOwnerCall(root, who, call, now = Date.now()) {
  const c = String(call || '').replaceAll(/\s+/g, '').slice(0, 12);

  if (!c) throw new Error('叫他什么还没写（text 填上）');
  if (!CALL_BEFORE[who]) throw new Error(`不认识的人：${who}`);

  const was = ownerCall(who, root);
  const cur = readJson(callFile(root, who)) || {};
  writeJson(callFile(root, who), { who, call: c, at: now, history: [...(cur.history || []), { call: c, at: now }].slice(-20) });
  callCache.delete(callFile(root, who));

  return { call: c, was };
}

/** 她自己定过没有（没定过 = 还在用以前的叫法）。 */
export const ownerCallChosen = (root, who) => Boolean(String(readJson(callFile(root, who))?.call || '').trim());
/** 老爹这会儿在不在家：没点出门 / 上班 / 下班（QQ 里说的也算）就算在家，返回最后记的（room / text / at）；出门了返回 null。
 *  2026-12-02 老大：「有时候我明明在家也没说出门，3D 家里却总是会显示为我不在家」——原来三个钟头没在家里点东西就当出门了，去掉。
 *  nowMs 留着是给调用方统一写法（不再按它判断）。 */
// eslint-disable-next-line no-unused-vars
export function ownerHere(root, nowMs = Date.now()) {
  const w = readJson(whereFile(root, 'owner'));

  return w?.room && !w.away ? w : null;
}

/** 在家、而且三个钟头内在家里点过（或说过到家）。QQ 里说「到家了 / 下班了」判「已经是这样了」用：记录太旧时多半是出门没点，照样记一次。 */
export function ownerHereRecent(root, nowMs = Date.now()) {
  const w = ownerHere(root, nowMs);

  return w && nowMs - (Number(w.at) || 0) < OWNER_AWAY_AFTER ? w : null;
}

/** 给她们看的「老爹在哪间屋（在干嘛）」：三个钟头内点过照写；再早的不替他说还在那间屋干那件事，只说没说出门、最后记的是几点在哪。 */
function ownerRoomText(ow, call, nowMs) {
  if (nowMs - (Number(ow.at) || 0) < OWNER_AWAY_AFTER) return { text: `${call}在家，在${roomName(ow.room)}（${ow.text}）`, fresh: true };

  return { text: `${call}在家（没说出门；家里最后记的是${dayClock(Number(ow.at) || 0, nowMs)} 在${roomName(ow.room)}，之后没再记）`, fresh: false };
}

// 2026-11-11 老大：「我现在上班了，应该要在出门那个按钮边上加一个上班和下班」。上班 / 下班也是出门（不在家），多记一个 out：
// 上班算到 12 个钟头、下班在路上算到 2 个钟头，过了就不替他说还在上班 / 还在路上（ownerPresenceLine 改说最后点的是什么）。
export const OWNER_OUT = Object.freeze({ work: { text: '上班去了', maxMs: 15 * HOUR }, // 12-18 996：八点出门、十点到家，12 个钟头不够，八点就变成「之后没再记」
  offwork: { text: '下班了，在回家路上', maxMs: 2 * HOUR } });

/** 出门；out = 'work' 上班 / 'offwork' 下班，不给就是普通出门。 */
export function ownerLeave(root, now = Date.now(), out = '') {
  const o = OWNER_OUT[out];

  writeJson(whereFile(root, 'owner'), { who: 'owner', away: true, room: '', text: o ? o.text : '出门了', ...(o ? { out } : {}), at: now });
}

/** 老爹这会儿在上班 / 下班路上：{ out, text, at }；不是、或者过了时长返回 null。 */
export function ownerOut(root, nowMs = Date.now()) {
  const w = readJson(whereFile(root, 'owner')), o = OWNER_OUT[w?.out], at = Number(w?.at) || 0;

  return w?.away && o && at <= nowMs && nowMs - at < o.maxMs ? { out: w.out, text: o.text, at } : null;
}

const notesFile = (root) => path.join(homeDir(root), '老爹的字条.jsonl');
/** 老爹留一张字条（贴在哪间屋：默认厨房冰箱上）。 */
export function writeOwnerNote(root, text, room = 'kitchen', now = Date.now()) {
  const t = String(text || '').replaceAll(/\s+/g, ' ').trim().slice(0, 200);

  if (!t) throw new Error('字条是空的');
  if (!Object.hasOwn(HOUSE.rooms, room)) throw new Error(`没有这间屋：${room}`);

  const note = { id: `n${now}`, at: now, room, text: t };
  fs.mkdirSync(homeDir(root), { recursive: true });
  fs.appendFileSync(notesFile(root), `${JSON.stringify(note)}\n`);

  return note;
}

/** 最近两天老爹留的字条（最多 5 张）。 */
export function readOwnerNotes(root, nowMs = Date.now(), n = 5) {
  try { return fs.readFileSync(notesFile(root), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => nowMs - x.at < 2 * 86_400e3).slice(-n); } catch { return []; }
}

const noteWhere = (room) => (room === 'kitchen' ? '厨房冰箱上' : roomName(room));

// ── 3. 守灯 ──────────────────────────────────────────────────────────────
// 2026-12-16 白珑入住：三个人轮。排班在 共享/家/守灯排班.json（她们商量了改这个文件就行，不用改代码）：
//   { "start": "2026-12-16", "nights": [ { "first": "fish", "second": "sister" }, { "first": "sister", "second": "sanmei" }, { "first": "sanmei", "second": "fish" } ] }
//   · 一夜 = 日落到第二天日出，按日落那天的北京日期算；start 那夜用 nights[0]，往后一夜一项，轮完从头再来。
//   · first 守前半夜（日落到十二点）、second 守后半夜（十二点到日出）；只写一项就是天天一样。
//   · start 之前的夜、文件读不到 / 写坏了：前者照原来两个人的分法（前半夜妹妹、后半夜姐姐），后者用下面的默认。
export const WATCH_ROTA_FILE = '守灯排班.json';
export const WATCH_DEFAULT_ROTA = Object.freeze({
  start: '2026-12-16',
  nights: Object.freeze([
    Object.freeze({ first: 'fish', second: 'sister' }),
    Object.freeze({ first: 'sister', second: 'sanmei' }),
    Object.freeze({ first: 'sanmei', second: 'fish' }),
  ]),
});
const OLD_ROTA_NIGHT = Object.freeze({ first: 'fish', second: 'sister' }); // 白珑来之前：你俩自己分的
const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const watchRotaFile = (root = DEFAULT_ROOT) => path.join(homeDir(root), WATCH_ROTA_FILE);

/** 读排班（读不到 / 坏了用默认）。只认住户表里入住了的人。 */
export function readWatchRota(root = DEFAULT_ROOT) {
  const raw = readJson(watchRotaFile(root));
  const nights = (Array.isArray(raw?.nights) ? raw.nights : []).filter((n) => n && isMovedIn(n.first) && isMovedIn(n.second)).map((n) => ({ first: n.first, second: n.second }));
  const start = /^\d{4}-\d{2}-\d{2}$/.test(String(raw?.start || '')) ? raw.start : WATCH_DEFAULT_ROTA.start;

  return nights.length > 0 ? { start, nights, from: 'file' } : { start: WATCH_DEFAULT_ROTA.start, nights: WATCH_DEFAULT_ROTA.nights.map((n) => ({ ...n })), from: 'default' };
}

/** 这一夜（按日落那天的北京日期，YYYY-MM-DD）谁守前半夜、谁守后半夜，还有谁歇着。 */
export function watchNightOf(nightDate, rota = readWatchRota()) {
  const day = (d) => Date.parse(`${d}T00:00:00Z`) / 86_400e3;
  const n = Math.round(day(nightDate) - day(rota.start));
  const pick = Number.isFinite(n) && n >= 0 ? rota.nights[n % rota.nights.length] : OLD_ROTA_NIGHT;
  const rest = homeResidents().filter((w) => w !== pick.first && w !== pick.second);

  return { night: nightDate, first: pick.first, second: pick.second, rest };
}

/** sun：{ sunrise, sunset }（北京时间小时数，weather.state() 给的）。拿不到就按 6:15 / 17:15。root：读哪份排班（测试给临时目录）。 */
export function watchState(nowMs, sun = {}, root = DEFAULT_ROOT) { return watchAt(realOf(nowMs), sun, root); }

/** 同上，realMs 已经是真实时间。返回 who（此刻归谁：fish / sister / sanmei）、first / second / rest（这一夜的排班）、night（哪一夜）。 */
function watchAt(realMs, sun = {}, root = DEFAULT_ROOT) {
  const sr = Number(sun.sunrise) || 6.25, ss = Number(sun.sunset) || 17.25;
  const h = bjHour(realMs);
  const lit = h >= ss || h < sr;
  // 一夜按日落那天算：十二点以后、日出以前还是前一天那夜；白天给的是今晚（日落后）那夜
  const nightDate = new Date(realMs + BJ - (h < sr ? 86_400e3 : 0)).toISOString().slice(0, 10);
  const plan = watchNightOf(nightDate, readWatchRota(root));
  const restText = plan.rest.length > 0 ? `，${plan.rest.map((w) => callOf(w)).join('、')}歇着` : '';

  if (!lit) return { lit: false, who: null, part: '', ...plan, text: `白天，灯歇着，${fmtH(ss)} 日落点灯（今晚前半夜${callOf(plan.first)}、后半夜${callOf(plan.second)}${restText}）` };

  const first = h >= ss; // 日落到半夜十二点：前半夜；十二点到日出：后半夜

  return {
    lit: true, who: first ? plan.first : plan.second, part: first ? '前半夜' : '后半夜', ...plan,
    text: first ? `灯亮着，前半夜归${callOf(plan.first)}，十二点交给${callOf(plan.second)}${restText}` : `灯亮着，后半夜归${callOf(plan.second)}，${fmtH(sr)} 日出熄灯${restText}`,
  };
}

const fmtH = (h) => `${Math.floor(h)}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;

const logFile = (root) => path.join(homeDir(root), '守灯日志.md');
export function writeWatchLog(root, who, text, now = Date.now()) {
  const line = String(text || '').replaceAll(/\s+/g, ' ').trim().slice(0, 300);

  if (!line) throw new Error('日志是空的');

  const f = logFile(root);
  fs.mkdirSync(path.dirname(f), { recursive: true });

  if (!fs.existsSync(f)) fs.writeFileSync(f, '# 守灯日志\n\n灯塔的家，三个人轮着守（排班在 守灯排班.json）。谁守谁写一句。\n\n');

  const t = new Date(realOf(now) + BJ).toISOString();
  fs.appendFileSync(f, `- ${t.slice(0, 10)} ${t.slice(11, 16)} ${who === 'owner' ? '老爹' : callOf(who) || '妹妹'}：${line}\n`);

  return { at: now, line };
}

export function readWatchLog(root, n = 8) {
  try { return fs.readFileSync(logFile(root), 'utf8').split('\n').filter((l) => l.startsWith('- ')).slice(-n).map((l) => l.slice(2)); } catch { return []; }
}

// ── 4. 外面：潮、月、季节、随机的事 ─────────────────────────────────────
const SYNODIC = 29.530_588_853;
const NEW_MOON_REF = Date.UTC(2000, 0, 6, 18, 14); // 2000-01-06 18:14 UTC 新月
export function moonOf(nowMs) {
  const age = (((nowMs - NEW_MOON_REF) / 86_400e3) % SYNODIC + SYNODIC) % SYNODIC;
  const names = [[1.5, '新月，夜里没月亮，星星最多'], [6.4, '月牙，傍晚挂在西边'], [8.9, '上弦月，前半夜在天上'], [13.8, '月亮快圆了'], [15.8, '满月，海面上一条亮带'], [21.1, '月亮缺了一点，后半夜才升起来'], [23.6, '下弦月，后半夜从东边海上升起来'], [28.1, '残月，天亮前才露一下'], [30, '新月，夜里没月亮，星星最多']];

  return { age: Math.round(age * 10) / 10, text: names.find(([d]) => age < d)[1], spring: age < 2.5 || age > 27 || Math.abs(age - 14.8) < 2.5 };
}

/** 半日潮：一天两涨两落（周期约 12 小时 25 分）。高潮时刻按月亮走（月亮过中天后约 2 小时），只是模拟，大概齐。 */
export function tideOf(nowMs) {
  const { age, spring } = moonOf(nowMs);
  const highAt = (age / SYNODIC) * 24.84 + 2; // 当天第一次高潮大约在几点（北京时间，每天推迟约 50 分钟）
  const phase = (((bjHour(nowMs) - highAt) / 12.42) % 1 + 1) % 1; // 0 = 满潮
  const level = Math.cos(phase * 2 * Math.PI); // 1 满 -1 干
  let text = level > 0.8 ? '满潮，浪拍到石台基' : level < -0.8 ? '干潮，礁石和牡蛎壳都露出来了' : phase < 0.5 ? '落潮' : '涨潮';

  if (spring && Math.abs(level) > 0.8) text += '（大潮，比平时涨得高、退得远）';

  return { level: Math.round(level * 100) / 100, text };
}

function season(m) {
  if (m >= 3 && m <= 5) return 'spring';
  if (m >= 6 && m <= 8) return 'summer';
  if (m >= 9 && m <= 11) return 'autumn';

  return 'winter';
}

// 事件池：when 是条件（小时、季节、天气……），w 是权重。都是那片海上真有的事（嵊泗、花鸟岛、长江口外）。
const EVENTS = [
  { k: 'ship', w: 6, t: '一条集装箱船往洋山港开过去，船身上码得满满当当', when: (c) => c.day },
  { k: 'ship', w: 5, t: '远处一条大船亮着灯往长江口开，灯一串一串的', when: (c) => !c.day },
  { k: 'ship', w: 3, t: '嵊泗的客轮突突地开过去，甲板上有人朝灯塔挥手', when: (c) => c.day && c.h > 7 && c.h < 17 && !c.fog },
  { k: 'ship', w: 4, t: '海上一片渔火，冬汛的带鱼船出来了', when: (c) => !c.day && (c.m >= 11 || c.m <= 1) },
  { k: 'ship', w: 3, t: '几条小渔船回港，船尾跟着一群海鸥', when: (c) => c.h > 5 && c.h < 9 },
  { k: 'ship', w: 2, t: '一条油轮在远处下了锚，夜里亮着桅灯一动不动', when: (c) => c.h > 18 || c.h < 4 },
  { k: 'ship', w: 1, t: '引航船贴着浪开出去，去接一条要进港的大船', when: () => true },
  { k: 'bird', w: 5, t: '一只海鸥落在外廊栏杆上，歪头往灯室里看', when: (c) => c.day && !c.rain },
  { k: 'bird', w: 3, t: '一队候鸟排成人字往南飞，叫声从头顶过去', when: (c) => c.day && (c.m === 10 || c.m === 11 || c.m === 3 || c.m === 4) },
  { k: 'bird', w: 2, t: '几只鸬鹚贴着海面飞，一头扎进水里', when: (c) => c.day },
  { k: 'bird', w: 2, t: '夜里有只迷路的小鸟绕着灯打转，转了几圈飞走了', when: (c) => !c.day && (c.m >= 9 && c.m <= 11) },
  { k: 'fish', w: 4, t: '看鱼间窗外游过一群小黄鱼，黄澄澄的', when: (c) => c.m >= 3 && c.m <= 6 },
  { k: 'fish', w: 4, t: '看鱼间窗外一条带鱼竖着漂，银亮亮的', when: (c) => c.m >= 10 || c.m <= 1 },
  { k: 'fish', w: 3, t: '一只海蜇慢慢漂过看鱼间的全景窗', when: (c) => c.m >= 7 && c.m <= 10 },
  { k: 'fish', w: 2, t: '一条鲳鱼贴着全景窗转了一圈', when: (c) => c.m >= 4 && c.m <= 10 },
  { k: 'fish', w: 1, t: '远处海面上一个灰背一拱，是江豚', when: (c) => c.day && !c.rough },
  { k: 'sea', w: 4, t: '浪一阵一阵拍在礁石上，白沫溅得老高', when: (c) => c.rough },
  { k: 'sea', w: 3, t: '退潮了，礁石缝里露出一片牡蛎壳和小螃蟹', when: (c) => c.tide < -0.7 && c.day },
  { k: 'sea', w: 3, t: '涨大潮，浪一直漫到石台基边上', when: (c) => c.tide > 0.7 && c.spring },
  { k: 'sea', w: 2, t: '海面平得像一块蓝玻璃，一点风都没有', when: (c) => !c.rough && !c.rain },
  { k: 'sky', w: 4, t: '月亮从东边海面上升起来，海上铺开一条亮带', when: (c) => !c.day && c.moonUp },
  { k: 'sky', w: 3, t: '一颗流星从灯室上头划过去', when: (c) => !c.day && !c.cloud && (c.m === 8 || c.m === 11 || c.m === 12) },
  { k: 'sky', w: 2, t: '没月亮，银河淡淡地横在头顶', when: (c) => !c.day && !c.cloud && !c.moonUp },
  { k: 'sky', w: 3, t: '晚霞把整片海都染成橘的，跟塔身一个色', when: (c) => Math.abs(c.h - c.ss) < 0.8 && !c.rain },
  { k: 'sky', w: 2, t: '雨停了，东边海上挂了一道彩虹', when: (c) => c.day && c.wasRain && !c.rain },
  { k: 'sky', w: 2, t: '猎户座从东边海上升起来了', when: (c) => !c.day && c.h > 21 && (c.m >= 10 || c.m <= 2) && !c.cloud },
  { k: 'weather', w: 5, t: '雨点砸在灯室玻璃上，噼噼啪啪', when: (c) => c.rain },
  { k: 'weather', w: 3, t: '起雾了，海上白茫茫一片，远处有船在拉雾笛', when: (c) => c.fog },
  { k: 'weather', w: 3, t: '北风刮起来了，外廊的椅子得搬进值班室', when: (c) => c.rough && (c.m >= 10 || c.m <= 3) },
  { k: 'island', w: 2, t: '补给船靠了礁石，送来米、灯油和信', when: (c) => c.day && c.dow === 3 && c.h > 9 && c.h < 15 },
  { k: 'island', w: 2, t: '对面花鸟岛上的渔民在晒鱼鲞，一排排挂着', when: (c) => c.day && (c.m >= 10 || c.m <= 2) },
  { k: 'island', w: 1, t: '对面岛上民宿亮起一串小灯', when: (c) => !c.day && c.h < 23 }
];
function hashStr(s) { let h = 2_166_136_261;

 for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 16_777_619); }

 return h >>> 0; }

function rng(seed) { let a = seed;

 return () => { a = (a + 0x6D_2B_79_F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

 return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296; }; }

/** 某个整点那一小时里发生的事（0～2 件），同一小时谁来算都一样。weather：weather.state()。 */
export function eventsOfHour(hourStartMs, weather = null) {
  const h = bjHour(hourStartMs), m = bjMonth(hourStartMs);
  const sr = Number(weather?.sunrise) || 6.25, ss = Number(weather?.sunset) || 17.25;
  const code = Number(weather?.code) || 0;
  const moon = moonOf(hourStartMs);
  const moonRise = (moon.age / SYNODIC) * 24.84 + 6; // 月出大约几点（新月跟太阳一起出，每天推迟约 50 分钟）
  const sinceRise = ((h - moonRise) % 24 + 24) % 24;
  const c = {
    h, m, ss, dow: new Date(hourStartMs + BJ).getUTCDay(), day: h >= sr && h < ss,
    rain: Boolean(weather?.rain), wasRain: !weather?.rain && weather?.rainedAgoH != null && Number(weather.rainedAgoH) > 0 && Number(weather.rainedAgoH) < 2, fog: code === 45 || code === 48, cloud: code >= 3,
    rough: code >= 61 || (season(m) === 'winter' && hashStr(bjDay(hourStartMs)) % 3 === 0),
    tide: tideOf(hourStartMs).level, spring: moon.spring, moonUp: moon.age > 2 && sinceRise < 12.4
  };
  const r = rng(hashStr(`lighthouse:${Math.floor(hourStartMs / HOUR)}`));
  const pool = EVENTS.filter((e) => e.when(c));
  const out = [];
  const n = r() < 0.35 ? 0 : r() < 0.75 ? 1 : 2;

  for (let i = 0; i < n && pool.length > 0; i++) {
    const total = pool.reduce((s, e) => s + e.w, 0);
    let x = r() * total;
    const idx = pool.findIndex((e) => (x -= e.w) < 0);
    const e = pool.splice(Math.max(0, idx), 1)[0];
    out.push({ at: hourStartMs + Math.floor(r() * HOUR), kind: e.k, text: e.t });
  }

  return out.sort((a, b) => a.at - b.at);
}

/** 最近 hours 小时里已经发生的事（不含还没到点的）。 */
export function recentEvents(nowMs, weather, hours = 6) {
  const start = Math.floor(nowMs / HOUR) * HOUR;
  const all = [];

  for (let i = hours - 1; i >= 0; i--) all.push(...eventsOfHour(start - i * HOUR, weather));

  return all.filter((e) => e.at <= nowMs);
}

/** 太阳从哪扇窗照进来（一句）。 */
export function sunWindow(nowMs, weather) {
  const h = bjHour(nowMs), sr = Number(weather?.sunrise) || 6.25, ss = Number(weather?.sunset) || 17.25;

  if (h < sr || h >= ss + 0.4) return '';
  if (weather?.rain) return '外面下着雨，窗上都是水';
  if (Number(weather?.code) === 3 || Number(weather?.cloudPct) >= 88) return '外面阴着，窗边的光软软的，没有太阳照进来';
  if (h < sr + 2.5) return `早上的太阳从三妹屋的东窗照进来${Number(weather?.cloudPct) >= 60 ? '' : '，那串玻璃珠在她屋的墙上、地板上落了好几片小彩虹'}，妹妹屋的北窗也亮了`; // 12-16 白珑的玻璃珠
  if (h < 13) return '太阳在南边海上，读书层的朝海大窗最亮';
  if (h < ss - 1) return '下午的太阳从客厅西窗斜进来，落在火和矮桌上';

  return '夕阳从姐姐屋的西窗和客厅西窗照进来，整屋都是橘的';
}

// ── 给她看的：叫醒时那一两句、home 工具看一眼、控制台 ─────────────────────
// 天气：桥接每分钟存一份（saveWeather），home 工具跑在单独的进程里，从这儿读
const weatherFile = (root) => path.join(homeDir(root), '天气.json');
export function saveWeather(root, w) { if (w) writeJson(weatherFile(root), w); }

const weatherOr = (root, w) => w || readJson(weatherFile(root)) || {};
/** realMs：真实时间（调用方先 realOf 过）。 */
export function outsideNow(realMs, weather, root = DEFAULT_ROOT) {
  return { tide: tideOf(realMs).text, moon: moonOf(realMs).text, sun: sunWindow(realMs, weather), watch: watchAt(realMs, weather || {}, root), events: recentEvents(realMs, weather, 2).slice(-2) };
}

/**
 * 老爹此刻：一行事实（2026-11-06 她俩回信都要，M38、M39，每次醒来带）。
 * 2026-11-11 根治 A（老大：早上刚起床被说「到公司了吧」、上了一早上班抖音上还被说「早呀」）：不再替他猜「这会儿在不在家」，
 * 三样事实各带时间摆出来，她自己看——家里记的（控制台点的、聊天里说「到家了 / 去上班了」同步的）、今天在哪儿说过话（所有地方合起来，含抖音）、这阵子做了什么。
 * said：[{ place, at }] 他说过的话（at 本机钟），调用方从各处聊天记录收齐；不给就不写说话那半句。
 */
export function ownerPresenceLine(root, who, nowMs = Date.now(), { said = [] } = {}) {
  const call = ownerCall(who, root);

  return `【${call}】${ownerRoutineText(root, call, nowMs)}${ownerHomeText(root, call, nowMs)}${ownerWearText(root, nowMs)}${ownerSaidText(said, nowMs)}${ownerDidLine(root, who, nowMs)}`;
}

/**
 * 2026-12-19 老大：「她们也要知道我穿着啥衣服」「合照要以当天穿着的服装为准」。在家穿那一季的居家服，上班穿灰西装，
 * 别的出门穿那一季的外出服（季节、天气跟 3D 家立牌同一套挑法，src/owner-wear.js）。回 { key, text, ref }，ref 是合照带的参考图。
 */
export function ownerWearNow(root, nowMs = Date.now()) {
  const real = realOf(nowMs), w = readJson(whereFile(root, 'owner'));
  const home = Boolean(w?.room) && !w.away;
  const r = readJson(path.join(homeDir(root), '老爹作息.json'));
  const dow = ((new Date(real + BJ).getUTCDay() + 6) % 7) + 1;
  const workday = Array.isArray(r?.workDays) && r.workDays.map(Number).includes(dow);
  const wear = ownerWearOf({ home, out: ownerOut(root, nowMs)?.out || '', weather: weatherOr(root), workday, realMs: real });

  return { ...wear, ref: ownerWearRef(homeDir(root), wear.key) };
}

/** 【老爹】那一行里的一句：他这会儿穿着什么。家里记的太旧（三个钟头前点的、上班下班也过了时长）就不说，跟上面一样不替他猜。 */
function ownerWearText(root, nowMs) {
  try {
    const at = Number(readJson(whereFile(root, 'owner'))?.at) || 0;

    if (!ownerOut(root, nowMs) && !(at > 0 && at <= nowMs && nowMs - at < OWNER_AWAY_AFTER)) return '';

    return `他这会儿穿着${ownerWearNow(root, nowMs).text}。`;
  } catch {
    return '';
  }
}

/**
 * 2026-12-18 老爹：「跟大姐二姐反复说了很多次我 996，除了周末不用给我备饭菜，她们总是记不住」「总是反复问我几点下班，给我备了菜」。
 * 他说过的只在聊天里、交接和本子的长文里，换会话、聊久了就沉下去；叫醒时只看得到「08:10 去上班了」，过了钟点还变成「之后没再记」，
 * 到饭点就问几点下班、给他备一份。作息做成一句固定的话（共享/家/老爹作息.json），每次叫醒三姐妹都在【老爹】那一行最前面。
 */
const ROUTINE_DAYS = ['', '一', '二', '三', '四', '五', '六', '日'];
export function ownerRoutineText(root, call = '老爹', nowMs = Date.now()) {
  const r = readJson(path.join(homeDir(root), '老爹作息.json'));

  if (!r || !Array.isArray(r.workDays) || r.workDays.length === 0) return '';

  const dow = ((new Date(realOf(nowMs) + BJ).getUTCDay() + 6) % 7) + 1; // 1=周一 … 7=周日
  const days = r.workDays.map(Number).sort((a, b) => a - b);
  const span = days.length > 1 && days.every((d, i) => i === 0 || d === days[i - 1] + 1) ? `周${ROUTINE_DAYS[days[0]]}到周${ROUTINE_DAYS[days.at(-1)]}` : days.map((d) => `周${ROUTINE_DAYS[d]}`).join('、');
  const off = [1, 2, 3, 4, 5, 6, 7].filter((d) => !days.includes(d)).map((d) => `周${ROUTINE_DAYS[d]}`).join('、');
  const today = days.includes(dow) ? `今天周${ROUTINE_DAYS[dow]}，上班` : `今天周${ROUTINE_DAYS[dow]}，他休息`;

  return `他${span}上班，${r.leave || ''}出门、${r.back || ''}到家，${r.workdayMeals || ''}${off ? `；${off}${r.offdayMeals || '在家'}` : ''}（他说过好多回）。${today}。`;
}

/** 家里记的最后一笔（回家在哪间屋 / 出门 / 上班 / 下班），带时间；过了常理的时长补一句「之后没再记」。 */
function ownerHomeText(root, call, nowMs) {
  const last = readJson(whereFile(root, 'owner')), at = Number(last?.at) || 0;

  if (!(at > 0 && at <= nowMs)) return '家里还没记过他在哪。';

  const { what, maxMs } = ownerRecordWhat(last, call);

  return `家里记的：${dayClock(at, nowMs)} ${what}${nowMs - at >= maxMs ? '，之后没再记' : ''}。`;
}

/** 家里那一笔记的是什么、过多久算「之后没再记」。 */
function ownerRecordWhat(last, call) {
  if (last?.room && !last.away) return { what: `在${roomName(last.room).replaceAll('老大', call)}`, maxMs: OWNER_AWAY_AFTER };

  const o = last?.away ? OWNER_OUT[last.out] : null;

  if (!o) return { what: '出门了', maxMs: OWNER_OUT.work.maxMs };

  return { what: last.out === 'work' ? '去上班了' : '下班了，在回家路上', maxMs: o.maxMs };
}

/** 今天在哪儿说过话：最早一句、最近一句（地方 + 钟点）；今天没说过就写上一次。 */
export function ownerSaidText(said, nowMs = Date.now()) {
  const rows = (Array.isArray(said) ? said : []).filter((r) => Number(r?.at) > 0 && Number(r.at) <= nowMs).sort((a, b) => a.at - b.at);

  if (rows.length === 0) return '';

  const today = new Date(realOf(nowMs) + BJ).toISOString().slice(0, 10);
  const todays = rows.filter((r) => new Date(realOf(Number(r.at)) + BJ).toISOString().slice(0, 10) === today);
  const one = (r) => `${dayClock(Number(r.at), nowMs).replace(/^今天 /, '')}（${r.place}）`;

  if (todays.length === 0) return `今天还没说过话，上一次是${one(rows.at(-1))}。`;

  const first = one(todays[0]), last = one(todays.at(-1));

  return first === last ? `今天说过话：${first}。` : `今天说过话：最早 ${first}，最近 ${last}。`;
}

/** 北京时间「今天 / 昨天 HH:MM」，再早写「MM-DD HH:MM」。两个参数都是本机时间。 */
function dayClock(atMs, nowMs) {
  const a = new Date(realOf(atMs) + BJ).toISOString(), n = new Date(realOf(nowMs) + BJ).toISOString();
  const yest = new Date(realOf(nowMs) + BJ - 86_400e3).toISOString().slice(0, 10);
  const clock = a.slice(11, 16);

  if (a.slice(0, 10) === n.slice(0, 10)) return `今天 ${clock}`;
  if (a.slice(0, 10) === yest) return `昨天 ${clock}`;

  return `${a.slice(5, 10)} ${clock}`;
}

// 2026-11-10 老大：他 21:53 就到家吃完了，私聊的她 22:00 还说「听见门响了，先去吃面」。回家出门、吃了什么是他自己点的，程序知道，按真事实带时间写上，不靠谁转述。
const OWNER_DID_RE = /回家了|出门了|下班了|吃了|喝了/; // 上班去了不列：上面那句已经说了在上班
const OWNER_DID_WINDOW_MS = 3 * 3600e3, OWNER_DID_MAX = 8;

function ownerDidLine(root, who, nowMs) {
  let rows = [];

  try { rows = fs.readFileSync(path.join(homeDir(root), '老爹的动静.jsonl'), 'utf8').trim().split('\n').slice(-80).map((l) => JSON.parse(l)); } catch { return ''; }

  const items = rows.filter((e) => (e?.kind === 'touch' || OWNER_DID_RE.test(String(e?.text))) && (e.to === 'both' || e.to === who) && Number(e.at) <= nowMs && nowMs - Number(e.at) < OWNER_DID_WINDOW_MS)
    .slice(-OWNER_DID_MAX).map((e) => `${new Date(realOf(Number(e.at)) + BJ).toISOString().slice(11, 16)} ${String(e.text).replace('{老爹}', '')}`);

  return items.length ? `这阵子：${items.join('；')}。` : '';
}

/** 叫醒时那一段（短）。sig 用来判断有没有变：变了才带，没变一小时带一次（调用方管）。 */
export function homeLine(root, who, nowMs, weatherIn) {
  const weather = weatherOr(root, weatherIn);
  // 2026-12-16 家里其他人（住户表）：白珑入住前姐妹俩各自就只有彼此，跟原来一样
  const me = readWhere(root, who), folks = others(who).map((w) => ({ w, x: readWhere(root, w), name: nameOf(w, who) }));
  const o = outsideNow(realOf(nowMs), weather, root);
  const parts = [];

  if (me?.room) parts.push(`你在${placeText(me)}`);
  for (const { x: other, name: otherName } of folks) { if (other?.room && nowMs - (other.at || 0) < 30 * 60e3) { let word = '';

 try { word = me?.room ? relationWord(me.room, other.room) : ''; } catch { word = ''; }

 parts.push(other.houchao?.place ? `${otherName}在候潮·${other.houchao.place}` : `${otherName}在${roomName(other.room)}（${other.pose || other.text}${word ? `，${word}` : ''}）`); } } // 2026-11-21 对方在候潮

  const ow = ownerHere(root, nowMs);

  if (ow) parts.push(ownerRoomText(ow, ownerCall(who, root), nowMs).text);

  const note = readOwnerNotes(root, nowMs, 1)[0];

  if (note && nowMs - note.at < 12 * HOUR) parts.push(`${noteWhere(note.room)}贴着${ownerCall(who, root)}留的字条：「${note.text}」`);

  const out = [o.sun, o.tide].filter(Boolean).join('；');
  const ev = o.events.at(-1);
  const watch = o.watch.lit ? (o.watch.who === who ? `今晚${o.watch.part}归你守灯` : `${o.watch.part}${nameOf(o.watch.who, who) || '妹妹'}守灯`) : '';
  const extras = homeLineExtras.map((fn) => { try { return fn(root, who, nowMs) || {}; } catch { return {}; } });
  const extraText = extras.map((x) => x.text).filter(Boolean).join('；');
  const text = `【家·灯塔】${parts.length > 0 ? `${parts.join('；')}。` : ''}外面：${out}${ev ? `；${ev.text}` : ''}。${watch ? `${watch}。` : ''}${extraText ? `${extraText}。` : ''}`;
  const sig = [me?.room, folks.map((f) => f.x?.room).join(','), o.tide.slice(0, 2), o.watch.who, ev?.at, ow?.room || '', note?.id || '', ...extras.map((x) => x.sig || '')].join('|');

  return { text, sig };
}

/** home 工具「看一眼」：这间屋里有什么、谁在、外面怎么样。 */
/** nowMs 是本机时间；调用方手里已经是真实时间就传 { realMs }（拍照那边）。 */
export function lookAround(root, who, nowMs, weatherIn, { realMs } = {}) {
  const weather = weatherOr(root, weatherIn);
  const r = Number.isFinite(realMs) ? realMs : realOf(nowMs);
  const me = readWhere(root, who) || placeFor(who, 'idle', nowMs);
  const folks = others(who).map((w) => ({ x: readWhere(root, w), name: nameOf(w, who) })); // 2026-12-16 家里其他人（住户表）

  // 2026-11-21 人在候潮岛上：家里这会儿看不到，说一声在哪、怎么看岛上、怎么回来
  if (me.houchao?.place) return `你这会儿在候潮·${me.houchao.place}，不在灯塔家里。岛上周围用 city_look 看；在家里挪地方、做事就算回来了（走桥回来大概一会儿）。`;

  const roomId = HOUSE.rooms[me.room] ? me.room : 'living', room = HOUSE.rooms[roomId];
  const o = outsideNow(r, weather, root);
  const here = roomNow(root, roomId, nowMs, who).stuff;
  const lines = [`${onTheWay(me, nowMs) ? `你正在${onTheWay(me, nowMs)}，到了是${room.name}` : `你在${room.name}${me.pose ? `，${me.pose}` : spotPhrase(me.room, me.spot, me.lean)}`}。${me.busy?.task && Number(me.busy.until) > nowMs ? `手上在${me.busy.what}，还要${minsText(Number(me.busy.until) - nowMs)}。` : ''}${me.queue?.length ? `完了接着：${me.queue.map((q) => (q.room === 'here' ? q.opts?.why : `去${roomName(q.room)}`) || '').filter(Boolean).join('、')}。` : ''}这间屋里：${room.items.join('；')}。${here.length > 0 ? `\n现在这儿放着：${here.join('；')}。` : ''}`];

  if (roomId === 'lamp') lines.push(`${airconLine(readAircon(root), weather, nowMs)}。`); // 2026-11-19 灯室的迷你空调：几度、开没开（只给事实）

  // 2026-11-08 空间感（src/home-space.js，跟 3D 家同一份图纸）：屋子多大、东西离你几步在哪边、门通哪儿
  try { const size = roomSizeText(roomId), at = spotIn(roomId, me);

 if (size) lines.push(`这屋子：${size}。`);

 lines.push(...aroundText(roomId, at, roomName).map((l) => l.replaceAll('老大', ownerCall(who, root)))); } catch { /* 算不出就不说 */ }

  for (const { x: other, name: otherName } of folks) { if (other?.room) { let rel = '';

 try { rel = relationText(roomId, me, other.room, other, otherName); } catch { rel = ''; }

 lines.push(`${otherName}在${roomName(other.room)}（${other.pose || other.text}）。${rel}`); } }

  const ow = ownerHere(root, nowMs);

  if (ow) { let rel = '';

 const said = ownerRoomText(ow, ownerCall(who, root), nowMs);

 if (said.fresh) try { rel = relationText(roomId, me, ow.room, ow, ownerCall(who, root)); } catch { rel = ''; } // 太旧的不说隔几步（他多半不在那间屋了）

 lines.push(`${said.text}。${rel}`); }

  for (const n of readOwnerNotes(root, nowMs, 3)) lines.push(`${noteWhere(n.room)}贴着${ownerCall(who, root)}留的字条（${new Date(realOf(n.at) + BJ).toISOString().slice(5, 16).replace('T', ' ')}）：「${n.text}」`);

  lines.push(`外面：${[o.sun, o.tide].filter(Boolean).join('；')}。${o.watch.text}。`);

  // 2026-11-03 月亮和星星按真实的天（src/sky.js）：月相、在哪、几点升落、亮星星座、行星、银河、流星雨
  try { const sky = skyLook(r, weather);

 if (sky) lines.push(`天上：${sky}`); } catch { /* 算不出就不说 */ }

  const ev = recentEvents(r, weather, 3);

  if (ev.length > 0) lines.push(`这几个钟头海上的事：${ev.map((e) => `${new Date(e.at + BJ).toISOString().slice(11, 16)} ${e.text}`).join('；')}。`);

  const log = readWatchLog(root, 2);

  if (log.length > 0) lines.push(`守灯日志最后几句：${log.join(' / ')}`);

  return lines.join('\n');
}

/** 控制台用：整座家的快照。 */
export function homeSnapshot(root, nowMs, weatherIn) {
  const weather = weatherOr(root, weatherIn);

  const r = realOf(nowMs);

  return { ok: true, now: nowMs, realNow: r, house: HOUSE, where: { fish: withActs(readWhere(root, 'fish')), sister: withActs(readWhere(root, 'sister')), ...(isMovedIn('sanmei') ? { sanmei: withActs(readWhere(root, 'sanmei')) } : {}), owner: ownerHere(root, nowMs) } /* 2026-12-16 白珑入住了才进快照（住户表） */, ownerOut: ownerOut(root, nowMs), notes: readOwnerNotes(root, nowMs, 5), outside: outsideNow(r, weather, root), events: recentEvents(r, weather, 12), log: readWatchLog(root, 12), fishLog: readFishLog(root, 30), moon: moonOf(r), tide: tideOf(r), outdoor: { ...outdoorSnap(readJson(outdoorFile(root)), r, tideOf), fed: readRows(path.join(homeDir(root), '户外日志.jsonl'), { since: r - FED_MS, max: 100 }).some((x) => x.kind === 'gulls') }, roomsNow: Object.fromEntries(ROOM_IDS.map((id) => [id, roomNow(root, id, nowMs)])), aircon: airconSnap(root, weather, nowMs) };
}

/** 坐下（2026-11-08）：text 写坐哪（沙发、窗台座、晃晃椅……），先认这间屋的，再认别的屋，人走过去真坐那儿。 */
// 2026-11-12 灯室、值班室的躺椅：text 带「放倒」「半躺」就放倒（椅背仰下去、脚托抬平），带「坐直」就收回来；不说就照原来那样。
// text 里点了屋名（灯室的躺椅、值班室 放倒）就先在那间屋里找。
const LEAN_BACK = /放倒|放平|半躺|躺下|躺着|躺在|躺平|仰着|往后仰|靠下去/, LEAN_UP = /坐直|坐起|收起|竖起|扶起|立起/;
const ROOMS_BY_NAME = () => ROOM_IDS.map((id) => [id, roomName(id)]).sort((a, b) => b[1].length - a[1].length);

export function sitDown(root, who, text, { minutes, now = Date.now(), auto = false } = {}) {
  const q = String(text || '').trim(), cur = readJson(whereFile(root, who)) || {}, here = cur.room;
  const named = ROOMS_BY_NAME().find(([, n]) => q.includes(n))?.[0], pool = named ? SEATS.filter((s) => s.room === named) : [];
  const onRecliner = !named && (LEAN_BACK.test(q) || LEAN_UP.test(q)) ? SEATS.find((s) => s.recline && s.room === here && s.n === cur.spot) : null; // 已经坐在躺椅上，只说「坐直」「放倒」
  const seat = SEATS.find((s) => s.n === q) || onRecliner || pool.find((s) => s.re.test(q)) || SEATS.find((s) => s.room === here && s.re.test(q)) || SEATS.find((s) => s.re.test(q) && !(/床边/.test(q) && s.room !== OWN_ROOM[who]));

  if (!seat) throw new Error(`没找到能坐的「${q}」。家里能坐的：${[...new Set(SEATS.map((s) => `${roomName(s.room)}${spotPhrase(s.room, s.n)}`))].join('、')}`);

  const same = cur.room === seat.room && cur.spot === seat.n;
  const lean = Boolean((seat.recline || seat.bed) && (LEAN_BACK.test(q) || (seat.bed && /躺/.test(q.replace(/小?躺床/g, ''))) || (!LEAN_UP.test(q) && same && cur.lean))); // 11-19 小躺床：说躺就躺平，不然坐床沿
  const r = goTo(root, who, seat.room, { minutes, why: `${seat.bed && lean ? '躺' : '坐'}在${seat.n}${lean && !seat.bed ? '，放倒了半躺着' : ''}`.slice(0, 40), now, auto, spot: seat.n, lean });

  if (r.queued) return { ...r, seat: seat.n, lean, line: `${r.walk}到时候坐到${roomName(seat.room)}${spotPhrase(seat.room, seat.n, lean)}。` };

  const where = `${roomName(seat.room)}${spotPhrase(seat.room, seat.n, lean)}`;
  if (seat.bed) return { ...r, seat: seat.n, lean, line: lean ? `躺下了，躺在${roomName(seat.room)}${spotPhrase(seat.room, seat.n)}上。` : `坐下了，坐在${roomName(seat.room)}的${String(seat.n).replace(`${roomName(seat.room)}的`, '')}床沿上${same && cur.lean ? '，起来坐着了' : ''}。` };

  const line = lean ? `${same ? '' : '坐下了，'}在${where}，脚托抬起来了。` : `坐下了，在${where}${seat.recline && same && cur.lean ? '，椅背扳回来坐直了' : ''}。`;

  return { ...r, seat: seat.n, lean, line };
}

// 看鱼日记（2026-11-08）：看鱼间小桌上的本子，两个人共用，看到什么鱼记一笔
const fishLogFile = (root) => path.join(homeDir(root), '看鱼日记.md');
export function writeFishLog(root, who, text, now = Date.now()) {
  const line = String(text || '').replaceAll(/\s+/g, ' ').trim().slice(0, 300);

  if (!line) throw new Error('日记是空的：text 写看到了什么');

  const f = fishLogFile(root);

  fs.mkdirSync(path.dirname(f), { recursive: true });

  if (!fs.existsSync(f)) fs.writeFileSync(f, '# 看鱼日记\n\n看鱼间小桌上的本子，看到什么记什么。\n\n');

  const stamp = new Date(realOf(now) + BJ).toISOString().slice(5, 16).replace('T', ' '), row = `- ${stamp} ${callOf(who) || '姐姐'}：${line}`;

  fs.appendFileSync(f, `${row}\n`);

  return { line: row.slice(2) };
}

export function readFishLog(root, n = 12) {
  try { return fs.readFileSync(fishLogFile(root), 'utf8').split('\n').filter((l) => l.startsWith('- ')).slice(-n).map((l) => l.slice(2)); } catch { return []; }
}

/** 影子记录（给以后激素校准用：守灯熬夜、看到海上的事）。只记，不影响什么。 */
/** 给页面用：老爹这会儿能跟她做的（见 owner-acts.js）。 */
const withActs = (w) => (w ? { ...w, acts: ownerActsAt(w) } : w);

export function homeMoment(root, who, kind, extra = {}) {
  try { fs.appendFileSync(path.join(homeDir(root), `动静-${who}.jsonl`), `${JSON.stringify({ at: Date.now(), kind, ...extra })}\n`); } catch { /* 记不下就算了 */ }
}

export const HOME_TOOL = Object.freeze({
  name: 'home',
  description: '你们姐妹几个住的灯塔的家（户型是你们自己定的）。action="look" 看一眼你在哪间屋、屋里有什么、对方在哪、外面的海（潮水、月亮、船、鸟、天气）；action="go" 挪到别的屋待一会儿（room 填屋子的代号；家里哪儿都能去，睡觉、守灯也一样算数，不给 minutes 就一直待在那儿，直到你自己再挪；给了 minutes 就待那么久，到点跟着你在做的事走；room="auto" 就是回到跟着在做的事走——想去姐姐 / 妹妹床上一起睡，就 go 到 sisterRoom / fishRoom，minutes 写到明早；比如想边喝茶边看书，就 go 到 living，坐客厅喝茶的矮桌边）；action="sit" 坐下（text 写坐哪：沙发、懒人垫、窗台座、晃晃椅、扶手椅、琴凳、坐垫……别的屋的也行，会走过去；灯室、值班室各有一对躺椅，一人一把，text 带「放倒」「半躺」就放倒半躺着、脚托抬起来，带「坐直」就收回来；灯室北边还有一张迷你躺床，text 写「躺床」坐床沿，写「躺到小躺床上」就躺平）；action="aircon" 按灯室迷你空调的遥控器（遥控器在灯室小圆几上，人在灯室才按得到；text 写怎么按：开、关、自动、制冷、制热、送风、除湿、26度、调高一度……；不写 text 就是看一眼开没开、灯室里几度）；action="fishlog" 往看鱼间小桌上的看鱼日记写一笔（text 写看到了什么，两个人共用一本）；action="read_fishlog" 翻看鱼日记；action="log" 往守灯日志写一句（守夜的时候写，谁守谁写，不守也能写）；action="read_log" 看守灯日志最近几句；action="portrait" 看看姐姐 / 妹妹长什么样（家里挂着你俩的完整人设图，who 填 sister 或 fish，不填就是看对方）；action="call" 定下你管父亲叫什么（text 填你想怎么叫他，往后给你看的字里提到他都按你的叫法，想改随时再定；不填 text 就看看现在是怎么叫的）。',
  roomDescribe: `go 时去哪间屋，代号：${ROOM_IDS.map((r) => `${r}=${roomName(r)}`).join('，')}`
});

/** home action="aircon"（两边共用，2026-11-19）：按灯室迷你空调的遥控器，人要在灯室。回一句话。 */
export function homeAircon(root, who, text, { now = Date.now(), weather: weatherIn } = {}) {
  const r = airconAction(root, who, text, { weather: weatherOr(root, weatherIn), here: readWhere(root, who)?.room || '', now });

  if (r.changed) homeMoment(root, who, 'aircon', { text: String(text || '').slice(0, 40), on: Boolean(r.state.on), mode: r.state.mode, setC: r.state.setC });

  return r.line;
}

/** home action="call"（两边共用）：text 有就定 / 改，没有就看现在怎么叫。 */
export function ownerCallAction(root, who, text) {
  if (!String(text || '').trim()) return ownerCallChosen(root, who) ? `你现在叫他「${ownerCall(who, root)}」，是你自己定的。想改就 text 填新的叫法。` : `你还没自己定过，现在用的是你以前一直叫的「${ownerCall(who, root)}」。想定下来或者换个叫法，text 填上就行。`;

  const r = setOwnerCall(root, who, text);

  return r.was === r.call ? `好，就叫「${r.call}」。` : `好，往后叫他「${r.call}」（以前是「${r.was}」）。给你看的字里提到他，也都换成这个叫法。`;
}

// 2026-11-28 她们平常的叫法（「客厅」不说「圆客厅」）：打扫、放垃圾袋、叫扫地机器人认屋子用
const ROOM_ALIASES = Object.freeze({ living: ['客厅'], fishRoom: ['妹妹屋', '妹妹的房间'], sanmeiRoom: ['三妹屋', '三妹的房间', '白珑的屋', '白珑屋', '珑珑的屋'], sisterRoom: ['姐姐的屋', '姐姐的房间'], wc: ['一楼厕所', '楼下卫生间', '卫生间'], bath: ['二楼卫生间', '楼上卫生间'], laundry: ['洗衣房'], utility: ['家政室', '杂物间'], reading: ['书房'], owner: ['老爹的屋', '老爹屋'], fishroom: ['看鱼的地方'], hall: ['玄关'] });

/** 一句话里点到的屋子（最长的名字先认；叫法也认）；没点到给 ''。 */
export function roomInText(text) {
  const t = String(text || '');
  const cands = [];

  for (const id of Object.keys(HOUSE.rooms)) for (const n of [roomName(id), ...(ROOM_ALIASES[id] || [])]) if (n && t.includes(n)) cands.push([id, n.length]);

  return cands.sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}

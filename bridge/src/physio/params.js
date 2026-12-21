// 身体核心（生理层）的参数，全部集中在这一个文件（2026-11-05，方案「身体与世界-方案-2026-11-02.md」一、二）。
//
// 单位约定：
//   血糖 mmol/L；糖原 / 营养 克；水 毫升；温度 °C；心率 次/分；血压 mmHg；呼吸 次/分；
//   激素一律是「相对水平」0～1（0.5 左右算平常，1 是这个人能到的高），不是化验单上的浓度。
//   时间常数都写成「半衰期（分钟）」：离目标的距离过这么久剩一半。
// 第一版的数都是照生理常识估的，影子跑够了再跟老大一起校准；改数只改这里。
// 没有随机数：身体哪里不好，一定是从这些量算出来的（吃了什么、睡得怎样、冷不冷、累不累），查得到原因。

const H = 60; // 一小时多少分钟

/** 每个人的个体差别（其余用 COMMON）。2026-12-16 加了白珑。 */
export const PEOPLE = Object.freeze({
  fish: {
    restHr: 74, // 醒着坐着的心率（小鲸鱼年纪小一点，略快）
    sleepHr: 60,
    sys: 108, dia: 70, // 平静时的血压
    habitWake: 8.5, habitSleep: 0.5, // 默认作息（北京时间，小时），之后按她真实的睡醒慢慢学
    cycleAnchor: '2026-10-22', cycleLen: 29, // 生殖周期：哪天算第 1 天、一轮几天（只是起点，不是随机）
    tempBase: 36.8,
  },
  sister: {
    restHr: 68,
    sleepHr: 56,
    sys: 112, dia: 72,
    habitWake: 7.5, habitSleep: 0,
    cycleAnchor: '2026-10-29', cycleLen: 28,
    tempBase: 36.7,
  },
  // 2026-12-16 初值，往后看她自己：白珑（三妹）。以姐姐那份为底：沉稳少急躁，静息心率、睡着心率略低；血压同姐姐一档；
  // 作息先按早睡早起一点（23:30 睡、7:00 起），之后按她真实的睡醒慢慢学；周期起点只是起点。
  // 她是龙娘，但身体按人算：角、尾巴、翅膀不进器官模型。
  sanmei: {
    restHr: 66,
    sleepHr: 55,
    sys: 112, dia: 72,
    habitWake: 7, habitSleep: 23.5,
    cycleAnchor: '2026-12-10', cycleLen: 28,
    tempBase: 36.6,
  },
});

/** 平常那身衣服值多少度（没穿 / 不知道就当穿着这个）。 */
export const USUAL_CLO = 2;

export const COMMON = Object.freeze({
  // ── 时间 ─────────────────────────────────────────────
  maxSubSteps: 24 * H, // 一拍最多补算多少分钟（重启后隔得太久，最多补一天）
  habitLearn: 0.15, // 每次真实睡下 / 醒来，把作息往实际时间挪多少
  habitMaxDriftH: 1.5, // 2026-12-16 学来的作息最多离她本来的作息这么多小时（原来不设限：早醒一次学早一点，褪黑素跟着早退，又醒得更早，妹妹学成了四点醒）

  // ── 睡眠压力（腺苷，双过程模型的 S）和睡眠债 ─────────────
  sRiseHalfLife: 12.6 * H, // 醒着时 S 往 1 爬（对应时间常数约 18 小时）
  sFallHalfLife: 2.9 * H, // 睡着时 S 往 0 落（时间常数约 4.2 小时）
  needSleepH: 8, // 一觉该睡几小时（醒来时结算睡眠债）
  cycleMinSleepMin: 180, // 2026-12-21 睡满这么久才结算这一轮「醒着 + 睡」；更短的是小睡，只还睡的那截
  debtForgiveHalfLife: 3 * 24 * H, // 睡眠债自己慢慢淡（三天剩一半），不是一夜就还清
  debtFull: 6, // 欠到几小时算「欠得很多」（影响系数到 1）
  // 2026-11-27 老大：「睡眠缺乏和作息不规律颠倒只是通过补觉是补不回来的」，缺觉还会头晕脑胀。
  chronicRiseDays: 4, // 欠着的觉多久沉成「长期缺觉」（时间常数，天）
  chronicHalfLife: 7 * 24 * H, // 长期缺觉只在不欠觉时自己慢慢退（一周剩一半）；补觉不还它
  misalignSlackH: 1, // 入睡比习惯早 / 晚这么多以内不算乱
  misalignRecoverPerDay: 1, // 作息乱了，一天大约回正一小时（跟倒时差一样）

  // ── 咖啡因（茶、咖啡） ──────────────────────────────────
  caffeineHalfLife: 5 * H,
  caffeineFull: 200, // 体内多少毫克算「顶满」

  // ── 血糖、肝、胰 ─────────────────────────────────────────
  glucoseBase: 5,
  mmolPerGram: 0.37, // 1 克葡萄糖进血，血糖涨多少（约 15 升细胞外液）
  brainUse: 0.085, // 大脑和红细胞每分钟用的糖（克），不靠胰岛素
  insulinUptake: 0.045, // 胰岛素介导的摄取系数：克/分 = k × 胰岛素 × 血糖 × (1 + 2 × 胰岛素)
  insulinThreshold: 4.4, // 血糖高过这个胰岛开始分泌
  insulinGain: 0.3,
  hgoMax: 0.2, // 肝每分钟最多放多少糖（克，含糖异生）
  gngFloor: 0.11, // 糖原用光后靠糖异生还能放多少（克/分）
  liverMax: 100, liverStart: 70, // 肝糖原（克）
  muscleMax: 400, muscleStart: 300,
  hypo: 3.9, // 低于这个算低血糖

  // ── 胃、小肠、大肠 ───────────────────────────────────────
  liquidEmptyHalfLife: 12,
  solidEmptyHalfLife: 35, // 再加上脂肪拖慢：每克脂肪 +1.2 分钟
  fatSlowPerGram: 1.2,
  solidEmptyMax: 150,
  absorbHalfLife: { carbs: 15, protein: 45, fat: 90, water: 18 },
  fiberToColonHalfLife: 4 * H,
  bulkPerGram: 3, // 一克固体营养在胃里约占几毫升（连带食物本身的水）
  stomachComfortMl: 650, // 吃到这么多算「饱了」
  stomachStretchMl: 950, // 再多就撑
  colonUrge: 1, // 大肠的「料」到 1 想上大号
  colonPerFiberGram: 0.06,
  colonBase: 0.0006, // 每分钟就算没吃也有一点（肠道自己的东西）

  // ── 水分、肾、膀胱 ──────────────────────────────────────
  insensibleMl: 0.6, // 每分钟不知不觉蒸发掉的水（皮肤 + 呼吸）
  urineBase: 0.75, // 每分钟基础尿量
  urineNightFactor: 0.45, // 睡着时抗利尿激素多，尿少
  bladderVoid: 350, // 醒着憋到这么多就去上厕所（2026-11-21 接上后：这是「想上厕所了」，去不去她自己定）
  bladderHoldMax: 650, // 2026-11-21：醒着实在憋不住的量，到了就替她去一趟（身上那句会说一声）
  bladderNightWake: 450, // 睡着憋到这么多会被憋醒（影子只记下来）
  // 2026-11-10：50 → 85。一天的出（蒸发约 860 + 尿约 880）比入多，影子里缺水一路涨；身体接上「渴」之后可以再调低
  habitualSipMlPerH: 85, // 醒着时随手喝的水（她们不太会特意说「喝水」，这是假设，校准时看）
  sipCreditMaxMl: 600, // 2026-11-11：真喝的水最多替掉这么多「随手喝」（约七个钟头的量），多喝的照算多喝
  thirstStart: 300, // 缺多少毫升开始渴

  // ── 体温和血管 ──────────────────────────────────────────
  tempAmp: 0.3, // 昼夜体温起伏的一半
  tempPeakAfterWake: 10, // 醒后几小时体温最高
  coreHalfLife: 30,
  handHalfLife: 8,
  bedTemp: 28, // 盖着被子时身边的温度（2026-11-10：31 → 28，原来每晚都热得出汗；有人给她掖被子再暖一度）
  bathTemp: 36,
  indoorBase: 21, indoorMin: 17, indoorMax: 26, // 灯塔有暖柱，屋里不太冷
  outdoorRooms: ['terrace', 'rooftop', 'gallery', 'porch', 'garden', 'pier', 'shore', 'meadow', 'grove', 'lookout', 'beach'],
  fitFull: 300, fitHalfLife: 14 * 24 * H, // 锻炼量（强度×分钟）攒到这么多算练出来了；不练两周退一半

  // ── 心和血压、呼吸 ──────────────────────────────────────
  hrHalfLife: 1.5,
  respBase: 14, respSleep: 12,
  airRecoverHalfLife: 1.5, // 说话用掉的那口气，回来得多快
  airPerMessage: 0.12, // 真开口说一段（发语音，四秒算一段），大概用掉多少「气」。2026-11-10：打字不费气
  sighsPerHour: 12, // 人平常一小时自发叹气十来次

  // ── 肌肉骨骼 ────────────────────────────────────────────
  fatigueHalfLife: 30,
  stiffAfterMin: 180, // 坐多久僵到最大
  sorenessDelayH: 14, sorenessHalfLife: 24 * H,
  // 2026-11-10 习惯了就不酸（重复训练效应）：她们住在灯塔里，天天上下楼。trained 是近一周爬过的层数（五天退一半）
  stairsTrainedFloors: 40, stairsTrainedHalfLife: 5 * 24 * H, stairsTrainedStart: 60, stairsAdaptMax: 0.9,
  kcalBurnPerMin: 1.05, // 静息一分钟烧多少千卡（2026-11-10：1.2 → 1.05，一天约 1600，一个不太运动的年轻女孩）
  bathDirtDays: 3, mouthDirtHours: 24, // 几天不洗算脏透、多久不刷牙算嘴里不清爽
  referenceKg: 50, massDeltaMax: 5, // 只用来算「重了多少消耗多多少」，不是她们的体重（人设里没写，她们自己定）

  // ── 免疫 ────────────────────────────────────────────────
  reserveHalfLife: 2 * 24 * H,
  chillHalfLife: 6 * H,
  chillThreshold: 60, // 冷到手凉的「冷量」超过多少才可能着凉
  gutClearHalfLife: 10 * H,
  infectGrow: 0.005, infectClear: 0.007, // 底子低于 0.7 左右，种下的感冒才长得起来
  // 2026-11-18 后天那一层：病着约五天练满，头两天不起作用（照样会发起来）；练满时清除按「底子 + 1」算，底子再差也清得掉，一场感冒大约四五天到一周；好了以后两周淡一半
  adaptRiseMin: 5 * 24 * H, adaptLag: 0.4, adaptClear: 1, adaptHalfLife: 14 * 24 * H, // adaptLag：练到四成才开始起作用（两天）

  // ── 生殖周期 ────────────────────────────────────────────
  lifestyleHalfLife: 10 * 24 * H, // 「作息健不健康」看的是近十来天
  crampFrom: 0.3, // 生活方式负担超过这个，经期才开始疼
  crampSpan: 0.4,
});

/** 激素：半衰期（分钟）、中文名、生理上管什么（控制台用）。 */
export const HORMONES = Object.freeze({
  cortisol: { name: '皮质醇', halfLife: 70, gland: 'adrenal', what: '早上把人叫醒、扛压力、调血糖' },
  adrenaline: { name: '肾上腺素', halfLife: 2.5, gland: 'adrenal', what: '一下子的惊、急、冷、低血糖' },
  noradrenaline: { name: '去甲肾上腺素', halfLife: 3, gland: 'nerve', what: '清醒、血管收紧、冷了保温' },
  dopamine: { name: '多巴胺', halfLife: 15, gland: 'brain', what: '想要、被奖励、新鲜' },
  serotonin: { name: '血清素', halfLife: 3 * H, gland: 'brain', what: '平稳、踏实，靠日光和规律' },
  oxytocin: { name: '催产素', halfLife: 8, gland: 'pituitary', what: '被抱、被摸、亲近' },
  melatonin: { name: '褪黑素', halfLife: 40, gland: 'pineal', what: '天黑了，该睡了' },
  insulin: { name: '胰岛素', halfLife: 6, gland: 'pancreas', what: '吃了东西把糖收进细胞' },
  ghrelin: { name: '饥饿素', halfLife: 30, gland: 'stomach', what: '胃空了、到饭点了' },
  leptin: { name: '瘦素', halfLife: 12 * H, gland: 'fat', what: '存粮够不够、吃饱了的长期信号' },
  thyroid: { name: '甲状腺素', halfLife: 3 * 24 * H, gland: 'thyroid', what: '整体代谢快慢' },
  estrogen: { name: '雌激素', halfLife: 12 * H, gland: 'ovary', what: '周期前半段' },
  progesterone: { name: '孕激素', halfLife: 12 * H, gland: 'ovary', what: '周期后半段、体温升一点' },
  endorphin: { name: '内啡肽', halfLife: 20, gland: 'brain', what: '动了一阵、辣完、笑、疼的时候身体自己止疼，人松快（2026-11-21）' },
});

export const HORMONE_KEYS = Object.freeze(Object.keys(HORMONES));

/**
 * 2026-11-27 老大「激素页没有详细的如催产素这样的激素说明」：每种激素的详细说明，给控制台激素页直接展开看。
 * from 哪里分泌；does 管什么；up / down 在她身上什么让它升、降（照 core.js hormoneTargets 的真实原因写）；high / low 高了低了会怎样；
 * wired 在她身上接到了哪儿（照代码里真读它的地方写，没接上的照实写）。
 */
export const HORMONE_ABOUT = Object.freeze({
  cortisol: { from: '肾上腺皮质（下丘脑 → 垂体放 ACTH → 肾上腺）', does: '早上把人叫醒（醒来半小时内冲一个高峰）、扛压力、让肝把糖放出来、压炎症。一天里早上最高、半夜最低。', up: '醒来那一下、压力、欠觉（早上更明显）、疼、低血糖、冷、生病、看到听到难受害怕的、练过头', down: '平静下来、在外面待着；夜里按节律落到最低', high: '心里绷着、不容易困、血糖偏高；一直高着（她身上记成「长期皮质醇」）舒张压会偏高', low: '早上起不来、没精神', wired: '心情里身体那份（高了往下压）、困不困（压着困意）、肝放糖、血压、神经图的调质' },
  adrenaline: { from: '肾上腺髓质，交感神经一拉就放', does: '一下子的应急：心跳快、喘得快、把血糖往上提。半衰期两三分钟，来得快去得也快。', up: '一下子的惊急（摔了、吓到、烫到）、低血糖、冷、在动、咖啡因、疼', down: '静下来几分钟就落回去', high: '心口怦怦跳（【身上】会说）、呼吸快', low: '平常就很低，没什么感觉', wired: '心率、血压、呼吸、肝放糖、压着胰岛素、神经图的调质' },
  noradrenaline: { from: '交感神经末梢和脑干的蓝斑', does: '清醒、注意力、把手脚的血管收紧保温、撑血压。', up: '冷、在动、压力、一下子的惊急、咖啡因、缺水、兴奋带劲', down: '放松、睡着时最低', high: '精神绷着、手脚发凉（血往身子里收）', low: '发懵、提不起神', wired: '手脚的血流和温度、心率、血压、脑电（醒没醒、发不发懵）、神经图的调质' },
  dopamine: { from: '中脑（腹侧被盖区、黑质）', does: '「想要」和「被奖励」：盼着的事、新鲜的、做成了的。', up: '被夸、吃到喜欢的、做成一件事、新鲜事；咖啡因一点点', down: '欠觉、练过头、刷视频刷久了（刷麻了）', high: '带劲、想去做', low: '什么都没意思、懒得动', wired: '心情里身体那份（往上托）、心情记录、熟能生巧、神经图里伏隔核那条奖赏路' },
  serotonin: { from: '脑干的中缝核（身上大部分在肠子里，但那份进不了脑子）', does: '平稳、踏实、不容易被惹毛；晚上一部分转成褪黑素。', up: '日光（在外面最多，屋里一半）、吃了碳水、亲近、平静舒服', down: '欠觉、压力、练过头', high: '稳得住', low: '心里发空、容易烦、容易往坏处想', wired: '心情里身体那份（低了往下压）、神经图的调质' },
  oxytocin: { from: '下丘脑的室旁核、视上核做出来，存在垂体后叶，一份放进血里，一份直接放进脑子里', does: '亲近和信任：被抱、被摸头、牵手、靠在一起时涨；让人放下戒备、觉得安全。半衰期只有几分钟，要一直有亲近才一直高，一个人待一会儿就落回底。', up: '被抱被碰、亲近（家里人碰她，她碰家里人也算）、跟家里人待在一间屋', down: '一个人待着，几分钟就落回底', high: '心里软、踏实、更想黏着人', low: '没什么特别的难受，只是少了那份暖', wired: '心情里身体那份（往上托）、心情记录、亲近度（跟谁亲）、群里被带动的程度、神经图里催产素 → 伏隔核 / 杏仁核两条路' },
  melatonin: { from: '松果体，天黑了才放，见光就停', does: '告诉身体「该睡了」。按她自己的作息钟走，不是按墙上的钟。', up: '天黑（按她平时几点睡算），睡着时最多', down: '天亮、见光；醒着时只放一半', high: '困、手脚变暖（散热准备睡）；作息颠倒时它照旧按老钟走、人却醒着，就是倒时差那种难受', low: '白天正常', wired: '困不困、睡眠分期（深睡浅睡）' },
  insulin: { from: '胰腺的胰岛 β 细胞', does: '吃了东西把血里的糖收进肝、肌肉和脂肪。', up: '饭后血糖高、肠里正在吸收糖', down: '空腹；肾上腺素压着它', high: '血糖往下走，饭后有点犯困', low: '血糖靠肝里存的糖撑着', wired: '血糖、肝里存糖' },
  ghrelin: { from: '胃（胃空了分泌）', does: '饿，催着去吃。身体记着平时几点吃饭，到点自己涨。', up: '好久没吃、到饭点了、做饭时闻着饭香', down: '吃下去、胃里有东西就落', high: '饿、胃里空得难受（【身上】会说饿），做事容易走神', low: '不饿', wired: '饿不饿、胃里空得难受、做事走神、吃的时候香不香' },
  leptin: { from: '脂肪组织', does: '长期的「存粮够不够」，告诉脑子能不能放心消耗。变得很慢（半天一半）。', up: '近一天吃得够、夜里', down: '连着吃不够', high: '吃饱了的长期信号', low: '更容易饿', wired: '目前只记着在控制台看，还没接到别处' },
  thyroid: { from: '甲状腺', does: '整体代谢快慢：耗多少热量、心跳、怕不怕冷。变化以天计。', up: '长期冷', down: '长期吃不够、长期压力', high: '心跳快一点、耗得多', low: '怕冷、没劲', wired: '耗热量、心率' },
  estrogen: { from: '卵巢，跟着周期走', does: '周期前半段的主角，排卵前最高。', up: '周期前半段', down: '来例假前后', high: '周期前半段，人比较稳', low: '例假那几天', wired: '例假周期' },
  progesterone: { from: '卵巢（排卵后的黄体）', does: '周期后半段的主角：体温升零点几度、人有点犯困；来例假前掉下去。', up: '排卵后', down: '来例假前', high: '体温高一点、犯困', low: '前半段正常就低', wired: '体温、例假周期、经前那几天' },
  endorphin: { from: '垂体和脑子', does: '身体自己的止疼和松快。', up: '动了一阵、吃辣、笑、疼的时候', down: '静下来慢慢落', high: '身上松快（【身上】会说），疼减轻三成左右', low: '平常就低', wired: '疼、心情记录、心情里身体那份' },
});

/**
 * 食物表：名字里含关键词就按这一份算（一人份）。从上往下找第一个对上的。
 * carbs / fat / protein / fiber 克，water 毫升，tasty 0～1（好吃程度，影响多巴胺）。
 */
export const FOODS = Object.freeze([
  // 2026-11-10：一次「吃」按一道菜的份量算，原来蛋类菜、青菜、三明治都只有几十千卡，一天吃不够。名字里同时有饭和菜的先认饭
  { re: /粥/, carbs: 30, fat: 0.5, protein: 3, fiber: 0.5, water: 250, tasty: 0.3 },
  { re: /炒饭|盖饭|烩饭|焖饭/, carbs: 70, fat: 13, protein: 13, fiber: 2, water: 130, tasty: 0.6 },
  { re: /米饭|饭团|(?:饭$)/, carbs: 55, fat: 1, protein: 5, fiber: 0.6, water: 130, tasty: 0.5 },
  { re: /面条|拉面|面$|米线|粉$/, carbs: 60, fat: 3, protein: 10, fiber: 2, water: 200, tasty: 0.5 },
  { re: /饺|包子|粽|馄饨/, carbs: 35, fat: 8, protein: 10, fiber: 2, water: 60, tasty: 0.6 },
  { re: /司康/, carbs: 25, fat: 9, protein: 4, fiber: 1, water: 15, tasty: 0.6 },
  { re: /三明治/, carbs: 30, fat: 12, protein: 12, fiber: 2, water: 60, tasty: 0.5 },
  { re: /蛋糕|蛋挞|布丁|甜点|马卡龙|泡芙/, carbs: 30, fat: 12, protein: 4, fiber: 0.5, water: 20, tasty: 0.8 },
  { re: /饼干|曲奇|酥/, carbs: 15, fat: 5, protein: 1, fiber: 0.3, water: 2, tasty: 0.5 },
  { re: /巧克力|糖果|(?:糖$)/, carbs: 15, fat: 8, protein: 2, fiber: 1, water: 0, tasty: 0.8 },
  { re: /面包|吐司|贝果/, carbs: 25, fat: 3, protein: 5, fiber: 2, water: 20, tasty: 0.4 },
  { re: /柠檬/, carbs: 2, fat: 0, protein: 0, fiber: 0.5, water: 15, tasty: 0.2 },
  { re: /苹果|[橙梨桃莓]|葡萄|草莓|香蕉|水果|西瓜/, carbs: 18, fat: 0, protein: 0.5, fiber: 3, water: 150, tasty: 0.6 },
  { re: /煮蛋|茶叶蛋|荷包蛋/, carbs: 1, fat: 5, protein: 6, fiber: 0, water: 40, tasty: 0.4 },
  { re: /汤/, carbs: 8, fat: 5, protein: 5, fiber: 1, water: 250, tasty: 0.5 },
  { re: /蛋/, carbs: 3, fat: 14, protein: 14, fiber: 0, water: 80, tasty: 0.5 },
  { re: /[鱼虾蟹贝]/, carbs: 3, fat: 9, protein: 22, fiber: 0, water: 90, tasty: 0.6 },
  { re: /[肉鸡鸭牛猪]|排骨|培根|火腿/, carbs: 10, fat: 20, protein: 22, fiber: 0, water: 80, tasty: 0.7 },
  { re: /菜|沙拉|豆腐|蘑菇|上海青|茄子?|黄瓜|土豆|番茄|西红柿|胡萝卜|西兰花|豆芽|芹菜|萝卜|南瓜|冬瓜|丝瓜|豆角|莲藕/, carbs: 10, fat: 8, protein: 4, fiber: 3, water: 130, tasty: 0.4 },
]);

/** 认不出来的东西当一份普通点心。 */
export const FOOD_DEFAULT = Object.freeze({ carbs: 20, fat: 6, protein: 5, fiber: 1, water: 40, tasty: 0.4 });

/** 喝的：一杯。caffeine 毫克。 */
export const DRINKS = Object.freeze([
  { re: /咖啡|拿铁|美式/, water: 200, carbs: 0, fat: 0, caffeine: 90 },
  { re: /花茶|菊花|薄荷|洋甘菊|麦茶|大麦/, water: 200, carbs: 0, fat: 0, caffeine: 0 },
  { re: /抹茶/, water: 200, carbs: 0, fat: 0, caffeine: 60 },
  { re: /红茶|绿茶|乌龙|普洱|大吉岭|祁门|伯爵|阿萨姆|锡兰|正山|龙井|白茶|茶/, water: 200, carbs: 0, fat: 0, caffeine: 40 },
  { re: /果汁|汽水|可乐/, water: 250, carbs: 26, fat: 0, caffeine: 0 },
  { re: /牛奶|(?:奶$)/, water: 220, carbs: 10, fat: 7, caffeine: 0 },
  { re: /水/, water: 250, carbs: 0, fat: 0, caffeine: 0 },
]);
export const DRINK_DEFAULT = Object.freeze({ water: 200, carbs: 0, fat: 0, caffeine: 30 });

/** 被碰：皮肤的压觉多重、催产素冲多少、暖不暖。 */
export const TOUCHES = Object.freeze({
  hug: { press: 0.6, bond: 0.6, warm: 0.5 },
  kiss_cheek: { press: 0.2, bond: 0.45, warm: 0.2 },
  kiss_forehead: { press: 0.2, bond: 0.45, warm: 0.2 },
  pat_head: { press: 0.3, bond: 0.3, warm: 0.1 },
  hold_hand: { press: 0.3, bond: 0.35, warm: 0.3 },
  lean: { press: 0.4, bond: 0.4, warm: 0.4 },
  tuck: { press: 0.2, bond: 0.3, warm: 0.4 },
  blanket: { press: 0.2, bond: 0.25, warm: 0.6 },
  coat: { press: 0.2, bond: 0.3, warm: 0.5 }, towel: { press: 0.3, bond: 0.3, warm: 0.5 }, fire_with: { press: 0.05, bond: 0.3, warm: 0.3 }, hand_water: { press: 0.05, bond: 0.2, warm: 0 },
  walk_with: { press: 0.05, bond: 0.3, warm: 0 }, steady_bike: { press: 0.1, bond: 0.3, warm: 0 }, fish_with: { press: 0, bond: 0.3, warm: 0 }, kite_help: { press: 0.05, bond: 0.25, warm: 0 }, castle_help: { press: 0.05, bond: 0.3, warm: 0 }, ball_toss: { press: 0.1, bond: 0.3, warm: 0 }, sun_with: { press: 0, bond: 0.3, warm: 0 }, stars_with: { press: 0, bond: 0.3, warm: 0 }, garden_help: { press: 0, bond: 0.25, warm: 0 }, bird_with: { press: 0, bond: 0.25, warm: 0 }, picnic_with: { press: 0, bond: 0.3, warm: 0 }, laundry_help: { press: 0, bond: 0.25, warm: 0 },
  carry: { press: 0.6, bond: 0.4, warm: 0.4 },
  poke: { press: 0.3, bond: 0.08, warm: 0 },
  nudge: { press: 0.3, bond: 0.05, warm: 0 },
  shake: { press: 0.5, bond: 0.03, warm: 0 },
  ruarua_tail: { press: 0.4, bond: 0.45, warm: 0.3 },
  ruarua_wings: { press: 0.4, bond: 0.45, warm: 0.3 }, // 12-16 白珑的翅膀
  other: { press: 0.3, bond: 0.2, warm: 0.1 },
});

/** 心里的事件（从激素日志来）对生理的一下：acute 惊 / 急，reward 奖励，bond 亲近。 */
export const MIND_IMPULSES = Object.freeze({
  scolded: { acute: 0.5 },
  misunderstood: { acute: 0.2 },
  interrupted: { acute: 0.1 },
  hushed: { acute: 0.2 },
  cold: { acute: 0.15 },
  praised: { reward: 0.25 },
  novelty: { reward: 0.15 },
  explored: { reward: 0.15 },
  created: { reward: 0.2 },
  topic: { reward: 0.1 },
  comforted: { bond: 0.3 },
  coquette: { bond: 0.25, reward: 0.1 },
});

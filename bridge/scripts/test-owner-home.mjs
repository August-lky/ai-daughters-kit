// 老大在家（2026-11-03，src/owner-home.js + kitchen.js 的水槽 / 热一热 + touch.js 老大也能碰）。
// 全在临时目录里跑，不碰活的 共享/家/、不起任何进程。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ownerAct, OWNER_TOUCH_KINDS, readOwnerEvents, ownerEventBatcher, notYetKnown, mergeOwnerEvents, OWNER_EV_BATCH } from '../src/owner-home.js';
import { tea, cook, eat, kitchenSnapshot, kitchenLook } from '../src/kitchen.js';
import { lookAround, homeLine, readWatchLog, ownerHere, ownerOut, ownerPresenceLine, homeSnapshot } from '../src/home.js';
import { touchLine, wakeByOf, knownTouchIds, markKnown } from '../src/touch.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/i, '$1')), '..');
let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };

const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-home-')); fs.mkdirSync(path.join(d, 'state'), { recursive: true }); fs.writeFileSync(path.join(d, 'state', 'clock-skew.json'), JSON.stringify({ skewMs: 0 }));

 return d; };

// ① 留给老大的茶：热一热、喝掉，杯子进水槽；没留就说没有
{
  const root = tmp();
  tea(root, 'fish', { tea: '大吉岭', treats: ['中层：司康'], with: ['姐姐'], note: '老爹那份罩着保温罩' });
  let k = kitchenSnapshot(root);
  assert.ok(k.ownerTea && k.ownerTea.tea === '大吉岭' && !k.ownerTea.heated, '留给老大的那杯认出来了（note 里提到老爹）');
  assert.ok(k.sink.length === 1 && /2 套茶杯/.test(k.sink[0].what), '摆茶的人和姐姐的杯子进水槽，老大那杯还在桌上');
  let r = await ownerAct(root, { action: 'heat', what: '茶' });
  assert.ok(r.ok && /热乎了/.test(r.text) && /灶台/.test(r.text), `没有微波炉就在灶台上热：${r.text}`);
  r = await ownerAct(root, { action: 'eat', what: '茶' });
  assert.ok(r.ok && /喝了（热过的）/.test(r.text), r.text);
  k = kitchenSnapshot(root);
  assert.equal(k.ownerTea, null, '喝完就没有留着的了');
  assert.equal(k.sink.length, 2, '老大的杯子也进了水槽');
  r = await ownerAct(root, { action: 'eat', what: '茶' });
  assert.ok(/没有留给你的茶了/.test(r.text), '再喝一次：没有了');
  ok('留给老大的茶：认得出、热一热、喝掉进水槽、喝完就没了');
}

// ② 留给老大的点心、微波炉、洗碗；她们看得见老大来过
{
  const root = tmp();
  cook(root, 'fish', { dish: '司康', uses: [], with: ['姐姐', '老大'], portions: 3 }, { instant: true });
  fs.mkdirSync(path.join(root, '共享', '家'), { recursive: true });
  let k = kitchenSnapshot(root);
  assert.ok(k.dishes.find((d) => d.name === '司康').forOwner, '菜的 with 里有老大：标出来');
  const kfile = path.join(root, '共享', '家', '厨房.json');
  const kj = JSON.parse(fs.readFileSync(kfile, 'utf8'));
  kj.items.push({ id: 'mw', name: '微波炉', kind: '厨具', qty: 1, unit: '台', place: 'counter', addedAt: Date.now(), addedBy: 'owner' });
  fs.writeFileSync(kfile, JSON.stringify(kj));
  let r = await ownerAct(root, { action: 'heat', what: '司康' });
  assert.ok(/微波炉/.test(r.text), `有微波炉就用微波炉：${r.text}`);
  r = await ownerAct(root, { action: 'eat', what: '司康' });
  assert.ok(r.ok && /妹妹做的/.test(r.text), r.text);
  eat(root, 'sister', { dish: '司康' });
  k = kitchenSnapshot(root);
  assert.equal(k.sink.length, 3, '做司康的锅、老大和姐姐吃过的碗筷都在水槽里');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '共享', '家', '在哪-owner.json'), 'utf8')).room, 'kitchen', '老爹在厨房做事，人就在厨房（算在家）');
  assert.ok(!fs.existsSync(path.join(root, '共享', '家', '动静-owner.jsonl')), '影子记录只记她俩');
  r = await ownerAct(root, { action: 'wash' });
  assert.ok(r.ok && /洗干净/.test(r.text), r.text);
  assert.equal(kitchenSnapshot(root).sink.length, 0, '洗完水槽空了');
  const look = kitchenLook(root, 'fish');
  assert.ok(/老大.*洗干净/.test(look) && /水槽里干干净净/.test(look), '妹妹去厨房看得见老大洗过碗');
  ok('留给老大的点心认得出；有微波炉用微波炉；吃过的进水槽；老大洗碗；她们看得见');
}

// ③ 老大碰她们：掖被子（睡沉了没感觉，醒来看得见被子掖好了）、要说碰谁、碰法有限
{
  const root = tmp();
  fs.writeFileSync(path.join(root, 'state', 'sleep-state.json'), JSON.stringify({ sleeping: true, until: Date.now() + 3600e3 }));
  let r = await ownerAct(root, { action: 'touch', to: 'fish', kind: 'tuck' }, { waitWakeMs: 0 });
  assert.ok(r.ok && /掖了掖被子/.test(r.text), r.text);
  const ev = fs.readFileSync(path.join(root, '共享', '家', '触碰.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).at(-1);
  assert.equal(ev.from, 'owner'); assert.equal(ev.to, 'fish');
  const line = touchLine(root, 'fish').text;
  assert.ok(ev.felt ? /老大|老爹/.test(line) : /被子被人掖得好好的/.test(line), `醒来那句：${line}`);
  r = await ownerAct(root, { action: 'touch', kind: 'tuck' }, { waitWakeMs: 0 });
  assert.equal(r.ok, false, '没说碰谁不行');
  r = await ownerAct(root, { action: 'touch', to: 'sister', kind: 'shake' }, { waitWakeMs: 0 });
  assert.equal(r.ok, false, '控制台不给摇醒');
  assert.ok(!OWNER_TOUCH_KINDS.includes('shake') && !OWNER_TOUCH_KINDS.includes('nudge'));
  r = await ownerAct(root, { action: 'nope' });
  assert.equal(r.ok, false);
  ok('老大碰她们：记成老大碰的；睡沉了醒来只发现被子掖好了；要说碰谁；不给摇醒');
}

// ③b 2026-11-05 老大：ruarua 妹妹的大尾巴（只有妹妹有尾巴）
{
  const root = tmp();
  let r = await ownerAct(root, { action: 'touch', to: 'fish', kind: 'ruarua_tail' }, { waitWakeMs: 0 });
  assert.ok(r.ok && /尾巴/.test(r.text), r.text);
  r = await ownerAct(root, { action: 'touch', to: 'sister', kind: 'ruarua_tail' }, { waitWakeMs: 0 });
  assert.equal(r.ok, false, '姐姐没有尾巴');
  const html = fs.readFileSync(path.join(ROOT, 'public', 'home.html'), 'utf8');
  assert.ok(html.includes("if (w === 'fish') row.append(btn('ruarua 尾巴'"), '家页只给妹妹那行加按钮');
  ok('ruarua 尾巴：妹妹能撸，姐姐那边不给；家页只有妹妹那行有按钮');
}

// ④ 接线：控制台要令牌 + confirm；页面有「老大在家」且不拼 HTML；两边工具都有 wash / heat
{
  const con = fs.readFileSync(path.join(ROOT, 'src', 'daughters-console.js'), 'utf8');
  assert.match(con, /p === '\/api\/daughters\/home-act'[\s\S]{0,300}body\.confirm !== true/, 'home-act 要 confirm:true');
  const bridge = fs.readFileSync(path.join(ROOT, 'src', 'bridge.js'), 'utf8');
  assert.ok(bridge.includes('homeAct: (body) => ownerAct(ROOT, body)'), '桥接接上了');
  const html = fs.readFileSync(path.join(ROOT, 'public', 'home.html'), 'utf8');
  assert.ok(html.includes('id="ownerCard"') && html.includes('function renderOwnerHome()'), '家页有老大在家');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(html), '不拼 HTML');

  for (const f of [path.join(ROOT, 'src', 'mcp-snowluma-safe.js'), path.join(ROOT, 'sister', 'qq-mcp.mjs')]) assert.ok(fs.readFileSync(f, 'utf8').includes("'want', 'wash', 'heat'"), `${path.basename(f)} 的 kitchen 有 wash / heat（姐妹俩同步）`);

  ok('控制台要令牌和确认；家页有老大在家、不拼 HTML；姐妹俩的厨房工具都能洗碗、热一热');
}


// ⑤ 老爹在家：厨房全开、回家出门、字条、守灯日志；她俩看得见，叫法各是各的
{
  const root = tmp();
  let r = await ownerAct(root, { action: 'kitchen', kitchen: { action: 'add', items: [{ name: '微波炉', kind: '厨具', qty: 1, unit: '台', place: 'counter' }, { name: '草莓', qty: 1, unit: '盒' }] } });
  assert.ok(r.ok && /微波炉/.test(r.text), `老爹能往厨房添东西：${r.text}`);
  r = await ownerAct(root, { action: 'kitchen', kitchen: { action: 'cook', dish: '红烧肉', uses: [], with: ['妹妹', '姐姐'], portions: 2 } });
  assert.ok(r.ok && /红烧肉/.test(r.text), r.text);
  r = await ownerAct(root, { action: 'kitchen', kitchen: { action: 'want', text: '想吃她们烤的司康' } });
  assert.ok(r.ok);
  r = await ownerAct(root, { action: 'kitchen', kitchen: { action: 'rm -rf' } });
  assert.equal(r.ok, false, '不认识的厨房动作不做');
  const look = kitchenLook(root, 'fish');
  assert.ok(/老爹做了红烧肉/.test(look) && /老爹今天想吃：想吃她们烤的司康/.test(look), `妹妹看到的叫老爹：${look}`);
  assert.ok(/老大做了红烧肉/.test(kitchenLook(root, 'sister')), '姐姐看到的叫老大');
  r = await ownerAct(root, { action: 'note', text: '冰箱里有草莓，给你俩买的', room: 'kitchen' });
  assert.ok(r.ok && /冰箱上/.test(r.text), r.text);
  assert.ok(/厨房冰箱上贴着老爹留的字条/.test(lookAround(root, 'fish', Date.now())), '妹妹看一眼就看到字条');
  assert.ok(/老大在家/.test(lookAround(root, 'sister', Date.now())), '姐姐看一眼知道老大在家');
  assert.ok(/老爹在家/.test(homeLine(root, 'fish', Date.now()).text) && /字条/.test(homeLine(root, 'fish', Date.now()).text), '醒来那段也带上');
  r = await ownerAct(root, { action: 'watchlog', text: '今晚风大，你俩守灯多穿点' });
  assert.ok(r.ok && /老爹：今晚风大/.test(readWatchLog(root, 1)[0]), '守灯日志署名老爹');
  r = await ownerAct(root, { action: 'go', room: 'reading' });
  assert.equal(ownerHere(root).room, 'reading');
  r = await ownerAct(root, { action: 'go', room: '../x' });
  assert.equal(r.ok, false, '乱写屋子不行');
  await ownerAct(root, { action: 'leave' });
  assert.equal(ownerHere(root), null, '出门了就不在家');
  assert.ok(!/老爹在家/.test(lookAround(root, 'fish', Date.now())));
  assert.equal(ownerHere(root, Date.now() + 4 * 3600e3), null, '三个钟头没动静也算出门');
  // 2026-11-11 上班 / 下班
  r = await ownerAct(root, { action: 'work' });
  assert.ok(r.ok && /上班/.test(r.text), r.text);
  assert.equal(ownerOut(root).out, 'work');
  assert.match(ownerPresenceLine(root, 'fish'), /^【老爹】家里记的：今天 \d\d:\d\d 去上班了。/); // 2026-11-11 根治 A
  assert.match(ownerPresenceLine(root, 'sister'), /^【老大】家里记的：今天 \d\d:\d\d 去上班了/);
  assert.match(readOwnerEvents(root, 'fish', 0).at(-1).text, /\{老爹\}上班去了/);
  assert.equal(homeSnapshot(root, Date.now()).ownerOut.out, 'work', '控制台快照带上在上班');
  assert.match(ownerPresenceLine(root, 'fish', Date.now() + 13 * 3600e3), /家里记的：(今天|昨天) \d\d:\d\d 去上班了，之后没再记。/, '上班 12 个钟头还没点，补一句之后没再记');
  r = await ownerAct(root, { action: 'offwork' });
  assert.ok(r.ok && /下班/.test(r.text), r.text);
  assert.match(ownerPresenceLine(root, 'fish'), /^【老爹】家里记的：今天 \d\d:\d\d 下班了，在回家路上。这阵子：.*\d\d:\d\d 下班了，在回家路上。$/);
  assert.equal(ownerOut(root, Date.now() + 3 * 3600e3), null, '下班路上算到 2 个钟头');
  r = await ownerAct(root, { action: 'go', room: 'living', why: '回家了' });
  assert.equal(ownerOut(root), null, '回家了就不在路上了');
  assert.match(ownerPresenceLine(root, 'fish'), /^【老爹】家里记的：今天 \d\d:\d\d 在圆客厅。这阵子：.*下班了，在回家路上；\d\d:\d\d 回家了，在圆客厅。$/);
  ok('老爹在家：厨房全开（添、做、想吃）、不认识的动作不做、字条、守灯日志、回家出门；她俩看得见，妹妹叫老爹、姐姐叫老大');
}

// ⑥ 姐姐在外廊睡着了、冷：老爹把她抱回屋里睡、盖条毯子；醒来看得出来换了地方
{
  const root = tmp();
  fs.mkdirSync(path.join(root, 'sister', 'state'), { recursive: true });
  fs.writeFileSync(path.join(root, 'sister', 'state', 'sister-state.json'), JSON.stringify({ sleep: { until: Date.now() + 3600e3 } }));
  fs.mkdirSync(path.join(root, '共享', '家'), { recursive: true });
  fs.writeFileSync(path.join(root, '共享', '家', '在哪-sister.json'), JSON.stringify({ who: 'sister', doing: 'sleep', room: 'gallery', override: { room: 'gallery', why: '陪她看日落', until: null }, at: Date.now() }));
  let r = await ownerAct(root, { action: 'touch', to: 'sister', kind: 'carry', room: 'sisterRoom' }, { waitWakeMs: 0 });
  assert.ok(r.ok && /抱回了屋里/.test(r.text) && /外廊 → 姐姐屋/.test(r.text), r.text);
  const w = JSON.parse(fs.readFileSync(path.join(root, '共享', '家', '在哪-sister.json'), 'utf8'));
  assert.equal(w.room, 'sisterRoom', '人真挪到她屋里了');
  assert.equal(w.override.room, 'sisterRoom', '接着睡也在屋里（不会被拽回外廊）');
  assert.equal(ownerHere(root).room, 'sisterRoom', '老爹也跟着到了她屋里');
  r = await ownerAct(root, { action: 'touch', to: 'sister', kind: 'blanket' }, { waitWakeMs: 0 });
  assert.ok(r.ok && /毯子/.test(r.text), r.text);
  const line = touchLine(root, 'sister').text;
  assert.ok(/姐姐屋/.test(line) || /老大/.test(line), `醒来知道换了地方：${line}`);
  r = await ownerAct(root, { action: 'touch', to: 'sister', kind: 'carry', room: 'toString' }, { waitWakeMs: 0 });
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '共享', '家', '在哪-sister.json'), 'utf8')).room, 'sisterRoom', '乱写的屋子不认，抱回她自己屋');
  ok('把在外面睡着的姐姐抱回屋里：人真挪过去、接着睡不被拽回去；盖毯子；醒来看得出来');
}

// ⑦ 被碰醒时说对是谁、怎么弄醒的（11-03 姐姐被老大抱回屋，听到的是「被小鲸鱼碰醒了」）
{
  assert.deepEqual(wakeByOf({ from: 'owner', kind: 'carry' }, 'sister'), { by: '老大', how: '抱回屋里的时候弄', owner: true });
  assert.equal(wakeByOf({ from: 'owner', kind: 'tuck' }, 'fish').by, '老爹', '妹妹叫老爹');
  assert.equal(wakeByOf({ from: 'fish', kind: 'shake' }, 'sister').by, '小鲸鱼');
  assert.equal(wakeByOf({ from: 'fish', kind: 'shake' }, 'sister').how, '摇');
  assert.equal(wakeByOf({ from: 'sister', kind: 'hug' }, 'fish').by, '姐姐');
  const bridge = fs.readFileSync(path.join(ROOT, 'src', 'bridge.js'), 'utf8');
  const sister = fs.readFileSync(path.join(ROOT, 'sister', 'sister.mjs'), 'utf8');
  assert.ok(!bridge.includes("wakeBySleepStageV2(wakeKey, verdict, '姐姐'") && bridge.includes("wakeByOf(ev, 'fish')"), '妹妹那边不再写死姐姐');
  assert.ok(!sister.includes("wakeBySleepStage(verdict, '小鲸鱼'") && sister.includes("wakeByOf(ev, 'sister')"), '姐姐那边不再写死小鲸鱼');
  assert.ok(bridge.includes('const wakeKey = wb.owner && ownerKey ? ownerKey'), '老爹弄醒的在老爹私聊里醒');
  ok('被碰醒：说对是谁（妹妹叫老爹、姐姐叫老大）、怎么弄醒的；老爹弄醒的妹妹在私聊里醒');
}

// ⑧ 11-03 晚两件事：顺手挪的地方睡下就不算（洗完碗睡觉显示成睡在厨房）；模型把「想法」写进正文时拦下
{
  const { goTo, reportWhere } = await import('../src/home.js');
  const { routeReply, dropLeakedThought } = await import('../sister/sister.mjs');
  const root = tmp();
  tea(root, 'sister', { tea: '伯爵' }, { now: Date.now() - 45 * 60e3 }); // 11-21 下午茶坐下来要喝一阵：喝完了再洗碗
  (await import('../src/kitchen.js')).wash(root, 'sister');
  assert.equal(reportWhere(root, 'sister', 'idle').room, 'kitchen', '洗碗的时候人在厨房');
  assert.equal(reportWhere(root, 'sister', 'sleep').room, 'sisterRoom', '洗完碗去睡：回自己屋');
  goTo(root, 'sister', 'gallery', { why: '碗先不洗了，陪她看日落' }); // 11-13 洗碗手上占着 10 分钟：说「先不洗了」才马上走
  assert.equal(reportWhere(root, 'sister', 'sleep').room, 'gallery', '她自己说一直待着的地方：睡着了也还在那儿');
  const r = routeReply('🧠 Claude 的想法\n\nThe user hasn\'t asked anything technical. Answer in character, short QQ messages.行，这回让你使唤一次\n老大，明天下雨', 'group:1');
  assert.deepEqual(r.sends.map((s) => s.line), ['行，这回让你使唤一次', '老大，明天下雨'], '想法标题和英文自我提醒拦下，后面的中文照发');
  assert.equal(r.leaked.length, 2);

  for (const ok2 of ['OK 收到', 'Can you hear me? 听得见吗', '这首叫 Yellow，Coldplay 的']) assert.equal(dropLeakedThought(ok2), ok2, `正常英文不拦：${ok2}`);

  assert.equal(dropLeakedThought('I should reply in character and keep it short.'), '', '整行英文自我提醒拦下');
  assert.equal(dropLeakedThought("Outsiders' group chatting about cats. I'm in the lamp room on watch. Don't need to join."), '', '路过时打定主意的英文念头拦下（11-09 群D）');
  assert.equal(dropLeakedThought("Okay, this round I don't need to say anything else."), '', '「这一轮不用说」拦下（11-06）');
  assert.equal(dropLeakedThought('I don’t need to join this one at all.'), '', '弯引号也认');
  assert.equal(dropLeakedThought('Not my business, no need to join. 你们聊'), '你们聊', '开头一句念头去掉，后面的中文照发');
  const opener = routeReply('杯子洗好了，回给老爹的话：\n\n嗯，去吧\n中午记得吃饭，到了说一声', 'owner');
  assert.deepEqual(opener.sends.map((s) => s.line), ['嗯，去吧', '中午记得吃饭，到了说一声'], '工具后的开场白整行不发，后面的话照发（11-10 私聊）');
  assert.equal(opener.leaked.length, 1, '开场白记进拦下的');

  for (const leak of ['回给老爹的话：', '要发给妹妹的话:', '回复给她这句：', '下面是回给老大的话：', '要发的话：', '要回的话：', '回复的内容：']) assert.equal(dropLeakedThought(leak), '', `开场白拦下：${leak}`);
  for (const leak of ['咕噜肉炒好了，三份。头一盘是她的，汁多留了一勺，老爹那份晚上热。发到小房子的话：', '交接写好了，下面这两行发到小房子：', '我翻了守灯日志，在小房子里回了她三句：', '我把这三句发给她了，第三句说书签已经夹上，让她歇口茶：']) assert.equal(dropLeakedThought(leak), '', `交代发了哪几句的拦下：${leak}`);
  for (const talk of ['她回了我三句：', '老爹发了两句：', '还有两件事：', '《半只耳朵》扉页，你10月27号自己放上去的，老大那句：', '发到小房子的话我看见了', '我发了三句']) assert.equal(dropLeakedThought(talk), talk, `正常说话不拦：${talk}`);
  for (const talk of ['她说的话：', '老爹说的话：', '这个发给你：', '嗯，发给你：', '回给老爹的话我写好了', '发给妹妹的话，她看了吗', '回复：好的']) assert.equal(dropLeakedThought(talk), talk, `正常说话不拦：${talk}`);

  const lurkNo = routeReply('外人在聊猫，不用插话\n\n[不回]\n\n心情：踏实', 'group:1', {}, { lurk: true });
  assert.deepEqual(lurkNo.sends, [], '路过时写了 [不回]：前面的心里话不发（M54）');
  assert.equal(lurkNo.moodSpec, '踏实', '心情行照旧');
  assert.deepEqual(routeReply('心里想的\n→老大：今晚冷\n[不回]', 'group:1', {}, { lurk: true }).sends.map((x) => x.line), ['今晚冷'], '路过时带箭头的照发');
  assert.deepEqual(routeReply('这猫真胖', 'group:1', {}, { lurk: true }).sends, [{ peer: 'group:1', line: '这猫真胖' }], '路过想插话、没写 [不回]：照发');
  assert.deepEqual(routeReply('醒着呢，守灯\n[不回]', 'group:1', {}).sends, [{ peer: 'group:1', line: '醒着呢，守灯' }], '有人跟她说话时回完再写 [不回]：那句照发');

  for (const song of ['And I will luve thee still, my dear,', 'And I will luve thee still, my dear, Till a\' the seas gang dry', 'Quel est ce pale chimpanze, qui danse dans cette fontaine', 'I love you', 'let me go', 'https://www.bilibili.com/video/BV1MY3o6TEAW']) assert.equal(dropLeakedThought(song), song, `歌词和短句不拦：${song}`);

  // 2026-11-09 小房子：正文后面接工作汇报，从标题起整段不发，控制行照认
  const rep = routeReply('回火边了，坐你旁边\n→老大：再带一个菠萝\n下次醒：40\n\n## 我做了什么\n在圆客厅坐下。\n\n## 发出去的话\n- 跟老大说了\n→老大：这句在汇报里\n去睡了：自然醒', 'group:1', {});
  assert.deepEqual(rep.sends.map((x) => [x.peer, x.line]), [['group:1', '回火边了，坐你旁边'], ['owner', '再带一个菠萝']], '汇报整段不发');
  assert.equal(rep.nextWakeMin, 40);
  assert.equal(rep.sleepSpec, '自然醒', '汇报后面的控制行还认');
  assert.equal(rep.leaked[0], '## 我做了什么');

  for (const normal of ['#今日份摸鱼', '#1 号选手', '我**真的**服了', '**真的**服了你']) assert.equal(dropLeakedThought(normal), normal, `正常说话不拦：${normal}`);

  assert.equal(dropLeakedThought('**发现**'), '', '整行加粗小标题拦下');
  ok('顺手挪的地方睡下就不算、自己选的照旧；模型的「想法」标题和英文自我提醒发之前拦下，正常英文不拦');
}

// ⑨ 她们醒着时老爹做的事马上知道（11-03 晚老大：「醒着的时候做交互她们没有反应」）；妹妹也拦「想法」
{
  const { readOwnerEvents, ownerEventLine, ownerEventOf } = await import('../src/owner-home.js');
  const { cleanMessage } = await import('../src/leak-filter.js');
  const root = tmp();
  fs.mkdirSync(path.join(root, 'sister', 'state'), { recursive: true });
  fs.writeFileSync(path.join(root, 'sister', 'state', 'sister-state.json'), JSON.stringify({}));
  const t0 = Date.now() - 1;
  await ownerAct(root, { action: 'go', room: 'living' });
  await ownerAct(root, { action: 'kitchen', kitchen: { action: 'cook', dish: '红烧肉', uses: [], with: ['妹妹', '姐姐'] } });
  await ownerAct(root, { action: 'note', text: '早点睡', room: 'kitchen' });
  await ownerAct(root, { action: 'touch', to: 'sister', kind: 'pat_head' }, { waitWakeMs: 0 });
  await ownerAct(root, { action: 'eat', what: '不存在的菜' });
  const fishEv = readOwnerEvents(root, 'fish', t0);
  const sisEv = readOwnerEvents(root, 'sister', t0);
  assert.deepEqual(fishEv.map((e) => ownerEventLine(e, 'fish')), ['老爹回家了，在圆客厅', '老爹在灶台边做了红烧肉，说给你们留着', '老爹在厨房冰箱上贴了张字条：「早点睡」'], '妹妹那边：回家、做菜、字条；没做成的不算');
  assert.equal(sisEv.length, 4, '姐姐那边多一条：摸她的头');
  assert.equal(ownerEventLine(sisEv.at(-1), 'sister'), '老大走过来，摸了摸你的头', '姐姐叫老大');
  assert.ok(sisEv.at(-1).touchId, '带着触碰编号（醒着说过了，醒来不重复）');
  assert.equal(ownerEventOf({ action: 'touch', to: 'fish', kind: 'tuck' }, { ok: true, touchEvent: { id: 'x', asleep: true } }), null, '睡着时碰的不叫（醒来走【碰到你的】）');
  const bridge = fs.readFileSync(path.join(ROOT, 'src', 'bridge.js'), 'utf8');
  const sister = fs.readFileSync(path.join(ROOT, 'sister', 'sister.mjs'), 'utf8');
  assert.ok(bridge.includes("readOwnerEvents(ROOT, 'fish', ownerEvSince)") && bridge.includes("scheduleWakeV2(ownerKey, 'ownerHome')") && bridge.includes("if (reason === 'ownerHome')"), '妹妹：醒着就递进老爹私聊或叫醒那边');
  assert.ok(/flushOwnerEventsV2[\s\S]{0,200}sleepState\.sleeping/.test(bridge), '妹妹睡着不叫');
  assert.ok(sister.includes("readOwnerEvents(path.join(HERE, '..'), 'sister', ownerEvSince)") && sister.includes("wake(prompt, { defaultPeer: peer })") && sister.includes("const peer = ownerTalkTarget(ownerTalkLast, 'owner')"), '姐姐：醒着就叫她一轮，叫到老大刚说话的地方');
  assert.deepEqual(cleanMessage('🧠 Claude 的想法\nThe user wants a reply. Answer in character.好呀\n今晚吃啥'), { text: '好呀\n今晚吃啥', dropped: ['🧠 Claude 的想法', 'The user wants a reply. Answer in character.好呀'] });
  const mcp = fs.readFileSync(path.join(ROOT, 'src', 'mcp-snowluma-safe.js'), 'utf8');
  assert.ok(mcp.includes("import { cleanMessage } from './leak-filter.js';") && mcp.includes('cleanMessage(m)'), '妹妹发消息前也拦（跟姐姐共用）');
  assert.deepEqual(cleanMessage('好呀\n## 我做了什么\n做了饭').text, '好呀', '妹妹那边汇报也整段拦');
  assert.deepEqual(cleanMessage('碗洗好了，回给姐姐的话：\n嗯，放那吧').text, '嗯，放那吧', '妹妹那边开场白也拦（共用规则）');
  assert.ok(sister.includes('st.ownerHomeWhereFor !==') && sister.includes("tellWhere ? `；直接写的话发到${where}` : ''"), '家里动静的去向一个会话说一次');
  assert.ok(sister.includes("ctx.forFish || ctx.sorry || (ctx.poke && !ctx.directed) ? '（你直接写的话发到这个群）' : ''"), '群里有人跟她说话时不再重复去向，没人找她的场合保留');
  ok('老爹做的事记成动静：她们醒着马上知道（妹妹叫老爹、姐姐叫老大）、没做成的不算、睡着的不叫；妹妹发消息前也拦「想法」');
}

// ⑦ 2026-11-05 老大：「在群里聊着顺手摸头，激活的却是私聊」——动静递到老爹 10 分钟内说过话的那个会话
{
  const { ownerTalkTarget, OWNER_TALK_WINDOW_MS } = await import('../src/owner-home.js');
  const now = 1_000_000_000;
  assert.equal(ownerTalkTarget({ key: 'group:10034', at: now - 60e3 }, 'private:1', now), 'group:10034', '刚在群里说话：递到群');
  assert.equal(ownerTalkTarget({ key: 'group:10034', at: now - OWNER_TALK_WINDOW_MS - 1 }, 'private:1', now), 'private:1', '十分钟前的不算：回私聊');
  assert.equal(ownerTalkTarget(null, 'owner', now), 'owner', '没说过话：私聊');
  const bridge = fs.readFileSync(path.join(ROOT, 'src', 'bridge.js'), 'utf8');
  const sister = fs.readFileSync(path.join(ROOT, 'sister', 'sister.mjs'), 'utf8');
  assert.ok(bridge.includes('String(event.user_id) === String(cfg.ownerQQ)) ownerTalkLastV2 = { key, at: Date.now() };'), '妹妹：老爹每说一句记下在哪');
  assert.ok(bridge.includes('const talkKey = ownerTalkTarget(ownerTalkLastV2, privKey);') && bridge.includes("ownerHomePendingKey !== key"), '妹妹：递到那个会话；挂到别处的那段不在这边空叫');
  assert.ok(sister.includes("if (isOwner) ownerTalkLast = { key: gid ? `group:${gid}` : 'owner', at: Date.now() };"), '姐姐：老大每说一句记下在哪');
  ok('老爹在家的动静：老爹刚在哪说话就递到哪（10 分钟内），没有才去私聊；姐妹俩一样');
}

{ // 11-13 老大：摸完头马上又亲额头，被当成两次
  let t = 0, fired = 0; const timers = [];
  const b = ownerEventBatcher(() => { fired += 1; }, { quietMs: 20e3, maxMs: 60e3, now: () => t, setT: (fn, ms) => { const x = { fn, at: t + ms, live: true }; timers.push(x); return x; }, clearT: (x) => { x.live = false; } });
  const run = (to) => { t = to; for (const x of timers) if (x.live && x.at <= t) { x.live = false; x.fn(); } };
  b.poke(); run(15e3); b.poke(); run(30e3);
  assert.equal(fired, 0, '15 秒后又来一下：接着等');
  run(35e3); assert.equal(fired, 1, '最后一下之后 20 秒没新的：一起递一次');
  t = 100e3; for (let k = 0; k < 8; k++) { b.poke(); run(t + 10e3); }
  assert.ok(fired >= 2 && t - 100e3 <= 90e3, '一直点个不停：最多等一分钟就递');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-batch-'));
  try {
    fs.mkdirSync(path.join(root, '共享', '家'), { recursive: true });
    markKnown(root, 'fish', ['t1']);
    assert.deepEqual(notYetKnown([{ id: 'a', touchId: 't1' }, { id: 'b', touchId: 't2' }, { id: 'c' }], knownTouchIds(root, 'fish')).map((e) => e.id), ['b', 'c'], '醒来那段已经说过的那下不再递');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
  const merged = mergeOwnerEvents([{ kind: 'kitchen', text: '{老爹}往厨房添了里脊' }, { kind: 'kitchen', text: '{老爹}往厨房添了菠萝' }, { kind: 'kitchen', text: '{老爹}吃了白粥' }, { kind: 'kitchen', text: '{老爹}吃了手擀面' }, { kind: 'touch', touchId: 't9', text: '{老爹}走过来，摸了摸你的头' }, { kind: 'touch', touchId: 't10', text: '{老爹}走过来，在你额头上亲了一下' }]);
  assert.deepEqual(merged.map((e) => e.text), ['{老爹}往厨房添了里脊、菠萝', '{老爹}吃了白粥、手擀面', '{老爹}走过来，摸了摸你的头', '{老爹}走过来，在你额头上亲了一下'], '添的、吃的合成一句；碰的一下一下照说');
  assert.ok(OWNER_EV_BATCH.quietMs >= 35e3, '老爹添东西一件隔 10～31 秒，要等得住');
  const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8'), sister = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
  for (const [name, src] of [['妹妹', bridge], ['姐姐', sister]]) { assert.ok(src.includes('ownerEvBatch.poke()'), `${name}：攒成一段再递`); assert.ok(src.includes('notYetKnown(ownerEvBuf, knownTouchIds('), `${name}：说过的不重复`); }
  ok('老爹连着做的几下攒成一次递（20 秒没新的、最多等 1 分钟），醒来已经说过的不重复；姐妹俩一样');
}

console.log(`全部通过：${passed} 组`);

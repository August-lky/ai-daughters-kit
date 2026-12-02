// 对外发言的「限额闸」—— B 档"限额自主"的代码强制部分（2026-10-14 主人选 B 档）。
//
// 为什么不靠自觉：主人明确要求"限频写进代码，不是写进你的自觉里"。
// 数据文件: ~/.bili-ai/quota.json
//   { daily: 2, scope: ["uid:<用户ID>", "room:999999004", "BV1xxxxxxxxx"], log: [{ at, type, target, note }] }
//
// 用法:
//   node quota.mjs status                        今天用了多少 / 上限 / 剩余 / 白名单 / 最近记录
//   node quota.mjs check --type comment [--target "BVxxx"]    超限或不在白名单 → **退出码 2**（调用方据此拒绝发言）
//   node quota.mjs record --type comment --target "BVxxx" [--note "…"]   记账
//   node quota.mjs set --daily 3                 改额度
//   node quota.mjs allow "room:999999004"         往白名单加一项（也支持 --remove 删除）
//
// 约定：check 只挡"发言类"动作（comment / dynamic / danmaku）；读操作永远不受限。
import { bjDay } from '../lib/bj.mjs' // 2026-11-06 北京真实时间
import fs from 'node:fs'
import path from 'node:path'
import { config } from '../lib/config.mjs'

const FILE = path.join((process.env.USERPROFILE || process.env.HOME || '/'), '.bili-ai', 'quota.json')
// 额度与白名单优先来自统一配置（lib/config.mjs）；本文件自己的 quota.json 仍是运行账本
const DEFAULTS = { daily: config().quota?.daily ?? 2, scope: config().quota?.scope ?? [], shareDaily: config().quota?.shareDaily ?? 3, log: [] }
// fail-closed（2026-10-17 加，Kimi 评审指出）：账本**读不出来**时不能当"今天没发过" ✗
//   · 文件不存在 = 全新安装 → 用默认值 ✓
//   · 文件存在但 JSON 坏了 = 状态未知 → **拒绝发言**（check 退出 2），让人来修
//     （以前是 catch 后直接 DEFAULTS → 坏一次额度就重置，等于闸门失效）
let corrupt = false
const load = () => {
  let raw = {}
  try { raw = JSON.parse(fs.readFileSync(FILE, 'utf8')) } catch { if (fs.existsSync(FILE)) corrupt = true }
  // ⚠️ 只认 log（2026-10-17，Kimi 评审 #4）：daily/scope/shareDaily 永远来自 config（实时）；
  //   以前 load 会把 quota.json 里固化的旧值盖在新配置上 → 设置页改了不生效且无提示 ✗
  return { ...DEFAULTS, log: Array.isArray(raw.log) ? raw.log : [] }
}
const save = (q) => { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify({ log: q.log ?? [] }, null, 2) + '\n') }
// ── 沉默衰减（2026-10-18 加，主人定）────────────────────────────────
// 反馈的定义：**任何表态都算**（回她的评论 / 点赞 / 在微信里说一句 / 让她做点事…）
// 都没有 = 沉默。沉默 ≥ silentAfterDays(3) 天开始扣：每天 -decayPerDay(1)，
// 扣到 0 就停止分享；**但两本日记照常写**（那是她的日子，不是发言）。
const FEEDBACK = path.join((process.env.USERPROFILE || process.env.HOME || '.'), '.bili-ai', 'feedback.json')
const loadFeedback = () => { try { return JSON.parse(fs.readFileSync(FEEDBACK, 'utf8')) } catch { return { last: null, events: [] } } }
const saveFeedback = (f) => { fs.mkdirSync(path.dirname(FEEDBACK), { recursive: true }); fs.writeFileSync(FEEDBACK, JSON.stringify(f, null, 2) + '\n') }
/** 沉默天数：从来没反馈过就从"第一次分享"算；返回 { days, cap } */
function silence() {
  const fb = loadFeedback()
  const base = fb.last ?? (q.log.find((x) => x.share)?.at ?? null)   // 没反馈过 → 从第一次分享算
  const days = base ? Math.floor((Date.now() - new Date(base).getTime()) / 86_400_000) : 0
  const after = Number(config().share?.silentAfterDays ?? 3)     // 3 天开始衰减
  const stopAt = Math.max(after + 1, Number(config().share?.silentStopDays ?? 7))  // 7 天完全停
  const baseCap = Number(q.shareDaily ?? 3)
  // 2026-10-18 主人定：3 天开始降、**7 天降到 0**（不再是"扣到 0 为止"的算法 ✗）
  //   day3=3 → day4=2 → day5=1 → day6=1 → day7+=0 ✓（线性降，不低于 1 直到第 7 天 ✓）
  let cap
  if (days < after) cap = baseCap
  else if (days >= stopAt) cap = 0
  else cap = Math.max(1, Math.floor((baseCap * (stopAt - days)) / (stopAt - after)))
  const penalty = baseCap - cap
  return { days, last: fb.last, penalty, cap }
}
const today = () => bjDay()           // YYYY-MM-DD（本地时区）
// ⚠️ 2026-10-18 修：账本里的 at 是 **UTC** ISO 串，`startsWith(today())` 拿本地日期去比 →
//   本地 00:00–08:00 发的全被算成"昨天"（生物钟凌晨窗口正好踩在这条洞里 → 额度会凭空回血 ✗）
//   → 统一先把时间戳转成本地日期再比。
const dayOf = (at) => bjDay(Date.parse(at)) // at 是本机钟的 UTC ISO，按北京真实日子算
const usedToday = (q) => q.log.filter((x) => dayOf(x.at) === today()).length

const argv = process.argv.slice(2)
const cmd = argv[0]
const opt = {}
for (let i = 1; i < argv.length; i += 1) {
  // ⚠️ 2026-10-18 修：裸旗标放在**最后**时 argv[i+1] 是 undefined →
  //   旧写法把 opt 设成 undefined（不是 true），`--share` 就被静默吞掉：
  //   comment.mjs 内部把 --share 放在参数末尾 → 限额闸当成"主人授权"、7 天内重复检查也不跑 ✗
  if (argv[i].startsWith('--')) {
    const v = argv[i + 1]
    if (v === undefined || v.startsWith('--')) opt[argv[i].slice(2)] = true
    else { opt[argv[i].slice(2)] = v; i += 1 }
  }
  else if (!opt._a) opt._a = argv[i]
}
const q = load()

if (cmd === 'status') {
  const used = usedToday(q)
  const usedAuto = q.log.filter((x) => dayOf(x.at) === today() && x.auto && !x.share).length
  const usedShare = q.log.filter((x) => dayOf(x.at) === today() && x.share).length
  console.log(`今日对外发言: 共 ${used} 条（**分享型** ${usedShare}/${q.shareDaily ?? 3} · 自主发言不设条数上限 ✓ · 主人授权 ${used - usedAuto - usedShare} 条）   日期 ${today()}`)
  console.log(`缰绳：分享 ≤${q.shareDaily ?? 3}/天 · 评分卡 ≥${config().share?.minScore ?? 13}/20 · 同一视频 7 天一次 · 署名复核 · 事后报备`)
  console.log(`已删除（2026-10-18 主人定）：白名单 ✗ · 「自主 N 条」独立额度 ✗`)
  const recent = q.log.slice(-5)
  console.log(recent.length ? '最近记录:' : '最近记录: (无)')
  for (const r of recent) console.log(`  ${r.at}  ${r.type}  ${r.target ?? '-'}  ${r.note ?? ''}`)
  process.exit(0)
}

if (cmd === 'check') {
  // fail-closed：账本坏了就什么都别发（状态未知 ≠ 没发过）
  if (corrupt) {
    console.log('✗ 额度账本损坏（quota.json 不是合法 JSON）→ 状态未知，拒绝发言。')
    console.log(`   修法：检查 ${FILE}；确认无误后可删掉它（⚠️ 删 = 当天额度从 0 重算）`)
    process.exit(2)
  }
  const auto = !!opt.auto
  const usedAuto = q.log.filter((x) => dayOf(x.at) === today() && x.auto && !x.share).length
  const target = typeof opt.target === 'string' ? opt.target : ''
  const share = !!opt.share
  const shareDaily = q.shareDaily ?? 3
  const usedShare = q.log.filter((x) => dayOf(x.at) === today() && x.share).length
  const SEVEN = 7 * 24 * 3600 * 1000
  // ── 分享型（2026-10-17 主人定）：目的是"把看到的好东西 @ 主人" ──────────────
  // 它**不看白名单**（因为不是去跟陌生人互动，是给主人递东西），但三条硬限制：
  //   ① 每天合计 ≤ shareDaily（跨多次醒来共享）② 同一视频 7 天内只能一次 ③ 正文必须 @ 主人
  if (share) {
    const sil = silence()
    const effCap = Math.min(shareDaily, sil.cap)
    if (sil.penalty > 0) console.log(`  [沉默衰减] ${sil.days} 天没有任何表态 → 分享上限 ${shareDaily} → ${effCap}${effCap === 0 ? '（已停止分享；日记照常）' : ''}`)
    if (usedShare >= effCap) {
      console.log(`✗ 分享额度已用完：今天已经 @ 了 ${usedShare} 条（有效上限 ${effCap}）—— 剩下的留给明天，别硬发。`)
      process.exit(2)
    }
    if (target) {
      const dup = q.log.find((x) => x.share && String(x.target ?? '') === target && Date.now() - new Date(x.at).getTime() < SEVEN)
      if (dup) {
        console.log(`✗ 这个视频 7 天内已经分享过了：${dup.at}（${dup.target}）`)
        process.exit(2)
      }
    }
    console.log(`✓ 分享额度内（${usedShare}/${shareDaily}）${target ? `，target=${target}` : ''} —— 分享型不看白名单，但同一视频 7 天内只能一次`)
    process.exit(0)
  }
  // 语义（2026-10-14 定；**2026-10-18 简化**：删除「自主 2 条」这个独立额度 ✗ —— 主人定：基本没用 ✓）
  //   现在的缰绳只有这些：分享型 ≤shareDaily/天（上面那条分支 ✓）· 评分卡 · 同一视频 7 天一次 · 事后报备。
  //   **非分享**的自主发言**不再设每日条数额度** —— 但仍必须 dry→go→署名复核→报备主人 ✓
  //   （`--auto` 依旧要带：它标记"这是她自己决定说的"，影响的是**报备与审计**，不是额度 ✓）
  if (!auto) {
    console.log('（非自主发言：不拦截）主人授权的发言不受限，但照旧 dry→go→复核')
    process.exit(0)
  }
  console.log(`✓ 通过（分享型额度另算；自主发言已不设每日条数上限 —— 2026-10-18 主人定）${target ? `· target=${target}` : ''}`)
  process.exit(0)
}

if (cmd === 'record') {
  const type = typeof opt.type === 'string' ? opt.type : 'unknown'
  q.log.push({ at: new Date().toISOString(), type, auto: !!opt.auto || !!opt.share, share: !!opt.share, target: opt.target ?? null, note: opt.note ?? null })
  save(q)
  const usedAuto = q.log.filter((x) => dayOf(x.at) === today() && x.auto && !x.share).length
  const usedShare = q.log.filter((x) => dayOf(x.at) === today() && x.share).length
  console.log(`已记账：${type}${opt.share ? '（分享型·@主人）' : opt.auto ? '（自主）' : '（主人授权）'}${opt.target ? ' → ' + opt.target : ''}   今日分享 ${usedShare}/${q.shareDaily ?? 3}（自主发言不设上限 ✓）`)
  process.exit(0)
}

// 自动识别反馈（2026-10-18 加，主人要求；2026-10-18 夜补 likes）：
//   能自动的两半边：
//     ① 主人回了她的评论 → 收件箱「回复我的」（comment-digest）
//     ② 主人**赞**了她 → 「收到的赞」`likes --owner`（B站确实给 who ✓，此前以为看不到 ✗）
//   自动不了：跨端表态（微信/桌面…各端互不可见 ✗）→ 那半边靠收到的人当场 `quota react --note`
//   所以是 best-effort：查到就记，查不到就明说"没检测到"（可能是跨端表态）
if (cmd === 'react' && opt.auto) {
  try {
    const { execFileSync } = await import('node:child_process')
    const here = (f) => decodeURIComponent(new URL(f, import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1')
    const hours = String(opt.hours ?? 72)
    const found = []
    // ① 回复
    try {
      const out = execFileSync(process.execPath, [here('./comment-digest.mjs'), '--hours', hours, '--pages', '1'], { encoding: 'utf8' })
      const ownerName = String(config().owner?.name ?? '')
      const ownerMid = String(config().owner?.mid ?? '')
      if ((ownerName && out.includes(ownerName)) || (ownerMid && out.includes(ownerMid))) found.push('回复')
    } catch { /* 收件箱失败不影响点赞这一路 */ }
    // ② 点赞（--json 里 ownerLiked 是确定数字，比抠文本稳）
    try {
      const js = execFileSync(process.execPath, [here('./likes.mjs'), '--owner', '--json', '--hours', hours], { encoding: 'utf8' })
      const o = JSON.parse(js)
      if (Number(o.ownerLiked ?? 0) > 0) found.push(`点赞×${o.ownerLiked}`)
    } catch { /* 同上 */ }
    if (found.length) {
      const fb = loadFeedback()
      fb.last = new Date().toISOString()
      fb.events = [...(fb.events ?? []), { at: fb.last, note: `auto: 检测到主人（${found.join(' / ')}）` }].slice(-200)
      saveFeedback(fb)
      console.log(`✓ 自动识别到主人的表态（${found.join(' / ')}）→ 已记一次反馈（沉默清零）`)
    } else {
      console.log(`（近 ${hours} 小时：没有主人的回复，也没有主人的点赞）—— 沉默继续累计`)
      console.log('  ⚠️ 跨端表态（微信/桌面…）这边看不见 → 需要收到的那一端当场 `quota react --note "…"`')
    }
  } catch (e) {
    console.log('自动识别失败：' + String(e.message).slice(0, 160))
  }
  process.exit(0)
}

if (cmd === 'react') {
  const fb = loadFeedback()
  fb.last = new Date().toISOString()
  fb.events = [...(fb.events ?? []), { at: fb.last, note: opt.note ?? '' }].slice(-200)
  saveFeedback(fb)
  const sil = silence()
  console.log(`已记一次反馈（现在沉默 0 天）· 分享上限回到 ${sil.cap}`)
  process.exit(0)
}

if (cmd === 'silence') {
  const sil = silence()
  console.log(`沉默天数: ${sil.days} 天（最后一次表态 ${sil.last ?? '从未'}）`)
  console.log(`衰减: -${sil.penalty} → 分享上限 ${sil.cap}${sil.cap === 0 ? '（已停止分享，但日记照常写）' : ''}`)
  process.exit(0)
}

// 2026-10-18 删除：set / allow 是**死代码** ✗（save() 只持久化 {log}，改了 daily/scope 也存不下来；
// 而且"白名单"和"自主 N 条"都已按主人要求删除 ✗）—— 留着只会误导，删掉 ✓

console.log('用法:')
console.log('  node quota.mjs status')
console.log('  node quota.mjs check --type comment [--target "BVxxx"]')
console.log('  node quota.mjs record --type comment --target "BVxxx" [--note "…"]')
// （set / allow 已删除 ✓）

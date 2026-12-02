// 从群聊记录挑一批「真人平时怎么说话」的短句，给 src/voice-examples.js 用（2026-11-10 老大批准）。
// 只取群友，不取老大、她们俩、朋友私聊、抖音私信；像别家 bot 的发言人整个不要；只存句子，不存是谁说的、哪个群。
// 过滤词表只留在这个脚本里，她们读不到。重跑会覆盖 state/voice-examples/corpus.json（先留 .bak）。
// 用法：node scripts/build-voice-examples.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'state', 'voice-examples');
const LINE = /^- (\d\d:\d\d) \*\*(.+?)\*\*：(.*)$/;
const NOT_PEOPLE = /^(小鲸鱼|姐姐|克劳德|克劳德姐姐|妈妈|小克|老爹|老大|爸爸?|爹|主人)$|鱼|bot|ai|助手|机器/i;
const MAX = 4000;

// 关于这个家、关于 AI、大人的话题、骂人的话、钱：都不要
const TOPIC_OUT = /[鱼爸妈姐妹搜灌]|bot|ai|模型|dsh|token|deepseek|claude|gpt|提示词|上下文|宝宝|主人|老爹|老大|克劳德|灯塔|小号|群主|管理|禁言|人机|机器人|代码|插件|报错|底模|脑电波|大脑|大模型|读取/i;
const ADULT_OUT = /[傻逼操屌奶胸涩性裸死滚杀贱婊蠢病酒烟]|草你|日你|屁股|色图|黄图|做爱|约炮|sb|nm|tm|尼玛|卧槽|你妈|废物|垃圾|暧昧|对象|恋爱|老婆|老公|女友|男友|恶俗|地域黑|孙吧|牛鬼蛇神|老太太|开挂/i;
const MONEY_OUT = /[钱元块万贷]|工资|充值|额度|花费|订阅|会员|付费|打赏|股票|散户|基金/;
const POLITICS_OUT = /政府|党|主席|总统|台湾|香港|美国|日本人|战争|国家/;
const TIC_OUT = /我认|接住|兜住|记下|稳|我服|这句我|账|而是|我守着|^行[，,]|^那我|我这边|就够了/;

const usable = (t) => {
  if (t.length < 4 || t.length > 18 || /[[\]@#【】「」《》]|https?:|\d{3,}|。$/.test(t)) return false;
  if ((t.match(/[一-鿿]/g) || []).length < 4 || (t.match(/[a-z]/gi) || []).length > 4) return false;
  if (/^(.)\1+$|^([哈嘿呜啊草6])+/.test(t)) return false;

  return ![TOPIC_OUT, ADULT_OUT, MONEY_OUT, POLITICS_OUT, TIC_OUT].some((re) => re.test(t));
};

export function collect(dirs) {
  const speakers = new Map(), rows = [];

  for (const dir of dirs) {
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.md') || !/群/.test(name) || /小房子|抖音/.test(name)) continue;

      for (const raw of fs.readFileSync(path.join(dir, name), 'utf8').split(/\r?\n/)) {
        const m = LINE.exec(raw);

        if (!m) continue;

        const who = m[2], text = m[3].trim(), s = speakers.get(who) || { n: 0, len: 0, end: 0 };

        s.n += 1; s.len += text.length;

 if (/[。！？]$/.test(text)) s.end += 1;

        speakers.set(who, s);
        rows.push({ who, text });
      }
    }
  }

  // 平均句子太长、句末总打句号的，多半是别家的 bot，整个人不要；只说过几句的也不要（认不出是不是人）
  const human = (who) => { const s = speakers.get(who);

 return !NOT_PEOPLE.test(who) && s.n >= 20 && s.len / s.n <= 18 && s.end / s.n <= 0.25; };

  const seen = new Set(), out = [];

  for (const { who, text } of rows) if (human(who) && usable(text) && !seen.has(text)) { seen.add(text); out.push(text); }

  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const all = collect([path.join(ROOT, '家/小鲸鱼/聊天记录'), path.join(ROOT, 'sister/聊天记录')]), step = Math.max(1, all.length / MAX), picked = [];

  for (let i = 0; i < all.length && picked.length < MAX; i += step) picked.push(all[Math.floor(i)]);

  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, 'corpus.json');

  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);

  fs.writeFileSync(file, JSON.stringify(picked));
  console.log(`可用 ${all.length} 句，存了 ${picked.length} 句`);
}

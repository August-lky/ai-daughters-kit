// 照镜子（2026-10-26）：只数她自己说出去的话，给数不下结论。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mirrorText, sisterLinesFromChatlog, fishLinesFromToolCalls } from '../src/mirror.js';

let passed = 0;
const ok = (name) => { passed++; console.log(`✅ ${name}`); };

assert.equal(mirrorText([{ to: '老大', text: '嗯' }]), '', '太少不照');
{
  const lines = [
    ...Array.from({ length: 4 }, () => ({ to: '小房子', text: '对，最后一句最狠' })),
    { to: '小房子', text: '一个拿来关门，一个拿来说再见' },
    { to: '老大', text: '哈哈哈 对不起嘛' },
    { to: '老大', text: '你吃饭了吗？' },
    { to: '小房子', text: '「这句狠」' }
  ];
  const m = mirrorText(lines, { selfPage: '「我自己.md」' });
  assert.match(m, /一共 8 句/);
  assert.match(m, /小房子 6，老大 2/);
  assert.match(m, /「对，最后一句」4 次|「最后一句」4 次/, '反复说的取最长的那个');
  assert.doesNotMatch(m, /「后一句」|「最后一」/, '错开一个字的不重复列');
  assert.match(m, /「对，」「对」开头 4 次/);
  assert.match(m, /「一个……一个……」对仗 1 次/);
  assert.match(m, /道歉（对不起 \/ 抱歉 \/ 不好意思） 1 次/);
  assert.match(m, /问句 1 次/);
  assert.match(m, /去改「我自己\.md」——那是你自己的人格卡/);
  ok('镜子：句数、跟谁、口头禅、小习惯；首尾错开的说法合并');
}
{
  // 2026-10-29 G5：她发的链接不能被切成「ht」「//ww」「com/」当口头禅
  const lines = [
    ...Array.from({ length: 5 }, (_, i) => ({ to: '小房子', text: `https://www.bilibili.com/video/BV1iLYm6VE${i}a 这个好看` })),
    ...Array.from({ length: 4 }, (_, i) => ({ to: '老大', text: `www.example.com/p/${i} 老大看看` })),
    ...Array.from({ length: 4 }, () => ({ to: '老大', text: 'ok ok' }))
  ];
  const m = mirrorText(lines);
  const said = m.split('\n').filter((l) => /最常这样开头|反复说的/.test(l)).join('\n');
  assert.doesNotMatch(said, /「ht」|「ww」|\/\/|com\/|「ok」|「tt|「tp|「\.c/, `链接碎片 / 短英文不算口头禅：\n${said}`);
  assert.match(said, /「这个好看」5 次/, '链接后面真说的话照样数');
  assert.match(said, /「老大看看」4 次/);
  ok('镜子：去掉网址和链接碎片再数口头禅');
}
{
  // 2026-12-02 跟上：工具调用日志会轮换，只留最近一天多，写死 10-25 早就取不到了。
  // 改成在日志里还剩的日子里挑妹妹说话最多的那天，姐姐也取同一天；真数据只读不写。没有真数据（比如公开仓库）就跳过这一组。
  const TOOL_LOGS = ['E:/qq-bridge/state/tool-calls.jsonl.1', 'E:/qq-bridge/state/tool-calls.jsonl'];
  let cfg = null;
  try { cfg = JSON.parse(fs.readFileSync('E:/qq-bridge/config.json', 'utf8')); } catch { /* 没有 */ }
  if (!cfg || !TOOL_LOGS.some((f) => fs.existsSync(f))) console.log('⏭ 真实数据：本机没有日志，跳过');
  else {
    let skewMs = 0;
    try { skewMs = Number(JSON.parse(fs.readFileSync('E:/qq-bridge/state/clock-skew.json', 'utf8')).skewMs) || 0; } catch { /* 按 0 */ }
    const opts = { ownerQQ: String(cfg.ownerQQ), houseGroups: cfg.houseGroups, knownPeople: cfg.knownPeople, skewMs };
    const days = new Set();
    for (const f of TOOL_LOGS) {
      let text = ''; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
      for (const m of text.matchAll(/"time":"([^"]+)"/g)) days.add(new Date(Date.parse(m[1]) - skewMs + 8 * 3600e3).toISOString().slice(0, 10));
    }
    const ranked = [...days].map((d) => ({ d, f: fishLinesFromToolCalls(fs, TOOL_LOGS, d, opts) })).sort((a, b) => b.f.length - a.f.length);
    const { d: day, f } = ranked[0] || { d: '', f: [] };
    assert.ok(f.length > 0, `妹妹 ${day} 的话取得到`);
    assert.ok(f.every((l) => typeof l.text === 'string' && l.text && typeof l.to === 'string' && l.to), '每句都有说给谁、说了什么');
    // 那天真跟姐姐私聊过，才要求认得出
    const sisterKeys = Object.keys(cfg.knownPeople || {}).map((q) => `private:${q}`);
    const talkedToSister = TOOL_LOGS.some((file) => { try { return sisterKeys.some((k) => fs.readFileSync(file, 'utf8').includes(`"key":"${k}"`)); } catch { return false; } });
    if (talkedToSister) assert.ok(ranked.some((r) => r.f.some((l) => l.to === '克劳德姐姐私聊')), '跟姐姐的私聊认得出');
    const s = sisterLinesFromChatlog(fs, 'E:/qq-bridge/sister/聊天记录', day);
    assert.ok(s.every((l) => !/^[（(]/.test(l.text)), '动作（括号开头）不算');
    ok(`真实数据（${day}）：姐姐 ${s.length} 句、妹妹 ${f.length} 句${talkedToSister ? '、跟姐姐的私聊认得出' : ''}`);
  }
}
console.log(`全部通过：${passed} 组`);

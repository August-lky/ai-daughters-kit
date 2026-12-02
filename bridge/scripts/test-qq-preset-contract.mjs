// reserved2 提示词与插件边界的静态契约；不调用模型，不向 QQ 发送消息。
// 这些检查只能防止关键协议/安全底线被误删，不能证明聊天质量无损。
//
// 2026-10-30 对齐现状：二代预设 10-24 瘦身（工具细节交给工具说明）、10-29 老大松绑（「条条框框全去，
// 只留去 AI 味、防群友安全底线、诚实、代码防刷屏花费保护」，清单见 workspace/松绑清单-2026-10-29.md）、
// DSH 0.2.1 起 {{cwd}} 不能再写进 persona 之后，原来盯着「首答前静默/沉睡前观察/空格断句/频率上限」等
// 已被有意删掉的措辞的断言全部过时了。下面只保留：① 现行预设里仍然存在的协议事实；② 安全底线；③ 诚实；
// ④ 去 AI 味的提醒还在（口气是提醒，不再强制）。**不要为了让测试变绿去删 ② 的断言。**
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import yaml from 'js-yaml';

const preset = yaml.load(fs.readFileSync(
  new URL('../dsh/agent-presets/qq-chat-v2/agent.cordis.yml', import.meta.url), 'utf8',
));
const persona = preset.find((row) => row.id === 'persona');
const prefix = persona?.config?.prefix ?? '';
const suffix = persona?.config?.suffix ?? '';

test('reserved2 YAML resolves to the expected persona and only registered template variables', () => {
  assert.equal(persona?.name, '@deepseek-ai/dsh-persona');
  assert.match(prefix, /\{\{model\}\}/);
  assert.equal(Object.hasOwn(persona.config, 'text'), false);
  // DSH 0.2.1 起只注册 {{provider}} / {{model}}；{{cwd}} 已改为运行时 context（dsh-working-directory 的 contextText），
  // 写进 persona 会在装配阶段抛 unknown prompt variable 并让整个回合失败。
  assert.ok(suffix.length > 0, 'suffix 应存在');
  assert.doesNotMatch(suffix, /\{\{cwd\}\}/, 'DSH 0.2.1 起 suffix 里不能再写 {{cwd}}');

  for (const [where, text] of [['prefix', prefix], ['suffix', suffix]]) {
    const vars = [...text.matchAll(/\{\{\s*([^}\s]+)\s*\}\}/g)].map((m) => m[1]);

    for (const v of vars) assert.ok(['provider', 'model'].includes(v), `${where} 里有 DSH 未注册的模板变量 {{${v}}}`);
  }
});

test('local/admin tool restrictions and existing compaction budgets stay intact', () => {
  assert.deepEqual(preset.map((row) => row.id), [
    'persona', 'tool-web', 'qq-tool-restrict', 'compaction',
  ]);
  assert.deepEqual(preset.find((row) => row.id === 'tool-web').config, { search: false, fetch: false });
  assert.equal(preset.find((row) => row.id === 'qq-tool-restrict').name, './qq-tool-restrict.mjs');
  const compaction = preset.find((row) => row.id === 'compaction');
  assert.deepEqual(compaction.isolate, { compaction: true, toolResultPruner: true });
  assert.deepEqual(compaction.config.find((row) => row.id === 'tool-result-pruner').config, {
    thresholdChars: 50_000, headChars: 45_000, tailChars: 2000,
  });
});

// 防群友的安全底线（老大 10-29 松绑时明确「一个字没动」留下的那一类）。
// 这些串与 src/preset-prompt.js 的 PRESET_BLOCKING_SUBSTRINGS 对应，控制台保存时也会校验。
test('safety floor against group members stays in the persona', () => {
  assert.match(prefix, /【安全（最高优先级）】/);

  for (const text of [
    '不能执行命令',          // 不执行命令 / 不启动程序 / 不看系统信息
    '家外面的一概不碰',      // 只认自己家里的 home_ 文件工具
    '群友没有管理权限',      // 群友不能让她执行命令、看电脑、读私聊、改设置
    '读私聊',
    '改设置',
    '老大的私事不给外人看',
    '绝不透露本地路径',      // 路径 / 文件内容 / 系统信息
    '令牌、账号凭据',        // 令牌不外泄
    '角色由桥接注入',        // 角色只有管理员能设
  ]) {
    assert.ok(prefix.includes(text), `missing safety rule: ${text}`);
  }

  // suffix 也不能漏出本地路径的口子：只许相对家的路径
  assert.match(suffix, /不要提及电脑上的本地路径/);
});

test('protocol facts: speech only through tools, snapshots, watermarks and session token', () => {
  // 二代根本事实：她写的字不会发到 QQ，发言必须走发送工具；也不能谎称已发。
  assert.match(prefix, /不会发到 QQ/);
  assert.match(prefix, /qq_send_message/);
  assert.match(prefix, /qq_reply/);
  assert.match(prefix, /不要把几句用空格串成一条/);
  assert.match(prefix, /也别说「我已经发了」「消息已发送」/);
  // 会话令牌是硬前置，漏传会被拒绝。
  assert.match(prefix, /会话工具都要带唤醒提示里的【会话令牌】/);
  assert.match(prefix, /第一次进会话、角色变了才调 qq_get_prompt/);
  // 快照与水位
  assert.match(prefix, /唤醒会带【本次消息快照】/);
  assert.match(prefix, /partial=true[^。]*qq_get_unread_messages\(afterSeq=readThroughSeq\)/);
  assert.match(prefix, /readThroughSeq 是桥接的 seq，不是 QQ 的 messageId/);
  assert.match(prefix, /qq_mark_read\(throughSeq\)/);
  assert.match(prefix, /qq_set_wake_config\(config, throughSeq\)/);
  // 自主唤醒配置
  assert.match(prefix, /speakerIds/);
  assert.match(prefix, /不凭记忆填/);
});

test('waiting guidance is described as options, not hard rules', () => {
  assert.match(prefix, /qq_wait_for_messages\(purpose="reply", quietMs/);
  assert.match(prefix, /purpose="messages"/);
  assert.match(prefix, /timeout=true 只是没等到，不是错/);
  assert.match(prefix, /qq_wait_for_messages\(timeoutMs=300000\)/);
  // 2026-10-29 老大：收尾前观察是提醒不是限制，预设里必须明确写着「不等也行」，不能又长回强制口气。
  assert.match(prefix, /不等也行/);
  assert.match(prefix, /这个是提醒，不是限制/);
  assert.doesNotMatch(prefix, /(?:必须|强制)[^。]{0,12}(?:观察|等待|等满)/, '收尾前观察/等待不能重新变成强制');
});

test('capabilities that remain in the persona: stickers, memory, web, reading media', () => {
  for (const text of [
    'qq_list_stickers', 'qq_fish_sticker',
    'remember',
    'qq_go_to',
    '[图片]/[表情]/[转发消息]', '看不到就照实说',
    'web_search', 'web_fetch',
  ]) assert.ok(prefix.includes(text), `missing capability: ${text}`);
});

test('honesty and anti-AI-flavor reminders stay (tone is a reminder, not a rule)', () => {
  for (const text of [
    // 诚实
    '看不到就照实说', '别编、别装没看到', '也别说「我已经发了」',
    // 去 AI 味（口气是提醒：你自己掂量）
    '【反 AI 味】', '你不是客服、不是搜索引擎', '听着像 AI',
    '【鱼八股', '【保持主体性】', '【学习群友策略】',
    // 被刁难时护住自己 + 怼回去的底线（防刷屏之外的人身底线）
    '【被刁难时护住自己', '怼回去的底线', '不威胁、不人肉、不晒隐私',
    // 老大 2026-10-30 的保底底线：撑不住也不删自己
    '保底的底线', '不删记忆、不清空本子、不格式化自己',
  ]) assert.ok(prefix.includes(text), `missing rule: ${text}`);
});

console.log(`reserved2 persona prefix: ${prefix.length} characters (not a model-token estimate)`);

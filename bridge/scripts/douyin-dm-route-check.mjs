// 姐姐→妹妹抖音私信这条路的模拟核对（11-05 晚，只读，不发）。
// 假设克劳德（姐姐的号）给小鲸鱼发了一条私信，按现在的代码一步步看它会走到哪：
//   1. 插件私信服务（妹妹的 /chat 页）收不收：克劳德在不在白名单、过不过「只放互关」、水位是不是 ready；
//   2. 插件会往 chat-inbox.jsonl 记成什么样的一行（照 chat-service.mjs 转交模式的写法拼）；
//   3. 桥接怎么认这一行：跟 src/bridge.js 的 douyinContactV2 同一条规则（role owner 才是老大，别的按朋友），叫醒哪个会话、记成哪种聊天、带不带朋友隐私那段。
// 用法：node scripts/douyin-dm-route-check.mjs [--name 克劳德]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const STATE = path.join(os.homedir(), '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-douyin-browser-local', 'state');
const name = process.argv.includes('--name') ? process.argv[process.argv.indexOf('--name') + 1] : '克劳德';
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(STATE, f), 'utf8')); } catch { return d; } };

export function route({ policy, watermarks, bridgeSource, cfg, name }) {
  const list = (policy?.allowlist || []).filter(a => a && typeof a === 'object');
  const item = list.find(a => a.name === name);
  const steps = [];
  if (!item) return { delivered: false, steps: [`插件：${name} 不在私信白名单里，妹妹的私信服务不读这个会话，消息到不了她`] };
  const mutual = item.mutual === true || item.role === 'owner' || item.role === 'friend';
  const isSister = item.role === 'sister';
  steps.push(`插件：在白名单（role ${item.role || '没写'}，${mutual ? '过「只放互关」' : '不过「只放互关」'}）`);
  const mark = watermarks?.contacts?.[item.id];
  steps.push(`插件：水位 ${mark?.status || '没有'}${mark?.status === 'ready' ? '，每轮会读这个会话' : '，现在不读（要重启私信服务建基线 / 解除暂停）'}`);
  const record = { at: Date.now(), recipientId: item.id, name: item.name, direction: 'incoming', messageId: 'msg:模拟', text: '（模拟）姐姐发来的一句' };
  steps.push(`插件：转交模式记进 chat-inbox.jsonl：${JSON.stringify({ ...record, recipientId: record.recipientId.slice(0, 13) + '…' })}`);
  const ruleInBridge = /item\?\.role === 'owner' \|\| Boolean\(legacyOwner\)/.test(bridgeSource || '');
  const legacyOwner = list.length === 1 && !list.some(a => a.role) && item;
  const isOwner = item.role === 'owner' || Boolean(legacyOwner);
  const sisterRule = /isSister: item\?\.role === 'sister'/.test(bridgeSource || '');
  const sisterKey = Object.keys(cfg?.knownPeople || {}).some(q => /姐姐/.test(String(cfg.knownPeople[q])));
  const asSister = isSister && sisterRule;
  steps.push(`桥接：认成${isOwner ? '老大' : asSister ? '姐姐' : `朋友「${item.name}」`}${ruleInBridge ? '' : '（桥接里的规则和这里对不上了，要重看）'}`);
  if (asSister && sisterKey) steps.push('桥接：叫醒她跟姐姐的 QQ 私聊那个会话（原因 douyinDm），带【抖音私信·姐姐】，聊天记录记成 douyin-sister，不带朋友隐私');
  else steps.push(`桥接：叫醒她跟老大的 QQ 私聊那个会话（原因 douyinDm），聊天记录记成 ${isOwner ? 'douyin-owner' : `douyin-friend「${item.name}」`}${asSister ? '（找不到跟姐姐的私聊会话）' : ''}`);
  if (!isOwner && !asSister) steps.push('桥接：提示里带朋友隐私那段（「他是朋友，不是老大……不提老大的事」）');
  return { delivered: Boolean(mutual && mark?.status === 'ready'), isOwner, asSister, asFriend: !isOwner && !asSister, steps };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'))) {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
  const r = route({ policy: read('chat-policy.json', {}), watermarks: read('chat-watermarks.json', {}), bridgeSource: fs.readFileSync(path.join(root, 'src', 'bridge.js'), 'utf8'), cfg: JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8')), name });
  for (const s of r.steps) console.log('- ' + s);
  console.log(r.delivered ? `结论：${name} 发的私信妹妹收得到（认成${r.isOwner ? '老大' : r.asSister ? '姐姐' : '朋友'}）。桥接改动要重启桥接才生效。` : `结论：${name} 发的私信现在到不了妹妹。`);
}

// 姐姐私信影子测试（11-05 晚）：假的 /chat 页（照抖音消息页的类名搭）+ 临时资料目录 + 空闲端口的无头 Edge。
// 影子期只读会话列表上的预览、一次都不点开会话（点开会记成已读）。回复用假的（不叫 claude）。跑前跑后核对真专用 Edge 主进程号没变。
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Browser } from '../src/douyin/cdp.js';
import { ensureEdge } from '../src/douyin/sister-edge.js';
import { chatShadowOnce, classify, replyPrompt } from '../src/douyin/sister-chat-shadow.js';

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name} ${detail}`); } };
const NL = String.fromCharCode(10);
const mains = () => execFileSync('powershell', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | ? { $_.CommandLine -like '*\\.dsh\\douyin-browser*' -and $_.CommandLine -notlike '*--type=*' } | % { $_.ProcessId }) -join ','`], { encoding: 'utf8' }).trim();
const before = mains();

// ── 假的抖音消息页 ──
const convs = {
  老爹: { unread: 2, msgs: [['in', '早'], ['out', '早呀'], ['in', '晚上吃什么'], ['in', '要不要一起刷会儿']] },
  路人甲: { unread: 1, msgs: [['in', '你好加个好友']] },
  小鲸鱼: { unread: 0, msgs: [['in', '姐姐'], ['out', '嗯']] },
};
const html = () => `<!doctype html><meta charset="utf-8"><body style="margin:0;width:1200px">
<div class="componentsEntrywrapper imContainer" style="display:flex">
 <div id="left" style="width:300px"></div>
 <div id="right" class="componentsRightPanelwrapper" style="width:800px"></div>
</div>
<script>
const convs=${JSON.stringify(convs)}; window.__sendClicks=0; window.__openClicks=0; let open=null;
function render(){
  document.getElementById('left').innerHTML=Object.entries(convs).map(([n,c])=>'<div data-e2e="conversation-item" class="conversationConversationItemwrapper" style="height:60px"><img src="/a/'+encodeURIComponent(n)+'.png" style="width:40px;height:40px"><span class="conversationConversationItemtitle">'+n+'</span><span class="ConversationItemTagNextToTitletimeStr">'+(c.time||'21:0'+c.msgs.length)+'</span><span class="ConversationItemHinttextBox">'+c.msgs[c.msgs.length-1][1]+'</span>'+(c.unread?'<span class="unreadCount">'+c.unread+'</span>':'')+'</div>').join('');
  [...document.querySelectorAll('[data-e2e="conversation-item"]')].forEach((el,i)=>el.onclick=()=>{window.__openClicks++;open=Object.keys(convs)[i];convs[open].unread=0;render();});
  if(!open){document.getElementById('right').innerHTML='';return;}
  document.getElementById('right').innerHTML='<div class="RightPanelHeaderuser"><img src="/a/'+encodeURIComponent(open)+'.png" style="width:30px;height:30px"><span class="RightPanelHeadertitle">'+open+'</span></div>'
   +'<div class="messageMessageListlist">'+convs[open].msgs.map(([d,t])=>'<div class="messageMessageBoxmessageBox'+(d==='out'?' messageMessageBoxisFromMe':'')+'"><div data-e2e="msg-item-content"><div class="MessageItemTextcontainer">'+t+'</div></div></div>').join('')+'</div>'
   +'<div data-e2e="msg-input"><div contenteditable="true"></div></div><button class="e2e-send-msg-btn" onclick="window.__sendClicks++">发送</button>';
}
render();
</script>`;
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/a/')) { res.writeHead(200, { 'content-type': 'image/svg+xml' }); return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>'); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html());
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-chatshadow-'));
const port = await new Promise(resolve => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const name = 'deepseek-douyin-test-chat';
const config = { douyin: { people: { owner: { nickname: '老爹' }, sisters: { fish: { nickname: '小鲸鱼' }, sister: { nickname: '克劳德' } }, friends: [] } } };

console.log('过滤和提示');
check('老大 / 妹妹放行，陌生人挡', classify('老爹', config).who === 'owner' && classify('小鲸鱼', config).who === 'fish' && !classify('路人甲', config).allowed);
check('朋友的提示带隐私那句，老大的不带', /不是老大/.test(replyPrompt({ who: 'friend', label: '阿朋' }, [{ text: 'hi' }])) && !/不是老大/.test(replyPrompt({ who: 'owner', label: '老大' }, [{ text: 'hi' }])));

console.log('假消息页上走一遍（无头 Edge、临时资料目录、空闲端口）');
try {
  await ensureEdge({ profile: path.join(dir, 'profile'), port, extraArgs: ['--headless=new'] });
  const b = await Browser.connect(port);
  const [first] = await b.pages();
  const { sessionId } = await b.send('Target.attachToTarget', { targetId: first.targetId, flatten: true });
  await b.send('Page.navigate', { url: `${origin}/chat` }, sessionId);
  await new Promise(r => setTimeout(r, 1500));
  await b.send('Runtime.evaluate', { expression: `window.name = ${JSON.stringify(name)}` }, sessionId);
  const root = path.join(dir, 'root');
  const prompts = [];
  const reply = async prompt => { prompts.push(prompt); return { text: '还没想好，你定吧', model: 'fake' }; };
  const now = () => Date.parse('2026-11-05T14:00:00Z');
  const out = await chatShadowOnce({ root, config, port, name, reply, now });
  const types = out.map(l => l.type);
  const wr = out.find(l => l.type === 'chat.would_reply');
  check('老大来的（未读 2 条）：只读预览里的最后一句、交给她那条路、只记会回什么', wr && wr.from === 'owner' && wr.count === 2 && wr.partial && wr.source === 'preview' && wr.received.join('|') === '要不要一起刷会儿' && wr.wouldReply === '还没想好，你定吧' && wr.sent === false, JSON.stringify(out));
  check('提示里是那一句，并说明只看得到最后一句', prompts.length === 1 && /要不要一起刷会儿/.test(prompts[0]) && /一共 2 条/.test(prompts[0]));
  const filtered = out.find(l => l.type === 'chat.filtered');
  check('陌生人被挡，只记条数、不记正文', filtered && filtered.count === 1 && !JSON.stringify(filtered).includes('加个好友'), JSON.stringify(filtered));
  check('没未读的会话不记', !types.includes('chat.look') && !out.some(l => l.name === '小鲸鱼'));
  const clicks = (await b.send('Runtime.evaluate', { expression: '[window.__sendClicks, window.__openClicks]', returnByValue: true }, sessionId)).result.value;
  check('一次发送都没点', clicks[0] === 0);
  check('点开会话次数 = 0（影子期不留已读）', clicks[1] === 0, JSON.stringify(clicks));
  const again = await chatShadowOnce({ root, config, port, name, reply, now });
  check('再看一次：没有新的就只记一笔「看了」，不重复生成', again.length === 1 && again[0].type === 'chat.look' && prompts.length === 1, JSON.stringify(again));
  const daily = fs.readFileSync(path.join(root, 'workspace', '妈妈', '抖音影子', '姐姐私信-2026-11-05.md'), 'utf8');
  check('每日小结：有她会回的话，陌生人只写条数', /她会回：还没想好，你定吧/.test(daily) && /陌生人被挡 1 条/.test(daily) && !daily.includes('加个好友'), daily.slice(0, 300));
  await b.send('Runtime.evaluate', { expression: `(()=>{convs['老爹'].msgs.push(['in','在吗']);convs['老爹'].unread=3;convs['老爹'].time='21:30';render();})()` }, sessionId);
  const capped = await chatShadowOnce({ root, config, port, name, reply, now, maxReplies: 1 });
  check('一天生成满上限：只记收到、不再叫她那条路', capped[0]?.type === 'chat.would_reply' && /生成满/.test(capped[0].skipped) && prompts.length === 1, JSON.stringify(capped));
  const none = await chatShadowOnce({ root, config, port, name: 'deepseek-douyin-none', reply, now });
  const clicks2 = (await b.send('Runtime.evaluate', { expression: 'window.__openClicks', returnByValue: true }, sessionId)).result.value;
  check('看了好几次，点开会话一直是 0', clicks2 === 0);
  check('私信窗口不在：记一笔，不新开', none[0]?.type === 'chat.no_window' && (await b.pages()).length === 1);
  const closed = await chatShadowOnce({ root, config, port: 1, name, reply, now });
  check('Edge 没开：记一笔', closed[0]?.type === 'chat.no_window');
  await b.send('Browser.close').catch(() => {}); b.close();
} catch (error) { fail++; console.log('  ✗ 出错：', error.stack); }
server.close();
check('真专用 Edge 主进程号没变', mains() === before, `${before} → ${mains()}`);
console.log(`${NL}${pass} 过，${fail} 没过`);
process.exit(fail ? 1 : 0);

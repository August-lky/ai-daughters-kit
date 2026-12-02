// 2026-11-09 梗百科：姐姐的工具和看图对梗读同一份词库；图书馆不再挂梗的工具。只用临时词库，不碰活的。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { findMeme, memeWikiLookup, memeWikiEntries, memeWikiDbFile, MEME_WIKI_TOOL, stanceText } from '../src/meme-wiki.js';
import { createLibraryMatcher } from '../src/image-text.js';
import { registerLibraryTools } from '../src/library-link.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'memewiki-')), file = path.join(tmp, 'memes.db');
const db = new DatabaseSync(file);

db.exec('CREATE TABLE memes (title TEXT PRIMARY KEY, slug TEXT, tags TEXT, usage TEXT, origin TEXT, other TEXT, summary TEXT, aliases TEXT)');
const add = db.prepare('INSERT INTO memes (title, usage, origin, summary, aliases) VALUES (?, ?, ?, ?, ?)');

add.run('去码头整点薯条', '想摆烂时说', '网络', '摆烂不干了', '整点薯条');
add.run('康神开播了', '', '', '直播梗', 'kskbl');
add.run('48上单', '', '', '战队梗', null);
db.close();

const O = { file };

assert.equal(findMeme('去码头整点薯条', O).title, '去码头整点薯条', '完全一样');
assert.equal(findMeme('KSKBL', O).title, '康神开播了', '别名不分大小写');
assert.equal(findMeme('48', O).title, '48上单', '标题开头');
assert.equal(findMeme('去码头整点薯条是什么梗', O).title, '去码头整点薯条', '句子里含标题');
assert.equal(findMeme('码头整', O).title, '去码头整点薯条', '三个字以上反查');
assert.equal(findMeme('码头', O), null, '两个中文字不乱中');
assert.equal(findMeme('', O), null);
assert.match(memeWikiLookup('整点薯条', O), /先接梗[\s\S]*【去码头整点薯条】[\s\S]*怎么用：想摆烂时说/);
assert.match(memeWikiLookup('火星词', O), /没收录「火星词」/);
assert.doesNotMatch(memeWikiLookup('整点薯条', O), /梗维基/, '不让她们问要不要往外提交');
assert.equal(findMeme('整点薯条', { file: path.join(tmp, 'nope.db') }), null, '词库没装上不报错');
assert.equal(memeWikiDbFile({ MEMEWIKI_DB: 'x.db' }), 'x.db');
assert.equal(MEME_WIKI_TOOL.name, 'search_meme_wiki');

const entries = memeWikiEntries(file);
assert.equal(entries.length, 3);
const matcher = createLibraryMatcher({ file, entries: memeWikiEntries });
const m = await matcher.match('今天不干了去码头整点薯条吧');
assert.equal(m?.name, '去码头整点薯条', '看图认字对上梗百科');

const names = [], fake = { tool: (n) => names.push(n) };
const z = new Proxy(function zz() {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : new Proxy(function zz2() {}, { apply: function self() { return z; }, get: () => z })), apply: () => z });
registerLibraryTools(fake, z, {});
for (const gone of ['library_lookup', 'library_save', 'library_mark', 'library_scan', 'library_browse']) assert.ok(!names.includes(gone), `${gone} 不挂了`);
assert.ok(names.includes('shelf_read'), '书架照旧');

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
assert.match(read('sister/qq-mcp.mjs'), /server\.tool\(MEME_WIKI_TOOL\.name/, '姐姐挂了工具');
assert.match(read('sister/sister.mjs'), /'search_meme_wiki'/, '姐姐的工具名单里有');
assert.doesNotMatch(read('sister/sister.mjs').match(/const FUN_TOOLS = .*/)[0], /library_lookup/, '姐姐的名单里没有老的');
for (const f of ['src/bridge.js', 'sister/sister.mjs']) assert.match(read(f), /entries: memeWikiEntries/, `${f} 对梗读梗百科`);

// 11-12 串子程度：读妹妹插件同一份设置
const czFile = path.join(tmp, 'memewiki.json');
const cz = (c) => { fs.writeFileSync(czFile, JSON.stringify(c)); return memeWikiLookup('整点薯条', { ...O, configFile: czFile }); };
assert.match(cz({ 串子开关: true, 串子程度: 100 }), /先接梗[\s\S]*串子程度 100\/100（很高）[\s\S]*【去码头整点薯条】/, '满档跟插件一样带上');
assert.match(cz({ 串子开关: true, 串子程度: 15 }), /很低/);
assert.doesNotMatch(cz({ 串子开关: false, 串子程度: 100 }), /玩梗尺度/, '开关关着不带');
assert.equal(stanceText({ configFile: path.join(tmp, '没有.json') }), '', '没设置文件不带');
fs.writeFileSync(czFile, '﻿' + JSON.stringify({ 串子开关: true, 串子程度: 300 }));
assert.match(stanceText({ configFile: czFile }), /100\/100/, '带 BOM 能读、超界压回 100');
fs.rmSync(tmp, { recursive: true, force: true });
console.log('梗百科全部通过');

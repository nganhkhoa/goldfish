import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import 'fake-indexeddb/auto';
const load = async path => import('data:text/javascript;base64,' + Buffer.from(await readFile(path)).toString('base64'));
const { mountLearn } = await load('static/v2/learn.js');
const { createStorage } = await load('static/v2/storage.js');
globalThis.FormData = class { constructor(form) { this.form = form; } get(key) { return this.form[key]; } };
class Container extends EventTarget { constructor() { super(); this.innerHTML = ''; this.textContent = ''; } contains() { return true; } }
const tick = () => new Promise(r => setTimeout(r, 5));
const store = createStorage();
const api = { ...store, language: () => 'cn', escape: s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'), getEntries: async () => [{id: 42, simplified:'你好', pinyin:'ni3 hao3', meaning:'hello', hsk:1}] };
const c = new Container(); let unmount = await mountLearn(c, api);
async function click(action, id) { const e = new Event('click'); Object.defineProperty(e, 'target', {value:{closest:()=>({dataset:{action,id}})}}); c.dispatchEvent(e); await tick(); }
async function submit(form, values) { const e = new Event('submit', {cancelable:true}); Object.defineProperty(e, 'target', {value:{dataset:{form},...values}}); c.dispatchEvent(e); await tick(); }
await submit('onboard', {level:'1'});
await click('study-notebook'); assert.match(c.innerHTML, /No word checks recorded/);
await click('home'); await click('start-words'); await click('begin-checks');
await submit('answer', {answer:'wrong'}); assert.match(c.innerHTML, /Not an exact match/);
await click('grade-incorrect'); await click('skip-prompt');
await click('home'); await click('study-notebook'); assert.match(c.innerHTML, /你好/); assert.match(c.innerHTML, /In progress/);
let state = await store.loadLearning(); assert.equal(state.v2Learning.profiles.cn.schedules[JSON.stringify(['word','42','meaning'])].stage, 0);
assert.equal(Object.keys(state.v2Learning.profiles.cn.schedules).length, 1);
unmount(); unmount = await mountLearn(c, api); await click('start-words'); await click('begin-checks');
await submit('answer', {answer:'ni3 hao3'}); assert.match(c.innerHTML, /Matched/); await click('grade-correct');
await click('home'); await click('study-notebook'); assert.match(c.innerHTML, /All checks attempted/);
await click('review-word', '42'); assert.match(c.innerHTML, /Review/); await submit('answer', {answer:'hello'}); await click('grade-correct');
state = await store.loadLearning(); assert.equal(state.v2Learning.profiles.cn.schedules[JSON.stringify(['word','42','meaning'])].stage, 1);
assert.equal(state.v2Learning.profiles.cn.schedules[JSON.stringify(['word','42','reading'])].stage, 1);
unmount(); store.close(); console.log('Studied notebook: persistence, partial/resumed lesson, incorrect answer and review passed.');

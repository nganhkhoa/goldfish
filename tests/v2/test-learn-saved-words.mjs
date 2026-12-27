import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import 'fake-indexeddb/auto';
const load = async path => import('data:text/javascript;base64,' + Buffer.from(await readFile(path)).toString('base64'));
const { mountLearn } = await load('static/v2/learn.js');
const { createStorage } = await load('static/v2/storage.js');
globalThis.localStorage = { setItem() {}, getItem() { return null; } };
globalThis.FormData = class { constructor(form) { this.form = form; } get(k) { return this.form[k]; } };
class Container extends EventTarget { constructor() { super(); this.innerHTML = ''; this.textContent = ''; } contains() { return true; } }
const tick = () => new Promise(resolve => setTimeout(resolve, 15));
const click = async (c, action) => { const e = new Event('click'); Object.defineProperty(e, 'target', { value: { closest: () => ({ dataset: { action } }) } }); c.dispatchEvent(e); await tick(); };
const select = async (c, notebook) => { const e = new Event('submit', { cancelable: true }); Object.defineProperty(e, 'target', { value: { dataset: { form:'notebook-session' }, notebook } }); c.dispatchEvent(e); await tick(); };

test('Saved words study is language-scoped, deduplicated and separately skipped, with durable restore', async () => {
  const store = createStorage();
  const book = await store.createNotebook('Personal');
  await store.addNotebookEntry(book.id, 'cn', 1);
  await store.save('cn', 1); await store.save('cn', 2); await store.save('jp', 1);
  const original = await store.getNotebook();
  const cnEntries = [{id:1,simplified:'猫',pinyin:'mao1',meaning:'cat',hsk:1},{id:2,simplified:'狗',pinyin:'gou3',meaning:'dog',hsk:1}];
  const jpEntries = [{id:1,word:'猫',furigana:'ねこ',meaning:'cat',jlpt:5}];
  const makeApi = lang => ({ ...store, language:()=>lang, escape:String, getEntries:async()=>lang==='cn'?cnEntries:jpEntries,
    getNotebook:async()=>[...await store.getNotebook(), {language:'ja',word_id:1}] });
  const c = new Container(); let cleanup = await mountLearn(c, makeApi('cn'));
  try {
    assert.match(c.innerHTML, /<option value="saved">Saved words · Chinese/);
    await select(c,'saved'); assert.match(c.innerHTML,/猫/); assert.match(c.innerHTML,/1 \/ 2/);
    await click(c,'skip-card'); assert.match(c.innerHTML,/狗/);
    assert.deepEqual((await store.loadLearning()).v2Learning.profiles.cn.savedWordSkips,[1]);
    assert.deepEqual(await store.getNotebook(),original, 'skipping does not modify saved records');
    assert.equal((await store.getCustomNotebooks()).find(n=>n.id===book.id).entries[0].skipped,false);
    await click(c,'reveal-card'); await click(c,'rate-good'); assert.match(c.innerHTML,/Session complete/);
    cleanup(); cleanup = await mountLearn(c,makeApi('cn'));
    assert.match(c.innerHTML,/Re-include all skipped Saved words/);
    await select(c,'saved'); assert.match(c.innerHTML,/狗/); assert.doesNotMatch(c.innerHTML,/猫/);
    await click(c,'home'); await select(c,'custom:0'); assert.match(c.innerHTML,/猫/, 'skipping default does not skip custom notebook');
    cleanup(); cleanup = await mountLearn(c,makeApi('jp')); await select(c,'saved');
    assert.match(c.innerHTML,/猫/); assert.match(c.innerHTML,/1 \/ 1/, 'ja and jp legacy saves are one card');
    await click(c,'skip-card'); assert.match(c.innerHTML,/Session complete/);
    assert.deepEqual((await store.loadLearning()).v2Learning.profiles.jp.savedWordSkips,[1]);
    cleanup(); cleanup = await mountLearn(c,makeApi('cn'));
    await click(c,'restore-saved-skips'); assert.doesNotMatch(c.innerHTML,/Re-include all skipped Saved words/);
    assert.deepEqual((await store.loadLearning()).v2Learning.profiles.jp.savedWordSkips,[1]);
    await select(c,'saved'); assert.match(c.innerHTML,/猫/); assert.match(c.innerHTML,/1 \/ 2/);
    assert.deepEqual(await store.getNotebook(),original);
  } finally { cleanup(); store.close(); }
});

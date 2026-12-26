import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import 'fake-indexeddb/auto';

const load = async path => import('data:text/javascript;base64,' + Buffer.from(await readFile(path)).toString('base64'));
const { mountLearn } = await load('static/v2/learn.js');
const { createStorage } = await load('static/v2/storage.js');
globalThis.localStorage = { setItem() {}, getItem() { return null; } };
globalThis.FormData = class { constructor(form) { this.form = form; } get(key) { return this.form[key]; } };
class Container extends EventTarget {
  constructor() { super(); this.innerHTML = ''; this.textContent = ''; }
  contains() { return true; }
}
const tick = () => new Promise(resolve => setTimeout(resolve, 10));

test('learning checks and dictionary notebook remain independent across sessions and review', async () => {
  const store = createStorage();
  const c = new Container();
  const api = { ...store, language: () => 'cn', escape: String,
    getEntries: async () => [{ id: 42, simplified: '你好', pinyin: 'ni3 hao3', meaning: 'hello', hsk: 1 }] };
  let cleanup;
  async function click(action, id) {
    const event = new Event('click');
    Object.defineProperty(event, 'target', { value: { closest: () => ({ dataset: { action, id } }) } });
    c.dispatchEvent(event); await tick();
  }
  async function submit(form, values) {
    const event = new Event('submit', { cancelable: true });
    Object.defineProperty(event, 'target', { value: { dataset: { form }, ...values } });
    c.dispatchEvent(event); await tick();
  }
  try {
    await store.save('cn', 42);
    const savedNotebook = await store.getNotebook();
    cleanup = await mountLearn(c, api);
    await submit('onboard', { level: '1' });
    await click('study-notebook');
    assert.match(c.innerHTML, /No words in your learning list yet/); // Saving alone does not enroll a word.
    await click('home'); await click('start-words'); await click('learn-next');
    assert.match(c.innerHTML, /Session complete/);
    const key = JSON.stringify(['word', '42', 'meaning']);
    const readingKey = JSON.stringify(['word', '42', 'reading']);
    const enrolled = await store.loadLearningWithVersion();
    assert.equal(enrolled.state.v2Learning.profiles.cn.schedules[key].stage, 0);
    assert.equal(enrolled.state.v2Learning.profiles.cn.schedules[readingKey].stage, 0);
    assert.deepEqual(await store.getNotebook(), savedNotebook);
    await click('home'); assert.match(c.innerHTML, /2 prompts due/);
    await click('start-reviews'); assert.match(c.innerHTML, /Meaning \(English\)/);
    await submit('answer', { answer: 'hello' }); assert.match(c.innerHTML, /Matched\./); await click('grade-correct');
    assert.match(c.innerHTML, /Reading \(numbered pinyin/);
    await submit('answer', { answer: 'ni3 hao3' }); assert.match(c.innerHTML, /Matched\./); await click('grade-correct');
    assert.match(c.innerHTML, /Session complete/);
    const learning = await store.loadLearningWithVersion();
    assert.equal(learning.state.v2Learning.profiles.cn.schedules[key].stage, 1);
    assert.equal(learning.state.v2Learning.profiles.cn.schedules[readingKey].stage, 1);
    assert.deepEqual(await store.getNotebook(), savedNotebook);

    await store.unsave('cn', 42);
    assert.deepEqual(await store.loadLearningWithVersion(), learning);
    cleanup(); cleanup = await mountLearn(c, api);
    assert.match(c.innerHTML, /next future review/); // The queue itself is not resumed.
    await click('study-notebook');
    assert.match(c.innerHTML, /你好/); assert.match(c.innerHTML, /All checks attempted/);
    await click('review-word', '42'); // Explicit word review also allows future prompts.
    assert.match(c.innerHTML, /Review/);
    await submit('answer', { answer: 'hello' }); await click('grade-correct');
    const after = await store.loadLearningWithVersion();
    assert.equal(after.state.v2Learning.profiles.cn.schedules[key].stage, 2);
    assert.deepEqual(await store.getNotebook(), []);
    assert.equal(after.state.v2Learning.profiles.cn.schedules[readingKey].stage, 1);
    assert.equal(Object.keys(after.state.v2Learning.profiles.cn.schedules).length, 2);
  } finally { cleanup?.(); store.close(); }
});

test('skip leaves no progress; learn adds a word to its own review list', async () => {
  const store = createStorage();
  const c = new Container();
  const api = { ...store, language: () => 'jp', escape: String, getEntries: async () => [
    { id: 51, word: '猫', furigana: 'ねこ', meaning: 'cat', jlpt: 5 },
    { id: 52, word: '犬', furigana: 'いぬ', meaning: 'dog', jlpt: 5 }
  ] };
  const click = async action => { const e = new Event('click'); Object.defineProperty(e, 'target', { value: { closest: () => ({ dataset: { action } }) } }); c.dispatchEvent(e); await tick(); };
  const submit = async () => { const e = new Event('submit', { cancelable: true }); Object.defineProperty(e, 'target', { value: { dataset: { form: 'onboard' }, level: '5' } }); c.dispatchEvent(e); await tick(); };
  let cleanup;
  try {
    cleanup = await mountLearn(c, api); await submit(); await click('start-words');
    assert.match(c.innerHTML, /猫/); await click('next'); assert.match(c.innerHTML, /犬/);
    await click('learn-next'); assert.match(c.innerHTML, /Session complete/);
    const state = (await store.loadLearning()).v2Learning.profiles.jp;
    assert.equal(Object.keys(state.schedules).length, 2);
    assert.ok(Object.values(state.schedules).every(s => s.id === '52' && s.due <= Date.now() && s.lastReviewed === null));
    assert.deepEqual(await store.getNotebook(), []);
    cleanup(); cleanup = await mountLearn(c, api); await click('study-notebook');
    assert.match(c.innerHTML, /犬/); assert.doesNotMatch(c.innerHTML, /猫/); assert.match(c.innerHTML, /Ready for review/);
    await click('review-word-due'); assert.match(c.innerHTML, /Review/);
  } finally { cleanup?.(); store.close(); }
});

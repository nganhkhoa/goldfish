import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile('static/v2/learn.js', 'utf8');
const { mountLearn } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
class Container extends EventTarget {
  constructor() { super(); this.innerHTML = ''; this.textContent = ''; }
  contains() { return true; }
}
globalThis.FormData = class { constructor(form) { this.form = form; } get(key) { return this.form[key]; } };
const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
async function setup(lang, entry, schedules = {}) {
  const container = new Container();
  const cleanup = await mountLearn(container, {
    language: () => lang, escape, getEntries: async () => [entry],
    loadLearning: async () => ({ v2Learning: { version: 1, profiles: { [lang]: { level: lang === 'jp' ? 5 : 1, schedules } } } }),
    saveLearning: async () => {}, save: async () => {}
  });
  async function click(action) {
    const event = new Event('click');
    Object.defineProperty(event, 'target', { value: { closest: () => ({ dataset: { action } }) } });
    container.dispatchEvent(event); await tick();
  }
  async function answer(value) {
    const event = new Event('submit', { cancelable: true });
    Object.defineProperty(event, 'target', { value: { dataset: { form: 'answer' }, answer: value } });
    container.dispatchEvent(event); await tick();
  }
  return { container, cleanup, click, answer };
}

for (const [lang, entry, word, reading] of [
  ['cn', { id: 1, simplified: '你好', pinyin: 'ni3 hao3', meaning: 'hello', hsk: 1 }, '你好', 'ni3 hao3'],
  ['jp', { id: 2, word: '食べる', furigana: 'たべる', meaning: 'eat', jlpt: 5 }, '食べる', 'たべる']
]) {
  test(`${lang}: whole-word reading on lesson and meaning review, hidden until reading feedback`, async () => {
    const { container: c, cleanup, click, answer } = await setup(lang, entry);
    const ruby = `<ruby>${word}<rt>${reading}</rt></ruby>`;
    await click('start-words'); assert.ok(c.innerHTML.includes(ruby));
    await click('learn-next'); assert.match(c.innerHTML, /Session complete/);
    await click('home'); assert.match(c.innerHTML, /2 prompts due/);
    await click('start-reviews'); assert.match(c.innerHTML, /Review/); assert.ok(c.innerHTML.includes(ruby));
    await click('reveal-card'); assert.match(c.innerHTML, /How well/); await click('rate-good');
    assert.doesNotMatch(c.innerHTML, /data-form="answer"/);
    assert.ok(!c.innerHTML.includes(ruby));
    assert.ok(!c.innerHTML.includes(`<rt>${reading}</rt>`));
    await click('reveal-card'); assert.ok(c.innerHTML.includes(ruby)); assert.match(c.innerHTML, /How well/);
    cleanup();
  });
  test(`${lang}: reviews hide reading answers but show reading for meaning`, async () => {
    const key = JSON.stringify(['word', String(entry.id), 'reading']);
    const { container: c, cleanup, click, answer } = await setup(lang, entry, { [key]: { id: entry.id, kind: 'word', prompt: 'reading', due: 0 } });
    await click('start-reviews'); assert.doesNotMatch(c.innerHTML, /<ruby>/);
    await click('reveal-card'); assert.ok(c.innerHTML.includes(`<ruby>${word}<rt>${reading}</rt></ruby>`)); cleanup();
    const meaningKey = JSON.stringify(['word', String(entry.id), 'meaning']);
    const second = await setup(lang, entry, { [meaningKey]: { id: entry.id, kind: 'word', prompt: 'meaning', due: 0 } });
    await second.click('start-reviews'); assert.ok(second.container.innerHTML.includes(`<ruby>${word}<rt>${reading}</rt></ruby>`)); second.cleanup();
  });
}

test('missing reading and Korean do not generate ruby', async () => {
  for (const [lang, entry, message] of [
    ['cn', { id: 1, simplified: '字', meaning: 'character', hsk: 1 }, 'Reading unavailable'],
    ['ko', { id: 2, word: '사람', meaning: 'person', topik: 1 }, 'Pronunciation unavailable']
  ]) {
    const { container: c, cleanup, click, answer } = await setup(lang, entry);
    await click('start-words'); assert.doesNotMatch(c.innerHTML, /<ruby>/); assert.ok(c.innerHTML.includes(message));
    await click('learn-next'); assert.match(c.innerHTML, /Session complete/);
    await click('home'); assert.match(c.innerHTML, /1 prompt due/);
    await click('start-reviews'); assert.match(c.innerHTML, /Meaning \(English\)/); assert.doesNotMatch(c.innerHTML, /<ruby>/);
    await click('reveal-card'); assert.match(c.innerHTML, /How well/); assert.doesNotMatch(c.innerHTML, /<ruby>/); cleanup();
  }
});

test('word and reading are escaped inside ruby', async () => {
  const { container: c, cleanup, click } = await setup('cn', { id: 1, simplified: '<字>', pinyin: '<reading>', meaning: 'character', hsk: 1 });
  await click('start-words'); assert.ok(c.innerHTML.includes('<ruby>&lt;字&gt;<rt>&lt;reading&gt;</rt></ruby>')); cleanup();
});

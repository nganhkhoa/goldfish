import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../../static/v2/sentence-translation.js', import.meta.url), 'utf8');
const { translateSentence } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const original = globalThis.Translator;
after(() => { if (original === undefined) delete globalThis.Translator; else globalThis.Translator = original; });
const languages = { sourceLanguage: 'ja', targetLanguage: 'en' };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

test('validates input and handles missing API and model states without creating', async () => {
  delete globalThis.Translator;
  await assert.rejects(translateSentence(1, languages), TypeError);
  await assert.rejects(translateSentence('a', {}), TypeError);
  assert.deepEqual(await translateSentence('a', languages), { status: 'unavailable' });
  let creates = 0;
  for (const [state, expected] of [['unavailable', 'unavailable'], ['downloadable', 'download-required'], ['downloading', 'download-required'], ['unknown', 'unavailable']]) {
    globalThis.Translator = { availability: async opts => { assert.deepEqual(opts, languages); return state; }, create() { creates++; } };
    assert.deepEqual(await translateSentence('private', languages), { status: expected });
  }
  assert.equal(creates, 0);
});

test('translates locally, isolates concurrent requests and destroys each instance', async () => {
  const wait = deferred(); const destroyed = []; let count = 0;
  globalThis.Translator = {
    availability: async () => 'available',
    async create(options) {
      assert.equal(options.sourceLanguage, 'ja'); assert.equal(options.targetLanguage, 'en');
      assert.ok(options.signal); assert.equal(typeof options.monitor, 'function');
      const id = ++count;
      return { async translate(text, opts) { assert.ok(opts.signal); if (id === 1) await wait.promise; return `${id}:${text}`; }, destroy() { destroyed.push(id); } };
    }
  };
  const first = translateSentence('first', languages);
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(await translateSentence('second', languages), { status: 'ok', text: '2:second' });
  wait.resolve(); assert.deepEqual(await first, { status: 'ok', text: '1:first' });
  assert.deepEqual(destroyed.sort(), [1, 2]);
});

test('cancellation suppresses stale results and destroys a late-created instance', async () => {
  const wait = deferred(); let destroyed = 0, translated = 0;
  globalThis.Translator = { availability: async () => 'available', create: async () => { await wait.promise; return { translate() { translated++; }, destroy() { destroyed++; } }; } };
  const controller = new AbortController();
  const result = translateSentence('private', { ...languages, signal: controller.signal });
  await new Promise(r => setTimeout(r, 0)); controller.abort(); wait.resolve();
  assert.deepEqual(await result, { status: 'cancelled' }); assert.equal(translated, 0); assert.equal(destroyed, 1);
  const pending = deferred();
  globalThis.Translator.create = async () => ({ translate: () => pending.promise, destroy() { destroyed++; } });
  const c = new AbortController(); const late = translateSentence('old', { ...languages, signal: c.signal });
  await new Promise(r => setTimeout(r, 0)); c.abort(); pending.resolve('stale');
  assert.deepEqual(await late, { status: 'cancelled' }); assert.equal(destroyed, 2);
});

test('aborts unexpected download and hides failures; destroys on failure', async () => {
  let destroyed = 0, translated = 0;
  globalThis.Translator = { availability: async () => 'available', async create(opts) {
    const monitor = new EventTarget(); opts.monitor(monitor); monitor.dispatchEvent(new Event('downloadprogress'));
    assert.equal(opts.signal.aborted, true);
    return { translate() { translated++; }, destroy() { destroyed++; } };
  } };
  assert.deepEqual(await translateSentence('private', languages), { status: 'download-required' });
  assert.equal(translated, 0); assert.equal(destroyed, 1);
  globalThis.Translator.create = async () => ({ translate() { throw Error('private text'); }, destroy() { destroyed++; } });
  assert.deepEqual(await translateSentence('private', languages), { status: 'error' }); assert.equal(destroyed, 2);
  globalThis.Translator.availability = async () => { throw Error('private text'); };
  assert.deepEqual(await translateSentence('private', languages), { status: 'error' });
});

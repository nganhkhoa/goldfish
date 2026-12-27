import 'fake-indexeddb/auto';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const source = await readFile(new URL('../../static/v2/storage.js', import.meta.url), 'utf8');
const { createStorage } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
globalThis.location = { href: 'https://example.test/v2/' };
globalThis.localStorage = { setItem() {}, getItem() { return null; } };
let body = [], status = 200, calls = [];
globalThis.fetch = async (url, options) => {
  calls.push([String(url), options]);
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(gzipSync(Buffer.from(text)), { status });
};
const legacy = { id: '素性', word: '素性', furigana: 'すじょう', meaning: 'origin', extra: 'keep' };
const entries = [
  { id: 'jmdict:1', word: '素性', furigana: 'すじょう', meaning: 'origin' },
  { id: 'jmdict:2', word: '素性', furigana: 'そせい', meaning: 'origin' },
  { id: 'jmdict:3', word: '素性', furigana: 'すじょう', meaning: 'nature' },
  { id: 'jmdict:4', word: '猫', furigana: 'ねこ', meaning: 'cat' },
  { id: 'jmdict:5', word: '猫', furigana: 'ねこ', meaning: 'cat' },
  { id: 'jmdict:6', word: '素性', furigana: 'すじょう', meaning: 'origin' },
];
const req = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const done = tx => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
async function seed(records) {
  const db = await req(indexedDB.open('Dictionary'));
  const tx = db.transaction('jp', 'readwrite'), finished = done(tx);
  for (const record of records) tx.objectStore('jp').add(record);
  await finished; db.close();
}

// Existing records, notebook and learning references are preserved, including
// an existing new-style ID whose content differs from the downloaded content.
globalThis.indexedDB = new IDBFactory();
const a = createStorage(), b = createStorage();
await a.dictionaryStatus();
const collision = { id: 'jmdict:3', word: 'custom', furigana: '', meaning: 'preserve' };
await seed([legacy, collision]);
await a.save('jp', legacy.id);
await a.saveLearning({ profiles: { jp: { '素性': { seen: 5 } } } });
const notebook = await a.getNotebook(), learning = await a.loadLearning();
body = entries;
const [one, two] = await Promise.all([a.updateJapaneseDictionary(), b.updateJapaneseDictionary()]);
assert.equal(one.added + two.added, 4);
assert.deepEqual([one.added, two.added].sort((x,y) => x-y), [0,4]);
assert.equal(calls[0][0], 'https://example.test/goldfish/jp.json.gz');
let actual = await a.getEntries('jp');
assert.equal(actual.length, 6);
assert.ok(actual.some(x => x.id === 'jmdict:6'));
assert.deepEqual(actual.find(x => x.id === legacy.id), legacy);
assert.deepEqual(actual.find(x => x.id === collision.id), collision);
assert.ok(!actual.some(x => x.id === 'jmdict:1'));
assert.ok(actual.some(x => x.id === 'jmdict:2'));
assert.ok(actual.some(x => x.id === 'jmdict:4') && actual.some(x => x.id === 'jmdict:5'));
assert.deepEqual(await a.getNotebook(), notebook);
assert.deepEqual(await a.loadLearning(), learning);
assert.deepEqual(await a.updateJapaneseDictionary(), { added: 0, existingIds: 5, equivalent: 1, total: 6 });

// Reject malformed, empty, old-format and duplicate-ID downloads before writing.
for (const invalid of ['[{"id":"jmdict:7"},', [], [{ id: 'word', word: 'word', furigana: '', meaning: '' }], [entries[0], entries[0]], [{ ...entries[0], meaning: null }]]) {
  body = invalid;
  await assert.rejects(a.updateJapaneseDictionary(), e => e.code === 'INVALID_DICTIONARY');
  assert.deepEqual(await a.getEntries('jp'), actual);
}
status = 503; body = entries;
await assert.rejects(a.updateJapaneseDictionary(), e => e.code === 'DICTIONARY_FETCH');
status = 200;
assert.deepEqual(await a.getEntries('jp'), actual);

// A synchronous failure after an add was queued and an abort during the write
// both roll back every queued addition.
const originalAdd = IDBObjectStore.prototype.add;
body = [{ id:'jmdict:10', word:'一', furigana:'いち', meaning:'one' }, { id:'jmdict:11', word:'二', furigana:'に', meaning:'two' }];
let n = 0;
IDBObjectStore.prototype.add = function (...args) { if (++n === 2) throw new Error('simulated write failure'); return originalAdd.apply(this, args); };
try { await assert.rejects(a.updateJapaneseDictionary(), /simulated write failure/); }
finally { IDBObjectStore.prototype.add = originalAdd; }
assert.deepEqual(await a.getEntries('jp'), actual);
const controller = new AbortController(); n = 0;
IDBObjectStore.prototype.add = function (...args) { const result = originalAdd.apply(this, args); if (++n === 1) controller.abort(); return result; };
try { await assert.rejects(a.updateJapaneseDictionary({ signal: controller.signal }), e => e.code === 'ABORTED'); }
finally { IDBObjectStore.prototype.add = originalAdd; }
assert.deepEqual(await a.getEntries('jp'), actual);
assert.deepEqual(await a.getNotebook(), notebook);
assert.deepEqual(await a.loadLearning(), learning);
a.close(); b.close();
console.log('Japanese additive update tests passed');

// An old surface-ID entry built with an incompatible first reading is still
// an exact legacy match for the same JMdict entry, without a duplicate.
globalThis.indexedDB = new IDBFactory();
const restricted = createStorage(); await restricted.dictionaryStatus();
const oldRestricted = {id:'旧語',word:'旧語',furigana:'おつ',meaning:'old'};
await seed([oldRestricted]);
body = [{id:'jmdict:99',word:'旧語',furigana:'こう',sourceFurigana:'おつ',meaning:'old'}];
assert.deepEqual(await restricted.updateJapaneseDictionary(), {added:0,existingIds:0,equivalent:1,total:1});
assert.deepEqual(await restricted.getEntries('jp'), [oldRestricted]);
restricted.close();


// A record written by another connection while the download is in flight is
// observed inside the later write transaction, not overwritten or duplicated.
globalThis.indexedDB = new IDBFactory();
const d = createStorage(); await d.dictionaryStatus();
const normalFetch = globalThis.fetch;
let release, started;
const inFlight = new Promise(resolve => { started = resolve; });
const gate = new Promise(resolve => { release = resolve; });
body = [{ id:'jmdict:30', word:'海', furigana:'うみ', meaning:'sea' }];
globalThis.fetch = async (...args) => { started(); await gate; return normalFetch(...args); };
const update = d.updateJapaneseDictionary({ baseURL: 'https://example.test/assets/' });
await inFlight;
await seed([{ id:'海', word:'海', furigana:'うみ', meaning:'sea' }]);
release();
assert.deepEqual(await update, { added:0, existingIds:0, equivalent:1, total:1 });
assert.equal(calls.at(-1)[0], 'https://example.test/assets/jp.json.gz');
assert.deepEqual((await d.getEntries('jp')).map(x => x.id), ['海']);
globalThis.fetch = normalFetch; d.close();

// A true asynchronous IndexedDB constraint failure also aborts the whole update.
globalThis.indexedDB = new IDBFactory();
const open = indexedDB.open('Dictionary', 4);
open.onupgradeneeded = () => {
  const db = open.result;
  for (const name of ['cn', 'jp', 'ko', 'note']) db.createObjectStore(name, { keyPath: 'id', autoIncrement: true });
  open.transaction.objectStore('note').createIndex('language_word', ['language','word_id'], { unique: true });
  open.transaction.objectStore('jp').createIndex('unique_word', 'word', { unique: true });
};
const special = await req(open); special.close();
const c = createStorage();
body = [{ id:'jmdict:20', word:'同', furigana:'どう', meaning:'same' }, { id:'jmdict:21', word:'同', furigana:'おなじ', meaning:'same' }];
await assert.rejects(c.updateJapaneseDictionary());
assert.deepEqual(await c.getEntries('jp'), []);
c.close();

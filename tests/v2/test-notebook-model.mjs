import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

globalThis.crypto ||= webcrypto;
globalThis.localStorage = { setItem() {}, getItem() { return null; } };
const source = await readFile(new URL('../../static/v2/storage.js', import.meta.url), 'utf8');
const { createStorage } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const a = createStorage(), b = createStorage();
test('mixed-language notebooks keep typed IDs, memberships and skips independent', async () => {
  await a.save('jp', 41);
  const legacy = await a.getNotebook();
  await a.saveLearning({ v2Learning: { version: 1, profiles: { jp: { level: 5, schedules: { keep: { stage: 1 } } } } } });
  const [one, two] = await Promise.all([a.createNotebook('  First '), b.createNotebook('jp', 'Second')]);
  assert.equal(one.name, 'First');
  assert.equal(Object.hasOwn(one, 'language'), false);
  assert.notEqual(one.id, two.id);
  await Promise.all([a.addNotebookEntry(one.id, 'ja', 41), b.addNotebookEntry(two.id, 'jp', 41)]);
  await Promise.all([a.addNotebookEntry(one.id, 'cn', 41), b.addNotebookEntry(one.id, 'ko', 41)]);
  assert.equal(await a.addNotebookEntry(one.id, 'jp', 41), false);
  await a.addNotebookEntry(one.id, 'jp', '41'); // IDs retain their IndexedDB type.
  await a.setNotebookEntrySkipped(one.id, 'ja', 41, true);
  const notebooks = await b.getCustomNotebooks();
  assert.equal(notebooks.length, 2);
  assert.deepEqual(await b.getCustomNotebooks('cn'), notebooks);
  assert.deepEqual(await b.getCustomNotebooks('kr'), notebooks);
  const entries = notebooks.find(n => n.id === one.id).entries;
  assert.equal(entries.length, 4);
  assert.deepEqual(entries.find(e => e.language === 'jp' && e.wordId === 41), { language: 'jp', wordId: 41, skipped: true });
  assert.deepEqual(entries.find(e => e.language === 'jp' && e.wordId === '41'), { language: 'jp', wordId: '41', skipped: false });
  assert.deepEqual(entries.find(e => e.language === 'cn'), { language: 'cn', wordId: 41, skipped: false });
  assert.deepEqual(entries.find(e => e.language === 'ko'), { language: 'ko', wordId: 41, skipped: false });
  assert.deepEqual(notebooks.find(n => n.id === two.id).entries, [{ language: 'jp', wordId: 41, skipped: false }]);
  await b.renameNotebook(two.id, 'Renamed');
  assert.equal(await a.removeNotebookEntry(one.id, 'ko', 41), true);
  assert.equal((await a.getCustomNotebooks())[0].entries.length, 3);
  await a.deleteNotebook(one.id);
  assert.equal((await a.getCustomNotebooks())[0].name, 'Renamed');
  assert.deepEqual(await a.getNotebook(), legacy);
  assert.equal((await a.loadLearning()).v2Learning.profiles.jp.schedules.keep.stage, 1);
  await assert.rejects(a.setNotebookEntrySkipped(two.id, 'cn', 41, true), e => e.code === 'NOTEBOOK_ENTRY_NOT_FOUND');
  await assert.rejects(a.addNotebookEntry(two.id, 'xx', 41), e => e.code === 'INVALID_LANGUAGE');
  await assert.rejects(a.createNotebook('  '), e => e.code === 'INVALID_NOTEBOOK_NAME');
});

test('version 1 data migrates losslessly on write, with read-only and failed writes leaving original intact', async () => {
  const state = await a.loadLearning();
  state.v2Notebooks = { version: 1, notebooks: [
    { id: 'old-jp', language: 'jp', name: 'Old', entries: [{ wordId: 7, skipped: true }, { wordId: '7', skipped: false }] },
    { id: 'old-cn', language: 'cn', name: 'Other', entries: [{ wordId: 7, skipped: false }] }
  ], levelSkips: [{ language: 'jp', level: 5, entries: [{ wordId: 7, skipped: true }] }] };
  await a.saveLearning(state);
  const initial = await a.loadLearningWithVersion();
  const migrated = await a.getCustomNotebooks();
  assert.deepEqual(migrated[0].entries, [{ wordId: 7, skipped: true, language: 'jp' }, { wordId: '7', skipped: false, language: 'jp' }]);
  assert.equal(Object.hasOwn(migrated[0], 'language'), false);
  assert.deepEqual(await a.loadLearningWithVersion(), initial);
  await assert.rejects(a.addNotebookEntry('missing', 'ko', 7), e => e.code === 'NOTEBOOK_NOT_FOUND');
  assert.deepEqual(await a.loadLearningWithVersion(), initial);
  await b.addNotebookEntry('old-jp', 'ko', 7);
  const upgraded = await a.loadLearningWithVersion();
  assert.equal(upgraded.state.v2Notebooks.version, 2);
  assert.equal(upgraded.generation, initial.generation + 1);
  assert.deepEqual(upgraded.state.v2Notebooks.levelSkips, initial.state.v2Notebooks.levelSkips);
  assert.deepEqual(upgraded.state.v2Learning, initial.state.v2Learning);
  assert.deepEqual((await a.getCustomNotebooks())[0].entries[2], { language: 'ko', wordId: 7, skipped: false });
});

test('level notebooks derive deterministic sets and keep per-level skips without changing legacy learning', async () => {
  // Populate dictionary directly to exercise generated level collections.
  const db = await new Promise((resolve, reject) => { const r = indexedDB.open('Dictionary'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  await new Promise((resolve, reject) => {
    const tx = db.transaction('jp', 'readwrite');
    for (const item of [{ id: 'a', word: '猫', jlpt: 5 }, { id: 'b', word: '犬', jlpt: 5 }, { id: 'c', word: '鳥', jlpt: 4 }, { id: 'd', word: '無', jlpt: 0 }]) tx.objectStore('jp').put(item);
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
  });
  db.close();
  const original = (await a.loadLearning()).v2Learning;
  await a.setLevelEntrySkipped('ja', 5, 'a', true);
  const level = await b.getLevelNotebook('jp', 5, { setSize: 1 });
  assert.equal(level.total, 2);
  assert.deepEqual(level.sets, [{ number: 1, entries: [{ wordId: 'a', skipped: true }] }, { number: 2, entries: [{ wordId: 'b', skipped: false }] }]);
  assert.equal((await a.getLevelNotebook('jp', 4)).total, 1);
  assert.equal((await a.getLevelNotebook('jp', 5, { corrections: { japaneseLevelWordOverrides: { 犬: 4 } } })).total, 2); // N5 takes precedence.
  assert.equal(await a.setLevelEntrySkipped('jp', 5, 'a', false), true);
  assert.equal((await a.getLevelNotebook('jp', 5)).sets[0].entries[0].skipped, false);
  assert.deepEqual((await a.loadLearning()).v2Learning, original);
  await assert.rejects(a.getLevelNotebook('jp', 0), e => e.code === 'INVALID_LEVEL');
  await assert.rejects(a.getLevelNotebook('jp', 5, { setSize: 0 }), e => e.code === 'INVALID_SET_SIZE');
});

test('Japanese level notebooks use exact displayed-reading evidence without modifying installed records', async () => {
  const src = await readFile(new URL('../../static/v2/jlpt-overrides.js', import.meta.url), 'utf8');
  const corrections = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
  const items = [
    {id:'jmdict:1584920',meaning:corrections.japaneseEntryReadingOverrides['jmdict:1584920'][4],word:'予言',furigana:'よげん',jlpt:1},
    {id:'jmdict:2826481',meaning:corrections.japaneseEntryReadingOverrides['jmdict:2826481'][4],word:'予言',furigana:'かねごと',jlpt:1},
    {id:'legacy-kane',word:'予言',furigana:'かねごと',jlpt:1},
    {id:'legacy-yogen',word:'予言',furigana:'よげん',jlpt:0},
    {id:'unknown-reading',word:'予言',furigana:'',jlpt:1},
    {id:'unrelated',word:'別語',furigana:'よげん',jlpt:1},
    {id:'jmdict:1217070',meaning:corrections.japaneseEntryReadingOverrides['jmdict:1217070'][4],word:'玩具',furigana:'おもちゃ',jlpt:1},
    {id:'jmdict:2863107',meaning:corrections.japaneseEntryReadingOverrides['jmdict:2863107'][4],word:'玩具',furigana:'がんぐ',jlpt:1},
    {id:'jmdict:1527110',meaning:corrections.japaneseEntryReadingOverrides['jmdict:1527110'][4],word:'未だ',furigana:'まだ',jlpt:1},
    {id:'legacy-megane',word:'眼鏡',furigana:'メガネ',jlpt:1},
    {id:'legacy-hankaku',word:'眼鏡',furigana:'ﾒｶﾞﾈ',jlpt:1},
    {id:'legacy-gankyo',word:'眼鏡',furigana:'がんきょう',jlpt:5},
    {id:'jmdict:1154860',meaning:corrections.japaneseEntryReadingOverrides['jmdict:1154860'][4],word:'案内',furigana:'あんない',jlpt:0},
    {id:'legacy-annai',word:'案内',furigana:'あんない',jlpt:1},
    {id:'custom-annai',word:'案内',furigana:'あんない',jlpt:0},
    {id:'jmdict:not-in-overlay',word:'特別な語',furigana:'とくべつ',alternatives:['べつ'],jlpt:3}
  ];
  const db = await new Promise((resolve, reject) => {const r=indexedDB.open('Dictionary');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  await new Promise((resolve,reject)=>{const tx=db.transaction('jp','readwrite');for(const e of items)tx.objectStore('jp').put(e);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
  db.close();
  const before = structuredClone(await a.getEntries('jp'));
  const profileBefore = structuredClone(await a.loadLearning());
  const result = await a.getLevelNotebook('jp',1,{corrections});
  const ids = result.sets.flatMap(s=>s.entries.map(e=>e.wordId));
  for (const id of ['jmdict:1584920','legacy-yogen','unknown-reading','unrelated']) assert.ok(ids.includes(id), id);
  for (const id of ['jmdict:2826481','legacy-kane']) assert.ok(!ids.includes(id), id);
  assert.ok(ids.includes('jmdict:2863107'));
  assert.ok(!ids.includes('jmdict:1217070'));
  assert.ok(!ids.includes('jmdict:1527110'));
  const n3 = (await a.getLevelNotebook('jp',3,{corrections})).sets.flatMap(s=>s.entries.map(e=>e.wordId));
  assert.ok(n3.includes('jmdict:not-in-overlay'));
  const n4 = (await a.getLevelNotebook('jp',4,{corrections})).sets.flatMap(s=>s.entries.map(e=>e.wordId));
  const n5 = (await a.getLevelNotebook('jp',5,{corrections})).sets.flatMap(s=>s.entries.map(e=>e.wordId));
  assert.ok(n4.includes('jmdict:1217070'));
  assert.ok(n4.includes('jmdict:1154860'));
  assert.ok(!n4.includes('legacy-annai'));
  assert.ok(!n4.includes('custom-annai'));
  assert.ok(ids.includes('legacy-annai'));
  assert.ok(!n5.includes('legacy-gankyo'));
  assert.ok(n5.includes('legacy-megane'));
  assert.ok(n5.includes('legacy-hankaku'));
  assert.ok(n5.includes('jmdict:1527110'));
  assert.deepEqual(await a.getEntries('jp'), before);
  assert.deepEqual(await a.loadLearning(), profileBefore);
});

test('notebook mutations advance learning generation and fail closed on future schemas', async () => {
  const before = await a.loadLearningWithVersion();
  await b.createNotebook('Words');
  await assert.rejects(a.saveLearning(before.state, before.generation), e => e.code === 'LEARNING_CONFLICT');
  const state = await a.loadLearning();
  state.v2Notebooks.version = 3;
  await a.saveLearning(state);
  const unchanged = await a.loadLearningWithVersion();
  await assert.rejects(a.createNotebook('No'), e => e.code === 'INVALID_NOTEBOOK_DATA');
  assert.deepEqual(await a.loadLearningWithVersion(), unchanged);
  a.close(); b.close();
});

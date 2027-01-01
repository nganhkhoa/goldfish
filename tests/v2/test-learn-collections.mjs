import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import 'fake-indexeddb/auto';
const load = async p => import('data:text/javascript;base64,' + Buffer.from(await readFile(p)).toString('base64'));
const { mountLearn } = await load('static/v2/learn.js');
const { createStorage } = await load('static/v2/storage.js');
globalThis.FormData = class { constructor(form) { this.form = form; } get(k) { return this.form[k]; } };
class Container extends EventTarget { constructor() { super(); this.innerHTML = ''; this.textContent = ''; } contains() { return true; } }
const tick = () => new Promise(r => setTimeout(r, 15));
function events(c) {
  return {
    click: async action => { const e = new Event('click'); Object.defineProperty(e, 'target', { value: { closest: () => ({ dataset: { action } }) } }); c.dispatchEvent(e); await tick(); },
    select: async notebook => { const e = new Event('submit', {cancelable:true}); Object.defineProperty(e, 'target', {value:{dataset:{form:'notebook-session'},notebook}}); c.dispatchEvent(e); await tick(); }
  };
}
const entries = [{id:1,simplified:'猫',pinyin:'mao1',meaning:'cat',hsk:1},{id:2,simplified:'狗',pinyin:'gou3',meaning:'dog',hsk:1}];
const apiFor = store => ({...store,language:()=> 'cn',escape:s=>String(s).replaceAll('<','&lt;').replaceAll('"','&quot;'),getEntries:async()=>entries});

test('custom notebook flashcards rate and skip with shared generation, scoped persistence, and no typing test', async () => {
  const store = createStorage();
  const one = await store.createNotebook('<First>');
  const two = await store.createNotebook('Second');
  for (const n of [one,two]) for (const e of entries) await store.addNotebookEntry(n.id,'cn',e.id);
  const c = new Container(), {click,select} = events(c);
  let cleanup = await mountLearn(c,apiFor(store));
  try {
    assert.match(c.innerHTML,/&lt;First>/); await select('custom:0');
    assert.match(c.innerHTML,/猫/); assert.doesNotMatch(c.innerHTML,/cat|mao1|data-form="answer"/);
    await click('rate-good'); assert.match(c.innerHTML,/猫/, 'cannot rate before reveal');
    await click('reveal-card'); assert.match(c.innerHTML,/cat/); assert.match(c.innerHTML,/mao1/);
    await click('rate-easy'); assert.match(c.innerHTML,/狗/);
    const rated = await store.loadLearning();
    const cardKey = JSON.stringify(['word',1,'flashcard']);
    assert.equal(rated.v2Learning.profiles.cn.schedules[cardKey].stage,2);
    await click('skip-card'); assert.match(c.innerHTML,/Session complete/);
    let books = await store.getCustomNotebooks();
    assert.equal(books.find(x=>x.id===one.id).entries[1].skipped,true);
    assert.equal(books.find(x=>x.id===two.id).entries[1].skipped,false);
    assert.equal(Object.keys((await store.loadLearning()).v2Learning.profiles.cn.schedules).length,1);
    await click('home'); await select('custom:0'); assert.match(c.innerHTML,/猫/); assert.doesNotMatch(c.innerHTML,/狗/);
    // Another rating after a notebook mutation uses the newly loaded generation.
    await click('reveal-card'); await click('rate-good'); assert.equal(cleanup.canNavigate(),true);
    assert.equal((await store.loadLearning()).v2Learning.profiles.cn.schedules[cardKey].stage,3);
    cleanup(); cleanup = await mountLearn(c,apiFor(store)); await select('custom:0'); await click('reveal-card'); await click('rate-again'); assert.match(c.innerHTML,/Session complete/);
    assert.equal((await store.loadLearning()).v2Learning.profiles.cn.schedules[cardKey].stage,0);
    await click('home'); await select('custom:1'); assert.match(c.innerHTML,/猫/); await click('reveal-card'); await click('rate-good'); assert.match(c.innerHTML,/狗/);
  } finally { cleanup(); store.close(); }
});

test('level notebook selection uses level API and skips are level-scoped', async () => {
  const store = createStorage();
  await store.getEntries('cn');
  const db = await new Promise((resolve,reject)=>{const r=indexedDB.open('Dictionary');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  await new Promise((resolve,reject)=>{const tx=db.transaction('cn','readwrite'); for(const e of entries) tx.objectStore('cn').put(e); tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);}); db.close();
  const c = new Container(), {click,select} = events(c), cleanup = await mountLearn(c,apiFor(store));
  try {
    await select('level:1'); assert.match(c.innerHTML,/猫/); await click('skip-card'); assert.match(c.innerHTML,/狗/);
    assert.equal((await store.getLevelNotebook('cn',1)).sets[0].entries.find(x=>x.wordId===1).skipped,true);
    assert.equal((await store.getLevelNotebook('cn',2)).total,0);
    await click('reveal-card'); await click('rate-good'); assert.match(c.innerHTML,/Session complete/);
    assert.equal(cleanup.canNavigate(),true);
    await click('home'); await select('level:1'); assert.match(c.innerHTML,/狗/); assert.doesNotMatch(c.innerHTML,/猫/);
  } finally {cleanup();store.close();}
});

test('multilingual notebook sessions filter by active language and skip only that language, even with colliding IDs', async () => {
  const store = createStorage(), book = await store.createNotebook('Mixed');
  // Put foreign entries first, including IDs also present in the Chinese dictionary.
  await store.addNotebookEntry(book.id, 'jp', 1);
  await store.addNotebookEntry(book.id, 'jp', 2);
  await store.addNotebookEntry(book.id, 'ko', 2);
  await store.addNotebookEntry(book.id, 'cn', 1);
  const selection = `custom:${(await store.getCustomNotebooks()).findIndex(n => n.id === book.id)}`;
  const cnBefore = structuredClone((await store.loadLearning()).v2Learning?.profiles.cn?.schedules || {});
  const c = new Container(), {click, select} = events(c);
  let cleanup = await mountLearn(c, apiFor(store));
  try {
    assert.match(c.innerHTML, /current language/);
    await select(selection); assert.match(c.innerHTML, /猫/);
    assert.match(c.innerHTML, /1 \/ 1/, 'foreign-language members must not enter the Chinese queue');
    await click('skip-card'); assert.match(c.innerHTML, /Session complete/);
    let saved = (await store.getCustomNotebooks()).find(n => n.id === book.id);
    const skipped = (lang, id) => saved.entries.find(e => e.language === lang && e.wordId === id).skipped;
    assert.equal(skipped('cn', 1), true);
    assert.equal(skipped('jp', 1), false);
    assert.equal(skipped('jp', 2), false);
    assert.equal(skipped('ko', 2), false);
    cleanup();
    const jp = { ...apiFor(store), language: () => 'jp', getEntries: async () => [
      { id: 1, word: '猫', furigana: 'ねこ', meaning: 'cat', jlpt: 5 },
      { id: 2, word: '犬', furigana: 'いぬ', meaning: 'dog', jlpt: 5 }
    ] };
    cleanup = await mountLearn(c, jp); await select(selection);
    assert.match(c.innerHTML, /1 \/ 2/); assert.match(c.innerHTML, /猫/);
    await click('skip-card'); assert.match(c.innerHTML, /犬/);
    await click('reveal-card'); await click('rate-good'); assert.match(c.innerHTML, /Session complete/);
    saved = (await store.getCustomNotebooks()).find(n => n.id === book.id);
    assert.equal(skipped('cn', 1), true);
    assert.equal(skipped('jp', 1), true);
    assert.equal(skipped('jp', 2), false);
    assert.equal(skipped('ko', 2), false);
    const state = await store.loadLearning();
    assert.equal(state.v2Learning.profiles.jp.schedules[JSON.stringify(['word', 2, 'flashcard'])].stage, 1);
    assert.deepEqual(state.v2Learning.profiles.cn?.schedules || {}, cnBefore);
    cleanup(); cleanup = await mountLearn(c, apiFor(store));
    await select(selection); assert.match(c.innerHTML, /No available, unskipped dictionary entries/);
  } finally { cleanup(); store.close(); }
});

test('Korean selectors use TOPIK I/II and retain the source-tag qualification', async () => {
  const c = new Container();
  const cleanup = await mountLearn(c, {
    language: () => 'ko', escape: s => String(s), getEntries: async () => [],
    loadLearning: async () => ({}), saveLearning: async () => {},
    getCustomNotebooks: async () => [], getLevelNotebook: async () => ({ sets: [] }),
    setNotebookEntrySkipped: async () => {}, setLevelEntrySkipped: async () => {}
  });
  try {
    assert.match(c.innerHTML, /value="1" selected>TOPIK I</);
    assert.match(c.innerHTML, /value="2">TOPIK II</);
    assert.match(c.innerHTML, /value="level:1">TOPIK I · level notebook/);
    assert.match(c.innerHTML, /value="level:2">TOPIK II · level notebook/);
    assert.match(c.innerHTML, /source A\/B word tags/);
    assert.doesNotMatch(c.innerHTML, /Source band/);
  } finally { cleanup(); }
});

test('level notebook flashcards include all storage presentation batches', async () => {
  const words = Array.from({ length: 21 }, (_, i) => ({ id: i + 1, simplified: `字${i + 1}`, pinyin: 'zi4', meaning: 'character', hsk: 1 }));
  const c = new Container(), { click, select } = events(c);
  const cleanup = await mountLearn(c, {
    language: () => 'cn', escape: s => String(s), getEntries: async () => words,
    loadLearning: async () => ({}), saveLearning: async () => {},
    getCustomNotebooks: async () => [], setNotebookEntrySkipped: async () => {}, setLevelEntrySkipped: async () => {},
    getLevelNotebook: async () => ({ sets: [
      { number: 1, entries: words.slice(0, 20).map(e => ({ wordId: e.id, skipped: false })) },
      { number: 2, entries: [{ wordId: 21, skipped: false }] }
    ] })
  });
  try {
    assert.match(c.innerHTML, /Level notebooks include all available words at that level/);
    await select('level:1'); assert.match(c.innerHTML, /1 \/ 21/);
    for (let i = 0; i < 20; i++) { await click('reveal-card'); await click('rate-good'); }
    assert.match(c.innerHTML, /字21/); assert.match(c.innerHTML, /21 \/ 21/);
  } finally { cleanup(); }
});

test('Chinese character notebook flashcards use character-scoped skips and existing schedules', async () => {
  const store = createStorage({hskCharacters: ['猫狗鱼', '', '', '', '', ''], hskReadings: {猫: ['mao1', 'mao2', 'mao3']}});
  await store.getEntries('cn');
  const db = await new Promise((resolve,reject)=>{const r=indexedDB.open('Dictionary');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  await new Promise((resolve,reject)=>{const tx=db.transaction('cn','readwrite'); for(const e of entries) tx.objectStore('cn').put(e); tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);}); db.close();
  const c = new Container(), {click,select} = events(c), cleanup = await mountLearn(c,apiFor(store));
  try {
    assert.match(c.innerHTML, /HSK 1 characters · Huamake/);
    const levelSkipBefore = (await store.getLevelNotebook('cn',1)).sets.flatMap(s=>s.entries).find(e=>e.wordId===1).skipped;
    await select('character:1'); assert.match(c.innerHTML, /猫/); assert.match(c.innerHTML, /1 \/ 2/);
    assert.doesNotMatch(c.innerHTML, /mao1|mao2/); await click('reveal-card'); assert.match(c.innerHTML, /mao1、mao2/); assert.doesNotMatch(c.innerHTML, /mao3/); assert.match(c.innerHTML, /cat/);
    await click('skip-card'); assert.match(c.innerHTML, /狗/);
    assert.equal((await store.getCharacterNotebook(1)).entries[0].skipped,true);
    assert.equal((await store.getLevelNotebook('cn',1)).sets.flatMap(s=>s.entries).find(e=>e.wordId===1).skipped,levelSkipBefore);
    const key = JSON.stringify(['word',2,'flashcard']);
    const previous = (await store.loadLearning()).v2Learning?.profiles.cn?.schedules[key]?.stage || 0;
    await click('reveal-card'); assert.match(c.innerHTML, /Pinyin unavailable/); assert.doesNotMatch(c.innerHTML, /gou3/); await click('rate-good'); assert.match(c.innerHTML,/Session complete/);
    assert.equal((await store.loadLearning()).v2Learning.profiles.cn.schedules[key].stage,Math.min(previous + 1, 5));
    await click('home'); await select('character:1'); assert.match(c.innerHTML,/狗/); assert.doesNotMatch(c.innerHTML,/猫/);
  } finally { cleanup(); store.close(); }
});

test('Jōyō notebook sessions use Japanese entries and character-specific skips', async () => {
  const store = createStorage({joyoKanji: '猫犬𠮟', joyoGrades: ['猫犬', '', '', '', '', ''], jlptKanji: ['', '', '', '', '猫犬'], kanjiOnyomi: {猫:['びょう','みょう','びゅう','discard']} });
  await store.getEntries('jp');
  const db = await new Promise((resolve,reject)=>{const r=indexedDB.open('Dictionary');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  const jp = [{id:91,word:'猫',furigana:'ねこ',meaning:'cat'},{id:92,word:'犬',furigana:'いぬ',meaning:'dog'}];
  await new Promise((resolve,reject)=>{const tx=db.transaction('jp','readwrite'); for(const e of jp) tx.objectStore('jp').put(e); tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);}); db.close();
  const c = new Container(), {click,select} = events(c);
  const cleanup = await mountLearn(c,{...apiFor(store),language:()=> 'jp',getEntries:async()=>jp});
  try {
    assert.match(c.innerHTML, /Grade 1 Jōyō kanji/);
    await select('joyo:1'); assert.match(c.innerHTML, /猫/); assert.match(c.innerHTML, /1 \/ 2/);
    assert.doesNotMatch(c.innerHTML, /ねこ|びょう/); await click('reveal-card'); assert.match(c.innerHTML, /びょう、みょう、びゅう/); assert.doesNotMatch(c.innerHTML, /ねこ|discard/);
    await click('skip-card'); assert.match(c.innerHTML, /犬/);
    assert.equal((await store.getJoyoNotebook()).entries[0].skipped,true);
    await click('reveal-card'); assert.match(c.innerHTML,/Onyomi unavailable/); assert.doesNotMatch(c.innerHTML,/いぬ/); await click('rate-good'); assert.match(c.innerHTML,/Session complete/);
    await click('home'); await select('joyo:1'); assert.match(c.innerHTML,/犬/); assert.doesNotMatch(c.innerHTML,/猫/);
    await click('home'); assert.match(c.innerHTML, /JLPT N5 kanji · unofficial/); await select('jlpt-kanji:5'); assert.match(c.innerHTML,/猫/); await click('reveal-card'); assert.match(c.innerHTML,/びょう/); assert.doesNotMatch(c.innerHTML,/ねこ/); await click('skip-card'); assert.match(c.innerHTML,/犬/); assert.equal((await store.getJlptKanjiNotebook(5)).entries[0].skipped,true);
    await store.setJoyoEntrySkipped('猫',false); assert.equal((await store.getJlptKanjiNotebook(5)).entries[0].skipped,true);
  } finally { cleanup(); store.close(); }
});

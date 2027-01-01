import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const load = async file => import('data:text/javascript;base64,' + Buffer.from(await readFile(file)).toString('base64'));
const { joyoKanji } = await load('static/v2/joyo-kanji-list.js');
const { createStorage } = await load('static/v2/storage.js');
const { kanjiOnyomi } = await load('static/v2/japanese-kanji-onyomi.js');

test('official source order, count, supplementary character and exact forms', () => {
  const chars = Array.from(joyoKanji);
  assert.equal(chars.length, 2136);
  assert.equal(new Set(chars).size, 2136);
  assert.equal(createHash('sha256').update(joyoKanji).digest('hex'), 'd126290b4cb37240b7f07e5df046018739950c73b0303299593f3d17bfed61c6');
  assert.ok(chars.every(c => /^\p{Script=Han}$/u.test(c)));
  assert.equal(chars.slice(0, 10).join(''), '亜哀挨愛曖悪握圧扱宛');
  assert.equal(chars.slice(-5).join(''), '脇惑枠湾腕');
  for (const c of '亀餌遡遜謎餅弁𠮟頰剝') assert.ok(chars.includes(c), c);
  for (const c of '勺銑脹錘匁') assert.ok(!chars.includes(c), c);
});

test('Japanese character resolution, isolation, persistence and malformed data', async () => {
  const store = createStorage({ joyoKanji: '猫犬𠮟', hskCharacters: ['猫', '', '', '', '', ''] });
  try {
    await store.getEntries('jp');
    const db = await new Promise((resolve,reject) => { const r=indexedDB.open('Dictionary'); r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error); });
    await new Promise((resolve,reject) => {
      const tx=db.transaction('jp','readwrite');
      for (const e of [{id:'z',word:'猫',meaning:'cat'}, {id:'a',word:'猫',meaning:'feline'}, {id:'b',word:'犬猫',meaning:'animals'}, {id:'c',word:'犬',meaning:''}, {id:'d',word:'叱',alternatives:['𠮟'],meaning:'scold'}]) tx.objectStore('jp').put(e);
      tx.oncomplete=resolve; tx.onerror=()=>reject(tx.error);
    }); db.close();
    let book = await store.getJoyoNotebook();
    assert.deepEqual(book.entries.map(m => [m.character,m.wordId,m.matches]), [['猫','a',2],['犬',undefined,0],['𠮟',undefined,0]]);
    assert.equal(book.available,1); assert.equal(book.total,3);
    const before = await store.loadLearningWithVersion();
    await store.setJoyoEntrySkipped('猫',true); await store.setJoyoEntrySkipped('𠮟',true);
    let state = await store.loadLearningWithVersion();
    assert.equal(state.generation,before.generation+2); assert.deepEqual(state.state.v2Notebooks.joyoSkips,['猫','𠮟']);
    assert.equal((await store.getCharacterNotebook(1)).entries[0].skipped,false);
    await store.setCharacterEntrySkipped(1,'猫',true);
    await store.setJoyoEntrySkipped('猫',false);
    assert.equal((await store.getCharacterNotebook(1)).entries[0].skipped,true);
    assert.equal((await store.getJoyoNotebook()).entries[0].skipped,false);
    state = await store.loadLearningWithVersion(); await store.setJoyoEntrySkipped('𠮟',true);
    assert.equal((await store.loadLearningWithVersion()).generation,state.generation);
    await assert.rejects(store.setJoyoEntrySkipped('犬猫',true),{code:'INVALID_CHARACTER'});
    await assert.rejects(store.setJoyoEntrySkipped('犬','yes'),{code:'INVALID_SKIP'});
    await store.saveLearning({v2Notebooks:{version:2,notebooks:[],levelSkips:[],joyoSkips:['猫','猫']}});
    await assert.rejects(store.getJoyoNotebook(),{code:'INVALID_NOTEBOOK_DATA'});
  } finally { store.close(); }
});

const { joyoGrades, jlptKanji } = await load('static/v2/japanese-kanji-groups.js');
test('grade allocation partitions the full Jōyō list and JLPT levels have stable sourced membership', () => {
  assert.deepEqual(joyoGrades.map(s => Array.from(s).length), [80,160,200,202,193,191]);
  assert.equal(createHash('sha256').update(joyoGrades.join('|')).digest('hex'), 'ddf97f9ed27eff0cbe8086a2538f17d61dbca8465e15bbbfe859d2f4fe48d85d');
  assert.equal(createHash('sha256').update(jlptKanji.join('|')).digest('hex'), '6038cc19a8b68dac41e506fb8fcf5db6080212b8079145671812e0724c43878d');
  const grades = Array.from(joyoGrades.join(''));
  assert.equal(new Set(grades).size, 1026);
  assert.ok(grades.every(c => Array.from(joyoKanji).includes(c)));
  assert.equal(Array.from(joyoKanji).filter(c => !grades.includes(c)).length, 1110);
  assert.ok(joyoGrades[3].includes('茨')); assert.ok(joyoGrades[3].includes('媛')); assert.ok(joyoGrades[0].includes('犬'));
  assert.deepEqual(jlptKanji.map(s => Array.from(s).length), [1232,367,367,166,79]);
  assert.equal(new Set(Array.from(jlptKanji.join(''))).size, 2211);
  assert.ok(jlptKanji[4].includes('日')); assert.ok(jlptKanji[0].includes('憂'));
  assert.ok(Array.from(jlptKanji.join('')).every(c => /^\p{Script=Han}$/u.test(c)));
});

test('grade grouping preserves old skips and JLPT skips are separate, validated and snapshot-safe', async () => {
  const store = createStorage({ joyoKanji: '猫犬𠮟', joyoGrades: ['犬', '猫', '', '', '', ''], jlptKanji: ['', '', '', '', '猫犬'] });
  try {
    await store.saveLearning({v2Notebooks:{version:2,notebooks:[],levelSkips:[],joyoSkips:['猫','𠮟']}});
    assert.deepEqual((await store.getJoyoNotebook(1)).entries.map(e => [e.character,e.skipped]), [['犬',false]]);
    assert.deepEqual((await store.getJoyoNotebook(2)).entries.map(e => [e.character,e.skipped]), [['猫',true]]);
    assert.deepEqual((await store.getJoyoNotebook(7)).entries.map(e => [e.character,e.skipped]), [['𠮟',true]]);
    assert.equal((await store.getJlptKanjiNotebook(5)).entries[0].skipped,false);
    await store.setJlptKanjiEntrySkipped(5,'猫',true);
    const snapshot = await store.loadLearning();
    assert.deepEqual(snapshot.v2Notebooks.joyoSkips,['猫','𠮟']);
    assert.deepEqual(snapshot.v2Notebooks.jlptKanjiSkips,['猫']);
    await store.setJoyoEntrySkipped('猫',false);
    assert.equal((await store.getJlptKanjiNotebook(5)).entries[0].skipped,true);
    await store.saveLearning(snapshot);
    assert.equal((await store.getJoyoNotebook(2)).entries[0].skipped,true);
    await assert.rejects(store.getJoyoNotebook(0),{code:'INVALID_LEVEL'});
    await assert.rejects(store.getJlptKanjiNotebook(6),{code:'INVALID_LEVEL'});
    await assert.rejects(store.setJlptKanjiEntrySkipped(4,'猫',true),{code:'INVALID_CHARACTER'});
    await store.saveLearning({v2Notebooks:{version:2,notebooks:[],levelSkips:[],jlptKanjiSkips:['猫','猫']}});
    await assert.rejects(store.getJlptKanjiNotebook(5),{code:'INVALID_NOTEBOOK_DATA'});
  } finally { store.close(); }
});


test('pinned kanji onyomi data includes distinct ordered readings and explicit missing readings', () => {
  assert.deepEqual(kanjiOnyomi['日'], ['にち', 'じつ']);
  assert.deepEqual(kanjiOnyomi['行'], ['こう', 'ぎょう', 'あん']);
  assert.deepEqual(kanjiOnyomi['猫'], ['びょう']);
  assert.equal(kanjiOnyomi['𠮟'], undefined);
  assert.ok(Object.values(kanjiOnyomi).every(a => a.length >= 1 && a.length <= 3 && new Set(a).size === a.length));
});

test('Japanese character readings are character-keyed and independent of dictionary match and caller mutation', async () => {
  const store = createStorage({joyoKanji: '猫𠮟', jlptKanji: ['', '', '', '', '猫'], kanjiOnyomi});
  try {
    await store.saveLearning({v2Notebooks:{version:2,notebooks:[],levelSkips:[],joyoSkips:[],jlptKanjiSkips:[]}});
    const joyo = await store.getJoyoNotebook();
    assert.deepEqual(joyo.entries.map(e => e.onyomi), [['びょう'], []]);
    joyo.entries[0].onyomi.push('altered');
    assert.deepEqual((await store.getJlptKanjiNotebook(5)).entries[0].onyomi, ['びょう']);
  } finally { store.close(); }
});

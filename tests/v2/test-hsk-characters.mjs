import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const load = async file => import('data:text/javascript;base64,' + Buffer.from(await readFile(file)).toString('base64'));
const { hskCharacters } = await load('static/v2/hsk-character-list.js');
const { createStorage } = await load('static/v2/storage.js');

test('source list preserves the six source groups and omits the non-Han placeholder', () => {
  assert.deepEqual(hskCharacters.map(x => Array.from(x).length), [178,171,274,452,636,924]);
  const chars = hskCharacters.flatMap(x => Array.from(x));
  assert.equal(new Set(chars).size, chars.length);
  assert.ok(chars.every(x => /^\p{Script=Han}$/u.test(x)));
  assert.equal(hskCharacters[0].slice(0, 3), '起果热');
});

test('character resolution and skips are stable, isolated, backed up and fail closed', async () => {
  const store = createStorage({ hskCharacters: ['起果猫', '狗', '', '', '', ''] });
  try {
    await store.getEntries('cn');
    const db = await new Promise((resolve,reject) => { const r=indexedDB.open('Dictionary'); r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error); });
    await new Promise((resolve,reject) => {
      const tx=db.transaction('cn','readwrite');
      for (const e of [{id:'z',simplified:'起',meaning:'stand'}, {id:'a',simplified:'起',meaning:'rise'}, {id:'b',simplified:'果子',meaning:'fruit'}, {id:'c',simplified:'猫',meaning:''}]) tx.objectStore('cn').put(e);
      tx.oncomplete=resolve; tx.onerror=()=>reject(tx.error);
    }); db.close();
    let book = await store.getCharacterNotebook(1);
    assert.deepEqual(book.entries.map(m => [m.character,m.wordId,m.matches]), [['起','a',2],['果',undefined,0],['猫',undefined,0]]);
    assert.equal(book.total,3); assert.equal(book.available,1);
    const before = await store.loadLearningWithVersion();
    await store.setCharacterEntrySkipped(1, '起', true);
    await store.setCharacterEntrySkipped(1, '果', true); // missing entry still has stable identity
    const state = await store.loadLearningWithVersion();
    assert.equal(state.generation,before.generation+2);
    assert.deepEqual(state.state.v2Notebooks.characterSkips,[{level:1,characters:['起','果']}]);
    assert.equal((await store.getCharacterNotebook(1)).entries[0].skipped,true);
    assert.equal((await store.getLevelNotebook('cn',1)).sets.flatMap(s=>s.entries).some(e=>e.skipped),false);
    await store.setCharacterEntrySkipped(1,'起',true);
    assert.equal((await store.loadLearningWithVersion()).generation,state.generation);
    await assert.rejects(store.setCharacterEntrySkipped(2,'起',true), {code:'INVALID_CHARACTER'});
    await assert.rejects(store.getCharacterNotebook(7), {code:'INVALID_LEVEL'});
    await store.setCharacterEntrySkipped(1,'起',false);
    assert.deepEqual((await store.loadLearning()).v2Notebooks.characterSkips,[{level:1,characters:['果']}]);
    await store.saveLearning({v2Notebooks:{version:2,notebooks:[],levelSkips:[],characterSkips:[{level:1,characters:['起','起']}]}});
    await assert.rejects(store.getCharacterNotebook(1), {code:'INVALID_NOTEBOOK_DATA'});
  } finally { store.close(); }
});

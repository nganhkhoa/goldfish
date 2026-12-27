import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
const load = async name => import('data:text/javascript;base64,' + Buffer.from(await readFile(`static/v2/${name}.js`)).toString('base64'));
const {presentJapaneseEntry} = await load('japanese-reading');
const {japaneseEntryReadingOverrides: overrides} = await load('jlpt-overrides');

test('installed JMdict readings are presented compatibly without changing records', () => {
  const item = {id:'jmdict:1003560', word:'刻々', furigana:'ギザギザ', alternatives:['段々','ぎざぎざ'], jlpt:0, meaning:overrides['jmdict:1003560'][4]};
  const before = structuredClone(item);
  const view = presentJapaneseEntry(item, overrides);
  assert.equal(view.furigana, 'ぎざぎざ');
  assert.ok(view.alternatives.includes('ギザギザ'));
  assert.ok(!view.alternatives.includes('ぎざぎざ'));
  assert.ok(!view.readingForms.find(f=>f.reading === 'ギザギザ').spellings.includes('刻々'));
  assert.ok(view.readingForms.find(f=>f.reading === 'ぎざぎざ').spellings.includes('刻々'));
  assert.deepEqual(item, before);
  for (const changed of [{...item,id:'legacy'}, {...item,word:'別語'}, {...item,furigana:'別'}, {...item,meaning:'custom'}])
    assert.strictEqual(presentJapaneseEntry(changed, overrides), changed);
});

test('JMdict-backed kana evidence keeps each reading at its own level', () => {
  const toy = presentJapaneseEntry({id:'jmdict:1217070',word:'玩具',furigana:'おもちゃ',meaning:overrides['jmdict:1217070'][4]},overrides);
  const still = presentJapaneseEntry({id:'jmdict:1527110',word:'未だ',furigana:'まだ',meaning:overrides['jmdict:1527110'][4]},overrides);
  const level = (entry, reading) => entry.readingForms.find(f=>f.reading===reading).levels[entry.word];
  assert.equal(level(toy,'おもちゃ'),4);
  assert.equal(level(still,'まだ'),5);
  assert.equal(level(still,'いまだ'),1);
});

test('existing full metadata and omitted multi-reading records are preserved', () => {
  const data = overrides['jmdict:1527110'];
  const forms = data[3].map(([reading, spellings, levels]) => ({reading, spellings: [...spellings],
    levels:Object.fromEntries(spellings.map((word, i) => [word,levels[i]])), kanaSpellings:[...spellings]}));
  const full = {id:'jmdict:1527110',word:data[0],furigana:data[2],meaning:data[4],
    readingForms:forms, alternatives:['いまだ']};
  assert.strictEqual(presentJapaneseEntry(full, overrides), full);
  assert.deepEqual(full.readingForms[0].kanaSpellings, forms[0].kanaSpellings);
  const stale = structuredClone(full);
  stale.readingForms[0].levels['未だ'] = 1;
  const refreshed = presentJapaneseEntry(stale, overrides);
  assert.equal(refreshed.readingForms[0].levels['未だ'], 5);
  assert.equal(stale.readingForms[0].levels['未だ'], 1);
  assert.deepEqual(refreshed.readingForms[0].kanaSpellings, stale.readingForms[0].kanaSpellings);
  const missing = {id:'jmdict:not-in-overlay',word:'特別な語',furigana:'とくべつ',alternatives:['べつ'],jlpt:3};
  assert.strictEqual(presentJapaneseEntry(missing, overrides), missing);
  assert.equal(missing.jlpt, 3);
});

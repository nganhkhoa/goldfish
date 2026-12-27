import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const source = await readFile(new URL('../../static/v2/search.js', import.meta.url), 'utf8');
const { parseQuery, search } = await import('data:text/javascript;base64,' + Buffer.from(source + '\nexport {parseQuery, search};').toString('base64'));
const entries = [
  { id: 'nihon', word: '日本', furigana: 'にほん', alternatives: ['にっぽん'] },
  { id: 'gakkou', word: '学校', furigana: 'がっこう' },
  { id: 'tokyo', word: '東京', furigana: 'とうきょう' },
  { id: 'coffee', word: '珈琲', furigana: 'コーヒー' },
  { id: 'shimbun', word: '新聞', furigana: 'しんぶん' },
  { id: 'shinjuku', word: '新宿', furigana: 'しんじゅく' },
  { id: 'matcha', word: '抹茶', furigana: 'まっちゃ' },
  { id: 'tsunami', word: '津波', furigana: 'つなみ' },
  { id: 'fuji', word: '富士', furigana: 'ふじ' },
  { id: 'hanaji', word: '鼻血', furigana: 'はなぢ' },
  { id: 'chijimu', word: '縮む', furigana: 'ちぢむ' },
  { id: 'reading-array', word: '別', furigana: ['べつ', 'べち'], alternatives: ['ﾈｺ', 'かな'] },
];
async function ids(query, lang = 'jp', data = entries, english = false) {
  return (await search(data, lang, parseQuery(query), english, () => true)).map(x => x.entry.id);
}

test('Hepburn and Kunrei variants search readings and kana-only alternatives', async () => {
  for (const [id, queries] of Object.entries({
    nihon: ['nihon', 'NIPPON'], gakkou: ['gakkou', 'gakkoo', 'gakkō', 'gakko'],
    tokyo: ['toukyou', 'tookyoo', 'tōkyō', 'tokyo'], coffee: ['koohii', 'kōhī', 'kohi'],
    shimbun: ['shinbun', 'shimbun', 'sinbun'], shinjuku: ['shinjuku', 'sinzyuku', 'shinjyuku'],
    matcha: ['matcha', 'mattya'], hanaji: ['hanaji', 'hanadi'], chijimu: ['chijimu', 'tidimu'], tsunami: ['tsunami', 'tunam'], fuji: ['fuji', 'huzi'],
    'reading-array': ['betsu', 'beti', 'neko']
  })) for (const query of queries) assert.ok((await ids(query)).includes(id), `${query} should find ${id}`);
});

test('wildcards match normalized romaji and retain full-field glob semantics', async () => {
  assert.ok((await ids('gak*')).includes('gakkou'));
  assert.ok((await ids('ni?on')).includes('nihon'));
  assert.ok(!(await ids('nih?n?')).includes('nihon'));
  assert.ok(!(await ids('gak\\*')).includes('gakkou'));
  assert.ok((await ids('に?ん')).includes('nihon'));
});

test('plain Japanese, English opt-in and literal ranking are preserved', async () => {
  assert.deepEqual(await ids('日本'), ['nihon']);
  assert.deepEqual(await ids('にほん'), ['nihon']);
  const data = [
    { id: 'kana', word: 'ねこ', furigana: 'ねこ' },
    { id: 'latin', word: 'neko', furigana: '' },
    { id: 'read', word: '猫', furigana: 'ねこ' },
    { id: 'meaning', word: '意味', furigana: 'いみ', meaning: 'neko' }
  ];
  assert.deepEqual(await ids('neko', 'jp', data), ['latin', 'kana', 'read']);
  assert.deepEqual(await ids('neko', 'jp', data, true), ['latin', 'kana', 'read', 'meaning']);
  assert.deepEqual(await ids('neko', 'ko', [{id:'ko', word:'猫', pronunciation:'ねこ'}]), []);
});

test('n boundary and long vowels deliberately allow ambiguous spellings', async () => {
  const data = [{ id: 'nasal', word: '案', furigana: 'あんあ' }, { id: 'syllable', word: '穴', furigana: 'あな' }];
  for (const query of ["an'a", 'anna', 'ana']) assert.equal((await ids(query, 'jp', data)).length, 2);
});

// Run with: node --test static/v2/korean/test.mjs
// Exercise the actual browser entry, WASM, model, worker handler and alignment
// in Node with only browser fetch/worker globals shimmed (no mocked analyzer).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { alignKorean } from './align.js';

const nativeFetch = globalThis.fetch;
globalThis.fetch = async input => {
  const url = String(input);
  if (url.startsWith('file:')) {
    const data = await readFile(fileURLToPath(url));
    return new Response(data, { headers: { 'Content-Type': url.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream' } });
  }
  return nativeFetch(input);
};
let answer;
globalThis.self = { postMessage: data => { answer = data; } };
await import('./worker.js');
async function analyze(text) {
  answer = undefined;
  await self.onmessage({ data: { id: 1, text } });
  assert.equal(answer.id, 1);
  assert.equal(answer.result.available, true, answer.result.reason);
  const tokens = answer.result.tokens;
  let offset = 0;
  for (const token of tokens) {
    assert.equal(token.start, offset);
    assert.ok(token.end > token.start);
    assert.equal(token.surface, text.slice(token.start, token.end));
    assert.ok(token.basicForm === null || typeof token.basicForm === 'string');
    offset = token.end;
  }
  assert.equal(offset, text.length);
  assert.equal(tokens.map(t => t.surface).join(''), text);
  return tokens;
}

test('real Garu browser/WASM runtime: forms and exact UTF-16 coverage', async () => {
  const fixtures = [
    '나는 학교에 간다.', '배가 아파서 약을 먹었다', '안녕하세요!😀 저는 학생입니다.',
    '  A\n😀먹었어요!', '공부했어요', '사랑합니다', '학교에서',
    '한글', '👨‍👩‍👧‍👦\t한글\r\n... ', '\ud800 x', '   ', ''
  ];
  for (const text of fixtures) await analyze(text);
  const tokens = await analyze('학교에서 밥을 먹었어요. 아파서 공부했어요.');
  for (const lemma of ['학교', '먹다', '아프다', '공부하다']) {
    assert.ok(tokens.some(token => token.basicForm === lemma), `${lemma}: ${JSON.stringify(tokens)}`);
  }
});

test('invalid or partially overlapping spans fail closed', () => {
  assert.throws(() => alignKorean('abc', [{ start: 0, end: 2, text: 'a', pos: 'NNG' }, { start: 1, end: 3, text: 'b', pos: 'NNG' }]));
  assert.throws(() => alignKorean('a', [{ start: 0, end: 3, text: 'a', pos: 'NNG' }]));
});

const pairs = tokens => tokens.map(({ surface, basicForm }) => [surface, basicForm]);

test('Garu predicates and endings form one selectable source word', async () => {
  assert.deepEqual(pairs(await analyze('남극과 북극은 녹지 않아.')), [
    ['남극', '남극'], ['과', null], [' ', null], ['북극', '북극'], ['은', null],
    [' ', null], ['녹지', '녹다'], [' ', null], ['않아', '않다'], ['.', null]
  ]);
  const cases = [
    ['녹아요 녹았다 녹습니다 녹는', [['녹아요', '녹다'], ['녹았다', '녹다'], ['녹습니다', '녹다'], ['녹는', '녹다']]],
    ['먹지 않았다 가지 않아요', [['먹지', '먹다'], ['않았다', '않다'], ['가지', '가다'], ['않아요', '않다']]],
    ['읽기 먹고 먹으면 먹지만', [['읽기', '읽다'], ['먹고', '먹다'], ['먹으면', '먹다'], ['먹지만', '먹다']]],
    ['했어요 해요 돼요', [['했어요', '하다'], ['해요', '하다'], ['돼요', '되다']]],
    ['걸어서 들어요 몰라요', [['걸어서', '걷다'], ['들어요', '들다'], ['몰라요', '모르다']]],
    ['사랑합니다 학생입니다', [['사랑합니다', '사랑하다'], ['학생', '학생'], ['입니다', '이다']]],
    ['아파서 공부했어요.', [['아파서', '아프다'], ['공부했어요', '공부하다'], ['.', null]]],
    ['녹지는 않아요', [['녹지', '녹다'], ['는', null], ['않아요', '않다']]],
  ];
  for (const [text, expected] of cases) {
    assert.deepEqual(pairs(await analyze(text)).filter(([surface]) => surface !== ' '), expected, text);
  }
  assert.deepEqual(pairs(await analyze('😀\t남극과\n녹지  않아.')), [
    ['😀', null], ['\t', null], ['남극', '남극'], ['과', null], ['\n', null],
    ['녹지', '녹다'], ['  ', null], ['않아', '않다'], ['.', null]
  ]);
});

test('unrelated or overlapping morphemes never inherit an arbitrary lemma', () => {
  const raw = (text, pos) => ({ start: 0, end: 2, text, pos });
  assert.deepEqual(pairs(alignKorean('가나', [raw('가', 'NNG'), raw('나', 'NNG')])), [['가', '가'], ['나', '나']]);
  assert.deepEqual(pairs(alignKorean('했어', [raw('하', 'VV'), raw('었', 'EP'), raw('어', 'EF'), raw('다른', 'NNG')])), [['했어', null]]);
  assert.deepEqual(pairs(alignKorean('가', [
    { start: 0, end: 1, text: '가', pos: 'NNG' }, { start: 0, end: 1, text: '나', pos: 'NNG' }
  ])), [['가', null]]);
  // An exact particle after a contraction is still independent.
  assert.deepEqual(pairs(alignKorean('해요는', [
    { start: 0, end: 3, text: '하', pos: 'VV' }, { start: 0, end: 3, text: '아요', pos: 'EF' },
    { start: 0, end: 3, text: '는', pos: 'JX' }
  ])), [['해요', '하다'], ['는', null]]);
});

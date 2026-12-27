import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const source = await readFile(new URL('../../static/v2/search.js', import.meta.url), 'utf8');
const { parseQuery, queryForField, globMatches, search } = await import('data:text/javascript;base64,' + Buffer.from(source + '\nexport {parseQuery, queryForField, globMatches, search};').toString('base64'));
assert.throws(() => parseQuery('*?'), /at least one/);
assert.throws(() => parseQuery('word\\'), /backslash/);
assert.equal(globMatches('学习', queryForField(parseQuery('学*'), false).tokens), true);
assert.equal(globMatches('学习', queryForField(parseQuery('学?'), false).tokens), true);
assert.equal(globMatches('学𠀀', queryForField(parseQuery('学?'), false).tokens), true);
assert.equal(globMatches('abc', queryForField(parseQuery('a\\*c'), false)?.tokens || []), false);
const entries = [{id:'1',simplified:'学习',pinyin:'xue2 xi2',meaning:'study'}, {id:'2',simplified:'学',pinyin:'xue2',meaning:'learn'}];
const ranked = await search(entries, 'cn', parseQuery('学'), false, () => true);
assert.deepEqual(ranked.map(x => x.entry.id), ['2','1']);
const pinyin = await search(entries, 'cn', parseQuery('xuéxí'), false, () => true);
assert.deepEqual(pinyin.map(x => x.entry.id), ['1']);
for (const query of ['xuexi', 'xue xi', 'XUE2XI2', 'xue*xi']) {
  const found = await search(entries, 'cn', parseQuery(query), false, () => true);
  assert.deepEqual(found.map(x => x.entry.id), ['1'], query);
}
for (const query of ['nü', 'nu:', 'nv', 'nu']) {
  const found = await search([{id: 4, simplified: '女', pinyin: 'nu:3'}], 'cn', parseQuery(query), false, () => true);
  assert.equal(found.length, 1, query);
}
const literal = await search([{id:'3',simplified:'a*c'}], 'cn', parseQuery('a\\*c'), false, () => true);
assert.equal(literal.length, 1);
console.log('Search ranking, pinyin and wildcard tests passed.');

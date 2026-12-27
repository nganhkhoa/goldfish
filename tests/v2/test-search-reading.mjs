import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const source = await readFile(new URL('../../static/v2/search.js', import.meta.url), 'utf8');
const { mountSearch, markedPinyin } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

// Search renders its result list as HTML; these minimal nodes expose the actual
// generated markup while allowing the real submit and search pipeline to run.
class Node {
  constructor() { this.innerHTML = ''; this.textContent = ''; this.value = ''; this.checked = false; this.listeners = {}; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  removeEventListener(type) { delete this.listeners[type]; }
}
function searchContainer() {
  const form = new Node();
  form.elements = { query: new Node(), english: new Node() };
  const list = new Node(), status = new Node(), nav = new Node(), root = new Node();
  root.querySelector = selector => ({ form, '.search-results': list, '.search-status': status, '.search-pagination': nav })[selector];
  return { root, form, list, status };
}
async function render(lang, entry, query) {
  const ui = searchContainer();
  const api = { language: () => lang, getEntries: async () => [entry], escape: s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;') };
  const cleanup = await mountSearch(ui.root, api);
  ui.form.elements.query.value = query;
  ui.form.listeners.submit({ preventDefault() {} });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.match(ui.status.textContent, /1–1 of 1 matches/);
  cleanup();
  return ui.list.innerHTML;
}

test('numbered pinyin converts vowel precedence, neutral tones and umlaut spellings', () => {
  for (const [input, expected] of [
    ['ma1 ma2 ma3 ma4 ma5', 'mā má mǎ mà ma'],
    ['hao3 mei3 liu2 gui4 ou3', 'hǎo měi liú guì ǒu'],
    ['nu:3 nv3 nü3', 'nǚ nǚ nǚ'],
    ['NI3 Hao3', 'NǏ Hǎo'],
    ["Xi1'an1", "Xī'ān"],
    ['nǐ hǎo', 'nǐ hǎo']
  ]) assert.equal(markedPinyin(input), expected, input);
});

test('Chinese search renders marked pinyin and leaves source data unchanged', async () => {
  const entry = { id: 1, simplified: '你好', traditional: '你好', pinyin: 'ni3 hao3 ma5', meaning: 'hello' };
  for (const query of ['你好', 'ni3 hao3', 'nǐ hǎo']) {
    const html = await render('cn', entry, query);
    assert.match(html, /<p class="search-reading">nǐ hǎo ma<\/p>/);
    assert.doesNotMatch(html, /ni3|hao3|ma5/);
  }
  assert.equal(entry.pinyin, 'ni3 hao3 ma5');
});

test('search escapes converted reading markup', async () => {
  const html = await render('cn', { id: 1, simplified: '女', pinyin: 'nu:3 <tag>', meaning: 'woman' }, '女');
  assert.match(html, /<p class="search-reading">nǚ &lt;tag><\/p>/);
  assert.doesNotMatch(html, /<tag>/);
});

for (const [lang, entry, expected] of [
  ['jp', { id: 1, word: '日本', furigana: 'にほん', pinyin: 'ni3' }, '<p class="search-reading" lang="ja">にほん</p>'],
  ['ko', { id: 1, word: '한국', pronunciation: '한ː국', pinyin: 'han2' }, '<p class="search-reading">한ː국</p>']
]) {
  test(`${lang} search preserves its original reading`, async () => {
    assert.ok((await render(lang, entry, entry.word)).includes(expected));
  });
}

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

// A small DOM for the notebook's native DOM API. It deliberately retains text
// nodes and bubbles UI events so both direct and delegated listeners work.
class FakeNode {
  constructor(tag = '#text') {
    this.tagName = tag.toUpperCase(); this.nodeName = this.tagName;
    this.parentNode = null; this.childNodes = []; this.attributes = {};
    this.dataset = {}; this.style = {}; this.hidden = false; this.disabled = false;
    this._text = ''; this._value = ''; this.listeners = new Map();
    this.classList = {
      contains: name => this.className.split(/\s+/).includes(name),
      add: (...names) => { this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...names])].join(' '); },
      remove: (...names) => { this.className = this.className.split(/\s+/).filter(n => !names.includes(n)).join(' '); },
      toggle: (name, force) => { const on = force ?? !this.classList.contains(name); this.classList[on ? 'add' : 'remove'](name); return on; }
    };
  }
  get children() { return this.childNodes.filter(n => n.tagName !== '#TEXT'); }
  get parentElement() { return this.parentNode; }
  get className() { return this.attributes.class || ''; }
  set className(value) { this.attributes.class = String(value); }
  get htmlFor() { return this.attributes.for || ''; }
  set htmlFor(value) { this.attributes.for = String(value); }
  get id() { return this.attributes.id || ''; }
  set id(value) { this.attributes.id = String(value); }
  get textContent() { return this._text + this.childNodes.map(n => n.textContent).join(''); }
  set textContent(value) { this._text = String(value ?? ''); for (const n of this.childNodes) n.parentNode = null; this.childNodes = []; }
  get value() {
    if (this.tagName === 'SELECT' && !this._value) return this.children.find(n => n.selected)?.value ?? this.children[0]?.value ?? '';
    if (this.tagName === 'OPTION' && !this._value) return this.textContent;
    return this._value;
  }
  set value(value) { this._value = String(value); }
  append(...nodes) {
    for (let n of nodes) {
      if (typeof n === 'string') { const t = new FakeNode(); t.textContent = n; n = t; }
      if (n.parentNode) n.remove();
      this.childNodes.push(n); n.parentNode = this;
    }
  }
  appendChild(n) { this.append(n); return n; }
  replaceChildren(...nodes) { this.textContent = ''; this.append(...nodes); }
  remove() { if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter(n => n !== this); this.parentNode = null; }
  setAttribute(name, value) { this.attributes[name] = String(value); if (name === 'class') this.className = value; if (name === 'id') this.id = value; if (name === 'hidden') this.hidden = true; if (name === 'value') this.value = value; }
  getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; }
  removeAttribute(name) { delete this.attributes[name]; if (name === 'hidden') this.hidden = false; }
  contains(node) { return this === node || this.childNodes.some(n => n.contains(node)); }
  matches(selector) {
    if (selector.startsWith('.')) return this.classList.contains(selector.slice(1));
    return this.tagName.toLowerCase() === selector.toLowerCase();
  }
  closest(selector) { for (let n = this; n; n = n.parentNode) if (n.matches(selector)) return n; return null; }
  querySelectorAll(selector) { return descendants(this).filter(n => n.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn); }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  dispatchEvent(event) {
    Object.defineProperty(event, 'target', { value: this, configurable: true });
    for (let n = this; n; n = event.bubbles ? n.parentNode : null) {
      Object.defineProperty(event, 'currentTarget', { value: n, configurable: true });
      for (const fn of [...(n.listeners.get(event.type) || [])]) fn.call(n, event);
      if (event.cancelBubble) break;
    }
    return !event.defaultPrevented;
  }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click', { bubbles: true, cancelable: true })); }
  focus() {}
}
function descendants(node) { return node.childNodes.flatMap(child => [child, ...descendants(child)]); }
const document = { createElement: tag => new FakeNode(tag), createTextNode: text => { const n = new FakeNode(); n.textContent = text; return n; } };
globalThis.document = document;
globalThis.window = new EventTarget(); window.scrollY = 0; window.scrollTo = () => {};
const stored = new Map();
globalThis.localStorage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, String(value)), removeItem: key => stored.delete(key), clear: () => stored.clear() };
window.localStorage = globalThis.localStorage;
const source = await readFile('static/v2/notebook.js', 'utf8');
const { mountNotebook } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const settle = async () => { for (let i = 0; i < 5; i++) await tick(); };
const findText = (root, tag, text) => root.querySelectorAll(tag).find(n => n.textContent === text);
const selectLabel = (root, label) => root.querySelectorAll('select').find(n => n.parentNode.textContent.startsWith(label + ' '));
const changeSelect = async (root, label, value) => { const select = selectLabel(root, label); assert.ok(select, `${label} selector exists`); select.value = value; select.dispatchEvent(new Event('change')); await settle(); };
const openCard = async (root, title) => {
  const card = root.querySelectorAll('.notebook-nav-card').find(n => n.children[0]?.textContent === title);
  assert.ok(card, `navigation card ${title} exists`); card.click(); await settle();
};
const cards = root => root.querySelectorAll('.notebook-nav-card').map(n => n.children[0].textContent);
const back = async root => { root.querySelector('.notebook-nav-back').click(); await settle(); };
const words = root => root.querySelectorAll('.notebook-word').map(n => n.textContent);
const dictionary = [{ id: 1, simplified: '你好', pinyin: 'ni3 hao3', meaning: 'hello', hsk: 1 }, { id: 2, simplified: '再见', meaning: 'goodbye', hsk: 1 }];
let books = [], levelSkipped = false;
const api = {
  language: () => 'cn', getEntries: async () => dictionary,
  getNotebook: async () => [{ language: 'cn', word_id: 1 }, { language: 'cn', word_id: 2 }],
  createNotebook: async (name) => { const b = { id: 'custom-1', name, entries: [] }; books.push(b); return b; },
  getCustomNotebooks: async () => books,
  renameNotebook: async (id, name) => { books.find(b => b.id === id).name = name; },
  deleteNotebook: async id => { books = books.filter(b => b.id !== id); },
  addNotebookEntry: async (id, language, wordId) => books.find(b => b.id === id).entries.push({ language, wordId, skipped: false }),
  removeNotebookEntry: async (id, language, wordId) => { const b = books.find(b => b.id === id); b.entries = b.entries.filter(e => e.language !== language || e.wordId !== wordId); },
  setNotebookEntrySkipped: async (id, language, wordId, skipped) => { books.find(b => b.id === id).entries.find(e => e.language === language && e.wordId === wordId).skipped = skipped; },
  getLevelNotebook: async () => ({ total: 2, sets: [{ number: 1, entries: [{ wordId: 1, skipped: levelSkipped }] }, { number: 2, entries: [{ wordId: 2, skipped: false }] }] }),
  setLevelEntrySkipped: async (_lang, _level, _id, skipped) => { levelSkipped = skipped; }
};
globalThis.confirm = () => true;
const sessionValues = new Map();
globalThis.sessionStorage = { getItem: key => sessionValues.get(key) ?? null, setItem: (key, value) => sessionValues.set(key, String(value)), removeItem: key => sessionValues.delete(key) };
test('custom collections add, skip and remove saved words without unsaving them', async () => {
  sessionValues.clear(); delete api.notebookViewState; books = []; const root = new FakeNode('div'); const cleanup = mountNotebook(root, api); await settle();
  await openCard(root, 'Custom notebooks');
  const name = root.querySelectorAll('input').find(n => n.placeholder === 'Notebook name'); name.value = 'Travel';
  findText(root, 'button', 'Create notebook').click(); await settle();
  assert.equal(books[0].name, 'Travel');
  const picker = root.querySelectorAll('select').find(n => n.parentNode.textContent.includes('Add a saved word'));
  picker.value = '1'; findText(root, 'button', 'Add to notebook').click(); await settle();
  assert.equal(books[0].entries[0].wordId, 1); assert.equal(books[0].entries[0].language, 'cn'); assert.match(root.textContent, /你好/);
  findText(root, 'button', 'Skip in this collection').click(); await settle();
  assert.equal(books[0].entries[0].skipped, true); assert.match(root.textContent, /does not change learning schedules/);
  findText(root, 'button', 'Remove from this notebook').click(); await settle();
  assert.equal(books[0].entries.length, 0); assert.equal((await api.getNotebook()).length, 2); cleanup();
});
test('level notebooks show all chunks and can be skipped independently', async () => {
  sessionValues.clear(); delete api.notebookViewState; levelSkipped = false;
  const root = new FakeNode('div'); const cleanup = mountNotebook(root, api); await settle();
  await openCard(root, 'HSK');
  assert.deepEqual(cards(root), ['HSK 1', 'HSK 2', 'HSK 3', 'HSK 4', 'HSK 5', 'HSK 6', 'HSK 7–9']);
  await openCard(root, 'HSK 1');
  assert.deepEqual(words(root), ['你好', '再见']); assert.match(root.textContent, /approximate/);
  assert.doesNotMatch(root.textContent, /Next page|Previous page|Load more/);
  findText(root, 'button', 'Skip in this collection').click(); await settle(); assert.equal(levelSkipped, true);
  assert.deepEqual(words(root), ['你好', '再见']); cleanup();
});

test('multilingual notebooks filter by language and retain colliding IDs independently', async () => {
  sessionValues.clear(); delete api.notebookViewState; books = [{ id: 'mixed', name: 'Mixed', entries: [{ language: 'jp', wordId: 1, skipped: false }] }];
  const root = new FakeNode('div'); const cleanup = mountNotebook(root, api); await settle();
  await openCard(root, 'Custom notebooks');
  await openCard(root, 'Mixed');
  assert.equal(root.querySelectorAll('.notebook-item').length, 0); assert.match(root.textContent, /Showing Chinese words only/);
  const picker = root.querySelectorAll('select').find(n => n.parentNode.textContent.includes('Add a saved word'));
  assert.ok(picker.children.some(option => option.textContent === '你好'), 'Japanese ID does not suppress Chinese saved word');
  picker.value = '1'; findText(root, 'button', 'Add to notebook').click(); await settle();
  assert.deepEqual(books[0].entries, [{ language: 'jp', wordId: 1, skipped: false }, { language: 'cn', wordId: 1, skipped: false }]);
  findText(root, 'button', 'Skip in this collection').click(); await settle();
  assert.equal(books[0].entries[0].skipped, false); assert.equal(books[0].entries[1].skipped, true);
  findText(root, 'button', 'Remove from this notebook').click(); await settle();
  assert.deepEqual(books[0].entries, [{ language: 'jp', wordId: 1, skipped: false }]); cleanup(); delete api.notebookViewState;
  const jpApi = { ...api, language: () => 'jp', getEntries: async () => [{ id: 1, word: '猫', meaning: 'cat' }], getNotebook: async () => [] };
  const jpRoot = new FakeNode('div'); const jpCleanup = mountNotebook(jpRoot, jpApi); await settle();
  assert.match(jpRoot.querySelector('.notebook-list').textContent, /猫/);
  assert.match(jpRoot.textContent, /Showing Japanese words only/); jpCleanup();
});

test('saved words and multilingual filters choose their own language', async () => {
  sessionValues.clear(); delete api.notebookViewState; books = [{ id: 'mixed', name: 'Mixed', entries: [{ language: 'cn', wordId: 1 }, { language: 'jp', wordId: 1 }] }];
  const localApi = { ...api, getEntries: async lang => lang === 'jp' ? [{ id: 1, word: '猫', meaning: 'cat' }] : dictionary };
  const root = new FakeNode('div'); const cleanup = mountNotebook(root, localApi); await settle();
  await openCard(root, 'Saved words');
  assert.deepEqual(cards(root), ['Chinese saved words', 'Japanese saved words', 'Korean saved words']);
  await openCard(root, 'Chinese saved words'); assert.deepEqual(words(root), ['你好', '再见']);
  findText(root.querySelector('.notebook-breadcrumbs'), 'button', 'All sets').click(); await settle();
  await openCard(root, 'Custom notebooks'); await openCard(root, 'Mixed');
  assert.deepEqual(words(root), ['你好']);
  await changeSelect(root, 'Show and add words in', 'jp');
  assert.deepEqual(words(root), ['猫']);
  assert.match(root.textContent, /Showing Japanese words only/);
  await back(root); assert.equal(selectLabel(root, 'Show and add words in').value, 'cn');
  await back(root); assert.equal(sessionValues.has('goldfish-v2-notebook-selection'), false);
  cleanup();
});

test('sets lead to notebooks and words with working breadcrumbs and back navigation', async () => {
  sessionValues.clear(); delete api.notebookViewState; books = [];
  const root = new FakeNode('div'); const cleanup = mountNotebook(root, api); await settle();
  assert.deepEqual(cards(root), ['Saved words', 'Custom notebooks', 'HSK', 'JLPT', 'TOPIK']);
  assert.equal(root.querySelector('.notebook-list').hidden, true);
  await openCard(root, 'JLPT');
  assert.deepEqual(cards(root), ['JLPT N5', 'JLPT N4', 'JLPT N3', 'JLPT N2', 'JLPT N1']);
  await openCard(root, 'JLPT N5');
  assert.equal(root.querySelector('.notebook-list').hidden, false);
  assert.match(root.querySelector('.notebook-breadcrumbs').textContent, /All sets.*JLPT.*JLPT N5/);
  assert.equal(root.querySelector('.notebook-breadcrumbs').children.at(-1).getAttribute('aria-current'), 'page');
  await back(root); assert.deepEqual(cards(root), ['JLPT N5', 'JLPT N4', 'JLPT N3', 'JLPT N2', 'JLPT N1']);
  findText(root.querySelector('.notebook-breadcrumbs'), 'button', 'All sets').click(); await settle();
  await openCard(root, 'TOPIK');
  assert.deepEqual(cards(root), ['TOPIK I (A)', 'TOPIK II (B)']);
  assert.doesNotMatch(root.textContent, /Source band/);
  cleanup();
});

test('shuffle affects the whole filtered notebook; saved orders are isolated and survive remount', async () => {
  sessionValues.clear(); delete api.notebookViewState; stored.clear();
  books = [
    { id: 'a', name: 'A', entries: [{ language: 'cn', wordId: 1 }, { language: 'cn', wordId: 2 }, { language: 'cn', wordId: 3 }] },
    { id: 'b', name: 'B', entries: [{ language: 'cn', wordId: 1 }, { language: 'cn', wordId: 2 }, { language: 'cn', wordId: 3 }] }
  ];
  const entries = [...dictionary, { id: 3, simplified: '谢谢', meaning: 'thanks' }];
  const localApi = { ...api, getEntries: async () => entries };
  const before = structuredClone(books);
  const root = new FakeNode('div'); let cleanup = mountNotebook(root, localApi); await settle();
  await openCard(root, 'Custom notebooks');
  await openCard(root, 'A');
  const search = root.querySelectorAll('input').find(n => n.type === 'search');
  search.value = 'hello'; search.dispatchEvent(new Event('input')); await settle();
  assert.deepEqual(words(root), ['你好']);
  const random = Math.random; Math.random = () => 0;
  try { findText(root, 'button', 'Shuffle').click(); } finally { Math.random = random; }
  await settle(); assert.deepEqual(words(root), ['你好']);
  findText(root, 'button', 'Save view').click();
  search.value = ''; search.dispatchEvent(new Event('input')); await settle();
  assert.deepEqual(words(root), ['再见', '谢谢', '你好']);
  await back(root); await openCard(root, 'B');
  assert.deepEqual(words(root), ['你好', '再见', '谢谢']);
  await back(root); await openCard(root, 'A');
  assert.deepEqual(words(root), ['再见', '谢谢', '你好']);
  assert.deepEqual(books, before, 'view operations do not mutate membership or metadata');
  cleanup();
  const remount = new FakeNode('div'); cleanup = mountNotebook(remount, localApi); await settle();
  assert.deepEqual(words(remount), ['再见', '谢谢', '你好']);
  await back(remount); await openCard(remount, 'B');
  assert.deepEqual(words(remount), ['你好', '再见', '谢谢']);
  cleanup();
});

test('saved view order distinguishes numeric and string IDs', async () => {
  sessionValues.clear(); delete api.notebookViewState; stored.clear();
  books = [{ id: 'typed', name: 'Typed', entries: [{ language: 'cn', wordId: 1 }, { language: 'cn', wordId: '1' }, { language: 'cn', wordId: 2 }] }];
  const localApi = { ...api, getEntries: async () => [{ id: 1, simplified: 'number' }, { id: '1', simplified: 'string' }, { id: 2, simplified: 'other' }] };
  const root = new FakeNode('div'); let cleanup = mountNotebook(root, localApi); await settle();
  await openCard(root, 'Custom notebooks');
  await openCard(root, 'Typed');
  assert.deepEqual(words(root), ['number', 'string', 'other']);
  const random = Math.random; Math.random = () => 0;
  try { findText(root, 'button', 'Shuffle').click(); } finally { Math.random = random; }
  await settle(); findText(root, 'button', 'Save view').click();
  assert.deepEqual(words(root), ['string', 'other', 'number']); cleanup();
  const remount = new FakeNode('div'); cleanup = mountNotebook(remount, localApi); await settle();
  assert.deepEqual(words(remount), ['string', 'other', 'number']); cleanup();
});

test('character notebooks show source characters, missing entries and independent skips', async () => {
  sessionValues.clear(); delete api.notebookViewState; let skipped = false;
  const localApi = { ...api,
    getEntries: async () => [{ id: 8, simplified: '起', pinyin: 'wrong1', meaning: 'rise' }],
    getCharacterNotebook: async () => ({ total: 3, available: 1, entries: [
      { character: '起', wordId: 8, matches: 2, readings: ['qi3','qi4','qi1'], skipped }, { character: '果', matches: 0, readings: ['guo3'], skipped: false }, { character: '缺', matches: 0, readings: [], skipped: false }
    ] }),
    setCharacterEntrySkipped: async (level, character, value) => { assert.equal(level, 1); assert.equal(character, '起'); skipped = value; }
  };
  const root = new FakeNode('div'), cleanup = mountNotebook(root, localApi); await settle();
  await openCard(root, 'HSK characters');
  assert.deepEqual(cards(root), [1,2,3,4,5,6].map(n => `HSK ${n} characters`));
  await openCard(root, 'HSK 1 characters');
  assert.deepEqual(words(root), ['起', '果', '缺']);
  assert.match(root.textContent, /guǒ/);
  assert.match(root.textContent, /3 characters · 1 available/); assert.match(root.textContent, /one of 2/); assert.match(root.textContent, /qǐ、qì/); assert.doesNotMatch(root.textContent, /qī/); assert.match(root.textContent, /Pinyin unavailable/); assert.doesNotMatch(root.textContent, /wrong/); assert.match(root.textContent, /No usable, unambiguous standalone dictionary entry/);
  assert.equal(root.querySelectorAll('a').find(a => a.textContent === 'View Huamake source').href, 'https://huamake.com/1to6Lists.htm');
  assert.equal(root.querySelectorAll('a').find(a => a.textContent === 'Pinyin: CC-CEDICT').href, 'https://cc-cedict.org/wiki/');
  findText(root, 'button', 'Skip in this collection').click(); await settle(); assert.equal(skipped, true);
  assert.match(root.textContent, /Skipped in this collection/); cleanup();
});

test('Jōyō notebook uses Japanese dictionary, source link and separate skips', async () => {
  sessionValues.clear(); delete api.notebookViewState; let skipped = false;
  const localApi = { ...api,
    getEntries: async lang => lang === 'jp' ? [{ id: 8, word: '猫', furigana: 'ねこ', meaning: 'cat' }] : [],
    getJoyoNotebook: async () => ({ total: 2, available: 1, entries: [
      { character: '猫', wordId: 8, matches: 2, onyomi: ['びょう'], skipped }, { character: '𠮟', matches: 0, skipped: false }
    ] }),
    setJoyoEntrySkipped: async (character, value) => { assert.equal(character, '猫'); skipped = value; }
  };
  const root = new FakeNode('div'), cleanup = mountNotebook(root, localApi); await settle();
  await openCard(root, 'Jōyō kanji'); await openCard(root, 'Grade 1 Jōyō kanji');
  assert.deepEqual(words(root), ['猫', '𠮟']);
  assert.match(root.textContent, /2 characters · 1 available/);
  assert.match(root.textContent, /びょう/); assert.doesNotMatch(root.textContent, /ねこ|One of 2 standalone|No usable, unambiguous standalone/); assert.match(root.textContent, /Onyomi unavailable/);
  assert.match(root.querySelectorAll('a').find(a => a.textContent === 'View official Jōyō source').href, /bunka\.go\.jp/);
  findText(root, 'button', 'Skip in this collection').click(); await settle(); assert.equal(skipped, true);
  assert.match(root.textContent, /Skipped in this collection/); cleanup();
});


test('unofficial JLPT kanji navigation, level and independent skip', async () => {
  sessionValues.clear(); delete api.notebookViewState; let skipped = false, selected;
  const localApi = { ...api,
    getEntries: async lang => lang === 'jp' ? [{ id: 8, word: '猫', furigana: 'ねこ', meaning: 'cat' }] : [],
    getJlptKanjiNotebook: async level => { selected = level; return { total: 1, available: 1, entries: [{ character: '猫', wordId: 8, matches: 2, onyomi: ['びょう'], skipped }] }; },
    setJlptKanjiEntrySkipped: async (level, character, value) => { assert.equal(level, 5); assert.equal(character, '猫'); skipped = value; }
  };
  const root = new FakeNode('div'), cleanup = mountNotebook(root, localApi); await settle();
  await openCard(root, 'JLPT kanji (unofficial)'); await openCard(root, 'JLPT N5 kanji');
  assert.equal(selected, 5); assert.deepEqual(words(root), ['猫']); assert.match(root.textContent, /not an official exam syllabus/); assert.match(root.textContent, /びょう/); assert.doesNotMatch(root.textContent, /ねこ|One of 2 standalone/);
  findText(root, 'button', 'Skip in this collection').click(); await settle(); assert.equal(skipped, true); cleanup();
});

test('back restores prior language, query and scroll, including after a notebook remount', async () => {
  sessionValues.clear(); delete api.notebookViewState;
  books = [{ id: 'mixed', name: 'Mixed', entries: [{ language: 'cn', wordId: 1 }, { language: 'jp', wordId: 1 }] }];
  const localApi = { ...api, getEntries: async lang => lang === 'jp' ? [{ id: 1, word: '猫', meaning: 'cat' }] : dictionary };
  const originalScroll = window.scrollTo; window.scrollTo = ({ top }) => { window.scrollY = top; };
  const root = new FakeNode('div'); let cleanup = mountNotebook(root, localApi); await settle();
  try {
    await openCard(root, 'Custom notebooks'); await openCard(root, 'Mixed');
    const search = root.querySelectorAll('input').find(n => n.type === 'search');
    search.value = 'hello'; search.dispatchEvent(new Event('input')); await settle(); window.scrollY = 650;
    await changeSelect(root, 'Show and add words in', 'jp');
    assert.equal(search.value, ''); assert.deepEqual(words(root), ['猫']);
    window.scrollY = 120; cleanup();
    const other = new FakeNode('div'); cleanup = mountNotebook(other, localApi); await settle();
    assert.equal(selectLabel(other, 'Show and add words in').value, 'jp'); assert.equal(window.scrollY, 120);
    await back(other);
    assert.equal(selectLabel(other, 'Show and add words in').value, 'cn');
    assert.equal(other.querySelectorAll('input').find(n => n.type === 'search').value, 'hello');
    assert.deepEqual(words(other), ['你好']); assert.equal(window.scrollY, 650);
    findText(other.querySelector('.notebook-breadcrumbs'), 'button', 'All sets').click(); await settle();
    await back(other); assert.equal(selectLabel(other, 'Show and add words in').value, 'cn');
    assert.equal(other.querySelectorAll('input').find(n => n.type === 'search').value, 'hello');
  } finally { cleanup(); window.scrollTo = originalScroll; window.scrollY = 0; }
});

test('notebook selections use browser history and restore query on back and forward', async () => {
  sessionValues.clear(); books = []; const root = new FakeNode('div');
  let index = 0, entries = [null], cleanup;
  const localApi = { ...api };
  delete localApi.notebookViewState;
  const clone = value => structuredClone(value);
  const move = async delta => {
    index += delta; cleanup(); cleanup = mountNotebook(root, localApi); await settle();
  };
  localApi.notebookHistory = {
    read: () => entries[index],
    replace: (value, depth = entries[index]?.depth || 0) => { entries[index] = clone({ ...value, depth }); },
    push: value => { entries = entries.slice(0, index + 1); entries.push(clone({ ...value, depth: (entries[index]?.depth || 0) + 1 })); index++; },
    back: () => { void move(-1); }
  };
  cleanup = mountNotebook(root, localApi); await settle();
  try {
    await openCard(root, 'Saved words'); await openCard(root, 'Chinese saved words');
    const search = root.querySelectorAll('input').find(n => n.type === 'search');
    search.value = 'hello'; search.dispatchEvent(new Event('input')); await settle();
    assert.equal(entries.length, 3); assert.equal(entries[2].current.search, 'hello');
    await back(root); assert.ok(cards(root).includes('Chinese saved words'));
    await move(1);
    assert.equal(root.querySelectorAll('input').find(n => n.type === 'search').value, 'hello');
    assert.deepEqual(words(root), ['你好']);
    await move(-1); await move(-1);
    assert.ok(cards(root).includes('Saved words'));
    await openCard(root, 'HSK');
    assert.equal(entries.length, 2, 'new selection discards forward branch');
  } finally { cleanup(); }
});

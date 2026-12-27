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
  sessionValues.clear(); books = []; const root = new FakeNode('div'); const cleanup = mountNotebook(root, api); await settle();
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
test('universal level sets can be browsed and skipped independently', async () => {
  sessionValues.clear(); const root = new FakeNode('div'); const cleanup = mountNotebook(root, api); await settle();
  const chooser = root.querySelectorAll('select').find(n => n.parentNode.textContent.startsWith('Notebook '));
  chooser.value = 'level:1'; chooser.dispatchEvent(new Event('change')); await settle();
  assert.match(root.textContent, /你好/); assert.match(root.textContent, /approximate/);
  findText(root, 'button', 'Skip in this collection').click(); await settle(); assert.equal(levelSkipped, true);
  const sets = root.querySelectorAll('select').find(n => n.parentNode.textContent.startsWith(' Set '));
  sets.value = '2'; sets.dispatchEvent(new Event('change')); await settle();
  assert.match(root.textContent, /再见/); assert.doesNotMatch(root.textContent, /你好/); cleanup();
});

test('multilingual notebooks filter by language and retain colliding IDs independently', async () => {
  sessionValues.clear(); books = [{ id: 'mixed', name: 'Mixed', entries: [{ language: 'jp', wordId: 1, skipped: false }] }];
  const root = new FakeNode('div'); const cleanup = mountNotebook(root, api); await settle();
  const chooser = root.querySelectorAll('select').find(n => n.parentNode.textContent.startsWith('Notebook '));
  chooser.value = 'custom:mixed'; chooser.dispatchEvent(new Event('change')); await settle();
  assert.equal(root.querySelectorAll('.notebook-item').length, 0); assert.match(root.textContent, /Showing Chinese words only/);
  const picker = root.querySelectorAll('select').find(n => n.parentNode.textContent.includes('Add a saved word'));
  assert.ok(picker.children.some(option => option.textContent === '你好'), 'Japanese ID does not suppress Chinese saved word');
  picker.value = '1'; findText(root, 'button', 'Add to notebook').click(); await settle();
  assert.deepEqual(books[0].entries, [{ language: 'jp', wordId: 1, skipped: false }, { language: 'cn', wordId: 1, skipped: false }]);
  findText(root, 'button', 'Skip in this collection').click(); await settle();
  assert.equal(books[0].entries[0].skipped, false); assert.equal(books[0].entries[1].skipped, true);
  findText(root, 'button', 'Remove from this notebook').click(); await settle();
  assert.deepEqual(books[0].entries, [{ language: 'jp', wordId: 1, skipped: false }]); cleanup();
  const jpApi = { ...api, language: () => 'jp', getEntries: async () => [{ id: 1, word: '猫', meaning: 'cat' }], getNotebook: async () => [] };
  const jpRoot = new FakeNode('div'); const jpCleanup = mountNotebook(jpRoot, jpApi); await settle();
  assert.match(jpRoot.querySelector('.notebook-list').textContent, /猫/);
  assert.match(jpRoot.textContent, /Showing Japanese words only/); jpCleanup();
});

test('level labels describe HSK 7–9 and Korean source bands accurately', async () => {
  sessionValues.clear(); books = [];
  const chinese = new FakeNode('div'); const cleanChinese = mountNotebook(chinese, api); await settle();
  assert.match(chinese.textContent, /HSK 7–9 — universal/);
  assert.doesNotMatch(chinese.textContent, /HSK 7 — universal/);
  cleanChinese();
  const korean = new FakeNode('div');
  const cleanKorean = mountNotebook(korean, { ...api, language: () => 'ko', getEntries: async () => [] }); await settle();
  assert.match(korean.textContent, /Source band 1 \(A\) — universal/);
  assert.match(korean.textContent, /Source band 2 \(B\) — universal/);
  assert.doesNotMatch(korean.textContent, /TOPIK I|TOPIK II/);
  cleanKorean();
});

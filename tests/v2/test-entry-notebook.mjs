import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
globalThis.crypto ||= webcrypto;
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
    if (this.tagName === 'OPTION') return this._value;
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
const source = await readFile('static/v2/search.js', 'utf8');
const searchUrl = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const entrySource = (await readFile('static/v2/entry.js', 'utf8')).replace("'./search.js'", JSON.stringify(searchUrl));
const { mountEntry } = await import('data:text/javascript;base64,' + Buffer.from(entrySource).toString('base64'));
const storageSource = await readFile('static/v2/storage.js', 'utf8');
const { createStorage } = await import('data:text/javascript;base64,' + Buffer.from(storageSource).toString('base64'));
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
const find = (root, tag, text) => root.querySelectorAll(tag).find(n => n.textContent === text);
// Fake select reflects selectedIndex/options like a browser select.
Object.defineProperty(FakeNode.prototype, 'options', { get() { return this.children; } });
Object.defineProperty(FakeNode.prototype, 'selectedIndex', { get() { return Math.max(0, this.children.findIndex(n => n.value === this.value)); } });
test('entry save adds to personal notebook and Saved words', async () => {
  const store = createStorage(), book = await store.createNotebook('Travel');
  await store.addNotebookEntry(book.id, 'jp', 3);
  const api = { ...store, getEntries: async () => [{ id: 3, simplified: '你好', pinyin: 'ni3 hao3' }] };
  const root = new FakeNode('div'), cleanup = await mountEntry(root, api, { lang: 'cn', id: 3 }); await tick();
  find(root, 'button', 'Save to notebook').click(); await tick();
  root.querySelector('select').value = book.id; root.querySelector('select').dispatchEvent(new Event('change'));
  find(root, 'button', 'Save to Travel').click(); await tick();
  assert.deepEqual((await store.getCustomNotebooks())[0].entries, [{ language: 'jp', wordId: 3, skipped: false }, { language: 'cn', wordId: 3, skipped: false }]);
  assert.equal(await store.isSaved('cn', 3), true);
  assert.match(root.querySelector('.entry-save-status').textContent, /Saved to Travel and Saved words/);
  assert.ok(find(root, 'button', 'Remove from Saved words'));
  find(root, 'button', 'Save to a notebook…').click(); await tick();
  root.querySelector('select').value = book.id; root.querySelector('select').dispatchEvent(new Event('change'));
  find(root, 'button', 'Save to Travel').click(); await tick();
  assert.match(root.querySelector('.entry-save-status').textContent, /Already in Travel/);
  cleanup(); store.close();
});
test('entry reflects partial Saved words success and allows notebook retry', async () => {
  const store = createStorage(), book = await store.createNotebook('Partial test');
  let rejectAdd, attempts = 0;
  const api = { ...store, getEntries: async () => [{ id: 11, simplified: '字' }],
    addNotebookEntry: (...args) => ++attempts === 1 ? new Promise((_, reject) => { rejectAdd = reject; }) : store.addNotebookEntry(...args) };
  const root = new FakeNode('div'), cleanup = await mountEntry(root, api, { lang: 'cn', id: 11 }); await tick();
  find(root, 'button', 'Save to notebook').click(); await tick();
  root.querySelector('select').value = book.id; root.querySelector('select').dispatchEvent(new Event('change'));
  find(root, 'button', 'Save to Partial test').click(); await tick();
  assert.equal(await store.isSaved('cn', 11), true);
  assert.equal(find(root, 'button', 'Remove from Saved words').disabled, true);
  rejectAdd(new Error('storage unavailable')); await tick();
  assert.equal(find(root, 'button', 'Remove from Saved words').disabled, false);
  assert.match(root.querySelector('.dictionary-notebook-picker').textContent, /Saved to Saved words, but could not confirm/);
  find(root, 'button', 'Save to Partial test').click(); await tick();
  assert.deepEqual((await store.getCustomNotebooks()).find(n => n.id === book.id).entries, [{ language: 'cn', wordId: 11, skipped: false }]);
  assert.match(root.querySelector('.entry-save-status').textContent, /Saved to Partial test and Saved words/);
  cleanup(); store.close();
});

test('Chinese entry puts marked pinyin directly after the headword and in details', async () => {
  const entry = { id: 42, simplified: '你好', traditional: '妳好', pinyin: 'ni3 hao3 ma5', meaning: 'hello' };
  const root = new FakeNode('div');
  const cleanup = await mountEntry(root, { getEntries: async () => [entry], isSaved: async () => false }, { lang: 'cn', id: 42 });
  const hero = root.querySelector('.entry-hero');
  const titleIndex = hero.children.findIndex(n => n.classList.contains('entry-headword'));
  assert.equal(hero.children[titleIndex].textContent, '你好');
  assert.equal(hero.children[titleIndex + 1].className, 'entry-hero-reading');
  assert.equal(hero.children[titleIndex + 1].textContent, 'nǐ hǎo ma');
  assert.equal(hero.children[titleIndex + 2].className, 'entry-hero-meaning');
  const pinyinField = root.querySelectorAll('.entry-field').find(row => row.children[0].textContent === 'Pinyin');
  assert.equal(pinyinField.children[1].textContent, 'nǐ hǎo ma');
  assert.doesNotMatch(hero.textContent + pinyinField.textContent, /ni3|hao3|ma5/);
  assert.equal(entry.pinyin, 'ni3 hao3 ma5', 'display must not mutate dictionary data');
  cleanup();
});

test('missing Chinese pinyin omits the hero reading and detail field', async () => {
  const root = new FakeNode('div');
  const cleanup = await mountEntry(root, { getEntries: async () => [{ id: 1, simplified: '字', pinyin: '  ', meaning: 'character' }], isSaved: async () => false }, { lang: 'cn', id: 1 });
  assert.equal(root.querySelector('.entry-hero-reading'), null);
  assert.equal(root.querySelectorAll('.entry-field').find(row => row.children[0].textContent === 'Pinyin'), undefined);
  assert.equal(root.querySelector('.entry-unavailable').textContent, 'Reading and forms unavailable.');
  cleanup();
});

for (const [lang, entry, label, reading] of [
  ['jp', { id: 1, word: '日本', furigana: 'にほん', meaning: 'Japan', pinyin: 'ni3' }, 'Reading', 'にほん'],
  ['ko', { id: 1, word: '한국', pronunciation: '한ː국', meaning: 'Korea', pinyin: 'han2' }, 'Pronunciation', '한ː국']
]) {
  test(`${lang} entry keeps its existing reading details without a Chinese hero reading`, async () => {
    const root = new FakeNode('div');
    const cleanup = await mountEntry(root, { getEntries: async () => [entry], isSaved: async () => false }, { lang, id: 1 });
    const hero = root.querySelector('.entry-hero');
    assert.equal(hero.querySelector('.entry-hero-reading'), null);
    const titleIndex = hero.children.findIndex(n => n.classList.contains('entry-headword'));
    assert.equal(hero.children[titleIndex + 1].className, 'entry-hero-meaning');
    const field = root.querySelectorAll('.entry-field').find(row => row.children[0].textContent === label);
    assert.equal(field.children[1].textContent, reading);
    cleanup();
  });
}

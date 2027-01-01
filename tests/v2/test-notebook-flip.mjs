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
  focus() { document.activeElement = this; }
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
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
const KEY = 'goldfish-notebook-flip-mode';
const longMeaning = 'First meaning with plenty of detail; '.repeat(24) + 'UNTRUNCATED END';
const entries = [
  { id: 1, simplified: '你好', pinyin: 'ni3 hao3', meaning: longMeaning },
  { id: 2, simplified: '再见', pinyin: 'zai4 jian4', meaning: 'goodbye farewell' }
];
const api = {
  language: () => 'cn',
  getNotebook: async () => [{ language: 'cn', word_id: 1, tags: ['greeting'] }, { language: 'cn', word_id: 2, tags: ['parting'] }],
  getEntries: async () => entries,
  entryUrl: (lang, id) => `#/entry/${lang}/${id}`,
  unsave: async () => true
};
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
async function mounted() { const root = new FakeNode('div'); const cleanup = mountNotebook(root, api); await tick(); await tick(); return { root, cleanup }; }
function all(root, selector) { return root.querySelectorAll(selector); }
function modeControl(root) {
  const selects = all(root, 'select');
  const label = all(root, 'label').find(n => /flip cards/i.test(n.textContent));
  const select = selects.find(n => n.getAttribute('aria-label')?.match(/flip cards/i) || (label && (label.contains(n) || label.getAttribute('for') === n.id && n.id)));
  assert.ok(select, 'a select has the accessible label Flip cards');
  assert.deepEqual(new Set(all(select, 'option').map(n => n.value)), new Set(['click', 'hover']));
  return select;
}
async function choose(root, value) { const select = modeControl(root); select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); await tick(); }
function cards(root) { return all(root, '.notebook-flip'); }
function faces(card) {
  assert.equal(card.tagName, 'BUTTON', 'flip control is a button');
  const front = card.querySelector('.notebook-front'), back = card.querySelector('.notebook-back');
  assert.ok(front && back, 'each card has front and back faces');
  return { front, back };
}
function state(card, flipped) {
  const { back } = faces(card);
  assert.equal(card.getAttribute('aria-pressed'), String(flipped), 'pressed state reflects the visible face');
  assert.equal(back.hidden, !flipped, 'back hidden until flipped');
}
function pointer(card, type) { card.dispatchEvent(new Event(type)); }

test('click mode flips individual cards and retains complete front/back content', async () => {
  stored.clear(); const { root, cleanup } = await mounted();
  try {
    await choose(root, 'click'); assert.equal(localStorage.getItem(KEY), 'click');
    const [first, second] = cards(root); assert.equal(cards(root).length, 2);
    state(first, false); state(second, false);
    assert.match(faces(first).front.textContent, /你好/);
    assert.ok(faces(first).back.textContent.includes(longMeaning), 'back contains the entire long meaning');
    first.click(); state(first, true); state(second, false);
    first.click(); state(first, false); state(second, false);
    pointer(second, 'pointerenter'); state(second, false);
    pointer(second, 'pointerleave'); state(second, false);
    second.click(); state(first, false); state(second, true);
  } finally { cleanup(); }
});

test('hover mode responds to pointer entry/exit and still permits clicking', async () => {
  stored.clear(); const { root, cleanup } = await mounted();
  try {
    await choose(root, 'hover'); assert.equal(localStorage.getItem(KEY), 'hover');
    const [first, second] = cards(root); assert.equal(cards(root).length, 2);
    state(first, false); state(second, false);
    first.click(); state(first, true); state(second, false);
    first.click(); state(first, false);
    pointer(second, 'pointerenter'); state(second, true); state(first, false);
    pointer(second, 'pointerleave'); state(second, false);
  } finally { cleanup(); }
});

test('mode persists across notebook remounts and can be changed back', async () => {
  stored.clear(); let view = await mounted();
  try {
    await choose(view.root, 'hover'); view.cleanup(); view = await mounted();
    assert.equal(modeControl(view.root).value, 'hover');
    const card = cards(view.root)[0]; pointer(card, 'pointerenter'); state(card, true); pointer(card, 'pointerleave'); state(card, false);
    await choose(view.root, 'click'); view.cleanup(); view = await mounted();
    assert.equal(modeControl(view.root).value, 'click');
    assert.equal(localStorage.getItem(KEY), 'click');
    pointer(cards(view.root)[0], 'pointerenter'); state(cards(view.root)[0], false);
  } finally { view.cleanup(); }
});

test('search filters distinct cards without losing flip functionality or complete content', async () => {
  stored.clear(); const { root, cleanup } = await mounted();
  try {
    await choose(root, 'click');
    const search = all(root, 'input').find(n => n.type === 'search'); assert.ok(search);
    search.value = 'parting'; search.dispatchEvent(new Event('input', { bubbles: true })); await tick();
    assert.equal(cards(root).length, 1); let card = cards(root)[0];
    assert.match(faces(card).front.textContent, /再见/); card.click(); state(card, true);
    assert.match(faces(card).back.textContent, /goodbye farewell/);
    search.value = 'greeting'; search.dispatchEvent(new Event('input', { bubbles: true })); await tick();
    assert.equal(cards(root).length, 1); card = cards(root)[0];
    assert.match(faces(card).front.textContent, /你好/); state(card, false); card.click(); state(card, true);
    assert.ok(faces(card).back.textContent.includes(longMeaning));
    search.value = 'no such saved word'; search.dispatchEvent(new Event('input', { bubbles: true })); await tick(); assert.equal(cards(root).length, 0);
    search.value = ''; search.dispatchEvent(new Event('input', { bubbles: true })); await tick(); assert.equal(cards(root).length, 2);
  } finally { cleanup(); }
});

test('full meaning opens a named modal outside the grid, closes and restores focus', async () => {
  stored.clear(); const { root, cleanup } = await mounted();
  try {
    const article = all(root, '.notebook-item')[0], card = article.querySelector('.notebook-flip');
    const trigger = article.querySelector('.notebook-full-meaning');
    const dialog = root.querySelector('.notebook-meaning-dialog');
    assert.equal(trigger.tagName, 'BUTTON'); assert.equal(trigger.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(card.contains(trigger), false); assert.equal(root.querySelector('.notebook-list').contains(dialog), false);
    trigger.focus(); trigger.click();
    assert.equal(dialog.open, true); assert.equal(dialog.getAttribute('aria-label'), 'Full meaning for 你好');
    assert.equal(dialog.querySelector('p').textContent, longMeaning);
    const close = dialog.querySelector('button'); assert.equal(document.activeElement, close);
    close.click(); assert.equal(dialog.open, false); assert.equal(document.activeElement, trigger);
    trigger.click();
    const cancel = new Event('cancel', { cancelable: true }); dialog.dispatchEvent(cancel);
    assert.equal(cancel.defaultPrevented, true); assert.equal(dialog.open, false); assert.equal(document.activeElement, trigger);
    card.click(); state(card, true); card.click(); state(card, false);
    const css = await readFile('static/v2/notebook.css', 'utf8');
    assert.match(css, /height:\s*10rem/); assert.match(css, /-webkit-line-clamp:\s*5/);
  } finally { cleanup(); }
});

test('modal shows the selected card meaning and closes on unmount', async () => {
  stored.clear(); const { root, cleanup } = await mounted();
  const dialog = root.querySelector('.notebook-meaning-dialog');
  const triggers = root.querySelectorAll('.notebook-full-meaning');
  triggers[1].click(); assert.equal(dialog.querySelector('p').textContent, 'goodbye farewell');
  assert.equal(dialog.getAttribute('aria-label'), 'Full meaning for 再见');
  cleanup(); assert.equal(dialog.open, false);
});

test('closing after a filtered-out opener returns focus to the notebook heading', async () => {
  stored.clear(); const { root, cleanup } = await mounted();
  try {
    const dialog = root.querySelector('.notebook-meaning-dialog');
    root.querySelector('.notebook-full-meaning').click();
    const search = all(root, 'input').find(n => n.type === 'search');
    search.value = 'parting'; search.dispatchEvent(new Event('input')); await tick();
    dialog.querySelector('button').click();
    assert.equal(document.activeElement, root.querySelector('h1'));
  } finally { cleanup(); }
});

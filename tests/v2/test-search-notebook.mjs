import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
globalThis.crypto ||= webcrypto;
globalThis.localStorage = { setItem() {}, getItem() { return null; } };
class Node {
  constructor(tag) { this.tagName = tag; this.children = []; this.listeners = {}; this.disabled = false; this.value = ''; this.textContent = ''; }
  append(...items) { for (const item of items) { this.children.push(item); item.parentNode = this; } }
  setAttribute() {}
  addEventListener(type, fn) { this.listeners[type] = fn; }
  click() { if (!this.disabled) this.listeners.click?.({ target: this }); }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(c => c !== this); }
  get options() { return this.children; }
  get selectedIndex() { return Math.max(0, this.options.findIndex(o => o.value === this.value)); }
}
globalThis.document = { createElement: tag => new Node(tag) };
const load = async p => import('data:text/javascript;base64,' + Buffer.from(await readFile(p, 'utf8')).toString('base64'));
const { createStorage } = await load('static/v2/storage.js');
const { openNotebookPicker } = await load('static/v2/search.js');
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
const controls = panel => ({ select: panel.children[0].children[0], save: panel.children[1], cancel: panel.children[2], status: panel.children[3] });
test('picker lists multilingual notebooks, writes language and preserves typed IDs', async () => {
  const api = createStorage(), root = new Node('div');
  const book = await api.createNotebook('<Travel>'); await api.createNotebook('Japanese');
  // An identically numbered Japanese entry must not mask the Chinese one.
  await api.addNotebookEntry(book.id, 'jp', 42);
  const saved = [];
  openNotebookPicker(root, api, 'cn', 42, value => saved.push(value)); await tick();
  let c = controls(root.children[0]);
  assert.deepEqual(c.select.options.map(o => o.textContent), ['Saved words', '<Travel>', 'Japanese']);
  assert.match(c.status.textContent, /multiple languages/);
  c.select.value = book.id; c.select.listeners.change();
  assert.equal(c.save.textContent, 'Save to <Travel>'); c.save.click(); await tick();
  assert.deepEqual((await api.getCustomNotebooks())[0].entries, [
    { language: 'jp', wordId: 42, skipped: false }, { language: 'cn', wordId: 42, skipped: false }
  ]);
  assert.equal(await api.isSaved('cn', 42), true);
  assert.deepEqual(saved, [{custom: true, name: '<Travel>', already: false}]);
  openNotebookPicker(root, api, 'cn', 42, value => saved.push(value)); await tick();
  c = controls(root.children[0]); c.select.value = book.id; c.save.click(); await tick();
  assert.equal((await api.getCustomNotebooks())[0].entries.length, 2);
  assert.deepEqual(saved[1], {custom: true, name: '<Travel>', already: true});
  openNotebookPicker(root, api, 'ko', '42', value => saved.push(value)); await tick();
  c = controls(root.children[0]); c.select.value = book.id; c.save.click(); await tick();
  assert.deepEqual((await api.getCustomNotebooks())[0].entries[2], {language: 'ko', wordId: '42', skipped: false});
  openNotebookPicker(root, api, 'cn', 42, value => saved.push(value)); await tick();
  c = controls(root.children[0]); c.save.click(); await tick();
  assert.equal(await api.isSaved('cn', 42), true);
  assert.deepEqual(saved[3], {custom: false, name: 'Saved words', already: false});
  api.close();
});
test('partial custom failure preserves Saved words, reports it, and safely retries', async () => {
  const root = new Node('div'), store = createStorage(), book = await store.createNotebook('Retry');
  let attempts = 0, defaultUpdates = 0, result;
  const api = { ...store, addNotebookEntry: async (...args) => {
    attempts++; if (attempts === 1) throw new Error('temporary failure');
    return store.addNotebookEntry(...args);
  } };
  openNotebookPicker(root, api, 'jp', 'partial-id', value => { result = value; }, () => {}, () => { defaultUpdates++; }); await tick();
  const c = controls(root.children[0]); c.select.value = book.id; c.save.click(); await tick();
  assert.equal(await store.isSaved('jp', 'partial-id'), true);
  assert.deepEqual((await store.getCustomNotebooks()).find(n => n.id === book.id).entries, []);
  assert.equal(defaultUpdates, 1); assert.match(c.status.textContent, /Saved to Saved words, but could not confirm adding to Retry/);
  assert.equal(c.save.disabled, false); assert.equal(c.cancel.disabled, false);
  c.save.click(); await tick();
  assert.equal(attempts, 2); assert.equal(defaultUpdates, 2);
  assert.deepEqual((await store.getCustomNotebooks()).find(n => n.id === book.id).entries, [{ language: 'jp', wordId: 'partial-id', skipped: false }]);
  assert.deepEqual(result, { custom: true, name: 'Retry', already: false });
  assert.equal(root.children.length, 0); store.close();
});
test('default save failure never attempts custom write; cancel and retry are safe', async () => {
  const root = new Node('div'); let defaults = 0, custom = 0;
  const api = { getCustomNotebooks: async () => [{ id: 'book', name: 'Book' }],
    addNotebookEntry: async () => { custom++; }, save: async () => { defaults++; throw new Error('offline'); } };
  openNotebookPicker(root, api, 'cn', '1'); await tick();
  const c = controls(root.children[0]); c.select.value = 'book'; c.save.click(); await tick();
  assert.match(c.status.textContent, /could not confirm saving to Saved words/i);
  assert.match(c.status.textContent, /personal notebook was not attempted/);
  assert.equal(custom, 0); assert.equal(defaults, 1); assert.equal(c.save.disabled, false);
  c.cancel.click(); assert.equal(root.children.length, 0);
  openNotebookPicker(root, api, 'cn', '1'); await tick(); controls(root.children[0]).cancel.click();
  assert.equal(defaults, 1); assert.equal(custom, 0);
});

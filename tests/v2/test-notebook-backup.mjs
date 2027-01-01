import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
const source = await readFile(new URL('../../static/v2/storage.js', import.meta.url), 'utf8');
const { createStorage } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
globalThis.localStorage = { setItem() {}, getItem() { return null; } };
globalThis.google = { accounts: { oauth2: { initTokenClient(x) { return { requestAccessToken() { x.callback({ access_token: 'account', expires_in: 3600 }); } }; } } } };
const files = []; let onPost, n = 0;
const metadata = ({ body, ...rest }) => rest;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input), path = url.pathname;
  if (path === '/drive/v3/about') return Response.json({ user: { permissionId: 'account' } });
  if (path === '/drive/v3/files') return Response.json({ files: files.map(metadata) });
  if (path === '/upload/drive/v3/files') {
    const boundary = /boundary=(.+)$/.exec(init.body.type)[1], parts = (await init.body.text()).split(`--${boundary}`);
    const parse = part => JSON.parse(part.slice(part.indexOf('\r\n\r\n') + 4, -2));
    const meta = parse(parts[1]), body = parse(parts[2]);
    const f = { id: `f${++n}`, name: meta.name, version: '1', trashed: false, body }; files.push(f);
    if (onPost) await onPost();
    return Response.json(metadata(f));
  }
  const f = files.find(file => file.id === path.split('/').pop());
  return f ? Response.json(url.searchParams.get('alt') === 'media' ? f.body : metadata(f)) : new Response('', { status: 404 });
};

test('notebook-only backup, dirty tracking, exact restore and concurrent edits', async () => {
  const a = createStorage(), b = createStorage(); await a.signIn();
  await a.save('ja', 'cat');
  const original = await a.getNotebook();
  const first = await a.backupLearning();
  assert.equal(first.status, 'backed-up'); assert.deepEqual(files[0].body.notebook, original);
  assert.equal((await a.learningStatus()).dirty, false);
  assert.equal((await a.backupLearning()).status, 'up-to-date');
  await b.save('cn', 42); assert.equal((await a.learningStatus()).dirty, true);
  onPost = () => b.save('ko', 'dog');
  const second = await a.backupLearning(); onPost = null;
  assert.equal(second.status, 'backed-up-local-changed');
  assert.equal((await a.learningStatus()).dirty, true);
  const preview = await a.previewLearningRestore(first.fileId);
  assert.equal(preview.notebookIncluded, true); assert.deepEqual(preview.notebook, original);
  await b.save('cn', 99);
  await assert.rejects(a.restoreLearning(preview.previewId, { confirm: true }), e => e.code === 'LOCAL_CHANGED');
  const p = await a.previewLearningRestore(first.fileId);
  const restored = await a.restoreLearning(p.previewId, { confirm: true });
  assert.equal(restored.notebookRestored, true); assert.deepEqual(await a.getNotebook(), original);
  assert.equal((await a.learningStatus()).dirty, false);
  a.close(); b.close();
});

test('legacy snapshots preserve notebook and malformed notebook is rejected', async () => {
  const a = createStorage(); await a.signIn();
  const notebook = await a.getNotebook();
  const legacy = { id: 'legacy', name: 'goldfish_learning_v1.json', version: '1', trashed: false,
    body: { schemaVersion: 1, snapshotId: '0123456789abcdef', createdAt: '2020-01-01T00:00:00Z', state: { legacy: true } } };
  files.push(legacy);
  const p = await a.previewLearningRestore('legacy');
  assert.equal(p.notebookIncluded, false); assert.equal(p.notebook, null);
  await a.save('ko', 1); // A legacy restore deliberately does not conflict with notebook-only changes.
  const current = await a.getNotebook();
  const result = await a.restoreLearning(p.previewId, { confirm: true });
  assert.equal(result.notebookRestored, false); assert.deepEqual(await a.getNotebook(), current);
  assert.ok(current.length > notebook.length); assert.deepEqual(await a.loadLearning(), { legacy: true });
  assert.equal((await a.learningStatus()).dirty, true);
  legacy.body.notebook = [{ id: 1, language: 'cn', word_id: 5 }, { id: 2, language: 'cn', word_id: 5 }];
  await assert.rejects(a.previewLearningRestore('legacy'), e => e.code === 'INVALID_BACKUP');
  assert.deepEqual(await a.getNotebook(), current);
  a.close();
});

test('failed notebook write reports partial restore without clearing notebook', async () => {
  const a = createStorage(); await a.signIn();
  const target = files.find(file => file.id === 'f1');
  await a.save('cn', 'keep');
  const before = await a.getNotebook(), preview = await a.previewLearningRestore(target.id);
  const originalAdd = IDBObjectStore.prototype.add;
  IDBObjectStore.prototype.add = function (...args) {
    if (this.name === 'note') throw new Error('simulated write failure');
    return originalAdd.apply(this, args);
  };
  try {
    await assert.rejects(a.restoreLearning(preview.previewId, { confirm: true }), e => e.code === 'PARTIAL_RESTORE');
  } finally { IDBObjectStore.prototype.add = originalAdd; }
  assert.deepEqual(await a.getNotebook(), before);
  assert.equal((await a.learningStatus()).dirty, true);
  a.close();
});

test('Jōyō character skips survive learning snapshot backup and restore', async () => {
  const a = createStorage({ joyoKanji: '猫𠮟' }); await a.signIn();
  try {
    await a.setJoyoEntrySkipped('𠮟', true);
    const backup = await a.backupLearning();
    assert.deepEqual(files.find(f => f.id === backup.fileId).body.state.v2Notebooks.joyoSkips, ['𠮟']);
    await a.setJoyoEntrySkipped('𠮟', false);
    const preview = await a.previewLearningRestore(backup.fileId);
    await a.restoreLearning(preview.previewId, { confirm: true });
    assert.equal((await a.getJoyoNotebook()).entries[1].skipped, true);
  } finally { a.close(); }
});

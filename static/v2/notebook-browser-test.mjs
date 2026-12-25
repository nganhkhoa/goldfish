import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const root = new URL('./', import.meta.url);
const server = createServer(async (req, res) => {
  try {
    if (req.url === '/') { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><link rel="stylesheet" href="/notebook.css"><div id="root"></div>'); return; }
    if (!['/notebook.js', '/storage.js', '/notebook.css'].includes(req.url)) { res.writeHead(404).end(); return; }
    res.setHeader('Content-Type', req.url.endsWith('.css') ? 'text/css' : 'text/javascript'); res.end(await readFile(new URL('.' + req.url, root)));
  } catch (_) { res.writeHead(500).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/opt/brave.com/brave/brave', args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.evaluate(async () => {
    const { createStorage } = await import('/storage.js');
    window.store = createStorage(); await store.getNotebook();
    await new Promise((resolve, reject) => {
      const req = indexedDB.open('Dictionary'); req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result, tx = db.transaction(['cn', 'jp', 'ko', 'note'], 'readwrite');
        tx.objectStore('cn').put({ id: 12, traditional: '你好', pinyin: 'ni3 hao3', meaning: '<img src=x onerror=alert(1)>' });
        tx.objectStore('jp').put({ id: 'cat', word: '猫', furigana: 'ねこ', meaning: 'cat' });
        const notes = tx.objectStore('note');
        notes.add({ language: 'cn', word_id: 12, date_added: '2020-01-01', tags: ['greeting'], memory_level: 7, interval: 99, nextReview: 123 });
        notes.add({ language: 'ja', word_id: 'cat', date_added: '2021-01-01', tags: ['animal'] });
        notes.add({ language: 'jp', word_id: 'cat', date_added: '2022-01-01', tags: ['legacy duplicate'] });
        notes.add({ language: 'ko', word_id: 'missing', tags: [] });
        notes.add({ language: '__proto__', word_id: 'unknown', tags: [] });
        tx.oncomplete = () => { db.close(); resolve(); }; tx.onabort = () => reject(tx.error);
      };
    });
    window.before = await store.getNotebook();
    const { mountNotebook } = await import('/notebook.js');
    window.mountNotebook = mountNotebook;
    window.lang = 'cn';
    window.api = { ...store, language: () => lang, entryUrl: (language, id) => `#/entry/${language}/${encodeURIComponent(id)}` };
    window.remount = language => { if (window.cleanup) cleanup(); window.lang = language; window.cleanup = mountNotebook(document.querySelector('#root'), api); };
    remount('cn');
  });
  await page.getByText('2 saved words match.').waitFor();
  assert.equal(await page.getByLabel('Flip cards').inputValue(), 'click');
  const firstCard = page.locator('.notebook-flip').first();
  assert.equal(await firstCard.getAttribute('aria-pressed'), 'false');
  assert.equal(await firstCard.locator('.notebook-back').isVisible(), false);
  await firstCard.click();
  assert.equal(await firstCard.getAttribute('aria-pressed'), 'true');
  assert.equal(await firstCard.locator('.notebook-back').textContent(), '<img src=x onerror=alert(1)>');
  await firstCard.click();
  await page.getByLabel('Flip cards').selectOption('hover');
  await firstCard.hover();
  assert.equal(await firstCard.getAttribute('aria-pressed'), 'true');
  await page.getByLabel('Flip cards').hover();
  assert.equal(await firstCard.getAttribute('aria-pressed'), 'false');
  await page.getByLabel('Flip cards').selectOption('click');
  assert.equal(await page.locator('.notebook-item').count(), 2);
  assert.equal(await page.locator('img').count(), 0);
  assert.equal(await page.locator('.notebook-item a').first().getAttribute('href'), '#/entry/cn/12');
  assert.equal(await page.locator('.pinyin').first().textContent(), 'nǐ hǎo');
  assert.equal(await page.locator('.pinyin .tone-3').count(), 2);
  assert.equal(await page.getByText('Other / unknown language').count(), 1);
  assert.equal(await page.locator('.notebook-list').evaluate(el => getComputedStyle(el).display), 'grid');
  const cards = await page.locator('.notebook-item').evaluateAll(els => els.map(el => el.getBoundingClientRect().top));
  assert.equal(cards[0], cards[1]);
  assert.deepEqual(await page.evaluate(() => store.getNotebook()), await page.evaluate(() => window.before));
  await page.getByLabel('Search saved words').fill('greeting');
  assert.equal(await page.locator('.notebook-item').count(), 1);
  await page.getByLabel('Search saved words').fill('ねこ');
  assert.equal(await page.locator('.notebook-item').count(), 0);
  await page.evaluate(() => remount('jp'));
  await page.getByText('2 saved words match.').waitFor();
  await page.getByLabel('Search saved words').fill('ねこ');
  assert.equal(await page.locator('.notebook-item').count(), 1);
  assert.equal(await page.locator('.notebook-item a').getAttribute('href'), '#/entry/jp/cat');
  await page.locator('.notebook-item summary').click();
  await page.getByRole('button', { name: 'Remove 猫 from notebook' }).click();
  assert.equal((await page.evaluate(() => store.getNotebook())).length, 5);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.locator('.notebook-item summary').click();
  await page.getByRole('button', { name: 'Remove 猫 from notebook' }).click();
  assert.equal(await page.getByText(/Remove all 2 saved records.*learning metadata/).count(), 1);
  await page.getByRole('button', { name: 'Confirm removal' }).click();
  await page.getByText('Saved word removed from the notebook.').waitFor();
  assert.deepEqual(await page.evaluate(() => store.getNotebook()), (await page.evaluate(() => window.before)).filter(r => !['jp', 'ja'].includes(r.language)));
  await page.evaluate(() => remount('ko'));
  await page.getByText('Dictionary is not installed. This saved record is unchanged.').waitFor();
  await page.evaluate(() => {
    cleanup(); let release;
    window.release = () => release([{language:'cn',word_id:12}]);
    window.cleanup = mountNotebook(document.querySelector('#root'), { language: () => 'cn', getNotebook: () => new Promise(r => { release = r; }), getEntries: async () => [], unsave: async () => {} });
    cleanup(); document.querySelector('#root').textContent = 'Next view'; window.release();
  });
  await page.waitForTimeout(50);
  assert.equal(await page.locator('#root').textContent(), 'Next view');
  await page.evaluate(() => {
    window.cleanup = mountNotebook(document.querySelector('#root'), { language: () => 'cn', getNotebook: async () => [{language:'cn',word_id:1}], getEntries: async () => { throw Error('failed'); }, unsave: async () => { throw Error('failed'); } });
  });
  await page.getByText(/Dictionary could not be loaded/).waitFor();
  await page.locator('summary').click();
  await page.getByRole('button', {name: 'Remove 1 from notebook'}).click();
  await page.getByRole('button', {name: 'Confirm removal'}).click();
  await page.getByText(/Could not remove this word/).waitFor();
  assert.equal(await page.locator('.notebook-item').count(), 1);
  await page.evaluate(() => {
    cleanup();
    window.removed = [];
    window.cleanup = mountNotebook(document.querySelector('#root'), {
      language: () => 'cn',
      getNotebook: async () => [{language:'cn',word_id:1}, {language:'cn',word_id:'1'}, ...Array.from({length: 23}, (_, i) => ({language:'cn',word_id:i + 2}))],
      getEntries: async () => [{id:1,simplified:'一',meaning:'one'}, {id:'1',simplified:'壹',meaning:'one'}],
      unsave: async (lang, id) => { removed.push([lang,id]); return true; },
      entryUrl: (lang, id) => `#/entry/${lang}/${id}`
    });
  });
  await page.getByText('25 saved words match.').waitFor();
  assert.equal(await page.locator('.notebook-item').count(), 25);
  assert.equal(await page.locator('.notebook-item a').count(), 0);
  assert.equal(await page.getByText(/ambiguous IDs/).count(), 2);
  await page.locator('.notebook-item').nth(1).locator('summary').click();
  await page.getByRole('button', { name: 'Remove 壹 from notebook' }).click();
  await page.getByRole('button', { name: 'Confirm removal' }).click();
  await page.getByText('Saved word removed from the notebook.').waitFor();
  assert.deepEqual(await page.evaluate(() => removed), [['cn', '1']]);
  assert.equal(await page.locator('.notebook-item').count(), 24);
  assert.equal(await page.getByRole('button', {name:'Next'}).count(), 0);
  const beforeShuffle = await page.locator('.notebook-item .notebook-word').allTextContents();
  await page.evaluate(() => { Math.random = () => 0; });
  await page.getByRole('button', {name:'Shuffle'}).click();
  const afterShuffle = await page.locator('.notebook-item .notebook-word').allTextContents();
  assert.notDeepEqual(afterShuffle, beforeShuffle);
  assert.deepEqual([...afterShuffle].sort(), [...beforeShuffle].sort());
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.getByRole('button', {name:'↑ Back to top'}).waitFor();
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.getByRole('button', {name:'↑ Back to top'}).click();
  await page.waitForFunction(() => window.scrollY === 0);
  await page.setViewportSize({ width: 280, height: 700 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  console.log('Notebook browser tests passed: responsive grid, selected language, real storage, aliases, search, shuffling, back-to-top, safety, identity, unresolved notes, failures and cleanup.');
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}

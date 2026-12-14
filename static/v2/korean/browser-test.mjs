// Optional integration check: node static/v2/korean/browser-test.mjs
// Requires playwright-core and its Chromium browser to be installed locally.
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import path from 'node:path';

const root = path.resolve('static/v2');
const server = createServer(async (req, res) => {
  try {
    const relative = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '');
    const file = path.resolve(root, relative || 'index.html');
    if (!file.startsWith(root + path.sep)) throw new Error('Invalid path');
    const body = await readFile(file);
    res.setHeader('Content-Type', file.endsWith('.html') ? 'text/html' : file.endsWith('.js') ? 'text/javascript' : file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
    res.end(body);
  } catch (_) { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const host = `http://127.0.0.1:${server.address().port}`;
  await page.goto(host + '/index.html');
  const result = await page.evaluate(async () => {
    const { analyzeKorean, disposeKoreanAnalyzer } = await import('/korean-morphology.js');
    const strings = ['😀 학교에서 밥을 먹었어요. 아파서 공부했어요!', '  \n한글  ', '', '남극과 북극은 녹지 않아.', '녹지는 않아요\n했어요'];
    const responses = await Promise.all(strings.map(analyzeKorean));
    disposeKoreanAnalyzer();
    return { strings, responses };
  });
  for (let i = 0; i < result.strings.length; i++) {
    const text = result.strings[i], response = result.responses[i];
    assert.equal(response.available, true, response.reason);
    let index = 0;
    for (const token of response.tokens) {
      assert.equal(token.start, index);
      assert.equal(token.surface, text.slice(token.start, token.end));
      index = token.end;
    }
    assert.equal(index, text.length);
  }
  const lemmas = result.responses[0].tokens.map(t => t.basicForm);
  for (const lemma of ['학교', '먹다', '아프다', '공부하다']) assert.ok(lemmas.includes(lemma), lemma);
  const pairs = tokens => tokens.map(({ surface, basicForm }) => [surface, basicForm]);
  assert.deepEqual(pairs(result.responses[3].tokens), [
    ['남극', '남극'], ['과', null], [' ', null], ['북극', '북극'], ['은', null],
    [' ', null], ['녹지', '녹다'], [' ', null], ['않아', '않다'], ['.', null]
  ]);
  assert.deepEqual(pairs(result.responses[4].tokens), [
    ['녹지', '녹다'], ['는', null], [' ', null], ['않아요', '않다'], ['\n', null], ['했어요', '하다']
  ]);
  // A blocked model must fail gracefully; removal of the blockage permits retry.
  await page.route('**/korean/models/base.gmdl', route => route.abort());
  const failed = await page.evaluate(async () => (await import('/korean-morphology.js')).analyzeKorean('안녕'));
  assert.equal(failed.available, false);
  await page.unroute('**/korean/models/base.gmdl');
  const retried = await page.evaluate(async () => (await import('/korean-morphology.js')).analyzeKorean('안녕'));
  assert.equal(retried.available, true, retried.reason);
  console.log('Chromium integration passed: real worker/WASM, coverage, lemmas, concurrent calls, failed fetch and retry.');
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}

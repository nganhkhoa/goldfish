// Optional integration test: node static/v2/chinese/test-browser.mjs
// Requires playwright-core and a Chromium-family browser (CHROME_PATH optional).
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = new URL('../', import.meta.url);
let blockWasm = false, blockDict = false, badDict = false;
const server = http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path.includes('..') || (blockWasm && path.endsWith('.wasm')) || (blockDict && path.endsWith('/dict.txt'))) {
    res.writeHead(404).end(); return;
  }
  if (badDict && path.endsWith('/dict.txt')) { res.end('中文 not-a-frequency'); return; }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const data = await readFile(fileURLToPath(new URL('.' + path, root)));
    res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : path.endsWith('.wasm') ? 'application/wasm' : 'text/plain; charset=utf-8');
    res.end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/opt/brave.com/brave/brave', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/chinese/worker.js`);
  const samples = [
    '我来到北京清华大学。', '我來到臺灣大學學習中文。',
    '中华人民共和国武汉市长江大桥', '你好，世界！  hello\n𠮷🐟。',
    '\ud800你好\udc00x\ud800\ud800\udc00', '\r\n\t   ', '<script>&\u0000',
    'ภาษาไทย 日本語 한글 123.45', ''
  ];
  // Include difficult mixed strings, supplementary code points and lone surrogates.
  let seed = 731;
  const alphabet = ['中', '文', 'a', ' ', '\n', '🐟', '\ud800', '\udc00', '。', '\u0000'];
  for (let i = 0; i < 200; i++) {
    let sample = '';
    for (let j = 0; j < 30; j++) { seed = (seed * 1664525 + 1013904223) >>> 0; sample += alphabet[seed % alphabet.length]; }
    samples.push(sample);
  }
  const result = await page.evaluate(async samples => {
    const api = await import('/chinese-morphology.js');
    const started = performance.now();
    const outputs = await Promise.all(samples.map(api.analyzeChinese));
    const elapsed = performance.now() - started;
    let badType = false;
    try { await api.analyzeChinese(null); } catch (e) { badType = e instanceof TypeError; }
    api.disposeChineseAnalyzer();
    return { outputs, elapsed, badType };
  }, samples);
  assert(result.badType);
  result.outputs.forEach((output, i) => {
    assert.equal(output.available, true, JSON.stringify({ sample: samples[i], output }));
    let offset = 0;
    for (const token of output.tokens) {
      assert.equal(token.start, offset);
      assert(token.end > token.start);
      assert.equal(token.surface, samples[i].slice(token.start, token.end));
      assert.equal(token.basicForm, null);
      offset = token.end;
    }
    assert.equal(offset, samples[i].length);
  });
  console.log('Samples:', result.outputs.slice(0, 3).map(r => r.tokens.map(t => t.surface)));
  console.log(`Cold dictionary load and ${samples.length} samples: ${Math.round(result.elapsed)}ms`);
  assert(result.outputs[0].tokens.some(t => t.surface === '清华大学'));
  assert(result.outputs[1].tokens.some(t => t.surface === '臺灣大學'));
  blockDict = true;
  const fallback = await page.evaluate(async () => (await import('/chinese-morphology.js')).analyzeChinese('南京市长江大桥'));
  assert.equal(fallback.available, true);
  console.log('Embedded dictionary fallback:', fallback.tokens.map(t => t.surface));
  await page.evaluate(async () => (await import('/chinese-morphology.js')).disposeChineseAnalyzer());
  blockWasm = true;
  const failure = await page.evaluate(async () => (await import('/chinese-morphology.js')).analyzeChinese('中文'));
  assert.equal(failure.available, false);
  blockWasm = false; blockDict = false;
  const retry = await page.evaluate(async () => (await import('/chinese-morphology.js')).analyzeChinese('中文'));
  assert.equal(retry.available, true);
  await page.evaluate(async () => (await import('/chinese-morphology.js')).disposeChineseAnalyzer());
  badDict = true;
  const corrupted = await page.evaluate(async () => (await import('/chinese-morphology.js')).analyzeChinese('中文'));
  assert.equal(corrupted.available, false);
  badDict = false;
  const recovered = await page.evaluate(async () => (await import('/chinese-morphology.js')).analyzeChinese('中文'));
  assert.equal(recovered.available, true);
  console.log('Load failure, retry, fallback, malformed dictionary and alignment checks passed.');
} finally {
  if (browser) await browser.close();
  server.close();
}

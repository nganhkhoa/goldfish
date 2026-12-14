// Optional end-to-end reader test; start Elm Land on port 1234 first.
// Requires playwright-core and a Chromium-family browser.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const browser = await chromium.launch({headless: true, executablePath: process.env.CHROME_PATH || '/opt/brave.com/brave/brave', args: ['--no-sandbox']});
try {
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:1234/v2/index.html');
  for (const sample of [
    { lang: 'ko', text: '😀 학교에서 밥을 먹었어요.\n아파서 공부했어요!', lemma: '먹다', surface:'먹', meaning: 'eat' },
    { lang: 'ko', text: '남극과 북극은 녹지 않아.', lemma: '녹다', surface:'녹지', meaning: 'melt' },
    { lang: 'cn', text: '我来到北京清华大学。\n我來到臺灣大學學習中文。', lemma: '清华大学', meaning: 'Tsinghua University' },
  ]) {
    await page.evaluate(async sample => {
      const { mountReader } = await import('/v2/reader.js');
      document.body.innerHTML = '<main id="test"></main>';
      window.favoriteCalls = []; window.spokenSentences = [];
      window.confirm = () => true;
      window.SpeechRecognition = class { start() { queueMicrotask(() => { this.onstart?.(); const item = [{transcript: 'test'}]; item.isFinal = true; this.onresult?.({results:[item]}); this.onend?.(); }); } abort() {} stop() {} };
      window.Translator = { availability: async () => 'available', create: async () => ({translate: async () => 'Test translation', destroy() {}}) };
      window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
      Object.defineProperty(window, 'speechSynthesis', {configurable: true, value: {cancel() {}, getVoices: () => [{localService:true, lang:sample.lang === 'cn' ? 'zh-CN' : 'ko-KR'}], speak: u => window.spokenSentences.push(u.text), addEventListener() {}, removeEventListener() {}}});
      await mountReader(document.querySelector('#test'), {
        language: () => sample.lang,
        getEntries: async () => sample.lang === 'ko'
          ? [{ id:'eat', word:'먹다', meaning:'eat' }, {id:'melt', word:'녹다', meaning:'melt'}]
          : [{ id:'uni', simplified:'清华大学', traditional:'清華大學', meaning:'Tsinghua University' }],
        notify() {}, isSaved: async () => false, save: async (lang, id) => { window.favoriteCalls.push(['save', lang, id]); }, unsave: async (lang, id) => { window.favoriteCalls.push(['unsave', lang, id]); },
      });
      document.querySelector('textarea').value = sample.text;
      [...document.querySelectorAll('button')].find(b => b.textContent === 'Analyze text').click();
    }, sample);
    await page.waitForFunction(() => document.querySelector('.r-status')?.textContent.startsWith('Ready.'), null, {timeout: 120000});
    const status = await page.locator('.r-status').first().textContent();
    assert.equal(status, 'Ready.');
    assert.equal(await page.locator('.r-passage').textContent(), sample.text);
    assert.equal(await page.locator('.v2-reader select').count(), 0);
    const firstRow = page.locator('.r-sentence').first();
    for (const cls of ['r-speak', 'r-compare', 'r-translate']) assert.equal(await firstRow.locator('.' + cls).count(), 1);
    const toolBox = await firstRow.locator('.r-tools').boundingBox(), textBox = await firstRow.locator('.r-sentence-text').boundingBox();
    assert.ok(toolBox.x + toolBox.width <= textBox.x);
    await firstRow.locator('.r-translate').click();
    await firstRow.getByText('Translation: Test translation').waitFor();
    await firstRow.locator('.r-compare').click();
    await firstRow.getByText(/Heard: test/).waitFor();
    await page.locator('.r-speak').last().click();
    const spoken = await page.evaluate(() => window.spokenSentences);
    assert.equal(spoken.length, 1);
    assert.ok(sample.text.endsWith(spoken[0]));
    assert.equal(await page.locator('[role=dialog] .r-speak').count(), 0);
    const selected = page.locator('.r-token').filter({hasText: sample.lang === 'ko' ? sample.surface : '清华大学'}).first();
    assert.ok(await selected.count(), status);
    await selected.click();
    assert.match(await page.locator('[aria-label="Dictionary meaning"]').textContent(), new RegExp(sample.meaning));
    await page.getByRole('button', {name: '☆ Favorite'}).click();
    await page.getByRole('button', {name: '★ Favorited'}).click();
    assert.deepEqual((await page.evaluate(() => window.favoriteCalls)).map(call => call[0]), ['save', 'unsave']);
    if (sample.lang === 'ko') { assert.match(await page.locator('[aria-label="Dictionary meaning"]').textContent(), new RegExp(sample.lemma)); if (sample.surface === '녹지') assert.equal(await selected.textContent(), '녹지'); }
    assert.equal(await page.getByRole('dialog', {name:'Word meaning'}).count(), 1);
    await page.keyboard.press('Escape'); assert.equal(await page.getByRole('dialog', {name:'Word meaning'}).count(), 0);
    console.log(`${sample.lang}: ${status} lookup and passage preservation passed`);
  }
} finally { await browser.close(); }

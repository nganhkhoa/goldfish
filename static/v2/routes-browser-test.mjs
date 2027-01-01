// Requires running local server and playwright-core; uses an isolated browser profile.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH || '/opt/brave.com/brave/brave', args:['--no-sandbox']});
try {
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:1234/v2/index.html');
  await page.getByRole('link', {name:'Open dictionary settings'}).waitFor();
  await page.getByRole('link', {name:'Open dictionary settings'}).click();
  await page.getByRole('heading', {name:'Settings'}).waitFor();
  assert.equal(await page.locator('#update-japanese').isDisabled(), true);
  await page.locator('[data-view=search]').click();
  await page.evaluate(async () => {
    const {createStorage} = await import('/v2/storage.js');
    const store = createStorage(); await store.getEntries('cn'); store.close();
    await new Promise((resolve,reject) => {
      const req=indexedDB.open('Dictionary'); req.onerror=()=>reject(req.error); req.onsuccess=()=>{
        const db=req.result, tx=db.transaction(['cn','jp','ko'],'readwrite');
        tx.objectStore('cn').put({id:123,simplified:'你好',traditional:'你好',pinyin:'ni3 hao3',meaning:'hello'});
        tx.objectStore('jp').put({id:'食べる',word:'食べる',meaning:'eat'});
        tx.objectStore('ko').put({id:'먹다',word:'먹다',meaning:'eat'});
        tx.oncomplete=()=>{db.close();resolve()}; tx.onerror=()=>reject(tx.error);
      };
    });
  });
  await page.reload();
  assert.equal(await page.locator('#setup').isVisible(), false);
  assert.equal(await page.locator('#update-japanese').count(), 0);
  await page.locator('[data-view=settings]').click();
  await page.getByRole('heading', {name:'Settings'}).waitFor();
  await page.getByText('Installed entries: Chinese 1, Japanese 1, Korean 1.').waitFor();
  assert.equal(await page.locator('#update-japanese').isEnabled(), true);
  assert.equal(await page.locator('.intro .language').isVisible(), false);
  await page.reload();
  await page.getByRole('heading', {name:'Settings'}).waitFor();
  await page.goBack();
  await page.locator('input[type=search]').waitFor();
  await page.locator('input[type=search]').fill('你好'); await page.locator('.search-form button[type=submit]').click();
  await page.locator('.search-result a[data-route]').waitFor();
  assert.match(page.url(), /q=/);
  await page.locator('.search-result a[data-route]').click();
  await page.getByText('Chinese dictionary entry').waitFor();
  assert.match(page.url(), /#\/entry\/cn\/123/);
  await page.reload(); await page.getByText('Chinese dictionary entry').waitFor();
  assert.ok(await page.getByText('hello',{exact:true}).count());
  await page.getByRole('button', {name:'Save to notebook', exact:true}).click();
  await page.getByRole('button', {name:'Save to Saved words'}).click();
  await page.getByRole('button', {name:'Remove from Saved words'}).click();
  await page.getByRole('button', {name:'Cancel', exact:true}).click();
  await page.getByRole('button', {name:'Remove from Saved words'}).click();
  await page.getByRole('button', {name:'Confirm removal'}).click();
  await page.getByRole('button', {name:'Save to notebook', exact:true}).waitFor();
  await page.goBack(); await page.locator('.search-result a[data-route]').waitFor();
  assert.equal(await page.locator('input[type=search]').inputValue(), '你好');
  await page.evaluate(async () => { const {createStorage} = await import('/v2/storage.js'); const store = createStorage(); await store.save('cn', 123); store.close(); });
  await page.locator('[data-view=notebook]').click(); assert.match(page.url(), /#\/notebook/);
  await page.getByRole('heading', {name:'Choose a set'}).waitFor();
  assert.equal(await page.locator('.intro .language').isVisible(), false);
  assert.equal(await page.getByRole('group', {name:'Search & study language'}).count(), 0);
  const card = title => page.locator('.notebook-nav-card').filter({has: page.getByText(title, {exact:true})});
  await card('Saved words').click();
  await card('Japanese saved words').click();
  await page.getByText('No saved Japanese words yet.').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('goldfish-v2-language')), 'cn');
  await page.getByRole('navigation', {name:'Notebook navigation'}).getByRole('button', {name:'Saved words'}).click();
  await card('Chinese saved words').click();
  await page.locator('.notebook-word').getByText('你好', {exact:true}).waitFor();
  const notebookSearch = page.getByPlaceholder('Word, reading, meaning, ID, or tag');
  await notebookSearch.fill('hello');
  await page.reload();
  await page.locator('.notebook-word').getByText('你好', {exact:true}).waitFor();
  assert.equal(await notebookSearch.inputValue(), 'hello');
  // Browser Back/Forward traverses notebook selections without changing routes.
  await page.goBack(); await card('Chinese saved words').waitFor();
  await page.goBack(); await page.getByText('No saved Japanese words yet.').waitFor();
  await page.goForward(); await card('Chinese saved words').waitFor();
  await page.goForward(); await page.locator('.notebook-word').getByText('你好', {exact:true}).waitFor();
  assert.equal(await notebookSearch.inputValue(), 'hello');
  // In-app Back uses the same history, so Forward returns to the selection.
  await page.getByRole('button', {name:'← Back'}).click(); await card('Chinese saved words').waitFor();
  await page.goForward(); await page.locator('.notebook-word').getByText('你好', {exact:true}).waitFor();
  // Visiting an entry and returning must restore the exact notebook selection.
  await page.locator('.notebook-item summary').click();
  await page.getByRole('link', {name:'Open dictionary entry'}).click();
  await page.getByText('Chinese dictionary entry').waitFor();
  await page.goBack(); await page.locator('.notebook-word').getByText('你好', {exact:true}).waitFor();
  assert.equal(await notebookSearch.inputValue(), 'hello');
  // A new branch discards Forward; repeated Back still reaches the previous route.
  await page.getByRole('navigation', {name:'Notebook navigation'}).getByRole('button', {name:'All sets'}).click();
  await page.getByRole('heading', {name:'Choose a set'}).waitFor();
  await page.goBack(); await page.locator('.notebook-word').getByText('你好', {exact:true}).waitFor();
  assert.equal(await notebookSearch.inputValue(), 'hello');
  await page.goBack(); await card('Chinese saved words').waitFor();
  await page.goBack(); await page.getByText('No saved Japanese words yet.').waitFor();
  await page.goBack(); await card('Japanese saved words').waitFor();
  await page.goBack(); await page.getByRole('heading', {name:'Choose a set'}).waitFor();
  await page.goBack(); await page.locator('.search-result a[data-route]').waitFor();
  assert.equal(await page.locator('input[type=search]').inputValue(), '你好');
  await page.goForward(); await page.getByRole('heading', {name:'Choose a set'}).waitFor();
  assert.equal(await page.locator('.intro .language').isVisible(), false);
  // Creation and language selection also participate in browser history.
  await card('Custom notebooks').click();
  await page.waitForTimeout(200); // Collection refresh redraws the form.
  await page.getByPlaceholder('Notebook name').fill('Travel');
  await page.getByRole('button', {name:'Create notebook'}).click();
  await page.getByText('Showing Chinese words only', {exact:false}).waitFor();
  await page.getByLabel('Show and add words in').selectOption('jp');
  await page.getByText('Showing Japanese words only', {exact:false}).waitFor();
  await page.goBack(); await page.getByText('Showing Chinese words only', {exact:false}).waitFor();
  await page.goForward(); await page.getByText('Showing Japanese words only', {exact:false}).waitFor();
  await page.locator('[data-view=reader]').click(); assert.match(page.url(), /#\/reader/);
  await page.getByRole('heading',{name:'Reading'}).waitFor();
  await page.goBack(); await page.getByText('Showing Japanese words only', {exact:false}).waitFor();
  await page.goBack(); await page.getByText('Showing Chinese words only', {exact:false}).waitFor();
  await page.goBack(); await card('Travel').waitFor();
  await page.goForward(); await page.getByText('Showing Chinese words only', {exact:false}).waitFor();
  await page.locator('[data-view=reader]').click(); assert.match(page.url(), /#\/reader/);
  assert.equal(await page.locator('.intro .language').isVisible(), true);
  assert.equal(await page.locator('.intro [data-lang=cn]').getAttribute('aria-pressed'), 'true');
  await page.reload(); await page.getByRole('heading',{name:'Reading'}).waitFor();
  await page.locator('#theme-toggle').click(); const theme = await page.locator('html').getAttribute('data-theme');
  await page.reload(); assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
  console.log('Routes: search, entry, back, reload, reader, and persisted theme passed.');
} finally { await browser.close(); }

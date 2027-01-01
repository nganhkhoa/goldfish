import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = (await readFile('static/v2/app.js', 'utf8')).replace(/^import .*;\n/gm, '');
const html = await readFile('static/v2/index.html', 'utf8');
const css = await readFile('static/v2/style.css', 'utf8');

async function app(initial) {
  let status = structuredClone(initial), installs = 0, updates = 0;
  const store = {
    dictionaryStatus: async () => structuredClone(status),
    installDictionaries: async ({onProgress}) => { installs++; onProgress({language:'cn',phase:'installed',count:1}); status = {ready:true,counts:{cn:1,jp:1,ko:1}}; },
    updateJapaneseDictionary: async ({onProgress}) => { updates++; onProgress({phase:'download',count:1}); status.counts.jp++; return {added:1,existingIds:1,equivalent:0}; },
  };
  class Element {
    constructor() { this.dataset = {}; this.children = {}; this.isConnected = true; this.hidden = false; this.textContent = ''; this.innerHTML = ''; }
    querySelector(selector) { return this.children[selector] ||= new Element(); }
    replaceChildren(child) { this.child = child; }
    setAttribute() {}
  }
  const setup = new Element(), content = new Element(), notice = new Element();
  const document = {body:new Element(), querySelector: s => ({'#setup':setup,'#content':content,'#notice':notice})[s], querySelectorAll: () => [], createElement: () => new Element(), addEventListener() {}};
  const location = {href:'https://example.test/v2/',hash:''};
  const history = {pushState(_a,_b,url) { location.hash = url; location.href = 'https://example.test/v2/' + url; }, replaceState() {}};
  const run = new Function('createStorage','document','location','history','localStorage','window','mountSearch', 'mountLearn', 'mountReader', 'mountNotebook', 'mountEntry', 'presentJapaneseEntry', 'japaneseLevelReadingOverrides', 'japaneseEntryReadingOverrides', 'chineseLevelEntryOverrides', 'chineseLevelWordOverrides', 'koreanLevelWordOverrides', 'hskCharacters', 'hskReadings', 'joyoKanji', 'joyoGrades', 'jlptKanji', 'kanjiOnyomi', `return (async () => { ${source}\nreturn {readRoute, navigate, render, checkDictionaries}; })()`);
  const api = await run(() => store, document, location, history, {getItem:()=>null,setItem(){}}, {addEventListener(){}}, async()=>{}, async()=>{}, async()=>{}, async()=>{}, async()=>{}, x=>x, {},{},{},{},{}, [], {}, '', [], [], {});
  return {api, setup, content, location, get installs(){return installs}, get updates(){return updates}};
}

test('settings route exposes maintenance, not the installed home page', async () => {
  const a = await app({ready:true,counts:{cn:1,jp:1,ko:1}});
  assert.equal(a.setup.hidden, true);
  assert.doesNotMatch(a.setup.innerHTML, /Japanese dictionary update|update-japanese/);
  assert.match(html, /data-view="settings"/);
  assert.match(css, /\.settings\s*\{/);
  a.location.hash = '#/settings?lang=jp';
  assert.equal(a.api.readRoute().view, 'settings');
  await a.api.navigate('#/settings?lang=jp');
  // navigate triggers an asynchronous render; allow status lookup to settle.
  await new Promise(resolve => setTimeout(resolve, 0));
  const settings = a.content.child;
  assert.match(settings.innerHTML, /Dictionary installation/);
  assert.match(settings.innerHTML, /Japanese dictionary maintenance/);
  assert.match(settings.innerHTML, /Learning backup/);
  assert.equal(settings.querySelector('#install').disabled, true);
  assert.equal(settings.querySelector('#update-japanese').disabled, false);
  await settings.querySelector('#update-japanese').onclick();
  assert.equal(a.updates, 1);
  assert.match(settings.querySelector('#update-japanese-status').textContent, /1 added/);
  assert.match(settings.querySelector('.dictionary-counts').textContent, /Japanese 2/);
});

test('uninstalled dictionaries have a settings affordance and can be installed', async () => {
  const a = await app({ready:false,counts:{cn:0,jp:0,ko:0}});
  assert.equal(a.setup.hidden, false);
  assert.match(a.setup.innerHTML, /Open dictionary settings/);
  assert.doesNotMatch(a.setup.innerHTML, /update-japanese/);
  a.api.navigate('#/settings?lang=cn');
  await new Promise(resolve => setTimeout(resolve, 0));
  const settings = a.content.child;
  assert.equal(settings.querySelector('#update-japanese').disabled, true);
  await settings.querySelector('#install').onclick();
  assert.equal(a.installs, 1);
  assert.equal(a.setup.hidden, true);
  assert.equal(settings.querySelector('#install').disabled, true);
  assert.equal(settings.querySelector('#update-japanese').disabled, false);
  assert.match(settings.querySelector('#install-status').textContent, /Installation complete/);
});

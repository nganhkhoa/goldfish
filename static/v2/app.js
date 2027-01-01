import { presentJapaneseEntry } from './japanese-reading.js?v=20261228-4';
import { createStorage } from './storage.js?v=20270102-hsk-fallback-readings';
import { mountSearch } from './search.js';
import { mountLearn } from './learn.js?v=20270102-hsk-fallback-readings';
import { japaneseLevelReadingOverrides, japaneseEntryReadingOverrides } from './jlpt-overrides.js?v=20261228-4';
import { chineseLevelEntryOverrides, chineseLevelWordOverrides, koreanLevelWordOverrides } from './other-level-overrides.js?v=20261228-4';
import { mountReader } from './reader.js';
import { mountEntry } from './entry.js?v=20261228-4';
import { hskCharacters } from './hsk-character-list.js';
import { hskReadings } from './hsk-character-readings.js?v=20270102-hsk-fallback-readings';
import { joyoKanji } from './joyo-kanji-list.js';
import { joyoGrades, jlptKanji } from './japanese-kanji-groups.js';
import { kanjiOnyomi } from './japanese-kanji-onyomi.js';
import { mountNotebook } from './notebook.js?v=20270102-hsk-fallback-readings';

const store = createStorage({ hskCharacters, hskReadings, joyoKanji, joyoGrades, jlptKanji, kanjiOnyomi });
const content = document.querySelector('#content');
const setup = document.querySelector('#setup');
const notice = document.querySelector('#notice');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
let language = localStorage.getItem('goldfish-v2-language') || 'cn';
if (!['cn','jp','ko'].includes(language)) language = 'cn';
let view = 'search', entryId = null, searchQuery = '', cleanup = null, mountGeneration = 0, ready = false;
let currentUrl = location.href;
const entryUrl = (lang, id) => `#/entry/${encodeURIComponent(lang)}/${encodeURIComponent(String(id))}`;
function routeUrl(nextView, lang, id = null, query = '') {
  if (nextView === 'entry') return entryUrl(lang, id);
  const params = new URLSearchParams({ lang });
  if (nextView === 'search' && query) params.set('q', query);
  return `#/${nextView}?${params}`;
}
function readRoute() {
  const raw = location.hash.slice(1);
  if (!raw) return { view: 'search', lang: language, query: '' };
  const [path, query = ''] = raw.split('?', 2);
  const pieces = path.split('/');
  try {
    if (pieces[1] === 'entry' && pieces.length === 4) return { view: 'entry', lang: decodeURIComponent(pieces[2]), id: decodeURIComponent(pieces[3]) };
    const next = pieces[1];
    if (!['search', 'learn', 'reader', 'notebook', 'backup', 'settings'].includes(next) || pieces.length !== 2) return { view: 'search', lang: language, query: '' };
    const params = new URLSearchParams(query);
    return { view: next, lang: ['cn','jp','ko'].includes(params.get('lang')) ? params.get('lang') : language, query: params.get('q') || '' };
  } catch (_) { return { view: 'search', lang: language, query: '' }; }
}
function applyRoute() {
  const route = readRoute(); view = route.view; entryId = route.id ?? null; searchQuery = route.query || '';
  if (['cn','jp','ko'].includes(route.lang)) { language = route.lang; try { localStorage.setItem('goldfish-v2-language', language); } catch (_) {} }
  currentUrl = location.href;
}
function mayNavigate() {
  if (!cleanup?.canNavigate || cleanup.canNavigate()) return true;
  const state = cleanup.navigationState();
  if (state.pending) { notice.textContent = cleanup.navigationMessage(); return false; }
  return confirm(`${cleanup.navigationMessage()}\n\nDiscard the unsaved in-memory changes and leave? You can cancel to retry or export the draft first.`);
}
function navigate(url) {
  if (!mayNavigate()) return;
  history.pushState(null, '', url); applyRoute(); render();
}
// Present known JMdict reading restrictions without rewriting IndexedDB.
async function getEntries(lang) {
  const entries = await store.getEntries(lang);
  if (lang !== 'jp' && lang !== 'ja') return entries;
  return entries.map(e => presentJapaneseEntry(e, japaneseEntryReadingOverrides));
}
// Notebook selections are entries in the same browser history as app routes.
const notebookHistory = {
  read: () => history.state?.goldfishNotebook || null,
  replace: (value, depth = notebookHistory.read()?.depth || 0) => history.replaceState({ ...(history.state || {}), goldfishNotebook: { ...value, depth } }, '', location.href),
  push: value => history.pushState({ goldfishNotebook: { ...value, depth: (notebookHistory.read()?.depth || 0) + 1 } }, '', location.href),
  back: () => history.back()
};
const api = { ...store, notebookHistory, getEntries, levelCorrections: { japaneseLevelReadingOverrides, japaneseEntryReadingOverrides, chineseLevelEntryOverrides, chineseLevelWordOverrides, koreanLevelWordOverrides }, language: () => language, escape: esc, entryUrl, notify: text => { notice.textContent = text; },
  setSearchQuery: query => { if (view !== 'search') return; searchQuery = query; history.replaceState(null, '', routeUrl('search', language, null, query)); currentUrl = location.href; } };
// Learning backup has its own explicit controls; never silently start Drive sync.
delete api.syncLearning;
function setControls() {
  document.body.dataset.view = view;
  document.querySelectorAll('[data-lang]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lang === language)));
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-current', (b.dataset.view === view || (view === 'entry' && b.dataset.view === 'search')) ? 'page' : 'false'));
}
async function render() {
  const generation = ++mountGeneration;
  cleanup?.(); cleanup = null; notice.textContent = ''; setControls();
  const node = document.createElement('div'); content.replaceChildren(node);
  if (view === 'backup') { mountBackup(node); return; }
  if (view === 'settings') { await mountSettings(node); return; }
  if (!ready && view !== 'notebook') { node.innerHTML = '<p>Install the dictionaries in Settings to begin.</p>'; return; }
  try {
    api.searchQuery = searchQuery;
    const unmount = view === 'entry' ? await mountEntry(node, api, { lang: readRoute().lang, id: entryId }) : await ({ search: mountSearch, learn: mountLearn, reader: mountReader, notebook: mountNotebook })[view](node, api);
    if (generation !== mountGeneration) { if (typeof unmount === 'function') unmount(); return; }
    cleanup = typeof unmount === 'function' ? unmount : null;
  } catch (error) { if (generation === mountGeneration) node.textContent = `Unable to open this view: ${error.message || error}`; }
}
let dictionaryBusy = false;
async function checkDictionaries() {
  try {
    const status = await store.dictionaryStatus(); ready = status.ready;
    setup.hidden = ready;
    setup.innerHTML = ready ? '' : `<section class="setup"><h2>Set up your dictionaries</h2><p>Install the Chinese, Japanese and Korean dictionaries to get started.</p><a data-route href="#/settings?lang=${language}">Open dictionary settings</a></section>`;
    return status;
  } catch (error) {
    setup.hidden = false;
    setup.textContent = `Cannot access local dictionary: ${error.message || error}. Check browser storage and reload.`;
    throw error;
  }
}
async function mountSettings(node) {
  node.innerHTML = `<section class="settings"><h1>Settings</h1><h2>Dictionary installation</h2><p>Install missing Chinese, Japanese and Korean dictionaries into this browser. Existing dictionaries and notebook data are preserved. Downloads require network access and browser storage.</p><p class="dictionary-counts" role="status">Checking dictionaries…</p><button id="install" type="button">Install missing dictionaries</button><p id="install-status" role="status" aria-live="polite"></p><h2>Japanese dictionary maintenance</h2><p>Optionally download missing JMdict entries. This adds entries without replacing existing ones; notebook and learning progress are preserved. Requires network access and storage. Reopen a view to see additions.</p><button id="update-japanese" type="button">Add missing Japanese entries</button><p id="update-japanese-status" role="status" aria-live="polite"></p><h2>Learning and notebook</h2><p>Manage backups and restores in <a data-route href="#/backup?lang=${language}">Learning backup</a>.</p></section>`;
  const install = node.querySelector('#install'), update = node.querySelector('#update-japanese');
  const counts = node.querySelector('.dictionary-counts');
  let status;
  const controls = () => { install.disabled = dictionaryBusy || !status || status.ready; update.disabled = dictionaryBusy || !status?.counts.jp; };
  const refresh = async () => {
    status = await checkDictionaries();
    counts.textContent = `Installed entries: Chinese ${status.counts.cn.toLocaleString()}, Japanese ${status.counts.jp.toLocaleString()}, Korean ${status.counts.ko.toLocaleString()}.`;
    controls();
  };
  controls();
  try { await refresh(); } catch (error) { counts.textContent = `Cannot access local dictionary: ${error.message || error}. Check browser storage and reload.`; return; }
  install.onclick = async () => {
    if (dictionaryBusy) return;
    dictionaryBusy = true; controls();
    const line = node.querySelector('#install-status'); line.textContent = 'Starting download…';
    try {
      await store.installDictionaries({onProgress: p => { line.textContent = `${p.language.toUpperCase()}: ${p.phase} ${p.count.toLocaleString()} entries`; }});
      await refresh();
      line.textContent = 'Installation complete. Reopen a view to use the dictionaries.';
    } catch (error) {
      line.textContent = `Installation failed: ${error.message || error}. Existing data was not erased; retry when ready.`;
      try { await refresh(); } catch (_) { /* retain the installation error */ }
    } finally { dictionaryBusy = false; controls(); if (!node.isConnected && view === 'settings') render(); }
  };
  update.onclick = async () => {
    if (dictionaryBusy) return;
    dictionaryBusy = true; controls();
    const line = node.querySelector('#update-japanese-status'); line.textContent = 'Starting Japanese dictionary download…';
    try {
      const result = await store.updateJapaneseDictionary({onProgress: p => { line.textContent = `${p.phase === 'download' ? 'Downloaded' : 'Comparing'} ${p.count.toLocaleString()} Japanese entries…`; }});
      line.textContent = `Update complete: ${result.added.toLocaleString()} added, ${result.existingIds.toLocaleString()} already present by ID, ${result.equivalent.toLocaleString()} matched existing legacy entries. Reopen a view to see additions.`;
      try { await refresh(); } catch (_) { /* additions succeeded; keep the result visible */ }
    } catch (error) { line.textContent = `Japanese update failed: ${error.message || error}. No changes from this update were saved; you can retry.`; }
    finally { dictionaryBusy = false; controls(); if (!node.isConnected && view === 'settings') render(); }
  };
}
function mountBackup(node) {
  node.innerHTML = `<section class="backup"><h1>Learning and notebook backup</h1><p>Learning progress and notebook entries are saved automatically in this browser. Sign in with Google to back them up as separate snapshots in your Drive app data; no local save button is needed. Reading text and dictionary data are not included. Notebook entries reference dictionary IDs, which may differ between installations.</p><p><strong>Snapshots are not merged.</strong> Different devices may have different progress. Each backup creates a separate snapshot; Drive creation time does not prove which contains the most progress. Snapshots accumulate in Drive.</p><div class="actions"><button data-backup="signin">Sign in to Google</button><button data-backup="backup">Back up learning and notebook now</button><button data-backup="list">List backups</button><button data-backup="export">Export local learning only</button><button data-backup="signout">Sign out</button></div><p class="backup-status" role="status" aria-live="polite"></p><div class="backup-list"></div><div class="backup-preview"></div><details><summary>Resolve an uncertain upload</summary><p>Only use this after checking the backup list. An abandoned upload may still appear later; no remote file is deleted.</p><button data-backup="abandon">Abandon pending upload</button></details></section>`;
  const status = node.querySelector('.backup-status'), list = node.querySelector('.backup-list'), preview = node.querySelector('.backup-preview');
  let previewId = null, busy = false;
  node.addEventListener('click', async event => {
    const button = event.target.closest('button[data-backup]'); if (!button || busy) return;
    busy = true;
    if (['preview', 'signin', 'signout'].includes(button.dataset.backup)) { previewId = null; preview.replaceChildren(); }
    node.querySelectorAll('button[data-backup]').forEach(b => { b.disabled = true; });
    status.textContent = 'Working…';
    try {
      switch (button.dataset.backup) {
        case 'signin': await store.signIn(); status.textContent = 'Signed in. Choose Back up learning and notebook now or list existing backups.'; break;
        case 'signout': store.signOut(); list.replaceChildren(); preview.replaceChildren(); status.textContent = 'Signed out of learning backup.'; break;
        case 'backup': { const result = await store.backupLearning(); status.textContent = `Backup: ${result.status}. Other snapshots: ${result.otherSnapshotCount ?? 0}. Snapshots are not merged.`; break; }
        case 'list': { const result = await store.listLearningBackups(); status.textContent = result.orderingNote; list.innerHTML = result.snapshots.length ? `<h2>Available snapshots</h2><ul>${result.snapshots.map(f => `<li>${esc(f.createdTime || 'Unknown date')} · ${esc(f.name)}${f.duplicateOperation ? ' · duplicate operation' : ''} <button data-backup="preview" data-id="${esc(f.id)}">Preview</button></li>`).join('')}</ul>` : '<p>No learning backups found.</p>'; break; }
        case 'preview': { const p = await store.previewLearningRestore(button.dataset.id); previewId = p.previewId; const profiles = Object.keys(p.state?.v2Learning?.profiles || {}); const notebook = p.notebookIncluded ? `This snapshot contains ${p.notebook.length} notebook entries and will replace your current notebook.` : 'This older snapshot does not contain a notebook; your current notebook will be kept.'; preview.innerHTML = `<h2>Restore preview</h2><p>Snapshot ${esc(p.createdAt)}. Learning languages: ${esc(profiles.join(', ') || 'none')}. Restoring replaces this browser’s current learning progress. ${esc(notebook)} Nothing is merged. Dictionary data is not included, so notebook entries may not resolve on another installation.</p><button data-backup="restore">Restore this snapshot</button>`; status.textContent = 'Preview loaded. Back up current learning and notebook to Drive first if needed; local JSON export contains learning only and cannot currently be imported.'; break; }
        case 'restore': if (previewId && confirm('Replace local learning progress and, if included in the preview, the notebook with this snapshot? Nothing is merged. This cannot be undone. Back up your current data to Drive first if needed.')) { await store.restoreLearning(previewId,{confirm:true}); previewId = null; preview.replaceChildren(); status.textContent = 'Snapshot restored. Reopen Learn and Notebook to see the restored data.'; } else status.textContent = 'Restore cancelled.'; break;
        case 'abandon': if (confirm('Abandon this pending upload? It might still appear later in Drive.')) { await store.abandonPendingLearningBackup({confirm:true}); status.textContent = 'Pending operation cleared locally; inspect backups before retrying.'; } else status.textContent = 'Cancelled.'; break;
        case 'export': { const data = await store.loadLearning(); const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'})); const a=document.createElement('a'); a.href=url; a.download='goldfish-learning-local.json'; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000); status.textContent='Local learning exported. Keep the file private.'; break; }
      }
    } catch (error) { status.textContent = error.message || String(error); }
    finally { busy = false; node.querySelectorAll('button[data-backup]').forEach(b => { b.disabled = false; }); }
  });
}
document.addEventListener('click', event => {
  const link = event.target.closest('a[data-route]');
  if (link) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
    event.preventDefault(); navigate(link.href); return;
  }
  const target = event.target.closest('[data-view],[data-lang]'); if (!target) return;
  const nextView = target.dataset.view || (view === 'entry' ? 'search' : view);
  const nextLang = target.dataset.lang || language;
  if (nextView === view && nextLang === language) return;
  navigate(routeUrl(nextView, nextLang));
});
window.addEventListener('popstate', () => {
  if (!mayNavigate()) { history.pushState(null, '', currentUrl); return; }
  applyRoute(); render();
});
applyRoute(); try { await checkDictionaries(); } catch (_) { /* error is displayed above */ } await render();

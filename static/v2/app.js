import { createStorage } from './storage.js';
import { mountSearch } from './search.js';
import { mountLearn } from './learn.js';
import { mountReader } from './reader.js';

const store = createStorage();
const content = document.querySelector('#content');
const setup = document.querySelector('#setup');
const notice = document.querySelector('#notice');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
let language = localStorage.getItem('goldfish-v2-language') || 'cn';
if (!['cn','jp','ko'].includes(language)) language = 'cn';
let view = 'search', cleanup = null, mountGeneration = 0, ready = false;
const api = { ...store, language: () => language, escape: esc, notify: text => { notice.textContent = text; } };
// Learning backup has its own explicit controls; never silently start Drive sync.
delete api.syncLearning;
function setControls() {
  document.querySelectorAll('[data-lang]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lang === language)));
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'));
}
async function render() {
  const generation = ++mountGeneration;
  cleanup?.(); cleanup = null; notice.textContent = ''; setControls();
  const node = document.createElement('div'); content.replaceChildren(node);
  if (view === 'backup') { mountBackup(node); return; }
  if (!ready) { node.innerHTML = '<p>Install the dictionaries above to begin.</p>'; return; }
  try {
    const unmount = await ({ search: mountSearch, learn: mountLearn, reader: mountReader })[view](node, api);
    if (generation !== mountGeneration) { if (typeof unmount === 'function') unmount(); return; }
    cleanup = typeof unmount === 'function' ? unmount : null;
  } catch (error) { if (generation === mountGeneration) node.textContent = `Unable to open this view: ${error.message || error}`; }
}
async function checkDictionaries() {
  try {
    const status = await store.dictionaryStatus(); ready = status.ready;
    setup.hidden = ready;
    if (!ready) setup.innerHTML = `<section class="setup"><h2>Set up your dictionaries</h2><p>Download the Chinese, Japanese and Korean dictionaries into this browser. Existing dictionary and notebook data will be preserved. Downloads require network access and browser storage.</p><p>Installed entries: Chinese ${status.counts.cn}, Japanese ${status.counts.jp}, Korean ${status.counts.ko}.</p><button id="install" type="button">Install dictionaries</button><p id="install-status" role="status"></p></section>`;
    if (!ready) setup.querySelector('#install').onclick = async event => {
      const installButton = event.currentTarget;
      installButton.disabled = true;
      const statusLine = setup.querySelector('#install-status');
      try {
        await store.installDictionaries({onProgress: p => { statusLine.textContent = `${p.language.toUpperCase()}: ${p.phase} ${p.count.toLocaleString()} entries`; }});
        await checkDictionaries(); await render();
      } catch (error) { statusLine.textContent = `Installation failed: ${error.message || error}. Existing data was not erased; retry when ready.`; installButton.disabled = false; }
    };
  } catch (error) { setup.hidden = false; setup.textContent = `Cannot access local dictionary: ${error.message || error}. Check browser storage and reload.`; }
}
function mountBackup(node) {
  node.innerHTML = `<section class="backup"><h1>Learning backup</h1><p>Learning progress stays in this browser until you choose to back it up. Sign in with Google to save separate snapshots in your Drive app data. This does not back up the notebook or reading text.</p><p><strong>Snapshots are not merged.</strong> Different devices may have different progress. Each backup creates a separate snapshot; Drive creation time does not prove which contains the most progress. Snapshots accumulate in Drive.</p><div class="actions"><button data-backup="signin">Sign in to Google</button><button data-backup="backup">Back up learning now</button><button data-backup="list">List backups</button><button data-backup="export">Export local learning</button><button data-backup="signout">Sign out</button></div><p class="backup-status" role="status" aria-live="polite"></p><div class="backup-list"></div><div class="backup-preview"></div><details><summary>Resolve an uncertain upload</summary><p>Only use this after checking the backup list. An abandoned upload may still appear later; no remote file is deleted.</p><button data-backup="abandon">Abandon pending upload</button></details></section>`;
  const status = node.querySelector('.backup-status'), list = node.querySelector('.backup-list'), preview = node.querySelector('.backup-preview');
  let previewId = null;
  node.addEventListener('click', async event => {
    const button = event.target.closest('button[data-backup]'); if (!button) return;
    button.disabled = true; status.textContent = 'Working…';
    try {
      switch (button.dataset.backup) {
        case 'signin': await store.signIn(); status.textContent = 'Signed in. Choose Back up learning now or list existing backups.'; break;
        case 'signout': store.signOut(); list.replaceChildren(); preview.replaceChildren(); status.textContent = 'Signed out of learning backup.'; break;
        case 'backup': { const result = await store.backupLearning(); status.textContent = `Backup: ${result.status}. Other snapshots: ${result.otherSnapshotCount ?? 0}. Snapshots are not merged.`; break; }
        case 'list': { const result = await store.listLearningBackups(); status.textContent = result.orderingNote; list.innerHTML = result.snapshots.length ? `<h2>Available snapshots</h2><ul>${result.snapshots.map(f => `<li>${esc(f.createdTime || 'Unknown date')} · ${esc(f.name)}${f.duplicateOperation ? ' · duplicate operation' : ''} <button data-backup="preview" data-id="${esc(f.id)}">Preview</button></li>`).join('')}</ul>` : '<p>No learning backups found.</p>'; break; }
        case 'preview': { const p = await store.previewLearningRestore(button.dataset.id); previewId = p.previewId; const profiles = Object.keys(p.state?.v2Learning?.profiles || {}); preview.innerHTML = `<h2>Restore preview</h2><p>Snapshot ${esc(p.createdAt)}. Languages: ${esc(profiles.join(', ') || 'none')}. Restoring replaces this browser’s current learning progress; it does not merge progress or restore the notebook.</p><button data-backup="restore">Replace local learning with this snapshot</button>`; status.textContent = 'Preview loaded. Export local learning first if needed.'; break; }
        case 'restore': if (previewId && confirm('Replace local learning progress with the selected snapshot? This cannot be undone. Export local learning first.')) { await store.restoreLearning(previewId,{confirm:true}); previewId = null; preview.replaceChildren(); status.textContent = 'Learning progress restored. Reopen Learn to see it.'; } else status.textContent = 'Restore cancelled.'; break;
        case 'abandon': if (confirm('Abandon this pending upload? It might still appear later in Drive.')) { await store.abandonPendingLearningBackup({confirm:true}); status.textContent = 'Pending operation cleared locally; inspect backups before retrying.'; } else status.textContent = 'Cancelled.'; break;
        case 'export': { const data = await store.loadLearning(); const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'})); const a=document.createElement('a'); a.href=url; a.download='goldfish-learning-local.json'; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000); status.textContent='Local learning exported. Keep the file private.'; break; }
      }
    } catch (error) { status.textContent = error.message || String(error); }
    finally { button.disabled = false; }
  });
}
document.addEventListener('click', event => {
  const target = event.target.closest('[data-view],[data-lang]'); if (!target) return;
  if (cleanup?.canNavigate && !cleanup.canNavigate()) {
    const state = cleanup.navigationState();
    if (state.pending) { notice.textContent = cleanup.navigationMessage(); return; }
    if (!confirm(`${cleanup.navigationMessage()}\n\nDiscard the unsaved in-memory changes and leave? You can cancel to retry or export the draft first.`)) return;
  }
  if (target.dataset.view) view = target.dataset.view;
  if (target.dataset.lang && target.dataset.lang !== language) { language = target.dataset.lang; localStorage.setItem('goldfish-v2-language', language); }
  render();
});
await checkDictionaries(); await render();

import {
  addToNotebook,
  bootstrapDatabase,
  database,
  getNotebookEntries,
  getWordsByLevelAsNotebookEntries,
  removeFromNotebookById,
  removeFromNotebookByWordId,
  searchWords,
  updateCardStats,
  updateMemoryLevel,
} from './js/db.js';
import { init as cloudInit, requestSignIn, requestSignOut, syncDatabase } from './js/cloud.js';

const send = (port, value) => {
  if (port) port.send(value);
};

const waitForGoogle = () => new Promise((resolve) => {
  const startedAt = Date.now();
  const check = () => {
    if (window.google?.accounts?.oauth2) return resolve(true);
    if (Date.now() - startedAt > 10000) return resolve(false);
    window.setTimeout(check, 50);
  };
  check();
});

export const onReady = async ({ app }) => {
  // Elm can recreate the link during navigation. Set its actual href so
  // opening in a new tab and copying the link also work on GitHub Pages.
  const stylesheet = document.querySelector('link[href$="/main.css"]');
  const appRoot = new URL('.', stylesheet?.href || window.location.origin + '/');
  const updatePreviewLink = () => document.querySelectorAll('.v2-app-link').forEach(link => {
    link.href = new URL('v2/index.html', appRoot).href;
  });
  updatePreviewLink();
  new MutationObserver(updatePreviewLink).observe(document.body, { childList: true, subtree: true });
  if (!app.ports) return;

  const reportDbStatus = async () => {
    // The localStorage flags are only a cache. They can be missing or stale
    // after an upgrade, while IndexedDB still contains a perfectly usable DB.
    // Use the actual stores and record counts as the source of truth.
    try {
      const db = await database;
      const requiredStores = ['cn', 'jp', 'ko'];
      const dictionaryReady = requiredStores.every((storeName) =>
        db.objectStoreNames.contains(storeName)
      ) && (await Promise.all(requiredStores.map((storeName) => db.count(storeName)))).every((count) => count > 0);

      if (dictionaryReady) {
        localStorage.setItem('dict_db_loaded', 'true');
        localStorage.setItem('dict_install_version', '4');
      }
      send(app.ports.dbStatusReceived, dictionaryReady);
    } catch (error) {
      console.error('Database initialization failed:', error);
      send(app.ports.dbStatusReceived, false);
    }
  };

  // Subscribe before any awaits: Elm can issue requestDbStatus immediately
  // while onReady is still waiting for IndexedDB or Google APIs.
  app.ports.requestDbStatus?.subscribe(reportDbStatus);

  // Keep typography and tone colors across sessions without coupling Elm to DOM APIs.
  let preferences = JSON.parse(localStorage.getItem('goldfish_display_preferences') || '{}');
  const applyPreferences = (next) => {
    const merged = { ...preferences, ...next };
    preferences = merged;
    localStorage.setItem('goldfish_display_preferences', JSON.stringify(merged));
    document.documentElement.dataset.scriptFont = merged.scriptFont || 'machine';
    document.documentElement.dataset.toneScheme = merged.toneScheme || 'standard';
    document.documentElement.dataset.pinyinStyle = merged.pinyinStyle || 'marks';
    renderPinyin();
  };
  const toneMarks = {
    a: ['ā','á','ǎ','à','a'], e: ['ē','é','ě','è','e'], i: ['ī','í','ǐ','ì','i'], o: ['ō','ó','ǒ','ò','o'], u: ['ū','ú','ǔ','ù','u'], ü: ['ǖ','ǘ','ǚ','ǜ','ü']
  };
  const renderPinyin = () => document.querySelectorAll('.block-sub-title, .fc-sub').forEach(node => {
    const source = node.dataset.pinyinSource || node.textContent;
    const style = document.documentElement.dataset.pinyinStyle || 'marks';
    if (!/[a-zü]+[1-5]/i.test(source)) return;
    // Elm can reuse a rendered node when pagination changes. In that case the
    // style is unchanged, but the pinyin source may have changed underneath
    // the DOM node. Track both values so we never render the previous item's
    // tone-marked HTML with the next item's source text.
    if (node.dataset.pinyinStyle === style && node.dataset.pinyinRenderedSource === source) return;
    node.dataset.pinyinSource = source;
    node.dataset.pinyinStyle = style;
    const useNumbers = style === 'numbers';
    node.innerHTML = source.replace(/([a-zü]+)([1-5])/gi, (_, syllable, number) => {
      const tone = Number(number);
      if (useNumbers) return `<span class="tone-${tone}">${syllable}${number}</span>`;
      if (tone === 5) return `<span class="tone-5">${syllable}</span>`;
      const vowel = syllable.match(/[aeiouü](?!.*[aeiouü])/i)?.[0]?.toLowerCase();
      if (!vowel) return `<span class="tone-${tone}">${syllable}</span>`;
      const marked = syllable.replace(new RegExp(vowel, 'i'), toneMarks[vowel][tone - 1]);
      return `<span class="tone-${tone}">${marked}</span>`;
    });
    node.dataset.pinyinRenderedSource = source;
  });
  new MutationObserver(renderPinyin).observe(document.body, {
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['data-pinyin-source'],
    subtree: true,
  });
  renderPinyin();
  applyPreferences(preferences);
  app.ports.setDisplayPreferences?.subscribe(applyPreferences);

  // Register all ports before awaiting anything, including Google APIs.
  const reloadNotebook = async () => {
    try {
      send(app.ports.receiveNotebook, await getNotebookEntries());
    } catch (error) {
      console.error('Notebook reload failed:', error);
    }
  };

  // Re-read IndexedDB whenever the tab becomes active again. This also picks
  // up changes made by another tab without requiring a full browser reload.
  const onActive = () => {
    if (document.visibilityState === 'visible') reloadNotebook();
  };

  document.addEventListener('visibilitychange', onActive);
  window.addEventListener('focus', onActive);

  app.ports.startDbInstall?.subscribe(async () => {
    try {
      await bootstrapDatabase(database, (message) => send(app.ports.installProgress, message));
      send(app.ports.dbStatusReceived, true);
      await reloadNotebook();
    } catch (error) {
      console.error('Bootstrap failed:', error);
      send(app.ports.installProgress, 'Error installing database.');
    }
  });

  app.ports.requestSearch?.subscribe(async (request) => {
    try { send(app.ports.receiveSearchResults, (await searchWords(request.query, request.lang, request.includeEnglish === true)).slice(0, 50)); }
    catch (error) { console.error('Search failed:', error); send(app.ports.receiveSearchResults, []); }
  });
  app.ports.requestNotebook?.subscribe(reloadNotebook);
  let characterIndex;
  app.ports.requestCharacterIndex?.subscribe(async () => {
    try {
      if (!characterIndex) {
        // Resolve against the app root, not the current (possibly nested) route.
        const response = await fetch(new URL('character-index.json', appRoot));
        if (!response.ok) throw new Error(`Character index request failed: ${response.status}`);
        characterIndex = await response.json();
      }
      send(app.ports.receiveCharacterIndex, characterIndex);
    } catch (error) {
      console.error('Character index failed to load:', error);
      send(app.ports.receiveCharacterIndex, { count: 0, characters: [], components: {} });
    }
  });
  app.ports.scrollToTop?.subscribe(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  app.ports.requestWordsByLevelNotebook?.subscribe(async ({ lang, level }) => {
    send(app.ports.receiveWordsByLevelNotebook, await getWordsByLevelAsNotebookEntries(lang, level));
  });

  app.ports.mutateNotebook?.subscribe(async (mutation) => {
    try {
      switch (mutation.action) {
        case 'ADD': await addToNotebook(mutation.lang, mutation.wordId, mutation.refId); break;
        case 'REMOVE': await removeFromNotebookById(mutation.notebookIdString); break;
        case 'REMOVE_BY_WORD_ID': await removeFromNotebookByWordId(mutation.lang, mutation.wordId); break;
        case 'UPDATE_LEVEL': await updateMemoryLevel(mutation.notebookIdString, mutation.newLevel); break;
        case 'UPDATE_STATS': await updateCardStats(mutation.notebookIdString, mutation.newLevel, mutation.interval, mutation.easeFactor, mutation.nextReview); break;
        default: return;
      }
      localStorage.setItem('local_modified', Date.now().toString());
      await reloadNotebook();
    } catch (error) { console.error('Mutation failed:', error); }
  });

  app.ports.importDatabaseFile?.subscribe(async () => {
    try {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'application/json,.json';
      input.click();
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
          const parsed = JSON.parse(await file.text());
          const records = Array.isArray(parsed) ? parsed : parsed.notebook;
          if (!Array.isArray(records)) throw new Error('Expected a notebook array or an export object.');
          const db = await database;
          let imported = 0;
          const dictionaryCaches = new Map();
          const resolveWord = async (storeName, wordId) => {
            const direct = await db.get(storeName, wordId);
            if (direct) return direct;
            if (!dictionaryCaches.has(storeName)) dictionaryCaches.set(storeName, await db.getAll(storeName));
            return dictionaryCaches.get(storeName).find(word => String(word.id) === String(wordId));
          };
          const normalizedRecords = [];
          for (const source of records) {
            if (!source || typeof source.language !== 'string' || source.word_id == null) continue;
            const language = source.language === 'ja' ? 'jp' : source.language;
            const importedWordId = String(source.word_id);
            const dictionaryStore = language === 'cn' ? 'cn' : language === 'jp' ? 'jp' : 'ko';
            let canonicalWordId = importedWordId;
            const dictionaryWord = await resolveWord(dictionaryStore, importedWordId);
            if (dictionaryWord) canonicalWordId = String(dictionaryWord.id);

            const record = {
              language,
              word_id: canonicalWordId,
              memory_level: Number(source.memory_level || 0),
              interval: Number(source.interval || 0),
              easeFactor: Number(source.easeFactor || 2.5),
              nextReview: Number(source.nextReview || 0),
              tags: Array.isArray(source.tags) ? source.tags : []
            };
            delete record.id;
            normalizedRecords.push({ key: [language, canonicalWordId], record });
            imported += 1;
          }
          const tx = db.transaction('note', 'readwrite');
          const store = tx.objectStore('note');
          for (const { key, record } of normalizedRecords) {
            const existing = await store.index('language_word').get(key);
            await store.put(existing ? { ...existing, ...record, id: existing.id } : record);
          }
          await tx.done;
          send(app.ports.importStatus, `Imported ${imported} notebook entries.`);
          await reloadNotebook();
        } catch (error) {
          console.error('Database import failed:', error);
          send(app.ports.importStatus, `Import failed: ${error.message}`);
        }
      };
    } catch (error) {
      send(app.ports.importStatus, `Import failed: ${error.message}`);
    }
  });
  app.ports.requestExportDatabase?.subscribe(async () => {
    try {
      const db = await database;
      const notebook = await db.getAll('note');
      const payload = JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), notebook });
      const blob = new Blob([payload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'goldfish-notebook.json';
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Database export failed:', error);
    }
  });
  if (await waitForGoogle()) cloudInit();
  app.ports.requestSignIn?.subscribe(() => requestSignIn());
  app.ports.requestSignOut?.subscribe(() => requestSignOut());
  app.ports.requestSync?.subscribe(() => syncDatabase(app));
};

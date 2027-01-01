/* Goldfish v2 local persistence. No network or authorization occurs on import.
 * Dictionary and notebook share the existing Elm schema; learning is isolated.
 * Drive operations are manual whole-snapshot backup/restore, never a merge.
 */
const DICTIONARY_DB = 'Dictionary';
const LEARNING_DB = 'GoldfishV2';
const LEARNING_STORE = 'state';
const CLIENT_ID = '351621210963-5jvm93o4fbrkeadvkv4l9v89b119ohfl.apps.googleusercontent.com';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const BACKUP_NAME = 'goldfish_learning_v1.json';
const MAX_JSON_BYTES = 10 * 1024 * 1024;
const encoder = new TextEncoder();

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}
function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || fail('IDB_ERROR', 'IndexedDB request failed.'));
  });
}
function completed(tx) {
  const promise = new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || fail('IDB_ABORT', 'IndexedDB transaction aborted.'));
    tx.onerror = () => {}; // onabort is definitive
  });
  // A failed request can reject before its transaction aborts. Mark the latter
  // handled while retaining the rejection for callers that await completion.
  promise.catch(() => {});
  return promise;
}
function openDatabase(name, version, upgrade) {
  return new Promise((resolve, reject) => {
    const req = version === undefined ? indexedDB.open(name) : indexedDB.open(name, version);
    let settled = false;
    req.onupgradeneeded = (event) => {
      try { upgrade?.(req.result, event.oldVersion, req.transaction); }
      catch (error) { req.transaction.abort(); if (!settled) { settled = true; reject(error); } }
    };
    req.onblocked = () => { if (!settled) { settled = true; reject(fail('DB_BLOCKED', `Opening ${name} is blocked by another tab.`)); } };
    req.onerror = () => { if (!settled) { settled = true; reject(req.error || fail('IDB_ERROR', `Cannot open ${name}.`)); } };
    req.onsuccess = () => { if (settled) req.result.close(); else { settled = true; resolve(req.result); } };
  });
}
function language(value) {
  const canonical = value === 'ja' ? 'jp' : value === 'kr' ? 'ko' : value;
  if (!['cn', 'jp', 'ko'].includes(canonical)) throw fail('INVALID_LANGUAGE', 'Language must be cn, jp/ja or ko/kr.');
  return canonical;
}
function wordKey(id) {
  if (!((typeof id === 'string' && id.length > 0 && id.length <= 1024) ||
        (typeof id === 'number' && Number.isFinite(id)))) throw fail('INVALID_ID', 'Word ID must be a nonempty string or finite number.');
  return id;
}
function compatible(db) {
  if (!['cn', 'jp', 'ko', 'note'].every(name => db.objectStoreNames.contains(name))) {
    db.close(); throw fail('INCOMPATIBLE_DB', 'Existing Dictionary database is missing required stores; it was not modified.');
  }
  const tx = db.transaction(['cn', 'jp', 'ko', 'note'], 'readonly');
  const note = tx.objectStore('note');
  if (!['cn', 'jp', 'ko', 'note'].every(name => {
    const store = tx.objectStore(name);
    return store.keyPath === 'id' && store.autoIncrement;
  }) || !note.indexNames.contains('language_word') || !note.index('language_word').unique ||
      JSON.stringify(note.index('language_word').keyPath) !== JSON.stringify(['language', 'word_id'])) {
    db.close(); throw fail('INCOMPATIBLE_DB', 'Existing notebook is missing its compatible unique index; it was not modified.');
  }
  return db;
}
function initializeDictionary(db, oldVersion) {
  if (oldVersion !== 0) throw fail('INCOMPATIBLE_DB', 'Existing Dictionary database will not be upgraded.');
  const options = { keyPath: 'id', autoIncrement: true };
  for (const name of ['cn', 'jp', 'ko']) db.createObjectStore(name, options);
  const note = db.createObjectStore('note', options);
  note.createIndex('language', 'language', { unique: false });
  note.createIndex('word_id', 'word_id', { unique: false });
  note.createIndex('language_word', ['language', 'word_id'], { unique: true });
  note.createIndex('language_word_id', ['language', 'word_id'], { unique: false });
}
async function openDictionary() {
  // An unversioned open does not request an upgrade for an existing DB.
  // Abort the implicit v1 creation, then create only a truly new v4 schema.
  try {
    return compatible(await openDatabase(DICTIONARY_DB, undefined, (_db, old) => {
      if (old === 0) throw fail('CREATE_V4', 'Create the new dictionary at version 4.');
      throw fail('INCOMPATIBLE_DB', 'Existing Dictionary database will not be upgraded.');
    }));
  } catch (error) {
    if (error.code !== 'CREATE_V4') throw error;
    return compatible(await openDatabase(DICTIONARY_DB, 4, initializeDictionary));
  }
}
function validateJson(value) {
  let nodes = 0;
  const seen = new Set();
  function visit(item, depth) {
    if (++nodes > 500000 || depth > 64) throw fail('INVALID_LEARNING', 'Learning data is too complex.');
    if (item === null || typeof item === 'boolean' || typeof item === 'string') return;
    if (typeof item === 'number' && Number.isFinite(item)) return;
    if (typeof item !== 'object' || seen.has(item)) throw fail('INVALID_LEARNING', 'Learning data must be plain, acyclic JSON.');
    const proto = Object.getPrototypeOf(item);
    if (!(Array.isArray(item) ? proto === Array.prototype : proto === Object.prototype || proto === null)) {
      throw fail('INVALID_LEARNING', 'Learning data must contain only plain JSON objects and arrays.');
    }
    seen.add(item);
    if (Array.isArray(item)) {
      for (let i = 0; i < item.length; i++) {
        if (!Object.hasOwn(item, i)) throw fail('INVALID_LEARNING', 'Sparse arrays are not supported.');
        visit(item[i], depth + 1);
      }
      if (Object.keys(item).length !== item.length) throw fail('INVALID_LEARNING', 'Array properties are not supported.');
    } else {
      for (const key of Reflect.ownKeys(item)) {
        if (typeof key !== 'string' || ['__proto__', 'constructor', 'prototype'].includes(key)) throw fail('INVALID_LEARNING', 'Invalid learning data key.');
        const descriptor = Object.getOwnPropertyDescriptor(item, key);
        if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw fail('INVALID_LEARNING', 'Learning data must not contain accessors or hidden properties.');
        visit(descriptor.value, depth + 1);
      }
    }
    seen.delete(item);
  }
  if (!value || Array.isArray(value) || typeof value !== 'object') throw fail('INVALID_LEARNING', 'Learning state must be a JSON object.');
  visit(value, 0);
  const json = JSON.stringify(value);
  if (encoder.encode(json).length > MAX_JSON_BYTES) throw fail('INVALID_LEARNING', 'Learning data exceeds the 10 MiB limit.');
  return JSON.parse(json);
}
function validateNotebook(value) {
  if (!Array.isArray(value)) throw fail('INVALID_BACKUP', 'Notebook must be an array.');
  const records = validateJson({ records: value }).records, ids = new Set(), pairs = new Set();
  for (const record of records) {
    if (!record || typeof record !== 'object' || Array.isArray(record) ||
        !((typeof record.id === 'string' && record.id.length > 0) || (typeof record.id === 'number' && Number.isFinite(record.id))) ||
        !['cn', 'jp', 'ja', 'ko', 'kr'].includes(record.language) ||
        !((typeof record.word_id === 'string' && record.word_id.length > 0) || (typeof record.word_id === 'number' && Number.isFinite(record.word_id)))) {
      throw fail('INVALID_BACKUP', 'Invalid notebook record.');
    }
    const id = JSON.stringify(record.id), pair = JSON.stringify([record.language, record.word_id]);
    if (ids.has(id) || pairs.has(pair)) throw fail('INVALID_BACKUP', 'Duplicate notebook key.');
    ids.add(id); pairs.add(pair);
  }
  return records;
}
function validateEnvelope(payload) {
  const keys = payload && typeof payload === 'object' && !Array.isArray(payload) ? Object.keys(payload).sort().join(',') : '';
  const legacy = keys === 'createdAt,schemaVersion,snapshotId,state';
  const withNotebook = keys === 'createdAt,notebook,schemaVersion,snapshotId,state';
  if ((!legacy && !withNotebook) || payload.schemaVersion !== 1 ||
      typeof payload.snapshotId !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(payload.snapshotId) ||
      typeof payload.createdAt !== 'string' || !Number.isFinite(Date.parse(payload.createdAt))) {
    throw fail('INVALID_BACKUP', 'Unsupported or malformed learning backup.');
  }
  const result = { schemaVersion: 1, snapshotId: payload.snapshotId, createdAt: payload.createdAt, state: validateJson(payload.state) };
  if (withNotebook) result.notebook = validateNotebook(payload.notebook);
  if (encoder.encode(JSON.stringify(result)).length > MAX_JSON_BYTES) throw fail('INVALID_BACKUP', 'Learning backup is too large.');
  return result;
}
function uuid() {
  if (!globalThis.crypto?.randomUUID) throw fail('UNSUPPORTED', 'Secure random UUIDs are required.');
  return crypto.randomUUID();
}
function localModified() {
  try { localStorage.setItem('local_modified', String(Date.now())); }
  catch (_) { throw fail('LOCAL_STORAGE', 'Notebook was changed, but its legacy sync timestamp could not be saved.'); }
}

// Streams a JSON array of objects without buffering the decompressed file.
async function* dictionaryRecords(response) {
  if (!response.body) throw fail('UNSUPPORTED', 'Streaming fetch is required for dictionary installation.');
  const original = response.body.getReader();
  let prefix = new Uint8Array(0);
  while (prefix.length < 2) {
    const { value, done } = await original.read();
    if (done) break;
    const joined = new Uint8Array(prefix.length + value.length);
    joined.set(prefix); joined.set(value, prefix.length); prefix = joined;
  }
  let first = true;
  const source = new ReadableStream({
    async pull(controller) {
      if (first) { first = false; if (prefix.length) { controller.enqueue(prefix); return; } }
      try { const part = await original.read(); if (part.done) controller.close(); else controller.enqueue(part.value); }
      catch (error) { controller.error(error); }
    },
    cancel(reason) { return original.cancel(reason); }
  });
  const gzip = prefix.length >= 2 && prefix[0] === 31 && prefix[1] === 139;
  if (gzip && typeof DecompressionStream === 'undefined') { await original.cancel(); throw fail('UNSUPPORTED', 'Gzip decompression is not available in this browser.'); }
  const reader = (gzip ? source.pipeThrough(new DecompressionStream('gzip')) : source).getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let state = 'start', depth = 0, quoted = false, escape = false, item = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      const text = decoder.decode(value || new Uint8Array(), { stream: !done });
      for (const char of text) {
        if (state === 'object') {
          item += char;
          if (item.length > 4 * 1024 * 1024) throw fail('INVALID_DICTIONARY', 'Dictionary record is too large.');
          if (quoted) { if (escape) escape = false; else if (char === '\\') escape = true; else if (char === '"') quoted = false; }
          else if (char === '"') quoted = true;
          else if (char === '{' || char === '[') depth++;
          else if (char === '}' || char === ']') {
            depth--;
            if (depth === 0) {
              let record;
              try { record = JSON.parse(item); } catch (_) { throw fail('INVALID_DICTIONARY', 'Malformed dictionary record.'); }
              if (!record || Array.isArray(record) || typeof record !== 'object') throw fail('INVALID_DICTIONARY', 'Invalid dictionary record.');
              wordKey(record.id); yield record; item = ''; state = 'after';
            }
          }
        } else if (/\s/.test(char)) continue;
        else if (state === 'start' && char === '[') state = 'first';
        else if ((state === 'first' || state === 'value') && char === '{') { state = 'object'; depth = 1; item = '{'; }
        else if ((state === 'first' || state === 'after') && char === ']') state = 'end';
        else if (state === 'after' && char === ',') state = 'value';
        else throw fail('INVALID_DICTIONARY', 'Malformed dictionary JSON array.');
      }
      if (done) break;
    }
    if (state !== 'end') throw fail('INVALID_DICTIONARY', 'Incomplete dictionary JSON array.');
  } finally { await reader.cancel().catch(() => {}); }
}

/** Create an independent storage handle. All methods are asynchronous except signOut/close.
 * Dictionary assets default to goldfish/ under the app root, then the app root
 * itself (the GitHub Pages build copies the .gz files there). Set
 * options.dictionaryBaseURL explicitly for other layouts.
 */
export function createStorage(options = {}) {
  let dictPromise, learningPromise, auth = null, authEpoch = 0;
  const previews = new Map();
  const dict = () => dictPromise || (dictPromise = openDictionary().then(db => {
    db.onversionchange = () => { db.close(); dictPromise = null; };
    return db;
  }).catch(error => { dictPromise = null; throw error; }));
  const learning = () => learningPromise || (learningPromise = openDatabase(LEARNING_DB, 1, (db, old) => {
    if (old === 0) db.createObjectStore(LEARNING_STORE);
  }).then(db => {
    db.onversionchange = () => { db.close(); learningPromise = null; };
    return db;
  }).catch(error => { learningPromise = null; throw error; }));
  async function readLocal() {
    const db = await learning(); const tx = db.transaction(LEARNING_STORE, 'readonly'); const done = completed(tx);
    const value = await request(tx.objectStore(LEARNING_STORE).get('learning')); await done;
    return value || { state: {}, generation: 0, known: null };
  }
  async function getEntries(lang) {
    const db = await dict(), tx = db.transaction(language(lang), 'readonly'), done = completed(tx);
    const result = await request(tx.objectStore(language(lang)).getAll()); await done; return result;
  }
  async function getNotebook() {
    const db = await dict(), tx = db.transaction('note', 'readonly'), done = completed(tx);
    const result = await request(tx.objectStore('note').getAll()); await done; return result;
  }
  // Keep the note transaction alive across the other database's transaction.
  // IndexedDB cannot atomically commit across databases, but this serializes
  // notebook writers while we capture or check the learning generation.
  async function withNotebookLock(mode, fn) {
    const db = await dict(), tx = db.transaction('note', mode), done = completed(tx), store = tx.objectStore('note');
    let keepAlive = true;
    function pulse() {
      if (!keepAlive) return;
      const req = store.get('__goldfish_transaction_keepalive__');
      req.onsuccess = () => pulse();
      req.onerror = () => { keepAlive = false; };
    }
    pulse();
    try {
      const result = await fn(store);
      keepAlive = false;
      await done;
      return result;
    } catch (error) {
      keepAlive = false;
      try { tx.abort(); } catch (_) {}
      await done.catch(() => {});
      throw error;
    }
  }
  async function isSaved(lang, id) {
    lang = language(lang); id = wordKey(id);
    const db = await dict(), tx = db.transaction('note', 'readonly'), done = completed(tx), index = tx.objectStore('note').index('language_word');
    const result = await request(index.get([lang, id]));
    const alias = lang === 'jp' ? 'ja' : lang === 'ko' ? 'kr' : null;
    const other = !result && alias ? await request(index.get([alias, id])) : null;
    await done; return Boolean(result || other);
  }
  async function save(lang, id) {
    lang = language(lang); id = wordKey(id);
    const db = await dict(), tx = db.transaction('note', 'readwrite'), done = completed(tx), store = tx.objectStore('note'), index = store.index('language_word');
    let existing = await request(index.get([lang, id]));
    const alias = lang === 'jp' ? 'ja' : lang === 'ko' ? 'kr' : null;
    if (!existing && alias) existing = await request(index.get([alias, id]));
    let result = existing?.id;
    if (!existing) result = await request(store.add({ language: lang, word_id: id, reference_string_id: null, memory_level: 0, date_added: new Date().toISOString(), tags: [] }));
    await done; if (!existing) localModified(); return result;
  }
  async function unsave(lang, id) {
    lang = language(lang); id = wordKey(id);
    const db = await dict(), tx = db.transaction('note', 'readwrite'), done = completed(tx), store = tx.objectStore('note'), index = store.index('language_word');
    const aliases = lang === 'jp' ? ['jp', 'ja'] : lang === 'ko' ? ['ko', 'kr'] : [lang];
    let removed = false;
    for (const name of aliases) { const record = await request(index.get([name, id])); if (record) { await request(store.delete(record.id)); removed = true; } }
    await done; if (removed) localModified(); return removed;
  }
  async function dictionaryStatus() {
    const db = await dict(); const tx = db.transaction(['cn', 'jp', 'ko'], 'readonly'), done = completed(tx);
    const counts = await Promise.all(['cn', 'jp', 'ko'].map(name => request(tx.objectStore(name).count()))); await done;
    return { ready: counts.every(Boolean), counts: { cn: counts[0], jp: counts[1], ko: counts[2] } };
  }
  async function installDictionaries({ onProgress = () => {}, baseURL = options.dictionaryBaseURL, signal } = {}) {
    const db = await dict();
    // The deployed build copies dictionaries to the app root; development
    // serves them from goldfish/. A /v2/ page is one directory below that root.
    let appRoot = new URL('.', globalThis.location.href);
    if (appRoot.pathname.endsWith('/v2/')) appRoot = new URL('../', appRoot);
    const root = new URL(baseURL || './goldfish/', baseURL ? globalThis.location.href : appRoot);
    if (!root.pathname.endsWith('/')) root.pathname += '/';
    for (const name of ['cn', 'jp', 'ko']) {
      if (signal?.aborted) throw fail('ABORTED', 'Dictionary installation cancelled.');
      let tx = db.transaction(name, 'readonly'), done = completed(tx);
      const count = await request(tx.objectStore(name).count()); await done;
      if (count) { onProgress({ language: name, phase: 'preserved', count }); continue; }
      let response = await fetch(new URL(`${name}.json.gz`, root), { signal });
      if (!baseURL && response.status === 404) {
        await response.body?.cancel().catch(() => {});
        response = await fetch(new URL(`${name}.json.gz`, appRoot), { signal });
      }
      if (!response.ok) throw fail('DICTIONARY_FETCH', `Dictionary download failed (${response.status}).`);
      const records = [];
      for await (const record of dictionaryRecords(response)) {
        records.push(record);
        if (records.length % 1000 === 0) onProgress({ language: name, phase: 'download', count: records.length });
        if (signal?.aborted) throw fail('ABORTED', 'Dictionary installation cancelled.');
      }
      if (!records.length) throw fail('INVALID_DICTIONARY', 'Dictionary is empty.');
      // One transaction per language: failure/abort cannot leave a partial store.
      // Never clear, and recheck inside the write transaction against other tabs.
      tx = db.transaction(name, 'readwrite'); done = completed(tx);
      const store = tx.objectStore(name);
      const existing = await request(store.count());
      if (existing) { await done; onProgress({ language: name, phase: 'preserved', count: existing }); continue; }
      if (signal?.aborted) { tx.abort(); await done.catch(() => {}); throw fail('ABORTED', 'Dictionary installation cancelled.'); }
      const abort = () => { try { tx.abort(); } catch (_) {} };
      signal?.addEventListener('abort', abort, { once: true });
      try {
        // Queue in batches, but retain one atomic transaction for this store.
        for (let offset = 0; offset < records.length; offset += 1000) {
          const batch = records.slice(offset, offset + 1000);
          for (const record of batch) store.put(record);
        }
        await done;
      } finally { signal?.removeEventListener('abort', abort); }
      onProgress({ language: name, phase: 'installed', count: records.length });
    }
    const status = await dictionaryStatus();
    if (status.ready) {
      try { localStorage.setItem('dict_db_loaded', 'true'); localStorage.setItem('dict_install_version', '4'); } catch (_) { /* flags are only a cache */ }
    }
    return status;
  }
  // Explicit, additive update: download and validate before acquiring the write
  // lock, then compare and add under that lock so concurrent tabs serialize.
  async function updateJapaneseDictionary({ onProgress = () => {}, baseURL = options.dictionaryBaseURL, signal } = {}) {
    const db = await dict();
    if (signal?.aborted) throw fail('ABORTED', 'Japanese dictionary update cancelled.');
    let appRoot = new URL('.', globalThis.location.href);
    if (appRoot.pathname.endsWith('/v2/')) appRoot = new URL('../', appRoot);
    const root = new URL(baseURL || './goldfish/', baseURL ? globalThis.location.href : appRoot);
    if (!root.pathname.endsWith('/')) root.pathname += '/';
    let response = await fetch(new URL('jp.json.gz', root), { signal });
    if (!baseURL && response.status === 404) {
      await response.body?.cancel().catch(() => {});
      response = await fetch(new URL('jp.json.gz', appRoot), { signal });
    }
    if (!response.ok) throw fail('DICTIONARY_FETCH', `Japanese dictionary download failed (${response.status}).`);
    const records = [], ids = new Set();
    for await (const record of dictionaryRecords(response)) {
      if (typeof record.id !== 'string' || !/^jmdict:[1-9][0-9]*$/.test(record.id) ||
          typeof record.word !== 'string' || !record.word || typeof record.furigana !== 'string' ||
          typeof record.meaning !== 'string' || ids.has(record.id)) {
        throw fail('INVALID_DICTIONARY', 'Invalid Japanese dictionary record or duplicate JMdict ID. No changes were made.');
      }
      ids.add(record.id); records.push(record);
      if (records.length % 1000 === 0) onProgress({ phase: 'download', count: records.length });
      if (signal?.aborted) throw fail('ABORTED', 'Japanese dictionary update cancelled.');
    }
    if (!records.length) throw fail('INVALID_DICTIONARY', 'Japanese dictionary is empty.');
    if (signal?.aborted) throw fail('ABORTED', 'Japanese dictionary update cancelled.');
    onProgress({ phase: 'comparing', count: records.length });
    const tx = db.transaction('jp', 'readwrite'), done = completed(tx), store = tx.objectStore('jp');
    const abort = () => { try { tx.abort(); } catch (_) {} };
    signal?.addEventListener('abort', abort, { once: true });
    let added = 0, existingIds = 0, equivalent = 0;
    try {
      if (signal?.aborted) throw fail('ABORTED', 'Japanese dictionary update cancelled.');
      const existing = await request(store.getAll());
      const keys = new Set(existing.map(record => record.id));
      // Only legacy records are equivalence candidates. Distinct JMdict IDs can
      // legitimately have identical display fields and must remain distinct.
      const legacy = new Set(existing.filter(record =>
        !(typeof record.id === 'string' && record.id.startsWith('jmdict:')) &&
        typeof record.word === 'string' && typeof record.furigana === 'string' && typeof record.meaning === 'string'
      ).map(record => JSON.stringify([record.word, record.furigana, record.meaning])));
      for (const record of records) {
        if (keys.has(record.id)) { existingIds++; continue; }
        const signature = JSON.stringify([record.word, record.furigana, record.meaning]);
        // One legacy row can represent at most one JMdict entry, even when
        // multiple distinct entries happen to have identical display fields.
        const originalSignature = record.sourceFurigana == null ? null : JSON.stringify([record.word, record.sourceFurigana, record.meaning]);
        if (legacy.delete(signature) || (originalSignature && legacy.delete(originalSignature))) { equivalent++; continue; }
        store.add(record); added++;
      }
      await done;
    } catch (error) {
      abort(); await done.catch(() => {});
      if (signal?.aborted) throw fail('ABORTED', 'Japanese dictionary update cancelled.');
      throw error;
    } finally { signal?.removeEventListener('abort', abort); }
    return { added, existingIds, equivalent, total: records.length };
  }
  async function loadLearningWithVersion() {
    const current = await readLocal();
    if (!Number.isSafeInteger(current.generation) || current.generation < 0) throw fail('INVALID_LEARNING', 'Invalid local learning generation.');
    return { state: validateJson(current.state), generation: current.generation };
  }
  async function loadLearning() { return (await loadLearningWithVersion()).state; }
  // Pass the generation returned by loadLearningWithVersion to guard a
  // read-modify-write against changes from any other tab or storage handle.
  // Omitting it preserves the original last-writer-wins API for legacy callers.
  async function saveLearning(state, expectedGeneration) {
    if (expectedGeneration !== undefined && (!Number.isSafeInteger(expectedGeneration) || expectedGeneration < 0)) {
      throw fail('INVALID_GENERATION', 'Expected generation must be a non-negative safe integer.');
    }
    const copy = validateJson(state), db = await learning(), tx = db.transaction(LEARNING_STORE, 'readwrite'), done = completed(tx), store = tx.objectStore(LEARNING_STORE);
    const current = await request(store.get('learning')) || { state: {}, generation: 0, known: null };
    if (!Number.isSafeInteger(current.generation) || current.generation < 0 || current.generation >= Number.MAX_SAFE_INTEGER) { tx.abort(); await done.catch(() => {}); throw fail('INVALID_LEARNING', 'Invalid local learning generation.'); }
    if (expectedGeneration !== undefined && current.generation !== expectedGeneration) {
      const error = fail('LEARNING_CONFLICT', 'Learning data changed since it was loaded. Reload and resolve the conflict before saving.');
      error.expectedGeneration = expectedGeneration;
      error.actualGeneration = current.generation;
      tx.abort(); await done.catch(() => {}); throw error;
    }
    current.state = copy; current.generation++;
    store.put(current, 'learning'); await done; return current.generation;
  }
  // User-created collections live in the learning snapshot, not the legacy
  // Dictionary/note store. Consequently legacy saves and schedules stay intact,
  // and the existing learning backup/restore includes these collections.
  const notebookLevels = { cn: [1, 2, 3, 4, 5, 6, 7], jp: [5, 4, 3, 2, 1], ko: [1, 2] };
  function notebookData(root) {
    let data = root.v2Notebooks;
    if (data === undefined) return { version: 2, notebooks: [], levelSkips: [] };
    const validEntry = item => item && typeof item === 'object' && !Array.isArray(item) &&
      ((typeof item.wordId === 'string' && item.wordId.length > 0 && item.wordId.length <= 1024) ||
       (typeof item.wordId === 'number' && Number.isFinite(item.wordId))) && typeof item.skipped === 'boolean';
    const distinctEntries = (entries, mixed = false) => Array.isArray(entries) && entries.every(e =>
      validEntry(e) && (!mixed || ['cn', 'jp', 'ko'].includes(e.language))) &&
      new Set(entries.map(e => JSON.stringify(mixed ? [e.language, e.wordId] : e.wordId))).size === entries.length;
    if (!data || typeof data !== 'object' || Array.isArray(data) || ![1, 2].includes(data.version) ||
        !Array.isArray(data.notebooks) || !Array.isArray(data.levelSkips) ||
        data.notebooks.some(n => !n || typeof n !== 'object' || typeof n.id !== 'string' || !n.id ||
          (data.version === 1 && !['cn', 'jp', 'ko'].includes(n.language)) ||
          typeof n.name !== 'string' || !n.name.trim() || n.name.length > 120 || !distinctEntries(n.entries, data.version === 2)) ||
        new Set(data.notebooks.map(n => n.id)).size !== data.notebooks.length ||
        data.levelSkips.some(s => !s || typeof s !== 'object' || !Object.hasOwn(notebookLevels, s.language) ||
          !notebookLevels[s.language].includes(s.level) || !distinctEntries(s.entries) || s.entries.some(e => !e.skipped)) ||
        new Set(data.levelSkips.map(s => JSON.stringify([s.language, s.level]))).size !== data.levelSkips.length) {
      throw fail('INVALID_NOTEBOOK_DATA', 'Notebook collections have an unsupported or malformed format; no changes were made.');
    }
    if (data.characterSkips !== undefined && (!Array.isArray(data.characterSkips) || data.characterSkips.some(s => !s || !Number.isInteger(s.level) || s.level < 1 || s.level > 6 || !Array.isArray(s.characters) || s.characters.some(c => typeof c !== 'string' || Array.from(c).length !== 1 || !/\p{Script=Han}/u.test(c)) || new Set(s.characters).size !== s.characters.length) || new Set(data.characterSkips.map(s => s.level)).size !== data.characterSkips.length)) throw fail('INVALID_NOTEBOOK_DATA', 'Character notebook skips are malformed; no changes were made.');
    if (data.joyoSkips !== undefined && (!Array.isArray(data.joyoSkips) || data.joyoSkips.some(c => typeof c !== 'string' || !/^\p{Script=Han}$/u.test(c)) || new Set(data.joyoSkips).size !== data.joyoSkips.length)) throw fail('INVALID_NOTEBOOK_DATA', 'Jōyō notebook skips are malformed; no changes were made.');
    if (data.jlptKanjiSkips !== undefined && (!Array.isArray(data.jlptKanjiSkips) || data.jlptKanjiSkips.some(c => typeof c !== 'string' || !/^\p{Script=Han}$/u.test(c)) || new Set(data.jlptKanjiSkips).size !== data.jlptKanjiSkips.length)) throw fail('INVALID_NOTEBOOK_DATA', 'JLPT kanji skips are malformed; no changes were made.');
    // Upgrade v1 collections in memory and commit with the next actual change,
    // in the same transaction as that change. A read or a failed write leaves
    // the original state intact; old backups can be restored and upgraded too.
    if (data.version === 1) {
      data = { ...data, version: 2, notebooks: data.notebooks.map(n => {
        const { language: lang, ...rest } = n;
        return { ...rest, entries: n.entries.map(e => ({ ...e, language: lang })) };
      }) };
    }
    return data;
  }
  function notebookName(name) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 120) throw fail('INVALID_NOTEBOOK_NAME', 'Notebook name must contain 1–120 characters.');
    return name.trim();
  }
  function notebookById(data, id) {
    const found = data.notebooks.find(n => n.id === id);
    if (!found) throw fail('NOTEBOOK_NOT_FOUND', 'Notebook not found.');
    return found;
  }
  // The read and write happen in one IndexedDB transaction. Other tabs and
  // learning writes are serialized, and every change advances the same CAS
  // generation used by Learn and the backup dirty/conflict checks.
  async function changeNotebooks(update) {
    const db = await learning(), tx = db.transaction(LEARNING_STORE, 'readwrite'), done = completed(tx), store = tx.objectStore(LEARNING_STORE);
    try {
      const current = await request(store.get('learning')) || { state: {}, generation: 0, known: null };
      if (!Number.isSafeInteger(current.generation) || current.generation < 0 || current.generation >= Number.MAX_SAFE_INTEGER) throw fail('INVALID_LEARNING', 'Invalid local learning generation.');
      const root = validateJson(current.state), data = notebookData(root);
      const { changed, value } = update(data);
      if (changed) {
        root.v2Notebooks = data;
        current.state = validateJson(root); current.generation++;
        await request(store.put(current, 'learning'));
      }
      await done; return value;
    } catch (error) {
      try { tx.abort(); } catch (_) {}
      await done.catch(() => {}); throw error;
    }
  }
  // Every notebook is available in every language. The optional old language
  // argument is accepted but never filters the list, for transitional callers.
  async function getCustomNotebooks(lang) {
    if (lang !== undefined) language(lang);
    return notebookData((await loadLearningWithVersion()).state).notebooks;
  }
  async function createNotebook(name, legacyName) {
    // Older clients supplied (language, name); do not restrict the collection.
    if (legacyName !== undefined) { language(name); name = legacyName; }
    name = notebookName(name);
    const notebook = { id: uuid(), name, entries: [] };
    return changeNotebooks(data => { data.notebooks.push(notebook); return { changed: true, value: notebook }; });
  }
  async function renameNotebook(id, name) {
    name = notebookName(name);
    return changeNotebooks(data => { const n = notebookById(data, id), changed = n.name !== name; n.name = name; return { changed, value: n }; });
  }
  async function deleteNotebook(id) {
    return changeNotebooks(data => { const n = notebookById(data, id); data.notebooks.splice(data.notebooks.indexOf(n), 1); return { changed: true, value: true }; });
  }
  async function addNotebookEntry(id, lang, wordId) {
    lang = language(lang); wordId = wordKey(wordId);
    return changeNotebooks(data => {
      const n = notebookById(data, id), existing = n.entries.find(e => e.language === lang && e.wordId === wordId);
      if (existing) return { changed: false, value: false };
      n.entries.push({ language: lang, wordId, skipped: false }); return { changed: true, value: true };
    });
  }
  async function removeNotebookEntry(id, lang, wordId) {
    lang = language(lang); wordId = wordKey(wordId);
    return changeNotebooks(data => {
      const entries = notebookById(data, id).entries, index = entries.findIndex(e => e.language === lang && e.wordId === wordId);
      if (index < 0) return { changed: false, value: false };
      entries.splice(index, 1); return { changed: true, value: true };
    });
  }
  async function setNotebookEntrySkipped(id, lang, wordId, skipped) {
    lang = language(lang); wordId = wordKey(wordId);
    if (typeof skipped !== 'boolean') throw fail('INVALID_SKIP', 'Skipped must be true or false.');
    return changeNotebooks(data => {
      const entry = notebookById(data, id).entries.find(e => e.language === lang && e.wordId === wordId);
      if (!entry) throw fail('NOTEBOOK_ENTRY_NOT_FOUND', 'Word is not in this notebook.');
      const changed = entry.skipped !== skipped; entry.skipped = skipped; return { changed, value: changed };
    });
  }
  function checkLevel(lang, level) {
    lang = language(lang);
    if (!notebookLevels[lang].includes(level)) throw fail('INVALID_LEVEL', 'Unsupported level for this language.');
    return lang;
  }
  async function setLevelEntrySkipped(lang, level, wordId, skipped) {
    lang = checkLevel(lang, level); wordId = wordKey(wordId);
    if (typeof skipped !== 'boolean') throw fail('INVALID_SKIP', 'Skipped must be true or false.');
    return changeNotebooks(data => {
      let group = data.levelSkips.find(s => s.language === lang && s.level === level);
      const index = group ? group.entries.findIndex(e => e.wordId === wordId) : -1;
      if (skipped === (index >= 0)) return { changed: false, value: false };
      if (skipped) {
        if (!group) { group = { language: lang, level, entries: [] }; data.levelSkips.push(group); }
        group.entries.push({ wordId, skipped: true });
      } else {
        group.entries.splice(index, 1);
        if (!group.entries.length) data.levelSkips.splice(data.levelSkips.indexOf(group), 1);
      }
      return { changed: true, value: true };
    });
  }
  // This separate source is injected by the app; character identity, rather
  // than a dictionary ID, keeps exclusions stable when dictionaries change.
  function characterList(level) {
    if (!Number.isInteger(level) || level < 1 || level > 6) throw fail('INVALID_LEVEL', 'Unsupported character level.');
    const list = options.hskCharacters?.[level - 1];
    if (typeof list !== 'string') throw fail('CHARACTER_LIST_UNAVAILABLE', 'HSK character list is unavailable.');
    return Array.from(list);
  }
  async function getCharacterNotebook(level) {
    const characters = characterList(level);
    const [entries, root] = await Promise.all([getEntries('cn'), loadLearning()]);
    const skips = new Set(notebookData(root).characterSkips?.find(s => s.level === level)?.characters || []);
    const byForm = new Map(), wanted = new Set(characters), idCounts = new Map();
    for (const e of entries) if (e && e.id !== undefined) { const k = JSON.stringify(e.id); idCounts.set(k, (idCounts.get(k) || 0) + 1); }
    for (const e of entries) {
      if (!e || !String(e.meaning || '').trim() || idCounts.get(JSON.stringify(e.id)) !== 1 || typeof e.simplified !== 'string' || !wanted.has(e.simplified) ||
          !((typeof e.id === 'string' && e.id.length > 0 && e.id.length <= 1024) || (typeof e.id === 'number' && Number.isFinite(e.id)))) continue;
      const matches = byForm.get(e.simplified) || []; matches.push(e); byForm.set(e.simplified, matches);
    }
    const members = characters.map(character => {
      const matches = byForm.get(character) || [];
      // Stable tie-breaker; the selected standalone entry is not a full account of polyphony.
      matches.sort((a, b) => JSON.stringify(a.id) < JSON.stringify(b.id) ? -1 : JSON.stringify(a.id) > JSON.stringify(b.id) ? 1 : 0);
      return { character, wordId: matches[0]?.id, matches: matches.length, readings: Array.isArray(options.hskReadings?.[character]) ? [...new Set(options.hskReadings[character].filter(r => typeof r === 'string' && r.trim()).map(r => r.trim().toLowerCase()))].slice(0, 2) : [], skipped: skips.has(character) };
    });
    return { total: characters.length, available: members.filter(m => m.wordId !== undefined).length, entries: members };
  }
  async function setCharacterEntrySkipped(level, character, skipped) {
    if (!characterList(level).includes(character)) throw fail('INVALID_CHARACTER', 'Character is not in this notebook.');
    if (typeof skipped !== 'boolean') throw fail('INVALID_SKIP', 'Skipped must be true or false.');
    return changeNotebooks(data => {
      const groups = data.characterSkips ||= [];
      let group = groups.find(s => s.level === level);
      const index = group ? group.characters.indexOf(character) : -1;
      if (skipped === (index >= 0)) return { changed: false, value: false };
      if (skipped) { if (!group) { group = { level, characters: [] }; groups.push(group); } group.characters.push(character); }
      else { group.characters.splice(index, 1); if (!group.characters.length) groups.splice(groups.indexOf(group), 1); }
      return { changed: true, value: true };
    });
  }
  function joyoList() {
    if (typeof options.joyoKanji !== 'string') throw fail('CHARACTER_LIST_UNAVAILABLE', 'Jōyō kanji list is unavailable.');
    return Array.from(options.joyoKanji);
  }
  function joyoGradeList(grade) {
    const all = joyoList();
    if (grade === undefined) return all; // Compatibility with existing clients and snapshots.
    if (!Number.isInteger(grade) || grade < 1 || grade > 7) throw fail('INVALID_LEVEL', 'Invalid Jōyō grade.');
    if (!Array.isArray(options.joyoGrades) || options.joyoGrades.length !== 6) throw fail('CHARACTER_LIST_UNAVAILABLE', 'Jōyō grade list is unavailable.');
    const elementary = new Set(options.joyoGrades.flatMap(s => Array.from(s)));
    const gradeSet = grade === 7 ? null : new Set(Array.from(options.joyoGrades[grade - 1]));
    return all.filter(c => gradeSet ? gradeSet.has(c) : !elementary.has(c));
  }
  function jlptKanjiList(level) {
    if (!Number.isInteger(level) || level < 1 || level > 5) throw fail('INVALID_LEVEL', 'Invalid JLPT level.');
    const list = options.jlptKanji?.[level - 1];
    if (typeof list !== 'string') throw fail('CHARACTER_LIST_UNAVAILABLE', 'JLPT kanji list is unavailable.');
    return Array.from(list);
  }
  async function getJoyoNotebook(grade) { return getJapaneseCharacterNotebook(joyoGradeList(grade), 'joyoSkips'); }
  async function getJlptKanjiNotebook(level) { return getJapaneseCharacterNotebook(jlptKanjiList(level), 'jlptKanjiSkips'); }
  async function getJapaneseCharacterNotebook(characters, skipKey) {
    const [entries, root] = await Promise.all([getEntries('jp'), loadLearning()]);
    const skips = new Set(notebookData(root)[skipKey] || []);
    const wanted = new Set(characters), byForm = new Map(), idCounts = new Map();
    for (const e of entries) if (e && e.id !== undefined) { const k = JSON.stringify(e.id); idCounts.set(k, (idCounts.get(k) || 0) + 1); }
    for (const e of entries) {
      // Only exact primary standalone spellings: alternatives and readings can
      // have different restrictions, so don't infer a match from those fields.
      if (!e || !String(e.meaning || '').trim() || idCounts.get(JSON.stringify(e.id)) !== 1 || typeof e.word !== 'string' || !wanted.has(e.word) ||
          !((typeof e.id === 'string' && e.id.length > 0 && e.id.length <= 1024) || (typeof e.id === 'number' && Number.isFinite(e.id)))) continue;
      const matches = byForm.get(e.word) || []; matches.push(e); byForm.set(e.word, matches);
    }
    const members = characters.map(character => {
      const matches = byForm.get(character) || [];
      matches.sort((a, b) => JSON.stringify(a.id) < JSON.stringify(b.id) ? -1 : JSON.stringify(a.id) > JSON.stringify(b.id) ? 1 : 0);
      return { character, wordId: matches[0]?.id, matches: matches.length, onyomi: Array.isArray(options.kanjiOnyomi?.[character]) ? options.kanjiOnyomi[character].filter(r => typeof r === 'string' && r.trim()).slice(0, 3) : [], skipped: skips.has(character) };
    });
    return { total: characters.length, available: members.filter(m => m.wordId !== undefined).length, entries: members };
  }
  async function setJoyoEntrySkipped(character, skipped) {
    if (!joyoList().includes(character)) throw fail('INVALID_CHARACTER', 'Character is not in this notebook.');
    if (typeof skipped !== 'boolean') throw fail('INVALID_SKIP', 'Skipped must be true or false.');
    return changeNotebooks(data => {
      const skips = data.joyoSkips ||= [], index = skips.indexOf(character);
      if (skipped === (index >= 0)) return { changed: false, value: false };
      if (skipped) skips.push(character); else skips.splice(index, 1);
      return { changed: true, value: true };
    });
  }
  async function setJlptKanjiEntrySkipped(level, character, skipped) {
    if (!jlptKanjiList(level).includes(character)) throw fail('INVALID_CHARACTER', 'Character is not in this notebook.');
    if (typeof skipped !== 'boolean') throw fail('INVALID_SKIP', 'Skipped must be true or false.');
    return changeNotebooks(data => {
      const skips = data.jlptKanjiSkips ||= [], index = skips.indexOf(character);
      if (skipped === (index >= 0)) return { changed: false, value: false };
      if (skipped) skips.push(character); else skips.splice(index, 1);
      return { changed: true, value: true };
    });
  }
  // Universal level collections are derived, never copied into personal saves.
  // Caller supplies the same corrections used by Learn. Sets are a presentation
  // grouping, not persistent identities: dictionary updates can change them.
  async function getLevelNotebook(lang, level, { setSize = 20, corrections = {} } = {}) {
    lang = checkLevel(lang, level);
    if (!Number.isSafeInteger(setSize) || setSize < 1 || setSize > 500) throw fail('INVALID_SET_SIZE', 'Set size must be between 1 and 500.');
    const [entries, root] = await Promise.all([getEntries(lang), loadLearning()]);
    const data = notebookData(root), skips = data.levelSkips.find(s => s.language === lang && s.level === level)?.entries || [];
    const skipped = new Set(skips.map(e => JSON.stringify(e.wordId)));
    const has = (map, key) => map && Object.hasOwn(map, key);
    const getLevel = e => {
      const stored = Number(e[lang === 'cn' ? 'hsk' : lang === 'jp' ? 'jlpt' : 'topik']) || 0;
      const word = String((lang === 'cn' ? e.simplified : e.word) || '').trim(), id = String(e.id);
      if (lang === 'jp') {
        const entry = corrections.japaneseEntryReadingOverrides?.[id];
        const currentReading = String(e.furigana || '').trim();
        if (entry && entry[0] === word && entry[4] === e.meaning && (entry[1] === currentReading || entry[2] === currentReading)) {
          const display = currentReading === entry[1] ? entry[2] : currentReading;
          const form = entry[3].find(f => f[0] === display);
          const index = form ? form[1].indexOf(word) : -1;
          return index < 0 ? 0 : form[2][index];
        }
        if (corrections.japaneseEntryReadingOverrides && id.startsWith('jmdict:')) return stored;
        const table = corrections.japaneseLevelReadingOverrides;
        const readings = has(table, word) ? table[word] : null;
        let reading = String(e.furigana || '').trim();
        // Only fold kana-only readings; never normalize the written expression.
        if (/^[\u3041-\u3096\u3099\u309a\u30a1-\u30fa\u30fc\uff66-\uff9f]+$/u.test(reading)) {
          reading = reading.normalize('NFKC').replace(/[\u30a1-\u30f6]/gu, c => String.fromCodePoint(c.codePointAt(0) - 0x60)).normalize('NFC');
        }
        if (!readings || !reading) return stored;
        if (has(readings, reading)) return readings[reading];
        // Legacy entries lack JMdict POS evidence. Do not guess whether this is a
        // suru-verb or erase an existing level merely because the CSV adds する.
        if (!word.endsWith('する') && has(readings, reading + 'する')) return stored;
        return 0;
      }
      if (lang === 'cn') {
        if (has(corrections.chineseLevelEntryOverrides, id)) return corrections.chineseLevelEntryOverrides[id];
        if (has(corrections.chineseLevelWordOverrides, word)) return corrections.chineseLevelWordOverrides[word];
      } else {
        const key = word.replace(/\p{Decimal_Number}+$/u, '');
        if (has(corrections.koreanLevelWordOverrides, key)) return corrections.koreanLevelWordOverrides[key];
      }
      return stored;
    };
    const members = entries.filter(e => e && e.id != null && getLevel(e) === level).map(e => ({ wordId: e.id, skipped: skipped.has(JSON.stringify(e.id)) }));
    const sets = [];
    for (let i = 0; i < members.length; i += setSize) sets.push({ number: sets.length + 1, entries: members.slice(i, i + setSize) });
    return { language: lang, level, total: members.length, sets };
  }
  async function signIn() {
    const oauth = globalThis.google?.accounts?.oauth2;
    if (!oauth?.initTokenClient) throw fail('AUTH_UNAVAILABLE', 'Load Google Identity Services before signing in.');
    // No reuse of the legacy token in localStorage. An interactive user gesture is required.
    const epoch = ++authEpoch;
    const token = await new Promise((resolve, reject) => {
      let client;
      try {
        client = oauth.initTokenClient({
          client_id: CLIENT_ID, scope: DRIVE_SCOPE,
          callback: result => {
            if (!result?.access_token || result.error || !Number.isFinite(Number(result.expires_in))) reject(fail('AUTH_FAILED', 'Google authorization was not granted.'));
            else resolve({ token: result.access_token, expiresAt: Date.now() + Number(result.expires_in) * 1000 });
          },
          error_callback: () => reject(fail('AUTH_FAILED', 'Google authorization was cancelled or failed.'))
        });
        client.requestAccessToken({ prompt: 'consent' });
      } catch (_) { reject(fail('AUTH_FAILED', 'Google authorization could not be started.')); }
    });
    if (epoch !== authEpoch) throw fail('AUTH_CHANGED', 'Sign-in was superseded or cancelled.');
    auth = token;
    try {
      const response = await driveFetch('https://www.googleapis.com/drive/v3/about?fields=user(permissionId)');
      const info = await response.json();
      if (typeof info?.user?.permissionId !== 'string' || !info.user.permissionId) throw fail('AUTH_FAILED', 'Could not identify the Google account.');
      if (auth !== token) throw fail('AUTH_CHANGED', 'Google account changed while signing in.');
      token.accountId = info.user.permissionId;
      previews.clear();
      return { signedIn: true };
    } catch (error) { if (auth === token) auth = null; throw error; }
  }
  function signOut() { authEpoch++; auth = null; previews.clear(); }
  function requireAuth() {
    if (!auth || Date.now() >= auth.expiresAt - 5000) { auth = null; throw fail('SIGN_IN_REQUIRED', 'Sign in to Google Drive explicitly before using learning backup.'); }
    return auth;
  }
  async function driveFetch(url, init = {}) {
    const session = requireAuth();
    let response;
    try {
      response = await fetch(url, { ...init, credentials: 'omit', redirect: 'error', headers: { ...init.headers, Authorization: `Bearer ${session.token}` } });
    } catch (_) { throw fail('NETWORK_ERROR', 'Google Drive request failed; local data was not changed.'); }
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) { if (auth === session) auth = null; throw fail('AUTH_FAILED', 'Google Drive authorization expired or was denied.'); }
      throw fail('DRIVE_ERROR', `Google Drive request failed (${response.status}).`);
    }
    return response;
  }
  // One immutable file per operation. The legacy singleton remains readable.
  const snapshotPrefix = 'goldfish_learning_v1_';
  const snapshotPattern = /^goldfish_learning_v1_([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.json$/;
  function snapshotName(id) { return `${snapshotPrefix}${id}.json`; }
  function validFile(file) {
    return file && typeof file.id === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(file.id) &&
      typeof file.version === 'string' && /^\d+$/.test(file.version) &&
      typeof file.name === 'string' && (file.name === BACKUP_NAME || snapshotPattern.test(file.name)) && file.trashed !== true &&
      (file.createdTime == null || (typeof file.createdTime === 'string' && Number.isFinite(Date.parse(file.createdTime)))) &&
      (file.modifiedTime == null || (typeof file.modifiedTime === 'string' && Number.isFinite(Date.parse(file.modifiedTime))));
  }
  function sameRevision(a, b) { return Boolean(a && b && a.id === b.id && a.version === b.version && a.name === b.name); }
  function publicFile(file, duplicates) {
    return { id: file.id, name: file.name, version: file.version,
      snapshotId: snapshotPattern.exec(file.name)?.[1] || null, legacy: file.name === BACKUP_NAME,
      createdTime: file.createdTime || null, modifiedTime: file.modifiedTime || null,
      duplicateOperation: duplicates.get(file.name) > 1 };
  }
  async function listBackupsInternal() {
    const session = requireAuth(), files = [], ids = new Set(); let pageToken = null, pages = 0;
    do {
      if (++pages > 100) throw fail('DRIVE_ERROR', 'Too many Drive results to safely inspect.');
      const params = new URLSearchParams({ spaces: 'appDataFolder',
        q: `(name = '${BACKUP_NAME}' or name contains '${snapshotPrefix}') and trashed = false`,
        fields: 'nextPageToken,files(id,name,version,createdTime,modifiedTime,trashed)', pageSize: '100' });
      if (pageToken) params.set('pageToken', pageToken);
      const response = await driveFetch(`https://www.googleapis.com/drive/v3/files?${params}`);
      const data = await response.json();
      if (!Array.isArray(data.files) || data.files.some(file => !validFile(file)) ||
          (data.nextPageToken != null && (typeof data.nextPageToken !== 'string' || !data.nextPageToken))) throw fail('DRIVE_ERROR', 'Invalid Drive file listing.');
      for (const file of data.files) {
        if (ids.has(file.id)) throw fail('DRIVE_ERROR', 'Drive listing repeated a file; retry before making a decision.');
        ids.add(file.id); files.push(file);
      }
      pageToken = data.nextPageToken || null;
    } while (pageToken);
    if (session !== requireAuth()) throw fail('AUTH_CHANGED', 'Google account changed; retry.');
    // Drive's server creation time is a useful display order, not causal order.
    files.sort((a, b) => (Date.parse(b.createdTime || '') || 0) - (Date.parse(a.createdTime || '') || 0) || a.id.localeCompare(b.id));
    return files;
  }
  function duplicateCounts(files) {
    const counts = new Map();
    for (const file of files) counts.set(file.name, (counts.get(file.name) || 0) + 1);
    return counts;
  }
  async function listLearningBackups() {
    const files = await listBackupsInternal(), counts = duplicateCounts(files);
    return { snapshots: files.map(file => publicFile(file, counts)),
      suggestedFileId: files[0]?.id || null,
      orderingNote: 'Ordered by Drive creation time when available; this does not establish which snapshot contains the latest progress. Select a snapshot to preview.' };
  }
  async function metadata(id) {
    const response = await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,name,version,createdTime,modifiedTime,trashed`);
    const file = await response.json();
    if (!validFile(file) || file.id !== id) throw fail('DRIVE_ERROR', 'Invalid learning backup metadata.');
    return file;
  }
  async function remoteContent(file) {
    const response = await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`);
    const length = Number(response.headers.get('content-length'));
    if (length > MAX_JSON_BYTES + 4096) throw fail('INVALID_BACKUP', 'Learning backup is too large.');
    if (!response.body) throw fail('UNSUPPORTED', 'Streaming fetch is required to inspect learning backups.');
    const reader = response.body.getReader(), chunks = []; let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read(); if (done) break;
        size += value.length; if (size > MAX_JSON_BYTES + 4096) throw fail('INVALID_BACKUP', 'Learning backup is too large.');
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    let parsed;
    try {
      const bytes = new Uint8Array(size); let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
      parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch (_) { throw fail('INVALID_BACKUP', 'Learning backup is not valid UTF-8 JSON.'); }
    const envelope = validateEnvelope(parsed), match = snapshotPattern.exec(file.name);
    if (match && match[1] !== envelope.snapshotId) throw fail('INVALID_BACKUP', 'Snapshot ID does not match its file name.');
    const after = await metadata(file.id);
    if (!sameRevision(file, after)) throw fail('REMOTE_CHANGED', 'Remote snapshot changed during download; retry preview.');
    return envelope;
  }
  function accountPending(current, accountId) {
    if (current.pendingBackups !== undefined && !Array.isArray(current.pendingBackups)) throw fail('INVALID_LEARNING', 'Invalid pending backup state.');
    return (current.pendingBackups || []).find(item => item.accountId === accountId) || null;
  }
  async function learningStatus() {
    const local = await readLocal(), notebook = await getNotebook();
    const signedIn = Boolean(auth && Date.now() < auth.expiresAt - 5000);
    const known = signedIn && local.known?.accountId === auth.accountId ? local.known : null;
    const pending = signedIn ? accountPending(local, auth.accountId) : null;
    return { hasLocalData: local.generation > 0 || notebook.length > 0, generation: local.generation, signedIn,
      dirty: !known || known.generation !== local.generation || known.notebook !== JSON.stringify(notebook),
      lastBackupAt: known?.at || null, pendingBackup: Boolean(pending), pendingOutcomeUnknown: Boolean(pending?.attempted) };
  }
  async function inspectLearning() {
    const session = requireAuth(), local = await readLocal(), notebook = await getNotebook(), files = await listBackupsInternal(), counts = duplicateCounts(files);
    if (session !== requireAuth()) throw fail('AUTH_CHANGED', 'Google account changed; retry.');
    const known = local.known?.accountId === session.accountId ? local.known : null;
    const knownFile = known && files.find(file => file.id === known.id && file.version === known.version);
    const pending = accountPending(local, session.accountId);
    const status = pending ? 'backup-pending' : !files.length ? (known ? 'remote-missing' : 'no-remote') :
      !knownFile ? 'snapshots-available' : known.generation === local.generation && known.notebook === JSON.stringify(notebook) ? 'up-to-date' : 'local-changed';
    return { status, localGeneration: local.generation, localDirty: !known || known.generation !== local.generation || known.notebook !== JSON.stringify(notebook),
      knownFileId: knownFile?.id || null, pendingSnapshotId: pending?.snapshotId || null,
      otherSnapshotCount: files.filter(file => file.id !== knownFile?.id).length,
      duplicateOperationCount: [...counts.values()].filter(count => count > 1).length,
      snapshots: files.map(file => publicFile(file, counts)), suggestedFileId: files[0]?.id || null,
      orderingNote: 'Other snapshots may contain different progress; Drive creation time is only a display order, not proof of newer progress. Nothing is merged.' };
  }
  async function getOrCreatePending(session) {
    return withNotebookLock('readonly', async noteStore => {
    const notebook = validateNotebook(await request(noteStore.getAll()));
    const db = await learning(), tx = db.transaction(LEARNING_STORE, 'readwrite'), done = completed(tx), store = tx.objectStore(LEARNING_STORE);
    const current = await request(store.get('learning')) || { state: {}, generation: 0, known: null };
    if (auth !== session || Date.now() >= session.expiresAt - 5000) { tx.abort(); await done.catch(() => {}); throw fail('AUTH_CHANGED', 'Google account changed; retry.'); }
    if (!Number.isSafeInteger(current.generation) || current.generation < 0) { tx.abort(); await done.catch(() => {}); throw fail('INVALID_LEARNING', 'Invalid local learning generation.'); }
    let pending = accountPending(current, session.accountId);
    if (!current.generation && !notebook.length && !pending) { tx.abort(); await done.catch(() => {}); throw fail('NO_LOCAL_DATA', 'Save learning data or notebook entries before creating a backup.'); }
    if (!pending) {
      if ((current.pendingBackups || []).length >= 8) { tx.abort(); await done.catch(() => {}); throw fail('TOO_MANY_PENDING', 'Resolve pending backups for other accounts before creating more.'); }
      const envelope = validateEnvelope({ schemaVersion: 1, snapshotId: uuid(), createdAt: new Date().toISOString(), state: current.state, notebook });
      pending = { accountId: session.accountId, snapshotId: envelope.snapshotId, envelope, generation: current.generation, attempted: false };
      current.pendingBackups = [...(current.pendingBackups || []), pending];
      store.put(current, 'learning');
    }
    await done;
    return pending;
    });
  }
  async function claimPending(session, id) {
    const db = await learning(), tx = db.transaction(LEARNING_STORE, 'readwrite'), done = completed(tx), store = tx.objectStore(LEARNING_STORE);
    const current = await request(store.get('learning')), pending = current && accountPending(current, session.accountId);
    if (auth !== session || Date.now() >= session.expiresAt - 5000) { tx.abort(); await done.catch(() => {}); throw fail('AUTH_CHANGED', 'Google account changed; retry.'); }
    if (!pending || pending.snapshotId !== id || pending.attempted) { await done; return false; }
    pending.attempted = true; store.put(current, 'learning'); await done; return true;
  }
  async function confirmPending(session, pending, file, files) {
    const envelope = await remoteContent(file);
    if (JSON.stringify(envelope) !== JSON.stringify(validateEnvelope(pending.envelope))) throw fail('DUPLICATE_OPERATION', 'Remote snapshot has the same operation ID but different content. Inspect snapshots manually; nothing was overwritten.');
    if (session !== requireAuth()) throw fail('AUTH_CHANGED', 'Google account changed during backup; inspect snapshots before retrying.');
    const db = await learning(), tx = db.transaction(LEARNING_STORE, 'readwrite'), done = completed(tx), store = tx.objectStore(LEARNING_STORE);
    const current = await request(store.get('learning')), saved = current && accountPending(current, session.accountId);
    if (auth !== session || Date.now() >= session.expiresAt - 5000) { tx.abort(); await done.catch(() => {}); throw fail('AUTH_CHANGED', 'Google account changed; inspect snapshots before retrying.'); }
    if (!current || !saved || saved.snapshotId !== pending.snapshotId) {
      await done;
      throw fail('BACKUP_UNCONFIRMED', 'Snapshot may exist, but the pending operation changed. Inspect the snapshot list.');
    }
    current.pendingBackups = current.pendingBackups.filter(item => item.accountId !== session.accountId);
    current.known = { id: file.id, version: file.version, accountId: session.accountId, generation: pending.generation, notebook: pending.envelope.notebook === undefined ? null : JSON.stringify(pending.envelope.notebook), at: new Date().toISOString() };
    store.put(current, 'learning'); await done;
    const notebookNow = await getNotebook();
    return { status: current.generation === pending.generation && current.known.notebook === JSON.stringify(notebookNow) ? 'backed-up' : 'backed-up-local-changed',
      generation: pending.generation, fileId: file.id, snapshotId: pending.snapshotId,
      otherSnapshotCount: files.filter(item => item.id !== file.id).length,
      duplicateOperationCount: [...duplicateCounts(files).values()].filter(count => count > 1).length };
  }
  async function backupLearning() {
    const session = requireAuth(), files = await listBackupsInternal();
    const { before, notebook } = await withNotebookLock('readonly', async store => ({
      notebook: await request(store.getAll()), before: await readLocal()
    }));
    if (session !== requireAuth()) throw fail('AUTH_CHANGED', 'Google account changed; retry.');
    if (!before.generation && !notebook.length && !accountPending(before, session.accountId)) throw fail('NO_LOCAL_DATA', 'Save learning data or notebook entries before creating a backup.');
    const known = before.known?.accountId === session.accountId ? before.known : null;
    if (!accountPending(before, session.accountId) && known?.generation === before.generation && known.notebook === JSON.stringify(notebook) &&
        files.some(file => file.id === known.id && file.version === known.version)) return { status: 'up-to-date', generation: before.generation, fileId: known.id,
          otherSnapshotCount: files.filter(file => file.id !== known.id).length,
          duplicateOperationCount: [...duplicateCounts(files).values()].filter(count => count > 1).length };
    const pending = await getOrCreatePending(session), name = snapshotName(pending.snapshotId);
    let matches = files.filter(file => file.name === name);
    if (matches.length > 1) throw fail('DUPLICATE_OPERATION', 'Multiple files have the same backup operation ID. List and preview them individually; no file was overwritten.');
    if (matches.length === 1) return confirmPending(session, pending, matches[0], files);
    if (pending.attempted || !await claimPending(session, pending.snapshotId)) {
      // POST may have succeeded despite a timeout or another tab still uploading.
      // Never retry the same operation blindly: Drive permits duplicate names.
      throw fail('BACKUP_UNCERTAIN', 'A previous upload may still appear. Wait and retry; if it does not, explicitly abandon the pending operation before making a new snapshot.');
    }
    // Drive multipart uploads use multipart/related, not FormData's multipart/form-data.
    const metadataJson = JSON.stringify({ name, parents: ['appDataFolder'] });
    const envelopeJson = JSON.stringify(pending.envelope);
    let boundary;
    do { boundary = `goldfish_${uuid()}`; } while (metadataJson.includes(boundary) || envelopeJson.includes(boundary));
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`, metadataJson,
      `\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`, envelopeJson,
      `\r\n--${boundary}--\r\n`
    ], { type: `multipart/related; boundary=${boundary}` });
    const response = await driveFetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,version,createdTime,modifiedTime,trashed', { method: 'POST', body });
    const created = await response.json();
    if (!validFile(created) || created.name !== name) throw fail('BACKUP_UNCONFIRMED', 'Drive did not confirm the snapshot; inspect the snapshot list before retrying.');
    const checked = await listBackupsInternal();
    matches = checked.filter(file => file.name === name);
    if (matches.length > 1) throw fail('DUPLICATE_OPERATION', 'Multiple files have the same backup operation ID. List and preview them individually; no file was overwritten.');
    if (matches.length !== 1 || !sameRevision(created, matches[0])) throw fail('BACKUP_UNCONFIRMED', 'Snapshot is not yet confirmed in Drive listing; wait and retry.');
    return confirmPending(session, pending, matches[0], checked);
  }
  async function abandonPendingLearningBackup({ confirm = false } = {}) {
    if (confirm !== true) throw fail('CONFIRM_REQUIRED', 'Confirm that an uncertain upload may still appear in Drive. No remote files will be deleted.');
    const session = requireAuth(), db = await learning(), tx = db.transaction(LEARNING_STORE, 'readwrite'), done = completed(tx), store = tx.objectStore(LEARNING_STORE);
    const current = await request(store.get('learning'));
    if (auth !== session || Date.now() >= session.expiresAt - 5000) { tx.abort(); await done.catch(() => {}); throw fail('AUTH_CHANGED', 'Google account changed; retry.'); }
    const pending = current && accountPending(current, session.accountId);
    if (pending) { current.pendingBackups = current.pendingBackups.filter(item => item.accountId !== session.accountId); store.put(current, 'learning'); }
    await done;
    return { status: pending ? 'abandoned-locally' : 'no-pending', snapshotId: pending?.snapshotId || null };
  }
  async function previewLearningRestore(fileId) {
    const session = requireAuth(), local = await readLocal(), notebook = await getNotebook(), files = await listBackupsInternal();
    if (!files.length) throw fail('NO_REMOTE', 'No learning snapshot exists in this Google account.');
    if (fileId === undefined && files.length !== 1) throw fail('SELECT_SNAPSHOT', 'Multiple snapshots exist. List them and select a file ID to preview; none has been applied.');
    const file = fileId === undefined ? files[0] : files.find(item => item.id === fileId);
    if (!file) throw fail('INVALID_SNAPSHOT', 'The selected snapshot is not present in this account.');
    const envelope = await remoteContent(file);
    if (session !== requireAuth()) throw fail('AUTH_CHANGED', 'Google account changed; retry preview.');
    const id = uuid(); previews.clear();
    previews.set(id, { accountId: session.accountId, file, envelope, generation: local.generation, notebook: JSON.stringify(notebook) });
    const counts = duplicateCounts(files);
    return { previewId: id, file: publicFile(file, counts), state: validateJson(envelope.state), snapshotId: envelope.snapshotId,
      createdAt: envelope.createdAt, localGeneration: local.generation, remoteVersion: file.version,
      notebookIncluded: envelope.notebook !== undefined, notebook: envelope.notebook === undefined ? null : validateNotebook(envelope.notebook) };
  }
  async function restoreLearning(previewId, { confirm = false } = {}) {
    if (confirm !== true) throw fail('CONFIRM_REQUIRED', 'Restoring replaces local learning state; explicitly confirm after previewing and exporting it.');
    const preview = previews.get(previewId), session = requireAuth();
    if (!preview || preview.accountId !== session.accountId) throw fail('INVALID_PREVIEW', 'Preview is missing or belongs to another account.');
    const files = await listBackupsInternal(), file = files.find(item => item.id === preview.file.id);
    if (!sameRevision(file, preview.file)) throw fail('REMOTE_CHANGED', 'Selected snapshot changed or disappeared since preview; preview again.');
    const checked = await metadata(file.id);
    if (!sameRevision(file, checked)) throw fail('REMOTE_CHANGED', 'Selected snapshot changed since preview; preview again.');
    if (session !== requireAuth()) throw fail('AUTH_CHANGED', 'Google account changed; retry preview.');
    const includesNotebook = preview.envelope.notebook !== undefined;
    let learningCommitted = false;
    try {
      const generation = await withNotebookLock(includesNotebook ? 'readwrite' : 'readonly', async noteStore => {
        const notebook = await request(noteStore.getAll());
        if (includesNotebook && JSON.stringify(notebook) !== preview.notebook) throw fail('LOCAL_CHANGED', 'Local notebook changed since preview; preview again.');
        const db = await learning(), tx = db.transaction(LEARNING_STORE, 'readwrite'), done = completed(tx), store = tx.objectStore(LEARNING_STORE);
        const current = await request(store.get('learning')) || { generation: 0 };
        if (auth !== session || Date.now() >= session.expiresAt - 5000) { tx.abort(); await done.catch(() => {}); throw fail('AUTH_CHANGED', 'Google account changed; retry preview.'); }
        if (current.generation !== preview.generation || !Number.isSafeInteger(current.generation) || current.generation >= Number.MAX_SAFE_INTEGER) {
          tx.abort(); await done.catch(() => {}); throw fail('LOCAL_CHANGED', 'Local learning changed since preview; preview again.');
        }
        const generation = current.generation + 1;
        store.put({ ...current, state: validateJson(preview.envelope.state), generation,
          known: { id: file.id, version: file.version, accountId: session.accountId, generation,
            notebook: includesNotebook ? JSON.stringify(preview.envelope.notebook) : null, at: new Date().toISOString() } }, 'learning');
        await done; learningCommitted = true;
        if (includesNotebook) {
          noteStore.clear();
          for (const record of preview.envelope.notebook) noteStore.add(record);
        }
        return generation;
      });
      previews.delete(previewId);
      if (includesNotebook) localModified();
      return { status: 'restored', generation, fileId: file.id, notebookRestored: includesNotebook };
    } catch (error) {
      if (learningCommitted) {
        previews.delete(previewId);
        if (error.code === 'LOCAL_STORAGE') throw error;
        throw fail('PARTIAL_RESTORE', 'Learning was restored but the notebook transaction failed. Notebook was not changed; preview again before retrying.');
      }
      throw error;
    }
  }

  async function syncLearning({ action, previewId, fileId, confirm } = {}) {
    if (action === 'inspect') return inspectLearning();
    if (action === 'list') return listLearningBackups();
    if (action === 'backup') return backupLearning();
    if (action === 'preview') return previewLearningRestore(fileId);
    if (action === 'restore') return restoreLearning(previewId, { confirm });
    if (action === 'abandon-pending') return abandonPendingLearningBackup({ confirm });
    throw fail('INVALID_ACTION', 'Choose inspect, list, backup, preview, restore or abandon-pending.');
  }
  function close() {
    signOut();
    dictPromise?.then(db => db.close()).catch(() => {});
    learningPromise?.then(db => db.close()).catch(() => {});
    dictPromise = null; learningPromise = null;
  }
  return { getEntries, getNotebook, save, unsave, isSaved, getCustomNotebooks, createNotebook, renameNotebook, deleteNotebook, addNotebookEntry, removeNotebookEntry, setNotebookEntrySkipped, setLevelEntrySkipped, getLevelNotebook, ...(options.hskCharacters ? { getCharacterNotebook, setCharacterEntrySkipped } : {}), ...(options.joyoKanji ? { getJoyoNotebook, setJoyoEntrySkipped } : {}), ...(options.jlptKanji ? { getJlptKanjiNotebook, setJlptKanjiEntrySkipped } : {}), dictionaryStatus, installDictionaries, updateJapaneseDictionary,
    loadLearning, loadLearningWithVersion, saveLearning, learningStatus, signIn, signOut, inspectLearning, backupLearning,
    listLearningBackups, previewLearningRestore, restoreLearning, abandonPendingLearningBackup, syncLearning, close };
}

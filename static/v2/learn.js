/* Local, independent learning pathway. Dictionary records are never modified. */
const KEY = 'v2Learning';
const DAY = 86400000;
const HAN = /\p{Script=Han}/u;
const HANGUL = /[\uac00-\ud7a3]/u;
const canonicalLanguage = lang => lang === 'ja' ? 'jp' : lang === 'kr' ? 'ko' : lang;
const validWordId = id => (typeof id === 'string' && id.length > 0 && id.length <= 1024) || (typeof id === 'number' && Number.isFinite(id));
const NAMES = { cn: 'Chinese', jp: 'Japanese', ko: 'Korean' };
const SOURCE = {
  cn: 'HSK 3.0 word-list tags (project import; OCR not extensively proofread)',
  jp: 'JLPT tags from the project’s jlpt.csv (approximate, not official placement)',
  ko: 'Project TOPIK source A/B word tags, shown as TOPIK I/II; approximate vocabulary bands, not individual TOPIK grades 1–6'
};
const LEVELS = { cn: [1, 2, 3, 4, 5, 6, 7], jp: [5, 4, 3, 2, 1], ko: [1, 2] };
const levelName = (lang, level) => lang === 'cn' ? (level === 7 ? 'HSK 7–9' : `HSK ${level}`) : lang === 'jp' ? `JLPT N${level}` : `TOPIK ${level === 1 ? 'I' : 'II'}`;
const form = (lang, e) => String((lang === 'cn' ? e.simplified : e.word) || '').trim();
const reading = (lang, e) => String((lang === 'cn' ? e.pinyin : lang === 'jp' ? e.furigana : '') || '').trim();
const levelOf = (lang, e, corrections = {}) => {
  const stored = Number(e[lang === 'cn' ? 'hsk' : lang === 'jp' ? 'jlpt' : 'topik']) || 0;
  const has = (map, key) => map && Object.hasOwn(map, key);
  const word = form(lang, e), id = String(e.id);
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
    const entries = corrections.chineseLevelEntryOverrides, words = corrections.chineseLevelWordOverrides;
    if (has(entries, id)) return entries[id];
    if (has(words, word)) return words[word];
  } else if (lang === 'ko') {
    const words = corrections.koreanLevelWordOverrides;
    const key = word.replace(/\p{Decimal_Number}+$/u, '');
    if (has(words, key)) return words[key];
  }
  return stored;
};
const isCharacter = (lang, e) => lang !== 'ko' && Array.from(form(lang, e)).length === 1 && HAN.test(form(lang, e));
const scheduleKey = (kind, id, prompt) => JSON.stringify([kind, String(id), prompt]);
const meanings = e => String(e.meaning || '').split(/[;/]/).map(x => x.trim()).filter(Boolean);
const dateText = time => new Date(time).toLocaleString();

export async function mountLearn(container, api) {
  const mountKey = Symbol.for('goldfish.v2.learn.mount');
  container[mountKey]?.abort();
  const controller = new AbortController();
  container[mountKey] = controller;
  let pendingWrites = 0, saveFailed = false, conflict = false;
  let beforeUnloadInstalled = false;
  const beforeUnload = event => { event.preventDefault(); event.returnValue = ''; };
  function updateUnloadGuard() {
    if (typeof window === 'undefined') return;
    const needed = !controller.signal.aborted && (pendingWrites > 0 || saveFailed);
    if (needed && !beforeUnloadInstalled) window.addEventListener('beforeunload', beforeUnload);
    if (!needed && beforeUnloadInstalled) window.removeEventListener('beforeunload', beforeUnload);
    beforeUnloadInstalled = needed;
  }
  controller.signal.addEventListener('abort', updateUnloadGuard);
  const cleanup = () => {
    controller.abort();
    if (container[mountKey] === controller) delete container[mountKey];
  };
  // The host must consult this before replacing the view; beforeunload cannot
  // prevent in-app navigation. A false result must not trigger cleanup.
  cleanup.canNavigate = () => pendingWrites === 0 && !saveFailed;
  cleanup.navigationState = () => ({ pending: pendingWrites > 0, failed: saveFailed, conflict });
  cleanup.navigationMessage = () => pendingWrites ? 'A learning save is still pending. Wait before leaving.' :
    conflict ? 'Learning has a conflict. Export the unsaved draft before discarding it.' :
    saveFailed ? 'Learning changes are not saved. Retry or export the draft before leaving.' : '';
  const lang = api.language();
  const esc = value => api.escape(String(value == null ? '' : value));
  if (!LEVELS[lang]) {
    container.textContent = 'Learning is not available for this language.';
    return cleanup;
  }
  container.innerHTML = '<section aria-live="polite">Loading learning…</section>';
  let entries, root, generation;
  const versioned = typeof api.loadLearningWithVersion === 'function';
  try {
    let loaded;
    [entries, loaded] = await Promise.all([api.getEntries(lang), versioned ? api.loadLearningWithVersion() : api.loadLearning()]);
    if (versioned) {
      if (!loaded || !Number.isSafeInteger(loaded.generation) || loaded.generation < 0 || !Object.hasOwn(loaded, 'state')) throw new Error('Learning version is unavailable');
      root = loaded.state; generation = loaded.generation;
    } else root = loaded;
    if (!Array.isArray(entries)) throw new Error('Dictionary entries are unavailable');
    if (root != null && (typeof root !== 'object' || Array.isArray(root))) throw new Error('Learning data has an unsupported format');
    root = root || {};
    const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
    if (root[KEY] != null && (!object(root[KEY]) || root[KEY].version !== 1 || !object(root[KEY].profiles))) {
      throw new Error('Learning data has an unsupported version');
    }
    const existing = root[KEY]?.profiles[lang];
    if (existing != null && (!object(existing) || !LEVELS[lang].includes(existing.level) ||
        ['schedules', 'exposures', 'probes', 'skippedLessons'].some(key => existing[key] != null && !object(existing[key])) ||
        (existing.skippedLessons != null && ['word', 'character'].some(kind => existing.skippedLessons[kind] != null &&
          (!Array.isArray(existing.skippedLessons[kind]) || existing.skippedLessons[kind].some(id => typeof id !== 'string')))) ||
        (existing.savedWordSkips != null && (!Array.isArray(existing.savedWordSkips) || existing.savedWordSkips.some(id => !validWordId(id)))) ||
        (existing.lessonsSinceProbe != null && (!Number.isSafeInteger(existing.lessonsSinceProbe) || existing.lessonsSinceProbe < 0)))) {
      throw new Error('Learning profile has an unsupported format');
    }
  } catch (err) {
    if (controller.signal.aborted) return cleanup;
    container.textContent = `Could not load learning data: ${err.message || err}. No changes were made; reopen Learn to retry.`;
    return cleanup;
  }
  if (controller.signal.aborted) return cleanup;
  if (!root[KEY]) root[KEY] = { version: 1, profiles: {} };
  let profiles = root[KEY].profiles;
  let profile = profiles[lang] || null;
  const byId = new Map();
  for (const e of entries) {
    if (e && e.id != null && form(lang, e) && String(e.meaning || '').trim() && !byId.has(String(e.id))) byId.set(String(e.id), e);
  }
  const items = [...byId.values()];
  const byTypedId = new Map(entries.filter(e => e && e.id != null && form(lang, e) && String(e.meaning || '').trim()).map(e => [JSON.stringify(e.id), e]));
  let view = profile ? 'home' : 'onboarding';
  let session = null;
  let notice = '';
  let notebooks = [];
  const notebookSupported = ['getCustomNotebooks', 'getLevelNotebook', 'setNotebookEntrySkipped', 'setLevelEntrySkipped'].every(k => typeof api[k] === 'function');
  if (notebookSupported) {
    try { notebooks = await api.getCustomNotebooks(); }
    catch (err) { notice = `Could not load notebooks: ${err.message || err}`; }
    if (controller.signal.aborted) return cleanup;
  }
  let busy = false;
  let writeChain = Promise.resolve();

  async function persist() {
    if (conflict) return false;
    let snapshot;
    try { snapshot = JSON.parse(JSON.stringify(root)); }
    catch (err) {
      saveFailed = true; notice = `Could not prepare learning data for saving: ${err.message || err}.`;
      updateUnloadGuard(); return false;
    }
    ++pendingWrites; updateUnloadGuard();
    // Capture the expected generation when the queued write runs, not when it
    // is enqueued: successful earlier writes advance it. A conflict stops all
    // later queued writes rather than retrying against somebody else's state.
    const write = writeChain.catch(() => {}).then(async () => {
      if (conflict) throw Object.assign(new Error('Learning state is in conflict.'), { code: 'LEARNING_CONFLICT' });
      if (!versioned) return api.saveLearning(snapshot);
      const expected = generation;
      try {
        const next = await api.saveLearning(snapshot, expected);
        if (!Number.isSafeInteger(next) || next !== expected + 1) {
          throw Object.assign(new Error('The save outcome could not be verified.'), { code: 'LEARNING_UNCERTAIN' });
        }
        generation = next;
      } catch (err) {
        if (err?.code === 'LEARNING_CONFLICT' || err?.code === 'LOCAL_CHANGED' || err?.code === 'LEARNING_UNCERTAIN') conflict = true;
        throw err;
      }
    });
    writeChain = write;
    try { await write; saveFailed = false; return true; }
    catch (err) {
      saveFailed = true;
      if (err?.code === 'LEARNING_CONFLICT' || err?.code === 'LOCAL_CHANGED' || err?.code === 'LEARNING_UNCERTAIN') {
        conflict = true;
        notice = err.code === 'LEARNING_UNCERTAIN' ? 'The save outcome is uncertain; do not retry this draft automatically.' : 'Learning data changed elsewhere. This draft was not written over the other changes.';
      } else notice = `Local save failed: ${err.message || err}. Retry saving or export the draft before leaving.`;
      return false;
    } finally { --pendingWrites; updateUnloadGuard(); }
  }
  function profileDefaults(p) {
    p.schedules ||= {};
    p.exposures ||= {};
    p.probes ||= {};
    p.lessonsSinceProbe ||= 0;
    return p;
  }
  if (profile) profileDefaults(profile);
  const hasReading = e => lang !== 'ko' && !!reading(lang, e) && (lang !== 'jp' || reading(lang, e) !== form(lang, e));
  // Readings are whole-entry values, not character-by-character alignments.
  // Never expose them while the learner is answering a reading prompt.
  const wordHtml = (e, showReading) => {
    const word = esc(form(lang, e));
    const r = lang !== 'ko' && showReading ? reading(lang, e) : '';
    return `<strong style="font-size:2em">${r ? `<ruby>${word}<rt>${esc(r)}</rt></ruby>` : word}</strong>`;
  };
  const promptTypes = e => hasReading(e) ? ['meaning', 'reading'] : ['meaning'];
  const current = () => session && session.queue[session.index];
  const label = prompt => prompt === 'flashcard' ? 'Recall the meaning and reading' : prompt === 'reading' ? (lang === 'cn' ? 'Reading (numbered pinyin, including tones)' : 'Whole-word reading (kana)') : 'Meaning (English)';
  const levelSelect = selected => LEVELS[lang].map(l => `<option value="${l}"${Number(selected) === l ? ' selected' : ''}>${esc(levelName(lang, l))}</option>`).join('');
  const availableSchedules = () => Object.entries(profile.schedules).filter(([, s]) => s && (s.wordId !== undefined ? byTypedId.has(JSON.stringify(s.wordId)) : byId.has(String(s.id))) && (s.kind === 'word' || (s.kind === 'character' && isCharacter(lang, byId.get(String(s.id))))) && (s.prompt === 'meaning' || s.prompt === 'flashcard' || (s.prompt === 'reading' && hasReading(byId.get(String(s.id))))));
  const dueItems = () => availableSchedules().filter(([, s]) => Number(s.due) <= Date.now()).sort((a, b) => a[1].due - b[1].due);
  // Schedules are the durable record of attempted prompts, including older
  // versions. A completed set means attempted, not correct or mastered.
  function studiedWords() {
    const ids = new Set(Object.values(profile.schedules).filter(s => s && s.kind === 'word' && s.id != null).map(s => String(s.id)));
    return [...ids].map(id => {
      const entry = byId.get(id);
      const schedules = Object.values(profile.schedules).filter(s => s && s.kind === 'word' && String(s.id) === id);
      const attempted = entry ? [...promptTypes(entry), 'flashcard'].filter(p => schedules.some(s => s.prompt === p)) : [];
      return { id, entry, attempted, complete: !!entry && (attempted.includes('flashcard') || promptTypes(entry).every(p => attempted.includes(p))) };
    });
  }
  const related = e => {
    const chars = Array.from(form(lang, e)).filter(c => HAN.test(c));
    if (!chars.length || lang === 'ko') return [];
    const target = chars[0];
    return items.filter(x => String(x.id) !== String(e.id) && levelOf(lang, x, api.levelCorrections) === Number(profile.level) && Array.from(form(lang, x)).length > 1 && form(lang, x).includes(target)).slice(0, 4);
  };
  const relatedHtml = e => {
    const words = related(e);
    return words.length ? `<p>Related dictionary words at the selected level containing ${esc(Array.from(form(lang, e)).find(c => HAN.test(c)))} (whole-word readings; not character-reading alignments):</p><ul>${words.map(w => `<li><strong>${esc(form(lang, w))}</strong> ${esc(reading(lang, w))} — ${esc(w.meaning)}</li>`).join('')}</ul>` : '<p>Related words unavailable.</p>';
  };
  function header(title) {
    const warning = conflict
      ? '<p role="alert">Saving is paused to protect other changes. Export this unsaved draft, then leave and reopen Learn to load the current local data. The draft is not merged automatically. <button type="button" data-action="export-draft">Export unsaved draft</button></p>'
      : saveFailed ? '<p role="alert">Some changes have not been saved locally. <button type="button" data-action="retry">Retry local save</button> <button type="button" data-action="export-draft">Export unsaved draft</button></p>' : '';
    return `<section class="learn-v2" aria-label="Learning"><h2>${esc(NAMES[lang])} · ${esc(title)}</h2>${notice ? `<p role="status">${esc(notice)}</p>` : ''}${warning}${!versioned ? '<p class="learn-warning">This storage interface cannot detect concurrent learning changes. Avoid editing learning progress in another tab or device at the same time.</p>' : ''}`;
  }
  function notebookSelector() {
    if (!notebookSupported && typeof api.getNotebook !== 'function') return '';
    const options = [
      ...(typeof api.getNotebook === 'function' ? [`<option value="saved">Saved words · ${esc(NAMES[lang])}</option>`] : []),
      ...(notebookSupported ? LEVELS[lang].map(l => `<option value="level:${l}">${esc(levelName(lang, l))} · level notebook</option>`) : []),
      ...(lang === 'jp' && typeof api.getJoyoNotebook === 'function' && typeof api.setJoyoEntrySkipped === 'function' ? [1, 2, 3, 4, 5, 6, 7].map(l => `<option value="joyo:${l}">${l === 7 ? 'Secondary school (remaining Jōyō)' : `Grade ${l} Jōyō kanji`}</option>`) : []),
      ...(lang === 'jp' && typeof api.getJlptKanjiNotebook === 'function' && typeof api.setJlptKanjiEntrySkipped === 'function' ? [5, 4, 3, 2, 1].map(l => `<option value="jlpt-kanji:${l}">JLPT N${l} kanji · unofficial</option>`) : []),
      ...(lang === 'cn' && typeof api.getCharacterNotebook === 'function' && typeof api.setCharacterEntrySkipped === 'function' ? [1, 2, 3, 4, 5, 6].map(l => `<option value="character:${l}">HSK ${l} characters · Huamake</option>`) : []),
      ...(notebookSupported ? notebooks.map((n, i) => `<option value="custom:${i}">${esc(n.name)} · custom notebook</option>`) : [])
    ].join('');
    return `<section aria-label="Notebook session"><h3>Study a notebook</h3><p>Choose a notebook for a flashcard session in the current language. Level notebooks include all available words at that level. HSK, Jōyō and unofficial JLPT kanji character notebooks use separate source lists and matching standalone dictionary meanings. HSK character cards show up to two pinyin readings selected using HSK vocabulary and Make Me a Hanzi, checked against CC-CEDICT (a learner-relevance estimate, not measured frequency); when unsupported, standalone CC-CEDICT readings are used alphabetically, not frequency-ranked; Japanese kanji cards show up to three source onyomi. Readings may be incomplete or context-dependent. Skipped words stay excluded from that notebook and language. Re-include custom, character and level words in Notebook; manage Saved words skips here.</p><form data-form="notebook-session"><label>Notebook <select name="notebook">${options}</select></label> <button>Start flashcards</button></form>${profile?.savedWordSkips?.length ? `<p>${profile.savedWordSkips.length} Saved words skipped for ${esc(NAMES[lang])}. Skips persist even if a word is unsaved and saved again. <button type="button" data-action="restore-saved-skips">Re-include all skipped Saved words</button></p>` : ''}</section>`;
  }
  async function startNotebook(value) {
    const [type, raw] = String(value).split(':');
    let source, members;
    if (type === 'saved' && raw === undefined && typeof api.getNotebook === 'function') {
      source = { kind: 'saved' };
      const skipped = new Set((profile?.savedWordSkips || []).map(id => JSON.stringify(id)));
      const seen = new Set();
      members = (await api.getNotebook()).filter(record => {
        if (!record || typeof record !== 'object') return false;
        const key = JSON.stringify(record.word_id);
        if (canonicalLanguage(record.language) !== lang || !validWordId(record.word_id) || seen.has(key)) return false;
        seen.add(key); return true;
      }).map(record => ({ wordId: record.word_id, skipped: skipped.has(JSON.stringify(record.word_id)) }));
    } else if (type === 'level' && notebookSupported && LEVELS[lang].includes(Number(raw))) {
      source = { kind: 'level', level: Number(raw) };
      const book = await api.getLevelNotebook(lang, source.level, { corrections: api.levelCorrections || {} });
      members = book.sets.flatMap(set => set.entries);
    } else if (type === 'character' && lang === 'cn' && /^[1-6]$/.test(raw) && typeof api.getCharacterNotebook === 'function' && typeof api.setCharacterEntrySkipped === 'function') {
      source = { kind: 'character', level: Number(raw) };
      members = (await api.getCharacterNotebook(source.level)).entries;
    } else if (type === 'joyo' && /^[1-7]$/.test(raw) && lang === 'jp' && typeof api.getJoyoNotebook === 'function' && typeof api.setJoyoEntrySkipped === 'function') {
      source = { kind: 'joyo', level: Number(raw) };
      members = (await api.getJoyoNotebook(source.level)).entries;
    } else if (type === 'jlpt-kanji' && /^[1-5]$/.test(raw) && lang === 'jp' && typeof api.getJlptKanjiNotebook === 'function' && typeof api.setJlptKanjiEntrySkipped === 'function') {
      source = { kind: 'jlpt-kanji', level: Number(raw) };
      members = (await api.getJlptKanjiNotebook(source.level)).entries;
    } else if (type === 'custom' && notebookSupported && /^(0|[1-9]\d*)$/.test(raw) && notebooks[Number(raw)]) {
      // Refresh membership at session start rather than using an old selection.
      const selected = notebooks[Number(raw)];
      const fresh = await api.getCustomNotebooks();
      const book = fresh.find(n => n.id === selected.id);
      if (!book) throw new Error('This notebook no longer exists. Reopen Learn.');
      source = { kind: 'custom', id: book.id };
      members = book.entries.filter(member => member.language === lang);
    } else throw new Error('Choose an available notebook.');
    const queue = members.filter(m => !m.skipped && byTypedId.has(JSON.stringify(m.wordId))).map(m => ({ id: String(m.wordId), wordId: m.wordId, character: m.character, onyomi: m.onyomi || [], readings: source.kind === 'character' && Array.isArray(m.readings) ? m.readings.slice(0, 2) : [], kind: 'word', prompt: 'flashcard', phase: 'card' }));
    if (!profile) profile = profiles[lang] = profileDefaults({ level: LEVELS[lang][0], diagnostics: true });
    session = { mode: 'notebook', source, queue, index: 0, completed: 0, answered: 0 };
    if (!queue.length) notice = 'No available, unskipped dictionary entries in this notebook.';
    view = 'session';
  }
  async function skipNotebookCard(task) {
    if (session.source.kind === 'saved') {
      const skipped = profile.savedWordSkips ||= [];
      if (!skipped.some(id => JSON.stringify(id) === JSON.stringify(task.wordId))) skipped.push(task.wordId);
      advance();
      await persist();
      return;
    }
    if (saveFailed || pendingWrites) throw new Error('Save or resolve the pending learning changes before skipping.');
    ++pendingWrites; updateUnloadGuard();
    try {
      if (session.source.kind === 'custom') await api.setNotebookEntrySkipped(session.source.id, lang, task.wordId, true);
      else if (session.source.kind === 'joyo') await api.setJoyoEntrySkipped(task.character, true);
      else if (session.source.kind === 'jlpt-kanji') await api.setJlptKanjiEntrySkipped(session.source.level, task.character, true);
      else if (session.source.kind === 'character') await api.setCharacterEntrySkipped(session.source.level, task.character, true);
      else await api.setLevelEntrySkipped(lang, session.source.level, task.wordId, true);
    // Notebook mutations and learning share one CAS generation. Adopt the
    // latest complete snapshot after the atomic skip, never overwrite it with
    // the pre-skip draft. Any later concurrent write is caught by CAS.
    try {
      if (versioned) {
        const loaded = await api.loadLearningWithVersion();
        if (!loaded || !Number.isSafeInteger(loaded.generation) || !loaded.state || typeof loaded.state !== 'object' || Array.isArray(loaded.state)) throw new Error('Invalid learning snapshot');
        root = loaded.state; generation = loaded.generation;
      } else root = await api.loadLearning() || {};
      if (!root[KEY]) root[KEY] = { version: 1, profiles: {} };
      if (root[KEY].version !== 1 || !root[KEY].profiles || typeof root[KEY].profiles !== 'object') throw new Error('Unsupported learning profile');
      profiles = root[KEY].profiles;
      profile = profiles[lang] || (root[KEY].profiles[lang] = profileDefaults({ level: LEVELS[lang][0], diagnostics: true }));
      profileDefaults(profile);
    } catch (err) {
      conflict = true; saveFailed = true; updateUnloadGuard();
      throw new Error(`Skipped in notebook, but could not reload learning data: ${err.message || err}. Reopen Learn.`);
    }
    advance();
    } finally { --pendingWrites; updateUnloadGuard(); }
  }
  function home() {
    const due = dueItems();
    const next = availableSchedules().map(([, s]) => Number(s.due)).filter(n => Number.isFinite(n) && n > Date.now()).sort((a, b) => a - b)[0];
    const chars = Object.keys(profile.exposures).length;
    return `${header('Learning')}${notebookSelector()}<p>Starting at <strong>${esc(levelName(lang, profile.level))}</strong> · ${esc(SOURCE[lang])}. Earlier levels are assumed familiar, not mastered. Reviews may include other levels.</p>
      <p>${due.length} prompt${due.length === 1 ? '' : 's'} due${next ? ` · next future review ${esc(dateText(next))}` : ''}. ${chars} ${lang === 'ko' ? 'Hangul blocks' : 'characters'} encountered in studied words; exposure is not mastery.</p>
      <p><button type="button" data-action="start-words">Learn words (up to 5)</button> ${lang !== 'ko' ? '<button type="button" data-action="start-characters">Learn characters (up to 5)</button>' : ''} <button type="button" data-action="start-reviews" ${due.length ? '' : 'disabled'}>Review due (up to 20 prompts)</button></p>
      <p><button type="button" data-action="study-notebook">Learning list (${studiedWords().length})</button> <small>Separate from saved dictionary entries.</small></p>
      <details><summary>Change starting level</summary><form data-form="level"><label>Learn this level <select name="level">${levelSelect(profile.level)}</select></label> <button>Save level</button></form><p>Changing this preference keeps your existing progress; it does not mark other levels mastered.</p></details>
      <details><summary>Limitations and privacy</summary><p>Progress is stored locally through this app. Saving a dictionary entry is separate from learning it. No previous notebook schedules are imported or changed. The simple schedule is independent for meaning and reading; answers and schedules are not a proficiency assessment.</p><p>${lang === 'jp' ? 'Conflicting tags and possible alternate forms use the most beginner band; homophones may be excluded unnecessarily. ' : lang === 'cn' ? 'Conflicting source tags use the earliest band. ' : 'Conflicting source A/B tags use TOPIK I (source A). '}These surface-form associations cannot reliably distinguish homographs or senses and may contain errors. Levels are dictionary word tags, not verified character curricula; untagged entries are not automatically beginner material. Single-character lessons use only tagged standalone entries, which may have multiple readings or senses. Examples are dictionary words, not sentences; their full readings are not split into character readings.</p><p>${lang === 'ko' ? 'Korean pronunciation and character lessons are unavailable: Hangul-block exposure does not imply a block meaning, and Hanja mappings are not inferred.' : lang === 'cn' ? 'Dictionary readings may not cover all variants.' : 'Readings use the displayed whole-entry kana only; alternative readings and form restrictions are not reliably aligned in this dataset.'} Rate each card based on your own recall.</p></details>
      ${typeof api.syncLearning === 'function' ? '<p><button type="button" data-action="sync">Sync learning now</button> <small>Optional; sync destination and conflict handling are provided by the app.</small></p>' : ''}</section>`;
  }
  function studyNotebook() {
    const words = studiedWords();
    const dueWords = dueItems().filter(([, s]) => s.kind === 'word').length;
    return `${header('Learning list')}<p>Separate from the dictionary notebook. Choose Next card to add a word for review; skipped words are not added. Earlier recorded checks are included.</p>
      <p><button type="button" data-action="review-word-due" ${dueWords ? '' : 'disabled'}>Review due words (${dueWords} prompts)</button> <button type="button" data-action="home">Back to Learning</button></p>
      ${words.length ? `<ul>${words.map(({ id, entry, attempted, complete }) => {
        if (!entry) return `<li>Unavailable dictionary entry (ID ${esc(id)}). Its progress is preserved.</li>`;
        const schedules = Object.values(profile.schedules).filter(s => s && s.kind === 'word' && String(s.id) === id && attempted.includes(s.prompt));
        const due = schedules.filter(s => Number(s.due) <= Date.now()).length;
        return `<li>${wordHtml(entry, true)} — ${esc(entry.meaning)} · ${schedules.some(s => s.lastReviewed != null) ? (complete && schedules.every(s => s.lastReviewed != null) ? 'All checks attempted' : 'In progress') : 'Ready for review'} · ${due} due <button type="button" data-action="review-word" data-id="${esc(id)}">Review this word</button></li>`;
      }).join('')}</ul>` : '<p>No words in your learning list yet.</p>'}</section>`;
  }
  function lesson() {
    const task = current();
    if (!task) return end();
    const e = task.wordId !== undefined ? byTypedId.get(JSON.stringify(task.wordId)) : byId.get(task.id);
    if (!e) return `${header('Unavailable')}<p>This entry is no longer in the dictionary.</p><button data-action="next">Skip</button></section>`;
    const progress = `${session.index + 1} / ${session.queue.length}`;
    if (session.mode === 'notebook') {
      const card = byTypedId.get(JSON.stringify(task.wordId));
      if (!card) return `${header('Unavailable')}<p>This entry is no longer in the dictionary.</p><button type="button" data-action="skip-card">Skip in notebook</button><button type="button" data-action="home">End session</button></section>`;
      const kanjiCard = session.source.kind === 'joyo' || session.source.kind === 'jlpt-kanji';
      const hskCard = session.source.kind === 'character' && lang === 'cn';
      const displayCard = kanjiCard ? { ...card, furigana: task.onyomi.join('、') } : hskCard ? { ...card, pinyin: task.readings.join('、') } : card;
      const kanjiUnavailable = kanjiCard && task.revealed && !task.onyomi.length ? '<p>Onyomi unavailable</p>' : '';
      return `${header(`Flashcard · ${progress}`)}<p>${wordHtml(displayCard, !!task.revealed)}</p>${kanjiUnavailable}${hskCard && task.revealed && !task.readings.length ? '<p>Pinyin unavailable</p>' : ''}${task.revealed ? `<p>${esc(card.meaning)}</p><p>How well did you know it?</p><p><button type="button" data-action="rate-again">Again</button> <button type="button" data-action="rate-good">Good</button> <button type="button" data-action="rate-easy">Easy</button></p>` : '<p><button type="button" data-action="reveal-card">Reveal answer</button></p>'}<p><button type="button" data-action="skip-card">Skip in notebook</button> <button type="button" data-action="home">End session</button></p><p>Rating records flashcard progress; skipping does not change progress.</p></section>`;
    }
    if (task.phase === 'lesson') {
      return `${header(`${task.kind === 'character' ? 'Character' : 'Word'} lesson · ${progress}`)}<p>${wordHtml(e, true)}</p>${lang === 'ko' ? '<p>Pronunciation unavailable</p>' : !reading(lang, e) ? '<p>Reading unavailable</p>' : ''}<p>${esc(e.meaning)}</p>${lang === 'ko' ? '<p>Hangul blocks have not been assigned independent meanings or pronunciations.</p>' : relatedHtml(e)}<p><button type="button" data-action="learn-next">Next card</button> <button type="button" data-action="next">Skip</button></p><p>Skipped items are excluded from future new lessons in this mode and are not added to your learning list.</p><button type="button" data-action="home">End session</button></section>`;
    }
    const prompt = task.prompt || task.prompts[task.promptIndex];
    const expected = prompt === 'reading' ? reading(lang, e) : meanings(e).join(' / ');
    return `${header(`Review · ${progress}`)}<p>${wordHtml(e, (prompt !== 'reading' && prompt !== 'flashcard') || !!task.revealed)}</p><p>${esc(label(prompt))}</p>${task.revealed ? `<p>${esc(expected)}</p><p>How well did you know it?</p><button type="button" data-action="rate-again">Again</button> <button type="button" data-action="rate-good">Good</button> <button type="button" data-action="rate-easy">Easy</button>` : '<button type="button" data-action="reveal-card">Reveal answer</button>'} <button type="button" data-action="skip-prompt">Skip prompt</button><p><button type="button" data-action="home">End session</button></p></section>`;
  }

  function diagnosticCandidate() {
    if (!profile.diagnostics || profile.lessonsSinceProbe < 8 || !session || session.mode === 'review' || session.probeOffered) return null;
    const at = LEVELS[lang].indexOf(Number(profile.level));
    if (at < 1) return null;
    const prior = LEVELS[lang].slice(0, at).reverse();
    for (const level of prior) {
      const found = items.find(e => levelOf(lang, e, api.levelCorrections) === level && !profile.schedules[scheduleKey('word', e.id, 'meaning')] && (!profile.probes[String(e.id)] || Date.now() - profile.probes[String(e.id)].at >= 30 * DAY));
      if (found) return found;
    }
    return null;
  }
  function end() {
    const candidate = null;
    return `${header('Session complete')}<p>${session ? `${session.completed} lesson${session.completed === 1 ? '' : 's'} completed; ${session.answered} review prompt${session.answered === 1 ? '' : 's'} recorded.` : ''}</p>${candidate ? `<p>An optional one-question earlier-level sample is available (${esc(levelName(lang, levelOf(lang, candidate, api.levelCorrections)))}). It will not change your schedule.</p><button type="button" data-action="probe">Try sample</button> <button type="button" data-action="dismiss-probe">Not now</button>` : ''}<p><button type="button" data-action="home">Back to Learning</button></p></section>`;
  }
  function render() {
    if (controller.signal.aborted) return;
    if (conflict) { container.innerHTML = `${header('Save paused')}<p>The exported JSON contains your unsaved local draft. Keep it private; this app does not automatically import or merge it.</p></section>`; return; }
    if (view === 'onboarding') {
      container.innerHTML = `${header('Choose your starting point')}${notebookSelector()}<p>New to the language? Choose the first level. If unsure, choose any starting point and change it later; this is not a placement test.</p><p>${esc(SOURCE[lang])}. Levels are approximate word tags, not a guarantee of proficiency. Earlier levels are assumed familiar, not mastered.</p><form data-form="onboard"><label>Learn this level <select name="level">${levelSelect(LEVELS[lang][0])}</select></label> <button>Start learning</button></form><p>Existing notebook items and schedules are not imported or deleted. ${lang === 'ko' ? 'Korean supports words only; pronunciation checks are unavailable.' : 'Character lessons use standalone dictionary entries, not inferred character levels.'}</p></section>`;
    } else if (view === 'home') container.innerHTML = home();
    else if (view === 'study-notebook') container.innerHTML = studyNotebook();
    else container.innerHTML = lesson();
  }
  function start(mode) {
    if (mode === 'review') {
      session = { mode, queue: dueItems().slice(0, 20).map(([, s]) => ({ id: String(s.id), ...(s.wordId !== undefined ? { wordId: s.wordId } : {}), kind: s.kind, prompt: s.prompt, phase: 'check' })), index: 0, completed: 0, answered: 0 };
    } else {
      const kind = mode === 'characters' ? 'character' : 'word';
      // A schedule of any prompt already puts the item in this learning track;
      // partially recorded older lessons belong in review, not fresh lessons.
      const learned = new Set(Object.values(profile.schedules).filter(s => s && s.kind === kind && s.id != null).map(s => String(s.id)));
      const skipped = new Set(profile.skippedLessons?.[kind] || []);
      const queue = items.filter(e => levelOf(lang, e, api.levelCorrections) === Number(profile.level) && (kind !== 'character' || isCharacter(lang, e)) && !learned.has(String(e.id)) && !skipped.has(String(e.id)))
        .slice(0, 5).map(e => ({ id: String(e.id), kind, prompts: promptTypes(e), promptIndex: 0, phase: 'lesson', allAnswered: true }));
      session = { mode, queue, index: 0, completed: 0, answered: 0 };
      if (!queue.length) notice = 'No new tagged entries found at this level for this mode. Learned, skipped, and untagged entries are not included.';
    }
    view = 'session';
  }
  function advance() { session.index++; }
  function expose(e, prompt, correct, now) {
    const pattern = lang === 'ko' ? HANGUL : HAN;
    for (const c of new Set(Array.from(form(lang, e)).filter(x => pattern.test(x)))) {
      const record = profile.exposures[c] ||= {};
      record[String(e.id)] = { at: now, prompt, outcome: correct ? 'correct' : 'incorrect' };
    }
  }
  async function grade(correct, easy = false) {
    const task = current(), e = task.wordId !== undefined ? byTypedId.get(JSON.stringify(task.wordId)) : byId.get(task.id), now = Date.now();
    const prompt = task.prompt || task.prompts[task.promptIndex];
    if (session.mode === 'diagnostic') {
      profile.probes[task.id] = { at: now, outcome: correct ? 'correct' : 'incorrect', prompt };
      profile.lessonsSinceProbe = 0;
      session.answered++;
      advance();
    } else {
      const key = prompt === 'flashcard' && task.wordId !== undefined ? JSON.stringify([task.kind, task.wordId, prompt]) : scheduleKey(task.kind, task.id, prompt);
      const previous = profile.schedules[key];
      const stage = correct ? Math.min((previous?.stage || 0) + (easy ? 2 : 1), 5) : 0;
      const intervals = [10 * 60000, DAY, 3 * DAY, 7 * DAY, 14 * DAY, 30 * DAY];
      profile.schedules[key] = { id: task.id, ...(task.wordId !== undefined ? { wordId: task.wordId } : {}), kind: task.kind, prompt, stage, due: now + intervals[stage], lastReviewed: now, algorithm: 1 };
      if (task.kind === 'word') expose(e, prompt, correct, now);
      session.answered++;
      task.feedback = null;
      if (session.mode === 'review' || session.mode === 'notebook') advance();
      else {
        task.promptIndex++;
        if (task.promptIndex >= task.prompts.length) {
          // Checks may have been recorded in an earlier interrupted lesson.
          if (!previous && promptTypes(e).every(p => profile.schedules[scheduleKey(task.kind, task.id, p)])) { session.completed++; profile.lessonsSinceProbe++; }
          advance();
        }
      }
    }
    await persist();
  }
  container.addEventListener('keydown', event => {
    // Enter while an IME candidate is being composed must not submit the form.
    if (event.key === 'Enter' && (event.isComposing || event.keyCode === 229)) event.preventDefault();
  }, { signal: controller.signal });
  container.addEventListener('submit', async event => {
    const f = event.target;
    if (!f.dataset.form) return;
    event.preventDefault();
    if (busy || conflict) return;
    busy = true;
    try {
      const data = new FormData(f);
      if (f.dataset.form === 'notebook-session') {
        await startNotebook(data.get('notebook'));
      } else if (f.dataset.form === 'onboard' || f.dataset.form === 'level') {
        const level = Number(data.get('level'));
        if (!LEVELS[lang].includes(level)) return;
        if (!profile) profile = profiles[lang] = profileDefaults({ level, diagnostics: true });
        else profile.level = level;
        await persist(); view = 'home';

      }
    } catch (err) { notice = `Learning error: ${err.message || err}`; }
    finally { busy = false; render(); }
  }, { signal: controller.signal });
  container.addEventListener('click', async event => {
    const button = event.target.closest('[data-action]');
    if (!button || !container.contains(button) || busy) return;
    const action = button.dataset.action;
    if (conflict && action !== 'export-draft') return;
    busy = true;
    if (!conflict) notice = '';
    try {
      if (action === 'export-draft') {
        const url = URL.createObjectURL(new Blob([JSON.stringify(root, null, 2)], { type: 'application/json' }));
        try {
          const link = document.createElement('a'); link.href = url; link.download = 'goldfish-learning-unsaved-draft.json'; link.click();
          notice = 'Unsaved draft exported. Keep it private; it is not automatically imported or merged.';
        } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
      } else if (action === 'retry') await persist();
      else if (action === 'restore-saved-skips' && profile?.savedWordSkips?.length) { profile.savedWordSkips = []; await persist(); }
      else if (action === 'reveal-card' && current() && current().phase !== 'lesson') current().revealed = true;
      else if (action === 'skip-card' && session?.mode === 'notebook' && current()) await skipNotebookCard(current());
      else if (['rate-again', 'rate-good', 'rate-easy'].includes(action) && current()?.revealed) await grade(action !== 'rate-again', action === 'rate-easy');
      else if (action === 'home') { view = 'home'; session = null; }
      else if (action === 'start-words') start('words');
      else if (action === 'start-characters') start('characters');
      else if (action === 'start-reviews') start('review');
      else if (action === 'study-notebook') view = 'study-notebook';
      else if (action === 'review-word' || action === 'review-word-due') {
        const schedules = (action === 'review-word-due' ? dueItems() : availableSchedules()).filter(([, s]) => s.kind === 'word' && (action !== 'review-word' || String(s.id) === button.dataset.id)).slice(0, 20);
        if (schedules.length) {
          session = { mode: 'review', queue: schedules.map(([, s]) => ({ id: String(s.id), ...(s.wordId !== undefined ? { wordId: s.wordId } : {}), kind: s.kind, prompt: s.prompt, phase: 'check' })), index: 0, completed: 0, answered: 0 };
          view = 'session';
        } else notice = 'No reviewable checks are available for this word.';
      }
      else if (action === 'learn-next') {
        const task = current(), e = byId.get(task.id), now = Date.now();
        if (task && e && task.phase === 'lesson') {
          for (const prompt of promptTypes(e)) {
            const key = scheduleKey(task.kind, task.id, prompt);
            // Preserve any progress from an earlier partial lesson or review.
            profile.schedules[key] ||= { id: task.id, kind: task.kind, prompt, stage: 0, due: now, lastReviewed: null, algorithm: 1 };
          }
          if (task.kind === 'word') expose(e, 'learned', true, now);
          session.completed++;
          advance();
          await persist();
        }
      }
      else if (action === 'next') {
        const task = current();
        if (task?.phase === 'lesson' && (session.mode === 'words' || session.mode === 'characters')) {
          const skipped = (profile.skippedLessons ||= {});
          const ids = skipped[task.kind] ||= [];
          if (!ids.includes(task.id)) ids.push(task.id);
          advance();
          await persist();
        } else advance();
      }
      else if (action === 'skip-prompt') {
        const task = current();
        if (session.mode === 'diagnostic') { profile.lessonsSinceProbe = 0; advance(); await persist(); }
        else if (session.mode === 'review') advance();
        else { task.allAnswered = false; task.promptIndex++; if (task.promptIndex >= task.prompts.length) advance(); }
      } else if (action === 'grade-correct' || action === 'grade-incorrect') await grade(action === 'grade-correct');
      else if (action === 'sync' && typeof api.syncLearning === 'function') {
        if (saveFailed && !(await persist())) { /* Do not sync stale local state. */ }
        else { await api.syncLearning(); notice = 'Sync request completed; sync behavior is managed by the app.'; }
      } else if (action === 'probe') {
        const e = diagnosticCandidate();
        if (e) session = { mode: 'diagnostic', queue: [{ id: String(e.id), kind: 'word', prompt: 'meaning', phase: 'check' }], index: 0, completed: 0, answered: 0, probeOffered: true };
      } else if (action === 'dismiss-probe') { profile.lessonsSinceProbe = 0; session.probeOffered = true; await persist(); }
    } catch (err) { notice = `Learning error: ${err.message || err}`; }
    finally { busy = false; render(); }
  }, { signal: controller.signal });
  render();
  return cleanup;
}

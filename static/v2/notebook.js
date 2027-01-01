const LANGUAGES = Object.assign(Object.create(null), { cn: 'Chinese', jp: 'Japanese', ko: 'Korean' });
const BATCH = 2000;
const canonical = lang => lang === 'ja' ? 'jp' : lang === 'kr' ? 'ko' : lang;
const validId = id => (typeof id === 'string' && id.length > 0 && id.length <= 1024) || (typeof id === 'number' && Number.isFinite(id));
const text = value => Array.isArray(value) ? value.map(text).filter(Boolean).join('、') : typeof value === 'string' ? value.trim() : typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
const normalize = value => text(value).normalize('NFKC').toLowerCase();
const pause = () => new Promise(resolve => setTimeout(resolve, 0));
function node(tag, content, className) {
  const result = document.createElement(tag);
  if (content != null) result.textContent = content;
  if (className) result.className = className;
  return result;
}
function detail(parent, label, value, lang) {
  value = text(value);
  if (!value) return;
  const line = node('p');
  line.append(node('strong', `${label}: `));
  const span = node('span', value);
  if (lang) span.lang = lang;
  line.append(span); parent.append(line);
}

// The dictionary stores numbered pinyin; display tone marks without changing it.
function pinyinNode(value) {
  const result = node('span', null, 'notebook-reading pinyin');
  const tones = { a:'āáǎà', e:'ēéěè', i:'īíǐì', o:'ōóǒò', u:'ūúǔù', ü:'ǖǘǚǜ' };
  const source = text(value), pattern = /([a-züv]+(?:[:][a-züv]*)?)([1-5])/gi;
  let last = 0, match;
  while ((match = pattern.exec(source))) {
    result.append(document.createTextNode(source.slice(last, match.index)));
    let syllable = match[1].replace(/u:|v/gi, m => m[0] === m[0].toUpperCase() ? 'Ü' : 'ü');
    const tone = Number(match[2]), lower = syllable.toLowerCase();
    if (tone < 5) {
      let index = lower.indexOf('a');
      if (index < 0) index = lower.indexOf('e');
      if (index < 0) index = lower.indexOf('ou');
      if (index < 0) for (let i = lower.length - 1; i >= 0; i--) { if (tones[lower[i]]) { index = i; break; } }
      if (index >= 0) {
        const vowel = syllable[index], mark = tones[lower[index]][tone - 1];
        syllable = syllable.slice(0, index) + (vowel === vowel.toUpperCase() ? mark.toUpperCase() : mark) + syllable.slice(index + 1);
      } else {
        const index = lower.search(/[mn]/);
        if (index >= 0) syllable = (syllable.slice(0, index + 1) + ['\u0304','\u0301','\u030c','\u0300'][tone - 1] + syllable.slice(index + 1)).normalize('NFC');
      }
    }
    result.append(node('span', syllable, `tone-${tone}`));
    last = pattern.lastIndex;
  }
  result.append(document.createTextNode(source.slice(last)));
  return result;
}

export function mountNotebook(container, api) {
  let active = true, revision = 0, loadRevision = 0, groups = [], results = [];
  let collection = { kind: 'saved' }, customNotebooks = [], levelData = null;
  try { const id = sessionStorage.getItem('goldfish-v2-notebook-selection'); if (id) collection = { kind: 'custom', id }; } catch (_) { /* Selection persistence is optional. */ }
  function rememberCollection() {
    try { if (page === 'words' && collection.kind === 'custom' && collection.id) sessionStorage.setItem('goldfish-v2-notebook-selection', collection.id); else sessionStorage.removeItem('goldfish-v2-notebook-selection'); } catch (_) { /* Selection persistence is optional. */ }
  }
  const historyView = api.notebookHistory?.read();
  const previousView = historyView || api.notebookViewState;
  let page = previousView?.current?.page || (collection.kind === 'custom' ? 'words' : 'sets'), selectedSet = previousView?.current?.selectedSet || 'saved';
  if (previousView?.current) collection = { ...previousView.current.collection };
  let selectedLanguage = previousView?.current?.selectedLanguage || canonical(api.language());
  if (!LANGUAGES[selectedLanguage]) selectedLanguage = 'cn';
  const section = node('section', null, 'notebook-view');
  try { const scheme = JSON.parse(localStorage.getItem('goldfish_display_preferences') || '{}').toneScheme; section.dataset.toneScheme = ['standard', 'pleco', 'hanping'].includes(scheme) ? scheme : 'standard'; } catch (_) { section.dataset.toneScheme = 'standard'; }
  const heading = node('h1', 'Notebook'); heading.setAttribute('tabindex', '-1');
  const controls = node('div', null, 'notebook-controls');
  const searchLabel = node('label', 'Search words '), search = node('input');
  search.value = previousView?.current?.search || '';
  search.type = 'search'; search.placeholder = 'Word, reading, meaning, ID, or tag'; search.maxLength = 256;
  const shuffle = node('button', 'Shuffle'); shuffle.type = 'button'; shuffle.disabled = true;
  const saveView = node('button', 'Save view'); saveView.type = 'button'; saveView.disabled = true;
  const flipLabel = node('label', 'Flip cards '), flipMode = node('select');
  for (const [value, label] of [['click', 'On click'], ['hover', 'On hover (or click)']]) {
    const option = node('option', label); option.value = value; flipMode.append(option);
  }
  try { flipMode.value = localStorage.getItem('goldfish-notebook-flip-mode') === 'hover' ? 'hover' : 'click'; } catch (_) { flipMode.value = 'click'; }
  flipLabel.append(flipMode);
  searchLabel.append(search); controls.append(searchLabel, flipLabel, shuffle, saveView);
  const help = node('p', 'Select a card to reveal a preview of its meaning. Use Full meaning to read the complete text. In hover mode, move your pointer over a card; click or press Enter or Space also works. Shuffle changes the whole notebook view, even when searching; Save view keeps its order on this device only.', 'notebook-help');
  const status = node('p', 'Loading notebook…', 'notebook-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  const list = node('div', null, 'notebook-list');
  const backToTop = node('button', '↑ Back to top', 'notebook-back-top'); backToTop.type = 'button'; backToTop.hidden = true;
  const collections = node('div', null, 'notebook-collections');
  // One modal shared by the cards: its text never expands a grid row.
  const meaningDialog = node('dialog', null, 'notebook-meaning-dialog');
  const meaningHeading = node('h2'), meaningText = node('p', null, 'notebook-meaning-full-text');
  const closeMeaning = node('button', 'Close'); closeMeaning.type = 'button';
  meaningDialog.append(meaningHeading, meaningText, closeMeaning);
  section.append(heading, collections, controls, help, status, list, backToTop, meaningDialog); container.replaceChildren(section);
  let meaningOpener = null;
  function closeMeaningDialog(restoreFocus = true) {
    const opener = meaningOpener; meaningOpener = null;
    if (meaningDialog.open) meaningDialog.close();
    if (restoreFocus && active && opener) (section.contains(opener) ? opener : heading).focus();
  }
  closeMeaning.addEventListener('click', () => closeMeaningDialog());
  meaningDialog.addEventListener('cancel', event => { event.preventDefault(); closeMeaningDialog(); });
  meaningDialog.addEventListener('close', () => {
    // Also handle a close initiated by the browser or another integration.
    if (!meaningDialog.open && meaningOpener) closeMeaningDialog();
  });
  search.disabled = true;
  const pending = new Set();
  let confirmation = null, message = '', busy = false;
  // View order is local to this browser, separate from notebook membership and learning.
  const viewOrders = new Map(api.notebookViewState?.viewOrders || []);
  const viewKey = () => JSON.stringify([collection.kind, selectedLanguage, collection.kind === 'custom' ? collection.id : ['level', 'character'].includes(collection.kind) ? collection.level : null]);
  const itemKey = item => item.character ? JSON.stringify(['character', item.character]) : validId(item.id) ? JSON.stringify([item.lang, typeof item.id, item.id]) : null;
  function orderItems(items) {
    const key = viewKey();
    let order = viewOrders.get(key);
    if (!order) {
      try { order = JSON.parse(localStorage.getItem('goldfish-v2-notebook-order:' + key) || 'null'); } catch (_) { order = null; }
    }
    if (!Array.isArray(order)) return items;
    const buckets = new Map();
    for (const item of items) {
      const id = itemKey(item);
      if (id !== null) { if (!buckets.has(id)) buckets.set(id, []); buckets.get(id).push(item); }
    }
    const sorted = [], seen = new Set();
    for (const id of order) {
      if (typeof id !== 'string' || seen.has(id)) continue;
      seen.add(id);
      if (buckets.has(id)) sorted.push(...buckets.get(id));
    }
    // New words retain their natural order; removed words are simply ignored.
    for (const item of items) if (!seen.has(itemKey(item))) sorted.push(item);
    return sorted;
  }

  function render() {
    if (!active) return;
    const total = results.length;
    const label = collection.kind === 'saved' ? 'saved ' : '';
    const unit = collection.kind === 'character' ? 'character' : 'word';
    status.textContent = message || (groups.length ? `${total} ${label}${unit}${total === 1 ? '' : 's'} match${total === 1 ? 'es' : ''}.` : collection.kind === 'saved' ? `No saved ${LANGUAGES[selectedLanguage] || ''} words yet.` : 'No words in this selection.');
    list.replaceChildren();
    shuffle.disabled = groups.length < 2 || pending.size > 0 || busy;
    saveView.disabled = !groups.length || pending.size > 0 || busy;
    if (!total && groups.length) list.append(node('p', collection.kind === 'character' ? 'No characters match your search.' : 'No words match your search.'));
    for (const item of results) {
      const { lang, id, records, entry, dictionaryState, ambiguous } = item;
      const article = node('article', null, 'notebook-item');
      const word = entry && text(lang === 'cn' ? text(entry.simplified) || entry.traditional : entry.word);
      const title = word || item.character || `Unavailable entry (${text(id) || 'invalid ID'})`;
      const card = node('button', null, 'notebook-flip'); card.type = 'button';
      const front = node('span', null, 'notebook-front'), back = node('span', null, 'notebook-back');
      const wordNode = node('span', title, 'notebook-word');
      if (word || item.character) wordNode.lang = lang === 'cn' ? (text(entry?.simplified) || item.character ? 'zh-Hans' : 'zh-Hant') : lang === 'jp' ? 'ja' : 'ko';
      front.append(wordNode);
      const reading = item.kanjiSet ? (text(item.onyomi) || 'Onyomi unavailable') : item.hskCharacter ? (text(item.readings) || 'Pinyin unavailable') : entry && text(lang === 'cn' ? entry.pinyin : lang === 'jp' ? entry.furigana : entry.pronunciation);
      if (reading) front.append(lang === 'cn' ? pinyinNode(reading) : node('span', reading, 'notebook-reading'));
      const meaning = text(entry?.meaning) || 'Meaning unavailable.';
      back.append(node('span', meaning, 'notebook-meaning'));
      card.append(front, back);
      function setFlipped(flipped) {
        front.hidden = flipped; back.hidden = !flipped;
        card.setAttribute('aria-pressed', String(flipped));
        card.setAttribute('aria-label', flipped ? `${title}: ${meaning}. Show word` : `${title}${reading ? `, ${reading}` : ''}. Show meaning`);
      }
      setFlipped(false);
      card.addEventListener('click', () => setFlipped(back.hidden));
      card.addEventListener('pointerenter', event => { if (flipMode.value === 'hover' && event.pointerType !== 'touch') setFlipped(true); });
      card.addEventListener('pointerleave', event => { if (flipMode.value === 'hover' && event.pointerType !== 'touch') setFlipped(false); });
      article.append(card);
      const fullMeaning = node('button', 'Full meaning', 'notebook-full-meaning');
      fullMeaning.type = 'button';
      fullMeaning.setAttribute('aria-label', `Full meaning for ${title}`);
      fullMeaning.setAttribute('aria-haspopup', 'dialog');
      fullMeaning.addEventListener('click', () => {
        meaningOpener = fullMeaning;
        meaningHeading.textContent = `Full meaning for ${title}`;
        meaningDialog.setAttribute('aria-label', `Full meaning for ${title}`);
        meaningText.textContent = meaning;
        meaningDialog.showModal();
        closeMeaning.focus();
      });
      article.append(fullMeaning);
      if (!LANGUAGES[lang]) article.append(node('p', 'Other / unknown language', 'notebook-warning'));
      if (entry) {
        if (ambiguous) article.append(node('p', 'Entry link unavailable: the dictionary has ambiguous IDs.', 'notebook-warning'));
      } else if (!item.kanjiSet) {
        article.append(node('p', item.character ? (dictionaryState === 'empty' ? `${LANGUAGES[lang]} dictionary is not installed; this character remains in the list.` : 'No usable, unambiguous standalone dictionary entry for this character.') : dictionaryState === 'error' ? 'Dictionary could not be loaded. Reload to try again; this saved record is unchanged.' : dictionaryState === 'empty' ? 'Dictionary is not installed. This saved record is unchanged.' : !LANGUAGES[lang] ? 'This language is not supported by this view. The saved record is unchanged.' : 'Dictionary entry not found. It may belong to a different dictionary version; the saved record is unchanged.', 'notebook-warning'));
      }
      if (!item.kanjiSet && item.matches > 1) article.append(node('p', item.hskCharacter ? `Meaning from one of ${item.matches} standalone dictionary entries; other senses are omitted.` : `One of ${item.matches} standalone dictionary entries shown; other readings and senses are omitted.`, 'notebook-warning'));
      const disclosure = node('details', null, 'notebook-details');
      disclosure.open = confirmation === item;
      disclosure.append(node('summary', collection.kind === 'saved' ? 'Details & removal' : 'Details & collection actions'));
      if (word && !ambiguous && typeof api.entryUrl === 'function' && validId(entry.id)) {
        const link = node('a', 'Open dictionary entry'); link.href = api.entryUrl(lang, entry.id); link.setAttribute('data-route', '');
        disclosure.append(link);
      }
      if (!LANGUAGES[lang]) detail(disclosure, 'Saved record language', text(records[0]?.language) || 'unspecified');
      if (!entry) detail(disclosure, 'Entry ID', id);
      if (entry) {
        if (lang === 'cn' && text(entry.traditional) !== word) detail(disclosure, 'Traditional', entry.traditional, 'zh-Hant');
        if (lang === 'jp' && !item.kanjiSet) detail(disclosure, 'Alternative forms and readings', entry.alternatives, 'ja');
        if (lang === 'ko') detail(disclosure, 'Hanja', entry.hanja, 'ko');
      }
      for (const record of records) {
        if (records.length > 1) detail(disclosure, 'Saved record language', record.language);
        detail(disclosure, 'Saved', record.date_added);
        detail(disclosure, 'Tags', record.tags);
        detail(disclosure, 'Reference', record.reference_string_id);
        if (record.memory_level != null) detail(disclosure, 'Notebook memory level', record.memory_level);
      }
      if (collection.kind !== 'saved') {
        const skip = node('button', item.skipped ? 'Include in this collection' : 'Skip in this collection'); skip.type = 'button';
        skip.disabled = pending.size > 0;
        skip.setAttribute('aria-label', `${item.skipped ? 'Include' : 'Skip'} ${title} in this collection`);
        skip.addEventListener('click', () => mutateCollection(async () => {
          if (collection.kind === 'custom') await api.setNotebookEntrySkipped(collection.id, lang, id, !item.skipped);
          else if (collection.kind === 'character') {
            if (selectedSet === 'joyoKanji') await api.setJoyoEntrySkipped(item.character, !item.skipped);
            else if (selectedSet === 'jlptKanji') await api.setJlptKanjiEntrySkipped(collection.level, item.character, !item.skipped);
            else await api.setCharacterEntrySkipped(collection.level, item.character, !item.skipped);
          }
          else await api.setLevelEntrySkipped(selectedLanguage, collection.level, id, !item.skipped);
        }, 'Collection updated.'));
        if (item.skipped) disclosure.append(node('p', 'Skipped in this collection. This does not change learning schedules.', 'notebook-warning'));
        disclosure.append(skip);
        if (collection.kind === 'custom') {
          const remove = node('button', 'Remove from this notebook'); remove.type = 'button'; remove.disabled = pending.size > 0;
          remove.setAttribute('aria-label', `Remove ${title} from this notebook`);
          remove.addEventListener('click', () => mutateCollection(() => api.removeNotebookEntry(collection.id, lang, id), 'Removed from this notebook; saved words and learning are unchanged.'));
          disclosure.append(document.createTextNode(' '), remove);
        }
      } else if (!LANGUAGES[lang] || !validId(id) || typeof api.unsave !== 'function') {
        disclosure.append(node('p', 'This record cannot be removed from this view.'));
      } else if (confirmation === item) {
        disclosure.append(node('p', records.length > 1 ? `Remove all ${records.length} saved records for this word? This also removes any learning metadata stored in those notebook records. This cannot be undone.` : 'Remove this saved word and its notebook metadata? All matching legacy language records are also removed. This cannot be undone.'));
        const yes = node('button', pending.has(item) ? 'Removing…' : 'Confirm removal'); yes.type = 'button'; yes.disabled = pending.has(item);
        const cancel = node('button', 'Cancel'); cancel.type = 'button'; cancel.disabled = pending.has(item);
        cancel.addEventListener('click', () => { confirmation = null; message = ''; render(); });
        yes.addEventListener('click', async () => {
          if (!active || pending.has(item)) return;
          pending.add(item); message = ''; render();
          try {
            const removed = await api.unsave(lang, id);
            if (!active) return;
            groups = groups.filter(group => group !== item);
            confirmation = null;
            message = removed === false ? 'This word was already absent from the notebook.' : 'Saved word removed from the notebook.';
            await applyFilter();
          } catch (_) {
            if (active) { message = 'Could not remove this word. Your notebook may be unchanged; reload to check before retrying.'; render(); }
          } finally { pending.delete(item); if (active) render(); }
        });
        disclosure.append(yes, document.createTextNode(' '), cancel);
      } else {
        const remove = node('button', 'Remove'); remove.type = 'button';
        remove.setAttribute('aria-label', `Remove ${word || text(id) || 'saved word'} from notebook`);
        remove.addEventListener('click', () => { if (!pending.size) { confirmation = item; message = ''; render(); } });
        remove.disabled = pending.size > 0;
        disclosure.append(remove);
      }
      article.append(disclosure); list.append(article);
    }
  }
  async function applyFilter() {
    const current = ++revision, query = normalize(search.value).trim();
    const matched = [];
    for (let i = 0; i < groups.length; i++) {
      if (i && i % BATCH === 0) { await pause(); if (!active || revision !== current) return; }
      const item = groups[i];
      if (!query || item.searchText.includes(query)) matched.push(item);
    }
    if (!active || revision !== current) return;
    results = matched; render();
  }
  let historyReady = false;
  const filterChanged = () => { confirmation = null; message = ''; if (historyReady) saveHistory(); void applyFilter(); };
  flipMode.addEventListener('change', () => {
    try { localStorage.setItem('goldfish-notebook-flip-mode', flipMode.value); } catch (_) { /* Preference is optional. */ }
    render();
  });
  search.addEventListener('input', filterChanged);
  shuffle.addEventListener('click', () => {
    if (pending.size) return;
    // Reorder only this in-memory view, never the stored notebook or its metadata.
    groups = groups.slice();
    for (let i = groups.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [groups[i], groups[j]] = [groups[j], groups[i]];
    }
    viewOrders.set(viewKey(), groups.map(itemKey).filter(id => id !== null));
    confirmation = null; message = 'Shuffled this view. Select Save view to keep this order on this device.'; void applyFilter();
  });
  saveView.addEventListener('click', () => {
    try {
      const order = groups.map(itemKey).filter(id => id !== null);
      localStorage.setItem('goldfish-v2-notebook-order:' + viewKey(), JSON.stringify(order));
      viewOrders.set(viewKey(), order);
      message = 'View order saved on this device. Notebook membership and learning are unchanged.';
    } catch (_) { message = 'Could not save the view order on this device.'; }
    render();
  });
  const onScroll = () => { backToTop.hidden = (page !== 'words' && typeof api.getCustomNotebooks === 'function') || window.scrollY < 400; if (historyReady) saveHistory(); };
  window.addEventListener('scroll', onScroll, { passive: true });
  backToTop.addEventListener('click', () => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  });
  onScroll();

  async function load() {
    const loading = ++loadRevision;
    try {
      const records = await api.getNotebook();
      if (!active || loading !== loadRevision) return;
      if (!Array.isArray(records)) throw new Error('Invalid notebook');
      const byLanguage = new Map(), loaded = [];
      for (let i = 0; i < records.length; i++) {
        if (i && i % BATCH === 0) { await pause(); if (!active) return; }
        const record = records[i] && typeof records[i] === 'object' ? records[i] : {};
        const lang = canonical(record.language), id = record.word_id;
        if (LANGUAGES[lang] && lang !== selectedLanguage) continue;
        let group;
        if (LANGUAGES[lang] && validId(id)) {
          if (!byLanguage.has(lang)) byLanguage.set(lang, new Map());
          const ids = byLanguage.get(lang); group = ids.get(id);
          if (!group) { group = { lang, id, records: [] }; ids.set(id, group); loaded.push(group); }
        } else { group = { lang, id, records: [] }; loaded.push(group); }
        group.records.push(record);
      }
      await Promise.all([...byLanguage].map(async ([lang, ids]) => {
        let entries, state = 'ok';
        try { entries = await api.getEntries(lang); if (!Array.isArray(entries)) throw new Error('Invalid dictionary'); if (!entries.length) state = 'empty'; }
        catch (_) { entries = []; state = 'error'; }
        if (!active) return;
        const wanted = new Set([...ids.keys()].map(String)), matches = new Map(), wordMatches = new Map();
        for (let i = 0; i < entries.length; i++) {
          if (i && i % BATCH === 0) { await pause(); if (!active) return; }
          const entry = entries[i];
          if (!entry || !validId(entry.id)) continue;
          const key = String(entry.id);
          if (wanted.has(key)) { if (!matches.has(key)) matches.set(key, []); matches.get(key).push(entry); }
          if (lang === 'cn') for (const form of new Set([entry.simplified, entry.traditional])) {
            if (typeof form === 'string' && wanted.has(form)) { if (!wordMatches.has(form)) wordMatches.set(form, []); wordMatches.get(form).push(entry); }
          }
        }
        for (const [id, group] of ids) {
          const candidates = matches.get(String(id)) || wordMatches.get(String(id)) || [];
          group.entry = candidates.length === 1 ? candidates[0] : candidates.find(entry => entry.id === id);
          group.ambiguous = candidates.length > 1;
          group.dictionaryState = state;
        }
      }));
      if (!active || loading !== loadRevision) return;
      for (let i = 0; i < loaded.length; i++) {
        if (i && i % BATCH === 0) { await pause(); if (!active) return; }
        const item = loaded[i], e = item.entry || {};
        item.searchText = normalize([item.lang, LANGUAGES[item.lang], item.id, e.simplified, e.traditional, e.pinyin, e.word, e.furigana, e.alternatives, e.hanja, e.pronunciation, e.meaning, ...item.records.flatMap(r => [r.language, r.tags, r.reference_string_id])]);
      }
      if (!active || loading !== loadRevision) return;
      groups = orderItems(loaded); search.disabled = false;
      await applyFilter();
    } catch (_) {
      if (active && loading === loadRevision) { message = 'Could not load the notebook. Check browser storage and reload; no records were changed.'; render(); }
    }
  }
  // Collections are independent of the legacy saved-word list and learning schedules.
  const supportsCollections = ['getCustomNotebooks', 'createNotebook', 'renameNotebook', 'deleteNotebook', 'addNotebookEntry', 'removeNotebookEntry', 'setNotebookEntrySkipped', 'getLevelNotebook', 'setLevelEntrySkipped'].every(key => typeof api[key] === 'function');
  const levels = { cn: [1, 2, 3, 4, 5, 6, 7], jp: [5, 4, 3, 2, 1], ko: [1, 2] };
  const characterName = level => `HSK ${level} characters`;
  const joyoGradeName = grade => grade === 7 ? 'Secondary school (remaining Jōyō)' : `Grade ${grade} Jōyō kanji`;
  const collectionLevelName = () => collection.kind === 'character' ? (selectedSet === 'joyoKanji' ? joyoGradeName(collection.level) : selectedSet === 'jlptKanji' ? `JLPT N${collection.level} kanji` : characterName(collection.level)) : levelName(collection.level);
  const levelName = level => selectedLanguage === 'cn' ? (level === 7 ? 'HSK 7–9' : `HSK ${level}`) : selectedLanguage === 'jp' ? `JLPT N${level}` : `TOPIK ${level === 1 ? 'I (A)' : 'II (B)'}`;
  async function mutateCollection(action, success) {
    if (busy || !active) return;
    busy = true; message = ''; drawCollections();
    try {
      await action();
      if (!active) return;
      message = success;
      await refreshCollections();
    } catch (error) {
      if (active) { message = error?.message || 'Could not update the collection. Reload and try again.'; render(); }
    } finally { busy = false; if (active) { drawCollections(); render(); } }
  }
  const setInfo = {
    saved: ['Saved words', 'Words you have saved, organized by language.'],
    custom: ['Custom notebooks', 'Make your own collections across languages.'],
    hsk: ['HSK', 'Chinese vocabulary by HSK level.'],
    jlpt: ['JLPT', 'Japanese vocabulary by JLPT level.'],
    topik: ['TOPIK', 'Korean vocabulary by TOPIK level.'],
    ...(typeof api.getJoyoNotebook === 'function' && typeof api.setJoyoEntrySkipped === 'function' ? { joyoKanji: ['Jōyō kanji', 'The 2,136 characters in the 2010 Japanese Cabinet Notice.'] } : {}),
    ...(typeof api.getJlptKanjiNotebook === 'function' && typeof api.setJlptKanjiEntrySkipped === 'function' ? { jlptKanji: ['JLPT kanji (unofficial)', 'Approximate JLPT study levels, separate from JLPT vocabulary.'] } : {}),
    ...(typeof api.getCharacterNotebook === 'function' && typeof api.setCharacterEntrySkipped === 'function' ? { hskCharacters: ['HSK characters', 'Characters first used in HSK levels 1–6, from Huamake.'] } : {})
  };
  const setLanguage = { hsk: 'cn', jlpt: 'jp', topik: 'ko', hskCharacters: 'cn', joyoKanji: 'jp', jlptKanji: 'jp' };
  const navigation = previousView?.navigation?.slice() || [];
  let navigationRevision = 0, backPending = false;
  const snapshot = () => ({ page, selectedSet, selectedLanguage, collection: { ...collection }, search: search.value, scroll: window.scrollY });
  const historyState = () => ({ current: snapshot(), navigation: navigation.slice() });
  function saveHistory() { if (active && supportsCollections) api.notebookHistory?.replace(historyState()); }
  function pushHistory() { api.notebookHistory?.push(historyState()); }
  function restore(snapshot) {
    historyReady = false;
    const current = ++navigationRevision;
    ({ page, selectedSet, selectedLanguage, collection } = snapshot);
    search.value = snapshot.search; confirmation = null; message = '';
    rememberCollection();
    void refreshCollections().then(() => { if (active && navigationRevision === current && page === snapshot.page && selectedSet === snapshot.selectedSet && selectedLanguage === snapshot.selectedLanguage && collection.kind === snapshot.collection.kind && collection.id === snapshot.collection.id && collection.level === snapshot.collection.level) { window.scrollTo({ top: snapshot.scroll, behavior: 'auto' }); historyReady = true; saveHistory(); } });
  }
  function goTo(next, set, select) {
    if (busy || pending.size || backPending) return;
    saveHistory(); navigation.push(snapshot());
    historyReady = true; navigationRevision++; page = next;
    if (set) selectedSet = set;
    if (select) select();
    confirmation = null; message = ''; search.value = '';
    rememberCollection(); window.scrollTo({ top: 0, behavior: 'auto' }); pushHistory(); void refreshCollections();
  }
  function goBack() {
    if (busy || pending.size || backPending) return;
    if (api.notebookHistory?.read()?.depth > 0) { backPending = true; saveHistory(); api.notebookHistory.back(); return; }
    const previous = navigation.pop();
    if (previous) restore(previous);
    else { navigationRevision++; page = page === 'words' ? 'notebooks' : 'sets'; search.value = ''; confirmation = null; message = ''; rememberCollection(); window.scrollTo({ top: 0, behavior: 'auto' }); void refreshCollections(); }
    saveHistory();
  }
  function drawCollections() {
    if (!supportsCollections || !active) return;
    collections.replaceChildren();
    const inWords = page === 'words';
    controls.hidden = help.hidden = list.hidden = !inWords;
    status.hidden = !inWords && !message;
    backToTop.hidden = !inWords || window.scrollY < 400;
    const nav = node('nav', null, 'notebook-breadcrumbs'); nav.setAttribute('aria-label', 'Notebook navigation');
    function crumb(label, action, current) {
      if (current) { const currentNode = node('span', label); currentNode.setAttribute('aria-current', 'page'); nav.append(currentNode); }
      else { const button = node('button', label); button.type = 'button'; button.disabled = busy || pending.size > 0; button.addEventListener('click', action); nav.append(button); }
    }
    crumb('All sets', () => goTo('sets'), page === 'sets');
    if (page !== 'sets') {
      nav.append(node('span', '›', 'notebook-separator'));
      crumb(setInfo[selectedSet][0], () => goTo('notebooks'), page === 'notebooks');
    }
    if (inWords) {
      nav.append(node('span', '›', 'notebook-separator'));
      const title = collection.kind === 'saved' ? `${LANGUAGES[selectedLanguage]} saved words` : collection.kind === 'custom' ? (customNotebooks.find(book => book.id === collection.id)?.name || 'Notebook') : collectionLevelName();
      crumb(title, null, true);
    }
    collections.append(nav);
    if (navigation.length || page !== 'sets') {
      const back = node('button', '← Back', 'notebook-nav-back'); back.type = 'button'; back.disabled = busy || pending.size > 0;
      back.addEventListener('click', goBack); collections.append(back);
    }
    function tile(title, description, action) {
      const button = node('button', null, 'notebook-nav-card'); button.type = 'button'; button.disabled = busy || pending.size > 0;
      button.append(node('strong', title), node('span', description), node('span', 'Open →', 'notebook-nav-card-link'));
      button.addEventListener('click', action); return button;
    }
    if (page === 'sets') {
      collections.append(node('h2', 'Choose a set'), node('p', 'Start with a collection, then choose a notebook.', 'notebook-intro'));
      const grid = node('div', null, 'notebook-nav-grid');
      for (const [set, [title, description]] of Object.entries(setInfo)) grid.append(tile(title, description, () => goTo('notebooks', set)));
      collections.append(grid); return;
    }
    if (page === 'notebooks') {
      collections.append(node('h2', setInfo[selectedSet][0]), node('p', setInfo[selectedSet][1], 'notebook-intro'));
      const grid = node('div', null, 'notebook-nav-grid');
      if (selectedSet === 'saved') {
        for (const [lang, title] of Object.entries(LANGUAGES)) grid.append(tile(`${title} saved words`, 'Open saved words', () => goTo('words', null, () => { selectedLanguage = lang; collection = { kind: 'saved' }; })));
      } else if (selectedSet === 'custom') {
        for (const book of customNotebooks) grid.append(tile(book.name, `${book.entries.length} total ${book.entries.length === 1 ? 'word' : 'words'} · all languages`, () => goTo('words', null, () => { collection = { kind: 'custom', id: book.id }; })));
        if (!customNotebooks.length) collections.append(node('p', 'No custom notebooks yet. Create one below.', 'notebook-intro'));
      } else {
        selectedLanguage = setLanguage[selectedSet];
        if (selectedSet === 'joyoKanji') for (const level of [1, 2, 3, 4, 5, 6, 7]) grid.append(tile(joyoGradeName(level), 'Open character notebook', () => goTo('words', null, () => { collection = { kind: 'character', level }; })));
        else if (selectedSet === 'jlptKanji') for (const level of [5, 4, 3, 2, 1]) grid.append(tile(`JLPT N${level} kanji`, 'Open unofficial character notebook', () => goTo('words', null, () => { collection = { kind: 'character', level }; })));
        else for (const level of (selectedSet === 'hskCharacters' ? [1, 2, 3, 4, 5, 6] : levels[selectedLanguage])) grid.append(tile(selectedSet === 'hskCharacters' ? characterName(level) : levelName(level), 'Open level notebook', () => goTo('words', null, () => { collection = { kind: selectedSet === 'hskCharacters' ? 'character' : 'level', level }; })));
      }
      collections.append(grid);
      if (selectedSet === 'custom') {
        const actions = node('div', null, 'notebook-collection-actions');
        const nameLabel = node('label', 'New notebook name '), name = node('input'); name.maxLength = 120; name.placeholder = 'Notebook name'; name.disabled = busy; nameLabel.append(name);
        const create = node('button', 'Create notebook'); create.type = 'button'; create.disabled = busy;
        create.addEventListener('click', () => { const value = name.value; void mutateCollection(async () => { const book = await api.createNotebook(value); saveHistory(); navigation.push(snapshot()); collection = { kind: 'custom', id: book.id }; page = 'words'; search.value = ''; rememberCollection(); window.scrollTo({ top: 0, behavior: 'auto' }); pushHistory(); }, 'Notebook created.'); });
        actions.append(nameLabel, create); collections.append(actions);
      }
      return;
    }
    const title = collection.kind === 'saved' ? `${LANGUAGES[selectedLanguage]} saved words` : collection.kind === 'custom' ? (customNotebooks.find(book => book.id === collection.id)?.name || 'Notebook') : collectionLevelName();
    collections.append(node('h2', title));
    if (collection.kind === 'custom') {
      const book = customNotebooks.find(n => n.id === collection.id);
      if (!book) return;
      const actions = node('div', null, 'notebook-collection-actions');
      const languageLabel = node('label', 'Show and add words in '), languageSelect = node('select');
      for (const [lang, label] of Object.entries(LANGUAGES)) { const option = node('option', label); option.value = lang; languageSelect.append(option); }
      languageSelect.value = selectedLanguage; languageSelect.disabled = busy; languageLabel.append(languageSelect); actions.append(languageLabel);
      languageSelect.addEventListener('change', () => { if (busy || pending.size || selectedLanguage === languageSelect.value) return; goTo('words', null, () => { selectedLanguage = languageSelect.value; }); });
      const addLabel = node('label', 'Add a saved word '), picker = node('select'); picker.disabled = busy;
      const placeholder = node('option', 'Choose a saved word'); placeholder.value = ''; picker.append(placeholder);
      for (let i = 0; i < savedChoices.length; i++) {
        const choice = savedChoices[i]; if (book.entries.some(e => canonical(e.language) === selectedLanguage && e.wordId === choice.id)) continue;
        const option = node('option', choice.title); option.value = String(i + 1); picker.append(option);
      }
      addLabel.append(picker); const add = node('button', 'Add to notebook'); add.type = 'button'; add.disabled = busy;
      add.addEventListener('click', () => { const choice = savedChoices[Number(picker.value) - 1]; if (choice) void mutateCollection(() => api.addNotebookEntry(book.id, selectedLanguage, choice.id), 'Word added to notebook.'); });
      actions.append(addLabel, add); collections.append(actions);
      collections.append(node('p', `Custom notebooks can contain multiple languages. Showing ${LANGUAGES[selectedLanguage]} words only; use the language selector to see or add others. Removing a word here does not unsave it or alter learning.`, 'notebook-help'));
      const manage = node('details', null, 'notebook-manage'); manage.append(node('summary', 'Manage notebook'));
      const manageActions = node('div', null, 'notebook-collection-actions');
      const renameLabel = node('label', 'Rename notebook '), renameInput = node('input'); renameInput.value = book.name; renameInput.maxLength = 120; renameInput.disabled = busy; renameLabel.append(renameInput);
      const rename = node('button', 'Rename'); rename.type = 'button'; rename.disabled = busy;
      rename.addEventListener('click', () => { const value = renameInput.value; void mutateCollection(() => api.renameNotebook(book.id, value), 'Notebook renamed.'); });
      const remove = node('button', 'Delete notebook'); remove.type = 'button'; remove.disabled = busy;
      remove.addEventListener('click', () => { if (confirm(`Delete “${book.name}”? Saved words and learning progress will not be deleted.`)) void mutateCollection(async () => { await api.deleteNotebook(book.id); collection = { kind: 'saved' }; page = 'notebooks'; rememberCollection(); saveHistory(); }, 'Notebook deleted; saved words and learning are unchanged.'); });
      manageActions.append(renameLabel, rename, remove); manage.append(manageActions); collections.append(manage);
    } else if (collection.kind === 'character') {
      const joyo = selectedSet === 'joyoKanji';
      collections.append(node('p', selectedSet === 'jlptKanji' ? 'Unofficial approximate JLPT kanji levels from kanji-data (Jonathan Waller’s JLPT Resources); not an official exam syllabus. Onyomi: up to three source readings; meanings come from matching dictionary entries. Skips are independent of Jōyō and other collections.' : joyo ? 'Source: the 2010 Japanese Cabinet Notice, grouped using the 2017 school curriculum. The secondary group contains remaining Jōyō, not a specific grade. Within each group, Cabinet Notice order is preserved. Onyomi: up to three source readings; meanings come from matching dictionary entries. Characters without a matching entry cannot be studied. Skips are independent of other collections and schedules.' : 'Source: Huamake, characters first used in the New HSK levels 1–6; distinct from this app’s HSK 3.0 word tags. Up to two pinyin readings are selected using HSK vocabulary and Make Me a Hanzi, checked against CC-CEDICT. If neither source supports a reading, up to two standalone CC-CEDICT readings are used alphabetically. This fallback is not frequency-ranked; the other selection is only a learner-relevance estimate. Readings can be omitted or context-dependent. One matching dictionary entry supplies the meaning; other senses may be omitted. Unavailable characters cannot be studied until a matching dictionary entry is installed. Skips are independent of other collections and schedules.', 'notebook-help'));
      const sourceLink = node('a', selectedSet === 'jlptKanji' ? 'View unofficial JLPT source' : joyo ? 'View official Jōyō source' : 'View Huamake source'); sourceLink.href = selectedSet === 'jlptKanji' ? 'https://github.com/davidluzgouveia/kanji-data' : joyo ? 'https://www.bunka.go.jp/kokugo_nihongo/sisaku/joho/joho/kijun/naikaku/kanji/' : 'https://huamake.com/1to6Lists.htm'; collections.append(sourceLink);
      if (joyo || selectedSet === 'jlptKanji') { const readingLink = node('a', 'Onyomi: KANJIDIC2 / kanji-data'); readingLink.href = 'https://www.edrdg.org/wiki/index.php/KANJIDIC_Project'; collections.append(document.createTextNode(' · '), readingLink); }
      if (!joyo && selectedSet !== 'jlptKanji') { const readingLink = node('a', 'Pinyin: CC-CEDICT'); readingLink.href = 'https://cc-cedict.org/wiki/'; collections.append(document.createTextNode(' · '), readingLink); }
      if (joyo) { const gradeLink = node('a', 'View school grade allocation'); gradeLink.href = 'https://jp-cos.github.io/821/0000100000000'; collections.append(document.createTextNode(' · '), gradeLink); }
      if (levelData) collections.append(node('p', `${levelData.total} characters · ${levelData.available} available dictionary entries.`, 'notebook-intro'));
    } else if (collection.kind === 'level') {
      collections.append(node('p', 'Universal level lists are derived from dictionary tags and are approximate, not official curricula. Sets may change when dictionaries are updated. Skips here do not change learning schedules.', 'notebook-help'));
      if (levelData) collections.append(node('p', `${levelData.total} words in ${levelName(collection.level)}.`, 'notebook-intro'));
    }
  }
  let savedChoices = [];
  async function refreshCollections() {
    const current = ++loadRevision;
    revision++; levelData = null; drawCollections();
    search.disabled = true; shuffle.disabled = true; saveView.disabled = true; status.textContent = 'Loading notebook…'; groups = []; results = []; list.replaceChildren();
    try {
      const books = await api.getCustomNotebooks();
      if (!active || current !== loadRevision) return;
      customNotebooks = books;
      if (page !== 'words') { drawCollections(); status.textContent = message; return; }
      if (collection.kind === 'custom' && collection.id && !books.some(n => n.id === collection.id)) { collection = { kind: 'custom', id: books[0]?.id || null }; rememberCollection(); }
      const [saved, entries] = await Promise.all([api.getNotebook(), api.getEntries(selectedLanguage)]);
      if (!active || current !== loadRevision) return;
      const byId = new Map(entries.filter(e => e && validId(e.id)).map(e => [e.id, e]));
      const titleFor = (id, entry) => text(selectedLanguage === 'cn' ? entry?.simplified || entry?.traditional : entry?.word) || `Unavailable entry (${text(id)})`;
      savedChoices = saved.filter(r => canonical(r.language) === selectedLanguage && validId(r.word_id)).map(r => ({ id: r.word_id, title: titleFor(r.word_id, byId.get(r.word_id)) }));
      if (collection.kind === 'saved') { levelData = null; drawCollections(); await load(); return; }
      let members;
      if (collection.kind === 'custom') { levelData = null; members = (books.find(n => n.id === collection.id)?.entries || []).filter(e => canonical(e.language) === selectedLanguage); }
      else if (collection.kind === 'character') {
        levelData = selectedSet === 'joyoKanji' ? await api.getJoyoNotebook(collection.level) : selectedSet === 'jlptKanji' ? await api.getJlptKanjiNotebook(collection.level) : await api.getCharacterNotebook(collection.level);
        if (!active || current !== loadRevision) return;
        members = levelData.entries;
      } else {
        levelData = await api.getLevelNotebook(selectedLanguage, collection.level, { corrections: api.levelCorrections || {} });
        if (!active || current !== loadRevision) return;
        // The storage API chunks level results; this view always shows the entire notebook.
        members = levelData.sets.flatMap(set => set.entries);
      }
      groups = orderItems(members.map(member => {
        const id = member.wordId, entry = byId.get(id), e = entry || {};
        return { lang: selectedLanguage, id, entry, character: member.character, matches: member.matches, kanjiSet: collection.kind === 'character' && (selectedSet === 'joyoKanji' || selectedSet === 'jlptKanji'), onyomi: member.onyomi || [], hskCharacter: collection.kind === 'character' && selectedSet === 'hskCharacters', readings: Array.isArray(member.readings) ? member.readings.slice(0, 2) : [], records: [], skipped: member.skipped, dictionaryState: entries.length ? 'ok' : 'empty', searchText: normalize([selectedLanguage, id, member.character, e.simplified, e.traditional, collection.kind === 'character' && selectedSet === 'hskCharacters' ? null : e.pinyin, e.word, member.onyomi, member.readings, (selectedSet === 'joyoKanji' || selectedSet === 'jlptKanji') && collection.kind === 'character' ? null : e.furigana, e.alternatives, e.hanja, e.pronunciation, e.meaning]) };
      }));
      search.disabled = false; drawCollections(); await applyFilter();
    } catch (error) {
      if (active && current === loadRevision) { message = error?.message || 'Could not load notebook collections; no records were changed.'; drawCollections(); render(); }
    }
  }
  if (supportsCollections) {
    if (!previousView && collection.kind === 'custom') selectedSet = 'custom';
    if (!historyView && previousView?.current) api.notebookHistory?.replace({ current: previousView.current, navigation: navigation.slice() }, 0);
    if (previousView?.current) restore(previousView.current);
    else { historyReady = true; saveHistory(); void refreshCollections(); }
  } else void load();
  return () => { closeMeaningDialog(false); if (supportsCollections) api.notebookViewState = { current: snapshot(), navigation: navigation.slice(), viewOrders: [...viewOrders] }; active = false; revision++; loadRevision++; search.removeEventListener('input', filterChanged); window.removeEventListener('scroll', onScroll); };
}

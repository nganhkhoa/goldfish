// A self-contained search view. The host owns language selection and persistence.
const caches = new WeakMap();
const PAGE_SIZE = 20;
const MAX_PATTERN = 128;
const MAX_WILDCARDS = 12;
const MAX_WORK = 40000000;
const BATCH = 1000;
let nextId = 0;

const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().trim();
// Only pinyin gets this additional equivalence; punctuation in other fields is literal.
const pinyinKey = value => normalize(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/u:/g, 'u').replace(/v/g, 'u').replace(/[0-9\s'’\-·]/g, '');
const yieldToBrowser = () => new Promise(resolve => setTimeout(resolve, 0));

// Use a single Kunrei-like key for both readings and Latin input. This is a
// search equivalence, not a reversible transliteration (see the search tips).
function romajiKey(value) {
  return String(value).normalize('NFKC').toLowerCase()
    .replace(/[āīūēō]/g, c => ({ ā: 'aa', ī: 'ii', ū: 'uu', ē: 'ee', ō: 'ou' })[c])
    .normalize('NFC').replace(/[\s'’]/g, '')
    .replace(/sh/g, 'sy').replace(/ch/g, 'ty').replace(/tch/g, 'tty')
    .replace(/ts/g, 't').replace(/fu/g, 'hu').replace(/f(?=hu)/g, 'h')
    .replace(/m(?=[bmp])/g, 'n')
    .replace(/j(?=[aueo])/g, 'zy').replace(/j/g, 'z')
    .replace(/syi/g, 'si').replace(/tyi/g, 'ti').replace(/zyi/g, 'zi')
    .replace(/d(?=i|ya|yu|yo)/g, 'z').replace(/du/g, 'zu')
    .replace(/nn(?=[aiueoy]|$)/g, 'n')
    .replace(/oo/g, 'ou').replace(/ei/g, 'ee');
}

const KANA_ROMAJI = Object.fromEntries([
  ['あいうえお','a i u e o'], ['かきくけこ','ka ki ku ke ko'],
  ['さしすせそ','sa si su se so'], ['たちつてと','ta ti tu te to'],
  ['なにぬねの','na ni nu ne no'], ['はひふへほ','ha hi hu he ho'],
  ['まみむめも','ma mi mu me mo'], ['やゆよ','ya yu yo'],
  ['らりるれろ','ra ri ru re ro'], ['わゐゑを','wa wi we wo'],
  ['がぎぐげご','ga gi gu ge go'], ['ざじずぜぞ','za zi zu ze zo'],
  ['だぢづでど','da di du de do'], ['ばびぶべぼ','ba bi bu be bo'],
  ['ぱぴぷぺぽ','pa pi pu pe po'], ['ぁぃぅぇぉ','a i u e o'],
  ['ゃゅょゎ','ya yu yo wa'], ['ゔ','vu'], ['ん','n']
].flatMap(([kana, roman]) => Array.from(kana, (c, i) => [c, roman.split(' ')[i]])));

// Unmarked long vowels are common in romaji (Tokyo, gakk(o)); this is a
// lower-priority equivalence because it also merges genuinely distinct words.
const shortRomaji = value => value.replace(/ou|aa|ii|uu|ee/g, pair => pair[0]);

function kanaRomaji(value) {
  // NFKC covers half-width katakana; fold katakana to hiragana.
  const kana = Array.from(value.normalize('NFKC'), c => {
    const code = c.codePointAt(0);
    return code >= 0x30a1 && code <= 0x30f6 ? String.fromCodePoint(code - 0x60) : c;
  });
  let result = '', geminate = false;
  for (let i = 0; i < kana.length; i++) {
    const c = kana[i];
    if (c === 'っ') { geminate = true; continue; }
    if (c === 'ー') {
      const vowel = result.match(/[aiueo](?!.*[aiueo])/);
      if (!vowel) return null;
      result += vowel[0] === 'o' ? 'u' : vowel[0];
      continue;
    }
    let part = KANA_ROMAJI[c];
    if (!part) return null; // Never infer readings for kanji or mixed forms.
    const small = kana[i + 1];
    if (part.endsWith('i') && part.length > 1 && 'ゃゅょ'.includes(small || '\0')) {
      part = part.slice(0, -1) + KANA_ROMAJI[small]; i++;
    } else if ('ぁぃぅぇぉ'.includes(small || '\0') && /[ui]$/.test(part) && part.length > 1) {
      // Common loanword combinations, e.g. ティ, ファ, ウィ.
      part = part.slice(0, -1) + KANA_ROMAJI[small]; i++;
    }
    if (geminate) { result += part[0]; geminate = false; }
    result += part;
  }
  return geminate ? null : romajiKey(result);
}

function romajiQuery(query) {
  const literals = query.tokens.filter(t => t.literal).map(t => t.literal);
  if (!literals.some(s => /[a-zāīūēō]/i.test(s)) ||
      literals.some(s => !/^[a-zāīūēō\s'’]+$/i.test(s.normalize('NFKC')))) return null;
  if (!query.wildcard) return { text: romajiKey(literals.join('')) };
  return { tokens: query.tokens.flatMap(t => t.op ? [t] : Array.from(romajiKey(t.literal), char => ({ char }))) };
}

// Display numbered dictionary pinyin with tone marks, without modifying the data.
// Keep the same vowel precedence and neutral-tone handling as notebook pinyin.
export function markedPinyin(value) {
  const tones = { a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', ü: 'ǖǘǚǜ' };
  return String(value ?? '').replace(/([a-züv]+(?:[:][a-züv]*)?)([1-5])/gi, (_, raw, digit) => {
    let syllable = raw.replace(/u:|v/gi, m => m[0] === m[0].toUpperCase() ? 'Ü' : 'ü');
    const tone = Number(digit), lower = syllable.toLowerCase();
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
        if (index >= 0) syllable = (syllable.slice(0, index + 1) + ['\u0304', '\u0301', '\u030c', '\u0300'][tone - 1] + syllable.slice(index + 1)).normalize('NFC');
      }
    }
    return syllable;
  });
}

function parseQuery(raw) {
  const input = Array.from(String(raw).trim());
  if (input.length > MAX_PATTERN) throw new Error(`Search is too long (maximum ${MAX_PATTERN} characters).`);
  const tokens = [];
  let wildcards = 0;
  let literal = '';
  const flush = () => { if (literal) { tokens.push({ literal }); literal = ''; } };
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '\\') {
      if (++i === input.length) throw new Error('A backslash must be followed by *, ?, or another backslash.');
      if (!['*', '?', '\\'].includes(input[i])) throw new Error('Use backslash only to escape *, ?, or another backslash.');
      literal += input[i];
    } else if (ch === '*' || ch === '?') {
      flush();
      wildcards++;
      if (!(ch === '*' && tokens[tokens.length - 1]?.op === '*')) tokens.push({ op: ch });
    } else literal += ch;
  }
  flush();
  if (wildcards > MAX_WILDCARDS) throw new Error(`Too many wildcards (maximum ${MAX_WILDCARDS}).`);
  if (!tokens.some(token => token.literal && normalize(token.literal))) {
    throw new Error('Enter at least one search character; wildcard-only searches are too broad.');
  }
  return { tokens, wildcard: wildcards > 0 };
}

function queryForField(query, compact) {
  const key = compact ? pinyinKey : normalize;
  // Don't trim internal spaces around wildcard boundaries.
  const convert = text => compact ? pinyinKey(text) : String(text).normalize('NFKC').toLowerCase();
  const tokens = query.tokens.flatMap(t => t.op ? [t] : Array.from(convert(t.literal), char => ({ char })));
  if (!tokens.some(t => t.char && (compact || !/^\s$/u.test(t.char)))) return null;
  if (!query.wildcard) return { text: key(query.tokens.map(t => t.literal || '').join('')) };
  return { tokens };
}

// Greedy glob matcher over code points; no regular expressions or user code.
function globMatches(text, tokens) {
  const chars = Array.from(text);
  let i = 0, j = 0, star = -1, retry = 0;
  while (i < chars.length) {
    if (j < tokens.length && (tokens[j].op === '?' || tokens[j].char === chars[i])) { i++; j++; }
    else if (j < tokens.length && tokens[j].op === '*') { star = j++; retry = i; }
    else if (star !== -1) { j = star + 1; i = ++retry; }
    else return false;
  }
  while (j < tokens.length && tokens[j].op === '*') j++;
  return j === tokens.length;
}

function fieldsFor(entry, lang, english) {
  const fields = [];
  const add = (value, kind, pinyin = false) => {
    if (Array.isArray(value)) { value.forEach(v => add(v, kind, pinyin)); return; }
    if (typeof value !== 'string' || !value.trim()) return;
    fields.push({ value: normalize(value), kind, pinyin });
  };
  if (lang === 'cn') {
    add(entry.simplified, 0); add(entry.traditional, 1); add(entry.pinyin, 2, true);
  } else if (lang === 'jp') {
    add(entry.word, 0); add(entry.alternatives, 1); add(entry.furigana, 2);
  } else {
    add(entry.word, 0); add(entry.hanja, 1); add(entry.pronunciation, 2);
  }
  if (english) add(entry.meaning, 3);
  return fields;
}

function tier(kind, match) {
  if (kind === 3) return 7 + match;
  if (match === 0) return kind;
  if (match === 1) return kind === 2 ? 4 : 3;
  return 5;
}

function compareText(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
function headword(entry, lang) { return String((lang === 'cn' ? entry.simplified : entry.word) ?? ''); }
function compareResults(a, b) {
  return a.score - b.score || a.equivalent - b.equivalent || compareText(a.head, b.head) ||
    compareText(a.reading, b.reading) || compareText(a.id, b.id) || a.index - b.index;
}

function entriesFor(api, lang) {
  let cache = caches.get(api);
  if (!cache) { cache = new Map(); caches.set(api, cache); }
  if (!cache.has(lang)) {
    const promise = Promise.resolve().then(() => api.getEntries(lang)).then(entries => {
      if (!Array.isArray(entries)) throw new Error('Dictionary data is unavailable.');
      return entries;
    }).catch(error => { if (cache.get(lang) === promise) cache.delete(lang); throw error; });
    cache.set(lang, promise);
  }
  return cache.get(lang);
}

async function search(entries, lang, query, english, current) {
  const plain = queryForField(query, false);
  const compact = queryForField(query, true);
  const roman = lang === 'jp' ? romajiQuery(query) : null;
  const shortRoman = roman && (query.wildcard
    ? { tokens: query.tokens.flatMap(t => t.op ? [t] : Array.from(shortRomaji(romajiKey(t.literal)), char => ({ char }))) }
    : { text: shortRomaji(roman.text) });
  let work = 0;
  const results = [];
  for (let index = 0; index < entries.length; index++) {
    if (index && index % BATCH === 0) { await yieldToBrowser(); if (!current()) return null; }
    const entry = entries[index];
    if (!entry || typeof entry !== 'object') continue;
    let best = Infinity, equivalent = Infinity;
    for (const field of fieldsFor(entry, lang, english)) {
      const variants = [{ text: field.value, pattern: plain, equivalent: 0 }];
      if (field.pinyin && compact) variants.push({ text: pinyinKey(field.value), pattern: compact, equivalent: 1 });
      if (roman && field.kind !== 3) {
        const reading = kanaRomaji(field.value);
        if (reading) {
          variants.push({ text: reading, pattern: roman, equivalent: 1 });
          variants.push({ text: shortRomaji(reading), pattern: shortRoman, equivalent: 2 });
        }
      }
      for (const variant of variants) {
        if (!variant.pattern || !variant.text) continue;
        // Bound adversarial glob backtracking as well as total scanned text.
        work += variant.text.length * (query.wildcard ? variant.pattern.tokens.length : 1);
        if (work > MAX_WORK) throw new Error('Query too broad to search safely. Add more characters or remove wildcards.');
        let score;
        if (query.wildcard) {
          if (!globMatches(variant.text, variant.pattern.tokens)) continue;
          score = field.kind;
        } else {
          const q = variant.pattern.text;
          if (!q) continue;
          const match = variant.text === q ? 0 : variant.text.startsWith(q) ? 1 : variant.text.includes(q) ? 2 : -1;
          if (match < 0) continue;
          score = tier(field.kind, match);
        }
        if (score < best || (score === best && variant.equivalent < equivalent)) { best = score; equivalent = variant.equivalent; }
      }
    }
    if (best !== Infinity) results.push({ entry, index, score: best, equivalent,
      head: normalize(headword(entry, lang)), reading: normalize(entry.pinyin || entry.furigana || entry.pronunciation), id: String(entry.id ?? '') });
  }
  results.sort(compareResults);
  return results;
}

// Personal notebook saves also save to the language’s Saved words. Neither
// operation enrolls the entry in learning. The writes are not atomic.
export function openNotebookPicker(host, api, lang, id, onSaved = () => {}, onClose = () => {}, onDefaultSaved = () => {}, onBusyChange = () => {}) {
  let active = true, busy = false;
  const panel = document.createElement('div');
  panel.className = 'dictionary-notebook-picker';
  const label = document.createElement('label');
  label.textContent = 'Save to ';
  const select = document.createElement('select');
  select.setAttribute('aria-label', 'Choose notebook');
  const initial = document.createElement('option');
  initial.value = ''; initial.textContent = 'Saved words'; select.append(initial);
  label.append(select);
  const save = document.createElement('button'); save.type = 'button'; save.textContent = 'Save to Saved words'; save.disabled = true;
  const destinationName = () => select.value ? select.options[select.selectedIndex].textContent : 'Saved words';
  select.addEventListener('change', () => { save.textContent = `Save to ${destinationName()}`; });
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancel';
  const status = document.createElement('p'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  status.textContent = 'Loading notebooks…';
  panel.append(label, save, cancel, status); host.append(panel);
  const close = () => { if (!active) return; active = false; panel.remove(); onClose(); };
  cancel.addEventListener('click', () => { if (!busy) close(); });
  save.addEventListener('click', async () => {
    if (!active || busy || save.disabled) return;
    const destination = select.value, name = destinationName();
    busy = true; onBusyChange(true); save.disabled = cancel.disabled = select.disabled = true; status.textContent = 'Saving…';
    let defaultSaved = false;
    try {
      // These stores are independent, so retain the first write if the second
      // fails. Both APIs are idempotent, making a retry safe.
      await api.save(lang, id);
      defaultSaved = true;
      if (!active) return;
      onDefaultSaved();
      const added = destination ? await api.addNotebookEntry(destination, lang, id) : undefined;
      if (!active) return;
      onSaved({ name, already: !!destination && added === false, custom: !!destination });
      close();
    } catch (error) {
      if (!active) return;
      const detail = error?.message || 'Please try again.';
      status.textContent = defaultSaved
        ? `Saved to Saved words, but could not confirm adding to ${name}: ${detail} It may already have been added; retry is safe.`
        : `Could not confirm saving to Saved words: ${detail} It may already have been saved; retry is safe.${destination ? ' The personal notebook was not attempted.' : ''}`;
      busy = false; save.disabled = cancel.disabled = select.disabled = false;
    } finally { onBusyChange(false); }
  });
  Promise.resolve().then(async () => {
    if (typeof api.getCustomNotebooks !== 'function' || typeof api.addNotebookEntry !== 'function') return [];
    return api.getCustomNotebooks();
  }).then(books => {
    if (!active) return;
    if (!Array.isArray(books)) throw new Error('Invalid notebook list');
    for (const book of books) {
      const option = document.createElement('option'); option.value = book.id; option.textContent = book.name; select.append(option);
    }
    status.textContent = books.length ? 'Personal notebooks can contain multiple languages. Saving to one also saves this word to Saved words.' : 'No personal notebooks yet. Create one in Notebook.';
    save.disabled = false;
  }).catch(error => {
    if (!active) return;
    status.textContent = `Could not load notebooks: ${error?.message || 'Please try again.'} Close and retry.`;
  });
  return close;
}

/** Mount a dictionary search view. Remount after a language change. */
export async function mountSearch(container, api) {
  const lang = api.language();
  const escape = value => api.escape(String(value ?? ''));
  const unique = `v2-search-${++nextId}`;
  let active = true, generation = 0, page = 0, results = [], submitted = '';
  let composing = false, closePicker = null;
  const saved = new Map();
  const saving = new Set();
  const langTag = lang === 'cn' ? 'zh-Hans' : lang === 'jp' ? 'ja' : 'ko';
  const placeholder = lang === 'cn' ? 'Characters or pinyin' : lang === 'jp' ? 'Word, kana or romaji' : 'Word or Hanja';
  container.innerHTML = `<section class="search-view" aria-labelledby="${unique}-title">
    <h1 id="${unique}-title">Dictionary search</h1>
    <form class="search-form" role="search">
      <label for="${unique}-input">Search the dictionary</label>
      <div><input id="${unique}-input" name="query" type="search" autocomplete="off" placeholder="${placeholder}"> <button type="submit">Search</button> <button type="button" data-action="clear">Clear</button></div>
      <label><input type="checkbox" name="english"> Search English meanings</label>
    </form>
    <details><summary>Search tips</summary><p>Search is case-insensitive. Use * for zero or more characters and ? for one Unicode code point; wildcard patterns match the whole field. Escape a literal *, ? or backslash with a backslash. For Chinese, pinyin tone marks, numbers and spaces are optional. For Japanese, romaji searches kana readings and kana-only forms; Hepburn and Kunrei spellings, macrons and common long-vowel spellings, including unmarked long vowels, are accepted. Romaji wildcards match the normalized romanization, not kana characters. Long-vowel spellings and n before vowels or y are ambiguous, so different readings can match; check the displayed kana. Kanji readings are not inferred from mixed forms.</p></details>
    <p class="search-status" role="status" aria-live="polite"></p>
    <div class="search-results"></div><nav class="search-pagination" aria-label="Search result pages"></nav>
  </section>`;
  const form = container.querySelector('form');
  const input = form.elements.query;
  const english = form.elements.english;
  const status = container.querySelector('.search-status');
  const list = container.querySelector('.search-results');
  const nav = container.querySelector('.search-pagination');

  function render() {
    closePicker?.();
    const start = page * PAGE_SIZE;
    const rows = results.slice(start, start + PAGE_SIZE);
    status.textContent = results.length ? `Results for “${submitted}”: ${start + 1}–${start + rows.length} of ${results.length} matches.` : `No results for “${submitted}”. Try another spelling or search English meanings.`;
    list.innerHTML = rows.map(({ entry }, offset) => {
      const word = headword(entry, lang);
      const reading = lang === 'cn' ? markedPinyin(entry.pinyin) : lang === 'jp' ? entry.furigana : entry.pronunciation;
      const variant = lang === 'cn' ? (entry.traditional !== entry.simplified ? entry.traditional : '') : lang === 'ko' ? entry.hanja : (Array.isArray(entry.alternatives) ? entry.alternatives.join('、') : entry.alternatives);
      const isSaved = saved.has(entry.id) ? saved.get(entry.id) : !!entry.isSaved;
      const disabled = saving.has(entry.id) || entry.id == null;
      return `<article class="search-result"><h2 lang="${langTag}">${entry.id != null && typeof api.entryUrl === 'function' ? `<a data-route href="${escape(api.entryUrl(lang, entry.id))}">${escape(word)}</a>` : escape(word)}</h2>${reading ? `<p class="search-reading"${lang === 'jp' ? ' lang="ja"' : ''}>${escape(reading)}</p>` : ''}${variant ? `<p class="search-variant" lang="${lang === 'cn' ? 'zh-Hant' : langTag}">${escape(variant)}</p>` : ''}${entry.meaning ? `<p class="search-meaning" lang="en">${escape(entry.meaning)}</p>` : ''}<button type="button" data-save="${offset}" ${disabled ? 'disabled' : ''} aria-label="${escape(isSaved ? `Save ${word} to another notebook` : `Save ${word} to notebook`)}">${saving.has(entry.id) ? 'Saving…' : isSaved ? 'Save elsewhere' : 'Save'}</button></article>`;
    }).join('');
    const totalPages = Math.ceil(results.length / PAGE_SIZE);
    nav.innerHTML = totalPages > 1 ? `<button type="button" data-action="prev" ${page === 0 ? 'disabled' : ''}>Previous</button> <span>Page ${page + 1} of ${totalPages}</span> <button type="button" data-action="next" ${page + 1 >= totalPages ? 'disabled' : ''}>Next</button>` : '';
    if (typeof api.isSaved === 'function') {
      const renderedGeneration = generation;
      rows.forEach(({ entry }) => {
        if (entry.id == null || saved.has(entry.id)) return;
        // Mark pending to avoid duplicate checks during pagination/rerenders.
        saved.set(entry.id, !!entry.isSaved);
        Promise.resolve().then(() => api.isSaved(lang, entry.id)).then(value => {
          if (!active || saving.has(entry.id) || saved.get(entry.id) === true) return;
          saved.set(entry.id, !!value); if (value && renderedGeneration === generation && !closePicker) render();
        }).catch(() => {});
      });
    }
  }
  async function run() {
    closePicker?.();
    const request = ++generation;
    const raw = input.value;
    const includeEnglish = english.checked;
    submitted = raw.trim(); page = 0; results = [];
    if (typeof api.setSearchQuery === 'function') api.setSearchQuery(submitted);
    list.innerHTML = ''; nav.innerHTML = '';
    let query;
    try { query = parseQuery(raw); } catch (error) { status.textContent = error.message; return; }
    status.textContent = 'Searching…';
    const current = () => active && request === generation;
    try {
      const entries = await entriesFor(api, lang);
      if (!current()) return;
      const found = await search(entries, lang, query, includeEnglish, current);
      if (!current() || !found) return;
      results = found; render();
    } catch (error) {
      if (current()) status.textContent = error?.message || 'Search failed. Please try again.';
    }
  }
  const onSubmit = event => { event.preventDefault(); if (!composing && !event.isComposing) run(); };
  const onCompositionStart = () => { composing = true; };
  const onCompositionEnd = () => { composing = false; };
  const onClick = async event => {
    const button = event.target.closest('button');
    if (!button || !container.contains(button)) return;
    const action = button.dataset.action;
    if (action === 'clear') { closePicker?.(); ++generation; input.value = ''; results = []; submitted = ''; if (typeof api.setSearchQuery === 'function') api.setSearchQuery(''); page = 0; list.innerHTML = ''; nav.innerHTML = ''; status.textContent = ''; input.focus(); }
    else if (action === 'prev' || action === 'next') { page += action === 'prev' ? -1 : 1; render(); }
    else if (button.dataset.save !== undefined) {
      const item = results[page * PAGE_SIZE + Number(button.dataset.save)];
      if (!item || item.entry.id == null || saving.has(item.entry.id)) return;
      closePicker?.();
      const id = item.entry.id;
      closePicker = openNotebookPicker(button.parentNode, api, lang, id, ({ name, already, custom }) => {
        if (active) { api.notify(custom ? (already ? `Already in ${name}; saved to Saved words.` : `Saved to ${name} and Saved words.`) : 'Saved to Saved words.'); render(); }
      }, () => { closePicker = null; }, () => { saved.set(id, true); });
    }
  };
  form.addEventListener('submit', onSubmit);
  input.addEventListener('compositionstart', onCompositionStart);
  input.addEventListener('compositionend', onCompositionEnd);
  container.addEventListener('click', onClick);
  if (typeof api.searchQuery === 'string' && api.searchQuery.trim()) { input.value = api.searchQuery; run(); }
  return () => {
    active = false; ++generation; closePicker?.();
    form.removeEventListener('submit', onSubmit);
    input.removeEventListener('compositionstart', onCompositionStart);
    input.removeEventListener('compositionend', onCompositionEnd);
    container.removeEventListener('click', onClick);
  };
}

// Local reading workspace. No passage text is persisted by this module.
const mounted = new WeakMap();
const locales = { cn: 'zh-CN', jp: 'ja-JP', ko: 'ko-KR' };
const MAX_TEXT = 12000; // UTF-16 code units, as used by DOM string offsets.
const MAX_CANDIDATES = 30;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(text) {
  const node = element('button', text);
  node.type = 'button';
  return node;
}
function labeled(label, control) {
  const wrapper = element('label', null, 'r-label');
  wrapper.append(document.createTextNode(label + ' '), control);
  return wrapper;
}
function sentenceParts(text, locale) {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    try {
      return Array.from(new Intl.Segmenter(locale, { granularity: 'sentence' }).segment(text), x => x.segment);
    } catch (_) { /* use the conservative fallback */ }
  }
  // Keep every character, including terminators and whitespace, in source order.
  return text.match(/[^。！？!?\.\n]*[。！？!?\.\n]+|[^。！？!?\.\n]+$/gu) || [];
}
function wordParts(text, locale) {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    try {
      return Array.from(new Intl.Segmenter(locale, { granularity: 'word' }).segment(text), x => ({ text: x.segment, word: !!x.isWordLike }));
    } catch (_) { /* use the conservative fallback */ }
  }
  // Group runs rather than breaking inside a combining sequence or surrogate pair.
  return (text.match(/[\p{L}\p{N}\p{M}\p{Join_Control}]+|[^\p{L}\p{N}\p{M}\p{Join_Control}]+/gu) || [])
    .map(part => ({ text: part, word: /[\p{L}\p{N}]/u.test(part) }));
}
function forms(entry, lang) {
  if (lang === 'cn') return [entry.simplified, entry.traditional];
  if (lang === 'jp') return [entry.word, entry.furigana, ...(Array.isArray(entry.alternatives) ? entry.alternatives : [])];
  return [entry.word];
}
function validId(id) {
  return (typeof id === 'string' && id.length > 0) || (typeof id === 'number' && Number.isFinite(id));
}
const pause = () => new Promise(resolve => setTimeout(resolve, 0));

/** Mount a local exact-match reading workspace. Returns a cleanup function. */
export async function mountReader(container, api) {
  if (mounted.has(container)) mounted.get(container)();
  let disposed = false;
  let revision = 0;
  let previewRevision = 0;
  let audioRevision = 0;
  const initialLang = api.language();
  let activeLang = Object.prototype.hasOwnProperty.call(locales, initialLang) ? initialLang : 'cn';
  let sentences = [];
  let analyzedTokens = null;
  let index = new Map();
  let pinned = false;
  let selectedToken = null;
  let hoverTimer = null;
  let voiceHandler = null;
  let speech = null, speechRequest = 0, speechOutput = null;
  const translations = new Set();
  let lastFocus = null;
  const locale = () => locales[activeLang];
  const current = version => !disposed && revision === version;
  const notify = message => { try { api.notify(message); } catch (_) { /* optional host feedback */ } };
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;

  const root = element('section', null, 'v2-reader');
  const style = element('style');
  style.textContent = `
.v2-reader{max-width:70rem;margin:auto;line-height:1.5}.v2-reader *{box-sizing:border-box}
.v2-reader textarea{width:100%;min-height:8rem;resize:vertical}.v2-reader button,.v2-reader select,.v2-reader textarea{font:inherit}
.v2-reader button,.v2-reader select{margin:.15rem}.v2-reader .r-row{display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;margin:.6rem 0}
.v2-reader .r-label{display:inline-flex;align-items:center;gap:.3rem}
.v2-reader .r-original{min-width:0}.v2-reader .r-original h3{margin-top:0}
.v2-reader .r-passage{white-space:pre-wrap;overflow-wrap:anywhere;line-height:2;font-size:1.2em}.v2-reader .r-sentence{display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:.55rem;align-items:start}.v2-reader .r-tools{display:flex;white-space:nowrap;align-items:center}.v2-reader .r-sentence-text{min-width:0;white-space:pre-wrap;overflow-wrap:anywhere}.v2-reader .r-sentence-output{grid-column:2;white-space:pre-wrap;overflow-wrap:anywhere;font-size:.8em;line-height:1.5;color:var(--muted)}.v2-reader .r-sentence-output:empty{display:none}
.v2-reader .r-token{display:inline;padding:0;margin:0;border:0;border-bottom:1px dotted currentColor;border-radius:0;background:transparent;color:inherit;line-height:inherit;cursor:pointer}
.v2-reader .r-speak,.v2-reader .r-compare,.v2-reader .r-translate,.v2-reader .r-stop{display:inline-block;border:0;background:transparent;padding:.15rem .25rem;margin:0 .25rem;font-size:.8em;vertical-align:baseline;line-height:1;cursor:pointer}.v2-reader .r-speak::after{content:"🔊"}.v2-reader .r-compare::after{content:"🎙"}.v2-reader .r-translate::after{content:"文"}.v2-reader .r-stop::after{content:"■"}.v2-reader .r-token:focus-visible,.v2-reader button:focus-visible{outline:2px solid #1b70d1;outline-offset:2px}.v2-reader .r-token[aria-pressed=true]{background:#e6efe7;text-decoration:underline}
.v2-reader .r-meaning{position:fixed;z-index:1000;width:min(22rem,calc(100vw - 1rem));max-height:min(70vh,32rem);overflow-y:auto;padding:.8rem;border:1px solid #cbd5ce;border-radius:.7rem;background:#fff;box-shadow:0 .5rem 2rem #0004}
.v2-reader .r-meaning h3{margin:.2rem 0 .5rem}.v2-reader .r-meaning select{max-width:100%}.v2-reader .r-candidate{border-top:1px solid #cbd5ce;padding:.6rem 0;overflow-wrap:anywhere}
.v2-reader .r-muted{font-size:.92em}.v2-reader .r-output{white-space:pre-wrap;overflow-wrap:anywhere}.v2-reader .r-status:empty,.v2-reader [hidden]{display:none}
@media(max-width:650px){.v2-reader .r-row{gap:.2rem}.v2-reader .r-meaning{max-height:60vh}}
`;
  const heading = element('h2', 'Reading');
  const input = element('textarea'); input.placeholder = 'Paste or type a passage'; input.setAttribute('aria-label', 'Passage text');
  const start = button('Analyze text');
  const clear = button('Clear');
  const status = element('p', '', 'r-status'); status.setAttribute('role', 'status');
  const controls = element('div', null, 'r-row'); controls.append(start, clear);
  const workspace = element('div'); workspace.hidden = true;
  const displayRow = element('div', null, 'r-row');
  const plain = element('input'); plain.type = 'checkbox';
  displayRow.append(labeled('Plain text (easier selection and copying)', plain));
  const passage = element('div', null, 'r-passage'); passage.setAttribute('aria-label', 'Analyzed passage');
  const preview = element('section', null, 'r-panel'); preview.setAttribute('aria-label', 'Dictionary meaning'); preview.setAttribute('aria-live', 'polite'); preview.append(element('p', 'Select a word in the passage to see dictionary meanings here.'));
  const originalColumn = element('section', null, 'r-original'); originalColumn.setAttribute('aria-label', 'Original text'); originalColumn.setAttribute('tabindex', '0'); originalColumn.append(element('h3', 'Original text'), passage);
  const meaningColumn = element('aside', null, 'r-meaning'); meaningColumn.setAttribute('role', 'dialog'); meaningColumn.setAttribute('aria-label', 'Word meaning'); meaningColumn.hidden = true;
  const audioStatus = element('p', '', 'r-status'); audioStatus.setAttribute('role', 'status');
  meaningColumn.append(preview);
  workspace.append(displayRow, originalColumn, meaningColumn, audioStatus);
  root.append(style, heading, input, controls, status, workspace);
  container.replaceChildren(root);

  function closePreview(restore) {
    clearTimeout(hoverTimer); ++previewRevision;
    if (selectedToken) selectedToken.setAttribute('aria-pressed', 'false');
    preview.replaceChildren(); meaningColumn.hidden = true; pinned = false; selectedToken = null;
    if (restore && lastFocus && lastFocus.isConnected) lastFocus.focus();
    lastFocus = null;
  }
  function positionPreview() {
    if (!selectedToken || meaningColumn.hidden || typeof selectedToken.getBoundingClientRect !== 'function') return;
    const target = selectedToken.getBoundingClientRect();
    const width = meaningColumn.offsetWidth, height = meaningColumn.offsetHeight;
    const viewportWidth = document.documentElement.clientWidth, viewportHeight = window.innerHeight;
    if (target.bottom < 0 || target.top > viewportHeight) { closePreview(false); return; }
    const left = Math.max(8, Math.min(target.left, viewportWidth - width - 8));
    const below = target.bottom + 8;
    const top = below + height <= viewportHeight - 8 ? below : Math.max(8, target.top - height - 8);
    meaningColumn.style.left = `${left}px`; meaningColumn.style.top = `${top}px`;
  }
  function invalidate() {
    ++revision; ++audioRevision; ++speechRequest; closePreview(false);
    if (speech) speech.cancel(); speechOutput = null;
    for (const controller of translations) controller.abort(); translations.clear();
    if (synth) synth.cancel();
    sentences = []; analyzedTokens = null; index = new Map(); workspace.hidden = true;
    audioStatus.textContent = ''; status.textContent = '';
  }
  function resetSentenceOutputs() {
    ++audioRevision;
    if (synth) synth.cancel();
    updateVoices();
  }
  function renderPassage() {
    closePreview(false); passage.replaceChildren(); passage.lang = locale();
    let offset = 0;
    let tokenIndex = 0;
    sentences.forEach((sentence, sentenceIndex) => {
      const sentenceEnd = offset + sentence.length;
      const row = element('div', null, 'r-sentence');
      const tools = element('div', null, 'r-tools');
      const sentenceText = element('span', null, 'r-sentence-text');
      const audioOutput = element('div', '', 'r-sentence-output'); audioOutput.setAttribute('role', 'status');
      const voiceOutput = element('div', '', 'r-sentence-output'); voiceOutput.setAttribute('role', 'status');
      const translationOutput = element('div', '', 'r-sentence-output'); translationOutput.setAttribute('role', 'status');
      if (sentence.trim()) {
        const action = (className, label, callback) => {
          const control = button(''); control.className = className;
          control.setAttribute('aria-label', `${label} ${sentenceIndex + 1}: ${sentence.trim()}`);
          control.title = label; control.addEventListener('click', callback); tools.append(control); return control;
        };
        action('r-speak', 'Listen to sentence', () => speakSentence(sentenceIndex, audioOutput));
        const stop = button(''); stop.className = 'r-stop'; stop.hidden = true;
        stop.title = 'Stop voice comparison'; stop.setAttribute('aria-label', `Stop voice comparison ${sentenceIndex + 1}`);
        stop.addEventListener('click', () => { if (speech) speech.stop(); });
        action('r-compare', 'Compare my voice for sentence', () => compareSentence(sentenceIndex, voiceOutput, stop));
        action('r-translate', 'Translate sentence', () => translateCurrentSentence(sentenceIndex, translationOutput));
        tools.append(stop);
      }
      row.append(tools, sentenceText, audioOutput, voiceOutput, translationOutput); passage.append(row);
      const parts = [];
      if (plain.checked) parts.push({ text: sentence, word: false });
      else if (analyzedTokens) {
        while (tokenIndex < analyzedTokens.length && analyzedTokens[tokenIndex].start < sentenceEnd) {
          const part = analyzedTokens[tokenIndex++];
          parts.push({ text: part.surface, word: /[\p{L}\p{N}]/u.test(part.surface), basicForm: part.basicForm });
        }
      } else parts.push(...wordParts(sentence, locale()));
      for (const part of parts) {
        if (!part.word) { sentenceText.append(document.createTextNode(part.text)); continue; }
        const token = button(part.text); token.className = 'r-token';
        token.dataset.surface = part.text; token.dataset.sentence = String(sentenceIndex);
        if (part.basicForm) token.dataset.basicForm = part.basicForm;
        token.setAttribute('aria-label', `Inspect ${part.text}`); token.setAttribute('aria-pressed', 'false');
        sentenceText.append(token);
      }
      offset = sentenceEnd;
    });
  }
  function showPreview(token, pin) {
    if (!token || !passage.contains(token)) return;
    clearTimeout(hoverTimer);
    if (pinned && !pin) return;
    const surface = token.dataset.surface;
    const basicForm = token.dataset.basicForm;
    const candidates = [...new Set([...(index.get(surface) || []), ...(basicForm && basicForm !== surface ? index.get(basicForm) || [] : [])])];
    ++previewRevision;
    if (selectedToken) selectedToken.setAttribute('aria-pressed', 'false');
    token.setAttribute('aria-pressed', 'true');
    preview.replaceChildren(); pinned = pin; selectedToken = token; meaningColumn.hidden = false;
    const title = element('h3', `Selected: ${surface}`); preview.append(title);
    if (basicForm && basicForm !== surface) preview.append(element('p', `Analyzer dictionary form: ${basicForm}`));
    if (pin) {
      lastFocus = token;
      const close = button('Close preview'); close.addEventListener('click', () => closePreview(true)); preview.append(close);
      close.focus({ preventScroll: true });
    }
    if (!candidates.length) {
      preview.append(element('p', 'No dictionary entry found for this segment or its analyzed form. It may be a name, unknown, or segmented differently.'));
      positionPreview(); return;
    }
    if (candidates.length > 1) preview.append(element('p', `${candidates.length} possible meanings; choose by context.`, 'r-muted'));
    if (candidates.length > MAX_CANDIDATES) preview.append(element('p', `Showing the first ${MAX_CANDIDATES} of ${candidates.length} candidates.`, 'r-muted'));
    for (const entry of candidates.slice(0, MAX_CANDIDATES)) {
      const card = element('div', null, 'r-candidate');
      const written = activeLang === 'cn' ? [entry.simplified, entry.traditional].filter((x, i, a) => typeof x === 'string' && x && a.indexOf(x) === i).join(' / ') : entry.word;
      const label = typeof written === 'string' && written ? written : surface;
      if (validId(entry.id) && typeof api.entryUrl === 'function') {
        const link = element('a', label); link.href = api.entryUrl(activeLang, entry.id); link.setAttribute('data-route', '');
        const strong = element('strong'); strong.append(link); card.append(strong);
      } else card.append(element('strong', label));
      const reading = activeLang === 'cn' ? entry.pinyin : activeLang === 'jp' && surface === entry.word ? entry.furigana : '';
      if (typeof reading === 'string' && reading) card.append(element('div', reading, 'r-muted'));
      card.append(element('div', typeof entry.meaning === 'string' && entry.meaning ? entry.meaning : 'Meaning unavailable.'));
      if (validId(entry.id)) {
        const save = button('☆ Favorite');
        let saved = false, busy = false, stateRequest = 0;
        const updateSave = () => { save.textContent = saved ? '★ Favorited' : '☆ Favorite'; save.setAttribute('aria-pressed', String(saved)); };
        updateSave();
        if (typeof api.isSaved === 'function') {
          const pv = previewRevision, request = ++stateRequest, lang = activeLang;
          Promise.resolve().then(() => api.isSaved(lang, entry.id)).then(value => {
            if (pv === previewRevision && request === stateRequest && !busy) { saved = !!value; updateSave(); }
          }).catch(() => {});
        }
        save.addEventListener('click', async () => {
          if (busy) return;
          const version = revision, pv = previewRevision, lang = activeLang;
          if (saved && typeof api.unsave !== 'function') { notify('This entry is already in your notebook.'); return; }
          if (saved && !window.confirm('Remove this word from your notebook? This also deletes its notebook metadata, including any stored notes and review schedules. This cannot be undone.')) return;
          ++stateRequest; busy = true; save.disabled = true;
          try {
            if (saved) await api.unsave(lang, entry.id); else await api.save(lang, entry.id);
            saved = !saved;
            if (current(version) && pv === previewRevision) { updateSave(); notify(saved ? 'Entry saved to notebook.' : 'Entry removed from notebook.'); }
          } catch (_) {
            if (current(version) && pv === previewRevision) notify('Could not update favorite.');
          } finally { busy = false; if (current(version) && pv === previewRevision) save.disabled = false; }
        });
        card.append(element('br'), save);
      } else card.append(element('div', 'Cannot save: this entry has no dictionary ID.'));
      preview.append(card);
    }
    positionPreview();
  }
  let localVoice = null;
  function updateVoices() {
    localVoice = null;
    if (synth && typeof synth.getVoices === 'function' && typeof SpeechSynthesisUtterance !== 'undefined') {
      const prefix = locale().split('-')[0].toLowerCase();
      try {
        localVoice = synth.getVoices().find(v => v.localService === true && (v.lang || '').toLowerCase().split('-')[0] === prefix) || null;
      } catch (_) { /* Some browsers cannot provide voices. */ }
    }

  }
  async function analyze() {
    if (composing) { status.textContent = 'Finish text composition before analyzing.'; return; }
    invalidate(); const version = revision;
    const text = input.value;
    if (!text.trim()) { status.textContent = 'Enter some text first.'; return; }
    if (text.length > MAX_TEXT) { status.textContent = `Text exceeds the ${MAX_TEXT} UTF-16 unit limit; shorten it and try again. Nothing was truncated.`; return; }
    status.textContent = 'Loading dictionary and building an exact-form index…';
    try {
      const entries = await api.getEntries(activeLang);
      if (!current(version)) return;
      if (!Array.isArray(entries)) throw new Error('Invalid dictionary data');
      const next = new Map();
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (entry && typeof entry === 'object') {
          for (const form of new Set(forms(entry, activeLang))) {
            if (typeof form !== 'string' || !form) continue;
            if (!next.has(form)) next.set(form, []);
            next.get(form).push(entry);
          }
        }
        if (i && i % 2000 === 0) { await pause(); if (!current(version)) return; }
      }
      if (!current(version)) return;
      index = next; sentences = sentenceParts(text, locale());
      let analyzerMessage = 'Browser segmentation; exact matches only.';
      const names = { cn: 'Jieba Chinese', jp: 'Kuromoji Japanese', ko: 'Garu Korean' };
      status.textContent = `Loading ${names[activeLang]} analyzer and analyzing locally…`;
      try {
        const analyzeLanguage = activeLang === 'cn'
          ? (await import('./chinese-morphology.js')).analyzeChinese
          : activeLang === 'ko'
            ? (await import('./korean-morphology.js')).analyzeKorean
            : (await import('./morphology.js')).analyzeJapanese;
        const result = await analyzeLanguage(text);
        if (!current(version)) return;
        if (result.available && Array.isArray(result.tokens)) {
          // Validate source coverage and split only at sentence boundaries. If a
          // token crosses a boundary, its lemma no longer applies to either slice.
          let offset = 0, boundary = 0, boundaryIndex = 0;
          const boundaries = sentences.map(sentence => boundary += sentence.length);
          const aligned = [];
          for (const part of result.tokens) {
            if (!Number.isInteger(part.start) || !Number.isInteger(part.end) || part.start !== offset || part.end <= offset || part.end > text.length || part.surface !== text.slice(part.start, part.end)) throw new Error('Invalid analyzer alignment');
            let start = part.start;
            while (boundaryIndex < boundaries.length && boundaries[boundaryIndex] <= start) boundaryIndex++;
            while (boundaryIndex < boundaries.length && boundaries[boundaryIndex] < part.end) {
              const end = boundaries[boundaryIndex++];
              aligned.push({ start, end, surface: text.slice(start, end), basicForm: null });
              start = end;
            }
            aligned.push({ start, end: part.end, surface: text.slice(start, part.end), basicForm: start === part.start ? part.basicForm : null });
            offset = part.end;
          }
          if (offset !== text.length) throw new Error('Incomplete analyzer output');
          analyzedTokens = aligned;
          analyzerMessage = activeLang === 'cn'
            ? `Jieba segmentation enabled; word boundaries are approximate.${result.traditionalDictionary === false ? ' Extended Traditional Chinese dictionary unavailable; using the embedded dictionary.' : ''}`
            : `${names[activeLang]} morphology enabled; dictionary forms are approximate.`;
        } else analyzerMessage = `${names[activeLang]} analyzer unavailable (${result.reason || 'unknown error'}); using exact browser segments.`;
      } catch (_) { if (!current(version)) return; analyzerMessage = `${names[activeLang]} analyzer unavailable or could not align text; using exact browser segments.`; }
      renderPassage(); resetSentenceOutputs();
      workspace.hidden = false; status.textContent = analyzedTokens ? (analyzerMessage.includes('unavailable') ? analyzerMessage : 'Ready.') : analyzerMessage;
    } catch (_) {
      if (current(version)) status.textContent = 'Could not load or index this dictionary. Check availability and try again.';
    }
  }
  let composing = false;
  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => { composing = false; });
  input.addEventListener('input', invalidate);
  start.addEventListener('click', analyze);
  clear.addEventListener('click', () => { input.value = ''; invalidate(); input.focus(); });
  plain.addEventListener('change', () => { ++speechRequest; if (speech) speech.cancel(); speechOutput = null; for (const controller of translations) controller.abort(); translations.clear(); renderPassage(); });
  passage.addEventListener('click', event => {
    const token = event.target.closest('.r-token'); if (!token || !passage.contains(token)) return;
    showPreview(token, true);
  });
  function documentKey(event) { if (event.key === 'Escape' && selectedToken) { event.preventDefault(); closePreview(pinned); } }
  function outsidePointer(event) { if (selectedToken && !meaningColumn.contains(event.target) && !passage.contains(event.target)) closePreview(false); }
  document.addEventListener('keydown', documentKey);
  document.addEventListener('pointerdown', outsidePointer);
  window.addEventListener('scroll', positionPreview, true);
  window.addEventListener('resize', positionPreview);
  // A page may enter the back/forward cache without the host unmounting us.
  // Stop audio and discard the analysis when the page is hidden by navigation.
  const pageHide = () => invalidate();
  window.addEventListener('pagehide', pageHide);
  function speakSentence(sentenceIndex, output = audioStatus) {
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') { output.textContent = 'Browser speech synthesis is unavailable.'; return; }
    const voice = localVoice;
    if (!voice || voice.localService !== true) { output.textContent = 'No matching local voice is available.'; return; }
    const version = revision, request = ++audioRevision;
    synth.cancel(); const utterance = new SpeechSynthesisUtterance(sentences[sentenceIndex]);
    utterance.lang = locale(); utterance.voice = voice;
    output.textContent = '';
    utterance.onerror = () => { if (current(version) && audioRevision === request) output.textContent = 'Playback stopped or failed.'; };
    try { synth.speak(utterance); } catch (_) { output.textContent = 'Speech playback failed.'; }
  }
  async function compareSentence(sentenceIndex, output, stop) {
    const version = revision, request = ++speechRequest;
    if (speech) speech.cancel();
    speechOutput = { output, stop };
    try {
      if (!speech) {
        const { createSentenceSpeech } = await import('./sentence-speech.js');
        if (!current(version) || request !== speechRequest) return;
        speech = createSentenceSpeech({
          requestConsent: ({ notice, limitation }) => window.confirm(`${notice}\n\n${limitation}`),
          onStatus: event => {
            const target = speechOutput; if (!target || disposed) return;
            target.stop.hidden = !['starting', 'listening', 'stopping'].includes(event.state);
            target.output.textContent = event.state === 'result'
              ? `Heard: ${event.transcript}\n${event.match ? 'Text matches.' : 'Text differs.'} ${event.limitation}`
              : event.message;
          }
        });
      }
      if (current(version) && request === speechRequest) await speech.start(sentences[sentenceIndex], locale());
    } catch (_) { if (current(version) && request === speechRequest) output.textContent = 'Speech recognition is unavailable.'; }
  }
  async function translateCurrentSentence(sentenceIndex, output) {
    const version = revision, controller = new AbortController();
    // A newer translation for the same sentence supersedes its predecessor.
    if (output._translation) output._translation.abort();
    output._translation = controller; translations.add(controller); output.textContent = 'Translating…';
    try {
      const { translateSentence } = await import('./sentence-translation.js');
      const result = await translateSentence(sentences[sentenceIndex], { sourceLanguage: locale(), targetLanguage: 'en', signal: controller.signal });
      if (!current(version) || output._translation !== controller || controller.signal.aborted) return;
      output.textContent = result.status === 'ok' ? `Translation: ${result.text}`
        : result.status === 'download-required' ? 'Translation model is not installed in this browser.'
        : result.status === 'unavailable' ? 'Translation is unavailable in this browser.'
        : 'Translation failed. Please try again.';
    } catch (_) { if (current(version) && !controller.signal.aborted) output.textContent = 'Translation is unavailable in this browser.'; }
    finally { translations.delete(controller); }
  }
  if (synth && typeof synth.addEventListener === 'function') { voiceHandler = updateVoices; synth.addEventListener('voiceschanged', voiceHandler); }
  updateVoices();
  const cleanup = () => {
    if (disposed) return;
    invalidate(); disposed = true;
    document.removeEventListener('keydown', documentKey);
    document.removeEventListener('pointerdown', outsidePointer);
    window.removeEventListener('scroll', positionPreview, true);
    window.removeEventListener('resize', positionPreview);
    window.removeEventListener('pagehide', pageHide);
    if (speech) speech.dispose();
    if (synth && voiceHandler) synth.removeEventListener('voiceschanged', voiceHandler);
    if (root.parentNode === container) root.remove();
    mounted.delete(container);
  };
  mounted.set(container, cleanup);
  return cleanup;
}

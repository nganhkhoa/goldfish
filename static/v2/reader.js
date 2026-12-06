// A deliberately limited, exact-surface reader. No text is persisted by this module.
const mounted = new WeakMap();
const locales = { cn: 'zh-CN', jp: 'ja-JP', ko: 'ko-KR' };
const languageNames = { cn: 'Chinese', jp: 'Japanese', ko: 'Korean' };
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
  let translationRevision = 0;
  let audioRevision = 0;
  const initialLang = api.language();
  let activeLang = Object.prototype.hasOwnProperty.call(locales, initialLang) ? initialLang : 'cn';
  let sentences = [];
  let index = new Map();
  let pinned = false;
  let selectedToken = null;
  let hoverTimer = null;
  let recognition = null;
  let translator = null;
  let voiceHandler = null;
  let lastFocus = null;
  const locale = () => locales[activeLang];
  const current = version => !disposed && revision === version;
  const notify = message => { try { api.notify(message); } catch (_) { /* optional host feedback */ } };
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
  const SpeechRecognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);

  const root = element('section', null, 'v2-reader');
  const style = element('style');
  style.textContent = `.v2-reader{max-width:70rem;margin:auto;line-height:1.5}.v2-reader *{box-sizing:border-box}.v2-reader textarea{width:100%;min-height:10rem;resize:vertical}.v2-reader button,.v2-reader select,.v2-reader textarea{font:inherit}.v2-reader button,.v2-reader select{margin:.15rem}.v2-reader .r-row{display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;margin:.6rem 0}.v2-reader .r-label{display:inline-flex;align-items:center;gap:.3rem}.v2-reader .r-passage{white-space:pre-wrap;overflow-wrap:anywhere;line-height:2;font-size:1.2em;border:1px solid #888;border-radius:.4rem;padding:1rem;min-height:3rem}.v2-reader .r-token{display:inline;padding:0;margin:0;border:0;border-bottom:1px dotted currentColor;border-radius:0;background:transparent;color:inherit;line-height:inherit;cursor:pointer}.v2-reader .r-token:focus-visible,.v2-reader button:focus-visible{outline:2px solid #1b70d1;outline-offset:2px}.v2-reader .r-panel{border:1px solid #888;border-radius:.4rem;padding:.8rem;margin:.7rem 0}.v2-reader .r-muted{font-size:.92em}.v2-reader .r-candidate{border-top:1px solid #aaa;padding:.5rem 0}.v2-reader .r-output{white-space:pre-wrap;overflow-wrap:anywhere}.v2-reader .r-status:empty,.v2-reader [hidden]{display:none}`;
  const heading = element('h2', 'Reading');
  const intro = element('p', 'Paste text to inspect exact dictionary matches. Word boundaries are approximate, not grammatical analysis. Text is not saved by this reader.');
  const langSelect = element('select');
  for (const lang of Object.keys(locales)) {
    const option = element('option', languageNames[lang]); option.value = lang; langSelect.append(option);
  }
  langSelect.value = activeLang;
  const input = element('textarea'); input.placeholder = 'Paste or type a passage'; input.setAttribute('aria-label', 'Passage text');
  const count = element('div', '', 'r-muted');
  const start = button('Analyze text');
  const clear = button('Clear');
  const status = element('p', '', 'r-status'); status.setAttribute('role', 'status');
  const fallbackNote = element('p', typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? 'Browser word segmentation is approximate; inflections and alternative boundaries may not match the dictionary.'
    : 'Intl.Segmenter is unavailable: using a limited character-run fallback, not a language analyzer.', 'r-muted');
  const imageNote = element('p', 'Image OCR is not installed in this reader. Paste or type text instead.', 'r-muted');
  const controls = element('div', null, 'r-row'); controls.append(start, clear);
  const workspace = element('div'); workspace.hidden = true;
  const displayRow = element('div', null, 'r-row');
  const plain = element('input'); plain.type = 'checkbox';
  displayRow.append(labeled('Plain text (easier selection and copying)', plain));
  const passage = element('div', null, 'r-passage'); passage.setAttribute('aria-label', 'Analyzed passage');
  const preview = element('section', null, 'r-panel'); preview.hidden = true; preview.setAttribute('aria-label', 'Dictionary preview');
  const sentenceRow = element('div', null, 'r-row');
  const sentenceSelect = element('select'); sentenceSelect.setAttribute('aria-label', 'Selected sentence');
  sentenceRow.append(labeled('Sentence', sentenceSelect));
  const sentenceText = element('p', '', 'r-output');
  const translate = button('Translate selected sentence');
  const translation = element('p', '', 'r-output'); translation.setAttribute('role', 'status');
  const voiceSelect = element('select'); voiceSelect.setAttribute('aria-label', 'Local browser voice');
  const listen = button('Listen to sentence');
  const stop = button('Stop audio');
  const rate = element('input'); rate.type = 'range'; rate.min = '0.5'; rate.max = '1.5'; rate.step = '0.1'; rate.value = '1'; rate.setAttribute('aria-label', 'Speech rate');
  const audioStatus = element('p', '', 'r-status'); audioStatus.setAttribute('role', 'status');
  const audioRow = element('div', null, 'r-row'); audioRow.append(labeled('Local voice', voiceSelect), labeled('Rate', rate), listen, stop);
  const voiceNote = element('p', 'Browser speech is an approximation and may misread words. Only voices reported as local are offered; browser and OS behavior cannot be independently verified.', 'r-muted');
  const speechPanel = element('section', null, 'r-panel');
  const speechTitle = element('h3', 'Optional speaking practice');
  const speechNote = element('p', 'Browser speech recognition may send microphone audio to a browser-selected cloud provider. Provider, retention, and processing are controlled by your browser, not this app. Consent below before starting; the browser may also ask for microphone permission. This is a rough transcript, not a pronunciation, tone, or fluency score.');
  const consent = element('input'); consent.type = 'checkbox';
  const speechStart = button('Start microphone');
  const speechStop = button('Stop microphone'); speechStop.disabled = true;
  const speechCancel = button('Cancel microphone'); speechCancel.disabled = true;
  const speechStatus = element('p', '', 'r-status'); speechStatus.setAttribute('role', 'status');
  const transcript = element('p', '', 'r-output');
  speechPanel.append(speechTitle, speechNote, labeled('I consent to possible cloud processing of my audio', consent), element('br'), speechStart, speechStop, speechCancel, speechStatus, transcript);
  if (!SpeechRecognition) { speechStart.disabled = true; speechStatus.textContent = 'Speech recognition is unavailable in this browser.'; }
  workspace.append(displayRow, passage, preview, sentenceRow, sentenceText, translate, translation, voiceNote, audioRow, audioStatus, speechPanel);
  root.append(style, heading, intro, labeled('Language', langSelect), input, count, controls, fallbackNote, imageNote, status, workspace);
  container.replaceChildren(root);

  function updateCount() { count.textContent = `${input.value.length} / ${MAX_TEXT} UTF-16 units`; }
  function stopSpeech() {
    const old = recognition; recognition = null;
    if (old) { try { old.abort(); } catch (_) {} }
    speechStop.disabled = true; speechCancel.disabled = true;
    speechStart.disabled = !SpeechRecognition;
  }
  function closePreview(restore) {
    clearTimeout(hoverTimer); ++previewRevision;
    preview.hidden = true; preview.replaceChildren(); pinned = false; selectedToken = null;
    if (restore && lastFocus && lastFocus.isConnected) lastFocus.focus();
    lastFocus = null;
  }
  function invalidate() {
    ++revision; ++translationRevision; ++audioRevision; closePreview(false); stopSpeech();
    if (synth) synth.cancel();
    if (translator) { try { translator.destroy(); } catch (_) {} translator = null; }
    sentences = []; index = new Map(); workspace.hidden = true;
    translation.textContent = ''; transcript.textContent = ''; audioStatus.textContent = '';
    status.textContent = '';
  }
  function resetSentenceOutputs() {
    ++translationRevision; ++audioRevision;
    translation.textContent = ''; transcript.textContent = '';
    stopSpeech(); if (synth) synth.cancel();
    audioStatus.textContent = ''; speechStatus.textContent = SpeechRecognition ? '' : 'Speech recognition is unavailable in this browser.';
    if (translator) { try { translator.destroy(); } catch (_) {} translator = null; }
    sentenceText.textContent = sentences[Number(sentenceSelect.value)] || '';
  }
  function renderPassage() {
    closePreview(false); passage.replaceChildren(); passage.lang = locale();
    if (plain.checked) { passage.textContent = sentences.join(''); return; }
    sentences.forEach((sentence, sentenceIndex) => {
      for (const part of wordParts(sentence, locale())) {
        if (!part.word) { passage.append(document.createTextNode(part.text)); continue; }
        const token = button(part.text); token.className = 'r-token';
        token.dataset.surface = part.text; token.dataset.sentence = String(sentenceIndex);
        token.setAttribute('aria-label', `Inspect ${part.text}`);
        passage.append(token);
      }
    });
  }
  function showPreview(token, pin) {
    if (!token || !passage.contains(token)) return;
    clearTimeout(hoverTimer);
    if (pinned && !pin) return;
    const surface = token.dataset.surface;
    const candidates = index.get(surface) || [];
    ++previewRevision;
    preview.replaceChildren(); preview.hidden = false; pinned = pin; selectedToken = token;
    const title = element('h3', `Exact surface: ${surface}`); preview.append(title);
    if (pin) {
      lastFocus = token;
      const close = button('Close preview'); close.addEventListener('click', () => closePreview(true)); preview.append(close);
    }
    if (!candidates.length) {
      preview.append(element('p', 'No exact dictionary entry found for this segment. It may be inflected, a name, or segmented differently.'));
      return;
    }
    preview.append(element('p', `${candidates.length} exact ${candidates.length === 1 ? 'candidate' : 'candidates'}${candidates.length > 1 ? ' — choose the appropriate entry; context is not resolved.' : ' — an exact match does not establish the meaning in context.'}`));
    if (activeLang === 'jp') preview.append(element('p', 'Japanese alternative forms/readings are flattened in this dictionary and entry IDs may collide; associations and coverage can be incomplete.', 'r-muted'));
    if (candidates.length > MAX_CANDIDATES) preview.append(element('p', `Showing the first ${MAX_CANDIDATES} of ${candidates.length} candidates.`, 'r-muted'));
    for (const entry of candidates.slice(0, MAX_CANDIDATES)) {
      const card = element('div', null, 'r-candidate');
      const written = activeLang === 'cn' ? [entry.simplified, entry.traditional].filter((x, i, a) => typeof x === 'string' && x && a.indexOf(x) === i).join(' / ') : entry.word;
      card.append(element('strong', typeof written === 'string' && written ? written : surface));
      const reading = activeLang === 'cn' ? entry.pinyin : activeLang === 'jp' && surface === entry.word ? entry.furigana : '';
      card.append(element('div', typeof reading === 'string' && reading ? `Dictionary reading: ${reading}` : 'Reading unavailable or not reliably associated with this form.'));
      card.append(element('div', typeof entry.meaning === 'string' && entry.meaning ? entry.meaning : 'Meaning unavailable.'));
      card.append(element('small', `Source: ${activeLang === 'cn' ? 'CC-CEDICT' : activeLang === 'jp' ? 'JMdict' : 'Kengdic'}; dictionary meanings may be flattened.`));
      if (validId(entry.id)) {
        const save = button('Save this entry');
        save.addEventListener('click', async () => {
          const version = revision, pv = previewRevision, lang = activeLang;
          save.disabled = true;
          try {
            await api.save(lang, entry.id);
            if (current(version) && pv === previewRevision) { save.textContent = 'Saved'; notify('Entry saved to notebook.'); }
          } catch (_) {
            if (current(version) && pv === previewRevision) { save.disabled = false; notify('Could not save entry.'); }
          }
        });
        card.append(element('br'), save);
      } else card.append(element('div', 'Cannot save: this entry has no dictionary ID.'));
      preview.append(card);
    }
  }
  function updateVoices() {
    if (!synth) { voiceSelect.replaceChildren(element('option', 'Speech synthesis unavailable')); listen.disabled = true; return; }
    const previous = voiceSelect.value;
    const prefix = locale().split('-')[0].toLowerCase();
    const voices = synth.getVoices().filter(v => v.localService === true && (v.lang || '').toLowerCase().split('-')[0] === prefix);
    voiceSelect.replaceChildren();
    if (!voices.length) { voiceSelect.append(element('option', 'No matching local voice available')); listen.disabled = true; return; }
    voices.forEach((voice, i) => { const option = element('option', `${voice.name} (${voice.lang})`); option.value = String(i); voiceSelect.append(option); });
    if (Number(previous) < voices.length) voiceSelect.value = previous;
    voiceSelect._readerVoices = voices; listen.disabled = false;
  }
  async function analyze() {
    if (composing) { status.textContent = 'Finish text composition before analyzing.'; return; }
    invalidate(); const version = revision; activeLang = langSelect.value;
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
      sentenceSelect.replaceChildren();
      sentences.forEach((sentence, i) => {
        const option = element('option', `${i + 1}: ${sentence.replace(/\s+/gu, ' ').trim().slice(0, 70) || '(whitespace)'}`);
        option.value = String(i); sentenceSelect.append(option);
      });
      sentenceSelect.value = '0'; renderPassage(); resetSentenceOutputs(); updateVoices();
      workspace.hidden = false; status.textContent = `Ready. ${sentences.length} sentence segments; exact matches only.`;
    } catch (_) {
      if (current(version)) status.textContent = 'Could not load or index this dictionary. Check availability and try again.';
    }
  }
  let composing = false;
  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => { composing = false; updateCount(); });
  input.addEventListener('input', () => { invalidate(); updateCount(); });
  langSelect.addEventListener('change', () => { invalidate(); activeLang = langSelect.value; updateVoices(); });
  start.addEventListener('click', analyze);
  clear.addEventListener('click', () => { input.value = ''; invalidate(); updateCount(); input.focus(); });
  plain.addEventListener('change', renderPassage);
  passage.addEventListener('click', event => {
    const token = event.target.closest('.r-token'); if (!token || !passage.contains(token)) return;
    if (sentenceSelect.value !== token.dataset.sentence) { sentenceSelect.value = token.dataset.sentence; resetSentenceOutputs(); }
    showPreview(token, true);
  });
  passage.addEventListener('pointerover', event => {
    if (event.pointerType === 'touch') return;
    const token = event.target.closest('.r-token'); if (!token || !passage.contains(token) || pinned) return;
    clearTimeout(hoverTimer); hoverTimer = setTimeout(() => showPreview(token, false), 300);
  });
  passage.addEventListener('pointerout', event => {
    if (!event.target.closest('.r-token')) return;
    clearTimeout(hoverTimer);
    if (!pinned && !preview.contains(event.relatedTarget)) hoverTimer = setTimeout(() => closePreview(false), 250);
  });
  preview.addEventListener('pointerenter', () => clearTimeout(hoverTimer));
  preview.addEventListener('pointerleave', () => { if (!pinned) hoverTimer = setTimeout(() => closePreview(false), 250); });
  function documentClick(event) { if (pinned && !preview.contains(event.target) && !passage.contains(event.target)) closePreview(false); }
  function documentKey(event) { if (event.key === 'Escape' && !preview.hidden) { event.preventDefault(); closePreview(pinned); } }
  document.addEventListener('click', documentClick); document.addEventListener('keydown', documentKey);
  // A page may enter the back/forward cache without the host unmounting us.
  // Stop microphone/audio and discard the analysis when the page is hidden by navigation.
  const pageHide = () => invalidate();
  window.addEventListener('pagehide', pageHide);
  sentenceSelect.addEventListener('change', () => { ++revision; closePreview(false); resetSentenceOutputs(); });
  translate.addEventListener('click', async () => {
    const version = revision, request = ++translationRevision, sentenceIndex = sentenceSelect.value, sourceLanguage = locale(), text = sentences[Number(sentenceIndex)];
    const translationCurrent = () => current(version) && translationRevision === request && sentenceSelect.value === sentenceIndex;
    if (translator) { try { translator.destroy(); } catch (_) {} translator = null; }
    if (!text) return;
    const TranslatorAPI = typeof globalThis !== 'undefined' ? globalThis.Translator : null;
    if (!TranslatorAPI || typeof TranslatorAPI.availability !== 'function' || typeof TranslatorAPI.create !== 'function') {
      translation.textContent = 'Translation unavailable: this browser does not expose a supported Translator API.'; return;
    }
    translation.textContent = `Checking browser Translator availability for ${languageNames[activeLang]} → English…`;
    try {
      const options = { sourceLanguage, targetLanguage: 'en' };
      const availability = await TranslatorAPI.availability(options);
      if (!translationCurrent()) return;
      if (availability !== 'available') {
        translation.textContent = `Translation unavailable now for this language pair (${String(availability)}). Model downloads are not initiated by this reader.`; return;
      }
      const instance = await TranslatorAPI.create(options);
      if (!translationCurrent()) { if (instance.destroy) instance.destroy(); return; }
      translator = instance;
      try {
        const result = await instance.translate(text);
        if (translationCurrent()) translation.textContent = `Machine translation — browser Translator, ${languageNames[activeLang]} → English (may be inaccurate):\n${result}`;
      } finally {
        if (translator === instance) { translator = null; if (instance.destroy) instance.destroy(); }
      }
    } catch (_) { if (translationCurrent()) translation.textContent = 'Browser translation failed or is unavailable for this language pair.'; }
  });
  listen.addEventListener('click', () => {
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') { audioStatus.textContent = 'Browser speech synthesis is unavailable.'; return; }
    const voice = (voiceSelect._readerVoices || [])[Number(voiceSelect.value)];
    if (!voice || !voice.localService) { audioStatus.textContent = 'No matching local voice is available.'; return; }
    const version = revision, request = ++audioRevision;
    synth.cancel(); const utterance = new SpeechSynthesisUtterance(sentences[Number(sentenceSelect.value)]);
    utterance.lang = locale(); utterance.voice = voice; utterance.rate = Number(rate.value);
    utterance.onstart = () => { if (current(version) && audioRevision === request) audioStatus.textContent = `Playing with ${voice.name}.`; };
    utterance.onend = () => { if (current(version) && audioRevision === request) audioStatus.textContent = 'Playback finished.'; };
    utterance.onerror = () => { if (current(version) && audioRevision === request) audioStatus.textContent = 'Playback stopped or failed.'; };
    try { synth.speak(utterance); } catch (_) { audioStatus.textContent = 'Speech playback failed.'; }
  });
  stop.addEventListener('click', () => { ++audioRevision; if (synth) synth.cancel(); audioStatus.textContent = 'Playback stopped.'; });
  if (synth && typeof synth.addEventListener === 'function') { voiceHandler = updateVoices; synth.addEventListener('voiceschanged', voiceHandler); }
  speechStart.addEventListener('click', () => {
    if (!SpeechRecognition) return;
    if (!consent.checked) { speechStatus.textContent = 'Consent to possible cloud processing before starting the microphone.'; return; }
    stopSpeech(); const version = revision; const sentenceIndex = sentenceSelect.value;
    let instance;
    try { instance = new SpeechRecognition(); } catch (_) { speechStatus.textContent = 'Speech recognition could not be initialized.'; return; }
    recognition = instance;
    instance.lang = locale(); instance.continuous = false; instance.interimResults = true;
    transcript.textContent = ''; speechStatus.textContent = 'Starting microphone…';
    speechStart.disabled = true; speechStop.disabled = false; speechCancel.disabled = false;
    instance.onstart = () => { if (recognition === instance && current(version)) speechStatus.textContent = 'Microphone active; speak the selected sentence.'; };
    instance.onresult = event => {
      if (recognition !== instance || !current(version) || sentenceSelect.value !== sentenceIndex) return;
      let value = ''; for (let i = 0; i < event.results.length; i++) value += event.results[i][0].transcript;
      transcript.textContent = `Target: ${sentences[Number(sentenceIndex)]}\nRecognized (rough transcript): ${value}`;
    };
    instance.onerror = event => { if (recognition === instance && current(version)) speechStatus.textContent = `Recognition error: ${event.error || 'unknown'}.`; };
    instance.onend = () => { if (recognition === instance) { recognition = null; speechStart.disabled = false; speechStop.disabled = true; speechCancel.disabled = true; if (current(version) && !speechStatus.textContent.startsWith('Recognition error')) speechStatus.textContent = 'Microphone stopped.'; } };
    try { instance.start(); } catch (_) { stopSpeech(); speechStatus.textContent = 'Could not start the microphone.'; }
  });
  speechStop.addEventListener('click', () => { if (recognition) { try { recognition.stop(); speechStatus.textContent = 'Stopping microphone…'; } catch (_) { stopSpeech(); speechStatus.textContent = 'Microphone stopped.'; } } });
  speechCancel.addEventListener('click', () => { stopSpeech(); transcript.textContent = ''; speechStatus.textContent = 'Microphone cancelled; transcript cleared.'; });
  consent.addEventListener('change', () => { if (!consent.checked && recognition) { stopSpeech(); transcript.textContent = ''; speechStatus.textContent = 'Microphone cancelled after consent was withdrawn.'; } });
  updateCount(); updateVoices();
  const cleanup = () => {
    if (disposed) return;
    invalidate(); disposed = true;
    document.removeEventListener('click', documentClick); document.removeEventListener('keydown', documentKey);
    window.removeEventListener('pagehide', pageHide);
    if (synth && voiceHandler) synth.removeEventListener('voiceschanged', voiceHandler);
    if (root.parentNode === container) root.remove();
    mounted.delete(container);
  };
  mounted.set(container, cleanup);
  return cleanup;
}

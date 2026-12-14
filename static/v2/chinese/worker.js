import init, { cut, with_dict } from './jieba_rs_wasm.js';

let tokenizerPromise;
function getTokenizer() {
  if (!tokenizerPromise) {
    tokenizerPromise = (async () => {
      await init(); // The wasm and optional dictionary are resolved beside this worker.
      // If the larger Traditional dictionary cannot be fetched, the embedded
      // default Simplified dictionary still provides usable segmentation.
      let dictionary;
      try {
        const response = await fetch(new URL('./dict.txt', import.meta.url));
        if (response.ok) dictionary = await response.text();
      } catch (_) { /* use the embedded dictionary */ }
      // An invalid dictionary can partially mutate jieba; fail and restart.
      if (dictionary !== undefined) {
        if (!dictionary.trim()) throw new Error('Empty dictionary');
        with_dict(dictionary);
      }
      return { tokenize: cut, traditionalDictionary: dictionary !== undefined };
    })();
  }
  return tokenizerPromise;
}

// The Rust/WASM string conversion replaces lone UTF-16 surrogates. Split them
// out before conversion, then align every returned surface against the source.
function segment(text, tokenize) {
  const tokens = [];
  let offset = 0;
  function add(end) {
    if (end <= offset || end > text.length) throw new Error('Invalid token');
    const start = offset;
    offset = end;
    tokens.push({ start, end, surface: text.slice(start, end), basicForm: null });
  }
  function analyzeSpan(end) {
    if (end === offset) return;
    const spanEnd = end;
    for (const surface of tokenize(text.slice(offset, spanEnd), true)) {
      if (typeof surface !== 'string' || !surface || !text.startsWith(surface, offset) || offset + surface.length > spanEnd) {
        throw new Error('Token alignment failed');
      }
      add(offset + surface.length);
    }
    if (offset !== spanEnd) throw new Error('Token alignment failed');
  }
  let i = 0;
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < text.length && text.charCodeAt(i + 1) >= 0xDC00 && text.charCodeAt(i + 1) <= 0xDFFF) {
      i += 2;
    } else if (c >= 0xD800 && c <= 0xDFFF) {
      analyzeSpan(i);
      add(i + 1);
      i++;
    } else {
      i++;
    }
  }
  analyzeSpan(text.length);
  return tokens;
}

self.onmessage = async event => {
  const { id, text } = event.data || {};
  let analyzer;
  try { analyzer = await getTokenizer(); }
  catch (_) {
    self.postMessage({ id, reset: true, result: { available: false, reason: 'Chinese analyzer could not be loaded.' } });
    return;
  }
  try {
    self.postMessage({ id, result: { available: true, tokens: segment(text, analyzer.tokenize), traditionalDictionary: analyzer.traditionalDictionary } });
  } catch (_) {
    self.postMessage({ id, result: { available: false, reason: 'Chinese text could not be analyzed safely.' } });
  }
};

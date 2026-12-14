/* Classic worker: the pinned browser bundle and dictionary are same-origin. */
let tokenizerPromise;

function getTokenizer() {
  if (!tokenizerPromise) {
    tokenizerPromise = new Promise((resolve, reject) => {
      try {
        importScripts('./kuromoji/kuromoji.js');
        // XHR paths are relative to this worker script, not the document URL.
        self.kuromoji.builder({ dicPath: './kuromoji/dict' }).build((error, tokenizer) => {
          if (error || !tokenizer) reject(new Error('Dictionary load failed'));
          else resolve(tokenizer);
        });
      } catch (error) {
        reject(error);
      }
    });
  }
  return tokenizerPromise;
}

// Kuromoji's reported word_position is code-point based and can be incorrect
// across sentences. Align exact surfaces sequentially instead, in UTF-16. If
// it ever drops or changes text, fail rather than inventing source offsets.
function align(text, raw) {
  let offset = 0;
  const tokens = [];
  for (const token of raw) {
    const surface = token.surface_form;
    if (typeof surface !== 'string' || !surface || !text.startsWith(surface, offset)) {
      throw new Error('Token alignment failed');
    }
    const start = offset;
    offset += surface.length;
    const basicForm = typeof token.basic_form === 'string' && token.basic_form && token.basic_form !== '*'
      ? token.basic_form : null;
    tokens.push({ start, end: offset, surface: text.slice(start, offset), basicForm });
  }
  if (offset !== text.length) throw new Error('Token alignment failed');
  return tokens;
}

self.onmessage = async event => {
  const { id, text } = event.data || {};
  let tokenizer;
  try {
    tokenizer = await getTokenizer();
  } catch (_) {
    self.postMessage({ id, reset: true, result: { available: false, reason: 'Japanese dictionary could not be loaded.' } });
    return;
  }
  try {
    const tokens = align(text, tokenizer.tokenize(text));
    self.postMessage({ id, result: { available: true, tokens } });
  } catch (_) {
    self.postMessage({ id, result: { available: false, reason: 'Japanese text could not be analyzed safely.' } });
  }
};

// Local Korean analysis. Input is sent only to a same-origin worker and is
// never persisted or sent to an external analysis service.
const TIMEOUT_MS = 120000;
let worker = null;
let nextId = 0;
const pending = new Map();

function unavailable(reason) { return { available: false, reason }; }

function stopWorker(reason) {
  if (worker) worker.terminate();
  worker = null;
  for (const { resolve, timer } of pending.values()) {
    clearTimeout(timer);
    resolve(unavailable(reason));
  }
  pending.clear();
}

/**
 * Analyze Korean. Resolves to {available:true, tokens:[{start,end,surface,
 * basicForm}]} or {available:false,reason}. Offsets are UTF-16, end-exclusive;
 * surfaces partition the exact input, including whitespace and punctuation.
 * basicForm is a best-effort dictionary candidate, or null. Contracted or
 * overlapping morphemes may share a single source token. Invalid input throws
 * TypeError. Disposing/loading failures may be retried by calling again.
 */
export async function analyzeKorean(text) {
  if (typeof text !== 'string') throw new TypeError('Expected text to be a string');
  if (!text) return { available: true, tokens: [] };
  if (typeof Worker === 'undefined') return unavailable('Web Workers are unavailable.');
  if (!worker) {
    try {
      const instance = new Worker(new URL('./korean/worker.js', import.meta.url), { type: 'module' });
      worker = instance;
      instance.onmessage = event => {
        if (worker !== instance) return;
        const message = event.data;
        const request = message && pending.get(message.id);
        if (!request) return;
        clearTimeout(request.timer);
        pending.delete(message.id);
        request.resolve(message.result);
        if (message.reset) stopWorker('Korean analyzer is unavailable.');
      };
      instance.onerror = () => {
        if (worker === instance) stopWorker('Korean analyzer could not be loaded.');
      };
      instance.onmessageerror = () => {
        if (worker === instance) stopWorker('Korean analyzer communication failed.');
      };
    } catch (_) {
      worker = null;
      return unavailable('Korean analyzer could not be started.');
    }
  }
  return new Promise(resolve => {
    const id = ++nextId;
    const timer = setTimeout(() => stopWorker('Korean analyzer timed out.'), TIMEOUT_MS);
    pending.set(id, { resolve, timer });
    try { worker.postMessage({ id, text }); }
    catch (_) { stopWorker('Korean analyzer communication failed.'); }
  });
}

/** Release the worker and settle in-flight requests; the next call retries. */
export function disposeKoreanAnalyzer() {
  stopWorker('Korean analyzer was stopped.');
}

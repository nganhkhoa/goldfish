// Japanese morphological analysis runs locally, on demand, in a shared worker.
// The input is never persisted or sent to a remote analysis service.
const TIMEOUT_MS = 120000;
let worker = null;
let nextId = 0;
const pending = new Map();

function unavailable(reason) {
  return { available: false, reason };
}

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
 * Analyze a Japanese string without modifying it.
 *
 * Returns { available: true, tokens: [{ start, end, surface, basicForm }] }
 * or { available: false, reason }. Offsets are zero-based UTF-16 code units,
 * end-exclusive; surfaces cover the entire input in order (including spaces
 * and punctuation). basicForm is null when the analyzer has no basic form.
 * Analyzer boundaries and lemmas are approximate. Never treats input as HTML.
 * Invalid (non-string) arguments reject with TypeError.
 */
export async function analyzeJapanese(text) {
  if (typeof text !== 'string') throw new TypeError('Expected text to be a string');
  if (!text) return { available: true, tokens: [] };
  if (typeof Worker === 'undefined') return unavailable('Web Workers are unavailable.');

  if (!worker) {
    try {
      const instance = new Worker(new URL('./morphology-worker.js', import.meta.url));
      worker = instance;
      instance.onmessage = event => {
        if (worker !== instance) return;
        const message = event.data;
        const request = message && pending.get(message.id);
        if (!request) return;
        clearTimeout(request.timer);
        pending.delete(message.id);
        request.resolve(message.result);
        // A failed load may be transient. Restart on the next request.
        if (message.reset) stopWorker('Japanese analyzer is unavailable.');
      };
      instance.onerror = () => {
        if (worker === instance) stopWorker('Japanese analyzer could not be loaded.');
      };
      instance.onmessageerror = () => {
        if (worker === instance) stopWorker('Japanese analyzer communication failed.');
      };
    } catch (_) {
      worker = null;
      return unavailable('Japanese analyzer could not be started.');
    }
  }

  return new Promise(resolve => {
    const id = ++nextId;
    const timer = setTimeout(() => stopWorker('Japanese analyzer timed out.'), TIMEOUT_MS);
    pending.set(id, { resolve, timer });
    try {
      worker.postMessage({ id, text });
    } catch (_) {
      stopWorker('Japanese analyzer communication failed.');
    }
  });
}

/** Release the worker and settle any in-flight requests. A later call retries. */
export function disposeJapaneseAnalyzer() {
  stopWorker('Japanese analyzer was stopped.');
}

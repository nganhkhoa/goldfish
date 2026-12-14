// Local, on-demand Chinese word segmentation. Text never leaves the browser.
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
 * Segment text into exact source slices with UTF-16 offsets and an exclusive end.
 * Returns {available:true,tokens:[{start,end,surface,basicForm}]} or
 * {available:false,reason}. basicForm is null: jieba does not provide lemmas.
 * Boundaries are estimates, not a morphological or dictionary guarantee.
 * Non-string inputs reject with TypeError. Empty strings need no worker.
 */
export async function analyzeChinese(text) {
  if (typeof text !== 'string') throw new TypeError('Expected text to be a string');
  if (!text) return { available: true, tokens: [] };
  if (typeof Worker === 'undefined') return unavailable('Web Workers are unavailable.');

  if (!worker) {
    try {
      const instance = new Worker(new URL('./chinese/worker.js', import.meta.url), { type: 'module' });
      worker = instance;
      instance.onmessage = event => {
        if (worker !== instance) return;
        const message = event.data;
        const request = message && pending.get(message.id);
        if (!request) return;
        clearTimeout(request.timer);
        pending.delete(message.id);
        request.resolve(message.result);
        if (message.reset) stopWorker('Chinese analyzer is unavailable.');
      };
      instance.onerror = () => {
        if (worker === instance) stopWorker('Chinese analyzer could not be loaded.');
      };
      instance.onmessageerror = () => {
        if (worker === instance) stopWorker('Chinese analyzer communication failed.');
      };
    } catch (_) {
      worker = null;
      return unavailable('Chinese analyzer could not be started.');
    }
  }

  return new Promise(resolve => {
    const id = ++nextId;
    const timer = setTimeout(() => stopWorker('Chinese analyzer timed out.'), TIMEOUT_MS);
    pending.set(id, { resolve, timer });
    try { worker.postMessage({ id, text }); }
    catch (_) { stopWorker('Chinese analyzer communication failed.'); }
  });
}

/** Terminate the shared worker and settle pending calls; a later call retries. */
export function disposeChineseAnalyzer() {
  stopWorker('Chinese analyzer was stopped.');
}

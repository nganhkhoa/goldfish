// On-device sentence translation using the modern browser Translator API.
// This module does not store text, mutate UI state, or make network requests.

/**
 * Translate with an already-available browser model.
 *
 * translateSentence(text, {sourceLanguage, targetLanguage, signal?}) returns:
 *   {status: 'ok', text: string}
 *   {status: 'unavailable' | 'download-required' | 'cancelled' | 'error'}
 * Language codes are BCP 47 tags understood by the browser. Invalid arguments
 * reject with TypeError. Other failures return a status without exposing errors
 * that might contain passage text. No language detection is performed.
 *
 * Each call owns and destroys its translator; results may complete out of order.
 * Callers must use their own request identity or AbortSignal before applying a
 * result to UI state. Cancellation suppresses a late result even when the
 * browser cannot interrupt an operation.
 *
 * Only create after availability reports "available". If the browser signals a
 * model download during creation, abort immediately and do not translate. The
 * API has no atomic "create only if already installed" option, so a model could
 * disappear between the availability check and create; a browser could start a
 * download before emitting progress. This is a best-effort guard, not a strict
 * guarantee that the browser itself will never initiate a model download.
 */
export async function translateSentence(text, { sourceLanguage, targetLanguage, signal } = {}) {
  if (typeof text !== 'string' || typeof sourceLanguage !== 'string' || !sourceLanguage.trim() ||
      typeof targetLanguage !== 'string' || !targetLanguage.trim()) {
    throw new TypeError('Expected text and non-empty sourceLanguage and targetLanguage strings');
  }
  if (signal != null && (typeof signal.aborted !== 'boolean' ||
      typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
    throw new TypeError('Expected an AbortSignal');
  }
  if (signal?.aborted) return { status: 'cancelled' };

  const api = globalThis.Translator;
  if (!api || typeof api.availability !== 'function' || typeof api.create !== 'function' ||
      typeof AbortController !== 'function') return { status: 'unavailable' };

  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  // Handle an abort between the first check and listener registration.
  if (signal?.aborted) cancel();
  let translator;
  let downloading = false;
  try {
    if (controller.signal.aborted) return { status: 'cancelled' };
    const languages = { sourceLanguage, targetLanguage };
    const availability = await api.availability(languages);
    if (controller.signal.aborted) return { status: 'cancelled' };
    if (availability === 'downloadable' || availability === 'downloading') return { status: 'download-required' };
    if (availability !== 'available') return { status: 'unavailable' };

    translator = await api.create({
      ...languages,
      signal: controller.signal,
      monitor(monitor) {
        monitor.addEventListener('downloadprogress', () => {
          downloading = true;
          controller.abort();
        });
      }
    });
    if (downloading) return { status: 'download-required' };
    if (controller.signal.aborted) return { status: 'cancelled' };
    if (!translator || typeof translator.translate !== 'function') return { status: 'error' };
    const result = await translator.translate(text, { signal: controller.signal });
    if (downloading) return { status: 'download-required' };
    if (controller.signal.aborted) return { status: 'cancelled' };
    if (typeof result !== 'string') return { status: 'error' };
    return { status: 'ok', text: result };
  } catch (_) {
    if (signal?.aborted) return { status: 'cancelled' };
    if (downloading) return { status: 'download-required' };
    return { status: 'error' };
  } finally {
    signal?.removeEventListener('abort', cancel);
    try { translator?.destroy?.(); } catch (_) { /* best-effort cleanup */ }
  }
}

// Browser speech recognition is optional and is never started automatically.
const PRIVACY_NOTICE = 'Browser speech recognition may send your voice to a remote service for processing. Only continue if you consent to microphone use and this possible transmission.';
const LIMITATION = 'This compares the recognized text with the sentence, not pronunciation. Recognition can make mistakes.';

// Keep letters, marks, numbers and symbols (including emoji); ignore Unicode
// punctuation and spacing. NFKC handles compatibility forms such as fullwidth
// Latin characters. We intentionally do not equate different writing systems,
// accents, traditional/simplified characters, or translations.
function normalize(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, '');
}

/**
 * Create an optional, single-attempt-at-a-time sentence transcript comparison.
 *
 * createSentenceSpeech({ onStatus, requestConsent, SpeechRecognition, page })
 * - onStatus({ state, message, ...details }) receives status changes. States:
 *   consent-required, starting, listening, stopping, result, no-result, error,
 *   unavailable, cancelled. For result, details are { transcript, expected,
 *   normalizedTranscript, normalizedExpected, match, limitation }. `match`
 *   is exact equality after the normalization described above, not a score or
 *   pronunciation assessment. Transcripts are not persisted by this module.
 * - requestConsent({ notice, limitation }) is an optional UI callback returning
 *   true only after explicit user agreement (boolean or Promise<boolean>).
 *   The UI must show the complete notice before asking for agreement. Rejection,
 *   dismissal, failure, or any value other than true means no microphone use.
 * - SpeechRecognition and page are optional injectable browser dependencies;
 *   by default the browser's SpeechRecognition/webkitSpeechRecognition and
 *   window are used. pagehide cancels any active or pending attempt.
 *
 * start(text, locale, options?) returns Promise<boolean>: true if recognition
 * start() was invoked successfully, false otherwise. Call only from an explicit
 * user action. As an alternative to requestConsent, pass { consent: true } only
 * after your UI has shown the notice and obtained explicit agreement for THIS
 * attempt. The notice is exposed as `privacyNotice` on the returned object.
 * Each start supersedes and cancels the previous attempt. stop() asks an active
 * recognizer to finish and report any final transcript; it cancels a pending
 * consent request. cancel() aborts and discards the current attempt. dispose()
 * cancels, removes the pagehide listener, and permanently disables the instance.
 * Browser permissions still apply; consent here does not grant browser permission.
 */
export function createSentenceSpeech({ onStatus = () => {}, requestConsent, SpeechRecognition, page } = {}) {
  const browser = page === undefined ? (typeof window === 'undefined' ? null : window) : page;
  const Recognition = SpeechRecognition === undefined
    ? browser?.SpeechRecognition || browser?.webkitSpeechRecognition : SpeechRecognition;
  let active = null;
  let disposed = false;

  function emit(state, message, details = {}) {
    if (disposed) return;
    try { onStatus({ state, message, ...details }); } catch (_) { /* host UI errors must not leak the microphone */ }
  }
  function current(attempt) { return !disposed && active === attempt; }
  function detach(recognition) {
    if (!recognition) return;
    recognition.onstart = recognition.onresult = recognition.onerror = recognition.onend = null;
  }
  function abandon(attempt) {
    if (!attempt) return;
    if (active === attempt) active = null;
    const recognition = attempt.recognition;
    detach(recognition);
    if (recognition) { try { recognition.abort(); } catch (_) { /* already ended */ } }
  }
  function cancel() {
    if (!active) return;
    abandon(active);
    emit('cancelled', 'Voice comparison cancelled.');
  }
  function onPageHide() { cancel(); }
  browser?.addEventListener?.('pagehide', onPageHide);

  async function start(text, locale, options = {}) {
    if (disposed) return false;
    // Invalidate old consent continuations and events before doing anything else.
    abandon(active);
    const attempt = { recognition: null, transcript: '', stopping: false };
    active = attempt;
    if (typeof text !== 'string' || !normalize(text)) {
      active = null;
      emit('error', 'Enter a sentence containing comparable text.');
      return false;
    }
    if (typeof locale !== 'string' || !locale.trim()) {
      active = null;
      emit('error', 'A speech recognition locale is required.');
      return false;
    }
    if (typeof Recognition !== 'function') {
      active = null;
      emit('unavailable', 'Speech recognition is not available in this browser.');
      return false;
    }
    if (options?.consent !== true) {
      emit('consent-required', PRIVACY_NOTICE, { notice: PRIVACY_NOTICE, limitation: LIMITATION });
      if (!current(attempt)) return false;
      let approved = false;
      if (typeof requestConsent === 'function') {
        try { approved = (await requestConsent({ notice: PRIVACY_NOTICE, limitation: LIMITATION })) === true; }
        catch (_) { /* denied or dismissed */ }
      }
      if (!current(attempt)) return false;
      if (!approved) {
        active = null;
        emit('cancelled', 'Voice comparison was not started because consent was not given.');
        return false;
      }
    }
    if (!current(attempt)) return false;
    let recognition;
    try {
      recognition = new Recognition();
      attempt.recognition = recognition;
      recognition.lang = locale;
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onstart = () => {
        if (current(attempt) && !attempt.stopping) emit('listening', 'Listening for the sentence.');
      };
      recognition.onresult = event => {
        if (!current(attempt)) return;
        // The results list is the complete current session, not just new items.
        // Only final results are suitable for comparison; ignore interim results.
        const final = [];
        for (let i = 0; i < (event.results?.length || 0); i++) {
          const result = event.results[i];
          if (result?.isFinal && typeof result[0]?.transcript === 'string') final.push(result[0].transcript);
        }
        attempt.transcript = final.join(' ');
      };
      recognition.onerror = event => {
        if (!current(attempt)) return;
        const code = typeof event?.error === 'string' ? event.error : 'unknown';
        abandon(attempt);
        emit('error', 'Speech recognition failed. Check microphone permission and try again.', { code });
      };
      recognition.onend = () => {
        if (!current(attempt)) return;
        active = null;
        detach(recognition);
        const transcript = attempt.transcript;
        const normalizedTranscript = normalize(transcript);
        if (!normalizedTranscript) {
          emit('no-result', 'No final speech transcript was recognized.');
          return;
        }
        const normalizedExpected = normalize(text);
        emit('result', LIMITATION, { transcript, expected: text, normalizedTranscript, normalizedExpected,
          match: normalizedTranscript === normalizedExpected, limitation: LIMITATION });
      };
      emit('starting', 'Starting speech recognition.');
      if (!current(attempt)) return false;
      recognition.start();
      return true;
    } catch (_) {
      if (current(attempt)) {
        abandon(attempt);
        emit('error', 'Could not start speech recognition. Check microphone permission and try again.', { code: 'start-failed' });
      }
      return false;
    }
  }
  function stop() {
    const attempt = active;
    if (!attempt) return;
    if (!attempt.recognition) { cancel(); return; }
    if (attempt.stopping) return;
    attempt.stopping = true;
    emit('stopping', 'Finishing speech recognition.');
    if (!current(attempt)) return;
    try { attempt.recognition.stop(); }
    catch (_) {
      abandon(attempt);
      emit('error', 'Could not stop speech recognition cleanly.', { code: 'stop-failed' });
    }
  }
  function dispose() {
    if (disposed) return;
    abandon(active);
    disposed = true;
    browser?.removeEventListener?.('pagehide', onPageHide);
  }
  return { start, stop, cancel, dispose, privacyNotice: PRIVACY_NOTICE, limitation: LIMITATION };
}

// Module worker. All code, WASM, and model assets are loaded from this origin.
import { Garu } from './dist/browser.js';
import { alignKorean } from './align.js';

let analyzerPromise;
function getAnalyzer() {
  if (!analyzerPromise) analyzerPromise = Garu.load();
  return analyzerPromise;
}

self.onmessage = async event => {
  const { id, text } = event.data || {};
  let analyzer;
  try {
    analyzer = await getAnalyzer();
  } catch (_) {
    self.postMessage({ id, reset: true, result: { available: false, reason: 'Korean analyzer assets could not be loaded.' } });
    return;
  }
  try {
    const tokens = alignKorean(text, analyzer.analyze(text).tokens);
    self.postMessage({ id, result: { available: true, tokens } });
  } catch (_) {
    self.postMessage({ id, result: { available: false, reason: 'Korean text could not be analyzed safely.' } });
  }
};

# Korean morphology adapter

`../korean-morphology.js` exports `analyzeKorean(text)` and
`disposeKoreanAnalyzer()`. Analysis is lazy, local, asynchronous and runs in a
shared module worker. It fetches only the same-origin Garu assets below, not an
analysis service. Hosting must serve JavaScript modules and WASM (preferably
`application/wasm`), and permit same-origin module workers, fetch, and WASM
under its Content Security Policy. It works offline once these assets are
available locally/cached; it does not itself install a service worker/cache.

```js
import { analyzeKorean } from './korean-morphology.js';
const result = await analyzeKorean('학교에서 밥을 먹었어요.');
if (result.available) {
  // {start, end, surface, basicForm}; otherwise use ordinary reader behavior.
  console.log(result.tokens);
}
```

Offsets are zero-based, UTF-16, end-exclusive; the nonempty `surface` values
are consecutive, exact slices covering the entire input, including spaces and
punctuation. `basicForm` is a single approximate dictionary-lookup candidate
or `null`. Nouns retain Garu's form; predicate stems and derived noun+하다/되다
receive `다`, e.g. `먹다`, `아프다`, `공부하다`. Lookups should also try the
original surface; analyses and reconstructed candidates are not guaranteed to
exist in any particular dictionary. In particular, some conjugations,
ambiguities, particles, compounds, unknown words, NFD text and irregular forms
may be incorrectly analyzed, over-merged or have no useful candidate.

Garu supplies Unicode-code-point offsets shared by all morphemes in a spacing
unit, not reliable separate morphological offsets. The adapter converts them
to UTF-16 and groups predicate stems with their grammatical endings into
selectable source slices (for example, 녹지 → 녹다). It aligns groups from
the left and right and retains independent particles when possible. Unmatched
overlaps remain one exact source slice and receive a lemma only when there is
one unambiguous lexical candidate; a non-overlapping partition cannot expose
every overlapping lemma. Skipped text becomes a token with null form.
Unsafe/inconsistent analyzer offsets return unavailable instead of inventing
positions. Empty input yields an empty result without loading the analyzer.
Non-string input rejects with TypeError. Worker, asset, timeout or analysis
failure yields `{available:false, reason}`; loading failures reset the worker
and a subsequent request retries. `disposeKoreanAnalyzer()` terminates it and
settles in-flight requests.

## Vendor information and attribution

Pinned npm package [garu-ko 0.15.4](https://www.npmjs.com/package/garu-ko/v/0.15.4),
source <https://github.com/ongjin/garu>. Unmodified runtime files are in
`dist/`, `pkg/` and `models/base.gmdl`. Garu engine and package code: Copyright
2026 Yongjin Cho, Apache-2.0; see `LICENSE` and `NOTICE`. The model includes
third-party dictionary data including CC BY-SA 2.0 KR material, with attribution,
modification notices, per-entry provenance, and license texts in `models/`.
The share-alike terms may apply to adaptations of that data; see
`models/NOTICE.md` and `models/licenses/`. `align.js`, `worker.js`, the tests,
and this README are project adapter files, not upstream Garu files.

## Verification

`node --test static/v2/korean/test.mjs` runs the real browser-targeted Garu
WASM/model and worker handler with Node shims. Optionally,
`node static/v2/korean/browser-test.mjs` tests a real HTTP-served Chromium
module worker; it requires local `playwright-core` and Chromium. The browser
test includes concurrency, surrogate pairs, decomposed Hangul, dictionary
forms, blocked asset fallback, and retry.

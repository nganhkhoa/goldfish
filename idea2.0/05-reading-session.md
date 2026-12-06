# 5. Reading sessions — text, pictures, listening and speaking

**Status:** research and product/architecture proposal, not implemented. Research snapshot: 6 December 2026. The core is a local-first reader for Chinese, Japanese and Korean, running entirely as a web application in a normal browser tab. No native application, browser extension, desktop wrapper or mandatory Goldfish backend is assumed. Optional third-party browser-accessible services require explicit user consent. Paste text, preserve the author's original lines, inspect words without leaving the passage, and optionally listen, translate, practice speaking, or save useful vocabulary. A dictionary alone is not a complete language analyzer; the plan below treats tokenization, lookup and uncertain interpretations as distinct problems.

## 1. The experience

### Start a session

The Reading home offers **Paste text**, **Image**, and (later) **Web article** (best-effort browser-only import), plus recent local sessions if the user chooses to keep them. Choose the text's language explicitly: 中文 Chinese, 日本語 Japanese, 한국어 Korean. Inherit the current app language as a visible default, but let the reader override it. Text input accepts paragraph breaks and punctuation. Show a character limit and processing estimate before analyzing; allow the user to edit and retry. An optional session title defaults to something innocuous, not a full sensitive passage.

Image flow: select or capture an image → crop/rotate and choose language and horizontal/vertical writing where supported → local OCR → **editable text preview** → start reading. Keep the original image out of persistent storage unless the user explicitly saves it. OCR errors, especially furigana, small text and vertical Japanese, must be visible and fixable. Ask before downloading language models and indicate download size, network and offline readiness.

### Reader view

```text
← Reading       日本語 Japanese · My passage             [Listen ▾] [⋯]

[Paste/edit text]    Text size [A− A+]   Reading aids [Show ▾]

Sentence 1                                      [▶ Listen] [Translate]
私は日本語を勉強しています。
  ── ───── ── ─────────

Sentence 2                                      [▶ Listen] [Translate]
毎日、新しい言葉を覚えます。
────  ───── ── ─────

──────────────────────────────────────────────────────────────────
Selected: 勉強                                       [Close ×]
勉強   べんきょう
study; learning
[View dictionary entry]  [☆ Save to notebook]  [Start learning]
```

Illustrative content only; the exact word boundaries and lookup choices must be produced by the actual analyzer. Original line breaks and punctuation remain intact. Wrap naturally on small screens without splitting semantic focus order. Render sentence controls at a sensible sentence/paragraph boundary, not as a control on every visually wrapped line. Visually distinguish actionable words with a subtle underline, without obscuring punctuation; keep spaces as in the source. Where no confident dictionary match exists, still allow the user to select the span and search it, with “No exact entry” instead of a fabricated meaning.

Hovering a word can open a **short preview** after a short delay on devices with hover. Clicking/tapping or keyboard activation opens a pinned popover on desktop and a bottom sheet on mobile. It stays open when the pointer moves into it; Escape, close and outside click dismiss it, restoring focus. The preview shows the selected surface form, a source-backed reading, 1–2 concise senses and, when useful, the dictionary form and grammatical note (e.g. inflected form → lemma). Give a choice if several entries or readings are plausible: do not quietly claim an ambiguous analysis is certain. Show the source/attribution in the detail view. Save uses a **real selected dictionary ID**, confirms success and offers a separate Start learning action; do not save a guessed surface token as an ID. If unavailable, offer search or an explicit user-created note later, not a broken Save button.

Keyboard users navigate actionable tokens with a manageable focus model (e.g. one entry point per sentence and arrow keys between tokens, with clear instructions), not necessarily hundreds of Tab stops. Preserve text selection and copy, provide a plain-text mode, visible focus, screen-reader names, readable underline contrast, zoom/reflow and non-color-only state. Set correct `lang` and language-specific typography. Don't announce every hover automatically. The preview is a non-modal popup for hover and an accessible focus-managed dialog when pinned; test exact ARIA behavior rather than relying only on a mockup.

### Sentence translation, listening and speech practice

- **Translate** acts on only the chosen sentence and opens a line immediately below it. It is off by default, labeled “Machine translation,” with source and provider/model, language pair, and a notice that it can be inaccurate. The user can hide, retry or edit a saved note without changing the source text. Translation never silently leaves the device; see §5.
- **Listen** plays the chosen sentence, with a separate passage play action. Show language/voice, play/pause/stop and a sensible rate control. Text highlighting may be offered only when timing events actually work. Highlight the current sentence as the minimum; do not promise synchronized per-word playback. TTS is not a dictionary pronunciation reference or a grading authority.
- **Speak** opens an optional practice panel: listen → read aloud → stop → see the recognized text against the target. Explain beforehand whether audio is processed locally or sent to a speech provider, and request microphone permission only on action. Transcript matching is a **rough reading check, not a pronunciation score**. Show missing/different words with a replay/retry and manual self-assessment; don't claim it can reliably judge tones, pitch accent or fluency.

## 2. What exists today

`src/Pages/Goldfish/Reader.elm` is a prototype linked from the main layout. It initializes with a Korean example, splits on ASCII periods and whitespace, loses punctuation, has placeholder meanings and translation, and uses a no-op save. The sentence spans are not wired to real word lookups; the Japanese-shaped conjugation demo is not language-aware. There is no reader persistence or actual speech/OCR. Replace or clearly label these behaviors rather than presenting them as working features.

The dictionaries exist locally in IndexedDB (`src/js/db.js`), with CEDICT, JMdict and Kengdic data generated by `scripts/build_dictionary.py`. The current generic search loads the entire store, filters substring matches and sorts each query; it is not suitable as a separate per-word lookup for a whole passage. Entries have flattened meanings, Japanese readings/alternatives are incomplete for morphological alignment, Korean generated records do not have pronunciation, and Japanese surface-form IDs can collide. A functioning reader needs a batch lookup/index and accurate dictionary IDs, not repeated calls to the existing search port. Existing notebook sync does not cover reader sessions.

## 3. Analysis pipeline

### Preserve text first

Keep the exact input string and original newlines/punctuation; analysis annotations refer to immutable positions in that string. Define offsets in **UTF-16 code units**, matching JavaScript string slicing and DOM Range; document that they are not user-perceived graphemes, and prevent spans from splitting surrogate pairs or grapheme clusters. Store the exact text revision/hash along with offsets; if edited, invalidate and recompute annotations instead of applying stale offsets. For display, preserve line breaks, whitespace and original characters; use a separate normalized lookup key and never rewrite the source.

```text
input → language-specific sentence/paragraph segmentation
      → language-specific word/morpheme analysis + alternatives
      → batch dictionary lookup / lemma resolution
      → token annotations with original ranges
      → sentence-by-sentence interactive display
```

Sentence boundaries need to handle `。！？`, quotes, abbreviations, newline-only text and mixed punctuation. A sentence can cross an original newline and multiple sentences can occur on one line: store both sentence and paragraph/line ranges, rather than forcing one to equal the other. Keep punctuation and whitespace as non-lookup spans. Sentence controls attach to logical sentences; preserve source order and line formatting. For oversized input, analyze incrementally in a worker with cancellation and progressive display. The renderer must handle unknown, unrecognized, overlapping and ambiguous spans without dropping text.

### Language-specific tokenization and lookup

- **Chinese:** no spaces between most words; use a vetted Chinese segmenter (evaluate [jieba-wasm](https://github.com/oramasearch/jieba-wasm)) with a dictionary-aware candidate pass. Avoid blindly choosing longest dictionary prefix: overlapping words, names, polyphonic characters and context can yield multiple valid segmentations. Represent alternative boundaries and candidate entries; let users select a character or adjust a word boundary. Match simplified/traditional forms without treating them as interchangeable where they aren't; context determines candidate readings such as 行 `xíng` versus `háng`, but avoid claiming certainty unless supported.
- **Japanese:** use a morphological analyzer (evaluate [kuromoji.js](https://github.com/takuyaa/kuromoji.js/) and its dictionary), recording surface, lemma, POS and inflection where provided. Lookup lemma and surface forms; e.g. 勉強しています may comprise multiple morphological units rather than one dictionary entry. Present a readable word grouping while preserving sub-token inspectability and alternative analyses. The analyzer's reading is a candidate, not proof of word-to-kanji alignment; show original spelling and supported reading, handle names, compounds, irregular forms and okurigana. Audit dictionary assets, license, size and maintenance.
- **Korean:** whitespace separates eojeol, not necessarily individual dictionary words. Evaluate an actual Korean morphological analyzer and data coverage; [Kiwi](https://github.com/bab2min/Kiwi) is a candidate but its cited project does not establish an official browser SDK, and third-party WASM alternatives require validation. Analyze stems, endings and particles where supported and link to dictionary lemmas, including irregular forms. If a usable local analyzer is not available, label analysis experimental and fall back to selectable whitespace units/substrings with manual search; do not imply accurate lemmatization.
- **Baseline fallback:** feature-detected [`Intl.Segmenter`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Segmenter) can provide locale-sensitive sentence/word candidates in supporting browsers, but it is not a dictionary, reading provider or lemmatizer. Offer a clear unsupported/limited-analysis state on older clients and a manual selection/search path. Measure real quality per language before calling a track complete.

Build a versioned surface/reading/lemma lookup index for reader use, retrieving **all plausible IDs** in batches. Preserve source identity and reading/sense restrictions where available; fix Japanese ID collisions and migrate notebook references before relying on IDs. Return candidate match type and optional analyzer evidence, not a made-up probability. Only show a numeric confidence if calibrated against a labeled corpus. Bound the maximum passage and candidate count and explain limits; index construction/download runs in a worker and reports progress.

### Suggested annotations and async contract

```json
{"version":1,"requestId":"r17","textRevision":"sha256:…","language":"jp","sentences":[{"id":"s0","start":0,"end":13}],"tokens":[{"id":"t0","start":0,"end":2,"surface":"私","lemma":"私","candidates":[{"entryId":"jp:source-id","match":"lemma"}]}],"warnings":[]}
```

Illustrative schema only: ranges, lengths and IDs above are not intended as a valid analysis of a particular sentence. Real offsets must satisfy `source.slice(start,end) === surface`. A token may have no candidates and multiple alternative tokenizations; punctuation and spaces remain addressable via gaps or explicit spans. Responses echo request ID, text revision and language; ignore stale responses after edit, navigation or language switch. Clicking a repeated word uses the token occurrence ID, not just its text. Keep indexes/version snapshots fixed for a session or re-analyze on dictionary update.

## 4. Save vocabulary and reading progress

For each selected candidate, show its short dictionary entry and a save action, with current notebook state. Record the selected entry and optional **source sentence reference** separately from the notebook's single `(language, word_id)` relationship: one word can occur in many reading contexts. Existing `reference_string_id` has no working reader-context store; don't pretend it already provides this. Word saves should use the same dictionary identities as the learning proposal in [04](04-character-learning.md). Saving is not automatically enrolling a word in study; explicit Start learning can create the relevant learning item. Cross-credit for character progress happens during a learning event, not merely by hovering a reader token.

Allow a learner to continue a passage at the same place. Proposed opt-in local session records: session ID, language, source text and title, timestamps, text revision, current sentence/scroll position, explicit notes, and analyzer/index versions. Derived tokens can be rebuilt rather than synced. Resume without relying on character offsets after edits. On shared devices, provide **Don't save this session**, delete and clear-all controls; warn that local browser storage is not encrypted and can be cleared by the browser. A local-only session works without an account.

Optional cross-device reader backup can be a **separate opt-in**, because passages may be private or copyrighted; do not silently add pasted text or images to the notebook or learning backup. Reuse the versioned, conflict-aware design from [04](04-character-learning.md), with separate scope and explicit retention. Existing `dictionary_backup.json` remains unchanged. If syncing reader text, disclose the destination/account and whether translations/notes are included; never sync images, voice recordings or transcripts by default. Explain that Drive access and browser storage have their own privacy limits.

## 5. Translation: no AWS dependency

Sentence translation is optional and never requires an AWS service. Start with a provider abstraction and **manual, per-sentence request**. Default to no network transfer. Always show exact target language (e.g. English), source language and provider. Dictionary definitions are not sentence translations; don't fake one by concatenating glosses.

| Option | Benefits | Limits / decision |
|---|---|---|
| Browser on-device [Translator API](https://developer.chrome.com/docs/ai/translator-api) | No AWS or application-hosted translation backend; supported models run on device. | Browser/OS and language-pair availability vary. Feature-detect and check exact pair and download/readiness; don't promise support, accuracy or instant offline operation. Ask before model download. |
| Local model via [Transformers.js](https://huggingface.co/docs/transformers.js/index) | Potential browser-local alternative for supported language pairs. | Requires a separately evaluated model: verify CN/JP/KR→target quality, license, size, memory, battery and browser support; model downloads may be large. Experimental until tested. |
| Optional user-selected external translator | Potentially wider quality/coverage. | Requires explicit opt-in **before each provider is enabled**, identifying service and text transmission, terms, cost and retention. Send only requested sentence, no automatic full-passage upload. No provider selected in this proposal. |
| No supported translator | Preserves privacy and core reader. | Show “Translation unavailable on this device”; optionally offer copy text or user-pasted translation. Do not display a mock translation. |

Machine output can be misleading, especially with omitted subjects, honorifics and sentence context. Show an accuracy warning; avoid sending neighboring sentences unless a separate explicit choice requests context. Cache only when the user opts to save it, label provider/model and allow delete; never silently treat translation as a reference answer.

## 6. Listen and speak

### Text to speech

Use the browser [Web Speech API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API/Using_the_Web_Speech_API) speech synthesis as the first capability experiment. Enumerate installed voices after voices become available, match the language tag (`zh-CN`/`zh-TW` when appropriate, `ja-JP`, `ko-KR`), show the chosen voice and allow the user to change it. If no suitable voice exists, report unavailable rather than falling back to a misleading accent/language. Some voices may be remote; the [`localService`](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesisVoice/localService) flag is a useful indicator but platform behavior must be verified. For local-only mode, select a voice reported local and disable playback if local status cannot be established; clearly disclose that OS/browser behavior is outside Goldfish's complete control. External audio requires opt-in.

Provide sentence/passage play, stop, rate, and accessible status. Handle voice list loading, navigation, simultaneous playback and background behavior. Browser TTS may choose the wrong polyphonic reading, misread Japanese kanji or pronounce a word unnaturally. Warn users it is an approximation; do not use generated speech to establish correct tones or grade a learner. Prefer verified recorded audio later, subject to rights.

### Speech-to-text practice

1. Show target sentence and language. Clearly disclose microphone use, chosen recognition engine, whether network/cloud is involved and recording retention **before** requesting permission.
2. Request microphone in a secure context on user action; show live recording indicator and Stop/Cancel. Handle permission denied, no microphone, silence, noisy input, timeouts and unsupported browser. Release microphone tracks immediately after stop/cancel and when leaving.
3. Transcribe with a selected compatible recognizer. Browser `SpeechRecognition` can use a remote service by default; [`processLocally`](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/processLocally) requests local-only processing where supported, but support and language packs vary. Feature-detect and check availability; if local-only is requested and unavailable, **fail closed** and offer alternatives, never silently fall back to a server. An on-device ASR model such as a separately evaluated Transformers.js/Whisper implementation is another candidate, with potentially large downloads, hardware/battery constraints and independently verified license and language quality.
4. Display recognized text side-by-side with the target and mark likely insertions/deletions/substitutions. The learner can listen again, retry, or self-assess. Do not store audio or transcript by default; never automatically upload either. If a user explicitly saves a transcript, show and honor its retention/deletion policy.

**Matching limitations:** ASR output is not phonetic ground truth: it can guess intended words from context, convert speech to the same characters despite bad tones, and produce a different but valid orthography for correct speech. Compare normalized text with locale-aware punctuation/whitespace/case handling and carefully defined simplified/traditional or Japanese variants; retain original output and do not normalize away meaningful characters. Word boundaries can differ, so begin with a character/grapheme-level diff plus human-readable tokens rather than asserting a numeric pronunciation grade. Homophones (e.g. Chinese 是/事) and optional punctuation can be flagged as uncertain, not proof of error. A match is “recognizer heard similar text,” **not** a pass, tone assessment, pitch-accent judgment or mastery evidence. Accessibility: allow practice without speaking and never penalize inability to use a microphone.

## 7. Image and website input

### Image/OCR

Evaluate [Tesseract.js](https://github.com/naptha/tesseract.js/) in a Web Worker with language data for Japanese, simplified/traditional Chinese and Korean ([data documentation](https://tesseract-ocr.github.io/tessdoc/Data-Files-in-different-versions.html)). Tesseract.js runs browser-side but language models and code must first be obtained; make that download, caching and any CDN requests explicit. Its OCR quality, including vertical text, columns, handwriting, ruby/furigana and punctuation, must be tested against representative images. Support multiple languages only when verified; indicate OCR uncertainty where the engine exposes it and always offer corrections. Set file dimensions/size limits, reject unsupported formats, strip metadata before optional network operations, and avoid retaining originals by default. PDF is not an automatic OCR input here; Tesseract.js does not directly support PDFs, so PDF page rendering would be a separate feature.

### Websites: realistic options

1. **First release:** users copy/paste text. Also consider a user-selected plain-text or HTML file after safe text extraction; clearly state content stays local. Respect site rights and avoid importing material the user cannot access.
2. **Optional URL import inside the same web app:** use ordinary browser `fetch` only where the target site explicitly allows cross-origin access and the page provides readable content. Explain that most arbitrary websites will not work: [CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS), login restrictions and client-rendered pages can prevent retrieval or extraction. A DOM extractor such as [Mozilla Readability](https://github.com/mozilla/readability) may help *after* content has been obtained, but cannot bypass these restrictions. If import fails, offer copy/paste or a user-selected file without implying the website is broken.
3. A browser extension, native helper, desktop wrapper or Goldfish-operated fetch proxy is **out of scope** for this browser-only design. Do not bypass authentication, paywalls or site access restrictions. Any future external service would require a separate product decision and explicit consent, not be a prerequisite for reading.

Never inject untrusted article HTML into the app. An extractor may use a detached DOM and sanitized parsing, but render plain text or strictly sanitized content. Don't request a user's site credentials or bypass authentication/paywalls.

## 8. Data, privacy and device behavior

| Data | Default location | Sent off-device? |
|---|---|---|
| Pasted passage, analysis, position | Memory; local storage only if user saves/resumes | No, unless explicit reader sync or external translation is enabled |
| Image | In memory while OCR runs; discard after use by default | No image upload by default; OCR model/code downloads can still make network requests |
| Sentence translation | Temporary; optionally user-saved | Local provider: no sentence upload; external provider only after informed opt-in |
| Microphone audio/transcript | Temporary; no recording stored by default | Only if user knowingly selects a remote recognizer; browser/OS implementation must be disclosed |
| Saved dictionary entry | Existing notebook, with optional context kept separately | Existing Drive notebook sync is manual; reader text is not included by default |

“Local” does not mean zero network: app assets, fonts, OCR/translation/speech model downloads, OS voices, telemetry and optional Drive sync must be audited individually. Supply a visible capability/privacy indicator and links to provider disclosures. Ask permissions just in time, not at page load. Use appropriate CSP and never log source passages, speech, or full URLs by default.

## 9. Delivery plan and validation

| Phase | Scope | Ship gate |
|---|---|---|
| 0. Feasibility | Verify dictionary ID migration, segmentation models, data licensing, bundle sizes and browser support; build representative corpus. | Document measured analysis quality, startup/memory, and source/asset rights for each language; no unverified accuracy claims. |
| 1. Text reader | Paste/edit, preserved formatting, sentence splitting, language-aware analysis, clickable short entry, dictionary save, local session resume, accessible fallback. | No text loss; correct offsets and IDs; ambiguous/unknown cases remain usable. Language tracks can ship separately if quality differs. |
| 2. Listening | Feature-detected TTS, voice/language controls and transparent local/remote status. | Correct unsupported states and privacy handling across chosen browsers; no promise of verified pronunciation. |
| 3. Image | Local OCR with model consent, crop/rotation and correction preview. | Representative CJK image testing and recovery on OCR/model failure. |
| 4. Sentence translation | Local translation where validated, optional explicit external provider, per-sentence control. | Language-pair availability, accuracy and consent tests; clean unsupported fallback. |
| 5. Speak | Opt-in speech recognition and transcript comparison, local-first options, no pronunciation score. | Real-device tests across accents and noise, explicit privacy disclosure, microphone lifecycle and accessibility. |
| 6. Article import | Best-effort browser-only CORS-permitted URL fetch or user-selected file; copy/paste remains the fallback. | Extraction quality, site-access, untrusted-content and privacy review; clear failure handling. |

**Test corpus and acceptance:** build licensed, human-reviewed Chinese/Japanese/Korean passages including mixed scripts, simplified/traditional text, polyphonic characters, Japanese inflections/okurigana, Korean particles and irregulars, proper names, punctuation, whitespace, multiline quotes, emoji and supplementary-plane Han. Include repeated words and deliberately unknown terms. Track sentence boundary accuracy, segmentation precision/recall and lemma/entry top-k accuracy by language against expert annotations; establish baseline and targets before claiming quality. Compare cold/warm analysis time, memory, index/model download and storage on representative low- and mid-range devices. Verify original reconstruction exactly, valid UTF-16 ranges/grapheme boundaries, and no stale result after edit or language change. Test keyboard, screen reader, touch, hover/focus persistence, 200% zoom and text selection. Test OCR correction, unavailable voices/models, offline use, denied microphone, cancellation, consent, Drive/session privacy and network failure. Sample speaking comparisons with multiple accents/noise conditions and avoid interpreting transcript similarity as pronunciation accuracy.

## 10. Sources and research limitations

- [MDN Intl.Segmenter](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Segmenter), [kuromoji.js](https://github.com/takuyaa/kuromoji.js/), [jieba-wasm](https://github.com/oramasearch/jieba-wasm), [Kiwi](https://github.com/bab2min/Kiwi): candidate segmentation and analyzer approaches, not endorsements or benchmark results.
- [Tesseract.js](https://github.com/naptha/tesseract.js/), [Tesseract language data](https://tesseract-ocr.github.io/tessdoc/Data-Files-in-different-versions.html): browser OCR and model/data considerations.
- [MDN Web Speech guide](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API/Using_the_Web_Speech_API), [local recognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/processLocally), [microphone permissions](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia): capabilities depend on browser, OS, language and permissions.
- [Chrome Translator API](https://developer.chrome.com/docs/ai/translator-api), [Transformers.js](https://huggingface.co/docs/transformers.js/index): candidates, not evidence that the desired language pair/model works on every device.
- [MDN CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS), [Mozilla Readability](https://github.com/mozilla/readability): web-import constraints and extraction considerations.

Web research was based on public documentation, not implementation benchmarks or live tests of browser, voice, OCR, translation or recognizer combinations. Verify current compatibility, model/asset licenses and privacy behavior before implementation.

## Decisions to make

1. Should a reader session be saved locally by default, or only when the user selects Save? This proposal makes persistence a clear choice.
2. Is English the only initial sentence-translation target, or should the user select another language?
3. Is offline-only a hard requirement for speech and translation, or can a user explicitly opt into external providers?
4. Should Korean ship later if a good local morphological analyzer proves too large or unavailable?
5. Is best-effort URL import for sites that permit browser access worthwhile, or is copy/paste enough for the first releases?

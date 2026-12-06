# Goldfish

A browser-only Chinese, Japanese and Korean dictionary and study application. The existing Elm Land application remains available; the **Goldfish 2.0 Preview** link opens the new browser-native interface. The new interface is deliberately incremental rather than a complete replacement.

## Run locally

Requires Node.js 18 or newer and a browser with IndexedDB, streaming `fetch`, and `DecompressionStream` support.

```bash
npm ci
npx elm-land server
```

Open the server URL printed by Elm Land and use **Goldfish 2.0 Preview**, or open `http://localhost:1234/v2/index.html` directly. On first use, install the dictionaries; this downloads the supplied compressed data into IndexedDB. The application retains the existing dictionary and notebook stores, and learning state is kept in a separate database. Existing non-empty dictionary stores are not replaced by this installer. Run the tests and production build with:

```bash
npm test
npx elm-land build
```

## 2.0 preview: what works

- A shared Chinese/Japanese/Korean language selector, one-column dictionary results, search ranking, real match counts, 20-result pages, and bounded `*` / `?` wildcard searches. English meanings are opt-in.
- Level-based, local word and standalone-character lessons for Chinese and Japanese; Korean word lessons. Meaning and reading reviews have separate schedules, and word reviews record character or Hangul-block exposure without claiming mastery. Earlier-level checks are occasional and optional. Level tags and data associations are approximate; see the learning screen for limitations.
- A paste-based reader with browser word segmentation, exact-form dictionary previews, notebook saving, selected-sentence playback where a suitable local browser voice is available, capability-dependent browser translation, and optional speech recognition after explicit consent. This is not a morphological analyzer; its output can miss or misidentify words. The reader does not persist passages.
- Manual learning snapshots in the user's Google Drive app-data folder after explicit authorization. Multiple immutable-named snapshots are preserved instead of silently merging or overwriting concurrent device edits; restore is explicit and replaces local learning state. Inspect snapshots carefully, export local learning before restoring, and note snapshots accumulate. The notebook and reader text are not included. This has not been verified with a live Google account. Drive access may require the application's OAuth client to authorize the deployed origin.

## Known limitations

This is an early preview, not the full design in [`idea2.0/`](idea2.0/README.md). In particular, image OCR and website import are not implemented; browser speech/translation availability and quality vary, and speech recognition is not pronunciation grading. Chinese reading answers currently require numbered pinyin rather than tone marks, and character-reading alignment is not inferred. Japanese alternate reading associations and dictionary IDs need a data migration; the existing generated Japanese dictionary has duplicate surface-form IDs, so some entries can be overwritten on installation. Korean dictionary entries do not provide validated pronunciation. Existing notebook schedules are not imported into the new learning system. Learning sessions are not resumed after interruption, and Drive backup is manual, not automatic multi-device sync.

The legacy notebook's existing whole-file sync has separate conflict/data-loss risks; do not assume that the new learning-snapshot safeguards also apply to it. Back up important data before testing. Browser/OS voice behavior, external speech services, model downloads, storage quotas and the existing Google Drive integration have distinct privacy and availability considerations.

The design and research documents contain the longer-term plans, source references and validation criteria.

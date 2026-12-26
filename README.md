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

## Publish to GitHub Pages

The deployment is fixed to the project-site path `/goldfish/` (for this repository, `https://nganhkhoa.github.io/goldfish/`). In the repository's **Settings → Pages**, set the source to **GitHub Actions**. Push the intended changes to `main`, or run the **Deploy to Github Pages** workflow manually from the Actions tab. The workflow installs the locked dependencies, runs the tests, builds the app, adjusts the asset paths, and deploys the `dist` directory. Direct links to legacy Elm routes use the GitHub Pages 404 fallback. The preview is at `/goldfish/v2/index.html`.

Make sure all required application files, including new files in `static/v2/`, are committed before deploying; GitHub Actions only builds committed files. Google Drive features additionally require the deployed origin to be authorized in the OAuth client configuration.

## 2.0 preview: what works

- A shared Chinese/Japanese/Korean language selector, one-column dictionary results, search ranking, real match counts, 20-result pages, and bounded `*` / `?` wildcard searches. English meanings are opt-in. Saved dictionary words appear as a grid of flashcards; choose click or hover flipping at the top of the notebook. Full meanings are shown on the back, while details and removal remain available separately.
- Level-based, local word and standalone-character lessons for Chinese and Japanese; Korean word lessons. The separate learning list includes words you choose to learn and earlier recorded checks, and lets you review due words or an individual word. Skipped items are excluded from future new lessons in that mode; they are not added to the learning list. A completed set of checks means attempted, not mastered. Chinese and Japanese cards show whole-word readings except while a reading answer is being tested. Meaning and reading reviews have separate schedules, and word reviews record character or Hangul-block exposure without claiming mastery. Level tags and data associations are approximate; see the learning screen for limitations.
- A paste-based reader with browser word segmentation, exact-form dictionary previews, notebook saving, selected-sentence playback where a suitable local browser voice is available, capability-dependent browser translation, and optional speech recognition after explicit consent. This is not a morphological analyzer; its output can miss or misidentify words. The reader does not persist passages.
- Manual snapshots of learning and all notebook entries in the user's Google Drive app-data folder after explicit authorization. Notebook-only backups are supported; data is saved locally automatically. Multiple immutable-named snapshots are preserved instead of silently merging or overwriting concurrent device edits; restore is explicit and replaces local learning and, when included, notebook state. Older learning-only snapshots leave the notebook untouched. Inspect snapshots carefully and back up current learning to Drive before restoring if you may need to recover it; local JSON exports cannot currently be imported in the app. Snapshots accumulate. Dictionary data and reader text are not included. Notebook entries refer to dictionary IDs, which can differ across installations and may not resolve on another device. The two local databases cannot be restored in a single atomic transaction; a partial failure is reported. This has not been verified with a live Google account. Drive access may require the application's OAuth client to authorize the deployed origin.

Level labels are approximate surface-form associations, not verified exam curricula. Japanese uses the most beginner conflicting tag and conservatively checks candidate alternate forms; these checks can exclude valid advanced words or miss misclassifications. Chinese resolves conflicting HSK tags toward the earlier band and expands simple optional interior text. Korean A/B labels are source bands, not official TOPIK 1–6; conflicting labels use A. These checks cannot reliably distinguish all homographs or senses, and the source lists may contain errors. Related lesson examples use the selected level; reviews can still include previously learned words from other levels.

The compressed dictionary assets have updated level fields for new installations. Existing nonempty stores are not replaced: the 2.0 learning view applies generated corrections in memory, preserving dictionary records, IDs and learning progress. This does not rewrite old dictionary labels or fix arbitrary older/custom dictionary data, and the legacy UI does not apply these learning overrides. When updating source files or dictionary generation, regenerate both `python3 scripts/build_jlpt_overrides.py` and `python3 scripts/build_other_level_overrides.py`; the latter requires the source files in `resources/`.

## Known limitations

This is an early preview, not the full design in [`idea2.0/`](idea2.0/README.md). In particular, image OCR and website import are not implemented; browser speech/translation availability and quality vary, and speech recognition is not pronunciation grading. Chinese reading answers currently require numbered pinyin rather than tone marks, and character-reading alignment is not inferred. Japanese entries now use stable JMdict IDs so homographs are not overwritten on new installations. For an existing installation, open **Japanese dictionary update** in the 2.0 preview and select **Add missing Japanese entries**; it preserves existing entries and notebook/learning data. Exact matches to old entries retain their old IDs, while other entries receive JMdict IDs. This can leave duplicates where old records differ, and references are not automatically reconciled across installations with different IDs. Reading-to-sense associations within a JMdict entry are still flattened. Korean dictionary entries do not provide validated pronunciation. Existing notebook schedules are not imported into the new learning system. Learning sessions are not resumed after interruption, and Drive backup is manual, not automatic multi-device sync.

The legacy notebook's existing whole-file sync has separate conflict/data-loss risks; do not assume that the new learning-snapshot safeguards also apply to it. Back up important data before testing. Browser/OS voice behavior, external speech services, model downloads, storage quotas and the existing Google Drive integration have distinct privacy and availability considerations.

The design and research documents contain the longer-term plans, source references and validation criteria.

# 3. Architecture, learning and roadmap

## Principles and boundaries

Keep this a browser web application: no native app, browser extension, desktop wrapper or mandatory Goldfish-operated backend. Keep the current Elm Land UI and offline IndexedDB unless measurement demonstrates a reason to replace them. Re-architecture means **separating responsibilities**, not assuming a framework rewrite. Boundaries:

1. **Dictionary ingestion**: source-specific parsers → versioned normalized records, with attribution/license and source IDs. Preserve original form, sense boundaries, readings, variants, examples and level metadata only where present. Validate generated artifacts and provenance.
2. **Search engine**: locale-specific normalization and index construction; query parser, retrieval, ranker and pagination behind a versioned request/response contract. Independently testable from UI.
3. **Presentation**: typed Elm view models adapt language-specific data into consistent result anatomy; use real semantic structure, not a text-only universal blob. Locale-specific rendering stays possible.
4. **Personal data**: saved references, user notes, study items and review history separate from replaceable dictionary data. No source record mutation for a user action.
5. **Learning**: prompt generation, scheduling and review events are distinct from dictionary search and UI. Review locally; synchronize only with explicit, transparent policy.

## Search execution

Near term, keep the search in a worker so expensive retrieval cannot block typing. Prototype an IndexedDB-backed index built during dictionary installation or as versioned, generated build artifacts; evaluate exact and prefix maps plus n-gram/posting lists for substring and wildcard candidates. Verify IndexedDB costs, storage quotas, Unicode and language-specific tokenization against real datasets. Exact totals require collecting/counting all qualifying candidates; paginate **after global ranking**, not before. Cache computed per-entry normalization and score once per candidate. Large broad queries need explicit cost controls, not hidden truncation. Candidate indexes must be tested for completeness against a reference full scan; if query shape cannot use them, a cancellable bounded scan may be needed with an honest partial-result/error state. Benchmark worker memory and cold index build as well as warm query latency before committing to a format.

Suggested port/worker envelope:

```json
{"version":1,"requestId":"42","language":"cn","query":"学*","scope":{"english":false},"sort":"relevance","page":{"cursor":null,"limit":20}}
{"version":1,"requestId":"42","language":"cn","status":"ok","total":{"kind":"exact","value":243},"items":[{"id":"cn:example"}],"nextCursor":"opaque-token","indexVersion":"v1"}
```

Counts and IDs are examples. Status can be `ok`, `invalid-query`, `too-broad`, `not-ready`, or `error`; `total` may be `exact`, `lower-bound`, or `unknown`, and must never misrepresent a cap. Request ID and language are echoed in success and errors. Elm accepts a response only if it matches its latest active request and language; cancel work where possible and discard otherwise. Cursor binds query, language, scope, sort and dictionary/index version; reject expired cursors rather than mixing result sets. Snapshot semantics matter if dictionary versions change during paging. Keep interaction deterministic and no result duplicated or skipped; test ties and end-of-list. For an initial small dataset, offset pagination on a cached ranked snapshot is acceptable, provided limits and invalidation are explicit.

### Migration and safety

- Inventory current dictionary schema, IndexedDB versions, notebook IDs, localStorage preferences and sync format first. Verify whether dictionary IDs remain stable across rebuilds. Use source + language + stable source identifier, with explicit mappings where old IDs differ; never join only by surface word (homographs exist).
- New search indices are **derived and disposable**. Version them independently, build alongside current data where possible and atomically mark ready after validation. Interrupted build falls back to previous working search; avoid wiping saved items. Show progress, handle quota failure and allow retry/rebuild.
- Export and test backups before any personal-data schema change. Version and migrate notebook/study records transactionally; preserve schedule/history and idempotently map IDs. Rehearse interrupted migrations, rollback, duplicate records, multi-tab upgrades and old-client sync. Do not claim rollback after destructive database migrations unless it is actually supported.
- Persist settings as a versioned object and hydrate Elm before allowing edits; update only changed values. Store no user search data remotely without consent. Define sync conflicts and deletion semantics before changing Google sync.

### Quality and acceptance targets

Establish device/data baselines first; proposed targets, not measured facts: on an agreed representative mid-range device, warm common queries return first page within 200 ms at p95, and never block the main thread for >50 ms; report cold install/index build time and storage separately. Exact relevance fixture includes 30–50 queries per language covering exact, prefixes, multiple readings/scripts, English, normalization, wildcard, punctuation and homographs, reviewed by competent speakers. Record expected order and assess top-1/top-5; expand based on user reports. Compare indexed retrieval to a full-scan oracle. Test empty normalized input, escaped operators, wide Unicode, huge patterns, stale/out-of-order responses, dictionary update during pagination, no-duplicates paging and offline/error states. Track no sensitive queries by default; use opt-in research and aggregate anonymous timing where appropriate.

## Learning: a path from lookup to mastery

### Product model

The dictionary stays open. A user can **save** an entry without committing to reviews; “Start learning” explicitly creates practice items. A Learning home shows due now, new lessons available, estimated workload, language and progress. Offer short lessons and a review queue; explain when items become due and let users cap new items and pause. Avoid creating an anxiety-inducing streak dependency. Each review prompts for one skill, with reading and meaning scored independently; vocabulary and characters need separate progress even when linked to the same entry. Use a simple flashcard mode for casual users and a structured pathway for those who want it.

### Item model

- `DictionaryEntry`: source-backed lexical sense/word identity, language, script forms and readings.
- `Character`: language-scoped character identity and variants; a shared Unicode glyph is **not** automatically the same teaching item across languages. Korean Hangul letters/syllables and Hanja require different pedagogical models; don't force them into Japanese radical → kanji → vocab.
- `LearningItem`: user-selected reference plus prompt type (meaning, reading, optionally production/listening later), accepted answers and provenance. A user may add synonyms; normalize and show what was expected. Ambiguous answers and multiple readings need explicit rules, retry when reasonable and a manual override.
- `ReviewEvent`: immutable item ID, prompt, timestamp, response outcome and scheduler version; keep private response text only if necessary and disclosed. `Schedule`: derived current due time, interval, state and algorithm version. Time zones and clock changes require explicit handling.
- `PrerequisiteEdge` is optional and language/curriculum-specific. Initially allow independent saved words; later curate Japanese character-to-vocabulary dependencies and meaningful Chinese character links, with override and explanations. Do not equate pedagogical mnemonics with canonical linguistic decomposition. Defer Korean-specific curriculum until designed with subject experts.

Existing SM-2-style logic (`src/Learn/Engine.elm`) is a starting point, not a WaniKani clone; verify its behavior before changing parameters. Keep existing schedules intact during transition; version the algorithm and provide clear migration/simulation instead of rescheduling everything silently. Review events only exist prospectively unless prior history was actually stored. Track local time explicitly, guard duplicate submissions, and define deterministic multi-device conflict handling before sync. Prompt users about any recalculation.

### Lessons and reviews

Lesson: present a source-backed form, meaning, reading, distinctions and one contextual example where licensed; user checks understanding before entering the queue. Review: clear question (“meaning” vs “reading”), keyboard-first answer, immediate feedback, correct alternatives, optional retry/manual correction, and next due state. Do not mark an answer wrong just because a different valid reading was requested without explaining the distinction. For character learning, provide character detail and connections only where sourced; stroke order, mnemonics, audio and examples are future capabilities, not implied existing assets. Measure retention and user burden against the existing review mode before adding a hard-gated curriculum.

## Phased delivery

| Phase | Outcome | Acceptance / dependency |
|---|---|---|
| 0. Audit | Source/license/field inventory, real data sample, current performance and relevance baseline; verify notebook and Settings suspected bugs. | Stable IDs, asset rights and coverage documented; backup and sync behavior understood. |
| 1. Trustworthy search | Remove hidden 50 cap; true count or explicit bounded state; request identity, separate errors, normalized-empty fix, deterministic ranking, safe wildcards and tests. | Oracle/relevance fixtures and paging/race tests pass; performance measured. UI does not claim unsupported totals. |
| 2. Interface | One-column responsive layout, explicit language, improved entry hierarchy, language-aware typography and offline font strategy. | Prototype and accessibility/IME tests pass; font licensing/coverage and real record fields verified. Can prototype in parallel with phase 1. |
| 3. Coherent study | Clarify notebook vs level packs vs learning; explicit save/start-learning, preserve current scheduler, prompt-level progress and review UI. | Migration rehearsal, exports and no schedule loss; local-only behavior and sync scope explicit. |
| 4. Character pathways | Source-backed language-specific character relationships, optional guided lessons and prerequisites. | Curated data, expert review, provenance, tested unlock rules and actual learning outcomes. |

## Open decisions

1. Should English meaning lookup default on? Which kinds of query and users benefit, and does it introduce too much noise?
2. Which exact fields/examples and frequency labels are actually available and distributable in each corpus? Who maintains them?
3. Which licensed font files meet desired Kai/Mincho aesthetic, rare glyph coverage, offline size and regional form requirements?
4. Should a language switch auto-submit an existing query? Test user expectations and performance.
5. Which SRS model and answer tolerances work across languages? Keep existing schedule until evidence justifies change.
6. How should search links and progress sync across devices and versions without collecting personal queries or losing offline work?

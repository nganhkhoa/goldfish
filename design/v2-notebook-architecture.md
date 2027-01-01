# V2 notebook sets, word views and flashcards

Status: implementation audit, 28 December 2026. This document describes the inspected working tree, including changes that may still be under development. The browser-only JavaScript app in `static/v2/` is separate from the legacy Elm/`src/js/` app. The current code and tests remain authoritative. See also [learning architecture](../idea2.0/03-architecture-and-learning.md) and [character learning](../idea2.0/04-character-learning.md).

## Product model: Set → Notebook → Words

In Notebook, **Set** and **Notebook** are successive selectors, followed by the selected notebook's word cards. A Set is a fixed UI category, not a user-created or persisted parent entity:

| Set | Notebook choices | Words shown |
|---|---|---|
| Saved words | Chinese, Japanese or Korean saved words | Saved records for that language, with unavailable or unsupported records handled by the saved-word view |
| Custom notebooks | User-named custom notebooks | Memberships in the selected custom notebook for the separately selected language |
| JLPT | N5 through N1 | Japanese entries tagged for the selected level |
| HSK | 1 through 6 and 7–9 | Chinese entries tagged for the selected level |
| HSK characters | 1 through 6 | Characters in Huamake’s list, with standalone dictionary entries where available |
| Jōyō kanji | Grades 1–6 and remaining secondary-school Jōyō | 2,136 characters from the 2010 notice, grouped by the 2017 curriculum |
| JLPT kanji | N5–N1 | Unofficial, noncumulative character study levels from kanji-data |
| TOPIK | I (A), II (B) | Korean entries in source band A or B respectively |

Changing to JLPT, HSK or TOPIK chooses the corresponding language and initially selects its first listed level. Saved words chooses a language via the Notebook selector; Custom has its own language selector. Custom notebooks can mix Chinese, Japanese and Korean, but the Notebook view shows one language at a time. Their selector shows total membership count, not the count of the currently displayed language. A user may create, rename or delete custom notebooks, and add an already-saved word in the selected language. Deleting a custom notebook or removing a member does not delete Saved words or learning progress. Custom notebook selection is optionally remembered in `sessionStorage`; this is separate from saved view order.

**No paging or level-chunk selection is exposed.** A level notebook displays the complete generated level, including skipped words, subject to the text filter. `getLevelNotebook` still internally returns an array named `sets`, divided in dictionary iteration order into chunks of 20 by default (configurable from 1–500); Notebook and Learn flatten all these chunks. Those internal chunks are neither the Set selector nor persistent notebooks, and they are not user-selectable pages. A level session likewise includes the whole selected level, excluding skipped and unavailable words. The existing level-view help text says sets may change after dictionary updates; interpret this as a data-update caveat, not evidence of a page selector.

A level is an approximate dictionary-tag grouping, not an official curriculum or proof of proficiency. The directed TOPIK mapping is **I = source A = stored band 1; II = source B = stored band 2**, not individual TOPIK grades 1–6. Notebook labels include the source letters; Learn labels the bands TOPIK I/II and describes the source mapping. Dictionary contents and source tags determine coverage. HSK stored band 7 is labeled HSK 7–9. Corrections are supplied by the caller; browse and Learn both pass `api.levelCorrections` when available.

## View order: Shuffle and Save view

Shuffle and Save view apply to the **Notebook browsing view**, not the underlying collection or a learning session:

1. **Shuffle** rearranges all currently loaded groups for the selected notebook and language in memory, before the search filter is applied. Thus a search shows the matching subsequence of the shuffled whole view, rather than shuffling matches alone. Skipped and unresolved displayed members participate. The shuffle itself does not write `localStorage` or change membership, skip flags, Saved words or learning schedules.
2. **Save view** explicitly stores the current full loaded view order in `localStorage` on this browser/device. Save view can also save an unshuffled view. It reports a storage failure instead of claiming it was saved. The saved order is a display preference, **not included in the learning or legacy notebook backups**, not automatically synced across devices, and not a study queue or schedule. Clearing browser storage or using another browser/device can lose it.
3. Within one mounted Notebook view, an in-memory order per selection takes precedence, so an unsaved shuffle can survive switching selections within that mount; after remount/reload only the last successfully saved order is restored. A saved order is keyed by collection kind, selected language, and custom notebook ID or level as appropriate. Saved words, custom notebooks and individual levels/languages therefore have separate view orders. For a mixed-language custom notebook, only the selected language slice is shuffled/saved; other language slices are independent.
4. The stored order uses language and typed ID. On loading, matched IDs follow the saved order; newly present items follow in natural load order and missing/removed IDs are ignored. Duplicate stored keys are ignored, and entries without a valid ID cannot have a stable saved-order key. The preference does not delete unresolved records. A new shuffle can coincidentally have the same order. There is no promised restore-original-order control.

`localStorage` is separate from the IndexedDB learning generation and is not a transactional or cross-tab merge mechanism; concurrent saves for the same key can overwrite one another. A future improvement could make conflicting views clearer or allow an explicit reset/export, but must not imply that current backups include this preference. The implementation does not use the view preference to order Learn sessions.

## Data and identity

A dictionary reference is conceptually `(canonical language, typed dictionary ID)`: for example, `('jp', 41)` differs from `('jp', '41')` and `('cn', 41)`. Aliases normalize to `jp`/`ko`. A custom notebook has a stable ID, a name and ordered membership entries `{language, wordId, skipped}`; one word can belong to multiple notebooks. Repeated add is idempotent and does not silently unskip an existing entry. Level exclusions are keyed by language, level and typed word ID, independent of internal chunks. Learning schedules belong to the learning profile, not to an individual collection.

Current UI categories are fixed, not stored set records. There is no parent-set schema, custom-set CRUD or migration assigning books to new sets. Stored custom membership order and a locally saved view order are distinct: the latter does not rewrite the former. IDs and dictionary source/edition stability require further audit. Changed, missing or duplicate dictionary IDs can make a reference unavailable or ambiguous; do not infer equivalence from headword alone. Saved-word lookup has legacy compatibility behavior; custom and level display resolve through the selected language's ID map, so duplicate dictionary IDs warrant special testing rather than an assurance of unambiguous resolution.

## Browsing, filtering and saves

- Saved words are the existing personal dictionary records. Saving to a custom notebook via the picker first ensures the word is saved in its language, then adds membership. Saving only to Saved words does not add it to a custom notebook. Neither operation itself creates a review schedule. Adding from Notebook uses an already-saved record.
- Saved and custom data occupy different IndexedDB databases, so these writes are not one cross-database transaction. A partial failure must be communicated and retriable without rolling back an unrelated or pre-existing save. Verify behavior for interruptions and concurrent changes.
- Notebook search applies NFKC/lowercase literal substring matching to concatenated display/search fields, including raw pinyin. It does not currently inherit dictionary search's pinyin-equivalence behavior or wildcard operators. Searching changes visible results, not saved membership or view order.
- Dictionary search separately uses literal matching plus a permissive compact Chinese pinyin key: combining marks and digits are removed, and `v`/`u:` and `ü` collapse toward `u`; separators are discarded. This can conflate tones and distinct syllables. Do not describe it as precise tonal matching. A future shared field-aware notebook helper should preserve literal matching for non-pinyin fields, avoid empty-normalized queries matching everything, and test numbered/marked/toneless input, `lü`/`lu`, separators and combining characters without changing dictionary wildcard/ranking behavior accidentally.
- Cards can reveal meanings on click or hover; hover mode also permits click/keyboard activation. The flip preference is local. Accessibility work should continue to cover keyboard use, focus, touch, status announcements, non-color-only state and zoom.

## Practice, skips and scheduling

Learn has its own notebook selector for the current Learn language; it is not the same Set → Notebook selector and does not read Notebook's saved view order. At session start it reads Saved words, the entire chosen level, or refreshed custom membership in the active language. The queue excludes skipped entries and IDs unavailable in the active dictionary. A session with no available unskipped entries reports that condition. Mixed-language combined browsing or practice is not currently provided.

| Action | Collection / membership | Learning effect |
|---|---|---|
| Skip custom member | Sets the flag for this notebook, language and typed ID; reversible in Notebook | Existing schedule unchanged |
| Skip level member | Persists an exclusion for this language, level and typed ID; reversible in Notebook | Existing schedule unchanged |
| Skip Saved words card in Learn | Persists the ID in the language profile's Saved words skips; Learn offers reset | No rating for that card |
| Skip a review prompt | No collection change | No rating or due-date update for that prompt |
| Remove membership or delete custom notebook | Removes selected collection data only | Saved words and existing progress retained |
| Reveal then rate a flashcard | No membership change | Updates the language/word/flashcard schedule shared across collections |

The inspected flashcard scheduler is self-assessed, not a proficiency measure: Again sets stage 0 and due in 10 minutes; Good adds one stage and Easy adds two, capped at 5. Stages 1–5 use intervals of 1, 3, 7, 14 and 30 days from rating time. Flashcard, meaning and reading schedules are distinct. Existing state records schedules and exposure data, not a complete immutable review-event log. Test reveal gating, duplicate submissions, failed writes and conflict behavior rather than assuming a durable rating succeeded.

## Persistence, migration and backup boundaries

| Data | Current location / scope |
|---|---|
| Legacy Saved words | `Dictionary` database; legacy notebook backup has its own scope |
| Custom notebooks, level exclusions and v2 learning | `GoldfishV2` learning snapshot (`v2Notebooks` within the learning state); included in the v2 learning backup |
| Saved Notebook view order | Browser `localStorage`, keyed by view; not included in those backups and not a learning schedule |
| Optional last custom selection | Browser `sessionStorage`, separate from both backups and view-order preferences |

The collection format currently validates versions 1 and 2. On reading v1, the book language is moved into each membership in memory; an actual successful later mutation writes v2 together with that change. Reads, no-op mutations and failed/aborted writes do not themselves commit the migration. Unsupported or malformed collection data fails closed. Preserve typed IDs, skips and unresolved references when changing schemas; back up and test realistic data before destructive changes.

Collection mutations read and write the complete learning snapshot in an IndexedDB transaction and increment its generation on change. Version-aware Learn writes use this generation to detect conflicts; the storage API also has a legacy unguarded save path, so do not claim all callers are protected. Restore and synchronization have their own consent/conflict behavior and are not an automatic multi-device merge. Test cross-tab learning edits, backup restore, old clients, quota errors and interrupted writes. The optional learning backup does not cover legacy Saved words, reader content, or the local view-order preference; the legacy backup does not automatically cover v2 collections and schedules.

## Current constraints and future work

1. **Verify the implemented hierarchy and view order.** Exercise all six fixed sets, language/level switches, mixed custom notebooks, complete level views and no paging. Test shuffle while filtered, skipped/unresolved entries, separate language/level keys, unsaved versus saved order across navigation and reload, newly added/removed words, invalid IDs, storage denial and cross-tab overwrites. Confirm Learn queues and backup payloads never consume view-order preferences.
2. **Harden data integrity.** Verify the two-write custom save and partial-failure retry for all languages and typed IDs; test v1 migration, malformed/future versions, duplicate dictionary IDs, backup/restore and generation conflicts. Preserve saves and schedules when removing a collection. Audit dictionary ID stability and define explicit mappings for source changes.
3. **Improve search and usability.** Consider field-aware pinyin normalization in Notebook, combined-language custom browsing and better missing/ambiguous-reference reporting. Test large complete level views, offline use, slow/mobile devices, IME, screen readers and keyboard navigation; measure performance before promising targets.
4. **Improve practice safely.** Consider clearer counts for skipped and unavailable members, a mixed-language session with correct profile routing, and explicit ordering options. Any change to use saved view order in study or to back it up would require a new, disclosed contract. Preserve one-rating/one-write behavior and distinguish persistent collection skips from one-time review skips.
5. **Maintain source clarity.** Level tags and corrections are approximate and data-dependent; Korean source A/B are shown as TOPIK I/II as directed, not individual grades. Test correction consistency and consult source/language experts. Japanese form restrictions, Chinese polyphony and Korean pronunciation may not be fully represented.
6. **Future courses, not current functionality.** If curated courses are added, use separate versioned, attributed manifests with stable course/item IDs, rights, ordering and update mappings. Keep personal membership, skips and schedules independent; do not silently convert level tags into an official curriculum or award mastery.

All core use is local after dictionary installation, but browser storage can be cleared or unavailable and device loss can destroy local data. Backups are user-controlled and have the limited scopes above. No conflict-free cross-device merge, complete curriculum or mastery assessment is implied.

## Huamake HSK character notebooks

The separate **HSK characters** set contains six Chinese notebooks, from [Huamake's characters sorted by level first used](https://huamake.com/1to6Lists.htm), accessed 2027-01-01. This source's “New HSK” levels are not the project's HSK 3.0 dictionary word tags and do not replace them. Source order and its non-cumulative groupings are retained. Counts are 178, 171, 274, 452, 636 and 924. The source reports 275 for level 3, but one of its 275 linked spans is a `todochar` U+FEFF byte-order mark, not a character; it is excluded rather than invented. Licensing and redistribution permission for the source list have not been independently verified.

Each source character resolves by exact simplified-form match to a standalone Chinese dictionary entry with a nonempty meaning and a unique typed dictionary ID. When there are multiple qualifying entries, the entry with the smallest JSON-serialized ID is chosen deterministically; the display warns that other entries are omitted. This is not a selection of an authoritative or exhaustive reading/sense. Missing/ambiguous characters remain visible in Notebook and are omitted from Learn; dictionary updates may alter the chosen entry and therefore the shared entry-based flashcard schedule. Character-based collection skips remain stable across dictionary changes and independent of word-level, custom and saved-word skips. They are stored in `v2Notebooks.characterSkips` in the existing versioned learning snapshot and backup, with transactional generation updates. Older clients cannot use these notebooks; test backup/restore and mixed-version behavior before relying on cross-version sync. View order is still local-only and separately keyed by character level. Study uses the existing notebook flashcard pathway and shared word/entry flashcard schedules; it does not change the separately level-tagged character-lesson pathway.

## Jōyō kanji notebook

The Jōyō set is divided into elementary grades 1–6 and a secondary-school remainder, not individual secondary grades or JLPT bands. A separate unofficial JLPT kanji set uses sourced noncumulative levels and independent `jlptKanjiSkips`. The official 2010 main table and provenance/status are documented in the README. It resolves exact primary `word` spellings in the Japanese dictionary only, with nonempty meaning and unique typed ID, choosing the smallest serialized ID on ties. Alternate spellings and Unicode variants are not inferred, so unresolved characters remain visible but cannot enter a session. `v2Notebooks.joyoSkips` contains character identities independent of HSK and other collections, and is carried in versioned learning snapshots. Browse ordering is local; Learn uses source order and entry-based flashcard schedules shared with other Japanese notebooks.

# 4. Character and word learning sessions

**Status:** product and technical proposal, not implemented. Builds on the existing Goldfish notebook and learning engine. All proposed interactions run in the browser web application; Google Drive is an optional browser-accessible service, not a native app or mandatory backend. The interaction is strongly inspired by WaniKani's lessons, separate meaning/reading prompts, progressive stages and spaced reviews, but uses Goldfish's own content, naming, curriculum and visual identity. Do not copy proprietary mnemonics, artwork, curriculum or content without permission.

## 1. Product promise

A focused learning space for **Chinese characters and words**, **Japanese kanji and words**, and, in a later supported track, **Korean vocabulary and Hangul**. A learner can start near their current ability instead of completing every beginner lesson. Goldfish periodically samples material from earlier levels to check the placement, without turning sessions into a beginner-level grind. Character and word study are distinct, but learning a word records evidence about the characters and readings actually encountered in that word.

Learning is local-first: review changes save immediately on the device; a separate versioned learning backup uploads to the user's Google Drive app data, alongside—not in place of—the existing notebook backup. Sync state is visible. Data continues to work offline.

## 2. Onboarding and starting level

On first entry into Learn, per language, ask **“Where would you like to start?”** with:

- **New to this language** / **Choose my level** / **I’m not sure**. Choosing a level shows what the level means and offers a short optional placement sample. “I'm not sure” offers that sample or an explicit beginner start; never silently decide the user's level.
- Chinese: choose an HSK band with the curriculum/version clearly named; Japanese: JLPT N5 → N1 (N5 is the beginner end); Korean: use meaningful curriculum bands only after validating the source, not fabricated TOPIK 1–6 coverage. These are approximate vocabulary pathways, **not** official exams, and word-level tags do not automatically establish a character's level. Offer a preview of example material and an editable starting point.
- Ask what “start at this level” means: **learn this level** (default; earlier material assumed familiar but unverified) or **I've completed this level** (begin at next supported level). Show the selection in plain language before confirmation.
- For existing notebook/learn users, offer to keep and import existing schedules, and ask for a starting level only for the new pathway; do not show a destructive “fresh start”. Fresh data means no learning profile for that language, not necessarily an empty notebook. Create the profile locally first; allow changing level later without deleting history or silently granting mastery.

Placement is a starting preference, not proof of knowledge: prior-level items receive `assumed`, never `mastered`. Sample placement questions are skippable, display scope and are not automatically recorded as failed reviews if the user quits. Offer a preview and user override of any recommendation. Level-unknown or untagged items go into optional discovery/manual study, not automatically “beginner”.

## 3. Session flow

Learning hub offers **Characters**, **Words**, and **Review due**. Each language shows due count, small new-lesson count, selected starting level, last successful Drive sync and a pause/resume control. Review due work takes precedence; users can still browse the dictionary independently.

1. Choose a mode and a short session: default **5 new items**, plus due reviews up to a configurable cap; show estimated count rather than pretending an exact completion time. A due-only session introduces no new items.
2. **Lesson:** show the central character or word; pronunciation directly under it, then short meaning(s); below, a horizontal row of word examples. Tap a chip for its pronunciation and meaning, or open its entry, without losing place. Word lessons show the same layout: related words using one selected character where reliable links exist. If no verified relationship/examples exist, hide the row and say “Related words unavailable”; don't invent examples.
3. Give a brief explanation of each relevant reading and meaning, including language-specific cautions below. Examples indicate **which occurrence/reading** they demonstrate where data allows. They are not automatically learned or saved just because they appear.
4. Check understanding with separate, clearly labeled **meaning** and **reading** prompts (Chinese reading includes tone; Japanese expects the reading of the whole displayed word, not an isolated imagined character reading). For a character lesson with multiple readings, show the requested reading/meaning context or ask about a concrete word. The same character can have multiple accepted answers only when supported by the specified context.
5. Submit by keyboard or on-screen controls; give immediate specific feedback, show accepted answers and allow “I knew this / mark correct” and “I need practice / mark incorrect”. A valid answer for a *different* prompt or reading should get a helpful retry where it is identifiable, not an automatic wrong answer. Distinguish an incorrect answer, skipped item and interrupted session. Prompt meaning and reading independently, with an item entering scheduled review only after completing its lesson checks.
6. End with a concise summary: learned, reviewed, sampled prior-level items and next due time. Save progress incrementally on device after each action, not only when the session ends. Clearly indicate pending/succeeded/failed Drive upload and offer retry.

### Centered layout — lesson

```text
← Learning      Chinese · Character lesson          2 / 5   [Pause]

                         行
                     xíng · háng
                    to walk · a row

                This character has different readings.
             The word and its meaning determine the reading.

Words using 行
[ 行走          ] [ 银行          ] [ 行人          ]  →
  xíngzǒu         yínháng           xíngrén
  to walk         bank              pedestrian

                        [Continue]
```

Illustrative, subject to source verification. Clicking 银行 should explain 行 is `háng` **in this word**; don't display `xíng` for all uses. A horizontal row scrolls with touch, pointer and keyboard; show partial next item or arrows to signal overflow. Each chip must have a meaningful accessible name and visible focus. Do not place a full secondary column beside the central lesson. On mobile, keep the central item prominent, pronunciation/meaning immediately below, and word row horizontally scrollable. Support large text and screen readers; audio is optional only if licensed reliable recordings actually exist.

### Review layout

```text
Chinese · Review                                  3 / 12

                        银行
                   Reading (include tones)

             [ type pinyin: yin2 hang2          ] [Check]
                         [Skip]

Words using 银's selected character:  [ … ] [ … ] →
```

In a real review, **hide pronunciation, meaning and any example chip that would reveal the requested answer until after submission**; otherwise the lesson layout becomes an answer key. A word review may omit the related row entirely until feedback. Tone-marked and numbered pinyin should both be accepted after validated parsing (e.g., `yínháng`, `yin2 hang2`); tone-less input can prompt “Please include tones” rather than silently passing or failing.

## 4. A small, adaptive check of earlier levels

An earlier-level probe is a **separate, explicitly labeled diagnostic**, not a surprise graded due review. It appears only where a verified prior-level item exists, excluding items already confidently reviewed or recently probed. Suggested starting policy, configurable and subject to testing:

- After each **8 completed new lessons** in a language, offer at most **one** prior-level probe; no more than one per session, and no probe in a due-only session by default. Sessions shorter than eight lessons accumulate eligible lesson count across sessions. Never insert it during the answer to a current prompt. User can skip, disable, or choose an occasional probe in due-only sessions.
- Draw from the nearest earlier level first, rotating through older levels over time rather than repeatedly testing the same few entries. Balance available character and word items according to the current mode; don't manufacture character-level labels from word-level labels. Suppress repeats for at least 30 days unless the learner explicitly asks to revisit them.
- A pass records an observed result for exactly the tested item and prompt; it does not auto-master all earlier levels or all readings. A miss creates a gentle **“Review this?”** suggestion. If accepted, add that particular item/prompt to the upcoming lesson queue with an explanation; don't add hundreds of prerequisites or penalize an existing schedule. Skipping records no failure. Multiple misses can suggest revisiting a level, but the user decides.
- For very advanced learners with little curated prior-level data, show fewer or no probes. Maintain an optional diagnostics history; provide reset/delete controls and do not treat small samples as a formal placement test.

## 5. Cross-credit: word knowledge informs, but does not automatically master, a character

When a learner completes or reviews a word, **always persist a word→character encounter** for each verified character occurrence: language, word ID, character ID, contextual reading if reliably aligned, prompt, outcome and time. Update a separate character evidence summary, even if the learner hasn't explicitly enrolled the character. That is real saved progress, visible on the character detail page as “Seen in 3 studied words” or “Reading encountered in 银行”; it is **not** a claim that an isolated meaning or all pronunciations were learned.

On a correct word-reading prompt, optionally credit the exact aligned character-reading-context association; on a meaning prompt, credit word meaning and exposure only—word meaning is not proof of each character's standalone definition. Incorrect word answers must not automatically reduce unrelated character progress. Do not create due character reviews unless the learner opts into character study. To mark a character/reading as learned, require its own supported prompt or an explicit, explainable promotion policy validated with users. Link review items to evidence so users can inspect and undo mistaken links. If alignment is uncertain, store an unaligned character encounter and no pronunciation credit.

Example: learning 银行 with `yínháng` records 银 and 行 encounters, and a 行→`háng` association **only if a trustworthy alignment exists**. It must not mark 行→`xíng` known. Completing Japanese 和食 `わしょく` may record 和→`わ` in that word if alignment is verified; it does not prove 和らぐ `やわらぐ` or 和える `あえる`.

## 6. Language-specific accuracy

### Chinese: 多音字 and tones

A character can have multiple pronunciations and tones, sometimes different syllables as well as different tones. Teach **reading + meaning + word context**, not a single “correct pinyin” per glyph. Examples include 行 `xíng` in 行走 and `háng` in 银行; 长 `cháng` in 长短 versus `zhǎng` in 长大. Exact reading-to-word associations must be sourced and verified, including simplified/traditional mapping.

- Reading prompts require canonical lexical pinyin with tone marks or numbers; normalize Unicode, spaces and `ü`/`u:`/`v` only with language-aware rules. Define neutral-tone input (`5` or no tone only for syllables explicitly marked neutral) and distinguish missing tone information from wrong tone. Do not use the current compact search normalizer for grading because it strips numbers/diacritics.
- Tone sandhi changes pronunciation in context (e.g., 不 and 一, and third-tone sequences). Keep underlying lexical tones and actual surface pronunciation separate; accept only supported variants with a clear explanation. Do not invent surface readings from naive rules; start with canonical dictionary readings and add sourced contextual audio/phonology later.
- Require validated alignment for character-level credit: pinyin syllables aren't always trivially one-to-one with written characters (e.g. 儿化, abbreviations, punctuation). Make ambiguous alignments reviewable rather than guessing. Definitions, examples and script variants need provenance.

### Japanese: same kanji, different readings and okurigana

Teach the whole written word with its kana and meaning; show the relevant kanji and **okurigana** without implying the kanji has one universal pronunciation. For example 和食 `わしょく`, 平和 `へいわ`, 和らぐ `やわらぐ`, 和える `あえる`, where the tail and full vocabulary context help distinguish readings. Okurigana is a useful cue, **not a deterministic rule**: compounds, irregular readings, rendaku, conjugation and ambiguity require word-level mappings. Do not derive furigana by simply cutting a kana string at the tail.

- Accept kana in the prompted script; decide explicitly whether katakana/hiragana equivalents and romaji are accepted after testing. IME composition must not submit early. Whole-word reading is the default grading unit. For a character-specific check, specify the word/context and expected reading segment only when alignment is verified.
- Show alternate valid readings/inflections only for senses/forms with trustworthy associations. If the response is a valid reading of a different word or another requested field, offer contextual feedback rather than a misleading universal “wrong”.
- Existing JMdict-derived data has first readings and flattened alternatives; it does not by itself supply reliable kanji-to-kana alignment. Preserve source reading/restriction associations in a new ingestion layer and source or curate alignment before awarding per-reading credit.

### Korean: useful, but a different learning model

Offer a **Korean word pathway** first, and optionally a Hangul letter/syllable pathway built from vetted curriculum data. Korean words and Hangul syllable blocks are not equivalent to Chinese characters or Japanese kanji; splitting a word into blocks should not imply each block has a standalone meaning. For Hanja-derived vocabulary, add an optional Hanja pathway only when word-to-Hanja spelling, character meaning and reading are reliably sourced and pedagogically reviewed. The existing optional `hanja` field alone is insufficient to infer all alignments.

Prompt for a word's Hangul/meaning first; pronunciation-based reviews require verified pronunciation data, including sound-change context. The current generated Korean entries have no pronunciation field and the search romanizer is not a pronunciation engine. Do not display its output as authoritative pronunciation or grade phonological answers against it. Until a validated source is added, explicitly label pronunciation unavailable and defer that exercise type. Cross-credit word→Hangul block exposure only; Hanja-specific credit requires verified mappings.

## 7. Scheduling and session state

Use the current `src/Learn/Engine.elm` SM-2-style scheduler as an initial implementation candidate, not a representation of WaniKani's proprietary intervals. Define independent schedule keys for `(language, learning item, prompt type, context/reading where necessary)`; show stages in clear Goldfish terms (e.g., New, Learning, Reviewing, Established), with actual due dates. Never create separate identical schedules for every incidental example. A review advances or resets only the prompt answered; diagnostic passes/misses are not ordinary scheduled reviews until the learner opts in.

Store a resumable session cursor, prompt order, items introduced, answers already submitted and a stable event ID. Local transactions must make answer submission idempotent; restoring after a crash must not double-advance schedules. Define clock/timezone behavior using UTC instants with local display; handle a clock moving backwards, due changes and offline operation. User overrides append a correction or explicitly supersede a review rather than secretly mutating history. In existing notebook schedules, preserve original values; migrate to a legacy prompt type or retain in parallel until the user chooses how to merge. Never fabricate historical per-reading reviews.

## 8. Drive backup and progress integrity

### Existing behavior and implications

The notebook currently performs a **manual whole-array sync** to Google Drive's hidden `appDataFolder`, using `drive.appdata`, a file named `dictionary_backup.json`, and local/remote timestamps (`src/js/cloud.js:135-193`). Pull replaces the local notebook store (`src/js/db.js:59-69`). This is not an event merge and has concurrent-device, clock-skew and destructive-replacement risks. Old clients expect the raw notebook array: **do not change that file into an object or append unrelated records**. The current code does not yet sync a learning profile, individual prompt schedules, character evidence or settings. No live Drive test was performed.

### Proposed sync contract

Use the same sign-in and hidden app-data location but a **separate file**, e.g. `goldfish_learning_v1.json`, leaving the notebook format unchanged. Put an explicit schema version, dataset/curriculum versions, account-independent stable profile ID, device IDs, review/correction event IDs, enrollments, settings and materialized schedules in a validated envelope. Progress can be restored even if dictionary data must be installed again; references use stable source IDs with migration mappings, not mutable display strings. Schedule is a cache reproducible from event history where possible; events store scheduler version. A migration from legacy notebook schedules needs an explicit baseline snapshot because older review events do not exist.

1. Save locally immediately, mark dirty, and request a **debounced upload after a session or short idle period** when signed in and online; provide a manual Sync now button. First show a clear consent/explanation for Drive storage. Queue changes offline, retry with backoff, and never imply a pending upload succeeded. Surface last success, account, conflict and errors. Existing manual notebook sync remains independently labeled until safely integrated.
2. Before upload, fetch and validate remote envelope; merge append-only review/correction events by globally unique IDs, use explicit revision and deterministic policies for enrollment, placement and settings, then recalculate affected schedules. Deletions need tombstones so old devices cannot resurrect removed items. A whole-file upload needs an optimistic concurrency precondition **if supported by the chosen Drive API endpoint and verified in integration tests**; on conflict refetch and merge. If reliable conditional writes cannot be established, do not claim safe multi-device automatic merging: detect conflicting revisions where possible, pause and offer both backups for manual resolution, or use a different sync design.
3. Validate schema, identity, IDs, size and referential integrity **before** applying; stage and commit in one local transaction. Never clear good local data on malformed payload, authentication/network failure or unknown future schema. Preserve last-known-good/exportable snapshots. Handle duplicate remote files deterministically and surface ambiguity rather than arbitrarily selecting one.
4. Use monotonic local dirty generations: an upload acknowledges only the snapshot it sent; changes while upload is in flight remain dirty. Rebind sync state on account switch; don't compare one account's timestamp to another. Handle authorization expiry without losing local work. After restore, explicitly refresh Elm state.
5. Provide a downloadable local export and a restore preview. Clearly describe which learning data, notebook, preferences and diagnostic history sync, deletion behavior, and what switching Google accounts does. Review token storage, data minimization and Drive API permissions as part of security work. No query history or answer text needs to be uploaded by default.

**Important:** the separate file avoids breaking old notebook clients, but does not fix their unsafe notebook synchronization. Old and new clients sharing the existing notebook can still lose notebook changes; audit and upgrade that separately, and document mixed-version limitations. Google Drive is a backup/sync service here, not a claim of end-to-end encryption.

## 9. Data dependencies, implementation sequence and acceptance

Actual code audit: Chinese dictionary rows contain numbered pinyin and HSK word tags; Japanese rows contain a first reading and flattened alternatives with surface-form IDs that can overwrite homographs; Korean generated rows have no pronunciation. The Chinese character picker index is a **selection/decomposition aid**, not a vetted reading curriculum. See `scripts/build_dictionary.py`, `src/js/db.js` and `static/character-index.json`. Audit source licenses and attribution, data coverage, stable IDs and mapping quality before presenting a structured curriculum. For Japanese, replace collision-prone surface IDs with a migration to stable source entry IDs; preserve notebook references. A word's HSK/JLPT tag does not prove the corresponding character's curriculum level.

| Phase | Deliverable | Gate |
|---|---|---|
| A | Prototype onboarding, lesson/review and the horizontal example row with illustrative data. | Native-speaker checks of examples, tone/reading, layout and accessibility; no implied production data availability. |
| B | Versioned data model, safe IDs, per-prompt schedules and local session recovery; retain existing learner schedules. | Export/import and interrupted-session tests; no user progress loss. |
| C | Chinese & Japanese curated character/word mappings, levels and grading; adaptive prior-level probe; cross-credit evidence. | Source and license audit, expert review and example-level alignment coverage; unknowns remain uncredited. |
| D | Separate Drive learning backup, conflict handling and restore, plus tests; repair notebook sync as separate work. | Offline/reconnect, multi-device race, account switch, corrupt/future file, old-client and in-flight edits tests pass; if safe concurrency unavailable, explicit conflict fallback. |
| E | Korean vocabulary and Hangul pathway; Hanja and pronunciation only after validated sources. | Korean expert review and pronunciation/source coverage; no false character equivalence. |

Acceptance examples: a learner who starts at Japanese N3 sees N3 material first rather than having N5/N4 marked mastered; at most one optional earlier-level probe occurs per eligible session. A 银行 review records 行 exposure and only a verified `háng` association, never `xíng` mastery. 和食 and 和らぐ can be reviewed with different whole-word readings without either being overwritten. A paused or offline review survives restart and syncs later; edits made during an upload remain pending. A malformed remote file cannot erase local progress. A screen reader announces the prompt, answer feedback, related words and sync state; the related-word row works with a keyboard and touch.

## Open choices for the user

1. Is “start at HSK/JLPT level” intended to mean **study this level** or **already completed it**? The proposal asks during onboarding.
2. Should character progress be primarily contextual evidence as proposed, or should word success automatically advance a character's scheduled stage? Automatic advancement is simpler but can falsely imply knowledge of other readings.
3. How often should previous-level probes appear? The suggested maximum is one per session and one per eight completed new lessons; this should be tuned through testing.
4. For Chinese tone sandhi, should early review ask for lexical tones only, or also assess surface tones once verified data exists?
5. Are Korean Hanja and pronunciation priorities, or is Hangul/vocabulary sufficient for the first Korean release?

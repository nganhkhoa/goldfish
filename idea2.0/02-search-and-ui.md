# 2. Search and interface proposal

## The experience

**One place, one selected dictionary.** Make the language control prominent next to and above the input on desktop, and full-width above it on mobile. Use native names plus English labels, not flags. Retain the choice across sessions and share it across entry points where sensible; page-specific overrides must be visible. Switching languages preserves the query but clears previous results and asks for a new search (or launches one consistently); never relabel old results as belonging to the new language.

```text
Goldfish                                      Notebook  Learn  Settings

Dictionary
Look up words and characters across three languages.

Search language
[ 中文 Chinese ✓ ] [ 日本語 Japanese ] [ 한국어 Korean ]
┌──────────────────────────────────────────────┬────────┐
│ Search characters, pinyin, or English        │ Search │
└──────────────────────────────────────────────┴────────┘
[✓ Search English meanings]  [Character input]   Search tips

Results for “...”    1–20 of 243 matches       Sort: [Best match ▾]
────────────────────────────────────────────────────────────────
学                              xué                  [☆ Save]
學 traditional  ·  verb
1. to learn; to study
2. learning; knowledge                                View entry →
────────────────────────────────────────────────────────────────
学习                            xuéxí                [☆ Save]
學習 traditional  ·  verb
1. to study; to learn                                 View entry →
────────────────────────────────────────────────────────────────
[ Load next 20 ]                            Showing 20 of 243
```

These entries, metadata and counts are **illustrative**, not a claim about current data. The sketch conveys hierarchy, not final visual proportions. Use two rather than three senses when space is tight. The list must remain usable without images, hover or color alone. Saved state and focus are explicit. For an entry with no POS, examples or frequency data, omit the absent metadata rather than inventing it. Cards are not giant bordered blocks: use calm separators and generous typography, with details progressive. An example is valuable only when sourced, relevant and licensed; show one selectively rather than filling every row with noise. No unsupported speaker, stroke animation, or learning control should appear functional.

### Entry anatomy

1. Primary written form and language-correct reading; show alternative script/reading without making it visually compete.
2. Up to 2–3 numbered, structured senses with POS/register and source-provided tags where available. Say “more senses” only when there are more.
3. Optional example with translation and provenance, if the data supports it. Expand details for further senses, variants, source attribution, character breakdown and examples.
4. Save action with an accessible name such as “Save 学 to notebook”; distinguish saved from scheduled for review. Do not make the entire card a nested interactive link.
5. Avoid displaying JLPT/HSK/TOPIK or “common” as authoritative without provenance and version; allow missing or conflicting labels.

For Japanese, prioritize written form plus kana/furigana, alternatives and senses; for Chinese, simplified/traditional plus tone-marked pinyin and senses; for Korean, Hangul plus available pronunciation and senses. Romanization is an input aid, not automatically a reliable pronunciation field.

### Search and state behavior

- Large, labeled search input, IME-safe submission (do not submit while composition is active), Enter and explicit Search button. Clear is a named button. Remember submitted history locally only if user permits; provide clear/off controls.
- Scope toggle defaults should be tested; show whether English is searched. Character picker remains available for Chinese/Japanese; offer a Korean equivalent only if implemented. Search tips provide examples and wildcard rules.
- Loading/skeleton with announced status; no results with the submitted query and suggestions; distinct installation, offline-data-unavailable, search-error/retry and empty-input states. Preserve query on failure. Announce count and state changes politely.
- Show true count and range if exact count is available. If computing it is still underway, say “Counting…” or “More than N matches”, not a fabricated total. Load more is the default; retain a shareable query and language in the URL. Restore position on return where practical; support keyboard access and avoid infinite scroll as the sole navigation. If list/engine is limited, state the limit clearly.
- On mobile, language selector wraps or scrolls with selected state visible; search and result content occupy the width with comfortable touch targets. Filters/sort sit in a compact disclosure, not permanent sidebars. Zoom to 200% and mixed RTL text must not break results.

## Search contract

### Inputs and matching

Default search: literal, case-insensitive, Unicode-normalized matching of selected language's headword, variant and reading fields. Optionally include English senses. Pinyin tone marks and tone numbers should match documented normalized equivalents; explicitly test separation and ambiguity. Maintain raw and normalized forms: never destroy the original and never let a normalization that becomes empty mean “match all”. Do not promise complete romanization equivalence until verified. Normalize by locale and field, preserve meaningful punctuation for the literal path, and keep script-specific rules separate.

**Wildcards:** `*` matches zero or more Unicode characters; `?` matches exactly one Unicode character (define as a Unicode code point in v1, not a UTF-16 unit; combining sequences can span multiple code points). Pattern anchors apply to the entire searched field: `学*` starts with 学, `*学*` contains it, `?学` is exactly two code points. Literal searches without unescaped wildcards remain substring searches for compatibility. `\*`, `\?`, `\\` match literal characters; reject a dangling backslash with actionable help. Match against each eligible field, never across concatenated fields. For English senses, define fields as each individual sense once structured data exists, not a whole concatenated blob. Pattern syntax is parsed before field normalization so operators are not stripped. Case and language normalization also apply to literal pattern segments.

Avoid regex injection: parse into tokens and use a safe matcher or escaped, bounded compilation. Reject wildcard-only/normalized-empty patterns and cap pattern length and wildcard count. Bound work/time and report “query too broad; add characters”, rather than freezing or silently dropping results. Leading wildcards may need a slower index or a bounded scan: expose that limitation. Examples: `学*`, `?本`, `*하다`, `a\*b` (literal asterisk). These are syntax examples, not promises that a matching entry exists.

### Ranking

Eligibility first, scoring once per candidate, then stable sorting. Proposed tier order for **ordinary literal searches**: (1) exact primary headword, (2) exact alternate headword, (3) exact reading, (4) headword prefix, (5) reading prefix, (6) headword/reading substring, (7) exact then prefix/substring English sense if enabled. Explicit exact script match outranks normalized equivalent within each tier. Wildcard mode uses the strongest eligible matching field (primary headword, alternate, reading, English) then the specificity of its literal prefix and stable tie-breaks. Do not infer frequency from spelling length. Use source-backed commonness/frequency only as a secondary tie-break, followed by normalized headword, reading and stable ID. Keep a testable explanation such as “Matched reading” when useful. Define a missing-score policy and sort deterministically across pages.

Optional sorts: Best match and Alphabetical initially; frequency or level only if coverage is sufficient, labeled by source, and missing data is handled visibly. No silent fuzzy matching: offer spelling suggestions separately later, labeled as such. Example tests: exact 学 above 学习 for query 学; exact reading above headword substring when tiers specify it; an exact English gloss below an exact headword when English is enabled; repeat searches return the same order. Ranking is a hypothesis to validate with a multilingual relevance set, not an established optimal model.

## Typography and visual system

Aim for a literary, calm dictionary: warm near-white ground, dark ink, one restrained accent for actions/selection, subtle separators, spacious line height. UI labels use a highly legible sans, while **headwords use locale-specific book serif**; don't make everything decorative. Candidates to compare, not pre-approved assets:

- Japanese `lang="ja"`: Noto Serif JP (Mincho-style); Korean `lang="ko"`: Noto Serif KR; simplified Chinese `lang="zh-Hans"`: Noto Serif SC; traditional `lang="zh-Hant"`: Noto Serif TC.
- Chinese Kaiti-style option: evaluate a licensed, locally distributable Kai font with the required simplified/traditional coverage, such as testing LXGW WenKai variants against actual characters. WenKai is a Kai-inspired design, not a guarantee of textbook-standard glyphs. Kaiti and Mincho are distinct traditions; don't substitute the same face across locales. Kaiti may be best as an optional Chinese headword style rather than default body type.
- Set `lang` on each actual script span (including mixed variants), then use locale-specific CSS font stacks, explicit fallback and a system serif fallback. Keep romanization and English in a readable Latin family. Compare difficult shared Han forms across locales, traditional forms, tone marks, punctuation, Hangul, ruby alignment and rare characters. Provide a user choice between book, Kai where supported, and system; persist and restore it accurately.
- Audit font licenses, glyph coverage, file sizes, webfont subsetting/hosting conditions and font-loading strategy first. Bundle or cache a reasonable local core for offline use; font subsets can split into script ranges but must retain correct fallback and avoid invisible text. Measure startup/storage on low-end devices. Use ≥4.5:1 contrast for normal text, visible focus, semantic headings/labels and test with screen readers; respect reduced motion.

## Validation plan

Build a clickable prototype before implementation. Test 5–8 people across experience levels, Japanese/Chinese/Korean and desktop/mobile: find exact word, choose among similar entries, search via reading/English, discover wildcard help, distinguish saved vs scheduled, and recover from no results. Measure task completion, time to identify correct sense, ranking judgments, perceived language confidence and errors; compare current vs prototype on a fixed task set. Include keyboard/IME and screen-reader passes. Validate source data coverage and typography on actual records; do not use illustrative mockups as evidence of correctness.

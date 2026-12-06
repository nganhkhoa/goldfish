# Goldfish 2.0 — research and design direction

Research snapshot: 6 December 2026. Scope: repository source inspection and public web/text research; **no browser usability study or performance benchmark**. This folder is a proposal, not an implementation. Sample content and metrics in the sketches are illustrative.

## Platform constraint

Goldfish 2.0 is a **browser web application only**. All core flows run in a normal browser tab: no native app, desktop wrapper, browser extension, or mandatory Goldfish-operated backend. Optional browser-accessible third-party services require explicit consent; device and browser capability gaps must have honest fallbacks.

## The thesis

Make Goldfish a **fast, trustworthy multilingual dictionary first**, and an optional, coherent learning system second. Keep one search home, but make the active language unmistakable. Replace the two empty side columns with a generous reading column. Show fewer but better decisions per result: written form, reading, concise structured senses, useful metadata and a clear path to details and study. Learning should reuse the same entries without making lookup wait for lessons.

## Documents

1. [Research and current-state audit](01-research.md): what other products appear to do, what Goldfish actually does, and where evidence is limited.
2. [Search and interface proposal](02-search-and-ui.md): interactions, wireframes, ranking, wildcard contract, typography, accessibility and examples.
3. [Architecture and learning roadmap](03-architecture-and-learning.md): data boundaries, offline search strategy, migration, WaniKani-inspired learning, milestones and decisions.
4. [Character and word learning sessions](04-character-learning.md): level-aware onboarding, contextual readings and tones, cross-credit, prior-level checks and Google Drive progress backup.
5. [Reading sessions](05-reading-session.md): word-by-word text analysis, sentence translation, listening, speaking practice, OCR and website import.

## Decisions proposed now

- One explicit active language: **中文 Chinese / 日本語 Japanese / 한국어 Korean**. Don't guess the language silently. Search English meanings as an explicit, visible scope.
- A single main column (roughly 48–58rem maximum), no permanent empty sidebars; optional tools/filters reveal themselves when useful.
- Approximately 10–20 compact, richer entries per batch, adaptable to real data and performance. Show **true total** when known; never pretend a truncated subset is all results.
- Ranked retrieval with exact headword and reading matches above prefix, substring, and meaning matches; deterministic ties. Wildcards `*` and `?` are explicit, escaped and bounded.
- Language-correct serif/Mincho and Kaiti-style typography, with readable UI sans and local/offline font delivery subject to size and license review. Do not apply Chinese glyph shapes indiscriminately to Japanese.
- Study actions are secondary and optional: save an entry now; schedule individual prompts when the learner opts in. Characters, vocabulary and readings need distinct identities and progress.

## What needs validation

Competitive product observations are limited by access and rendering; validate current live interactions before adopting any detailed behavior. Test real dictionary data, ranking relevance, font rendering and download size, mobile layouts, accessibility, and learning outcomes with users. Prioritize source and font licensing before distribution. The proposed roadmap is deliberately staged; a complete cross-language character graph is not a prerequisite for a better dictionary.

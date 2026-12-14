# Local Chinese segmentation

`../chinese-morphology.js` exports `async analyzeChinese(text)` and
`disposeChineseAnalyzer()`. A successful result is
`{available: true, tokens: [{start, end, surface, basicForm}]}`. Starts and
exclusive ends are UTF-16 code-unit offsets; surfaces are exact consecutive
slices covering the input, including whitespace, punctuation and lone
surrogates. The segmenter does not produce lemmas, so `basicForm` is always
`null`. An empty string succeeds without loading anything. A non-string
argument rejects with `TypeError`. Load, worker and analysis failures return
`{available: false, reason}`. Disposal resolves in-flight calls as unavailable;
future calls retry. Concurrent requests share a lazily created module worker.

The worker loads all assets from the same origin and does not transmit the
input. Serve files over HTTP(S), not `file:`; module workers, WebAssembly,
`fetch`, and CSP permission for workers and WebAssembly are required. The
server should serve `.wasm` as `application/wasm` for streaming compilation
(the generated loader falls back to array-buffer compilation). If the larger
dictionary cannot be fetched, the embedded dictionary is used and the result has
`traditionalDictionary: false`; Traditional
segmentation may then be less accurate. A malformed downloaded dictionary
causes a safe failure and worker restart. Segmentation is approximate, not a
Chinese morphological analysis, lemmatization, script conversion, POS tagger,
or guarantee of dictionary headwords. Traditional, mixed-script, uncommon and
new words can be split poorly. Offsets are verified against the original input;
an unexpected mismatch produces an unavailable result rather than wrong spans.

## Vendored sources and licenses

* `jieba_rs_wasm.js` and `jieba_rs_wasm_bg.wasm` are unmodified web files from
  `jieba-wasm` 2.4.0, https://registry.npmjs.org/jieba-wasm/-/jieba-wasm-2.4.0.tgz
  (tarball SHA-256 `37519a121d98c3a1693197733e8a42d2982baa5d2616addebf200259f677b05e`).
  License: `licenses/jieba-wasm-MIT.txt`. Its pinned jieba-rs submodule is
  https://github.com/fengkx/jieba-rs/tree/7f3b27375b638bc22a2efe2fd889ea60130d265c
  (`licenses/jieba-rs-MIT.txt`); it embeds a default jieba dictionary. The
  wrapper initializes a larger dictionary using `with_dict`, which adds to
  and updates the embedded entries rather than creating a clean instance.
* `dict.txt` is the unmodified `extra_dict/dict.txt.big` from
  https://github.com/fxsjy/jieba/blob/237dc6625e5c65d7a2714ffdfa5238dba5cae7d4/extra_dict/dict.txt.big
  (Git blob `8e3b88ebbc8c42af1f3157f54b7d001c243d672d`, SHA-256
  `b16011275c42955ccd81fc1adecc93a59dbb7926af69d93fc95d4943d40f6aad`).
  Upstream recommends it for Traditional Chinese. Jieba's MIT license is in
  `licenses/jieba-MIT.txt`.
* `licenses/crates/` contains license/notice files from published versions of
  Rust crates identifiable in WASM binary paths, including zstd, Unicode data,
  and wasm-bindgen. The npm artifact does not provide a complete dependency
  lockfile, so this is not a verified exhaustive binary bill of materials.

The three runtime assets total 12,612,176 bytes uncompressed (WASM 4,015,140;
JS glue 13,893; optional dictionary 8,583,143), excluding the small wrapper,
worker and license files. Transfer may be reduced by HTTP compression.

## Integration test

`node static/v2/chinese/test-browser.mjs` uses `playwright-core` and Chromium;
set `CHROME_PATH` if the browser is not at `/opt/brave.com/brave/brave`. It
serves local assets over HTTP, exercises real WASM in a module worker, checks
Simplified and Traditional examples, exact UTF-16 coverage, 200 mixed random
strings including lone surrogates, parallel calls, load failure and retry,
missing dictionary fallback, and corrupted dictionary rejection. No test
requests go to an external server.

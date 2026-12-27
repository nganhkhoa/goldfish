"""Reading-specific JLPT evidence and bundled data regressions."""
import gzip
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from scripts import build_jlpt_overrides as overrides
from scripts import build_dictionary as builder
from scripts.jlpt_levels import load_levels, entry_level


class OverridesTest(unittest.TestCase):
    def test_bundle_and_real_dictionary(self):
        root = overrides.ROOT
        self.assertEqual((root / 'static/v2/jlpt-overrides.js').read_text(encoding='utf-8'), overrides.render())
        levels = load_levels(root / 'goldfish/jlpt.csv')
        self.assertEqual(entry_level(levels, '予言', 'よげん'), 1)
        self.assertEqual(entry_level(levels, '予言', 'かねごと'), 0)
        self.assertEqual(entry_level(levels, 'バス', 'バス'), 5)
        with gzip.open(root / 'goldfish/jp.json.gz', 'rt', encoding='utf-8') as f:
            entries = {e['furigana']: e for e in json.load(f) if e['word'] == '予言'}
        self.assertEqual(entries['よげん']['jlpt'], 1)
        self.assertEqual(entries['かねごと']['jlpt'], 0)
        self.assertEqual(entries['かねごと']['alternatives'], ['兼言', '兼ね言'])

    def test_sparse_overlay_exhaustive_coverage_and_budget(self):
        root = overrides.ROOT
        csv_path = root / 'goldfish/jlpt.csv'
        with gzip.open(root / 'goldfish/jp.json.gz', 'rt', encoding='utf-8') as f:
            entries = json.load(f)
        expressions = overrides.source_expressions(csv_path)
        mapped = overrides.entry_overrides(entries, expressions)
        self.assertLess(len(mapped), 20000)
        self.assertLess((root / 'static/v2/jlpt-overrides.js').stat().st_size, 5_000_000)
        omitted_multi = 0
        for e in entries:
            forms = e['readingForms']
            required = (e['word'] in expressions or e.get('readingRestricted', False)
                        or 'sourceFurigana' in e or any(any(f['levels'].values()) for f in forms))
            self.assertEqual(e['id'] in mapped, required, e['id'])
            if not required:
                self.assertEqual(e['jlpt'], 0, e['id'])
                if len(forms) > 1:
                    omitted_multi += 1
        self.assertGreater(omitted_multi, 10000)
        for entry_id in ('jmdict:1584920', 'jmdict:2826481', 'jmdict:1217070',
                         'jmdict:2863107', 'jmdict:1527110', 'jmdict:1154860',
                         'jmdict:1577670', 'jmdict:1003560'):
            self.assertIn(entry_id, mapped)

    def test_sparse_overlay_keeps_blank_source_expressions(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'jlpt.csv'
            path.write_text('expression,reading,tags\n漢語,,JLPT_N2\n無タグ,,none\n', encoding='utf-8')
            expressions = overrides.source_expressions(path)
            self.assertEqual(expressions, {'漢語'})
            item = {'id': 'jmdict:1', 'word': '漢語', 'furigana': 'かんご', 'meaning': 'word',
                    'readingForms': [{'reading': 'かんご', 'spellings': ['漢語'], 'levels': {'漢語': 0}}]}
            self.assertIn('jmdict:1', overrides.entry_overrides([item], expressions))

    def test_dictionary_manifest_and_all_generated_pair_levels(self):
        root = overrides.ROOT
        asset = root / 'goldfish/jp.json.gz'
        manifest = json.loads((root / 'goldfish/jp-manifest.json').read_text(encoding='utf-8'))
        digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
        self.assertEqual(manifest['version'], 1)
        self.assertEqual(manifest['jlpt_csv_sha256'], digest(root / 'goldfish/jlpt.csv'))
        self.assertEqual(manifest['builder_sha256'], digest(root / 'scripts/build_dictionary.py'))
        self.assertEqual(manifest['jlpt_levels_sha256'], digest(root / 'scripts/jlpt_levels.py'))
        self.assertRegex(manifest['jmdict_sha256'], r'^[0-9a-f]{64}$')
        # JMdict is optional in CI, but if present it must match the build.
        jmdict = root / 'resources/JMdict'
        if jmdict.exists():
            self.assertEqual(manifest['jmdict_sha256'], digest(jmdict))
        with gzip.open(asset, 'rb') as source:
            raw = source.read()
        self.assertEqual(manifest['dictionary_json_sha256'], hashlib.sha256(raw).hexdigest())
        levels = load_levels(root / 'goldfish/jlpt.csv')
        for entry in json.loads(raw):
            forms = entry['readingForms']
            for form in forms:
                reading = form['reading']
                self.assertEqual(set(form['levels']), set(form['spellings']))
                for spelling in form['spellings']:
                    direct = entry_level(levels, spelling, reading, suru=spelling in form.get('suruSpellings', []))
                    kana = entry_level(levels, reading, reading) if spelling in form.get('kanaSpellings', []) else 0
                    self.assertEqual(form['levels'][spelling], max(direct, kana), (entry['id'], spelling, reading))
            primary = [f['levels'][entry['word']] for f in forms
                       if f['reading'] == entry['furigana'] and entry['word'] in f['levels']]
            self.assertEqual(entry['jlpt'], primary[0] if primary else 0, entry['id'])

    def test_kana_normalization_blanks_and_safe_suru(self):
        with tempfile.TemporaryDirectory() as temp:
            p = Path(temp) / 'jlpt.csv'
            p.write_text('expression,reading,tags\n眼鏡,めがね,JLPT_N5\n案内,あんないする,JLPT_N4\n案内,あんない,JLPT_N1\n'
                         '混同,べつ,JLPT_N1\n混同,,JLPT_N5\n漢語,,JLPT_N2\nかまう,,JLPT_N4\n', encoding='utf-8')
            levels = load_levels(p)
            for reading in ('メガネ', 'ﾒｶﾞﾈ', 'めがね'):
                self.assertEqual(entry_level(levels, '眼鏡', reading), 5)
            self.assertEqual(entry_level(levels, '眼鏡', 'がんきょう'), 0)
            self.assertEqual(entry_level(levels, '案内', 'あんない'), 1)
            self.assertEqual(entry_level(levels, '案内', 'あんない', suru=True), 4)
            self.assertEqual(entry_level(levels, '案内', 'あない', suru=True), 0)
            self.assertEqual(entry_level(levels, '混同', 'べつ'), 1)
            self.assertEqual(entry_level(levels, '混同', 'ちがう'), 0)
            self.assertEqual(entry_level(levels, '漢語', 'かんご'), 0)
            self.assertEqual(entry_level(levels, 'かまう', 'カマウ'), 4)
            self.assertEqual(entry_level(levels, '漢語', ''), 0)

    def test_real_kana_and_separate_reading_evidence(self):
        with gzip.open(overrides.ROOT / 'goldfish/jp.json.gz', 'rt', encoding='utf-8') as f:
            ids = {'jmdict:1217070', 'jmdict:2863107', 'jmdict:1527110', 'jmdict:1154860', 'jmdict:1577670', 'jmdict:2862467'}
            entries = {e['id']: e for e in json.load(f) if e['id'] in ids}
        self.assertEqual(entries['jmdict:1154860']['jlpt'], 4)
        self.assertEqual(entries['jmdict:1577670']['jlpt'], 5)
        self.assertEqual(entries['jmdict:2862467']['jlpt'], 0)
        self.assertEqual(entries['jmdict:1217070']['jlpt'], 4)
        self.assertEqual(entries['jmdict:2863107']['jlpt'], 1)
        forms = entries['jmdict:1527110']['readingForms']
        self.assertEqual({f['reading']: f['levels']['未だ'] for f in forms}, {'まだ': 5, 'いまだ': 1})

    def test_pair_conflicts_and_no_cross_reading_or_homophone(self):
        with tempfile.TemporaryDirectory() as temp:
            p = Path(temp) / 'jlpt.csv'
            p.write_text('expression,reading,tags\n同形,どうけい,JLPT_1\n同形,どうけい,JLPT_N3\n同形,べつ,JLPT_N5\n別語,おなじ,JLPT_N4\n旧形,,JLPT_N2\n', encoding='utf-8')
            levels = load_levels(p)
            self.assertEqual(entry_level(levels, '同形', 'どうけい'), 3)
            self.assertEqual(entry_level(levels, '同形', 'べつ'), 5)
            self.assertEqual(entry_level(levels, '同形', 'おなじ'), 0)
            self.assertEqual(entry_level(levels, '他語', 'おなじ'), 0)
            self.assertEqual(entry_level(levels, '旧形', 'きゅうけい'), 0)


if __name__ == '__main__':
    unittest.main()

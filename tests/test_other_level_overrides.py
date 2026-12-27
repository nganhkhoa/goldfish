"""Regress old-to-current HSK/TOPIK overrides without relying on gzip files."""
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import build_dictionary as builder
from scripts import build_other_level_overrides as overrides


class OtherLevelOverridesTest(unittest.TestCase):
    def test_fixture_old_rules_removals_and_ambiguous_homographs(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            (path / 'cedict_1_0_ts_utf-8_mdbg.txt').write_text(
                '有 有 [you3] /have/\n'
                '有些 有些 [you3 xie1] /some/\n'
                '有一些 有一些 [you3 yi1 xie1] /some/\n'
                '傳統 简体 [one1] /first/\n'
                '另形 简体 [two2] /second/\n'
                '傳統 簡單 [three3] /third/\n'
                '白 白 [bai2] /white/\n', encoding='utf-8')
            (path / 'hsk3words.txt').write_text(
                '一级词汇表\n1 有（一）些\n2 傳統\n3 白（形）\n'
                '二级词汇表\n1 简体\n2 白（副）\n', encoding='utf-8')
            (path / 'kengdic.tsv').write_text(
                'id\tsurface\tgloss\thanja\n1\t사과3\tapple\t\n'
                '2\t사과\tapology\t\n3\t배1\tpear\t\n4\t감\tpersimmon\t\n', encoding='utf-8')
            (path / 'topik.tsv').write_text(
                'word\ttopik_level\n사과1\tA\n사과2\tB\n배\tB\n감\tC\n', encoding='utf-8')
            with patch.object(builder, 'RES', path):
                records = builder.chinese()
                ids, words = overrides.chinese_corrections(records, path / 'hsk3words.txt')
                korean = overrides.korean_corrections(builder.korean(), path / 'topik.tsv')
                generated = overrides.render()
            by_form = {(r['traditional'], r['simplified']): r for r in records}
            # The old parser incorrectly tagged the prefix, and omitted both full forms.
            self.assertEqual(ids[by_form['有', '有']['id']], 0)
            self.assertEqual(words['有'], 0)
            self.assertEqual(words['有些'], 1)
            self.assertEqual(words['有一些'], 1)
            # Old simplified preference gave 2 even when traditional was 1.
            self.assertEqual(ids[by_form['傳統', '简体']['id']], 1)
            self.assertNotIn(by_form['另形', '简体']['id'], ids)
            self.assertNotIn('简体', words)  # conflicting current homographs
            self.assertEqual(words['白'], 1)  # old later annotation won
            self.assertEqual(korean, {'사과': 1})
            self.assertIn('"有":0', generated)
            self.assertIn('"사과":1', generated)

    def test_last_write_and_optional_syntax_are_exactly_old_behavior(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'hsk'
            path.write_text('一级词汇表\n1 有（一）些\n2 甲｜乙\n'
                            '二级词汇表\n1 甲（注）\n2 丙（一）（二）\n'
                            '七级词汇表\n1 乙\n', encoding='utf-8')
            self.assertEqual(overrides.old_chinese_levels(path),
                             {'有': 1, '甲': 2, '乙': 7, '丙': 2})

    @unittest.skipUnless(all((builder.RES / name).is_file() for name in (
        'cedict_1_0_ts_utf-8_mdbg.txt', 'hsk3words.txt', 'kengdic.tsv', 'topik.tsv')),
        'untracked source dictionaries are not present')
    def test_current_bundle_and_exhaustive_source_comparison(self):
        root = overrides.ROOT
        self.assertEqual((root / 'static/v2/other-level-overrides.js').read_text(encoding='utf-8'),
                         overrides.render())
        records = builder.chinese()
        levels = overrides.old_chinese_levels(builder.RES / 'hsk3words.txt')
        ids, words = overrides.chinese_corrections(records, builder.RES / 'hsk3words.txt')
        for r in records:
            old = levels.get(r['simplified'], levels.get(r['traditional'], 0))
            self.assertEqual(r['id'] in ids, old != r['hsk'])
            self.assertEqual(ids.get(r['id'], old), r['hsk'])
            if r['simplified'] in words:
                self.assertEqual(words[r['simplified']], r['hsk'])
        korean = builder.korean()
        old_ko = overrides.old_korean_levels(builder.RES / 'topik.tsv')
        changed = overrides.korean_corrections(korean, builder.RES / 'topik.tsv')
        import re
        for r in korean:
            word = re.sub(r'\d+$', '', r['word'].strip())
            old = old_ko.get(word, 0)
            self.assertEqual(word in changed, old != r['topik'])
            self.assertEqual(changed.get(word, old), r['topik'])

    def test_js_exports(self):
        code = '''
        const fs = require('fs'), assert = require('assert');
        import('data:text/javascript;base64,' + fs.readFileSync(process.argv[1]).toString('base64')).then(m => {
          assert.equal(m.chineseLevelWordOverrides['有些'], 1);
          assert.equal(m.koreanLevelWordOverrides['사과'], undefined);
          assert.equal(m.koreanLevelWordOverrides['거리'], 1);
          assert(Object.keys(m.chineseLevelEntryOverrides).length > 0);
        }).catch(e => { console.error(e); process.exitCode = 1; });
        '''
        subprocess.run(['node', '-e', code, str(overrides.ROOT / 'static/v2/other-level-overrides.js')], check=True)


if __name__ == '__main__':
    unittest.main()

"""Ensure bundled corrections stay in sync with the source vocabulary."""
import gzip
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts import build_jlpt_overrides as overrides


class OverridesTest(unittest.TestCase):
    def test_bundle_current_and_real_entries(self):
        root = overrides.ROOT
        path = root / 'static/v2/jlpt-overrides.js'
        self.assertEqual(path.read_text(encoding='utf-8'), overrides.render())
        self.assertEqual(overrides.conflicts(root / 'goldfish/jlpt.csv')['バス'], 5)
        ids, words = overrides.alias_corrections(root / 'goldfish/jlpt.csv', root / 'goldfish/jp.json.gz')
        self.assertEqual(ids['jmdict:1217070'], 4)  # 玩具 / おもちゃ
        self.assertEqual(ids['jmdict:1527110'], 5)  # 未だ / まだ
        self.assertNotIn('jmdict:2863107', ids)  # 玩具 / がんぐ has no N4 evidence
        # Current primary-word-only clients cannot distinguish the two 玩具 entries.
        self.assertEqual(words['玩具'], 4)
        self.assertEqual(words['未だ'], 5)

    def test_javascript_legacy_map_and_unambiguous_id_data(self):
        # Import as a data URL: the repository does not require Node module mode.
        code = '''
          const fs = require('fs');
          const source = fs.readFileSync(process.argv[1]);
          import('data:text/javascript;base64,' + source.toString('base64')).then(m => {
            const assert = require('assert');
            assert.equal(m.japaneseLevelOverrides['玩具'], 4);
            assert.equal(m.japaneseLevelOverrides['未だ'], 5);
            assert.equal(m.japaneseLevelExpressionOverrides['玩具'], undefined);
            assert.equal(m.japaneseLevelExpressionOverrides['まだ'], 5);
            assert.equal(m.japaneseLevelEntryOverrides['jmdict:1217070'], 4);
            assert.equal(m.japaneseLevelEntryOverrides['jmdict:2863107'], undefined);
          }).catch(e => { console.error(e); process.exitCode = 1; });
        '''
        subprocess.run(['node', '-e', code, str(overrides.ROOT / 'static/v2/jlpt-overrides.js')], check=True)

    def test_combines_rows_and_both_tag_formats(self):
        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp) / 'jlpt.csv'
            source.write_text('expression,tags\nバス,JLPT_N5\nバス,JLPT_1\n一つ,JLPT_N5 JLPT_5\n', encoding='utf-8')
            self.assertEqual(overrides.conflicts(source), {'バス': 5})

    def test_all_forms_and_no_derived_level_or_bare_csv_reading(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            csv_path = root / 'jlpt.csv'
            csv_path.write_text('expression,reading,tags\n難語,なんご,JLPT_1\nかんたん,かんたん,JLPT_N4\n別形,べっけい,JLPT_N5\n別物,おなじ,JLPT_N5\n', encoding='utf-8')
            records = [
                {'id': 'jmdict:1', 'word': '難語', 'furigana': 'かんたん', 'alternatives': ['他', '別形'], 'jlpt': 1},
                {'id': 'jmdict:2', 'word': '難語', 'furigana': 'なんご', 'alternatives': [], 'jlpt': 5},
                {'id': 'jmdict:3', 'word': '別語', 'furigana': 'おなじ', 'alternatives': [], 'jlpt': 1},
                {'id': 'old:4', 'word': '古語', 'furigana': '', 'alternatives': ['かんたん'], 'jlpt': 0},
            ]
            dictionary = root / 'jp.json.gz'
            def generate():
                with gzip.open(dictionary, 'wt', encoding='utf-8') as f:
                    json.dump(records, f, ensure_ascii=False)
                return overrides.alias_corrections(csv_path, dictionary)
            expected = ({'jmdict:1': 5, 'old:4': 4}, {'古語': 4, '難語': 5})
            self.assertEqual(generate(), expected)
            # A generated JLPT value is not independent evidence.
            for record in records:
                record['jlpt'] = 3
            self.assertEqual(generate(), expected)


if __name__ == '__main__':
    unittest.main()

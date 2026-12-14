"""Regression tests for JMdict generation (no external resources needed)."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import build_dictionary


class JapaneseDictionaryTest(unittest.TestCase):
    def generate(self, entries):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            (path / 'JMdict').write_text('<JMdict>' + entries + '</JMdict>', encoding='utf-8')
            (path / 'jlpt.csv').write_text('expression,tags\n素性,JLPT_N2\nかな,JLPT_3\n', encoding='utf-8')
            with patch.object(build_dictionary, 'RES', path):
                return build_dictionary.japanese()

    def test_homographs_remain_distinct_and_ids_survive_reordering(self):
        sujou = '''<entry><ent_seq>1397290</ent_seq><k_ele><keb>素性</keb></k_ele>
          <k_ele><keb>素姓</keb></k_ele><r_ele><reb>すじょう</reb></r_ele>
          <r_ele><reb>すじょー</reb></r_ele><sense><gloss>origin</gloss>
          <gloss xml:lang="ger">Ursprung</gloss></sense></entry>'''
        sosei = '''<entry><ent_seq>2850177</ent_seq><k_ele><keb>素性</keb></k_ele>
          <r_ele><reb>そせい</reb></r_ele><sense><gloss xml:lang="eng">feature</gloss>
          <gloss xml:lang="dut">kenmerk</gloss></sense></entry>'''
        kana = '''<entry><ent_seq>103</ent_seq><r_ele><reb>かな</reb></r_ele>
          <sense><gloss>kana</gloss></sense></entry>'''
        result = self.generate(sujou + sosei + kana)
        self.assertEqual(result, [
            {'id': 'jmdict:1397290', 'word': '素性', 'furigana': 'すじょう',
             'alternatives': ['素姓', 'すじょー'], 'meaning': 'origin', 'jlpt': 2},
            {'id': 'jmdict:2850177', 'word': '素性', 'furigana': 'そせい',
             'alternatives': [], 'meaning': 'feature', 'jlpt': 2},
            {'id': 'jmdict:103', 'word': 'かな', 'furigana': 'かな',
             'alternatives': [], 'meaning': 'kana', 'jlpt': 3},
        ])
        self.assertEqual(len(result), len({record['id'] for record in result}))
        self.assertEqual({r['id']: r for r in result},
                         {r['id']: r for r in self.generate(kana + sosei + sujou)})
        # Updating the headword and gloss does not change the identity.
        changed = self.generate(sujou.replace('素性', '別語').replace('origin', 'updated'))
        self.assertEqual(changed[0]['id'], result[0]['id'])

    def test_invalid_or_duplicate_sequence_fails_instead_of_overwriting(self):
        for seq in ('', '<ent_seq>abc</ent_seq>', '<ent_seq>01</ent_seq>'):
            with self.subTest(seq=seq), self.assertRaisesRegex(ValueError, 'Invalid JMdict ent_seq'):
                self.generate(f'<entry>{seq}<r_ele><reb>かな</reb></r_ele></entry>')
        entry = '<entry><ent_seq>123</ent_seq><r_ele><reb>かな</reb></r_ele></entry>'
        with self.assertRaisesRegex(ValueError, 'Duplicate JMdict ent_seq'):
            self.generate(entry * 2)


if __name__ == '__main__':
    unittest.main()

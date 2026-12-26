"""Dictionary builder regression tests (no external resources needed)."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import build_dictionary


class JapaneseDictionaryTest(unittest.TestCase):
    def generate(self, entries, jlpt_csv='expression,tags\n素性,JLPT_N2\nかな,JLPT_3\n'):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            (path / 'JMdict').write_text('<JMdict>' + entries + '</JMdict>', encoding='utf-8')
            (path / 'jlpt.csv').write_text(jlpt_csv, encoding='utf-8')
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

    def test_jlpt_conflicts_use_most_beginner_expression_level(self):
        entries = '''<entry><ent_seq>1</ent_seq><r_ele><reb>バス</reb></r_ele>
          <sense><gloss>bus</gloss></sense></entry>
          <entry><ent_seq>2</ent_seq><r_ele><reb>バス</reb></r_ele>
          <sense><gloss>bass</gloss></sense></entry>
          <entry><ent_seq>3</ent_seq><r_ele><reb>別</reb></r_ele></entry>
          <entry><ent_seq>4</ent_seq><r_ele><reb>未分類</reb></r_ele></entry>'''
        rows = [
            'バス,JLPT_1 JLPT_5 JLPT_N5',
            'バス,JLPT_N2',
            '別,JLPT_N3 JLPT_2',
            '別,JLPT_4 JLPT_N1',
            '未分類,JLPT_6 JLPT_N0',
            'バス,',
        ]
        for ordered_rows in (rows, list(reversed(rows))):
            with self.subTest(rows=ordered_rows):
                csv_text = 'expression,tags\n' + '\n'.join(ordered_rows) + '\n'
                result = self.generate(entries, csv_text)
                # The shared surface-form level does not distinguish senses.
                self.assertEqual([r['jlpt'] for r in result], [5, 5, 4, 0])

    def test_invalid_or_duplicate_sequence_fails_instead_of_overwriting(self):
        for seq in ('', '<ent_seq>abc</ent_seq>', '<ent_seq>01</ent_seq>'):
            with self.subTest(seq=seq), self.assertRaisesRegex(ValueError, 'Invalid JMdict ent_seq'):
                self.generate(f'<entry>{seq}<r_ele><reb>かな</reb></r_ele></entry>')
        entry = '<entry><ent_seq>123</ent_seq><r_ele><reb>かな</reb></r_ele></entry>'
        with self.assertRaisesRegex(ValueError, 'Duplicate JMdict ent_seq'):
            self.generate(entry * 2)


class ChineseDictionaryTest(unittest.TestCase):
    def generate(self, hsk):
        words = [('白', '白'), ('有', '有'), ('有些', '有些'), ('有一些', '有一些'),
                 ('好', '好'), ('好容易', '好容易'), ('好不容易', '好不容易'),
                 ('爸爸', '爸爸'), ('爸', '爸'), ('傳統', '简体'), ('缺', '缺')]
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            (path / 'cedict_1_0_ts_utf-8_mdbg.txt').write_text(
                ''.join(f'{trad} {simp} [pin1] /meaning/\n' for trad, simp in words),
                encoding='utf-8')
            (path / 'hsk3words.txt').write_text(hsk, encoding='utf-8')
            with patch.object(build_dictionary, 'RES', path):
                return {r['simplified']: r['hsk'] for r in build_dictionary.chinese()}

    def test_optional_interiors_annotations_and_beginner_conflicts(self):
        # Repeated words and simplified/traditional disagreement choose the
        # lowest level regardless of where they occur in the input.
        sections = [
            '一级词汇表\n1 有（一）些\n2 白（形）\n3 爸爸｜爸\n4 傳統\n',
            '二级词汇表\n1 好（不）容易\n2 白（副）\n3 简体\n',
            '三级词汇表\n1 有些\n2 有一些\n',
        ]
        expected = {'白': 1, '有': 0, '有些': 1, '有一些': 1,
                    '好': 0, '好容易': 2, '好不容易': 2,
                    '爸爸': 1, '爸': 1, '简体': 1, '缺': 0}
        for order in (sections, list(reversed(sections))):
            with self.subTest(order=order):
                self.assertEqual(self.generate(''.join(order)), expected)

    def test_unknown_parenthesis_syntax_is_not_truncated(self):
        self.assertEqual(build_dictionary.chinese_hsk_forms('有（一）（些）'),
                         ('有（一）（些）',))
        self.assertEqual(build_dictionary.chinese_hsk_forms('有（一）些（注）'),
                         ('有（一）些（注）',))


class KoreanDictionaryTest(unittest.TestCase):
    def test_normalized_conflicts_choose_a_in_either_order(self):
        rows = ['사과1\tB', '사과2\tA', '배\tB', '무\tC', '감\t']
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            (path / 'kengdic.tsv').write_text(
                'id\tsurface\tgloss\thanja\n'
                '1\t사과3\tapple\t\n2\t사과\tapology\t\n'
                '3\t배1\tpear\t\n4\t무\tradish\t\n5\t감\tpersimmon\t\n',
                encoding='utf-8')
            for order in (rows, list(reversed(rows))):
                with self.subTest(order=order):
                    (path / 'topik.tsv').write_text(
                        'word\ttopik_level\n' + '\n'.join(order) + '\n', encoding='utf-8')
                    with patch.object(build_dictionary, 'RES', path):
                        result = build_dictionary.korean()
                    self.assertEqual([r['topik'] for r in result], [1, 1, 2, 0, 0])


if __name__ == '__main__':
    unittest.main()

"""Dictionary builder regression tests (no external resources needed)."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import build_dictionary


class JapaneseDictionaryTest(unittest.TestCase):
    def generate(self, entries, jlpt_csv='expression,reading,tags\n素性,すじょう,JLPT_N2\n素性,そせい,JLPT_N2\nかな,かな,JLPT_3\n'):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            (path / 'JMdict').write_text('<JMdict>' + entries + '</JMdict>', encoding='utf-8')
            (path / 'jlpt.csv').write_text(jlpt_csv, encoding='utf-8')
            with patch.object(build_dictionary, 'RES', path), patch.object(build_dictionary, 'JLPT_CSV', path / 'jlpt.csv'):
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
        self.assertEqual([{k: v for k, v in r.items() if k != 'readingForms'} for r in result], [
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
            'バス,バス,JLPT_1 JLPT_5 JLPT_N5',
            'バス,バス,JLPT_N2',
            '別,別,JLPT_N3 JLPT_2',
            '別,別,JLPT_4 JLPT_N1',
            '未分類,未分類,JLPT_6 JLPT_N0',
            'バス,バス,',
        ]
        for ordered_rows in (rows, list(reversed(rows))):
            with self.subTest(rows=ordered_rows):
                csv_text = 'expression,reading,tags\n' + '\n'.join(ordered_rows) + '\n'
                result = self.generate(entries, csv_text)
                # The shared surface-form level does not distinguish senses.
                self.assertEqual([r['jlpt'] for r in result], [5, 5, 4, 0])

    def test_reading_specific_levels_and_alternatives_do_not_leak(self):
        entries = '''<entry><ent_seq>1</ent_seq><k_ele><keb>予言</keb></k_ele>
          <r_ele><reb>よげん</reb></r_ele></entry>
          <entry><ent_seq>2</ent_seq><k_ele><keb>予言</keb></k_ele>
          <k_ele><keb>兼言</keb></k_ele><r_ele><reb>かねごと</reb></r_ele>
          <r_ele><reb>よげん</reb></r_ele></entry>
          <entry><ent_seq>3</ent_seq><k_ele><keb>予言</keb></k_ele>
          <r_ele><reb>べつ</reb></r_ele></entry>
          <entry><ent_seq>4</ent_seq><k_ele><keb>別語</keb></k_ele>
          <r_ele><reb>よげん</reb></r_ele></entry>'''
        csv = 'expression,reading,tags\n予言,よげん,JLPT_N1\n予言,べつ,JLPT_N4\n'
        result = self.generate(entries, csv)
        self.assertEqual([r['jlpt'] for r in result], [1, 0, 4, 0])
        self.assertEqual(result[1]['alternatives'], ['兼言', 'よげん'])
        self.assertEqual(result[1]['furigana'], 'かねごと')

    def test_jmdict_reading_restrictions_and_kana_senses(self):
        entries = '''<entry><ent_seq>1</ent_seq><k_ele><keb>甲</keb></k_ele>
          <k_ele><keb>乙</keb></k_ele>
          <r_ele><reb>おつ</reb><re_restr>乙</re_restr></r_ele>
          <r_ele><reb>こう</reb><re_restr>甲</re_restr></r_ele>
          <r_ele><reb>こうべつ</reb><re_restr>甲</re_restr></r_ele>
          <r_ele><reb>かなのみ</reb><re_nokanji/></r_ele>
          <sense><misc>word usually written using kana alone</misc><stagr>こうべつ</stagr><stagk>甲</stagk></sense></entry>
          <entry><ent_seq>2</ent_seq><k_ele><keb>別物</keb></k_ele>
          <r_ele><reb>こうべつ</reb></r_ele></entry>'''
        csv = ('expression,reading,tags\n甲,おつ,JLPT_N5\n甲,こう,JLPT_N1\n'
               '乙,おつ,JLPT_N3\nこうべつ,こうべつ,JLPT_N4\nかなのみ,かなのみ,JLPT_N2\n')
        first, other = self.generate(entries, csv)
        self.assertEqual((first['word'], first['furigana'], first['jlpt']), ('甲', 'こう', 1))
        self.assertEqual(first['sourceFurigana'], 'おつ')
        self.assertEqual(first['alternatives'], ['乙', 'おつ', 'こうべつ', 'かなのみ'])
        by_reading = {f['reading']: f for f in first['readingForms']}
        self.assertEqual(by_reading['おつ']['levels'], {'乙': 3})
        self.assertEqual(by_reading['こう']['levels'], {'甲': 1})
        self.assertEqual(by_reading['こうべつ']['levels']['甲'], 4)
        self.assertNotIn('甲', by_reading['かなのみ']['spellings'])
        self.assertEqual(by_reading['かなのみ']['levels']['かなのみ'], 2)
        self.assertEqual(other['jlpt'], 0)  # same sound, no kana-sense evidence

    def test_kana_only_entry_keeps_each_reading_as_its_own_form(self):
        entries = '''<entry><ent_seq>1</ent_seq><r_ele><reb>かな</reb></r_ele>
          <r_ele><reb>カナ</reb></r_ele></entry>'''
        result = self.generate(entries, 'expression,reading,tags\nかな,かな,JLPT_N5\nカナ,カナ,JLPT_N3\n')[0]
        self.assertEqual((result['word'], result['furigana'], result['jlpt']), ('かな', 'かな', 5))
        self.assertEqual(result['readingForms'][1]['levels'], {'カナ': 3})

    def test_suru_suffix_requires_matching_sense_and_restrictions(self):
        entries = '''<entry><ent_seq>1</ent_seq><k_ele><keb>案内</keb></k_ele>
          <r_ele><reb>あんない</reb></r_ele><r_ele><reb>あない</reb></r_ele>
          <sense><stagr>あんない</stagr><pos>noun or participle which takes the aux. verb suru</pos></sense></entry>
          <entry><ent_seq>2</ent_seq><k_ele><keb>案内</keb></k_ele>
          <r_ele><reb>あんない</reb></r_ele><sense><pos>noun (common)</pos></sense></entry>
          <entry><ent_seq>3</ent_seq><k_ele><keb>案内する</keb></k_ele>
          <r_ele><reb>あんない</reb></r_ele>
          <sense><pos>noun or participle which takes the aux. verb suru</pos></sense></entry>'''
        csv = 'expression,reading,tags\n案内,あんないする,JLPT_N4\n案内する,あんないする,JLPT_N3\n'
        one, two, three = self.generate(entries, csv)
        self.assertEqual(one['jlpt'], 4)
        self.assertEqual(one['readingForms'][1]['levels']['案内'], 0)
        self.assertEqual(two['jlpt'], 0)
        self.assertEqual(three['jlpt'], 0)  # spelling itself contains する

    def test_no_compatible_reading_is_not_misrepresented(self):
        entries = '''<entry><ent_seq>1</ent_seq><k_ele><keb>甲</keb></k_ele>
          <k_ele><keb>乙</keb></k_ele><r_ele><reb>おつ</reb><re_restr>乙</re_restr></r_ele></entry>'''
        result = self.generate(entries, 'expression,reading,tags\n甲,おつ,JLPT_N1\n')[0]
        self.assertEqual((result['furigana'], result['jlpt']), ('', 0))
        self.assertEqual(result['sourceFurigana'], 'おつ')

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

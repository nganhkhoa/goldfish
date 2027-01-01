"""Regressions for the pinned, character-keyed onyomi asset builder."""
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import build_kanji_readings as builder


class KanjiReadingsBuilderTests(unittest.TestCase):
    def test_restricts_to_sets_deduplicates_and_limits_source_order(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            target = root / 'static/v2'
            target.mkdir(parents=True)
            (target / 'joyo-kanji-list.js').write_text("export const joyoKanji = '行猫𠮟';", encoding='utf-8')
            (target / 'japanese-kanji-groups.js').write_text('export const jlptKanji = ["日"];', encoding='utf-8')
            data = {'行': {'readings_on': ['こう', 'ぎょう', 'こう', 'あん', 'extra']},
                    '猫': {'readings_on': ['びょう']}, '𠮟': {'readings_on': []},
                    '日': {'readings_on': ['にち', 'じつ']}, '外': {'readings_on': ['がい']}}
            source = root / 'kanji.json'
            source.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
            digest = hashlib.sha256(source.read_bytes()).hexdigest()
            with patch.object(builder, 'ROOT', root), patch.object(builder, 'SHA256', digest):
                rendered = builder.build(source)
            result = json.loads(rendered.split('Object.freeze(', 1)[1].rsplit(')', 1)[0])
            self.assertEqual(result, {'日': ['にち', 'じつ'], '猫': ['びょう'], '行': ['こう', 'ぎょう', 'あん']})
            with patch.object(builder, 'ROOT', root):
                with self.assertRaisesRegex(ValueError, 'SHA-256'):
                    builder.build(source)


if __name__ == '__main__':
    unittest.main()

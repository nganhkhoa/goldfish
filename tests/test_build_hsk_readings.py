"""Evidence selection, normalization, pinning and reproducibility."""
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from scripts import build_hsk_readings as builder


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class HskReadingsTests(unittest.TestCase):
    def test_rank_distinct_unambiguous_hsk_words_and_supplement(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'static/v2').mkdir(parents=True)
            (root / 'resources').mkdir()
            (root / 'static/v2/hsk-character-list.js').write_text('export const list = ["万行绿缺无"];', encoding='utf-8')
            source = root / 'source.txt'
            source.write_text('万 万 [mo4] /rare/\n萬 万 [wan4] /ten thousand/\n行 行 [heng2] /rare/\n行 行 [hang2] /row/\n行 行 [xing2] /walk/\n行 行 [Xing2] /duplicate/\n綠 绿 [lu:4] /green/\n綠 绿 [lv4] /green/\n綠 绿 [lv3] /unsupported/\n缺 缺 [que4] /rare/\n缺 缺 [que1] /lack/\n缺 缺 [Que1] /duplicate/\n缺 缺 [que2] /other/\n万一 万一 [wan4 yi1] /if/\n一万 一万 [yi1 wan4] /10000/\n行走 行走 [xing2 zou3] /walk/\n行走 行走 [xing2 zou3] /duplicate sense/\n行动 行动 [xing2 dong4] /move/\n银行 银行 [yin2 hang2] /bank/\n万行 万行 [wan4 heng2] /ambiguous/\n万行 万行 [wan4 xing2] /ambiguous/\n', encoding='utf-8')
            hsk = root / 'resources/hsk3words.txt'
            hsk.write_text('一级词汇表\n1 万一\n2 一万\n3 行走\n4 行动\n5 银行\n6 万行\n', encoding='utf-8')
            hanzi = root / 'resources/makemeahanzi-dictionary.txt'
            hanzi.write_text('\n'.join(json.dumps(x, ensure_ascii=False) for x in [
                {'character':'万','pinyin':['wàn']}, {'character':'绿','pinyin':['lǜ']},
                {'character':'缺','pinyin':['quō']}]), encoding='utf-8')
            with patch.object(builder, 'ROOT', root), patch.object(builder, 'SHA256', digest(source)), patch.object(builder, 'HSK_SHA256', digest(hsk)), patch.object(builder, 'HANZI_SHA256', digest(hanzi)):
                data = json.loads(builder.build(source).split('Object.freeze(', 1)[1].rsplit(')', 1)[0])
                self.assertEqual(data, {'万':['wan4'], '行':['xing2','hang2'], '绿':['lv4'], '缺':['que1','que2']})
                hsk.write_text('changed', encoding='utf-8')
                with self.assertRaisesRegex(ValueError, 'HSK word list.*SHA-256'):
                    builder.build(source)
            with self.assertRaisesRegex(ValueError, 'SHA-256'):
                builder.build(source)

    def test_numbered_pinyin(self):
        for source, expected in [('lǜ','lv4'), ('nǚ','nv3'), ('le','le5'), ('xíng','xing2'), ('bad! ', None)]:
            self.assertEqual(builder.numbered(source), expected)

    def test_bundled_source_if_available(self):
        source = builder.ROOT / 'resources/cedict_1_0_ts_utf-8_mdbg.txt'
        if not source.exists():
            self.skipTest('local CC-CEDICT snapshot not installed')
        self.assertEqual(builder.build(source), (builder.ROOT / 'static/v2/hsk-character-readings.js').read_text(encoding='utf-8'))

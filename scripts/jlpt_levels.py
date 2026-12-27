"""JLPT CSV evidence keyed by written expression and normalized reading.

The source is approximate vocabulary data, not a sense-level classification.
Identical spelling/reading pairs can still represent different senses.
"""
import csv
import re
import unicodedata

_KANA = re.compile(r'^[\u3041-\u3096\u3099\u309a\u30a1-\u30fa\u30fc\uff66-\uff9f]+$')


def normalize_reading(value):
    """Fold kana width/script only for all-kana readings; do not alter words."""
    value = (value or '').strip()
    if not _KANA.fullmatch(value):
        return value
    value = unicodedata.normalize('NFKC', value)
    value = ''.join(chr(ord(c) - 0x60) if '\u30a1' <= c <= '\u30f6' else c for c in value)
    return unicodedata.normalize('NFC', value)


def load_levels(path):
    levels = {}
    with path.open(encoding='utf-8-sig', newline='') as source:
        for row in csv.DictReader(source):
            word = (row.get('expression') or '').strip()
            reading = (row.get('reading') or '').strip()
            tags = re.findall(r'\bJLPT_(?:N)?([1-5])\b', row.get('tags') or '')
            # A blank reading is not a wildcard. Kana-only expressions are
            # themselves explicit evidence of the reading; kanji are not.
            if not reading and word and _KANA.fullmatch(word):
                reading = word
            if word and reading and tags:
                reading = normalize_reading(reading)
                readings = levels.setdefault(word, {})
                readings[reading] = max(readings.get(reading, 0), *map(int, tags))
    return levels


def entry_level(levels, word, reading, *, suru=False):
    if not reading:
        return 0
    reading = normalize_reading(reading)
    readings = levels.get(word, {})
    direct = readings.get(reading, 0)
    # Only a matching JMdict suru-verb sense can justify stripping the suffix;
    # never strip it from a spelling that itself ends in する.
    if suru and not word.endswith('する'):
        direct = max(direct, readings.get(reading + 'する', 0))
    return direct

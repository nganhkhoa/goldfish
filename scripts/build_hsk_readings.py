"""Build learner-relevant HSK character pinyin from pinned local sources.

Usage: python3 scripts/build_hsk_readings.py [path/to/cedict.txt]
"""
import hashlib
import json
import re
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path

try:
    from .build_dictionary import chinese_hsk_forms
except ImportError:
    from build_dictionary import chinese_hsk_forms

ROOT = Path(__file__).resolve().parents[1]
SHA256 = '740c5d34865fe420c6661fa516e2e2d81221735a20ef3d0a4f4e63c68b870a15'
HANZI_SHA256 = '744bb05d5b0742e9ee35c37791f94d56a173349b3367569e7ca11e510364d203'
HSK_SHA256 = '4a8cfdc3a8fa85ced837c71aa187454c4d0ee36a1f70765655a93acb6a463af3'
SYLLABLE = re.compile(r'[a-zA-ZüÜvV:]+[1-5]')


def pinned(path, digest, label):
    raw = Path(path).read_bytes()
    if hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError(f'{label} does not match the pinned source SHA-256')
    return raw.decode('utf-8')


def hsk_levels(source):
    levels, level = {}, 0
    for line in source.splitlines():
        header = re.fullmatch(r'([一二三四五六七八九十]+)级词汇表', line.strip())
        if header:
            level = {'一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6}.get(header[1], 7)
            continue
        match = re.match(r'^\d+\s+(.+)$', line.strip())
        if match and level:
            for word in match[1].split('｜'):
                for form in chinese_hsk_forms(word):
                    if re.fullmatch(r'[\u3400-\u9fff]+', form):
                        levels[form] = min(levels.get(form, level), level)
    return levels


def numbered(pinyin):
    """Convert one tone-marked Make Me a Hanzi syllable to CC-CEDICT form."""
    letters, tone = [], 5
    tones = {'\u0304': 1, '\u0301': 2, '\u030c': 3, '\u0300': 4}
    for char in unicodedata.normalize('NFD', pinyin.lower()):
        if char in tones:
            if tone != 5:
                return None
            tone = tones[char]
        elif char == '\u0308' and letters and letters[-1] == 'u':
            letters[-1] = 'v'
        elif 'a' <= char <= 'z':
            letters.append(char)
        else:
            return None
    return ''.join(letters) + str(tone) if letters else None


def build(path):
    cedict = pinned(path, SHA256, 'CC-CEDICT')
    levels = hsk_levels(pinned(ROOT / 'resources/hsk3words.txt', HSK_SHA256, 'HSK word list'))
    hanzi = pinned(ROOT / 'resources/makemeahanzi-dictionary.txt', HANZI_SHA256, 'Make Me a Hanzi')
    source = (ROOT / 'static/v2/hsk-character-list.js').read_text(encoding='utf-8')
    chars = set(''.join(re.findall(r'"([^"]+)"', source)))
    standalone, words = defaultdict(set), defaultdict(set)
    for line in cedict.splitlines():
        match = re.match(r'^\S+ (\S+) \[([^]]+)\] /', line)
        if not match:
            continue
        word, pinyin = match.groups()
        syllables = pinyin.split()
        if len(syllables) != len(word) or not all(SYLLABLE.fullmatch(s) for s in syllables):
            continue
        reading = tuple(s.lower().replace('u:', 'v').replace('ü', 'v') for s in syllables)
        if len(word) == 1 and word in chars:
            standalone[word].add(reading[0])
        if word in levels:
            words[word].add(reading)

    # Count distinct unambiguous HSK word spellings, not dictionary senses or
    # corpus tokens. Ambiguous word-level readings cannot be safely aligned.
    evidence = defaultdict(lambda: defaultdict(dict))
    for word, pronunciations in words.items():
        if len(pronunciations) != 1:
            continue
        for char, reading in zip(word, next(iter(pronunciations))):
            if reading in standalone.get(char, ()):
                evidence[char][reading][word] = levels[word]
    # The independent character dictionary can supplement HSK evidence, but
    # does not provide corpus frequency and is not assumed to be complete.
    supplementary = defaultdict(set)
    for line in hanzi.splitlines():
        entry = json.loads(line)
        char = entry.get('character')
        if char in chars:
            for pinyin in entry.get('pinyin', []):
                reading = numbered(pinyin)
                if reading in standalone.get(char, ()):
                    supplementary[char].add(reading)
    result = {}
    for char in sorted(chars):
        candidates = evidence[char]
        ranked = sorted(set(candidates) | supplementary[char],
                        key=lambda r: (-len(candidates[r]), min(candidates[r].values(), default=99), r))
        # Only if neither HSK nor Make Me a Hanzi supports a candidate, use
        # standalone CC-CEDICT readings. Alphabetical order is deterministic,
        # not a proxy for frequency; never use it to fill a ranked second slot.
        selected = ranked if ranked else sorted(standalone.get(char, ()))
        if selected:
            result[char] = selected[:2]
    return ('// Generated from CC-CEDICT, HSK 3.0 and Make Me a Hanzi; see README for attribution and limitations.\n'
            'export const hskReadings = Object.freeze(' + json.dumps(result, ensure_ascii=False, separators=(',', ':')) + ');\n')


if __name__ == '__main__':
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'resources/cedict_1_0_ts_utf-8_mdbg.txt'
    (ROOT / 'static/v2/hsk-character-readings.js').write_text(build(path), encoding='utf-8')

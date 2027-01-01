"""Build the Japanese set onyomi overlay from the pinned kanji-data kanji.json.

Usage: python3 scripts/build_kanji_readings.py /path/to/kanji.json
"""
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SHA256 = '561b72ea9df703c58fae0c68585812e172aaa7611d2fcee6719d55fd2dfd4fa4'


def build(path):
    raw = Path(path).read_bytes()
    if hashlib.sha256(raw).hexdigest() != SHA256:
        raise ValueError('kanji.json does not match the pinned source SHA-256')
    data = json.loads(raw)
    joyo = (ROOT / 'static/v2/joyo-kanji-list.js').read_text(encoding='utf-8')
    groups = (ROOT / 'static/v2/japanese-kanji-groups.js').read_text(encoding='utf-8')
    chars = set(''.join(re.findall(r"'([^']*)'", joyo)) + ''.join(re.findall(r'"([^"]*)"', groups)))
    result = {}
    for char in sorted(chars):
        # Keep source order and spelling, deduplicating before the three-reading limit.
        readings = data.get(char, {}).get('readings_on', [])
        unique = list(dict.fromkeys(r.strip() for r in readings if isinstance(r, str) and r.strip()))
        if unique:
            result[char] = unique[:3]
    return ('// Generated from kanji-data / KANJIDIC2 (CC BY-SA 4.0); see README for attribution and terms.\n'
            'export const kanjiOnyomi = Object.freeze(' + json.dumps(result, ensure_ascii=False, separators=(',', ':')) + ');\n')


if __name__ == '__main__':
    (ROOT / 'static/v2/japanese-kanji-onyomi.js').write_text(build(sys.argv[1]), encoding='utf-8')

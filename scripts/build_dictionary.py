#!/usr/bin/env python3
"""Build browser-ready compressed dictionary stores from resources/."""
import csv, gzip, hashlib, json, re
from pathlib import Path
import xml.etree.ElementTree as ET

try:
    from .jlpt_levels import load_levels as load_jlpt_levels, entry_level
except ImportError:
    from jlpt_levels import load_levels as load_jlpt_levels, entry_level

ROOT = Path(__file__).resolve().parents[1]
RES = ROOT / "resources"
OUT = ROOT / "goldfish"
JLPT_CSV = ROOT / "goldfish" / "jlpt.csv"


def stable_id(lang, *parts):
    value = "|".join((str(x or "").strip() for x in parts))
    return hashlib.sha1(f"{lang}|{value}".encode("utf-8")).hexdigest()[:16]


def load_levels(path, word_col, level_col):
    result = {}
    with path.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            word = (row.get(word_col) or "").strip()
            level = (row.get(level_col) or "").strip()
            if word and level:
                result[word] = level
    return result


def chinese_hsk_forms(word):
    """Resolve simple optional interior text; remove trailing annotations only.

    Unknown or complex parenthesis syntax stays literal rather than assigning a
    level to a possibly unrelated prefix.
    """
    word = word.strip()
    optional = re.fullmatch(r"([\u3400-\u9fff]+)（([\u3400-\u9fff]+)）([\u3400-\u9fff]+)", word)
    if optional:
        prefix, inserted, suffix = optional.groups()
        return (prefix + suffix, prefix + inserted + suffix)
    annotation = re.fullmatch(r"([^（）]+)（[^（）]+）", word)
    if annotation:
        return (annotation.group(1).strip(),)
    return (word,)


def chinese():
    # CEDICT lines: traditional simplified [pinyin] /definition/
    records = []
    for line in (RES / "cedict_1_0_ts_utf-8_mdbg.txt").read_text(encoding="utf-8").splitlines():
        if not line or line.startswith("#"):
            continue
        m = re.match(r"^(\S+) (\S+) \[(.*?)\] /(.*)/$", line)
        if not m:
            continue
        traditional, simplified, pinyin, meaning = m.groups()
        # A character can have multiple readings/meanings. IndexedDB uses
        # `id` as its key, so `simplified` alone would overwrite all but one
        # of those dictionary entries during installation.
        records.append({"id": stable_id("cn", traditional, simplified, pinyin, meaning),
                        "simplified": simplified, "traditional": traditional,
                        "pinyin": pinyin, "zhuyin": None, "meaning": meaning,
                        "hsk": 0})
    levels = {}
    current_level = 0
    for line in (RES / "hsk3words.txt").read_text(encoding="utf-8").splitlines():
        header = re.match(r"^([一二三四五六七八九十]+)级词汇表$", line.strip())
        if header:
            chinese_levels = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6}
            current_level = chinese_levels.get(header.group(1), 7)
            continue
        m = re.match(r"^\d+\s+(.+)$", line.strip())
        if m and current_level:
            for word in m.group(1).split("｜"):
                for form in chinese_hsk_forms(word):
                    if form:
                        levels[form] = min(levels.get(form, current_level), current_level)
    for r in records:
        matches = [levels[form] for form in (r["simplified"], r["traditional"])
                   if form in levels]
        r["hsk"] = min(matches, default=0)
    return records


def japanese():
    # Levels belong to written expression + displayed reading, not spelling
    # alone. Alternate readings must not change the displayed card's level.
    levels = load_jlpt_levels(JLPT_CSV)
    # Surface forms are not unique. JMdict's ent_seq identifies each entry
    # independently of its spellings, readings, glosses, and source order.
    # This changes the old surface-form IDs; consumers need a migration.
    records = []
    seen_ids = set()
    for event, entry in ET.iterparse(RES / "JMdict", events=("end",)):
        if entry.tag != "entry": continue
        words = [x.text for x in entry.findall("./k_ele/keb") if x.text]
        elements = [r for r in entry.findall("./r_ele") if r.findtext("reb")]
        readings = [r.findtext("reb") for r in elements]
        word = words[0] if words else (readings[0] if readings else "")
        if not word: entry.clear(); continue
        seq = (entry.findtext("ent_seq") or "").strip()
        if not re.fullmatch(r"[1-9][0-9]*", seq):
            raise ValueError(f"Invalid JMdict ent_seq for {word!r}: {seq!r}")
        entry_id = f"jmdict:{seq}"
        if entry_id in seen_ids:
            raise ValueError(f"Duplicate JMdict ent_seq: {seq}")
        seen_ids.add(entry_id)

        # A kana-only sense must explicitly include this reading and spelling
        # when it has stagr/stagk restrictions. It is evidence of a kana form,
        # not proof that the CSV and JMdict senses have the same meaning.
        def kana_sense(spelling, reading):
            for sense in entry.findall("./sense"):
                misc = [x.text or '' for x in sense.findall('misc')]
                if not any('word usually written using kana alone' in x for x in misc):
                    continue
                rs = [x.text for x in sense.findall('stagr')]
                ks = [x.text for x in sense.findall('stagk')]
                if (not rs or reading in rs) and (not ks or spelling in ks):
                    return True
            return False

        def suru_sense(spelling, reading):
            # JMdict omits repeated POS on later senses; inherit the last one.
            pos = []
            for sense in entry.findall('./sense'):
                explicit = [x.text or '' for x in sense.findall('pos')]
                if explicit:
                    pos = explicit
                rs = [x.text for x in sense.findall('stagr')]
                ks = [x.text for x in sense.findall('stagk')]
                if (not rs or reading in rs) and (not ks or spelling in ks) and any(
                    'takes the aux. verb suru' in p for p in pos
                ):
                    return True
            return False

        forms = []
        for r in elements:
            reading = r.findtext('reb')
            restrictions = [x.text for x in r.findall('re_restr')]
            compatible = [] if r.find('re_nokanji') is not None else [w for w in words if not restrictions or w in restrictions]
            # A no-kanji entry is itself written in its reading.
            if not words:
                compatible = [reading]
            if r.find('re_nokanji') is not None or any(kana_sense(w, reading) for w in compatible):
                if reading not in compatible:
                    compatible.append(reading)
            by_word = {}
            kana_words = [w for w in compatible if kana_sense(w, reading)]
            suru_words = [w for w in compatible if suru_sense(w, reading)]
            for spelling in compatible:
                direct = entry_level(levels, spelling, reading, suru=spelling in suru_words)
                kana = entry_level(levels, reading, reading) if spelling in kana_words else 0
                by_word[spelling] = max(direct, kana)
            form = {'reading': reading, 'spellings': compatible, 'levels': by_word}
            if kana_words: form['kanaSpellings'] = kana_words
            if suru_words: form['suruSpellings'] = suru_words
            forms.append(form)
        def valid_primary(r):
            if not words:
                return r.findtext('reb') == word
            if r.find('re_nokanji') is not None:
                return False
            restrictions = [x.text for x in r.findall('re_restr')]
            return not restrictions or word in restrictions
        eligible = [f for r, f in zip(elements, forms) if valid_primary(r)]
        displayed = eligible[0]['reading'] if eligible else ''
        # Only English glosses (unmarked glosses default to English in JMdict).
        english_glosses = []
        for gloss in entry.findall("./sense/gloss"):
            language = gloss.attrib.get("{http://www.w3.org/XML/1998/namespace}lang")
            text = (gloss.text or "").strip()
            if text and (language is None or language == "eng"):
                english_glosses.append(text)
        record = {"id": entry_id, "word": word, "furigana": displayed,
                  "alternatives": words[1:] + [r for i, r in enumerate(readings)
                                                if not (eligible and i == forms.index(eligible[0]))],
                  "meaning": "; ".join(english_glosses),
                  "jlpt": eligible[0]['levels'][word] if eligible else 0,
                  "readingForms": forms}
        # Needed to identify older records built with the first (possibly
        # incompatible) reading without altering their persisted content.
        if any(r.find('re_nokanji') is not None or r.find('re_restr') is not None for r in elements):
            record['readingRestricted'] = True
        if readings and readings[0] != displayed:
            record['sourceFurigana'] = readings[0]
        records.append(record)
        entry.clear()
    return records


def korean():
    # Kengdic is the Korean-English source. The XML resources/ files are the
    # Korean-Korean Basic Dictionary and must not be used for the app cards.
    levels = {}
    with (RES / "topik.tsv").open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f, delimiter="\t"):
            word = re.sub(r"\d+$", "", (row.get("word") or "").strip())
            level = (row.get("topik_level") or "").strip()
            if word and level in ("A", "B"):
                rank = 1 if level == "A" else 2
                levels[word] = min(levels.get(word, rank), rank)

    records = []
    with (RES / "kengdic.tsv").open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f, delimiter="\t"):
            word = (row.get("surface") or "").strip()
            meaning = (row.get("gloss") or "").strip()
            if not word or not meaning:
                continue
            records.append({
                "id": str(row.get("id") or stable_id("ko", word, meaning)),
                "word": word,
                "hanja": (row.get("hanja") or "").strip() or None,
                "meaning": meaning,
                "topik": levels.get(re.sub(r"\d+$", "", word), 0)
            })
    return records


def sha256_file(path):
    digest = hashlib.sha256()
    with path.open('rb') as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def japanese_manifest(target):
    # The uncompressed digest is reproducible even though gzip timestamps vary.
    with gzip.open(target, 'rb') as source:
        data_hash = hashlib.sha256(source.read()).hexdigest()
    return {'version': 1, 'jmdict_sha256': sha256_file(RES / 'JMdict'),
            'jlpt_csv_sha256': sha256_file(JLPT_CSV),
            'builder_sha256': sha256_file(Path(__file__)),
            'jlpt_levels_sha256': sha256_file(ROOT / 'scripts' / 'jlpt_levels.py'),
            'dictionary_json_sha256': data_hash}


def write(lang, records):
    target = OUT / f"{lang}.json.gz"
    with gzip.open(target, "wt", encoding="utf-8", compresslevel=9) as f:
        json.dump(records, f, ensure_ascii=False, separators=(",", ":"))
    if lang == 'jp':
        (OUT / 'jp-manifest.json').write_text(
            json.dumps(japanese_manifest(target), indent=2, sort_keys=True) + '\n', encoding='utf-8')
    print(lang, len(records), target, target.stat().st_size // 1024, "KiB")

if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    write("cn", chinese())
    write("jp", japanese())
    write("ko", korean())

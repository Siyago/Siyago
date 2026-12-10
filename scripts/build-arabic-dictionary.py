#!/usr/bin/env python3
"""Build a filtered Arabic game dictionary from openly licensed lexical data."""
from __future__ import annotations

import gzip
import json
import re
import unicodedata
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_FILE = ROOT / "data" / "words.json"
WORDNET_URL = "https://raw.githubusercontent.com/Salah-Sal/arabic-wordnet-v4/main/output/awn4.xml.gz"
FREQUENCY_URL = "https://raw.githubusercontent.com/Luraty/language-packs/main/languages/ar/out/frequency.txt"

STOPWORDS = set("""
في من على أن إن ان إلى الى عن مع ما لا لم لن قد كل كما أو او و ثم بل هل هو هي هم هن هذا هذه ذلك تلك
الذي التي الذين اللاتي كان كانت يكون تكون كنت كنا كانوا لها له لهم بها به فيها فيه هنا هناك حيث إذا اذا إذ
بعد قبل بين خلال حتى منذ لدى عند بعض جميع غير أكثر اكثر أقل اقل جدا ربما فقط أيضا ايضا أنت انت أنا انا
نحن أنتم انتم كما متى أين اين كيف لماذا ماذا الذيان اللتان اللذين اللاتي
""".split())

PROPER_NAMES_AND_PLACES = set("""
محمد أحمد احمد محمود علي عمر حسن حسين خالد زيد أنس انس آدم ادم وائل إلياس الياس إسحق اسحق زكي
صالح سعود عبد الله عبدالله إبراهيم ابراهيم يوسف موسى عيسى نوح يونس سليمان داود إسماعيل اسماعيل
إسحاق اسحاق طلال عائشة عايشه هيفاء معاذ مرتضى مقتدى ترامب بايدن نتنياهو بوتين
مصر فلسطين إسرائيل اسرائيل لبنان سوريا سورية العراق الأردن الاردن السعودية الإمارات الامارات
قطر الكويت البحرين عمان اليمن ليبيا تونس الجزائر المغرب السودان تركيا إيران ايران روسيا أوكرانيا
الصين فرنسا ألمانيا المانيا أوروبا اوروبا واشنطن موسكو
""".split())

def strip_diacritics(value: str) -> str:
    value = unicodedata.normalize("NFKC", value)
    return "".join(ch for ch in value if ch != "\u0640" and unicodedata.category(ch) != "Mn").strip()

def normalize(value: str) -> str:
    value = strip_diacritics(value).lower()
    value = re.sub(r"[أإآ]", "ا", value)
    value = re.sub(r"[ؤئ]", "ء", value)
    value = value.replace("ة", "ه")
    return value

def is_single_arabic_word(value: str) -> bool:
    if not value or len(value) < 2 or len(value) > 16:
        return False
    if any(ch.isspace() for ch in value):
        return False
    for ch in value:
        if not unicodedata.category(ch).startswith("L"):
            return False
        if "ARABIC" not in unicodedata.name(ch, ""):
            return False
    return True

def download(url: str, destination: Path) -> None:
    request = urllib.request.Request(url, headers={"User-Agent": "SiyagoDictionaryBuilder/1.0"})
    with urllib.request.urlopen(request, timeout=120) as response, destination.open("wb") as output:
        while True:
            chunk = response.read(1024 * 1024)
            if not chunk:
                break
            output.write(chunk)

def main() -> None:
    with DATA_FILE.open(encoding="utf-8") as handle:
        current = json.load(handle)

    temp_xml = ROOT / "awn4.xml.gz"
    temp_frequency = ROOT / "arabic-frequency.txt"
    download(WORDNET_URL, temp_xml)
    download(FREQUENCY_URL, temp_frequency)

    wordnet_by_key: dict[str, str] = {}
    pos_by_key: dict[str, set[str]] = {}
    with gzip.open(temp_xml, "rb") as source:
        for _, element in ET.iterparse(source, events=("end",)):
            if element.tag == "LexicalEntry":
                lemma = element.find("Lemma")
                if lemma is not None:
                    raw = strip_diacritics(lemma.attrib.get("writtenForm", ""))
                    pos = lemma.attrib.get("partOfSpeech", "")
                    if is_single_arabic_word(raw):
                        key = normalize(raw)
                        if key and key not in STOPWORDS and key not in {normalize(x) for x in PROPER_NAMES_AND_PLACES}:
                            previous = wordnet_by_key.get(key)
                            # Prefer standard Arabic spellings with hamza and ta marbuta.
                            score = sum(raw.count(ch) for ch in "أإآؤئءة")
                            previous_score = sum(previous.count(ch) for ch in "أإآؤئءة") if previous else -1
                            if previous is None or score > previous_score:
                                wordnet_by_key[key] = raw
                            pos_by_key.setdefault(key, set()).add(pos)
                element.clear()

    # Keep the existing starter words, but restore canonical spellings when WordNet supplies them.
    words: list[str] = []
    seen: set[str] = set()
    for original in current.get("words", []):
        raw = strip_diacritics(str(original))
        key = normalize(raw)
        if not key or key in seen:
            continue
        words.append(wordnet_by_key.get(key, raw))
        seen.add(key)

    added = 0
    for key, raw in sorted(wordnet_by_key.items(), key=lambda item: item[1]):
        if key not in seen:
            words.append(raw)
            seen.add(key)
            added += 1

    # Restore the old daily pool to canonical spellings first.
    old_daily = current.get("dailyWords", [])
    legacy_map: dict[str, str] = {}
    for raw in words:
        legacy = strip_diacritics(raw).lower()
        legacy = re.sub(r"[أإآ]", "ا", legacy)
        legacy = legacy.replace("ؤ", "و").replace("ئ", "ي").replace("ة", "ه").replace("ى", "ي")
        legacy_map.setdefault(legacy, raw)

    daily: list[str] = []
    daily_seen: set[str] = set()
    for item in old_daily:
        legacy = strip_diacritics(str(item)).lower()
        legacy = re.sub(r"[أإآ]", "ا", legacy)
        legacy = legacy.replace("ؤ", "و").replace("ئ", "ي").replace("ة", "ه").replace("ى", "ي")
        candidate = legacy_map.get(legacy, strip_diacritics(str(item)))
        key = normalize(candidate)
        if key in seen and key not in daily_seen:
            daily.append(wordnet_by_key.get(key, candidate))
            daily_seen.add(key)

    # Add common, dictionary-backed words from the licensed Leipzig frequency list.
    with temp_frequency.open(encoding="utf-8") as handle:
        for line in handle:
            candidate = strip_diacritics(line.strip())
            if not is_single_arabic_word(candidate) or len(candidate) < 3:
                continue
            key = normalize(candidate)
            if key not in seen or key in daily_seen or key in STOPWORDS:
                continue
            if key in {normalize(x) for x in PROPER_NAMES_AND_PLACES}:
                continue
            if not (pos_by_key.get(key, set()) & {"n", "v", "a", "s", "r"}):
                continue
            daily.append(wordnet_by_key.get(key, candidate))
            daily_seen.add(key)
            if len(daily) >= 5000:
                break

    # Retain the original daily set if a source refresh ever yields fewer candidates.
    if len(daily) < len(old_daily):
        raise RuntimeError("The rebuilt daily pool unexpectedly lost existing entries.")

    current.update({
        "source": "Project starter vocabulary plus Arabic WordNet 4.1 and Leipzig Arabic frequency data.",
        "attribution": "Arabic WordNet 4.1 by Salah Abdo, derived from Open English WordNet and Princeton WordNet, CC BY 4.0; Leipzig Corpora Collection Arabic newswire via Luraty language-packs, CC BY 4.0.",
        "license": "CC BY 4.0",
        "changes": "Rebuilt from single-word Arabic lexical entries; removed diacritics, multiword entries, non-Arabic forms, selected function words and named entities; restored canonical spelling where available. Daily pool combines the existing starter set with frequent dictionary-backed words.",
        "sourceUrl": "https://github.com/Salah-Sal/arabic-wordnet-v4",
        "corpusUrl": "https://github.com/Luraty/language-packs",
        "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
        "wordnetUrl": "https://github.com/Salah-Sal/arabic-wordnet-v4",
        "wordnetLicense": "CC BY 4.0",
        "wordnetAttribution": "Salah Abdo, Arabic WordNet 4.1; derived from Open English WordNet and Princeton WordNet.",
        "words": words,
        "dailyWords": daily,
    })

    DATA_FILE.write_text(json.dumps(current, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    temp_xml.unlink(missing_ok=True)
    temp_frequency.unlink(missing_ok=True)
    print(f"Dictionary words: {len(words)} (added {added})")
    print(f"Daily candidates: {len(daily)}")
    print("Arabic spelling normalization preserves ى/ي and only equates hamza-on-alif and ة/ه.")

if __name__ == "__main__":
    main()

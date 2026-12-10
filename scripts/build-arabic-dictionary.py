#!/usr/bin/env python3
"""Build a filtered Arabic game dictionary from openly licensed lexical data.
The rebuild keeps one canonical entry per spelling-equivalence key."""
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
    return value.replace("ة", "ه")

def legacy_normalize(value: str) -> str:
    value = strip_diacritics(value).lower()
    value = re.sub(r"[أإآ]", "ا", value)
    return value.replace("ؤ", "و").replace("ئ", "ي").replace("ة", "ه").replace("ى", "ي")

def is_single_arabic_word(value: str) -> bool:
    if not value or len(value) < 2 or len(value) > 16 or any(ch.isspace() for ch in value):
        return False
    return all(unicodedata.category(ch).startswith("L") and "ARABIC" in unicodedata.name(ch, "") for ch in value)

def download(url: str, destination: Path) -> None:
    request = urllib.request.Request(url, headers={"User-Agent": "SiyagoDictionaryBuilder/1.0"})
    with urllib.request.urlopen(request, timeout=120) as response, destination.open("wb") as output:
        while True:
            chunk = response.read(1024 * 1024)
            if not chunk:
                break
            output.write(chunk)

PROPER_KEYS = {normalize(word) for word in PROPER_NAMES_AND_PLACES}

def main() -> None:
    with DATA_FILE.open(encoding="utf-8") as handle:
        current = json.load(handle)

    temp_xml = ROOT / "awn4.xml.gz"
    temp_frequency = ROOT / "arabic-frequency.txt"
    download(WORDNET_URL, temp_xml)
    download(FREQUENCY_URL, temp_frequency)

    wordnet_words: dict[str, set[str]] = {}
    pos_by_word: dict[str, set[str]] = {}
    with gzip.open(temp_xml, "rb") as source:
        for _, element in ET.iterparse(source, events=("end",)):
            if element.tag == "LexicalEntry":
                lemma = element.find("Lemma")
                if lemma is not None:
                    raw = strip_diacritics(lemma.attrib.get("writtenForm", ""))
                    pos = lemma.attrib.get("partOfSpeech", "")
                    key = normalize(raw)
                    if is_single_arabic_word(raw) and key and key not in STOPWORDS and key not in PROPER_KEYS:
                        wordnet_words.setdefault(raw, set()).add(key)
                        pos_by_word.setdefault(raw, set()).add(pos)
                element.clear()

    # Preserve distinct dictionary spellings in storage. Normalization is for guesses only.
    words: list[str] = []
    seen_exact: set[str] = set()
    for original in current.get("words", []):
        raw = strip_diacritics(str(original))
        if is_single_arabic_word(raw) and raw not in seen_exact:
            words.append(raw)
            seen_exact.add(raw)

    added = 0
    seen_normalized = {normalize(word) for word in words}
    canonical_by_key = {normalize(word): word for word in words}
    for raw in sorted(wordnet_words):
        key = normalize(raw)
        if raw not in seen_exact and key not in seen_normalized:
            words.append(raw)
            seen_exact.add(raw)
            seen_normalized.add(key)
            canonical_by_key[key] = raw
            added += 1

    # Restore the existing daily pool to the original spelling where possible.
    legacy_map: dict[str, str] = {}
    for raw in words:
        legacy_map.setdefault(legacy_normalize(raw), raw)

    daily: list[str] = []
    daily_seen: set[str] = set()
    for item in current.get("dailyWords", []):
        raw_item = strip_diacritics(str(item))
        candidate = legacy_map.get(legacy_normalize(raw_item), raw_item)
        key = normalize(candidate)
        canonical = canonical_by_key.get(key)
        if canonical and key not in daily_seen:
            daily.append(canonical)
            daily_seen.add(key)

    # Add frequent, single-word entries that are also present in the lexical database.
    with temp_frequency.open(encoding="utf-8") as handle:
        for line in handle:
            candidate = strip_diacritics(line.strip())
            if not is_single_arabic_word(candidate) or len(candidate) < 3:
                continue
            key = normalize(candidate)
            if key not in canonical_by_key or key in daily_seen or key in STOPWORDS or key in PROPER_KEYS:
                continue
            if not (pos_by_word.get(candidate, set()) & {"n", "v", "a", "s", "r"}):
                continue
            daily.append(canonical_by_key[key])
            daily_seen.add(key)
            if len(daily) >= 5000:
                break

    if len(daily) < len(current.get("dailyWords", [])):
        raise RuntimeError("The rebuilt daily pool unexpectedly lost existing entries.")

    current.update({
        "source": "Project starter vocabulary plus Arabic WordNet 4.1 and Leipzig Arabic frequency data.",
        "attribution": "Arabic WordNet 4.1 by Salah Abdo, derived from Open English WordNet and Princeton WordNet, CC BY 4.0; Leipzig Corpora Collection Arabic newswire via Luraty language-packs, CC BY 4.0.",
        "license": "CC BY 4.0",
        "changes": "Filtered to single-word Arabic lexical entries; removed diacritics, multiword entries, non-Arabic forms, selected function words and named entities. Distinct spellings remain separate in storage; spelling normalization is applied only when comparing guesses. The daily pool combines the existing starter set with frequent dictionary-backed words.",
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
    print("Distinct canonical spellings are retained; normalization is used only for matching guesses.")

if __name__ == "__main__":
    main()

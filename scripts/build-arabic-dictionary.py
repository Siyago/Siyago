#!/usr/bin/env python3
"""Build a filtered Arabic game dictionary from openly licensed lexical data.
The rebuild keeps one canonical entry per spelling-equivalence key and rebuilds the daily pool from the curated seed."""
from __future__ import annotations

import csv
import gzip
import json
import re
import unicodedata
import urllib.request
from urllib.parse import urljoin
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_FILE = ROOT / "data" / "words.json"
WORDNET_URL = "https://raw.githubusercontent.com/Salah-Sal/arabic-wordnet-v4/main/output/awn4.xml.gz"
SHIBERU_PAGE_URL = "https://shiberu.app/arabic-frequency-list"
SHIBERU_URL = "https://shiberu.app/ar-frequency-latest.tsv"
WIKIDATA_LEMMAS_URL = "https://raw.githubusercontent.com/Luraty/language-packs/main/languages/ar/out/lemmas.tsv"

STOPWORDS = set("""
في من على أن إن ان إلى الى عن مع ما لا لم لن قد كل كما أو او و ثم بل هل هو هي هم هن هذا هذه ذلك تلك
الذي التي الذين اللاتي كان كانت يكون تكون كنت كنا كانوا لها له لهم بها به فيها فيه هنا هناك حيث إذا اذا إذ
بعد قبل بين خلال حتى منذ لدى عند بعض جميع غير أكثر اكثر أقل اقل جدا ربما فقط أيضا ايضا أنت انت أنا انا
نحن أنتم انتم كما متى أين اين كيف لماذا ماذا الذيان اللتان اللذين اللاتي لكن يمكن اليوم أمس الآن لما لقد
بسبب مهما أيها أيتها هذان هذين هاتان هاتين هؤلاء أولئك ذاك تلكم همها هنهن بهما لهما بكم لكم منا عنا
إلينا علينا لديها لديهم لديكم عنهم عنهن فيهما حيثما أينما كيفما إذن ليس يتم حين هما نعم لذلك بينما كذلك دائما لكي شكرا أولا غالبا
منها منهم إليهم إليهن عليها عليهما معها معه عنده عندها عندهم لديكم لديهن لديها لدينا لديكما لديها هناك هنا الآن

""".split())

PROPER_NAMES_AND_PLACES = set("""
محمد أحمد احمد محمود علي عمر حسن حسين خالد زيد أنس انس آدم ادم وائل إلياس الياس إسحق اسحق زكي
صالح سعود عبد الله عبدالله إبراهيم ابراهيم يوسف موسى عيسى نوح يونس سليمان داود إسماعيل اسماعيل
إسحاق اسحاق طلال عائشة عايشه هيفاء معاذ مرتضى مقتدى ترامب بايدن نتنياهو بوتين
مصر فلسطين إسرائيل اسرائيل لبنان سوريا سورية العراق الأردن الاردن السعودية الإمارات الامارات
قطر الكويت البحرين عمان اليمن ليبيا تونس الجزائر المغرب السودان تركيا إيران ايران روسيا أوكرانيا
الصين صين فرنسا ألمانيا المانيا أوروبا اوروبا واشنطن موسكو الهند عراق جيبوتي الفجيرة مصري سعودي عراقي سوري لبناني فلسطيني أمريكي امريكي صيني هندي تركي فرنسي روسي أوروبي اوروبي
القاهرة الاسكندرية الإسكندرية الرياض جدة الدمام مكة المدينة المنورة أبوظبي دبي الدوحة مسقط صنعاء عدن طرابلس الخرطوم بيروت دمشق بغداد عمان طهران إسطنبول لندن باريس نيويورك بكين زامبيا نوال حميدة الموساد القدس رام الله المنامة الرباط الجزائر الدار البيضاء مراكش
""".split())

def strip_diacritics(value: str) -> str:
    value = unicodedata.normalize("NFKC", value)
    return "".join(ch for ch in value if ch != "\u0640" and unicodedata.category(ch) != "Mn").strip()

def normalize(value: str) -> str:
    value = strip_diacritics(value).lower()
    value = re.sub(r"[أإآ]", "ا", value)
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

    # Wikidata Lexemes supplies MSA lemma mappings under CC0. Keep only
    # canonical single-word lemmas supported by multiple distinct forms.
    temp_lemmas = ROOT / "arabic-lemmas.tsv"
    download(WIKIDATA_LEMMAS_URL, temp_lemmas)
    wikidata_forms: dict[str, set[str]] = {}
    with temp_lemmas.open(encoding="utf-8") as source:
        for line in source:
            columns = line.rstrip("\n").split("\t")
            if len(columns) < 2:
                continue
            form = strip_diacritics(columns[0])
            if not is_single_arabic_word(form):
                continue
            for raw_lemma in columns[1:]:
                lemma = strip_diacritics(raw_lemma)
                key = normalize(lemma)
                if is_single_arabic_word(lemma) and key not in STOPWORDS and key not in PROPER_KEYS:
                    wikidata_forms.setdefault(lemma, set()).add(form)

    temp_xml = ROOT / "awn4.xml.gz"
    download(WORDNET_URL, temp_xml)

    wordnet_words: dict[str, set[str]] = {}
    pos_by_word: dict[str, set[str]] = {}
    sense_count_by_word: dict[str, int] = {}
    with gzip.open(temp_xml, "rb") as source:
        for _, element in ET.iterparse(source, events=("end",)):
            if element.tag == "LexicalEntry":
                lemma = element.find("Lemma")
                if lemma is not None:
                    raw = strip_diacritics(lemma.attrib.get("writtenForm", ""))
                    pos = lemma.attrib.get("partOfSpeech", "")
                    sense_count = len(element.findall("Sense"))
                    key = normalize(raw)
                    if is_single_arabic_word(raw) and key and key not in STOPWORDS and key not in PROPER_KEYS:
                        wordnet_words.setdefault(raw, set()).add(key)
                        pos_by_word.setdefault(raw, set()).add(pos)
                        sense_count_by_word[raw] = max(sense_count_by_word.get(raw, 0), sense_count)
                element.clear()

    # Shiberu publishes a 50,000-entry MSA dictionary-form frequency list.
    # It excludes personal names and blends web, forums, subtitles and captions.
    temp_shiberu = ROOT / "shiberu-frequency.tsv"
    shiberu_rows: list[str] = []
    used_shiberu = False
    try:
        page_request = urllib.request.Request(SHIBERU_PAGE_URL, headers={"User-Agent": "SiyagoDictionaryBuilder/1.0"})
        with urllib.request.urlopen(page_request, timeout=60) as page_response:
            page_html = page_response.read().decode("utf-8", errors="replace")
        tsv_links = re.findall(r"""href=["']([^"']+\.tsv(?:\?[^"']*)?)["']""", page_html, flags=re.IGNORECASE)
        download_url = next((urljoin(SHIBERU_PAGE_URL, link) for link in tsv_links if not link.endswith(".gz")), SHIBERU_URL)
        download(download_url, temp_shiberu)
        with temp_shiberu.open(encoding="utf-8-sig", newline="") as source:
            reader = csv.DictReader(source, delimiter="\t")
            fields = {field.strip().lower(): field for field in (reader.fieldnames or [])}
            lemma_field = fields.get("lemma") or fields.get("word")
            rank_field = fields.get("rank")
            if not lemma_field:
                raise ValueError(f"Unexpected Shiberu TSV columns: {reader.fieldnames}")
            ranked_rows = []
            for row in reader:
                raw = strip_diacritics(row.get(lemma_field, ""))
                key = normalize(raw)
                if is_single_arabic_word(raw) and len(raw) >= 3 and key not in STOPWORDS and key not in PROPER_KEYS:
                    try:
                        rank = int(row.get(rank_field, "999999")) if rank_field else 999999
                    except (TypeError, ValueError):
                        rank = 999999
                    ranked_rows.append((rank, raw))
            ranked_rows.sort(key=lambda item: (item[0], item[1]))
            shiberu_rows = [raw for _, raw in ranked_rows]
        if not shiberu_rows:
            raise ValueError("Shiberu TSV did not contain usable Arabic dictionary forms.")
        used_shiberu = True
        print(f"Shiberu dictionary forms loaded: {len(shiberu_rows)} from {download_url}")
    except Exception as error:
        print(f"Shiberu list unavailable; using WordNet daily candidates: {error}")

    # Preserve distinct dictionary spellings in storage. Normalization is for guesses only.
    words: list[str] = []
    seen_exact: set[str] = set()
    for original in current.get("words", []):
        raw = strip_diacritics(str(original))
        if is_single_arabic_word(raw) and raw not in seen_exact:
            words.append(raw)
            seen_exact.add(raw)

    added = 0
    wikidata_added = 0
    seen_normalized = {normalize(word) for word in words}
    canonical_by_key = {normalize(word): word for word in words}

    # Wikidata's MSA lexemes add dictionary lemmas not covered by WordNet.
    # Requiring multiple attested forms reduces noisy one-off mappings.
    for raw, forms in sorted(wikidata_forms.items()):
        key = normalize(raw)
        if len(forms) >= 2 and raw not in seen_exact and key not in seen_normalized and 2 <= len(raw) <= 16:
            words.append(raw)
            seen_exact.add(raw)
            seen_normalized.add(key)
            canonical_by_key[key] = raw
            wikidata_added += 1

    for raw in sorted(wordnet_words):
        key = normalize(raw)
        if raw not in seen_exact and key not in seen_normalized:
            words.append(raw)
            seen_exact.add(raw)
            seen_normalized.add(key)
            canonical_by_key[key] = raw
            added += 1

    shiberu_added = 0
    for raw in shiberu_rows:
        key = normalize(raw)
        if key not in seen_normalized and len(words) < 50000:
            words.append(raw)
            seen_exact.add(raw)
            seen_normalized.add(key)
            canonical_by_key[key] = raw
            shiberu_added += 1

    starter_count = int(current.get("starterWordCount", min(4675, len(current.get("words", [])))))
    starter_daily_count = int(current.get("starterDailyCount", min(370, len(current.get("dailyWords", [])))))
    starter_keys = {normalize(word) for word in current.get("words", [])[:starter_count]}

    # Restore the existing daily pool to the original spelling where possible.
    legacy_map: dict[str, str] = {}
    for raw in words:
        legacy_map.setdefault(legacy_normalize(raw), raw)

    daily: list[str] = []
    daily_seen: set[str] = set()
    for item in current.get("dailyWords", [])[:starter_daily_count]:
        raw_item = strip_diacritics(str(item))
        candidate = legacy_map.get(legacy_normalize(raw_item), raw_item)
        key = normalize(candidate)
        canonical = canonical_by_key.get(key)
        if canonical and key not in daily_seen:
            daily.append(canonical)
            daily_seen.add(key)

    if used_shiberu:
        # Shiberu's list is already ranked by frequency and contains dictionary forms.
        daily_candidates = shiberu_rows
    else:
        # Fallback: prioritize WordNet entries with multiple senses.
        daily_candidates = [
            raw for raw, pos_set in sorted(
                pos_by_word.items(),
                key=lambda item: (-sense_count_by_word.get(item[0], 0), len(item[0]), item[0])
            )
            if pos_set & {"n", "v", "a", "s"}
        ]

    for raw in daily_candidates:
        key = normalize(raw)
        if key in daily_seen or key in starter_keys or key in STOPWORDS or key in PROPER_KEYS or len(raw) < 3 or len(raw) > 12:
            continue
        canonical = canonical_by_key.get(key)
        if canonical:
            daily.append(canonical)
            daily_seen.add(key)
            if len(daily) >= 5000:
                break

    if len(daily) < len(current.get("dailyWords", [])):
        raise RuntimeError("The rebuilt daily pool unexpectedly lost existing entries.")

    current.update({
        "source": "Project starter vocabulary, Arabic WordNet 4.1, Wikidata Arabic Lexemes, Leipzig source attribution, and the Shiberu Arabic MSA frequency list when available.",
        "attribution": "Arabic WordNet by Salah Abdo, derived from Open English WordNet and Princeton WordNet, CC BY 4.0; Wikidata Arabic Lexemes via Luraty language-packs, CC0 1.0; original starter frequency data from Leipzig Corpora Collection via Luraty language-packs, CC BY 4.0; Shiberu Arabic Word Frequency List 2026 by Shiberu, CC BY-SA 4.0 when downloaded successfully.",
        "license": "CC BY-SA 4.0" if used_shiberu else "CC BY 4.0",
        "changes": "Filtered to single-word Arabic lexical entries; removed diacritics, multiword entries, non-Arabic forms, selected function words and named entities. Added Wikidata MSA lemmas only when supported by at least two distinct inflected forms. Distinct spellings remain separate in storage; spelling normalization is applied only when comparing guesses. When available, the daily pool uses Shiberu dictionary forms ranked by frequency, excluding the original newswire seed; otherwise it falls back to WordNet lexical entries.",
        "sourceUrl": "https://github.com/Salah-Sal/arabic-wordnet-v4",
        "corpusUrl": "https://github.com/Luraty/language-packs",
        "wikidataLexemesUrl": "https://github.com/Luraty/language-packs/blob/main/languages/ar/SOURCES.md",
        "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0/" if used_shiberu else "https://creativecommons.org/licenses/by/4.0/",
        "wordnetUrl": "https://github.com/Salah-Sal/arabic-wordnet-v4",
        "wordnetLicense": "CC BY 4.0",
        "wordnetAttribution": "Salah Abdo, Arabic WordNet 4.1; derived from Open English WordNet and Princeton WordNet.",
        "shiberuUrl": "https://shiberu.app/arabic-frequency-list",
        "shiberuLicense": "CC BY-SA 4.0" if used_shiberu else None,
        "shiberuAttribution": "Shiberu Arabic Word Frequency List 2026 by Shiberu, licensed under CC BY-SA 4.0." if used_shiberu else None,
        "starterWordCount": starter_count,
        "starterDailyCount": starter_daily_count,
        "words": words,
        "dailyWords": daily,
    })

    DATA_FILE.write_text(json.dumps(current, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    temp_xml.unlink(missing_ok=True)
    temp_lemmas.unlink(missing_ok=True)
    temp_shiberu.unlink(missing_ok=True)
    print(f"Dictionary words: {len(words)} (WordNet: {added}; Wikidata: {wikidata_added}; Shiberu: {shiberu_added})")
    print(f"Daily candidates: {len(daily)}")
    print("Distinct canonical spellings are retained; daily words use the ranked MSA dictionary list when available.")

if __name__ == "__main__":
    main()

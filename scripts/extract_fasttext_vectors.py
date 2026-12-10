#!/usr/bin/env python3
"""Extract only Siyago vocabulary rows from the official Arabic fastText .vec file."""
import argparse, base64, json, re, unicodedata
from pathlib import Path
import numpy as np

def normalize(value):
    value = unicodedata.normalize("NFKC", str(value or ""))
    value = re.sub(r"[ًٌٍَُِّْـٰ]", "", value)
    return re.sub(r"\s+", " ", value).strip().lower()

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--vectors", required=True, help="Path to wiki.ar.vec")
    parser.add_argument("--words", default="data/words.json")
    parser.add_argument("--output", default="data/fasttext-vectors.json")
    args = parser.parse_args()

    source = json.loads(Path(args.words).read_text(encoding="utf-8"))
    words, seen = [], set()
    for raw in source["words"]:
        word = unicodedata.normalize("NFKC", str(raw)).strip()
        key = normalize(word)
        if len(key) >= 2 and key not in seen:
            words.append(word)
            seen.add(key)

    wanted = set(words)
    found = {}
    with open(args.vectors, "r", encoding="utf-8", errors="replace") as stream:
        header = stream.readline().strip().split()
        if len(header) != 2:
            raise RuntimeError("Invalid fastText vector header.")
        vocabulary_size, dimensions = map(int, header)
        for line in stream:
            token, separator, values = line.rstrip().partition(" ")
            if separator and token in wanted:
                vector = np.fromstring(values, sep=" ", dtype=np.float32)
                if vector.shape == (dimensions,) and np.isfinite(vector).all():
                    found[token] = vector
                    if len(found) == len(wanted):
                        break

    # Multiword dictionary entries are represented by the mean of their known component words.
    for word in words:
        if word in found or " " not in word:
            continue
        parts = [found[part] for part in word.split() if part in found]
        if parts:
            found[word] = np.mean(parts, axis=0, dtype=np.float32)

    packed = bytearray()
    scales = []
    output_words = []
    for word in words:
        vector = found.get(word)
        if vector is None:
            continue
        maximum = float(np.max(np.abs(vector)))
        scale = maximum / 127.0 if maximum > 0 else 1.0
        quantized = np.clip(np.rint(vector / scale), -127, 127).astype(np.int8)
        packed.extend(quantized.tobytes())
        scales.append(scale)
        output_words.append(word)

    result = {
        "schema": 1,
        "model": "fastText wiki.ar 300d (Facebook Research)",
        "source": "https://dl.fbaipublicfiles.com/fasttext/vectors-wiki/wiki.ar.zip",
        "dimensions": dimensions,
        "sourceVocabularySize": vocabulary_size,
        "dictionarySize": len(words),
        "wordCount": len(output_words),
        "coveragePercent": round(100 * len(output_words) / max(1, len(words)), 2),
        "encoding": "signed-int8-per-word-scale",
        "words": output_words,
        "scales": scales,
        "vectors": base64.b64encode(packed).decode("ascii"),
        "missingWords": [word for word in words if word not in found]
    }
    Path(args.output).parent.mkdir(parents=True, exist_ok=True)
    Path(args.output).write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(json.dumps({k: result[k] for k in ("model","dimensions","dictionarySize","wordCount","coveragePercent")}, ensure_ascii=False))

if __name__ == "__main__":
    main()

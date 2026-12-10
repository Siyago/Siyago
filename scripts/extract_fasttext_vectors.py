#!/usr/bin/env python3
"""Extract compact fastText Arabic Wiki vectors for Siyago's exact vocabulary."""
import argparse, base64, json, re, unicodedata
from pathlib import Path
import numpy as np
import fasttext

def normalize(value):
    value = unicodedata.normalize("NFKC", str(value or ""))
    value = re.sub(r"[ًٌٍَُِّْـٰ]", "", value)
    return re.sub(r"\s+", " ", value).strip().lower()

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    parser.add_argument("--words", default="data/words.json")
    parser.add_argument("--output", default="data/fasttext-vectors.json")
    args = parser.parse_args()

    data = json.loads(Path(args.words).read_text(encoding="utf-8"))
    words, seen = [], set()
    for raw in data["words"]:
        word = unicodedata.normalize("NFKC", str(raw)).strip()
        key = normalize(word)
        if len(key) >= 2 and key not in seen:
            words.append(word)
            seen.add(key)

    model = fasttext.load_model(args.model)
    dimensions = model.get_dimension()
    packed = bytearray()
    scales = []
    vocabulary = set(model.get_words())
    found = 0
    for word in words:
        vector = np.asarray(model.get_word_vector(word), dtype=np.float32)
        if vector.shape != (dimensions,) or not np.isfinite(vector).all():
            raise RuntimeError(f"Invalid vector for: {word}")
        maximum = float(np.max(np.abs(vector)))
        scale = maximum / 127.0 if maximum > 0 else 1.0
        quantized = np.clip(np.rint(vector / scale), -127, 127).astype(np.int8)
        packed.extend(quantized.tobytes())
        scales.append(scale)
        if word in vocabulary:
            found += 1

    result = {
        "schema": 1,
        "model": "fastText wiki.ar 300d (Facebook Research)",
        "source": "https://dl.fbaipublicfiles.com/fasttext/vectors-wiki/wiki.ar.zip",
        "dimensions": dimensions,
        "wordCount": len(words),
        "exactVocabularyHits": found,
        "encoding": "signed-int8-per-word-scale",
        "words": words,
        "scales": scales,
        "vectors": base64.b64encode(packed).decode("ascii")
    }
    Path(args.output).parent.mkdir(parents=True, exist_ok=True)
    Path(args.output).write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(json.dumps({k: result[k] for k in ("model","dimensions","wordCount","exactVocabularyHits")}, ensure_ascii=False))

if __name__ == "__main__":
    main()

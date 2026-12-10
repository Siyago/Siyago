#!/usr/bin/env python3
"""Evaluate fastText vectors on contextual associations, not synonym pairs."""
import argparse, base64, json, re, unicodedata
from pathlib import Path
import numpy as np

def normalize(value):
    value = unicodedata.normalize("NFKC", str(value or ""))
    value = re.sub(r"[ًٌٍَُِّْـٰ]", "", value)
    value = re.sub(r"[أإآ]", "ا", value)
    value = value.replace("ة", "ه")
    return re.sub(r"\\s+", " ", value).strip().lower()

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--vectors", default="data/fasttext-vectors.json")
    parser.add_argument("--benchmark", default="data/semantic-benchmark.json")
    parser.add_argument("--output", default="reports/fasttext-evaluation.json")
    args = parser.parse_args()

    payload = json.loads(Path(args.vectors).read_text(encoding="utf-8"))
    benchmark = json.loads(Path(args.benchmark).read_text(encoding="utf-8"))
    words = payload["words"]
    dimensions = int(payload["dimensions"])
    raw = np.frombuffer(base64.b64decode(payload["vectors"]), dtype=np.int8)
    matrix = raw.reshape(len(words), dimensions).astype(np.float32)
    scales = np.asarray(payload["scales"], dtype=np.float32)
    matrix *= scales[:, None]
    norms = np.linalg.norm(matrix, axis=1)
    matrix = matrix / np.maximum(norms[:, None], 1e-12)
    lookup = {normalize(word): i for i, word in enumerate(words)}

    reports, hits10, reciprocal_ranks = [], [], []
    for group in benchmark["groups"]:
        anchor_key = normalize(group["anchor"])
        if anchor_key not in lookup:
            continue
        anchor_index = lookup[anchor_key]
        scores = matrix @ matrix[anchor_index]
        scores[anchor_index] = -2
        order = np.argsort(-scores)
        ranks = {normalize(words[index]): rank + 1 for rank, index in enumerate(order)}
        related = []
        for word in group["related"]:
            rank = ranks.get(normalize(word))
            if rank is not None:
                related.append({"word": word, "rank": int(rank), "score": round(float(scores[lookup[normalize(word)]]), 6)})
                hits10.append(1 if rank <= 10 else 0)
                reciprocal_ranks.append(1.0 / rank)
        top = [{"word": words[i], "score": round(float(scores[i]), 6)} for i in order[:20]]
        reports.append({"anchor": group["anchor"], "top20": top, "relatedRanks": related})

    result = {
        "model": payload["model"],
        "vocabularySize": len(words),
        "dimensions": dimensions,
        "benchmarkGroups": len(reports),
        "positivePairs": len(hits10),
        "hitAt10": round(sum(hits10) / len(hits10), 4) if hits10 else None,
        "meanReciprocalRank": round(sum(reciprocal_ranks) / len(reciprocal_ranks), 4) if reciprocal_ranks else None,
        "groups": reports
    }
    Path(args.output).parent.mkdir(parents=True, exist_ok=True)
    Path(args.output).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: result[k] for k in ("vocabularySize","dimensions","benchmarkGroups","positivePairs","hitAt10","meanReciprocalRank")}, ensure_ascii=False))

if __name__ == "__main__":
    main()

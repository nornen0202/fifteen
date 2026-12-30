"""겹 밖 예측끼리 RMSE 차이를 짝지어 견준다. 모든 모델이 같은 묶음 재표집을 쓴다.

사용: python -m src.phase2.compare --out <json> --base 이름=<oof npz>:<예측 이름> [--base ...] 이름=<oof npz>:<예측 이름> ...
"""
import argparse
import json
import pathlib

import numpy as np

from ..validation.metrics import rmse
from ..validation.splits import SEED


def paired(y, group, p, q, boot: int = 10_000, seed: int = SEED) -> dict:
    """RMSE(p) - RMSE(q)와 사진 묶음 단위 재표집의 95% 구간."""
    y = np.asarray(y, float)
    _, g = np.unique(np.asarray(group), return_inverse=True)
    n, sp, sq = np.bincount(g), np.bincount(g, (y - p) ** 2), np.bincount(g, (y - q) ** 2)
    r, out = np.random.default_rng(seed), []
    for b in range(0, boot, 500):
        w = r.multinomial(len(n), np.full(len(n), 1 / len(n)), min(500, boot - b))
        m = w @ n
        out.append(np.sqrt((w @ sp) / m) - np.sqrt((w @ sq) / m))
    return {"diff": rmse(y, p) - rmse(y, q), "ci95": [float(v) for v in np.quantile(np.concatenate(out), [0.025, 0.975])]}


def read(spec: str) -> tuple[str, dict]:
    name, rest = spec.split("=", 1)
    path, key = rest.rsplit(":", 1)
    z = np.load(path)
    return name, {"ids": z["ids"], "y": z["y"], "group": z["group"], "p": z[key]}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True, type=pathlib.Path)
    ap.add_argument("--base", action="append", required=True)
    ap.add_argument("models", nargs="+")
    a = ap.parse_args()
    base, res = [read(s) for s in a.base], {"seed": SEED, "models": {}}
    for name, m in map(read, a.models):
        r = res["models"][name] = {}
        for bn, b in base:
            if not all((m[k] == b[k]).all() for k in ("ids", "y", "group")):
                raise ValueError(f"{name}과 {bn}의 사진 순서나 점수, 묶음이 다르다")
            d = r[bn] = paired(m["y"], m["group"], m["p"], b["p"])
            print(f"{name} - {bn}: {d['diff']:+.3f} [{d['ci95'][0]:+.3f}, {d['ci95'][1]:+.3f}]", flush=True)
    a.out.write_text(json.dumps(res, indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()

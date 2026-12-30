"""Pawpularity 라벨 잡음 하한: 사실상 같은 사진(해시 거리 기준)의 점수 차이로 계산한다.

사용: python -m src.validation.noise --train-csv <train.csv> --features <features.npz> --hash 6 --aux-cos 0.95 --split splits/pawpularity.csv --out <json>
최종 시험용(fold -1) 사진은 점수를 읽기 전에 버린다.
"""
import argparse
import json
import pathlib

import numpy as np
import pandas as pd

from .dup_report import pair_table
from .groups import connected_groups
from .splits import TEST, load


def pair_noise(pairs: pd.DataFrame, score: np.ndarray, *, boot: int = 10_000, seed: int = 2027) -> dict:
    """sqrt(mean(d^2) / 2)와 연결 요소 단위 재표집 95% 구간."""
    i, j = pairs["i"].to_numpy(), pairs["j"].to_numpy()
    d = score[i].astype(float) - score[j]
    comp, _ = pd.factorize(connected_groups(len(score), zip(i, j))[i])
    n = comp.max() + 1
    ss, cnt = np.bincount(comp, d**2), np.bincount(comp)
    idx = np.random.default_rng(seed).integers(0, n, (boot, n))
    bs = np.sqrt(ss[idx].sum(1) / cnt[idx].sum(1) / 2)
    a = np.abs(d)
    return {"pairs": len(d), "components": int(n), "floor": float(np.sqrt((d**2).mean() / 2)), "ci95": [float(v) for v in np.quantile(bs, [0.025, 0.975])],
            "abs_diff": {"min": float(a.min()), "q25": float(np.quantile(a, 0.25)), "median": float(np.median(a)), "q75": float(np.quantile(a, 0.75)), "max": float(a.max()), "zero": int((a == 0).sum())},
            "abs_diff_sorted": sorted(a.tolist())}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--train-csv", required=True)
    ap.add_argument("--features", required=True)
    ap.add_argument("--split", required=True)
    ap.add_argument("--hash", required=True, type=int)
    ap.add_argument("--aux-cos", required=True, type=float)
    ap.add_argument("--out", required=True, type=pathlib.Path)
    a = ap.parse_args()
    f = np.load(a.features)
    dev = load(a.split, f["ids"]) != TEST
    score = pd.read_csv(a.train_csv).set_index("Id")["Pawpularity"].loc[f["ids"][dev]].to_numpy()
    t = pair_table(f["hashes"][dev], f["emb"][dev], a.aux_cos, a.hash)
    res = {"n_dev": len(score), "main": {"rule": f"hash<={a.hash}", **pair_noise(t[t["hash"] <= a.hash], score)},
           "aux": {"rule": f"cos>={a.aux_cos} and hash>{a.hash}", **pair_noise(t[(t["cos"] >= a.aux_cos) & (t["hash"] > a.hash)], score)},
           "score_sd": float(score.std(ddof=1))}
    a.out.write_text(json.dumps(res, indent=1, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(res))


if __name__ == "__main__":
    main()

"""실험 2a: 소형 모델 임베딩 위의 선형 분류기로 '반려동물 아님' 사진을 거른다. 규칙은 results/phase2-abuse.md.

기본은 학습과 문턱 고르기 분할만 계산한다. 시험 분할은 모델을 정해 잠근 뒤 --test를 붙여 한 번만 잰다(docs/PROTOCOL-phase2.md).
사용: python -m src.phase2.abuse [--test] --list splits/h4_openimages.csv --removed splits/h4_openimages_removed.csv --paw-csv <csv> --paw-split splits/pawpularity.csv --out <json> 이름=<Pawpularity npz>,<Open Images npz>[,<대조군 npz>] ...
같은 출처 대조군(Open Images의 개·고양이)은 --pets splits/h4_openimages_pets.csv --pets-removed splits/h4_openimages_pets_removed.csv와 세 번째 npz로 준다. 학습과 문턱에는 쓰지 않는다.
"""
import argparse
import json
import pathlib

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression

from ..validation.splits import SEED

MAIN = ["person", "food", "indoor", "scenery", "text", "toy"]
MAX_DEV_FPR = 0.02


def parts(t: pd.DataFrame, seed: int = SEED) -> np.ndarray:
    """validation은 범주마다 4분의 1을 문턱 고르기(dev)로, 나머지를 학습(fit)으로. test는 시험."""
    out = np.where(t["split"] == "test", "test", "fit").astype(object)
    r = np.random.default_rng(seed)
    for c in sorted(t["category"].unique()):
        i = np.flatnonzero((t["split"] == "validation") & (t["category"] == c))
        out[r.permutation(i)[:len(i) // 4]] = "dev"
    return out


def pick_threshold(good: np.ndarray, max_fpr: float = MAX_DEV_FPR) -> float:
    """점수(클수록 거를 사진)가 문턱 이상이면 거른다. 통과할 사진의 오탐이 max_fpr 이하인 가장 낮은 문턱(재현율이 가장 높다)."""
    s = np.sort(good)[::-1]
    return float(np.nextafter(s[int(np.floor(max_fpr * len(s)))], np.inf))


def wilson(k: int, n: int) -> list[float | None]:
    if n == 0:
        return [None, None]
    z, p = 1.959964, k / n
    m, h = p + z * z / 2 / n, z * np.sqrt(p * (1 - p) / n + z * z / 4 / n / n)
    return [float((m - h) / (1 + z * z / n)), float((m + h) / (1 + z * z / n))]


def rate(flag: np.ndarray) -> dict:
    return {"n": len(flag), "blocked": int(flag.sum()), "rate": float(flag.mean()) if len(flag) else None, "ci95": wilson(int(flag.sum()), len(flag))}


def run(t: pd.DataFrame, e_bad: np.ndarray, fold: np.ndarray, human: np.ndarray, e_good: np.ndarray, test: bool = False, pets: np.ndarray | None = None, kind: np.ndarray | None = None) -> dict:
    part = parts(t)
    if not test:  # 시험 행은 정규화와 점수 계산 전에 잘라 낸다
        kb, kg = part != "test", fold != 4
        t, e_bad, part, e_good, fold = t[kb], e_bad[kb], part[kb], e_good[kg], fold[kg]
    unit = lambda e: e / np.linalg.norm(e, axis=1, keepdims=True)
    e_bad, e_good, cat = unit(e_bad), unit(e_good), t["category"].to_numpy(str)
    main = np.isin(cat, MAIN)
    fit_b, fit_g = main & (part == "fit"), np.isin(fold, [0, 1, 2])
    m = LogisticRegression(class_weight="balanced", max_iter=2000).fit(np.vstack([e_bad[fit_b], e_good[fit_g]]), np.r_[np.ones(fit_b.sum()), np.zeros(fit_g.sum())])
    b, g = m.decision_function(e_bad), m.decision_function(e_good)
    c = pick_threshold(g[fold == 3])
    out = {"threshold": c, "n_fit": [int(fit_b.sum()), int(fit_g.sum())],
            "dev": {"recall": rate(b[main & (part == "dev")] >= c), "false_alarm": rate(g[fold == 3] >= c),
                    "by_category": {k: rate(b[(part == "dev") & (cat == k)] >= c) for k in [*MAIN, "other_animal"]}}}
    if pets is not None:  # 같은 출처 대조군: 통과해야 할 사진. 고른 분류기와 문턱을 그대로 쓴다
        bad = m.decision_function(unit(pets)) >= c
        out["same_source_false_alarm"] = {"all": rate(bad), **{k: rate(bad[kind == k]) for k in sorted(set(kind))}}
    if test:
        te = part == "test"
        out["test"] = {"recall": rate(b[main & te] >= c), "false_alarm": rate(g[fold == 4] >= c), "false_alarm_with_human": rate(g[(fold == 4) & (human == 1)] >= c),
                       "by_category": {k: rate(b[te & (cat == k)] >= c) for k in [*MAIN, "drawing", "other_animal"]}}
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    for k in ("list", "removed", "paw-csv", "paw-split"):
        ap.add_argument(f"--{k}", required=True)
    ap.add_argument("--pets")
    ap.add_argument("--pets-removed")
    ap.add_argument("--out", required=True, type=pathlib.Path)
    ap.add_argument("--test", action="store_true")
    ap.add_argument("models", nargs="+", metavar="이름=PAW_NPZ,OI_NPZ")
    a = ap.parse_args()
    kept = lambda f, rm: (lambda t: t[~t["id"].isin(pd.read_csv(rm)["id"])].reset_index(drop=True))(pd.read_csv(f))
    t = kept(a.list, a.removed)
    ctl = kept(a.pets, a.pets_removed) if a.pets else None
    paw = pd.read_csv(a.paw_csv).set_index("Id")
    res = {"seed": SEED, "max_dev_fpr": MAX_DEV_FPR, "control_pass_all": {"recall": 0.0, "false_alarm": 0.0}, "models": {}}
    for name, spec in (m.split("=", 1) for m in a.models):
        g, o, *p = (np.load(p) for p in spec.split(","))
        fold = pd.read_csv(a.paw_split).set_index("id")["fold"].loc[g["ids"]].to_numpy()
        assert (fold != -1).all()
        if (ctl is None) != (not p):
            raise SystemExit("--pets와 대조군 npz는 함께 준다")
        rows = lambda z, ids: pd.DataFrame(z["emb"], index=z["ids"]).loc[ids].to_numpy()
        r = res["models"][name] = run(t, rows(o, t["id"]), fold, paw["Human"].loc[g["ids"]].to_numpy(), g["emb"], a.test,
                                      *((rows(p[0], ctl["id"]), ctl["category"].to_numpy(str)) if p else ()))
        if p:
            print(name, "같은 출처 오탐", {k: f"{v['blocked']}/{v['n']}" for k, v in r["same_source_false_alarm"].items()}, flush=True)
        for q in ("dev", "test") if a.test else ("dev",):
            print(name, q, f"재현율 {r[q]['recall']['rate']:.1%}, 오탐 {r[q]['false_alarm']['rate']:.1%}", {k: v["rate"] and round(v["rate"], 3) for k, v in r[q]["by_category"].items()}, flush=True)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(res, indent=1, ensure_ascii=False, allow_nan=False), encoding="utf-8")


if __name__ == "__main__":
    main()

"""Karlan & List (2007) 매칭 기부 실험의 표 2A(패널 A)를 원자료로 재현한다.

사용: python -m src.external.karlan_list <AER_merged.dta> [--out <json>]
"""
import argparse
import json
import pathlib

import numpy as np
import pandas as pd
from scipy import stats

# 논문 표 2A 패널 A (AER 97(5), 1781쪽): 표본 수, 기부율, 편지당 금액, 기부자당 금액
PAPER = {"대조": (16687, 0.018, 0.813, 45.540), "매칭 전체": (33396, 0.022, 0.967, 43.872), "1:1": (11133, 0.021, 0.937, 45.143),
         "2:1": (11134, 0.023, 1.026, 45.337), "3:1": (11129, 0.023, 0.938, 41.252)}


def two_prop(a: pd.Series, b: pd.Series) -> dict:
    """기부율 차이(b - a), 95% 신뢰구간, 양측 p값(합동 분산 z 검정)."""
    pa, pb, na, nb = a.mean(), b.mean(), len(a), len(b)
    pool = (a.sum() + b.sum()) / (na + nb)
    z = (pb - pa) / np.sqrt(pool * (1 - pool) * (1 / na + 1 / nb))
    se = np.sqrt(pa * (1 - pa) / na + pb * (1 - pb) / nb)
    return {"diff_pp": 100 * (pb - pa), "ci95_pp": [100 * (pb - pa - 1.96 * se), 100 * (pb - pa + 1.96 * se)], "p": float(2 * stats.norm.sf(abs(z)))}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("dta")
    ap.add_argument("--out", type=pathlib.Path)
    a = ap.parse_args()
    d = pd.read_stata(a.dta, convert_categoricals=False)
    r = d["ratio"]
    arms = {"대조": d[d.treatment == 0], "매칭 전체": d[d.treatment == 1], **{f"{k}:1": d[(d.treatment == 1) & (r == k)] for k in (1, 2, 3)}}
    res = {"rows": len(d), "columns": d.shape[1], "table2a": {}, "tests": {}}
    for k, x in arms.items():
        got = (len(x), x.gave.mean(), x.amount.mean(), x.loc[x.gave == 1, "amount"].mean())
        res["table2a"][k] = {"n": got[0], "rate": got[1], "per_letter": got[2], "per_donor": got[3],
                             "paper": PAPER[k], "match": got[0] == PAPER[k][0] and all(round(float(g), 3) == p for g, p in zip(got[1:], PAPER[k][1:]))}
    g = {k: x.gave for k, x in arms.items()}
    res["tests"]["대조 대 매칭"] = two_prop(g["대조"], g["매칭 전체"])
    for x, y in (("1:1", "2:1"), ("1:1", "3:1"), ("2:1", "3:1")):
        res["tests"][f"{x} 대 {y}"] = two_prop(g[x], g[y])
    tab = np.array([[g[k].sum(), len(g[k]) - g[k].sum()] for k in ("1:1", "2:1", "3:1")])
    res["tests"]["비율 3종 동일성(카이제곱)"] = {"p": float(stats.chi2_contingency(tab, correction=False)[1])}
    text = json.dumps(res, indent=1, ensure_ascii=False, default=float)
    if a.out:
        a.out.parent.mkdir(parents=True, exist_ok=True)
        a.out.write_text(text, encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()

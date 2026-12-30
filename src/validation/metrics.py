"""지표와 라벨 잡음 하한."""
import numpy as np
import pandas as pd
from sklearn.metrics import cohen_kappa_score


def rmse(y, p) -> float:
    return float(np.sqrt(np.mean((np.asarray(y, float) - np.asarray(p, float)) ** 2)))


def qwk(y, p) -> float:
    return float(cohen_kappa_score(y, p, weights="quadratic"))


def order_accuracy(y, p, min_diff: float) -> dict:
    """실제 점수 차이가 min_diff 이상인 모든 쌍에서 예측 순서가 맞은 비율. 예측이 같은 쌍은 0.5로 센다."""
    y, p = np.asarray(y, float), np.asarray(p, float)
    order = np.argsort(y, kind="stable")
    y, p = y[order], p[order]
    n = right = 0.0
    for i in range(len(y)):  # i보다 min_diff 이상 높은 사진은 정렬했으므로 뒤쪽에 모여 있다
        hi = p[np.searchsorted(y, y[i] + min_diff, side="left"):] if min_diff > 0 else p[np.searchsorted(y, y[i], side="right"):]
        n += len(hi)
        right += (hi > p[i]).sum() + 0.5 * (hi == p[i]).sum()
    return {"pairs": int(n), "acc": float(right / n) if n else float("nan")}


def top_hit_rate(y, risk, top: float = 0.10, positive: int = 4) -> dict:
    """위험 상위 top 비율 중 AdoptionSpeed가 positive인 비율, 전체 기저율, 배수. 동점은 앞선 행부터 고른다."""
    y = np.asarray(y)
    k = max(1, round(len(y) * top))
    pick = np.argsort(-np.asarray(risk, float), kind="stable")[:k]
    hit, base = float((y[pick] == positive).mean()), float((y == positive).mean())
    return {"k": k, "hit": hit, "base": base, "lift": hit / base if base else float("nan")}


def noise_floor(score, group, *, boot: int = 2000, seed: int = 2027) -> dict:
    """같은 묶음 안의 점수 흩어짐으로 잡음 표준편차를 추정한다.

    점수 = 사진의 참값 + 잡음이고 같은 묶음의 참값이 같다고 보면, 완벽한 모델도 이보다 낮은 RMSE를 낼 수 없다.
    두 장짜리 묶음에서는 sqrt(E[차이^2] / 2)와 같다. 신뢰구간은 묶음 단위 재표집이다.
    """
    g = pd.DataFrame({"s": np.asarray(score, float), "g": np.asarray(group)}).groupby("g")["s"].agg(["size", "var"])
    g = g[g["size"] > 1]
    dof, ss = g["size"].to_numpy() - 1, (g["var"] * (g["size"] - 1)).to_numpy()
    if not len(g):
        return {"groups": 0, "sd": float("nan"), "ci95": [float("nan")] * 2}
    idx = np.random.default_rng(seed).integers(0, len(g), (boot, len(g)))
    bs = np.sqrt(ss[idx].sum(1) / dof[idx].sum(1))
    return {"groups": len(g), "sd": float(np.sqrt(ss.sum() / dof.sum())), "ci95": [float(v) for v in np.quantile(bs, [0.025, 0.975])]}

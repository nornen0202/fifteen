"""실험 3a: 떼어 둔 겹 안에서 서로 다른 묶음의 사진 k장을 모은 모의 묶음에서 모델이 고른 한 장의 실제 점수를 잰다.

모의 묶음은 서로 다른 동물의 사진을 섞은 것이고 실제 게시물이 아니다.
사용: python -m src.phase2.pick_photo --oof <npz> --out <json> [--sets 10000] [--boot 1000]
"""
import argparse
import json
import pathlib

import numpy as np

from ..validation.splits import SEED, check_groups

KS = (2, 3, 5, 8)


def draw_sets(group: np.ndarray, pool: np.ndarray, k: int, n: int, r: np.random.Generator) -> np.ndarray:
    """pool에서 사진 k장씩 n세트. 한 세트 안에 같은 묶음의 사진은 넣지 않는다."""
    if np.unique(group[pool]).size < k:
        raise ValueError(f"서로 다른 묶음이 {k}개보다 적어 세트를 만들 수 없다")
    out = np.empty((0, k), int)
    for _ in range(1000):  # 큰 묶음에 몰려 있으면 버려지는 세트가 많다. 끝없이 돌지 않게 한도를 둔다
        if len(out) >= n:
            break
        s = pool[r.integers(0, len(pool), (n + 64, k))]
        g = np.sort(group[s], axis=1)
        out = np.vstack([out, s[(g[:, 1:] != g[:, :-1]).all(1)]])
    if len(out) < n:
        raise ValueError("묶음이 한쪽에 몰려 세트를 채우지 못했다")
    return out[:n]


def score(y: np.ndarray, p: np.ndarray, s: np.ndarray) -> np.ndarray:
    """[무작위 대비 향상(점), 실제 최고를 고른 비율, 얻을 수 있는 향상 중 얻은 비율, 무작위가 최고를 고를 비율, 얻을 수 있는 향상(점)].

    예측이 같은 사진이 여럿이면 그중 하나를 무작위로 고른다고 보고 기댓값을 쓴다. 실제 최고 점수가 같은 사진은 어느 것을 골라도 맞다.
    """
    ys, ps = y[s], p[s]
    pick = ps == ps.max(1, keepdims=True)
    best = ys == ys.max(1, keepdims=True)
    n = pick.sum(1)
    gain, room = (ys * pick).sum(1) / n - ys.mean(1), ys.max(1) - ys.mean(1)
    if not (np.isfinite(ys).all() and np.isfinite(ps).all() and room.sum() > 0):
        raise ValueError("점수에 빈 값이 있거나 모든 세트의 점수가 같아 향상을 계산할 수 없다")
    return np.array([gain.mean(), ((pick & best).sum(1) / n).mean(), gain.sum() / room.sum(), best.mean(1).mean(), room.mean()])


def run(y, fold, group, preds: dict[str, np.ndarray], sets: int = 10_000, boot: int = 1000, seed: int = SEED) -> dict:
    folds, res = np.unique(fold), {}
    if folds.min() < 0:
        raise ValueError("최종 시험용 사진이 섞였다")
    check_groups(fold, group)
    group = np.unique(group, return_inverse=True)[1]  # 묶음 이름을 번호로
    pools = [np.flatnonzero(fold == f) for f in folds]
    members = []  # 겹마다 묶음별 사진 번호
    for pool in pools:
        o = pool[np.argsort(group[pool], kind="stable")]
        members.append(np.split(o, np.flatnonzero(np.diff(group[o])) + 1))
    for k in KS:
        r = np.random.default_rng([seed, k])
        fixed = np.vstack([draw_sets(group, pool, k, sets // len(pools), r) for pool in pools])
        point = {m: score(y, p, fixed) for m, p in preds.items()}
        bs = {m: [] for m in preds}
        for _ in range(boot):  # 겹 안에서 묶음을 다시 뽑고, 그 사진들로 모의 묶음을 새로 만든다. 모든 모델이 같은 세트를 쓴다
            s = np.vstack([draw_sets(group, np.concatenate([ms[i] for i in r.integers(0, len(ms), len(ms))]), k, sets // len(pools), r) for ms in members])
            for m, p in preds.items():
                bs[m].append(score(y, p, s))
        res[str(k)] = {"sets": len(fixed)}
        for m in preds:
            lo, hi = np.quantile(bs[m], [0.025, 0.975], axis=0)
            res[str(k)][m] = {n: {"value": float(point[m][i]), "ci95": [float(lo[i]), float(hi[i])]} for i, n in enumerate(("gain", "hit", "captured", "random_hit", "room"))}
    return res


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--oof", required=True)
    ap.add_argument("--out", required=True, type=pathlib.Path)
    ap.add_argument("--models", help="쉼표로 나눈 예측 이름. 없으면 모두")
    ap.add_argument("--sets", type=int, default=10_000)
    ap.add_argument("--boot", type=int, default=1000)
    a = ap.parse_args()
    f = np.load(a.oof)
    preds = {k: f[k] for k in (a.models.split(",") if a.models else [n for n in f.files if n not in ("ids", "y", "fold", "group")])}
    res = {"seed": SEED, "boot": a.boot, "k": run(f["y"], f["fold"], f["group"], preds, a.sets, a.boot)}
    a.out.write_text(json.dumps(res, indent=1, ensure_ascii=False), encoding="utf-8")
    for k, v in res["k"].items():
        for m in preds:
            g, h, c = v[m]["gain"], v[m]["hit"], v[m]["captured"]
            print(f"k={k} {m}: 향상 {g['value']:.2f} [{g['ci95'][0]:.2f}, {g['ci95'][1]:.2f}] 최고 {h['value']:.1%} (무작위 {v[m]['random_hit']['value']:.1%}) 얻은 비율 {c['value']:.1%}")


if __name__ == "__main__":
    main()

"""임베딩마다 1단계와 같은 규칙(묶음 5겹, 학습 겹 안 alpha 선택)으로 Pawpularity를 평가하고 겹 밖 예측을 저장한다.

최종 시험용(fold -1) 행은 읽자마자 버린다.
사용: python -m src.phase2.evaluate --train-csv <csv> --split splits/pawpularity.csv --groups-csv <csv> --out <json> --oof <npz> [--flags] 이름=<npz> ...
"""
import argparse
import json
import pathlib

import numpy as np
import pandas as pd

from ..validation import baselines as B
from ..validation.metrics import rmse
from ..validation.splits import SEED, check_groups, load


def group_boot_rmse(y, p, group, boot: int = 10_000, seed: int = SEED) -> list[float]:
    """사진 묶음 단위로 재표집한 RMSE의 95% 구간."""
    _, g = np.unique(np.asarray(group), return_inverse=True)
    se, n = np.bincount(g, (np.asarray(y, float) - p) ** 2), np.bincount(g)
    r, out = np.random.default_rng(seed), []
    for b in range(0, boot, 500):
        w = r.multinomial(len(n), np.full(len(n), 1 / len(n)), min(500, boot - b))
        out.append(np.sqrt((w @ se) / (w @ n)))
    return [float(v) for v in np.quantile(np.concatenate(out), [0.025, 0.975])]


def summarize(df, y, fold, p, log=None) -> dict:
    ks = np.unique(fold)
    r = {"rmse_oof": rmse(y, p), "rmse_ci95": group_boot_rmse(y, p, df["group"]), "rmse_folds": [rmse(y[fold == k], p[fold == k]) for k in ks], "order": B.eval_order(y, p, fold)}
    if log:
        r |= {"alphas": [x["alpha"] for x in log], "inner_rmse": [x["inner_rmse"] for x in log], "fit": B.eval_fit(y, p, [x["rmse_train"] for x in log])}
    return r


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--train-csv", required=True)
    ap.add_argument("--split", required=True)
    ap.add_argument("--groups-csv", required=True)
    ap.add_argument("--out", required=True, type=pathlib.Path)
    ap.add_argument("--oof", required=True, type=pathlib.Path)
    ap.add_argument("--flags", action="store_true", help="구도 표시 LightGBM도 함께 낸다")
    ap.add_argument("embs", nargs="+", metavar="이름=NPZ")
    a = ap.parse_args()
    df = pd.read_csv(a.train_csv)
    df["group"] = pd.read_csv(a.groups_csv).set_index("id")["group"].loc[df["Id"]].to_numpy()
    fold = load(a.split, df["Id"])
    check_groups(fold, df["group"])
    df, fold = B.dev_only(df, fold)
    y = df["Pawpularity"].to_numpy(float)
    res, oof = {"seed": SEED, "n_dev": len(df), "models": {}}, {"ids": np.array(df["Id"].tolist()), "y": y, "fold": fold.astype(int), "group": np.array(df["group"].tolist())}
    jobs = [("lgbm_flags12", None)] if a.flags else []
    for name, path in jobs + [tuple(e.split("=", 1)) for e in a.embs]:
        log = []
        if path is None:
            p = B.out_of_fold(df, fold, B.paw_flags_lgbm)
        else:
            p = B.out_of_fold(B.with_embedding(df, name, path), fold, B.paw_embedding_ridge_cv(name, True, log))
        res["models"][name], oof[name] = summarize(df, y, fold, p, log), p
        m = res["models"][name]
        print(name, f"RMSE {m['rmse_oof']:.3f} [{m['rmse_ci95'][0]:.2f}, {m['rmse_ci95'][1]:.2f}] 순서 {m['order']['diff20']['mean']:.1%}", flush=True)
    for q in (a.out, a.oof):
        q.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(res, indent=1, ensure_ascii=False), encoding="utf-8")
    np.savez(a.oof, **oof)


if __name__ == "__main__":
    main()

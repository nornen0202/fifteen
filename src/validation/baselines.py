"""기준선 실행 틀. 최종 시험용(fold == -1) 행은 읽자마자 버린다.

사용:
  python -m src.validation.baselines adoption --train-csv <csv> --split splits/adoption.csv --out <json>
  python -m src.validation.baselines pawpularity --train-csv <csv> --split splits/pawpularity.csv --groups-csv <id,group> --emb dinov2_s=<npz> [--emb 이름=<npz> ...] --out <json>
"""
import argparse
import json
import pathlib
from collections.abc import Callable

import lightgbm as lgb
import numpy as np
import pandas as pd
from scipy.stats import spearmanr
from sklearn.linear_model import Ridge
from sklearn.model_selection import GroupKFold, KFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from .metrics import order_accuracy, qwk, rmse, top_hit_rate
from .splits import FOLDS, SEED, TEST, check_groups, load

PAW_FLAGS = ["Subject Focus", "Eyes", "Face", "Near", "Action", "Accessory", "Group", "Collage", "Human", "Occlusion", "Info", "Blur"]
ADOPT_CAT = ["Type", "Breed1", "Breed2", "Gender", "Color1", "Color2", "Color3", "MaturitySize", "FurLength", "Vaccinated", "Dewormed", "Sterilized", "Health", "State"]
ADOPT_NUM = ["Age", "Quantity", "Fee", "VideoAmt", "PhotoAmt"]
AGE_BINS = [-1, 2, 5, 11, 35, 83, 10_000]  # 개월
# 조기 종료 없이 반복 수를 고정한다. 검증 겹을 모델 선택에 쓰지 않기 위해서다.
LGB = {"learning_rate": 0.03, "num_leaves": 31, "min_data_in_leaf": 40, "feature_fraction": 0.7, "bagging_fraction": 0.8, "bagging_freq": 1,
       "lambda_l2": 5.0, "seed": SEED, "deterministic": True, "force_row_wise": True, "num_threads": 4, "verbose": -1}
ROUNDS = 400
RIDGE_ALPHA = 100.0  # 튜닝하지 않고 미리 정한 값
RIDGE_ALPHAS = 10.0 ** np.arange(0, 6.5, 0.5)  # 학습 겹 안에서 고를 후보 13개. 결과를 보고 바꾸지 않는다(docs/PROTOCOL.md)
INNER_FOLDS = 4


def random_folds(n: int) -> np.ndarray:
    """누수 크기를 보이기 위한 무작위 5겹. 개발용 행 안에서만 만든다."""
    fold = np.empty(n, int)
    for k, (_, va) in enumerate(KFold(FOLDS, shuffle=True, random_state=SEED).split(np.zeros(n))):
        fold[va] = k
    return fold


def dev_only(df: pd.DataFrame, fold: np.ndarray) -> tuple[pd.DataFrame, np.ndarray]:
    keep = fold != TEST
    return df[keep].reset_index(drop=True), fold[keep]


def out_of_fold(df: pd.DataFrame, fold: np.ndarray, fit_predict: Callable[[pd.DataFrame, pd.DataFrame], np.ndarray]) -> np.ndarray:
    """겹마다 나머지 겹으로 학습해 예측한다. fit_predict에 넘기는 검증 표에서는 정답 열을 뺀다."""
    if (fold == TEST).any():
        raise ValueError("최종 시험용 행이 섞였다")
    out = None
    for k in np.unique(fold):
        va = fold == k
        p = np.asarray(fit_predict(df[~va], df[va].drop(columns=["Pawpularity", "AdoptionSpeed"], errors="ignore")))
        out = np.full((len(df), *p.shape[1:]), np.nan) if out is None else out
        out[va] = p
    return out


# Pawpularity
def paw_mean(tr, va):
    return np.full(len(va), tr["Pawpularity"].mean())


def paw_flags_lgbm(tr, va):
    m = lgb.train({**LGB, "objective": "regression"}, lgb.Dataset(tr[PAW_FLAGS], tr["Pawpularity"]), ROUNDS)
    return m.predict(va[PAW_FLAGS])


def paw_embedding_ridge(key: str):
    """학습하지 않은 고정 임베딩 위의 선형 회귀. 표준화도 학습 겹에서만 맞춘다. 설정은 모든 모델이 같다."""
    def fit_predict(tr, va):
        cols = [c for c in tr if c.startswith(f"emb:{key}:")]
        return make_pipeline(StandardScaler(), Ridge(RIDGE_ALPHA)).fit(tr[cols], tr["Pawpularity"]).predict(va[cols])
    return fit_predict


def ridge_path(x: np.ndarray, y: np.ndarray, x_new: np.ndarray, alphas=RIDGE_ALPHAS) -> np.ndarray:
    """표준화 + Ridge의 예측을 alpha마다 한 열로 준다. 고윳값 분해를 한 번만 해서 후보를 함께 푼다. 답은 sklearn Ridge와 같다."""
    sc = StandardScaler().fit(np.asarray(x, np.float64))
    z, z_new, m = sc.transform(np.asarray(x, np.float64)), sc.transform(np.asarray(x_new, np.float64)), np.mean(y)
    w, v = np.linalg.eigh(z.T @ z)
    return m + (z_new @ v) @ ((v.T @ (z.T @ (y - m)))[:, None] / (w[:, None] + np.asarray(alphas)))


def inner_folds(tr: pd.DataFrame, grouped: bool) -> np.ndarray:
    """학습 겹을 다시 4겹으로 나눈다. grouped면 유사 사진 묶음을 쪼개지 않는다."""
    fold = np.empty(len(tr), int)
    cv = (GroupKFold if grouped else KFold)(INNER_FOLDS, shuffle=True, random_state=SEED)
    for k, (_, va) in enumerate(cv.split(np.zeros(len(tr)), groups=tr["group"] if grouped else None)):
        fold[va] = k
    return fold


def pick_alpha(curve: np.ndarray, alphas=RIDGE_ALPHAS) -> float:
    """안쪽 RMSE 평균이 가장 낮은 alpha. 동률이면 더 큰 쪽."""
    return float(np.max(np.asarray(alphas)[curve == np.min(curve)]))


def paw_embedding_ridge_cv(key: str, grouped: bool, log: list[dict]):
    """alpha를 학습 겹 안에서만 고르는 선형 회귀. 겹마다 고른 값과 안쪽 RMSE를 log에 남긴다."""
    def fit_predict(tr, va):
        cols = [c for c in tr if c.startswith(f"emb:{key}:")]
        x, y, inner = tr[cols].to_numpy(np.float64), tr["Pawpularity"].to_numpy(float), inner_folds(tr, grouped)
        curve = np.mean([np.sqrt(np.mean((ridge_path(x[inner != k], y[inner != k], x[inner == k]) - y[inner == k][:, None]) ** 2, axis=0))
                         for k in range(INNER_FOLDS)], axis=0)
        a = pick_alpha(curve)
        p = ridge_path(x, y, np.vstack([x, va[cols].to_numpy(np.float64)]), [a])[:, 0]
        log.append({"alpha": a, "inner_rmse": curve.tolist(), "rmse_train": rmse(y, p[:len(y)])})
        return p[len(y):]
    return fit_predict


def with_embedding(df: pd.DataFrame, key: str, path: str) -> pd.DataFrame:
    f = np.load(path)
    e = pd.DataFrame(f["emb"], index=f["ids"]).add_prefix(f"emb:{key}:")
    return pd.concat([df.reset_index(drop=True), e.loc[df["Id"]].reset_index(drop=True)], axis=1)


# Adoption: 두 모델 모두 등급별 확률(0~4)을 낸다
def adoption_rule(tr, va, prior: float = 20.0):
    """품종·나이 규칙: 종×나이 구간의 등급 분포로 당긴 종×품종×나이 구간의 등급 분포(학습 겹에서만 계산)."""
    def keys(d):
        return pd.DataFrame({"t": d["Type"].to_numpy(), "b": d["Breed1"].to_numpy(), "a": np.digitize(d["Age"], AGE_BINS)})
    y = np.eye(5)[tr["AdoptionSpeed"].to_numpy()]
    kt, kv = keys(tr), keys(va)
    cols = list(range(5))
    d = pd.concat([kt, pd.DataFrame(y)], axis=1)
    coarse = d.groupby(["t", "a"])[cols].mean()
    fine = d.groupby(["t", "b", "a"])[cols].agg("sum")
    base = coarse.reindex(pd.MultiIndex.from_frame(kv[["t", "a"]])).to_numpy()
    base = np.where(np.isnan(base), y.mean(0), base)
    s = fine.reindex(pd.MultiIndex.from_frame(kv[["t", "b", "a"]])).fillna(0).to_numpy()
    return (s + prior * base) / (s.sum(1, keepdims=True) + prior)


def adoption_features(d: pd.DataFrame) -> pd.DataFrame:
    x = d[ADOPT_NUM + ADOPT_CAT].copy()
    x["NameLen"] = d["Name"].fillna("").str.len()
    x["DescLen"] = d["Description"].fillna("").str.len()
    x["DescWords"] = d["Description"].fillna("").str.split().str.len()
    return x


def adoption_lgbm(tr, va):
    # RescuerID는 특징으로 쓰지 않는다. 범주는 겹마다 정답을 쓰지 않는 정수 그대로 넘긴다.
    m = lgb.train({**LGB, "objective": "multiclass", "num_class": 5},
                  lgb.Dataset(adoption_features(tr), tr["AdoptionSpeed"], categorical_feature=ADOPT_CAT), ROUNDS)
    return m.predict(adoption_features(va))


def to_grades(expect: np.ndarray, y_train: np.ndarray) -> np.ndarray:
    """기대 등급을 학습 겹의 등급 비율에 맞춰 0~4로 자른다. 검증 겹의 정답은 쓰지 않는다."""
    cum = np.cumsum(np.bincount(y_train, minlength=5) / len(y_train))[:4]
    rank = (np.argsort(np.argsort(expect, kind="stable"), kind="stable") + 0.5) / len(expect)
    return np.digitize(rank, cum)


def eval_adoption(df: pd.DataFrame, fold: np.ndarray, proba: np.ndarray) -> dict:
    y, rows = df["AdoptionSpeed"].to_numpy(), []
    for k in np.unique(fold):
        va = fold == k
        g = to_grades(proba[va] @ np.arange(5), y[~va])
        rows.append({"fold": int(k), "n": int(va.sum()), "qwk": qwk(y[va], g), **top_hit_rate(y[va], proba[va, 4])})
    m = {c: float(np.mean([r[c] for r in rows])) for c in ("qwk", "hit", "base", "lift")}
    return {"mean": m, "qwk_sd": float(np.std([r["qwk"] for r in rows], ddof=1)), "folds": rows}


def run_adoption(df: pd.DataFrame, fold: np.ndarray) -> dict:
    df, fold = dev_only(df, fold)
    rnd = random_folds(len(df))
    out = {"n_dev": len(df)}
    for name, f in [("rule_breed_age", adoption_rule), ("lgbm_table", adoption_lgbm)]:
        out[name] = {"rescuer_group": eval_adoption(df, fold, out_of_fold(df, fold, f)),
                     "random_split": eval_adoption(df, rnd, out_of_fold(df, rnd, f))}
    return out


def eval_order(y: np.ndarray, p: np.ndarray, fold: np.ndarray) -> dict:
    """H2: 같은 겹 안의 쌍으로만 순서 적중률을 잰다. 판정은 20점, 10점과 30점은 민감도 확인용이다."""
    ks, out = np.unique(fold), {}
    for d in (10, 20, 30):
        r = [order_accuracy(y[fold == k], p[fold == k], d) for k in ks]
        a = [x["acc"] for x in r]
        out[f"diff{d}"] = {"folds": a, "pairs": [x["pairs"] for x in r], "mean": float(np.mean(a)), "sd": float(np.std(a, ddof=1))}
    # 예측이 모두 같으면 스피어만 상관은 정의되지 않는다
    s = [None if np.ptp(p[fold == k]) == 0 else float(spearmanr(y[fold == k], p[fold == k])[0]) for k in ks]
    out["spearman"] = {"folds": s, "mean": None if None in s else float(np.mean(s))}
    return out


def eval_fit(y: np.ndarray, p: np.ndarray, train: list[float]) -> dict:
    """과적합 진단(모델 선택에는 쓰지 않는다). 보정 기울기는 정답을 겹 밖 예측에 회귀한 기울기로, 1보다 작으면 예측이 지나치게 벌어진 것이다."""
    return {"rmse_train": float(np.mean(train)), "pred_sd": float(np.std(p)), "calib_slope": float(np.polyfit(p, y, 1)[0])}


def run_pawpularity(df: pd.DataFrame, fold: np.ndarray) -> dict:
    df, fold = dev_only(df, fold)
    y, out = df["Pawpularity"].to_numpy(), {"n_dev": len(df)}
    models = [("mean", lambda grouped, log: paw_mean), ("lgbm_flags12", lambda grouped, log: paw_flags_lgbm)]
    for key in dict.fromkeys(c.split(":")[1] for c in df if c.startswith("emb:")):
        models.append((f"{key}_ridge", lambda grouped, log, key=key: paw_embedding_ridge(key)))
        models.append((f"{key}_ridge_cv", lambda grouped, log, key=key: paw_embedding_ridge_cv(key, grouped, log)))
    for name, make in models:
        out[name] = {}
        for s, k5 in (("photo_group", fold), ("random_split", random_folds(len(df)))):
            log = []
            f = make(s == "photo_group", log)
            p = out_of_fold(df, k5, f)
            per = [rmse(y[k5 == k], p[k5 == k]) for k in np.unique(k5)]
            out[name][s] = {"rmse_oof": rmse(y, p), "rmse_folds": per, "n_folds": np.bincount(k5).tolist(), "rmse_sd": float(np.std(per, ddof=1))}
            if s == "photo_group":
                out[name]["order"] = eval_order(y, p, k5)
                if name.endswith("_ridge"):
                    out[name]["fit"] = eval_fit(y, p, [rmse(y[k5 != k], f(df[k5 != k], df[k5 != k])) for k in np.unique(k5)])
                if log:
                    out[name]["fit"] = eval_fit(y, p, [x["rmse_train"] for x in log])
            if log:
                out[name][s]["inner"] = log
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("task", choices=["adoption", "pawpularity"])
    ap.add_argument("--train-csv", required=True)
    ap.add_argument("--split", required=True)
    ap.add_argument("--groups-csv", help="유사 사진 묶음(id, group). --emb를 쓰면 필요하다")
    ap.add_argument("--emb", action="append", default=[], metavar="이름=NPZ", help="Pawpularity 고정 임베딩. 여러 번 쓸 수 있다")
    ap.add_argument("--out", required=True, type=pathlib.Path)
    a = ap.parse_args()
    df = pd.read_csv(a.train_csv)
    fold = load(a.split, df["PetID" if a.task == "adoption" else "Id"])
    if a.task == "adoption":
        check_groups(fold, df["RescuerID"])
    if a.emb:
        if not a.groups_csv:
            ap.error("--emb에는 --groups-csv가 필요하다")
        df["group"] = pd.read_csv(a.groups_csv).set_index("id")["group"].loc[df["Id"]].to_numpy()
        check_groups(fold, df["group"])
    for e in a.emb:
        df = with_embedding(df, *e.split("=", 1))
    res = {"task": a.task, "seed": SEED, "rounds": ROUNDS, "params": LGB, "ridge_alpha": RIDGE_ALPHA, "ridge_alphas": RIDGE_ALPHAS.tolist(), "inner_folds": INNER_FOLDS, "lightgbm": lgb.__version__,
           **(run_adoption if a.task == "adoption" else run_pawpularity)(df, fold)}
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(res, indent=1, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({k: v for k, v in res.items() if k != "params"}, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()

"""실험 3b: Adoption 게시물의 대표 사진(1번)과 모델 1위 사진을 비교하고, 사진 예측 점수를 표 모델에 더해 본다(H5 보강).

예측 점수는 Pawpularity 개발용 사진 전체로 맞춘 Ridge(alpha는 묶음 안쪽 4겹에서 고름)를 Adoption 사진 임베딩에 적용한 값이다.
모두 예측끼리의 비교이고 실제 조회나 입양 반응이 아니다. 최종 시험용 구조자의 게시물은 읽자마자 버린다.
사용: python -m src.phase2.listings --paw-csv <csv> --paw-split splits/pawpularity.csv --groups-csv <csv> --adoption-csv <csv> --adoption-split splits/adoption.csv --out <json> 이름=<Pawpularity npz>,<Adoption npz> ...
"""
import argparse
import json
import pathlib

import lightgbm as lgb
import numpy as np
import pandas as pd

from ..validation import baselines as B
from ..validation.splits import SEED, check_groups, load

SIZES = [(2, 2), (3, 3), (4, 5), (6, 99)]


def photo_scores(paw: pd.DataFrame, emb_paw: str, emb_ad: str) -> tuple[pd.Series, float]:
    """Adoption 사진 이름(<PetID>-<번호>)마다 예측 점수."""
    log, e = [], np.load(emb_ad)
    tr = B.with_embedding(paw, "m", emb_paw)
    p = B.paw_embedding_ridge_cv("m", True, log)(tr, pd.DataFrame(e["emb"]).add_prefix("emb:m:"))
    return pd.Series(p, index=e["ids"]), log[0]["alpha"]


def per_listing(s: pd.Series) -> pd.DataFrame:
    """게시물마다 사진 수, 대표 사진 점수, 최대, 평균, 대표 사진이 1위인지(동점이면 나눠 셈)."""
    k = s.index.to_series().str.rsplit("-", n=1, expand=True)
    d = pd.DataFrame({"pet": k[0].to_numpy(), "no": k[1].astype(int).to_numpy(), "p": s.to_numpy(float)})
    g = d.groupby("pet")["p"]
    out = pd.DataFrame({"n": g.size(), "max": g.max(), "mean": g.mean(), "cover": d[d["no"] == 1].set_index("pet")["p"]})
    ties = d["p"].eq(d["pet"].map(out["max"])).groupby(d["pet"]).sum()
    out["cover_first"] = (out["cover"] == out["max"]) / ties
    return out


def boot_mean(v: np.ndarray, group: np.ndarray, boot: int = 2000, seed: int = SEED) -> list[float]:
    """구조자 단위로 재표집한 평균의 95% 구간."""
    g = np.unique(group, return_inverse=True)[1]
    s, n, r = np.bincount(g, v), np.bincount(g), np.random.default_rng(seed)
    w = r.multinomial(len(n), np.full(len(n), 1 / len(n)), boot)
    return [float(x) for x in np.quantile((w @ s) / (w @ n), [0.025, 0.975])]


def cover_report(t: pd.DataFrame, rescuer: pd.Series) -> dict:
    t = t[t["n"] >= 2]
    r = rescuer.loc[t.index].to_numpy(str)

    def one(m: np.ndarray) -> dict:
        x, gap = t[m], (t["max"] - t["cover"])[m].to_numpy()
        rnd = 1 / x["n"].to_numpy(float)
        return {"listings": int(m.sum()), "cover_first": float(x["cover_first"].mean()), "cover_first_ci95": boot_mean(x["cover_first"].to_numpy(float), r[m]), "random_first": float(rnd.mean()),
                "excess_ci95": boot_mean(x["cover_first"].to_numpy(float) - rnd, r[m]), "gap_mean": float(gap.mean()), "gap_quantiles": dict(zip(["p10", "p25", "p50", "p75", "p90"], np.quantile(gap, [0.1, 0.25, 0.5, 0.75, 0.9]).tolist())),
                "gap_vs_random_mean": float((x["max"] - x["mean"]).mean()), "cover_minus_mean": float((x["cover"] - x["mean"]).mean()), "cover_minus_mean_ci95": boot_mean((x["cover"] - x["mean"]).to_numpy(), r[m])}
    n = t["n"].to_numpy()
    return {"all": one(np.ones(len(t), bool)), **{f"{a}~{b}": one((n >= a) & (n <= b)) for a, b in SIZES if ((n >= a) & (n <= b)).any()}}


def lgbm_with(cols: list[str]):
    def fit_predict(tr, va):
        f = lambda d: pd.concat([B.adoption_features(d), d[cols]], axis=1)
        m = lgb.train({**B.LGB, "objective": "multiclass", "num_class": 5}, lgb.Dataset(f(tr), tr["AdoptionSpeed"], categorical_feature=B.ADOPT_CAT), B.ROUNDS)
        return m.predict(f(va))
    return fit_predict


def paired(a: dict, b: dict) -> dict:
    """겹마다 짝지은 차이(b - a)."""
    out = {}
    for c in ("qwk", "hit"):
        d = np.array([y[c] - x[c] for x, y in zip(a["folds"], b["folds"])])
        out[c] = {"mean": float(d.mean()), "sd": float(d.std(ddof=1)), "folds": d.tolist()}
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    for k in ("paw-csv", "paw-split", "groups-csv", "adoption-csv", "adoption-split"):
        ap.add_argument(f"--{k}", required=True)
    ap.add_argument("--out", required=True, type=pathlib.Path)
    ap.add_argument("models", nargs="+", metavar="이름=PAW_NPZ,ADOPTION_NPZ")
    a = ap.parse_args()
    paw = pd.read_csv(a.paw_csv)
    paw["group"] = pd.read_csv(a.groups_csv).set_index("id")["group"].loc[paw["Id"]].to_numpy()
    fold = load(a.paw_split, paw["Id"])
    check_groups(fold, paw["group"])
    paw, _ = B.dev_only(paw, fold)
    ad = pd.read_csv(a.adoption_csv)
    fold = load(a.adoption_split, ad["PetID"])
    check_groups(fold, ad["RescuerID"])
    ad, fold = B.dev_only(ad, fold)
    base = B.eval_adoption(ad, fold, B.out_of_fold(ad, fold, B.adoption_lgbm))
    res = {"seed": SEED, "listings_dev": len(ad), "table": base, "models": {}}
    for name, spec in (m.split("=", 1) for m in a.models):
        s, alpha = photo_scores(paw, *spec.split(","))
        t = per_listing(s)
        assert t.index.isin(ad["PetID"]).all() and t["cover"].notna().all()
        d = ad.join(t.rename(columns={"cover": "ph_cover", "max": "ph_max", "mean": "ph_mean"})[["ph_cover", "ph_max", "ph_mean"]], on="PetID")
        e = B.eval_adoption(d, fold, B.out_of_fold(d, fold, lgbm_with(["ph_cover", "ph_max", "ph_mean"])))
        res["models"][name] = {"alpha": alpha, "photos": len(s), "cover": cover_report(t, ad.set_index("PetID")["RescuerID"]), "table_plus_photo": e, "diff": paired(base, e)}
        c, f = res["models"][name]["cover"]["all"], res["models"][name]["diff"]
        print(name, f"대표=1위 {c['cover_first']:.1%} (무작위 {c['random_first']:.1%}), 차이 중앙값 {c['gap_quantiles']['p50']:.2f}점, QWK {e['mean']['qwk']:.3f} ({f['qwk']['mean']:+.3f}), 적중률 {e['mean']['hit']:.1%} ({f['hit']['mean']:+.1%})", flush=True)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(res, indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()

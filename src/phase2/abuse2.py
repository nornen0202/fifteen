"""실험 2a 2판: 통과 쪽 학습과 문턱에 거를 사진과 같은 출처(Open Images)의 개·고양이를 넣는다. 규칙은 docs/PROTOCOL-phase2.md.

기본은 학습과 문턱 고르기 분할, 대조군 200장 점검만 계산한다. 기본 실행은 시험 행을 읽지 않는다.
시험 분할은 모델을 정해 잠근 뒤 --test --locked <개발용 결과 json>을 붙여 한 번만 잰다. 모델 파일과 문턱이 잠근 값과 다르거나 결과 파일이 이미 있으면 멈춘다.
사용: python -m src.phase2.abuse2 [--test --locked <json>] --splits splits --paw-csv <csv> --out <json> 이름=<Pawpularity npz>,<거를 사진 npz>,<2판 개·고양이 npz>,<대조군 npz> ...
"""
import argparse
import json
import pathlib

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression

from ..validation.splits import SEED
from .abuse import MAIN, MAX_DEV_FPR, parts, pick_threshold, rate


def weights(n_bad: int, n_paw: int, n_oi: int) -> np.ndarray:
    """거를 사진 절반, 통과 쪽 절반(그 안에서 PetFinder.my와 Open Images 반반). 합은 사진 수."""
    n = n_bad + n_paw + n_oi
    return np.repeat([n / 2 / n_bad, n / 4 / n_paw, n / 4 / n_oi], [n_bad, n_paw, n_oi])


def rates(flag: np.ndarray, kind: np.ndarray) -> dict:
    return {"all": rate(flag), **{str(k): rate(flag[kind == k]) for k in sorted(set(kind))}}


def run(bad: pd.DataFrame, e_bad: np.ndarray, fold: np.ndarray, human: np.ndarray, e_paw: np.ndarray, pets: pd.DataFrame, e_pet: np.ndarray,
        e_ctl: np.ndarray, ctl_kind: np.ndarray, test: bool = False, locked: float | None = None) -> dict:
    """bad는 split·category, pets는 category·role 열을 갖는다. test가 아니면 시험 행을 정규화 전에 잘라 낸다."""
    part, role = parts(bad), pets["role"].to_numpy(str)
    if not test:
        kb, kp, ko = part != "test", fold != 4, role != "test"
        bad, part, e_bad, fold, human, e_paw = bad[kb], part[kb], e_bad[kb], fold[kp], human[kp], e_paw[kp]
        pets, role, e_pet = pets[ko], role[ko], e_pet[ko]
    unit = lambda e: e / np.linalg.norm(e, axis=1, keepdims=True)
    e_bad, e_paw, e_pet, cat, kind = unit(e_bad), unit(e_paw), unit(e_pet), bad["category"].to_numpy(str), pets["category"].to_numpy(str)
    main, fp = np.isin(cat, MAIN), np.isin(fold, [0, 1, 2])
    x = [e_bad[main & (part == "fit")], e_paw[fp], e_pet[role == "fit"]]
    n = [len(v) for v in x]
    m = LogisticRegression(max_iter=2000).fit(np.vstack(x), np.repeat([1, 0, 0], n), sample_weight=weights(*n))
    b, g, o = (m.decision_function(e) for e in (e_bad, e_paw, e_pet))
    each = [pick_threshold(g[fold == 3]), pick_threshold(o[role == "dev"])]
    c = max(each)  # 둘 다 MAX_DEV_FPR 이하인 가장 낮은 문턱
    if locked is not None:
        if abs(c - locked) > 1e-3:
            raise ValueError(f"다시 고른 문턱 {c}가 잠근 문턱 {locked}와 다르다")
        c = locked

    def report(name: str, f: int) -> dict:
        q, r = part == name, role == name
        return {"recall": rate(b[main & q] >= c), "by_category": {str(k): rate(b[q & (cat == k)] >= c) for k in sorted(set(cat[q]))},
                "false_alarm_petfinder": rate(g[fold == f] >= c), "false_alarm_petfinder_with_human": rate(g[(fold == f) & (human == 1)] >= c),
                "false_alarm_openimages": rates(o[r] >= c, kind[r])}

    out = {"threshold": c, "threshold_petfinder_openimages": each, "n_fit_bad_petfinder_openimages": n, "dev": report("dev", 3),
           "control_false_alarm": rates(m.decision_function(unit(e_ctl)) >= c, ctl_kind)}
    if test:
        out["test"] = report("test", 4)
    return out


def locked_models(test: bool, locked: pathlib.Path | None, out: pathlib.Path) -> dict:
    """--test의 조건: 잠근 개발용 결과가 있고, 시험 결과 파일이 아직 없어야 한다."""
    if test != (locked is not None):
        raise ValueError("--test와 --locked는 함께 쓴다")
    if not test:
        return {}
    if out.exists():
        raise FileExistsError(f"{out}: 시험은 한 번만 잰다")
    return json.loads(locked.read_text(encoding="utf-8"))["models"]


def one_model(*embs) -> str | None:
    """임베딩 파일들이 같은 모델 파일에서 나왔는지 본다. 해시를 적기 전에 만든 파일만 있으면 None."""
    got = {str(e["model_sha256"]) if "model_sha256" in e else None for e in embs}
    if len(got) != 1:
        raise ValueError(f"임베딩을 만든 모델 파일이 서로 다르다: {got}")
    return got.pop()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--splits", default="splits", type=pathlib.Path)
    ap.add_argument("--paw-csv", required=True)
    ap.add_argument("--out", required=True, type=pathlib.Path)
    ap.add_argument("--test", action="store_true")
    ap.add_argument("--locked", type=pathlib.Path)
    ap.add_argument("models", nargs="+", metavar="이름=PAW,BAD,PETS2,CONTROL")
    a = ap.parse_args()
    lock = locked_models(a.test, a.locked, a.out)
    lists = []
    for k in ("h4_openimages", "h4_openimages_pets2", "h4_openimages_pets"):
        t = pd.read_csv(a.splits / f"{k}.csv")
        lists.append(t[~t["id"].isin(pd.read_csv(a.splits / f"{k}_removed.csv")["id"])].reset_index(drop=True))
    bad, pets, ctl = lists
    assert pd.concat(lists)["id"].is_unique
    if not a.test:
        bad, pets = bad[bad["split"] != "test"].reset_index(drop=True), pets[pets["role"] != "test"].reset_index(drop=True)
        lists = [bad, pets, ctl]
    human, folds = pd.read_csv(a.paw_csv).set_index("Id")["Human"], pd.read_csv(a.splits / "pawpularity.csv").set_index("id")["fold"]
    res = {"seed": SEED, "max_dev_fpr": MAX_DEV_FPR, "models": {}}
    for name, spec in (m.split("=", 1) for m in a.models):
        g, *z = (np.load(p) for p in spec.split(","))
        e_bad, e_pet, e_ctl = (pd.DataFrame(v["emb"], index=v["ids"]).loc[t["id"]].to_numpy() for v, t in zip(z, lists, strict=True))
        fold = folds.loc[g["ids"]].to_numpy()
        assert (fold != -1).all()
        paw_ids, e_paw = g["ids"], g["emb"]
        if not a.test:
            paw_ids, e_paw, fold = paw_ids[fold != 4], e_paw[fold != 4], fold[fold != 4]
        sha = one_model(g, *z)
        if a.test and sha != lock[name]["model_sha256"]:
            raise ValueError(f"{name}: 잠근 모델 파일이 아니다")
        r = res["models"][name] = run(bad, e_bad, fold, human.loc[paw_ids].to_numpy(), e_paw, pets, e_pet, e_ctl, ctl["category"].to_numpy(str), a.test, lock[name]["threshold"] if a.test else None)
        r["model_sha256"] = sha
        s = lambda v: f"{v['blocked']}/{v['n']}={v['rate']:.1%}"
        for q in ("dev", "test") if a.test else ("dev",):
            print(name, q, "재현율", s(r[q]["recall"]), "PetFinder 오탐", s(r[q]["false_alarm_petfinder"]), "Open Images 오탐", {k: s(v) for k, v in r[q]["false_alarm_openimages"].items()})
            print("  범주별", {k: s(v) for k, v in r[q]["by_category"].items()})
        print("  대조군 오탐", {k: s(v) for k, v in r["control_false_alarm"].items()}, flush=True)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(res, indent=1, ensure_ascii=False, allow_nan=False), encoding="utf-8")


if __name__ == "__main__":
    main()

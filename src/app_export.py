"""앱이 읽는 모델 파일을 만든다: 모델(내보내기 도구의 메모만 지운 것, clean_model.py), 점수 회귀와 2a 분류기의 계수, 잠근 두 문턱.

2a 분류기의 계수는 2단계에서 저장하지 않았다. 같은 자료(시험 행 제외)와 같은 규칙으로 다시 맞추고, 문턱과 개발용 결과가
잠근 기록과 같을 때만 쓴다. 모델, 회귀, 문턱은 새로 정하지 않는다.

사용: python -m src.app_export [--artifacts <폴더>] [--paw-csv <train.csv>]
결과: <artifacts>/app/model/ 의 model.onnx, heads.bin(float32: 회귀 1,280개, 2a 1,280개), 그리고 저장소의 app/www/model.lock.json
"""
import argparse
import hashlib
import json
import pathlib

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression

from .clean_model import clean, same
from .paths import ARTIFACTS, DATA
from .phase2.abuse import MAIN, parts, pick_threshold
from .phase2.abuse2 import weights

ROOT = pathlib.Path(__file__).resolve().parent.parent
LOCK = ROOT / "app" / "www" / "model.lock.json"
MODEL_SHA = "d6c3f7192321fe1e98fd8c906cb401149c7323514a3e030304d8f6bf43fe04b8"  # docs/PROTOCOL-phase2.md 실험 1의 결정 기록. 시험을 잰 원본이며, 특징값과 기록은 모두 이 해시를 가리킨다
HEAD_SHA = "743a4f3c90924b7991732c13c91cc852152758d881561f922e091d2c861c6be4"
NAME = "v4_d1_pool"


def sha256(p: pathlib.Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def app_model() -> pathlib.Path:
    """앱에 싣는 모델 파일. 잠근 파일이고, 시험을 잰 원본에서 메모만 지운 것인지 확인한다."""
    f, want = ARTIFACTS / "app/model/model.onnx", json.loads(LOCK.read_text(encoding="utf-8"))["files"]["model.onnx"]
    if (sha256(f), want["derived_from"]) != (want["sha256"], MODEL_SHA):
        raise ValueError(f"{f}: 잠근 모델 파일이 아니다")
    return f


def linear(h) -> tuple[np.ndarray, float]:
    """표준화 + Ridge를 식 하나(w·x + b)로 합친다."""
    w = h["coef"] / h["scale"]
    return w, float(h["intercept"]) - float(h["mean"] @ w)


def fit_pet(emb: pathlib.Path, paw_csv: pathlib.Path, locked: dict) -> tuple[np.ndarray, float]:
    """abuse2.run의 개발용 부분과 같은 맞추기. 잠근 기록과 다르면 멈춘다."""
    z = {k: np.load(emb / f"{k}.npz") for k in ("bad_dev", "paw", "pets2_dev")}
    for k, v in z.items():
        if str(v["model_sha256"]) != MODEL_SHA:
            raise ValueError(f"{k}: 임베딩을 만든 모델이 다르다")
    lists = []
    for k in ("h4_openimages", "h4_openimages_pets2"):
        t = pd.read_csv(ROOT / "splits" / f"{k}.csv")
        t = t[~t["id"].isin(pd.read_csv(ROOT / "splits" / f"{k}_removed.csv")["id"])]
        lists.append(t[t["split" if k == "h4_openimages" else "role"] != "test"].reset_index(drop=True))
    bad, pets = lists
    unit = lambda e: e / np.linalg.norm(e, axis=1, keepdims=True)
    take = lambda k, ids: unit(pd.DataFrame(z[k]["emb"], index=z[k]["ids"]).loc[ids].to_numpy())
    e_bad, e_pet = take("bad_dev", bad["id"]), take("pets2_dev", pets["id"])
    fold = pd.read_csv(ROOT / "splits" / "pawpularity.csv").set_index("id")["fold"].loc[z["paw"]["ids"]].to_numpy()
    keep = np.isin(fold, [0, 1, 2, 3])
    fold, e_paw = fold[keep], unit(z["paw"]["emb"][keep])
    part, main, role = parts(bad), np.isin(bad["category"].to_numpy(str), MAIN), pets["role"].to_numpy(str)
    x = [e_bad[main & (part == "fit")], e_paw[np.isin(fold, [0, 1, 2])], e_pet[role == "fit"]]
    n = [len(v) for v in x]
    m = LogisticRegression(max_iter=2000).fit(np.vstack(x), np.repeat([1, 0, 0], n), sample_weight=weights(*n))
    g, o, b = m.decision_function(e_paw[fold == 3]), m.decision_function(e_pet[role == "dev"]), m.decision_function(e_bad[main & (part == "dev")])
    t = locked["threshold"]
    got = {"n": n, "blocked": [int((v >= t).sum()) for v in (b, g, o)]}
    want = {"n": locked["n_fit_bad_petfinder_openimages"], "blocked": [locked["dev"]["recall"]["blocked"], locked["dev"]["false_alarm_petfinder"]["blocked"], locked["dev"]["false_alarm_openimages"]["all"]["blocked"]]}
    if got != want or abs(max(pick_threshold(g), pick_threshold(o)) - t) > 1e-3:
        raise ValueError(f"잠근 2a 기록과 다르다: {got} != {want}")
    return m.coef_[0], float(m.intercept_[0])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--artifacts", default=ARTIFACTS, type=pathlib.Path)
    ap.add_argument("--paw-csv", default=DATA / "competition/raw/petfinder-pawpularity-score/train.csv", type=pathlib.Path)
    a = ap.parse_args()
    src, head = a.artifacts / "models/d1/mobilenetv4_conv_small_d1_pool.w16.onnx", a.artifacts / "heads" / f"{NAME}_h1.npz"
    if (sha256(src), sha256(head)) != (MODEL_SHA, HEAD_SHA):
        raise ValueError("잠근 모델이나 회귀 파일이 아니다")
    pet = json.loads((ROOT / "results/raw/phase2_abuse2_d1_dev.json").read_text(encoding="utf-8"))["models"][NAME]
    dup = json.loads((ROOT / "results/raw/phase2_dup_d1_dev.json").read_text(encoding="utf-8"))["models"][f"{NAME}+phash"]
    if {pet["model_sha256"], dup["model_sha256"]} != {MODEL_SHA} or dup["rule"]["hash"] != -1:
        raise ValueError("문턱을 정한 모델이 다르거나 해시를 쓰는 규칙이다")
    (w, b), (pw, pb) = linear(np.load(head)), fit_pet(a.artifacts / "embeddings" / NAME, a.paw_csv, pet)
    meta = json.loads((src.parent / f"{src.name.split('.')[0]}.json").read_text(encoding="utf-8"))
    out = a.artifacts / "app" / "model"
    out.mkdir(parents=True, exist_ok=True)
    raw = src.read_bytes()
    same(raw, cleaned := clean(raw))
    (out / "model.onnx").write_bytes(cleaned)
    np.concatenate([w, pw]).astype("<f4").tofile(out / "heads.bin")
    lock = {"dim": len(w), "mean": meta["mean"], "std": meta["std"],
            "files": {f: {"sha256": sha256(out / f), "bytes": (out / f).stat().st_size} for f in ("model.onnx", "heads.bin")},
            "score": {"bias": b, "head_npz_sha256": HEAD_SHA},
            "not_pet": {"bias": pb, "threshold": pet["threshold"], "input": "unit length", "source": "results/raw/phase2_abuse2_d1_dev.json"},
            "duplicate": {"cos": dup["rule"]["cos"], "source": "results/raw/phase2_dup_d1_dev.json"}}
    lock["files"]["model.onnx"]["derived_from"] = MODEL_SHA
    LOCK.write_text(json.dumps(lock, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps(lock, indent=1))


if __name__ == "__main__":
    main()

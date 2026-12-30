"""H1 최종 시험(Pawpularity 15%, fold -1). 승인 뒤 한 번만 쓴다.

  fit    개발용 사진 전체로 점수 회귀(표준화 + Ridge)를 맞춰 잠근다. alpha는 묶음 안쪽 4겹에서 고른다(5겹 평가와 같은 규칙).
  check  시험 경로 점검: 개발용 한 겹을 zip에서 새로 읽어 임베딩하고, 저장해 둔 임베딩과 5겹 결과가 같은지 본다. 시험용 사진은 열지 않는다.
  test   잠근 모델과 회귀로 시험용 사진을 잰다. --approved에 승인 메일 id를 적어야 하고, 결과 파일이 이미 있으면 멈춘다.

사용:
  python -m src.phase2.final_h1 fit --model <onnx> --emb <Pawpularity npz> --train-csv <csv> --groups-csv <csv> --head <head.npz>
  python -m src.phase2.final_h1 check --fold 0 --zip <대회 zip> --model ... --emb ... --train-csv ... --groups-csv ...
  python -m src.phase2.final_h1 test --approved <메일 id> --zip <대회 zip> --model <onnx> --train-csv <csv> --groups-csv <csv> --head <head.npz> --out <json>
"""
import argparse
import hashlib
import json
import pathlib
import zipfile

import numpy as np
import onnxruntime as ort
import pandas as pd

from ..data.photo_cache import PREFIX, shrink
from ..validation import baselines as B
from ..validation.metrics import order_accuracy, rmse
from ..validation.splits import SEED, TEST, check_groups, load
from .evaluate import group_boot_rmse


def fit(x: np.ndarray, y: np.ndarray, group: np.ndarray) -> dict:
    """baselines.paw_embedding_ridge_cv와 같은 규칙. 예측 대신 계수를 남긴다."""
    x, y = np.asarray(x, np.float64), np.asarray(y, float)
    inner = B.inner_folds(pd.DataFrame({"group": group}), True)
    curve = np.mean([np.sqrt(np.mean((B.ridge_path(x[inner != k], y[inner != k], x[inner == k]) - y[inner == k][:, None]) ** 2, axis=0)) for k in range(B.INNER_FOLDS)], axis=0)
    a = B.pick_alpha(curve)
    m = B.make_pipeline(B.StandardScaler(), B.Ridge(a)).fit(x, y)
    return {"mean": m[0].mean_, "scale": m[0].scale_, "coef": m[1].coef_, "intercept": float(m[1].intercept_), "alpha": a, "inner_rmse": curve}


def predict(h, x: np.ndarray) -> np.ndarray:
    return (np.asarray(x, np.float64) - h["mean"]) / h["scale"] @ h["coef"] + float(h["intercept"])


def embed(zip_path: str, ids, model: pathlib.Path) -> np.ndarray:
    """zip의 원본 사진을 캐시와 같은 방법으로 줄여 한 장씩 임베딩한다."""
    meta = json.loads((model.parent / f"{model.name.split('.')[0]}.json").read_text(encoding="utf-8"))
    mean, std = np.array(meta["mean"], np.float32), np.array(meta["std"], np.float32)
    so = ort.SessionOptions()
    so.intra_op_num_threads = 1
    s, out = ort.InferenceSession(str(model), so, providers=["CPUExecutionProvider"]), []
    with zipfile.ZipFile(zip_path) as z:
        for i in ids:
            v = (shrink(z.read(f"{PREFIX['pawpularity']}{i}.jpg"))[0][None].astype(np.float32) / 255 - mean) / std
            out.append(s.run(None, {"input": v.transpose(0, 3, 1, 2)})[0])
    return np.concatenate(out)


def report(y, p, group, base: float) -> dict:
    return {"n": len(y), "rmse": rmse(y, p), "rmse_ci95": group_boot_rmse(y, p, group), "rmse_mean_baseline": rmse(y, np.full(len(y), base)), "order": {f"diff{d}": order_accuracy(y, p, d) for d in (10, 20, 30)}}


def sha256(p: pathlib.Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def main() -> None:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    f, c, t = (sub.add_parser(k) for k in ("fit", "check", "test"))
    for p in (f, c, t):
        p.add_argument("--model", required=True, type=pathlib.Path)
        p.add_argument("--train-csv", required=True)
        p.add_argument("--groups-csv", required=True)
        p.add_argument("--split", default="splits/pawpularity.csv")
    for p in (f, c):
        p.add_argument("--emb", required=True)
    for p in (c, t):
        p.add_argument("--zip", required=True)
    for p in (f, t):
        p.add_argument("--head", required=True, type=pathlib.Path)
    c.add_argument("--fold", type=int, default=0, choices=range(5))
    t.add_argument("--approved", required=True)
    t.add_argument("--out", required=True, type=pathlib.Path)
    a = ap.parse_args()
    if a.cmd == "test" and a.out.exists():
        raise FileExistsError(f"{a.out}: 최종 시험은 한 번만 잰다")
    df = pd.read_csv(a.train_csv)
    df["group"] = pd.read_csv(a.groups_csv).set_index("id")["group"].loc[df["Id"]].to_numpy()
    fold = load(a.split, df["Id"])
    check_groups(fold, df["group"])
    sha = sha256(a.model)
    if a.cmd == "test":
        h = np.load(a.head)
        if str(h["model_sha256"]) != sha:
            raise ValueError("잠근 모델 파일이 아니다")
        d = df[fold == TEST]
        p = predict(h, embed(a.zip, d["Id"], a.model))
        r = {"seed": SEED, "approved": a.approved, "model_sha256": sha, "head_sha256": sha256(a.head), "alpha": float(h["alpha"]), **report(d["Pawpularity"].to_numpy(float), p, d["group"], float(h["y_mean"]))}
        a.out.write_text(json.dumps(r, indent=1, ensure_ascii=False), encoding="utf-8")
        print({k: r[k] for k in ("n", "rmse", "rmse_ci95", "rmse_mean_baseline")}, f"순서 {r['order']['diff20']['acc']:.1%}")
        return
    df, fold = B.dev_only(df, fold)
    z = np.load(a.emb)
    x, y = pd.DataFrame(z["emb"], index=z["ids"]).loc[df["Id"]].to_numpy(), df["Pawpularity"].to_numpy(float)
    if a.cmd == "fit":
        if a.head.exists():
            raise FileExistsError(f"{a.head}: 잠근 회귀는 덮어쓰지 않는다")
        if str(z["model_sha256"]) != sha:
            raise ValueError("임베딩을 만든 모델 파일이 다르다")
        h = fit(x, y, df["group"].to_numpy())
        a.head.parent.mkdir(parents=True, exist_ok=True)
        np.savez(a.head, **h, model_sha256=sha, n=len(y), y_mean=y.mean())
        print({"n": len(y), "dim": x.shape[1], "alpha": h["alpha"], "rmse_train": round(rmse(y, predict(h, x)), 3), "model_sha256": sha, "head_sha256": sha256(a.head)})
        return
    va = fold == a.fold
    e = embed(a.zip, df["Id"][va], a.model)
    cos = (e * x[va]).sum(1) / np.linalg.norm(e, axis=1) / np.linalg.norm(x[va], axis=1)
    h = fit(x[~va], y[~va], df["group"].to_numpy()[~va])
    r = report(y[va], predict(h, e), df["group"].to_numpy()[va], y[~va].mean())
    print({"fold": a.fold, "n": r["n"], "alpha": h["alpha"], "rmse": round(r["rmse"], 6), "cos_min": round(float(cos.min()), 7), "max_abs_diff": float(np.abs(e - x[va]).max())})


if __name__ == "__main__":
    main()

"""합격 기준 1(브라우저와 파이썬의 일치)의 파이썬 쪽. 개발용 사진(최종 시험 15% 제외)만 쓴다.

  pick     시드 2027로 200장을 골라 <폴더>/photos에 풀고, 파이썬 경로(shrink → onnxruntime → 잠근 회귀)의 임베딩을 python.npz로 적는다
  compare  브라우저 결과(browser.bin, float32 200×1,280)와 비교해 parity.json을 쓴다. 못 채우면 종료 코드 1

사용: python -m app.tests.parity pick|compare [--dir <산출물 폴더>/app/parity]
"""
import argparse
import concurrent.futures as cf
import json
import pathlib
import sys
import threading
import zipfile

import numpy as np
import onnxruntime as ort
import pandas as pd

from src.app_export import HEAD_SHA, ROOT, app_model, linear, sha256
from src.data.photo_cache import PREFIX, shrink
from src.paths import ARTIFACTS, DATA

SEED, N, SETS, K = 2027, 200, 200, 5
BIG = [f"pet{i}" for i in range(1, 9)]


def pick(d: pathlib.Path) -> None:
    s = pd.read_csv(ROOT / "splits/pawpularity.csv")
    dev = np.sort(s.loc[s["fold"].isin(range(5)), "id"].to_numpy(str))
    ids = np.random.default_rng(SEED).choice(dev, N, replace=False)
    model = app_model()
    lock = json.loads((ROOT / "app/www/model.lock.json").read_text())
    mean, std = np.array(lock["mean"], np.float32), np.array(lock["std"], np.float32)
    so = ort.SessionOptions()
    so.intra_op_num_threads = 1
    sess, local = ort.InferenceSession(str(model), so, providers=["CPUExecutionProvider"]), threading.local()
    (d / "photos").mkdir(parents=True, exist_ok=True)

    def one(i: str) -> np.ndarray:
        if i.startswith("pet"):  # 직접 그린 12MP 사진. 판정에는 넣지 않고 큰 사진의 축소만 따로 본다
            b = (ARTIFACTS / f"photos/{i}.jpg").read_bytes()
        else:
            if not hasattr(local, "z"):
                local.z = zipfile.ZipFile(DATA / "competition/petfinder-ai-fur-good.zip")
            b = local.z.read(f"{PREFIX['pawpularity']}{i}.jpg")
        (d / "photos" / f"{i}.jpg").write_bytes(b)
        v = (shrink(b)[0][None].astype(np.float32) / 255 - mean) / std
        return sess.run(None, {"input": v.transpose(0, 3, 1, 2)})[0][0]

    ids = np.array([*ids, *BIG])
    with cf.ThreadPoolExecutor(4) as ex:
        emb = np.array(list(ex.map(one, ids)))
    np.savez(d / "python.npz", ids=ids, emb=emb)
    (d / "ids.json").write_text(json.dumps(ids.tolist()))


def compare(d: pathlib.Path) -> None:
    z, b = np.load(d / "python.npz"), np.fromfile(d / "browser.bin", "<f4").reshape(N + len(BIG), -1)
    p, head = z["emb"], ARTIFACTS / "heads/v4_d1_pool_h1.npz"
    assert sha256(head) == HEAD_SHA
    w, c = linear(np.load(head))
    cos = (p * b).sum(1) / np.linalg.norm(p, axis=1) / np.linalg.norm(b, axis=1)
    sp, sb = p @ w + c, np.array(json.loads((d / "browser_scores.json").read_text()))
    big = {"cos_min": float(cos[N:].min()), "score_diff_max": float(np.abs(sp - sb)[N:].max())}
    cos, sp, sb = cos[:N], sp[:N], sb[:N]
    r = np.random.default_rng(SEED)
    sets = np.array([r.choice(N, K, replace=False) for _ in range(SETS)])
    same = sp[sets].argmax(1) == sb[sets].argmax(1)
    diff = np.abs(sp - sb)
    out = {"seed": SEED, "photos": N, "cos_median": float(np.median(cos)), "cos_min": float(cos.min()), "score_diff_median": float(np.median(diff)), "score_diff_max": float(diff.max()),
           "sets": SETS, "same_cover": float(same.mean()), "worst": z["ids"][np.argsort(cos)[:3]].tolist(), "big_photos_12mp": big, "model_sha256": sha256(app_model())}
    out["pass"] = {"cos_median>=0.999": out["cos_median"] >= 0.999, "cos_min>=0.99": out["cos_min"] >= 0.99, "score_diff_median<=0.5": out["score_diff_median"] <= 0.5, "same_cover>=0.95": out["same_cover"] >= 0.95}
    (d / "parity.json").write_text(json.dumps(out, indent=1))
    print(json.dumps(out, indent=1))
    sys.exit(not all(out["pass"].values()))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["pick", "compare"])
    ap.add_argument("--dir", default=ARTIFACTS / "app/parity", type=pathlib.Path)
    a = ap.parse_args()
    {"pick": pick, "compare": compare}[a.cmd](a.dir)

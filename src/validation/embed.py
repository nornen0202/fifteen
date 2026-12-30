"""Pawpularity 사진의 소형 모델 고정 임베딩(fp32)을 계산하고, 일부 사진에서 fp16과 비교한다(CPU, 학습 없음).

전처리는 dup_features와 같다: 사진 전체를 224x224로 눌러 넣고 모델별 평균·표준편차로 정규화한다.
사용: python -m src.validation.embed --images <train 폴더> --models <onnx 폴더> --keys a,b,c --out-dir <폴더> [--threads 4] [--fp16-sample 1000]
"""
import argparse
import concurrent.futures as cf
import json
import pathlib

import numpy as np
import onnxruntime as ort
from PIL import Image

SEED = 2027


def load(p: pathlib.Path) -> tuple[str, np.ndarray]:
    with Image.open(p) as im:
        im.draft("RGB", (448, 448))
        return p.stem, np.asarray(im.convert("RGB").resize((224, 224), Image.BICUBIC), np.float32) / 255


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--images", required=True, type=pathlib.Path)
    ap.add_argument("--models", required=True, type=pathlib.Path)
    ap.add_argument("--keys", required=True)
    ap.add_argument("--out-dir", required=True, type=pathlib.Path)
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--fp16-sample", type=int, default=1000)
    a = ap.parse_args()
    keys = a.keys.split(",")
    so = ort.SessionOptions()
    so.intra_op_num_threads = a.threads
    sess = {(k, t): ort.InferenceSession(str(a.models / f"{k}.{t}.onnx"), so, providers=["CPUExecutionProvider"]) for k in keys for t in ("fp32", "fp16")}
    meta = {k: json.loads((a.models / f"{k}.json").read_text()) for k in keys}
    norm = {k: (np.array(m["mean"], np.float32), np.array(m["std"], np.float32)) for k, m in meta.items()}
    files = sorted(a.images.glob("*.jpg"))
    sample = set(np.random.default_rng(SEED).choice(len(files), min(a.fp16_sample, len(files)), replace=False).tolist())
    ids, emb, cos = [], {k: [] for k in keys}, {k: [] for k in keys}
    with cf.ThreadPoolExecutor(2) as ex:
        for b in range(0, len(files), 64):
            for i, (pid, rgb) in enumerate(ex.map(load, files[b:b + 64]), b):
                ids.append(pid)
                for k in keys:
                    x = {"input": ((rgb - norm[k][0]) / norm[k][1]).transpose(2, 0, 1)[None]}
                    v = sess[k, "fp32"].run(None, x)[0][0]
                    emb[k].append(v)
                    if i in sample:
                        w = sess[k, "fp16"].run(None, x)[0][0]
                        cos[k].append(float(v @ w / np.linalg.norm(v) / np.linalg.norm(w)))
            if b % 1024 == 0:
                print(b, flush=True)
    a.out_dir.mkdir(parents=True, exist_ok=True)
    info = {}
    for k in keys:
        np.savez(a.out_dir / f"{k}.fp32.npz", ids=np.array(ids), emb=np.array(emb[k], np.float32))
        info[k] = {"dim": len(emb[k][0]), "bytes": {t: v["bytes"] for t, v in meta[k]["files"].items()},
                   "fp16_vs_fp32": {"photos": len(cos[k]), "cos_mean": float(np.mean(cos[k])), "cos_min": float(np.min(cos[k]))}}
    (a.out_dir / "info.json").write_text(json.dumps(info, indent=1))
    print(json.dumps(info))


if __name__ == "__main__":
    main()

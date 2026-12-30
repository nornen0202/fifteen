"""내보낸 ONNX 파일(fp32, fp16, int8)로 캐시 사진의 임베딩을 계산한다(CPU).

사용: python -m src.phase2.embed_files [--cache <폴더>/pawpularity] --out-dir <폴더> [--threads 1] [--limit N] [--only <id 목록 txt>] 이름=<onnx> ...
정규화 평균·표준편차는 onnx 옆의 <모델>.json에서 읽는다(<모델>.<정밀도>.onnx). 결과는 <out-dir>/<이름>.npz (ids, emb, model_sha256).
--only를 주면 목록에 있는 사진만 읽는다(시험 분할의 사진을 열지 않을 때 쓴다).
"""
import argparse
import hashlib
import json
import pathlib
import time

import numpy as np
import onnxruntime as ort

from ..data.photo_cache import CACHE_DIR, PhotoCache


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", default=str(CACHE_DIR / "pawpularity"))
    ap.add_argument("--out-dir", required=True, type=pathlib.Path)
    ap.add_argument("--threads", type=int, default=1)
    ap.add_argument("--limit", type=int)
    ap.add_argument("--only", type=pathlib.Path)
    ap.add_argument("--batch", type=int, default=1)
    ap.add_argument("models", nargs="+", metavar="이름=ONNX")
    a = ap.parse_args()
    x = PhotoCache(a.cache)
    rows = np.arange(len(x.ids))
    if a.only:
        want = a.only.read_text(encoding="utf-8").split()
        rows = np.flatnonzero(np.isin(x.ids, want))
        if len(rows) != len(want):
            raise ValueError(f"목록 {len(want)}개 중 {len(rows)}개만 캐시에 있다")
    rows = rows[:a.limit]
    ids = x.ids[rows]
    a.out_dir.mkdir(parents=True, exist_ok=True)
    so = ort.SessionOptions()
    so.intra_op_num_threads = a.threads
    for spec in a.models:
        name, path = spec.split("=", 1)
        p = pathlib.Path(path)
        meta = json.loads((p.parent / f"{p.name.split('.')[0]}.json").read_text(encoding="utf-8"))
        mean, std = np.array(meta["mean"], np.float32), np.array(meta["std"], np.float32)
        s, t0, emb = ort.InferenceSession(str(p), so, providers=["CPUExecutionProvider"]), time.time(), []
        for b in range(0, len(ids), a.batch):
            v = (x.batch(rows[b:b + a.batch]).astype(np.float32) / 255 - mean) / std
            emb.append(s.run(None, {"input": v.transpose(0, 3, 1, 2)})[0])
        np.savez(a.out_dir / f"{name}.npz", ids=ids, emb=np.concatenate(emb).astype(np.float32), model_sha256=hashlib.sha256(p.read_bytes()).hexdigest())
        print(json.dumps({"name": name, "photos": len(ids), "seconds": round(time.time() - t0, 1), "threads": a.threads, "bytes": p.stat().st_size}), flush=True)


if __name__ == "__main__":
    main()

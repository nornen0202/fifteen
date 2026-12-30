"""Pawpularity 사진의 지각 해시와 DINOv2-S 임베딩을 계산해 저장한다(CPU, 학습 없음).

임베딩은 사진 전체를 224x224로 눌러 넣는다. 잘라 넣으면 구도만 다른 같은 사진을 놓친다.
사용: python -m src.validation.dup_features --images <train 폴더> --model <dinov2_s.fp32.onnx> --out <features.npz> [--threads 4]
"""
import argparse
import concurrent.futures as cf
import pathlib

import numpy as np
import onnxruntime as ort
from PIL import Image

from .groups import phash

MEAN, STD = np.array([0.485, 0.456, 0.406], np.float32), np.array([0.229, 0.224, 0.225], np.float32)


def load(p: pathlib.Path):
    with Image.open(p) as im:
        size = im.size
        im.draft("RGB", (448, 448))
        im = im.convert("RGB")
        x = (np.asarray(im.resize((224, 224), Image.BICUBIC), np.float32) / 255 - MEAN) / STD
        return p.stem, size, phash(im), x.transpose(2, 0, 1)[None]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--images", required=True, type=pathlib.Path)
    ap.add_argument("--model", required=True)
    ap.add_argument("--out", required=True, type=pathlib.Path)
    ap.add_argument("--threads", type=int, default=4)
    a = ap.parse_args()
    so = ort.SessionOptions()
    so.intra_op_num_threads = a.threads
    s = ort.InferenceSession(a.model, so, providers=["CPUExecutionProvider"])
    files = sorted(a.images.glob("*.jpg"))
    ids, sizes, hashes, emb = [], [], [], []
    with cf.ThreadPoolExecutor(2) as ex:
        for b in range(0, len(files), 64):
            for i, z, h, x in ex.map(load, files[b:b + 64]):
                ids.append(i), sizes.append(z), hashes.append(h), emb.append(s.run(None, {"input": x})[0][0])
            if b % 1024 == 0:
                print(b, flush=True)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    np.savez(a.out, ids=np.array(ids), sizes=np.array(sizes), hashes=np.array(hashes, np.uint64), emb=np.array(emb, np.float32))
    print("done", len(ids))


if __name__ == "__main__":
    main()

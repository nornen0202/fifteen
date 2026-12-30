"""중복·유사 사진 묶음: 지각 해시 거리와 임베딩 코사인 유사도로 잇고, 이어진 것은 모두 한 묶음으로 본다.

함수의 임계값에는 기본값을 두지 않는다. Pawpularity에 쓰는 값은 docs/PROTOCOL.md에 고정돼 있다.

사용: python -m src.validation.groups --features <features.npz> --cos 0.86 --hash 6 --out <groups.csv>
"""
import argparse
import pathlib
from collections.abc import Iterable

import numpy as np
import pandas as pd
from PIL import Image
from scipy.fft import dctn


def phash(img: Image.Image) -> np.uint64:
    """64비트 지각 해시: 32x32 회색조의 저주파 8x8 DCT를 중앙값과 비교한다(DC 성분은 중앙값 계산에서 뺀다)."""
    a = np.asarray(img.convert("L").resize((32, 32), Image.LANCZOS), np.float32)
    low = dctn(a, norm="ortho")[:8, :8].ravel()
    bits = low > np.median(low[1:])
    return np.packbits(bits).view(">u8")[0].astype(np.uint64)


def hamming_pairs(hashes: np.ndarray, max_dist: int, chunk: int = 512) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """해시 거리가 max_dist 이하인 쌍 (i < j)과 거리."""
    h = np.asarray(hashes, np.uint64)
    I, J, D = [], [], []
    for s in range(0, len(h), chunk):
        d = np.bitwise_count(h[s:s + chunk, None] ^ h[None, :])
        i, j = np.nonzero(d <= max_dist)
        keep = i + s < j
        I.append(i[keep] + s), J.append(j[keep]), D.append(d[i[keep], j[keep]])
    return np.concatenate(I), np.concatenate(J), np.concatenate(D).astype(int)


def cosine_pairs(emb: np.ndarray, min_cos: float, chunk: int = 512) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """코사인 유사도가 min_cos 이상인 쌍 (i < j)과 유사도."""
    e = np.asarray(emb, np.float32)
    e = e / np.linalg.norm(e, axis=1, keepdims=True)
    I, J, C = [], [], []
    for s in range(0, len(e), chunk):
        c = e[s:s + chunk] @ e.T
        i, j = np.nonzero(c >= min_cos)
        keep = i + s < j
        I.append(i[keep] + s), J.append(j[keep]), C.append(c[i[keep], j[keep]])
    return np.concatenate(I), np.concatenate(J), np.concatenate(C)


def connected_groups(n: int, pairs: Iterable[tuple[int, int]]) -> np.ndarray:
    """이어진 항목끼리 같은 번호를 준다. 번호는 묶음에서 가장 앞선 항목의 위치다."""
    parent = np.arange(n)

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for a, b in pairs:
        ra, rb = find(int(a)), find(int(b))
        if ra != rb:
            parent[max(ra, rb)] = min(ra, rb)
    return np.array([find(i) for i in range(n)])


def duplicate_groups(hashes: np.ndarray, emb: np.ndarray, *, max_hash_dist: int, min_cos: float) -> np.ndarray:
    """해시나 임베딩 중 하나라도 기준에 들면 묶는다("애매하면 묶는다")."""
    hi, hj, _ = hamming_pairs(hashes, max_hash_dist)
    ci, cj, _ = cosine_pairs(emb, min_cos)
    return connected_groups(len(hashes), [*zip(hi, hj), *zip(ci, cj)])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--features", required=True)
    ap.add_argument("--cos", required=True, type=float)
    ap.add_argument("--hash", required=True, type=int)
    ap.add_argument("--out", required=True, type=pathlib.Path)
    a = ap.parse_args()
    f = np.load(a.features)
    g = duplicate_groups(f["hashes"], f["emb"], max_hash_dist=a.hash, min_cos=a.cos)
    pd.DataFrame({"id": f["ids"], "group": f["ids"][g]}).to_csv(a.out, index=False, lineterminator="\n")
    size = np.bincount(g)
    print(f"사진 {len(g)}, 둘 이상 묶음 {(size > 1).sum()}, 묶음에 든 사진 {size[size > 1].sum()}, 가장 큰 묶음 {size.max()}")


if __name__ == "__main__":
    main()

"""중복·유사 쌍의 분포를 내고, 후보 임계값 부근 50쌍을 나란히 붙인 대조표를 만든다.

임계값은 정하지 않는다. Pawpularity 점수를 보면 판단이 치우치므로 점수는 대조표와 표에 넣지 않는다.

사용: python -m src.validation.dup_report --features <features.npz> --images <train 폴더> --out-dir <폴더> [--cos 0.90 --hash 10]
"""
import argparse
import json
import pathlib

import numpy as np
import pandas as pd
from PIL import Image, ImageDraw, ImageFont

from .groups import connected_groups, cosine_pairs, hamming_pairs

SEED = 2027


def pair_table(hashes, emb, min_cos: float, max_hash: int) -> pd.DataFrame:
    """코사인 또는 해시 중 하나라도 느슨한 기준에 드는 모든 쌍과 두 값."""
    e = emb / np.linalg.norm(emb, axis=1, keepdims=True)
    ci, cj, _ = cosine_pairs(e, min_cos)
    hi, hj, _ = hamming_pairs(hashes, max_hash)
    ij = np.unique(np.concatenate([np.stack([ci, cj], 1), np.stack([hi, hj], 1)]), axis=0)
    i, j = ij.T
    return pd.DataFrame({"i": i, "j": j, "cos": np.einsum("ij,ij->i", e[i], e[j]), "hash": np.bitwise_count(hashes[i] ^ hashes[j]).astype(int)})


def grouping(n: int, t: pd.DataFrame, cos: float, h: int) -> dict:
    s = t[(t["cos"] >= cos) | (t["hash"] <= h)]
    g = connected_groups(n, zip(s["i"], s["j"]))
    size = pd.Series(g).value_counts()
    return {"cos": cos, "hash": h, "pairs": len(s), "groups_2plus": int((size > 1).sum()), "photos_in_groups": int(size[size > 1].sum()), "largest": int(size.max())}


def sheet(rows: pd.DataFrame, ids, images: pathlib.Path, out: pathlib.Path, title: str, cols: int = 5, cell: int = 230) -> None:
    font = ImageFont.truetype("malgun.ttf", 17)
    w, h = cell * 2 + 14, cell + 34
    im = Image.new("RGB", (w * cols, h * -(-len(rows) // cols) + 34), "white")
    d = ImageDraw.Draw(im)
    d.text((8, 6), title, fill="black", font=font)
    for k, r in enumerate(rows.itertuples()):
        x, y = (k % cols) * w, (k // cols) * h + 34
        for s, idx in enumerate((r.i, r.j)):
            with Image.open(images / f"{ids[idx]}.jpg") as p:
                p.draft("RGB", (cell * 2, cell * 2))
                p = p.convert("RGB")
                p.thumbnail((cell, cell))
                im.paste(p, (x + s * (cell + 2) + (cell - p.width) // 2, y + 26 + (cell - p.height) // 2))
        d.text((x + 4, y + 2), f"#{r.no}  cos {r.cos:.3f}  해시 {r.hash}", fill="black", font=font)
        d.rectangle([x, y, x + w - 6, y + h - 4], outline="#999")
    im.save(out, quality=88)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--features", required=True)
    ap.add_argument("--images", required=True, type=pathlib.Path)
    ap.add_argument("--out-dir", required=True, type=pathlib.Path)
    ap.add_argument("--cos", type=float)
    ap.add_argument("--hash", type=int)
    a = ap.parse_args()
    f = np.load(a.features)
    ids, hashes, emb = f["ids"], f["hashes"], f["emb"]
    n = len(ids)
    a.out_dir.mkdir(parents=True, exist_ok=True)

    e = emb / np.linalg.norm(emb, axis=1, keepdims=True)
    near_cos, near_hash = np.empty(n), np.empty(n, int)
    for s in range(0, n, 512):
        idx = np.arange(s, min(n, s + 512))
        c = e[idx] @ e.T
        c[np.arange(len(idx)), idx] = -1
        near_cos[idx] = c.max(1)
        h = np.bitwise_count(hashes[idx, None] ^ hashes[None]).astype(int)
        h[np.arange(len(idx)), idx] = 99
        near_hash[idx] = h.min(1)
    t = pair_table(hashes, emb, 0.70, 14)
    cb, hb = np.round(np.arange(0.70, 1.001, 0.02), 2), [0, 2, 4, 6, 8, 10, 12, 14]
    rep = {"n": n, "nearest_cos_quantiles": {str(q): float(np.quantile(near_cos, q)) for q in (0.01, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95, 0.99)},
           "nearest_hash_counts": {int(k): int(v) for k, v in zip(*np.unique(near_hash, return_counts=True))},
           "pairs_by_cos_bin": [{"cos": f"{lo:.2f}~{hi:.2f}", "pairs": int(len(b)), "hash_le_10": int((b["hash"] <= 10).sum())}
                                for lo, hi in zip(cb[:-1], cb[1:]) for b in [t[(t["cos"] >= lo) & (t["cos"] < hi + (hi >= 1) * 0.01)]]],
           "pairs_by_hash": [{"hash": f"{lo + 1}~{hi}" if hi else "0", "pairs": int(len(b)), "cos_median": float(b["cos"].median()) if len(b) else None}
                             for lo, hi in zip([-1] + hb[:-1], hb) for b in [t[(t["hash"] > lo) & (t["hash"] <= hi)]]],
           "grouping": [grouping(n, t, c, h) for c in (0.98, 0.96, 0.94, 0.92, 0.90, 0.88, 0.86, 0.84, 0.82, 0.80) for h in (6, 10)]}
    (a.out_dir / "distribution.json").write_text(json.dumps(rep, indent=1, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(rep, ensure_ascii=False))

    if a.cos is None or a.hash is None:
        return
    # 코사인 구간별 몫(후보 임계값 바로 위아래에 가장 많이)과, 해시만 가까운 쌍을 거리순으로 채운다. 합계 50쌍.
    r = np.random.default_rng(SEED)
    pick = []
    for lo, k in [(-0.04, 6), (-0.02, 12), (0.0, 11), (0.02, 8), (0.04, 6)]:
        b = t[(t["cos"] >= a.cos + lo) & (t["cos"] < a.cos + lo + 0.02)]
        pick.append(b.iloc[np.sort(r.choice(len(b), min(k, len(b)), replace=False))].sort_values("cos"))
    low = t[(t["cos"] < a.cos - 0.04) & (t["hash"] > a.hash)].sort_values(["hash", "cos"], ascending=[True, False])
    pick.append(low.head(50 - sum(map(len, pick))))
    s = pd.concat(pick).reset_index(drop=True)
    s["no"] = s.index + 1
    s.assign(id_a=ids[s["i"]], id_b=ids[s["j"]])[["no", "id_a", "id_b", "cos", "hash"]].to_csv(a.out_dir / "pairs50.csv", index=False)
    sheet(s, ids, a.images, a.out_dir / "pairs50.jpg", f"후보 임계값 부근 {len(s)}쌍 (후보 cos {a.cos}, 해시 {a.hash}, 시드 {SEED})")
    print("쌍", len(s))


if __name__ == "__main__":
    main()

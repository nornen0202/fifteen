"""서버에 저장하는 임베딩을 int8로 줄일 때 원래 내적과 얼마나 다른가. 문턱(잠근 2b의 값)은 바꾸지 않는다.

개발용 자료만 쓴다: Pawpularity 겹 0~4의 사진과, 그 가운데 300장을 고친 사본(문턱을 고를 때 쓴 것). 시험 겹의 사진이 하나라도 있으면 멈춘다.
새로 온 사진은 float32, 저장한 쪽만 int8이다. 저장 형식은 app/server/vectors.js의 shrink와 같다: 벡터마다 배율(가장 큰 절댓값 / 127) 하나와 정수 1,280개.
받아들이는 기준은 재기 전에 정했다: 차이의 최대가 0.003 이하이고, 문턱에서 0.003 넘게 떨어진 쌍의 판정이 하나도 바뀌지 않는다.

사용: python -m src.phase5.stored_vectors --emb <폴더>/v4_d1_pool [--bits 8] --out results/raw/phase5_stored_vectors.json
"""
import argparse
import json
import pathlib

import numpy as np
import pandas as pd

NEAR = 0.003


def find(d: object, key: str) -> float:
    """model.lock.json 어디에 있든 그 이름의 값 하나"""
    if isinstance(d, dict):
        if key in d:
            return d[key]
        return next((x for v in d.values() if (x := find(v, key)) is not None), None)
    return None


def stored(x: np.ndarray, bits: int) -> np.ndarray:
    """저장했다가 다시 읽은 값"""
    top = 2 ** (bits - 1) - 1
    scale = (np.abs(x).max(axis=1, keepdims=True) / top).astype(np.float32)
    return np.rint(x / scale).astype(np.float32) * scale


def compare(new: np.ndarray, old: np.ndarray, bits: int, same: bool, limit: float) -> dict:
    """new(float32)와 old(저장한 것)의 모든 쌍. same이면 자기 자신과의 쌍은 뺀다"""
    q, hist, worst, n = stored(old, bits), np.zeros(100_001, np.int64), 0.0, 0
    hit = changed = far = near = 0
    for i in range(0, len(new), 512):
        a, b = new[i : i + 512] @ old.T, new[i : i + 512] @ q.T
        if same:
            k = np.arange(len(a))
            a[k, i + k] = b[k, i + k] = np.nan
        ok = ~np.isnan(a)
        a, b = a[ok].astype(np.float64), b[ok].astype(np.float64)
        d = np.abs(a - b)
        hist += np.bincount(np.minimum((d * 1e7).astype(np.int64), 100_000), minlength=100_001)
        worst, n, hit = max(worst, float(d.max())), n + len(a), hit + int((a >= limit).sum())
        flip = (a >= limit) != (b >= limit)
        changed, far, near = changed + int(flip.sum()), far + int((flip & (np.abs(a - limit) > NEAR)).sum()), near + int((np.abs(a - limit) <= NEAR).sum())
    return {"pairs": n, "median": float(np.searchsorted(np.cumsum(hist), n / 2) / 1e7), "max": worst, "at_or_above_limit": hit, "within_0.003_of_limit": near, "changed": changed, "changed_farther_than_0.003": far}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--emb", type=pathlib.Path, required=True)
    ap.add_argument("--splits", default="splits/pawpularity.csv")
    ap.add_argument("--bits", type=int, default=8)
    ap.add_argument("--out", type=pathlib.Path, required=True)
    a = ap.parse_args()
    limit, z, v = find(json.loads(pathlib.Path("app/www/model.lock.json").read_text(encoding="utf-8")), "cos"), np.load(a.emb / "paw.npz"), np.load(a.emb / "variants_dev.npz")
    folds = pd.read_csv(a.splits)
    dev = set(folds.loc[folds["fold"].isin(range(5)), folds.columns[0]].astype(str))
    ids = {"paw": {str(i) for i in z["ids"]}, "variants": {str(i)[:32] for i in v["ids"]}}
    assert ids["paw"] <= dev and ids["variants"] <= dev, "시험 겹의 사진이 있다"
    unit = [x / np.linalg.norm(x, axis=1, keepdims=True) for x in (z["emb"], v["emb"])]
    rows = {"photos": compare(unit[0], unit[0], a.bits, True, limit), "altered_copies_against_photos": compare(unit[1], unit[0], a.bits, False, limit)}
    ok = all(r["max"] <= NEAR and not r["changed_farther_than_0.003"] for r in rows.values())
    out = {"what": "저장한 임베딩을 정수로 줄였을 때 내적의 차이와 문턱 판정", "bits": a.bits, "limit": limit, "n_photos": len(unit[0]), "n_altered_copies": len(unit[1]), "accept": "max <= 0.003, changed_farther_than_0.003 == 0", "accepted": ok, "model_sha256": str(z["model_sha256"]), **rows}
    a.out.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps(out, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()

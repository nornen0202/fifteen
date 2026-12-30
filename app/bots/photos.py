"""합성 봇 모의 기록에 쓸 사진 임베딩과 해시를 모은다. 사진은 쓰지 않는다. 개발용 겹 0~3만 쓰고 2b 시험 원본 500장은 뺀다.

  plain     서로 다른 사진 2,000장
  source    2b 문턱 고르기 원본 300장과 그 변형본 여섯 가지(재압축 30·60, 자르기, 반전, 밝기 두 가지)
  litter    서로 닮은 다른 동물이 많은 묶음(8장 이상). '한 배에서 난 새끼들'의 대역이다
사용: python -m app.bots.photos --groups-csv <groups.csv>   결과: <산출물 폴더>/app/bots/photos.{bin,json}
"""
import argparse
import json

import numpy as np
import pandas as pd

from src.data.photo_cache import CACHE_DIR, PhotoCache
from src.phase2.duplicates import sources
from src.paths import ARTIFACTS
from src.validation.splits import SEED

USE = ["jpeg30", "jpeg60", "crop10", "flip", "bright+20", "bright-20"]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--groups-csv", required=True)
    group = pd.read_csv(ap.parse_args().groups_csv).set_index("id")["group"]
    c, emb = PhotoCache(str(CACHE_DIR / "pawpularity")), ARTIFACTS / "embeddings/v4_d1_pool"
    z, q, v = np.load(emb / "paw.npz"), np.load(emb / "variants_dev.npz"), np.load(CACHE_DIR / "paw_variants.npz")
    assert (z["ids"] == c.ids).all()
    paw, var, vh = z["emb"], q["emb"], v["hashes"]  # npz는 부를 때마다 배열 전체를 푼다
    s, g = sources(c.fold), group.loc[c.ids].to_numpy()
    size = pd.Series(g).map(pd.Series(g).value_counts()).to_numpy()
    ok = np.setdiff1d(np.flatnonzero(c.fold != 4), s["test"])
    r = np.random.default_rng(SEED)
    plain = r.choice(np.setdiff1d(ok[size[ok] == 1], s["dev"]), 2000, replace=False)
    litters = [ok[g[ok] == k].tolist() for k in np.unique(g[ok[size[ok] >= 8]])]
    rows, hashes = [paw[i] for i in plain], [c.hashes[i] for i in plain]
    at_q, at_v = {k: j for j, k in enumerate(q["ids"])}, {k: j for j, k in enumerate(v["ids"])}
    src = []
    for i in s["dev"]:
        src.append(len(rows))
        rows.append(paw[i]), hashes.append(c.hashes[i])
        for k in USE:
            key = f"{c.ids[i]}|{k}|dev"
            rows.append(var[at_q[key]]), hashes.append(vh[at_v[key]])
    lit = []
    for m in litters:
        lit.append(list(range(len(rows), len(rows) + len(m))))
        rows += [paw[i] for i in m]
        hashes += [c.hashes[i] for i in m]
    e = np.array(rows, "<f4")
    out = ARTIFACTS / "app/bots"
    out.mkdir(parents=True, exist_ok=True)
    (e / np.linalg.norm(e, axis=1, keepdims=True)).astype("<f4").tofile(out / "photos.bin")
    (out / "photos.json").write_text(json.dumps({"dim": e.shape[1], "plain": 2000, "source": src, "variants": len(USE), "litter": lit, "hash": [f"{int(h):016x}" for h in hashes]}))
    print(e.shape, "묶음", [len(x) for x in lit])


if __name__ == "__main__":
    main()

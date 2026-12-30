"""여백 자르기가 브라우저와 파이썬에서 같은지. 겹 3의 사진 200장을 원본과 화면 캡처 흉내로 한 번씩, 모두 400장 본다.

  make     사진을 <폴더>/photos에 쓰고, 파이썬이 자른 자리와 자른 사본의 임베딩을 python.npz로 적는다
  compare  브라우저 결과(browser.json)와 비교한다. 자른 자리가 다르거나 코사인이 0.99보다 낮은 사진이 1%를 넘으면 종료 코드 1

사용: python -m app.tests.trim_parity make && node app/tests/trim_parity.mjs && python -m app.tests.trim_parity compare
"""
import argparse
import base64
import concurrent.futures as cf
import io
import json
import pathlib
import sys
import threading
import zipfile

import numpy as np
from PIL import Image

from src.data.photo_cache import CACHE_DIR, PREFIX, PhotoCache, shrink
from src.phase2.duplicates import variant
from src.paths import ARTIFACTS, DATA
from src.phase3.trim import Embed, box, query_sources, trimmed

D = ARTIFACTS / "app/trim"


def make() -> None:
    c, net, local = PhotoCache(str(CACHE_DIR / "pawpularity")), Embed(), threading.local()
    (D / "photos").mkdir(parents=True, exist_ok=True)

    def one(i: int) -> list:
        if not hasattr(local, "z"):
            local.z = zipfile.ZipFile(DATA / "competition/petfinder-ai-fur-good.zip")
        b = local.z.read(f"{PREFIX['pawpularity']}{c.ids[i]}.jpg")
        with Image.open(io.BytesIO(b)) as im:
            im.load()
            shot, out = variant(im, "screenshot"), []
        for name, d in ((c.ids[i], b), (f"{c.ids[i]}-shot", shot)):
            (D / "photos" / f"{name}.jpg").write_bytes(d)
            g = box(shrink(d)[0])
            out.append((name, g or (-1,) * 4, net(trimmed(d, g)) if g else np.zeros(1280, np.float32)))
        return out

    with cf.ThreadPoolExecutor(5) as ex:
        r = [v for vs in ex.map(one, query_sources(c, True)[:200]) for v in vs]
    np.savez(D / "python.npz", ids=[v[0] for v in r], box=[v[1] for v in r], emb=[v[2] for v in r])
    (D / "ids.json").write_text(json.dumps([str(v[0]) for v in r]))


def compare() -> None:
    p, b = np.load(D / "python.npz"), json.loads((D / "browser.json").read_text())
    cut = np.array([b[i]["box"] or (-1,) * 4 for i in p["ids"]])
    shot, gap = np.char.endswith(p["ids"], "-shot"), np.abs(cut - p["box"]).max(1)
    both = (cut[:, 0] >= 0) & (p["box"][:, 0] >= 0)
    cos = np.array([np.frombuffer(base64.b64decode(b[i]["trimmed"]), "<f4") @ e if k else np.nan for i, e, k in zip(p["ids"], p["emb"], both)])
    out = {"photos": 200, "files": len(cut), **{n: {"trimmed_python": int((p["box"][k, 0] >= 0).sum()), "trimmed_browser": int((cut[k, 0] >= 0).sum()), "same_box": int((gap[k] == 0).sum()), "off_by_more_than_1": int((gap[k] > 1).sum()),
           "cos_median": float(np.nanmedian(cos[k])), "cos_min": float(np.nanmin(cos[k]))} for n, k in (("originals", ~shot), ("screenshots", shot))}}
    bad = (gap > 1) | (cos < 0.99)
    out["bad"] = {str(i): [int(g), None if np.isnan(c) else round(float(c), 4)] for i, g, c in zip(p["ids"][bad], gap[bad], cos[bad])}
    # 판정이 같은지: 색인 겹 0~3(그 사진의 원본이 들어 있다)에서 가장 높은 코사인이 잠근 문턱 이상인가
    c, net = PhotoCache(str(CACHE_DIR / "pawpularity")), Embed()
    z = np.load(ARTIFACTS / "embeddings/v4_d1_pool/paw.npz")
    E = (z["emb"] / np.linalg.norm(z["emb"], axis=1, keepdims=True))[c.fold != 4]
    hit = lambda e: (E @ e).max() >= net.cos
    k = np.flatnonzero(shot & both)
    v = np.array([(hit(p["emb"][j]), hit(np.frombuffer(base64.b64decode(b[p["ids"][j]]["trimmed"]), "<f4"))) for j in k])
    out["screenshot_verdict"] = {"n": len(v), "same": int((v[:, 0] == v[:, 1]).sum()), "found_python": int(v[:, 0].sum()), "found_browser": int(v[:, 1].sum())}
    out["pass"] = bool(bad.mean() <= 0.01)
    (D / "parity.json").write_text(json.dumps(out, indent=1))
    print(json.dumps(out, indent=1))
    sys.exit(not out["pass"])


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["make", "compare"])
    {"make": make, "compare": compare}[ap.parse_args().cmd]()

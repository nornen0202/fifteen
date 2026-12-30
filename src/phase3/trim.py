"""화면 캡처 중복(2b 보완): 둘레의 단색 여백과 캡처 테두리를 잘라 낸 사본을 하나 더 만들어, 원본과 사본의 코사인 가운데 큰 값을 쓴다.

모델과 코사인 문턱(잠근 0.8275...)은 그대로다. 규칙은 겹 0~2에서만 정하고 겹 3에는 한 번만 적용한다. 겹 4와 최종 시험 사진은 읽지 않는다.
2b 시험에 쓴 원본 500장도 질의로 쓰지 않는다. 규칙과 결과는 results/phase3-screenshot.md.

  shapes          겹 0~2: 후보 규칙마다 자른 자리가 화면 캡처 속 사진과 얼마나 겹치는지(모델 없음)
  dev             겹 0~2: 색인은 겹 0~1, 걸러야 할 질의는 겹 0~1 원본의 변형본, 통과해야 할 질의는 겹 2
  final           겹 3에 한 번: 색인은 겹 0~3(걸러야 할 질의)과 겹 0~2(통과해야 할 질의). 결과 파일이 있으면 멈춘다
사용: python -m src.phase3.trim shapes|dev|final [--out <json>]
"""
import argparse
import concurrent.futures as cf
import io
import json
import math
import pathlib
import threading
import zipfile

import numpy as np
from PIL import Image

from ..paths import ARTIFACTS, DATA
from ..data.photo_cache import CACHE_DIR, PREFIX, SIZE, PhotoCache, shrink
from ..phase2.abuse import rate
from ..phase2.duplicates import EXTRA, MAIN, sources, variant
from ..validation.splits import SEED

ROOT = pathlib.Path(__file__).resolve().parents[2]
KINDS = MAIN + EXTRA
# 한 줄의 픽셀 가운데 share 이상이 그 줄의 중앙값과 채널마다 tol 이하로 다르면 단색 줄이다. 바깥에서부터 단색 줄을 벗기되,
# 단색이 아닌 줄이 island개보다 적게 이어진 곳(상태 표시줄 글자, 단추 줄)은 여백의 일부로 보고 함께 벗긴다.
RULE = {"tol": 6, "share": 0.95, "island": 12, "min_side": 0.15, "max_area": 0.9}


def flat(x: np.ndarray, tol: int, share: float) -> np.ndarray:
    """x는 (줄, 칸, 3). 줄마다 단색인지. 중앙값은 정렬한 뒤 n // 2번째 값이다(브라우저와 같게)."""
    n = x.shape[1]
    mid = np.sort(x, axis=1)[:, n // 2].astype(int)
    near = (np.abs(x.astype(int) - mid[:, None]) <= tol).all(2).sum(1)
    return near >= math.ceil(share * n)


def peel(f: np.ndarray, island: int) -> tuple[int, int]:
    """단색이 아닌 줄이 island개 이상 이어진 첫 구간의 시작과 마지막 구간의 끝"""
    e = np.flatnonzero(np.diff(np.r_[False, ~f, False].astype(np.int8)))
    runs = [(int(a), int(b)) for a, b in zip(e[::2], e[1::2]) if b - a >= island]
    return (runs[0][0], runs[-1][1]) if runs else (0, 0)


def box(x: np.ndarray, rule: dict = RULE) -> tuple[int, int, int, int] | None:
    """224x224 사본에서 남길 자리(왼쪽, 위, 오른쪽, 아래). 자를 것이 거의 없거나 남는 것이 너무 작으면 None. 줄 → 칸 → 줄 순서로 벗긴다."""
    t, s, k = rule["tol"], rule["share"], rule["island"]
    y0, y1 = peel(flat(x, t, s), k)
    if y1 == y0:
        return None
    x0, x1 = peel(flat(x[y0:y1].transpose(1, 0, 2), t, s), k)
    if x1 == x0:
        return None
    a, b = peel(flat(x[y0:y1, x0:x1], t, s), k)
    y0, y1 = y0 + a, y0 + b
    n = x.shape[0]
    if min(x1 - x0, y1 - y0) < rule["min_side"] * n or (x1 - x0) * (y1 - y0) > rule["max_area"] * n * n:
        return None
    return x0, y0, x1, y1


def pixels(b: tuple[int, int, int, int], w: int, h: int) -> tuple[int, int, int, int]:
    """224 기준 자리를 원본 픽셀로. 8의 배수로 맞춰 JPEG를 줄여 풀어도 자리가 정수가 된다. 끝은 사진 끝을 넘지 않는다."""
    lo = lambda v, m: int(v * m / SIZE + 7) // 8 * 8
    hi = lambda v, m: m if v == SIZE else int(v * m / SIZE) // 8 * 8
    return lo(b[0], w), lo(b[1], h), hi(b[2], w), hi(b[3], h)


def draft_scale(w: int, h: int) -> int:
    return next((s for s in (8, 4, 2) if min(w // (2 * SIZE), h // (2 * SIZE)) >= s), 1)


def trimmed(data: bytes, b: tuple[int, int, int, int]) -> np.ndarray:
    """잘라 낸 사본을 224x224로. 줄이는 방법은 photo_cache.shrink와 같다(먼저 JPEG 배율로 줄여 풀고 BICUBIC)."""
    with Image.open(io.BytesIO(data)) as im:
        w, h = im.size
        x0, y0, x1, y1 = pixels(b, w, h)
        s = draft_scale(x1 - x0, y1 - y0)
        im.draft("RGB", (w // s, h // s))
        s = round(w / im.size[0])
        c = im.convert("RGB").crop((x0 // s, y0 // s, math.ceil(x1 / s), math.ceil(y1 / s)))
        return np.asarray(c.resize((SIZE, SIZE), Image.BICUBIC))


class Embed:
    """앱이 쓰는 모델 파일 그대로. 길이 1인 임베딩을 준다."""

    def __init__(self):
        import onnxruntime as ort
        from ..app_export import app_model
        f = app_model()
        lock = json.loads((ROOT / "app/www/model.lock.json").read_text(encoding="utf-8"))
        self.cos, self.mean, self.std = lock["duplicate"]["cos"], np.array(lock["mean"], np.float32), np.array(lock["std"], np.float32)
        so = ort.SessionOptions()
        so.intra_op_num_threads = 1
        self.s = ort.InferenceSession(str(f), so, providers=["CPUExecutionProvider"])

    def __call__(self, x: np.ndarray) -> np.ndarray:
        v = ((x[None].astype(np.float32) / 255 - self.mean) / self.std).transpose(0, 3, 1, 2)
        e = self.s.run(None, {"input": v})[0][0]
        return e / np.linalg.norm(e)


def photo_rect(w: int, h: int) -> tuple[float, float]:
    """화면 캡처 흉내에서 사진이 놓인 위와 아래(높이에 대한 비율). duplicates.variant와 같은 식이다."""
    p = round(h * 1080 / w)
    H = max(2340, p + 400)
    return (H - p) // 2 / H, ((H - p) // 2 + p) / H


def query_sources(c: PhotoCache, final: bool) -> np.ndarray:
    """dev는 2b의 문턱 고르기 원본 300장 가운데 겹 0~1, final은 겹 3에서 2b 시험 원본을 뺀 300장."""
    s = sources(c.fold)
    if not final:
        return s["dev"][np.isin(c.fold[s["dev"]], [0, 1])]
    left = np.setdiff1d(np.flatnonzero(c.fold == 3), s["test"])
    return np.sort(np.random.default_rng(SEED).choice(left, 300, replace=False))


def measure(final: bool, rule: dict = RULE) -> dict:
    c, net, local = PhotoCache(str(CACHE_DIR / "pawpularity")), Embed(), threading.local()
    src, good = query_sources(c, final), np.flatnonzero(c.fold == (3 if final else 2))
    z = np.load(ARTIFACTS / "embeddings/v4_d1_pool/paw.npz")
    assert (z["ids"] == c.ids).all()
    E = z["emb"] / np.linalg.norm(z["emb"], axis=1, keepdims=True)
    index_bad, index_good = (np.isin(c.fold, [0, 1, 2, 3]), np.isin(c.fold, [0, 1, 2])) if final else (np.isin(c.fold, [0, 1]),) * 2

    def read(i: int) -> bytes:
        if not hasattr(local, "z"):
            local.z = zipfile.ZipFile(DATA / "competition/petfinder-ai-fur-good.zip")
        return local.z.read(f"{PREFIX['pawpularity']}{c.ids[i]}.jpg")

    def pair(data: bytes, x: np.ndarray, e: np.ndarray, index: np.ndarray) -> tuple[float, float, bool]:
        """이전 방식의 코사인, 새 방식의 코사인, 사본을 만들었는지"""
        a, b = float((E[index] @ e).max()), box(x, rule)
        return (a, a, False) if b is None else (a, max(a, float((E[index] @ net(trimmed(data, b))).max())), True)

    def bad(i: int) -> list:
        with Image.open(io.BytesIO(read(i))) as im:
            im.load()
            out = []
            for k in KINDS:
                d = variant(im, k)
                x = shrink(d)[0]
                out.append(pair(d, x, net(x), index_bad))
            return out

    def ok(i: int) -> tuple:
        x = c[i]
        return pair(read(i), x, E[i], index_good) if box(x, rule) is not None else pair(b"", x, E[i], index_good)

    with cf.ThreadPoolExecutor(5) as ex:
        q, g = np.array(list(ex.map(bad, src))), np.array(list(ex.map(ok, good)))
    t = net.cos
    return {"split": "겹 3에 한 번(개발용 분할)" if final else "겹 0~2(규칙을 고른 자료)", "seed": SEED, "rule": rule, "cos": t, "sources": len(src), "index": [int(index_bad.sum()), int(index_good.sum())],
            "before": {"by_kind": {k: rate(q[:, j, 0] >= t) for j, k in enumerate(KINDS)}, "false_alarm": rate(g[:, 0] >= t)},
            "after": {"by_kind": {k: rate(q[:, j, 1] >= t) for j, k in enumerate(KINDS)}, "false_alarm": rate(g[:, 1] >= t)},
            "second_inference": {**{k: float(q[:, j, 2].mean()) for j, k in enumerate(KINDS)}, "originals": float(g[:, 2].mean())}}


def shape_one(job: tuple) -> tuple[str, dict]:
    rule, shots, plain = job
    iou = []
    for x, (a, b) in shots:
        g = box(x, rule)
        p, q, w = (g[1] / SIZE, g[3] / SIZE, (g[2] - g[0]) / SIZE) if g else (0, 1, 1)
        both = max(0, min(q, b) - max(p, a)) * w
        iou.append(both / ((q - p) * w + (b - a) - both))
    iou, name = np.array(iou), ", ".join(f"{k} {rule[k]}" for k in ("tol", "share", "island"))
    return name, {"iou_median": round(float(np.median(iou)), 3), "iou>=0.9": round(float((iou >= 0.9).mean()), 3), "iou>=0.8": round(float((iou >= 0.8).mean()), 3),
                  "originals_trimmed": round(float(np.mean([box(x, rule) is not None for x in plain])), 3)}


def shapes() -> dict:
    """후보 규칙마다: 화면 캡처에서 자른 자리와 실제 사진 자리의 겹침(IoU), 겹 0~2 원본 가운데 두 번째 추론이 필요한 비율"""
    c, v = PhotoCache(str(CACHE_DIR / "pawpularity")), np.load(CACHE_DIR / "paw_variants.npz")
    data, n = np.memmap(CACHE_DIR / "paw_variants.bin", np.uint8, "r"), SIZE * SIZE * 3
    zf, shots = zipfile.ZipFile(DATA / "competition/petfinder-ai-fur-good.zip"), []
    for k, i in enumerate(v["ids"]):
        if i.endswith("|screenshot|dev"):
            with Image.open(io.BytesIO(zf.read(f"{PREFIX['pawpularity']}{i.split('|')[0]}.jpg"))) as im:
                shots.append((np.array(data[k * n:(k + 1) * n]).reshape(SIZE, SIZE, 3), photo_rect(*im.size)))
    plain = [c[i] for i in np.sort(np.random.default_rng(SEED).choice(np.flatnonzero(np.isin(c.fold, [0, 1, 2])), 400, replace=False))]
    jobs = [({**RULE, "tol": t, "share": s, "island": k}, shots, plain) for k in (1, 8, 12, 16) for t in (6, 12, 24) for s in (0.8, 0.9, 0.95)]
    with cf.ProcessPoolExecutor(5) as ex:
        out = dict(ex.map(shape_one, jobs))
    for k, r in out.items():
        print(k, r, flush=True)
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["shapes", "dev", "final"])
    ap.add_argument("--out", type=pathlib.Path)
    a = ap.parse_args()
    if a.cmd == "final" and (a.out is None or a.out.exists()):
        raise SystemExit("겹 3은 한 번만 잰다: --out에 아직 없는 파일을 준다")
    r = shapes() if a.cmd == "shapes" else measure(a.cmd == "final")
    if a.cmd != "shapes":
        for k in KINDS:
            print(f"{k:12} {r['before']['by_kind'][k]['rate']:.1%} → {r['after']['by_kind'][k]['rate']:.1%}  두 번째 추론 {r['second_inference'][k]:.1%}")
        print("오탐", r["before"]["false_alarm"], "→", r["after"]["false_alarm"], "두 번째 추론", r["second_inference"]["originals"])
    if a.out:
        a.out.write_text(json.dumps(r, indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()

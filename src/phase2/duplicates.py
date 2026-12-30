"""실험 2b: 이미 등록된 사진(색인)의 변형본을 임베딩 코사인과 지각 해시로 찾는다. 규칙은 results/phase2-abuse.md.

사용:
  python -m src.phase2.duplicates make --zip <대회 zip> [--cache <폴더>/pawpularity] [--out <폴더>/paw_variants]
  python -m src.phase2.duplicates filehash --zip <대회 zip> [--cache ...] [--variants ...] --groups-csv <csv> --out <json>   (대조군: 파일 해시 일치만)
  python -m src.phase2.duplicates run [--test --locked <개발용 결과 json>] [--cache ...] [--variants ...] --groups-csv <csv> --out <json> 이름=<Pawpularity npz>,<변형본 npz> ...
run은 기본으로 문턱 고르기 자료만 계산한다. 시험은 --test --locked를 붙여 한 번만 잰다.
"""
import argparse
import concurrent.futures as cf
import hashlib
import io
import json
import pathlib
import threading
import zipfile

import numpy as np
import pandas as pd
from PIL import Image, ImageDraw, ImageEnhance, ImageOps

from ..data.photo_cache import CACHE_DIR, PREFIX, PhotoCache, shrink
from ..validation.splits import SEED
from .abuse import rate
from .abuse2 import locked_models, one_model

MAIN = ["jpeg30", "jpeg60", "half", "crop10", "flip", "bright+20", "bright-20"]
EXTRA = ["screenshot", "sticker"]
N = {"dev": 300, "test": 500}
MAX_DEV_FPR = 0.02
HASHES = range(-1, 25)  # -1은 해시를 쓰지 않는다는 뜻


def variant(im: Image.Image, kind: str) -> bytes:
    """원본 크기 사진의 변형본(JPEG). 재압축이 아닌 변형은 품질 90으로 저장한다."""
    im, (w, h), q = im.convert("RGB"), im.size, 90
    if kind.startswith("jpeg"):
        q = int(kind[4:])
    elif kind == "half":
        im = im.resize((max(1, w // 2), max(1, h // 2)), Image.BICUBIC)
    elif kind == "crop10":  # 네 변에서 각각 10%
        im = im.crop((round(w * 0.1), round(h * 0.1), w - round(w * 0.1), h - round(h * 0.1)))
    elif kind == "flip":
        im = ImageOps.mirror(im)
    elif kind.startswith("bright"):
        im = ImageEnhance.Brightness(im).enhance(1 + int(kind[6:]) / 100)
    elif kind == "screenshot":  # 세로 9:19.5 화면의 가운데에 폭을 맞춰 넣고 상태 표시줄과 아래 단추 줄을 그린다
        W = 1080
        H = max(2340, round(h * W / w) + 400)
        s = Image.new("RGB", (W, H), (18, 18, 18))
        p = im.resize((W, round(h * W / w)), Image.BICUBIC)
        s.paste(p, (0, (H - p.height) // 2))
        d = ImageDraw.Draw(s)
        d.rectangle((0, 0, W, 90), fill=(245, 245, 245))
        d.text((50, 25), "9:41", fill=(0, 0, 0), font_size=40)
        d.rectangle((W - 130, 30, W - 50, 62), outline=(0, 0, 0), width=4)
        for x in range(4):
            d.ellipse((150 + x * 240, H - 130, 210 + x * 240, H - 70), outline=(230, 230, 230), width=6)
        im = s
    elif kind == "sticker":  # 아래쪽 띠 글자와 오른쪽 위 원형 스티커. 넓이의 약 20%를 가린다
        im = im.copy()
        d, m = ImageDraw.Draw(im), min(w, h)
        d.rectangle((0, round(h * 0.84), w, h), fill=(255, 214, 0))
        d.text((round(w * 0.05), round(h * 0.86)), "FIND ME A HOME", fill=(0, 0, 0), font_size=max(8, round(min(h * 0.09, w * 0.1))))
        d.ellipse((w - round(m * 0.3), round(m * 0.03), w - round(m * 0.03), round(m * 0.3)), fill=(230, 30, 80))
    else:
        raise ValueError(kind)
    b = io.BytesIO()
    im.save(b, "JPEG", quality=q)
    return b.getvalue()


def sources(fold: np.ndarray, seed: int = SEED) -> dict[str, np.ndarray]:
    """변형본을 만들 원본. dev는 겹 0~2에서 300장, test는 겹 0~3에서 dev와 겹치지 않게 500장."""
    r = np.random.default_rng(seed)
    dev = np.sort(r.choice(np.flatnonzero(np.isin(fold, [0, 1, 2])), N["dev"], replace=False))
    rest = np.setdiff1d(np.flatnonzero(np.isin(fold, [0, 1, 2, 3])), dev)
    return {"dev": dev, "test": np.sort(r.choice(rest, N["test"], replace=False))}


def make(a) -> None:
    c, local = PhotoCache(a.cache), threading.local()
    src = sources(c.fold)

    def work(job):
        if not hasattr(local, "z"):
            local.z = zipfile.ZipFile(a.zip)
        with Image.open(io.BytesIO(local.z.read(f"{PREFIX['pawpularity']}{c.ids[job]}.jpg"))) as im:
            im.load()
            return [shrink(variant(im, k)) for k in MAIN + EXTRA]

    ids, fold, hashes = [], [], []
    with cf.ThreadPoolExecutor(2) as ex, open(f"{a.out}.bin", "wb") as f:
        for part, idx in src.items():
            for i, vs in zip(idx, ex.map(work, idx)):
                for k, (x, h) in zip(MAIN + EXTRA, vs):
                    f.write(x.tobytes())
                    ids.append(f"{c.ids[i]}|{k}|{part}"), fold.append(c.fold[i]), hashes.append(h)
    n = 224 * 224 * 3
    np.savez(f"{a.out}.npz", ids=np.array(ids), owner=np.array([i.split("|")[0] for i in ids]), fold=np.array(fold), hashes=np.array(hashes, np.uint64), offsets=np.arange(len(ids) + 1) * n)
    print("변형본", len(ids))


def nearest(e: np.ndarray, h: np.ndarray, E: np.ndarray, H: np.ndarray, chunk: int = 512) -> tuple[np.ndarray, np.ndarray]:
    """색인(E, H)에서 가장 높은 코사인과 가장 작은 해시 거리. 임베딩은 길이 1이어야 한다."""
    c, d = [], []
    for b in range(0, len(e), chunk):
        c.append((e[b:b + chunk] @ E.T).max(1))
        d.append(np.bitwise_count(h[b:b + chunk, None] ^ H[None]).min(1))
    return np.concatenate(c), np.concatenate(d).astype(int)


def flagged(c, d, rule) -> np.ndarray:
    """rule["cos"]가 None이면 코사인을 쓰지 않는다."""
    near = d <= rule["hash"]
    return near if rule["cos"] is None else near | (c >= rule["cos"])


def boot_sources(flag: np.ndarray, source: np.ndarray, boot: int = 10_000, seed: int = SEED) -> list[float]:
    """원본 사진 단위로 다시 뽑은 비율의 95% 구간. 같은 원본의 변형본은 함께 뽑힌다."""
    g = np.unique(source, return_inverse=True)[1]
    s, n = np.bincount(g, flag), np.bincount(g)
    w = np.random.default_rng(seed).multinomial(len(n), np.full(len(n), 1 / len(n)), boot)
    return [float(v) for v in np.quantile((w @ s) / (w @ n), [0.025, 0.975])]


def pick_rule(cb, db, cg, dg, use_cos: bool, use_hash: bool, max_fpr: float = MAX_DEV_FPR) -> dict:
    """통과할 질의(cg, dg)의 오탐이 max_fpr 이하인 (코사인, 해시) 문턱 가운데 변형본 재현율이 가장 높은 것. 동률이면 오탐이 낮은 쪽, 그다음 해시 문턱이 작은 쪽."""
    best = None
    for th in (HASHES if use_hash else [-1]):
        left = np.sort(cg[dg > th])[::-1]  # 해시로 이미 걸린 것은 뺀다
        room = int(np.floor(max_fpr * len(cg))) - int((dg <= th).sum())
        if room < 0:
            break
        c = None
        if use_cos:
            low = np.nextafter(left[room], np.inf) if room < len(left) else -1.0  # 오탐 한도 안에서 가장 낮은 문턱
            need = cb[(db > th) & (cb >= low)]  # 이 해시 문턱에서 코사인으로만 잡히는 변형본
            if len(need):  # 재현율을 그대로 둔 채 피할 수 있는 오탐까지만 문턱을 올린다
                spare = left[(left >= low) & (left < need.min())]
                c = float(np.nextafter(spare[0], np.inf) if len(spare) else low)
        r = {"cos": c, "hash": int(th)}
        key = (flagged(cb, db, r).mean(), -flagged(cg, dg, r).mean(), -th)
        if best is None or key > best[0]:
            best = (key, r)
    return best[1]


def measure(e, ev, x: dict, use_cos: bool, use_hash: bool, test: bool = False, locked: dict | None = None) -> dict:
    """x는 hashes, fold, group(사진마다)과 v_hashes, kind, part, source(변형본마다). test가 아니면 시험 행을 먼저 잘라 낸다."""
    if not test:
        k, q = x["fold"] != 4, x["part"] == "dev"
        e, ev = e[k], ev[q]
        x = {n: v[k] if n in ("hashes", "fold", "group") else v[q] for n, v in x.items()}
    e, ev = (np.asarray(u / np.maximum(np.linalg.norm(u, axis=1, keepdims=True), 1e-12), np.float32) for u in (e, ev))
    fold, h, kind, part = x["fold"], x["hashes"], x["kind"], x["part"]
    main = np.isin(kind, MAIN)

    def query(p: str, f: int, index: list[int]):
        i, q = np.isin(fold, index), part == p
        return *nearest(ev[q], x["v_hashes"][q], e[i], h[i]), *nearest(e[fold == f], h[fold == f], e[i], h[i])

    cb, db, cg, dg = query("dev", 3, [0, 1, 2])
    md, kd = main[part == "dev"], kind[part == "dev"]
    rule = pick_rule(cb[md], db[md], cg, dg, use_cos, use_hash)
    if locked is not None:
        if rule["hash"] != locked["hash"] or (rule["cos"] is None) != (locked["cos"] is None) or (rule["cos"] is not None and abs(rule["cos"] - locked["cos"]) > 1e-4):
            raise ValueError(f"다시 고른 문턱 {rule}이 잠근 문턱 {locked}와 다르다")
        rule = locked
    f = flagged(cb, db, rule)
    out = {"rule": rule, "dev": {"recall": rate(f[md]), "false_alarm": rate(flagged(cg, dg, rule)), "by_kind": {k: rate(f[kd == k]) for k in MAIN + EXTRA}}}
    if test:
        cb, db, cg, dg = query("test", 4, [0, 1, 2, 3])
        f, mt, kt = flagged(cb, db, rule), main[part == "test"], kind[part == "test"]
        out["test"] = {"recall": {**rate(f[mt]), "ci95": boot_sources(f[mt], x["source"][part == "test"][mt])}, "false_alarm": rate(flagged(cg, dg, rule)), "by_kind": {k: rate(f[kt == k]) for k in MAIN + EXTRA}}
    g = np.unique(x["group"], return_inverse=True)[1]
    again = [m for m in np.split(np.argsort(g, kind="stable"), np.cumsum(np.bincount(g))[:-1]) if len(m) > 1]
    if again:  # 묶음의 첫 장만 색인에 있을 때 나머지 장이 그 한 장에 걸리는지
        real = [flagged(*nearest(e[m[1:]], h[m[1:]], e[m[:1]], h[m[:1]]), rule) for m in again]
        out["real_groups"] = {"groups": len(again), **rate(np.concatenate(real)), "per_group_mean": float(np.mean([r.mean() for r in real]))}
    return out


def run(a) -> None:
    lock = locked_models(a.test, a.locked, a.out)
    c, v = PhotoCache(a.cache), np.load(a.variants + ".npz")
    source, kind, part = np.array([i.split("|") for i in v["ids"]]).T
    x = {"hashes": c.hashes, "fold": c.fold, "group": pd.read_csv(a.groups_csv).set_index("id")["group"].loc[c.ids].to_numpy(), "v_hashes": v["hashes"], "kind": kind, "part": part, "source": source}
    res = {"seed": SEED, "max_dev_fpr": MAX_DEV_FPR, "sources": N, "models": {}}

    def report(name, e, ev, use_cos, use_hash, sha=None):
        if a.test and sha != lock[name].get("model_sha256"):
            raise ValueError(f"{name}: 잠근 모델 파일이 아니다")
        out = res["models"][name] = measure(e, ev, x, use_cos, use_hash, a.test, lock[name]["rule"] if a.test else None)
        out["model_sha256"] = sha
        for p in ("dev", "test") if a.test else ("dev",):
            t = out[p]
            print(name, p, out["rule"], f"재현율 {t['recall']['rate']:.1%}, 오탐 {t['false_alarm']['rate']:.1%}", {k: round(r["rate"], 3) for k, r in t["by_kind"].items()}, flush=True)

    one = np.zeros((len(c), 1), np.float32), np.zeros((len(kind), 1), np.float32)
    report("phash_only", *one, False, True)
    for name, spec in (m.split("=", 1) for m in a.models):
        p, q = (np.load(s) for s in spec.split(","))
        assert (p["ids"] == c.ids).all()
        d = p["emb"].shape[1]
        ev = np.full((len(kind), d), np.nan, np.float32)  # 임베딩을 만들지 않은 변형본(시험용)은 빈칸으로 둔다
        at = pd.Series(np.arange(len(kind)), index=v["ids"]).loc[q["ids"]].to_numpy()
        ev[at] = q["emb"]
        if np.isnan(ev[(part == "dev") | a.test]).any():
            raise ValueError(f"{name}: 임베딩이 빠진 변형본이 있다")
        sha = one_model(p, q)
        report(f"{name}+phash", p["emb"], ev, True, True, sha)
        report(f"{name}_only", p["emb"], ev, True, False, sha)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(res, indent=1, ensure_ascii=False, allow_nan=False), encoding="utf-8")


def filehash(a) -> None:
    """대조군: 파일 바이트의 SHA-256이 같은 사진만 거른다. 변형본을 다시 만들어 실제로 비교한다."""
    c, v, local = PhotoCache(a.cache), np.load(a.variants + ".npz"), threading.local()
    source, kind, part = np.array([i.split("|") for i in v["ids"]]).T
    test = list(dict.fromkeys(source[part == "test"]))

    def read(i: str) -> bytes:
        if not hasattr(local, "z"):
            local.z = zipfile.ZipFile(a.zip)
        return local.z.read(f"{PREFIX['pawpularity']}{i}.jpg")

    def altered(i: str) -> list[str]:
        with Image.open(io.BytesIO(read(i))) as im:
            im.load()
            return [hashlib.sha256(variant(im, k)).hexdigest() for k in MAIN + EXTRA]
    with cf.ThreadPoolExecutor(2) as ex:
        sha = np.array(list(ex.map(lambda i: hashlib.sha256(read(i)).hexdigest(), c.ids)))
        alt = np.array(list(ex.map(altered, test)))
    index = set(sha[np.isin(c.fold, [0, 1, 2, 3])])
    hit = np.isin(alt, list(index))
    group = pd.read_csv(a.groups_csv).set_index("id")["group"].loc[c.ids].to_numpy()
    real = [sha[m[1:]] == sha[m[0]] for m in (np.flatnonzero(group == g) for g in np.unique(group)) if len(m) > 1]
    res = {"index": int(np.isin(c.fold, [0, 1, 2, 3]).sum()), "recall": rate(hit[:, :len(MAIN)].ravel()), "false_alarm": rate(np.isin(sha[c.fold == 4], list(index))),
           "by_kind": {k: rate(hit[:, j]) for j, k in enumerate(MAIN + EXTRA)}, "real_groups": {"groups": len(real), **rate(np.concatenate(real))}}
    a.out.write_text(json.dumps(res, indent=1, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    print({k: res[k]["rate"] for k in ("recall", "false_alarm", "real_groups")}, res["recall"]["n"], res["false_alarm"]["n"])


def main() -> None:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    m, r, h = sub.add_parser("make"), sub.add_parser("run"), sub.add_parser("filehash")
    for p in (m, r, h):
        p.add_argument("--cache", default=str(CACHE_DIR / "pawpularity"))
    for p in (m, h):
        p.add_argument("--zip", required=True)
    m.add_argument("--out", default=str(CACHE_DIR / "paw_variants"))
    for p in (r, h):
        p.add_argument("--variants", default=str(CACHE_DIR / "paw_variants"))
        p.add_argument("--groups-csv", required=True)
        p.add_argument("--out", required=True, type=pathlib.Path)
    r.add_argument("--test", action="store_true")
    r.add_argument("--locked", type=pathlib.Path)
    r.add_argument("models", nargs="*", metavar="이름=PAW_NPZ,VARIANT_NPZ")
    a = ap.parse_args()
    {"make": make, "run": run, "filehash": filehash}[a.cmd](a)


if __name__ == "__main__":
    main()

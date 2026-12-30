"""실험 1 D1: DINOv2-S 임베딩을 소형 모델로 증류한다(CPU, 라벨을 쓰지 않음).

학생 = timm 백본(분류 머리 없음) + 교사 차원으로 가는 선형층 + 길이 1 정규화. 손실은 1 - 코사인이다.
손실이 방향만 정하므로 출력도 길이를 1로 맞춘다. 세 부분 모두 ONNX 파일에 들어간다.

사용:
  python -m src.phase2.distill select [--cache <폴더>/adoption] --teacher <npz> --adoption-csv <train.csv> --paw-features <features.npz> --out <npz>
  python -m src.phase2.distill train [--cache <폴더>/adoption] --teacher <npz> --select <npz> --adoption-csv <csv> --paw-features <npz> --weights <폴더> --student <키> --lr <학습률> --epochs <n> --out <폴더> [--threads 6] [--minutes 115]
  python -m src.phase2.distill bench [--cache <폴더>/adoption] --weights <폴더> [--threads 6]
"""
import argparse
import concurrent.futures as cf
import json
import math
import pathlib
import time

import numpy as np
import pandas as pd
import torch
import torch.nn.functional as F

from ..data.photo_cache import CACHE_DIR, PhotoCache
from ..validation.splits import SEED, TEST, load

ROOT = pathlib.Path(__file__).resolve().parents[2]
STUDENTS = {"mobilenetv3_small": "mobilenetv3_small_100.lamb_in1k", "mobilenetv4_conv_small": "mobilenetv4_conv_small.e2400_r224_in1k"}
DIM, BATCH, WEIGHT_DECAY, WARMUP, VAL = 384, 64, 0.02, 0.05, 0.05
MAX_HASH, MIN_COS = 6, 0.86  # Pawpularity와 유사한 사진을 빼는 기준(docs/PROTOCOL.md의 묶음 기준과 같음)


class Student(torch.nn.Module):
    def __init__(self, backbone: torch.nn.Module, dim: int):
        super().__init__()
        self.backbone, self.proj = backbone, torch.nn.Linear(dim, DIM)

    def forward(self, x):
        return F.normalize(self.proj(self.backbone(x)), dim=1)


def build(key: str, weights: pathlib.Path) -> tuple[Student, dict]:
    import timm
    name = STUDENTS[key]
    m = timm.create_model(name.split(".")[0], pretrained=False, num_classes=0)
    miss, extra = m.load_state_dict(timm.models.load_state_dict(str(weights / name / "model.safetensors")), strict=False)
    assert not miss and all(k.startswith("classifier") for k in extra), (miss, extra)
    pc = json.loads((weights / name / "config.json").read_text())["pretrained_cfg"]
    with torch.no_grad():
        dim = m.eval()(torch.zeros(1, 3, 224, 224)).shape[1]
    return Student(m, dim), {"mean": pc["mean"], "std": pc["std"], "timm": name}


def similar_to(emb: np.ndarray, hashes: np.ndarray, ref_emb: np.ndarray, ref_hashes: np.ndarray, *, min_cos: float, max_hash: int, chunk: int = 512) -> tuple[np.ndarray, np.ndarray]:
    """기준 사진 중 하나라도 (코사인, 해시)로 가까운 사진인지. 두 신호를 따로 돌려준다."""
    unit = lambda e: e / np.linalg.norm(e, axis=1, keepdims=True)
    e, r, c, h = unit(emb), unit(ref_emb), [], []
    for b in range(0, len(e), chunk):
        c.append((e[b:b + chunk] @ r.T).max(1) >= min_cos)
        h.append(np.bitwise_count(hashes[b:b + chunk, None] ^ ref_hashes[None]).min(1) <= max_hash)
    return np.concatenate(c), np.concatenate(h)


def val_mask(rescuer: np.ndarray, share: float = VAL, seed: int = SEED) -> np.ndarray:
    """구조자 단위로 사진의 약 share를 검증용으로 뗀다."""
    codes, uniq = pd.factorize(rescuer, sort=True)
    sizes, total, held = np.bincount(codes), 0, np.zeros(len(uniq), bool)
    for g in np.random.default_rng(seed).permutation(len(uniq)):
        if total + sizes[g] <= round(len(codes) * share):
            held[g], total = True, total + sizes[g]
    return held[codes]


def compute_selection(a) -> tuple[np.ndarray, np.ndarray, dict]:
    """증류에 쓸 사진(학습, 검증)을 처음부터 계산한다. 입력이 분할이나 참조와 하나라도 어긋나면 ValueError로 멈춘다."""
    c, t, ref = PhotoCache(a.cache), np.load(a.teacher), np.load(a.paw_features)

    def need(ok, why: str) -> None:
        if not ok:
            raise ValueError(f"증류 자료 선정: {why}")

    need(np.array_equal(t["ids"], c.ids) and len(t["emb"]) == len(c), "교사 임베딩과 캐시의 사진이 다르다")
    paw = pd.read_csv(a.paw_split)["id"]
    need(len(ref["ids"]) == len(paw) and set(ref["ids"]) == set(paw), "Pawpularity 참조가 전체 사진(최종 시험용 포함)이 아니다")
    need(len(ref["emb"]) == len(ref["hashes"]) == len(ref["ids"]), "Pawpularity 참조의 행 수가 서로 다르다")
    for e in (t["emb"], ref["emb"]):
        need(np.isfinite(e).all() and np.linalg.norm(e, axis=1).min() > 0, "임베딩에 빈 값이나 0벡터가 있다")
    pets = pd.read_csv(a.adoption_csv, usecols=["PetID", "RescuerID"]).set_index("PetID")["RescuerID"]
    need(pets.notna().all(), "구조자가 빈 게시물이 있다")
    fold = pd.Series(load(a.adoption_split, pets.index), index=pets.index)
    need(np.array_equal([i.rsplit("-", 1)[0] for i in c.ids], c.owner), "캐시의 게시물 이름이 사진 이름과 다르다")
    need(np.array_equal(fold.loc[c.owner], c.fold) and (c.fold != TEST).all(), "캐시의 겹이 분할 파일과 다르거나 최종 시험용 사진이 있다")
    rescuer = pets.loc[c.owner].to_numpy(str)
    need(not set(rescuer) & set(pets[fold == TEST].astype(str)), "최종 시험용 구조자의 사진이 있다")
    by_cos, by_hash = similar_to(t["emb"], c.hashes, ref["emb"], ref["hashes"], min_cos=MIN_COS, max_hash=MAX_HASH)
    use = np.flatnonzero(~(by_cos | by_hash))
    val = np.zeros(len(c), bool)
    val[use] = val_mask(rescuer[use])
    train, val = np.setdiff1d(use, np.flatnonzero(val)), np.flatnonzero(val)
    need(len(train) and len(val), "학습이나 검증 사진이 없다")
    need(not set(rescuer[train]) & set(rescuer[val]), "학습과 검증의 구조자가 겹친다")
    return train, val, {"photos": len(c), "similar_cos": int(by_cos.sum()), "similar_hash": int(by_hash.sum()), "removed": int((by_cos | by_hash).sum()), "train": len(train), "val": len(val),
                        "rescuers_train": len(set(rescuer[train])), "rescuers_val": len(set(rescuer[val]))}


def select(a) -> tuple[np.ndarray, np.ndarray, dict]:
    """선정을 매번 새로 계산한다. 파일이 이미 있으면 내용이 같은지 대조하고, 다르면 덮어쓰지 않고 멈춘다."""
    train, val, info = compute_selection(a)
    path = pathlib.Path(a.out)
    if path.exists():
        with np.load(path) as old:
            if not (np.array_equal(old["train"], train) and np.array_equal(old["val"], val)):
                raise ValueError(f"증류 자료 선정: 기존 파일 {path}이 새로 계산한 결과와 다르다")
        info["file"] = "기존 파일과 같음"
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as f:
            np.savez(f, train=train, val=val)
        info["file"] = "새로 만듦"
    print(json.dumps(info, ensure_ascii=False), flush=True)
    return train, val, info


class Loader:
    """사진을 다음 묶음까지 미리 풀어 둔다(스레드 2개)."""

    def __init__(self, cache: PhotoCache, target: np.ndarray, meta: dict):
        self.c, self.t, self.pool, self.ahead = cache, target, cf.ThreadPoolExecutor(2), cf.ThreadPoolExecutor(1)
        self.mean, self.std = (torch.tensor(meta[k]).view(1, 3, 1, 1) for k in ("mean", "std"))

    def make(self, idx: np.ndarray, flip: np.ndarray | None):
        x = torch.from_numpy(self.c.batch(idx, self.pool)).permute(0, 3, 1, 2).float().div_(255).sub_(self.mean).div_(self.std)
        if flip is not None:
            f = torch.from_numpy(flip)
            x[f] = x[f].flip(3)
        return x.contiguous(memory_format=torch.channels_last), torch.from_numpy(self.t[idx])

    def run(self, order: np.ndarray, flip: np.ndarray | None = None):
        parts = [slice(b, b + BATCH) for b in range(0, len(order), BATCH)]
        job = lambda s: self.ahead.submit(self.make, order[s], None if flip is None else flip[s])
        nxt = job(parts[0])
        for s in [*parts[1:], None]:
            cur, nxt = nxt, job(s) if s else None
            yield cur.result()


def unit(e: np.ndarray) -> np.ndarray:
    return (e / np.linalg.norm(e, axis=1, keepdims=True)).astype(np.float32)


@torch.no_grad()
def val_loss(model, loader, idx) -> float:
    model.eval()
    return float(np.mean(np.concatenate([1 - (model(x) * t).sum(1).numpy() for x, t in loader.run(idx)])))


def lr_at(step: int, total: int, peak: float) -> float:
    warm = max(1, int(total * WARMUP))
    return peak * (step + 1) / warm if step < warm else peak * 0.5 * (1 + math.cos(math.pi * (step - warm) / max(1, total - warm)))


def train(a) -> None:
    torch.set_num_threads(a.threads)
    torch.manual_seed(SEED)
    tr, va, info = select(argparse.Namespace(**{**vars(a), "out": a.select}))
    if len(tr) < BATCH:
        raise ValueError("학습 사진이 한 묶음보다 적다")
    cache = PhotoCache(a.cache)
    t = np.load(a.teacher)
    assert (t["ids"] == cache.ids).all()
    model, meta = build(a.student, a.weights)
    model = model.to(memory_format=torch.channels_last)
    loader = Loader(cache, unit(t["emb"]), meta)
    opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=WEIGHT_DECAY)
    per = len(tr) // BATCH
    total, step, t0, hist = per * a.epochs, 0, time.time(), []
    a.out.mkdir(parents=True, exist_ok=True)
    rec = {"student": a.student, **meta, "lr": a.lr, "epochs": a.epochs, "batch": BATCH, "weight_decay": WEIGHT_DECAY, "warmup": WARMUP, "flip": True, "seed": SEED, "threads": a.threads,
           "train": len(tr), "val": len(va), "selection": info, "history": hist}
    for ep in range(a.epochs):
        r = np.random.default_rng([SEED, ep])
        order = r.permutation(tr)[:per * BATCH]
        model.train()
        run = 0.0
        for x, y in loader.run(order, r.random(len(order)) < 0.5):
            for g in opt.param_groups:
                g["lr"] = lr_at(step, total, a.lr)
            loss = (1 - (model(x) * y).sum(1)).mean()
            opt.zero_grad(set_to_none=True)
            loss.backward()
            opt.step()
            step, run = step + 1, run + float(loss.detach())
        hist.append({"epoch": ep + 1, "train_loss": run / per, "val_loss": val_loss(model, loader, va), "minutes": round((time.time() - t0) / 60, 2)})
        print(json.dumps(hist[-1]), flush=True)
        if hist[-1]["val_loss"] < min((h["val_loss"] for h in hist[:-1]), default=math.inf):  # 동점이면 먼저 나온 회차를 남긴다
            torch.save(model.state_dict(), a.out / "best.pt")
            rec["best_epoch"] = ep + 1
        (a.out / "log.json").write_text(json.dumps(rec, indent=1, ensure_ascii=False), encoding="utf-8")
        if ep + 1 < a.epochs and hist[-1]["minutes"] * (ep + 2) / (ep + 1) > a.minutes:
            rec["stopped"] = f"시간 한도 {a.minutes}분"
            (a.out / "log.json").write_text(json.dumps(rec, indent=1, ensure_ascii=False), encoding="utf-8")
            print("시간 한도에 걸려 멈춤", flush=True)
            break


def bench(a) -> None:
    """학생별 학습 처리 속도(장/초)."""
    torch.set_num_threads(a.threads)
    cache = PhotoCache(a.cache)
    t = unit(np.random.default_rng(0).normal(size=(len(cache), DIM)))
    for key in STUDENTS:
        model, meta = build(key, a.weights)
        model = model.to(memory_format=torch.channels_last).train()
        opt, times = torch.optim.AdamW(model.parameters(), lr=1e-4), []
        order = np.random.default_rng(1).permutation(len(cache))[:BATCH * a.steps]
        last = time.time()
        for x, y in Loader(cache, t, meta).run(order):
            opt.zero_grad(set_to_none=True)
            (1 - (model(x) * y).sum(1)).mean().backward()
            opt.step()
            times.append(time.time() - last)
            last = time.time()
        s = times[3:]
        print(json.dumps({"student": key, "threads": a.threads, "photos_per_s_median": round(BATCH / float(np.median(s)), 1), "photos_per_s_mean": round(BATCH / float(np.mean(s)), 1), "params": sum(p.numel() for p in model.parameters())}), flush=True)


def main() -> None:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = {k: sub.add_parser(k) for k in ("select", "train", "bench")}
    for p in s.values():
        p.add_argument("--cache", default=str(CACHE_DIR / "adoption"))
    for k in ("select", "train"):
        s[k].add_argument("--teacher", required=True)
        s[k].add_argument("--out", required=True, type=pathlib.Path)
        s[k].add_argument("--adoption-csv", required=True)
        s[k].add_argument("--paw-features", required=True)
        s[k].add_argument("--adoption-split", default=ROOT / "splits/adoption.csv")
        s[k].add_argument("--paw-split", default=ROOT / "splits/pawpularity.csv")
    for k in ("train", "bench"):
        s[k].add_argument("--weights", required=True, type=pathlib.Path)
        s[k].add_argument("--threads", type=int, default=6)
    s["bench"].add_argument("--steps", type=int, default=15)
    s["train"].add_argument("--select", required=True)
    s["train"].add_argument("--student", required=True, choices=list(STUDENTS))
    s["train"].add_argument("--lr", type=float, required=True)
    s["train"].add_argument("--epochs", type=int, required=True)
    s["train"].add_argument("--minutes", type=float, default=115)
    a = ap.parse_args()
    {"select": select, "train": train, "bench": bench}[a.cmd](a)


if __name__ == "__main__":
    main()

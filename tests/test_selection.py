"""증류 자료 선정 검증(합성 자료). 입력이 어긋나면 학습을 시작하지 않고 멈춰야 한다."""
import io
import sys

import numpy as np
import pandas as pd
import pytest
from PIL import Image

from src.phase2 import distill as D
from src.validation import splits


@pytest.fixture
def case(tmp_path):
    """구조자 90명, 게시물마다 사진 2장. 0~14번 게시물은 최종 시험용이라 캐시에 없다."""
    r = np.random.default_rng(0)
    pets = np.array([f"p{i:02d}" for i in range(90)])
    fold = np.r_[np.full(15, -1), np.arange(75) % 5]
    keep = np.flatnonzero(fold != -1)
    ids = np.array([f"{pets[i]}-{n}" for i in keep for n in (1, 2)])
    owner, off, blob = np.repeat(pets[keep], 2), [0], b""
    for _ in ids:
        b = io.BytesIO()
        Image.fromarray(r.integers(0, 256, (224, 224, 3), np.uint8)).save(b, "JPEG", quality=30)
        blob += b.getvalue()
        off.append(len(blob))
    (tmp_path / "ad.bin").write_bytes(blob)
    hashes = r.integers(0, 2**63, len(ids), np.uint64)
    np.savez(tmp_path / "ad.npz", ids=ids, owner=owner, fold=np.repeat(fold[keep], 2), hashes=hashes, offsets=off)
    emb, paw = r.normal(size=(len(ids), D.DIM)), [f"w{i}" for i in range(12)]
    np.savez(tmp_path / "t.npz", ids=ids, emb=emb)
    ref_e, ref_h = r.normal(size=(12, D.DIM)), r.integers(0, 2**63, 12, np.uint64)
    ref_e[11], ref_h[10] = emb[7] * 2, hashes[20]  # 시험용 참조(10, 11번)와 닮은 사진 두 장
    np.savez(tmp_path / "f.npz", ids=paw, emb=ref_e, hashes=ref_h)
    pd.DataFrame({"PetID": pets, "RescuerID": [f"r{i}" for i in range(90)]}).to_csv(tmp_path / "ad.csv", index=False)
    splits.save(pets, fold, tmp_path / "ads.csv")
    splits.save(paw, np.r_[np.arange(10) % 5, -1, -1], tmp_path / "paws.csv")
    return tmp_path, ids


def argv(d, cmd="select", **kw):
    a = {"cache": d / "ad", "teacher": d / "t.npz", "adoption-csv": d / "ad.csv", "paw-features": d / "f.npz", "adoption-split": d / "ads.csv", "paw-split": d / "paws.csv", "out": d / "sel.npz", **kw}
    return ["distill", cmd, *(str(x) for k, v in a.items() for x in (f"--{k}", v))]


def run(monkeypatch, args):
    monkeypatch.setattr(sys, "argv", args)
    D.main()


def edit(path, **kw):
    d = dict(np.load(path))
    for k, f in kw.items():
        d[k] = f(d[k])
    np.savez(path, **d)


def test_selection_drops_similar_and_is_repeatable(case, monkeypatch):
    d, ids = case
    run(monkeypatch, argv(d))
    s = np.load(d / "sel.npz")
    used = np.r_[s["train"], s["val"]]
    assert sorted(set(range(len(ids))) - set(used)) == [7, 20] and len(set(used)) == len(ids) - 2 and len(s["val"])
    before = (d / "sel.npz").read_bytes()
    run(monkeypatch, argv(d))  # 같으면 통과하고 파일을 건드리지 않는다
    assert (d / "sel.npz").read_bytes() == before


def split_row(d, name, i, v):
    t = pd.read_csv(d / name)
    t.loc[i, "fold"] = v
    t.to_csv(d / name, index=False)


BREAK = {
    "Pawpularity 참조가 전체": lambda d: np.savez(d / "f.npz", **{k: v[:10] for k, v in np.load(d / "f.npz").items()}),
    "교사 임베딩과 캐시": lambda d: edit(d / "t.npz", ids=lambda x: x[::-1]),
    "0벡터": lambda d: edit(d / "t.npz", emb=lambda x: x * (np.arange(len(x)) != 3)[:, None]),
    "분할 파일과 다르거나": lambda d: split_row(d, "ads.csv", 40, -1),
    "최종 시험용 구조자": lambda d: pd.read_csv(d / "ad.csv").replace("r50", "r3").to_csv(d / "ad.csv", index=False),
}


@pytest.mark.parametrize("why", BREAK)
@pytest.mark.parametrize("cmd", ["select", "train"])
def test_bad_input_stops_before_training(case, monkeypatch, why, cmd):
    d, _ = case
    monkeypatch.setattr(D, "build", lambda *a: pytest.fail("학습을 시작했다"))
    BREAK[why](d)
    kw = {"out": d / "o", "select": d / "sel.npz", "weights": d, "student": "mobilenetv3_small", "lr": 1e-3, "epochs": 1} if cmd == "train" else {}
    with pytest.raises(ValueError, match=why):
        run(monkeypatch, argv(d, cmd, **kw))
    assert not (d / "sel.npz").exists()


def test_train_rejects_stale_selection_and_runs_end_to_end(case, monkeypatch):
    import json

    import torch
    d, ids = case

    def tiny(key, weights):
        return D.Student(torch.nn.Sequential(torch.nn.AdaptiveAvgPool2d(4), torch.nn.Flatten()), 48), {"mean": [0.5] * 3, "std": [0.5] * 3, "timm": key}
    kw = {"out": d / "o", "select": d / "sel.npz", "weights": d, "student": "mobilenetv3_small", "lr": 1e-3, "epochs": 2, "threads": 2}
    monkeypatch.setattr(D, "build", lambda *a: pytest.fail("학습을 시작했다"))
    np.savez(d / "sel.npz", train=np.arange(100), val=np.arange(100, 110))
    with pytest.raises(ValueError, match="새로 계산한 결과와 다르다"):
        run(monkeypatch, argv(d, "train", **kw))
    (d / "sel.npz").unlink()
    monkeypatch.setattr(D, "build", tiny)
    run(monkeypatch, argv(d, "train", **kw))
    log = json.loads((d / "o/log.json").read_text(encoding="utf-8"))
    assert len(log["history"]) == 2 and log["selection"]["removed"] == 2 and log["train"] + log["val"] == len(ids) - 2 and (d / "o/best.pt").exists()


def test_tied_epochs_keep_first(case, monkeypatch):
    import json

    import torch

    from src.phase2.export_student import best_run
    d, _ = case
    monkeypatch.setattr(D, "build", lambda *a: (D.Student(torch.nn.Sequential(torch.nn.AdaptiveAvgPool2d(4), torch.nn.Flatten()), 48), {"mean": [0.5] * 3, "std": [0.5] * 3, "timm": "x"}))
    monkeypatch.setattr(D, "val_loss", lambda *a: 0.25)
    run(monkeypatch, argv(d, "train", out=d / "o", select=d / "sel.npz", weights=d, student="mobilenetv3_small", lr=1e-3, epochs=2, threads=2))
    assert json.loads((d / "o/log.json").read_text(encoding="utf-8"))["best_epoch"] == 1
    assert best_run([d / "o"])[2]["epoch"] == 1

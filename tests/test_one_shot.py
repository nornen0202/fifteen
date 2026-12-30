"""한 번만 재는 세 시험의 명령을 합성 자료로 처음부터 끝까지 돌린다. 실제 시험 자료는 쓰지 않는다."""
import io
import json
import sys
import zipfile

import numpy as np
import pandas as pd
import pytest
from PIL import Image

from src.data import photo_cache as C
from src.phase2 import abuse2, duplicates, final_h1


@pytest.fixture
def call(monkeypatch):
    def f(mod, *args):
        monkeypatch.setattr(sys, "argv", ["x", *map(str, args)])
        mod.main()
    return f


def save(p, ids, emb, sha="s"):
    np.savez(p, ids=np.array(list(ids)), emb=np.asarray(emb, np.float32), model_sha256=sha)
    return p


def test_abuse2_dev_then_test_once(tmp_path, call):
    r = np.random.default_rng(0)
    make = lambda n, pet: r.normal(0, 0.3, (n, 6)) + np.array([pet, 0, 0, 0, 0, 3])
    d = tmp_path
    bad = pd.DataFrame([(f"b{s}{c}{i}", s, c) for s, n in (("validation", 40), ("test", 20)) for c in [*abuse2.MAIN, "other_animal"] for i in range(n)], columns=["id", "split", "category"])
    pets = pd.DataFrame([(f"p{q}{c}{i}", "test" if q == "test" else "validation", c, q) for q in ("fit", "dev", "test") for c in ("dog", "cat") for i in range(60)], columns=["id", "split", "category", "role"])
    ctl = pd.DataFrame({"id": [f"c{i}" for i in range(40)], "category": ["cat", "dog"] * 20})
    for k, t in (("h4_openimages", bad), ("h4_openimages_pets2", pets), ("h4_openimages_pets", ctl)):
        t.to_csv(d / f"{k}.csv", index=False)
        t.head(1).to_csv(d / f"{k}_removed.csv", index=False)
    ids = [f"w{i}" for i in range(500)]
    pd.DataFrame({"id": ids, "fold": np.arange(500) % 5}).to_csv(d / "pawpularity.csv", index=False)
    pd.DataFrame({"Id": ids, "Human": np.arange(500) // 5 % 2}).to_csv(d / "paw.csv", index=False)
    paw = save(d / "paw.npz", ids, make(500, 2))
    c = save(d / "ctl.npz", ctl["id"], make(40, 2))
    eb, ep = make(len(bad), -2), make(len(pets), 2)
    kb, kp = (bad["split"] != "test").to_numpy(), (pets["role"] != "test").to_numpy()
    dev = f"m={paw},{save(d / 'b.npz', bad['id'][kb], eb[kb])},{save(d / 'p.npz', pets['id'][kp], ep[kp])},{c}"  # 시험 행의 임베딩이 없어도 돈다
    full = f"m={paw},{save(d / 'b2.npz', bad['id'], eb)},{save(d / 'p2.npz', pets['id'], ep)},{c}"
    base = ["--splits", d, "--paw-csv", d / "paw.csv", "--out"]
    call(abuse2, *base, d / "dev.json", dev)
    a = json.loads((d / "dev.json").read_text(encoding="utf-8"))["models"]["m"]
    assert "test" not in a and a["model_sha256"] == "s"
    call(abuse2, "--test", "--locked", d / "dev.json", *base, d / "test.json", full)
    b = json.loads((d / "test.json").read_text(encoding="utf-8"))["models"]["m"]
    assert b["dev"] == a["dev"] and b["threshold"] == a["threshold"] and b["test"]["recall"]["n"] == 120 and b["test"]["false_alarm_openimages"]["all"]["n"] == 120
    with pytest.raises(FileExistsError):
        call(abuse2, "--test", "--locked", d / "dev.json", *base, d / "test.json", full)
    other = full.replace("paw.npz", "paw3.npz").replace("b2.npz", "b3.npz").replace("p2.npz", "p3.npz").replace("ctl.npz", "ctl3.npz")
    for n in ("paw", "b2", "p2", "ctl"):
        z = np.load(d / f"{n}.npz")
        save(d / f"{n.rstrip('2')}3.npz", z["ids"], z["emb"], "다른 모델")
    with pytest.raises(ValueError, match="잠근 모델"):
        call(abuse2, "--test", "--locked", d / "dev.json", *base, d / "t2.json", other)


def test_duplicates_dev_then_test_once(tmp_path, call, monkeypatch):
    monkeypatch.setattr(duplicates, "N", {"dev": 30, "test": 50})
    r, d, n = np.random.default_rng(1), tmp_path, 500
    fold, ids, e, h = np.arange(n) % 5, np.array([f"w{i}" for i in range(n)]), r.normal(size=(n, 16)), r.integers(0, 2**63, n, np.uint64)
    (d / "paw.bin").write_bytes(b"x" * n)
    np.savez(d / "paw.npz", ids=ids, owner=ids, fold=fold, hashes=h, offsets=np.arange(n + 1))
    v = [(i, k, q) for q, s in duplicates.sources(fold).items() for i in s for k in duplicates.MAIN + duplicates.EXTRA]
    vid, at = np.array([f"{ids[i]}|{k}|{q}" for i, k, q in v]), np.array([i for i, _, _ in v])
    np.savez(d / "var.npz", ids=vid, hashes=h[at])
    pd.DataFrame({"id": ids, "group": np.arange(n) // 1}).to_csv(d / "g.csv", index=False)
    ev, k = e[at] + r.normal(0, 0.05, (len(at), 16)), np.array([q == "dev" for _, _, q in v])
    paw = save(d / "e.npz", ids, e)
    dev, full = f"m={paw},{save(d / 'v1.npz', vid[k], ev[k])}", f"m={paw},{save(d / 'v2.npz', vid, ev)}"
    base = ["--cache", d / "paw", "--variants", d / "var", "--groups-csv", d / "g.csv", "--out"]
    call(duplicates, "run", *base, d / "dev.json", dev)
    a = json.loads((d / "dev.json").read_text(encoding="utf-8"))["models"]
    assert all("test" not in m for m in a.values())
    with pytest.raises(ValueError, match="빠진 변형본"):
        call(duplicates, "run", "--test", "--locked", d / "dev.json", *base, d / "test.json", dev)
    call(duplicates, "run", "--test", "--locked", d / "dev.json", *base, d / "test.json", full)
    b = json.loads((d / "test.json").read_text(encoding="utf-8"))["models"]
    assert all(b[m]["rule"] == a[m]["rule"] and b[m]["dev"] == a[m]["dev"] and b[m]["test"]["recall"]["n"] == 350 and b[m]["test"]["false_alarm"]["n"] == 100 for m in a)
    with pytest.raises(FileExistsError):
        call(duplicates, "run", "--test", "--locked", d / "dev.json", *base, d / "test.json", full)


def test_final_h1_fit_then_test_once(tmp_path, call, capsys):
    onnx = pytest.importorskip("onnx")
    from onnx import TensorProto, helper
    d, r = tmp_path, np.random.default_rng(2)
    g = helper.make_graph([helper.make_node("ReduceMean", ["input", "axes"], ["feature"], keepdims=0)], "g", [helper.make_tensor_value_info("input", TensorProto.FLOAT, [1, 3, 224, 224])],
                          [helper.make_tensor_value_info("feature", TensorProto.FLOAT, [1, 3])], [helper.make_tensor("axes", TensorProto.INT64, [2], [2, 3])])
    onnx.save(helper.make_model(g, opset_imports=[helper.make_opsetid("", 18)], ir_version=10), d / "m.w16.onnx")
    (d / "m.json").write_text(json.dumps({"mean": [0, 0, 0], "std": [1, 1, 1]}))
    ids, rgb = [f"w{i:03d}" for i in range(120)], r.integers(0, 256, (120, 3))
    fold = np.arange(120) % 6 - 1
    y = rgb[:, 0] / 4 + r.normal(0, 3, 120)
    with zipfile.ZipFile(d / "z.zip", "w") as z:
        for i, c in zip(ids, rgb):
            b = io.BytesIO()
            Image.new("RGB", (240, 230), tuple(map(int, c))).save(b, "JPEG", quality=95)
            z.writestr(f"{C.PREFIX['pawpularity']}{i}.jpg", b.getvalue())
    pd.DataFrame({"Id": ids, "Pawpularity": y}).to_csv(d / "t.csv", index=False)
    pd.DataFrame({"id": ids, "group": range(120)}).to_csv(d / "g.csv", index=False)
    pd.DataFrame({"id": ids, "fold": fold}).to_csv(d / "s.csv", index=False)
    dev = [i for i, f in zip(ids, fold) if f != -1]
    emb = save(d / "e.npz", dev, final_h1.embed(str(d / "z.zip"), dev, d / "m.w16.onnx"), final_h1.sha256(d / "m.w16.onnx"))
    common = ["--model", d / "m.w16.onnx", "--train-csv", d / "t.csv", "--groups-csv", d / "g.csv", "--split", d / "s.csv"]
    call(final_h1, "fit", *common, "--emb", emb, "--head", d / "h.npz")
    call(final_h1, "check", *common, "--emb", emb, "--zip", d / "z.zip")
    assert "'max_abs_diff': 0.0" in capsys.readouterr().out
    test = ["test", *common, "--approved", "msg", "--zip", d / "z.zip", "--head", d / "h.npz", "--out", d / "o.json"]
    call(final_h1, *test)
    o = json.loads((d / "o.json").read_text(encoding="utf-8"), parse_constant=lambda c: pytest.fail(c))
    assert o["n"] == 20 and o["rmse"] < 6 < o["rmse_mean_baseline"] and o["order"]["diff20"]["acc"] > 0.9 and o["approved"] == "msg"
    with pytest.raises(FileExistsError):
        call(final_h1, *test)
    with pytest.raises(FileExistsError):
        call(final_h1, "fit", *common, "--emb", emb, "--head", d / "h.npz")

"""2단계 코드 시험(합성 자료만, 대회 데이터 없음)."""
import numpy as np
import pytest

from src.phase2 import evaluate as E
from src.phase2 import pick_photo as P


def test_draw_sets_never_mixes_same_group_and_stays_in_pool():
    r = np.random.default_rng(0)
    group, pool = r.integers(0, 40, 200), np.arange(50, 150)
    s = P.draw_sets(group, pool, 5, 500, r)
    assert s.shape == (500, 5) and set(s.ravel()) <= set(pool)
    assert all(len(set(group[x])) == 5 for x in s)


def test_impossible_sets_and_zero_gain_stop():
    with pytest.raises(ValueError, match="묶음"):
        P.draw_sets(np.array([0, 0, 1]), np.arange(3), 3, 1, np.random.default_rng(0))
    crowded = np.r_[np.zeros(20_000, int), np.arange(1, 8)]  # 8묶음이 있지만 거의 모두 0번이라 8장을 채우기 어렵다
    with pytest.raises(ValueError, match="채우지 못했다"):
        P.draw_sets(crowded, np.arange(len(crowded)), 8, 1, np.random.default_rng(0))
    with pytest.raises(ValueError, match="향상"):
        P.score(np.ones(3), np.arange(3.0), np.array([[0, 1]]))
    with pytest.raises(ValueError, match="최종 시험용"):
        P.run(np.arange(40.0), np.repeat([-1, 0], 20), np.arange(40), {}, sets=10, boot=1)
    with pytest.raises(ValueError, match="분할과 맞지 않는다"):
        P.run(np.arange(40.0), np.repeat([1, 0], 20), np.arange(40) % 20, {}, sets=10, boot=1)


def test_pick_score_by_hand():
    y, s = np.array([10.0, 20, 60, 60]), np.array([[0, 1, 2], [1, 2, 3]])
    # 세트 1: 2번을 고름(최고, 60-30=30). 세트 2: 1번과 3번 동점 -> 기댓값 40, 평균 46.67, 최고를 고를 비율 0.5
    gain, hit, cap, rnd, room = P.score(y, np.array([0.0, 5, 6, 5]), s[:1])
    assert (gain, hit, cap, rnd, room) == (30, 1, 1, pytest.approx(1 / 3), 30)
    gain, hit, _, rnd, _ = P.score(y, np.array([0.0, 5, 4, 5]), s[1:])
    assert (gain, hit, rnd) == (pytest.approx(40 - 140 / 3), 0.5, pytest.approx(2 / 3))


def test_pick_run_orders_models_and_constant_is_random():
    r = np.random.default_rng(1)
    y, fold, group = r.integers(1, 101, 600).astype(float), np.arange(600) % 5, np.array([f"g{i}" for i in range(600)])
    out = P.run(y, fold, group, {"oracle": y, "noisy": y + r.normal(0, 40, 600), "const": np.zeros(600)}, sets=1000, boot=50)
    for v in out.values():
        assert v["oracle"]["captured"]["value"] == 1 and v["oracle"]["hit"]["value"] == 1
        assert 0 < v["noisy"]["gain"]["ci95"][0] and v["noisy"]["gain"]["value"] < v["oracle"]["gain"]["value"]
        assert v["const"]["gain"]["value"] == pytest.approx(0, abs=1e-9) and v["const"]["hit"]["value"] == pytest.approx(v["const"]["random_hit"]["value"])


def test_group_bootstrap_is_wider_when_errors_are_shared():
    r = np.random.default_rng(2)
    e = np.repeat(r.normal(0, 10, 100), 10)
    lo, hi = E.group_boot_rmse(e, np.zeros(1000), np.repeat(np.arange(100), 10), boot=2000)
    lo1, hi1 = E.group_boot_rmse(e, np.zeros(1000), np.arange(1000), boot=2000)
    assert lo < np.sqrt((e**2).mean()) < hi and hi - lo > 2 * (hi1 - lo1)


def test_photo_cache_roundtrip_drops_holdout(tmp_path, monkeypatch):
    import io
    import sys
    import zipfile
    from PIL import Image
    from src.data import photo_cache as C
    r = np.random.default_rng(3)
    owners = [f"p{i}" for i in range(6)]
    (tmp_path / "s.csv").write_text("id,fold\n" + "".join(f"{o},{i - 1}\n" for i, o in enumerate(owners)))
    for task in ("pawpularity", "adoption"):
        want = {}
        with zipfile.ZipFile(tmp_path / f"{task}.zip", "w") as z:
            for o in owners:
                for n in ([""] if task == "pawpularity" else ["-1", "-2"]):
                    b = io.BytesIO()
                    Image.fromarray(r.integers(0, 255, (5, 7, 3), np.uint8)).resize((300, 260), Image.BICUBIC).save(b, "JPEG")
                    z.writestr(C.PREFIX[task] + o + n + ".jpg", b.getvalue())
                    want[o + n] = C.shrink(b.getvalue())
        monkeypatch.setattr(sys, "argv", ["x", task, "--zip", str(tmp_path / f"{task}.zip"), "--split", str(tmp_path / "s.csv"), "--out", str(tmp_path)])
        C.main()
        c = C.PhotoCache(str(tmp_path / task))
        assert sorted(c.ids) == sorted(k for k in want if not k.startswith("p0")) and "p0" not in c.owner
        for i, k in enumerate(c.ids):
            assert c.hashes[i] == want[k][1]
            d = np.abs(c[i].astype(int) - want[k][0])
            assert d.max() == 0 if task == "pawpularity" else d.mean() < 2
        assert c.batch([1, 0]).shape == (2, 224, 224, 3)
        with pytest.raises(FileExistsError):
            C.main()
        del c
        (tmp_path / f"{task}.bin").write_bytes(b"x")
        with pytest.raises(ValueError, match="캐시 크기"):
            C.PhotoCache(str(tmp_path / task))


def test_photo_owner_ids():
    from src.data.photo_cache import owner_of
    assert owner_of("adoption", "abcdef012-12") == "abcdef012" and owner_of("pawpularity", "1234abcd") == "1234abcd"


def test_distill_similarity_uses_either_signal():
    from src.phase2 import distill as D
    emb, ref = np.eye(4)[:3], np.array([[1, 0.1, 0, 0], [0, 0, 0, 1.0]])
    h, hr = np.array([0, 2**40 - 1, 7], np.uint64), np.array([2**63 + 2**62 + 2**40, 3], np.uint64)
    c, d = D.similar_to(emb, h, ref, hr, min_cos=0.86, max_hash=2, chunk=2)
    assert c.tolist() == [True, False, False] and d.tolist() == [True, False, True]


def test_distill_val_split_is_by_rescuer():
    from src.phase2 import distill as D
    r = np.random.default_rng(4)
    g = r.integers(0, 300, 5000).astype(str)
    v = D.val_mask(g)
    assert not set(g[v]) & set(g[~v]) and v.mean() == pytest.approx(0.05, abs=0.01) and (v == D.val_mask(g)).all()


def test_distill_schedule_and_unit_output():
    import torch
    from src.phase2 import distill as D
    lr = [D.lr_at(s, 200, 1e-3) for s in range(200)]
    assert max(lr) == pytest.approx(1e-3) and lr[0] == pytest.approx(1e-4) and lr[-1] < 1e-6
    out = D.Student(torch.nn.Flatten(), 12)(torch.randn(3, 3, 2, 2))
    assert out.shape == (3, 384) and torch.allclose(out.norm(dim=1), torch.ones(3))


def test_pack_w16_keeps_fp32_io_and_output_and_shrinks():
    onnx = pytest.importorskip("onnx")
    import onnxruntime as ort
    from onnx import TensorProto, helper, numpy_helper

    from src.phase2.pack_w16 import pack
    r = np.random.default_rng(3)
    w, b = r.normal(size=(64, 32)).astype(np.float32), r.normal(size=32).astype(np.float32)
    big = np.full(100, 1e6, np.float32)  # fp16 범위를 넘는 값은 fp32로 남아야 한다
    g = helper.make_graph([helper.make_node("Gemm", ["input", "w", "b"], ["h"]), helper.make_node("ReduceMax", ["big"], ["m"], keepdims=0), helper.make_node("Div", ["h", "m"], ["feature"])], "g",
                          [helper.make_tensor_value_info("input", TensorProto.FLOAT, [1, 64])], [helper.make_tensor_value_info("feature", TensorProto.FLOAT, [1, 32])],
                          [numpy_helper.from_array(v, k) for k, v in (("w", w), ("b", b), ("big", big))])
    m = helper.make_model(g, opset_imports=[helper.make_opsetid("", 18)], ir_version=10)
    p = pack(m)
    kinds = {t.name: t.data_type for t in p.graph.initializer}
    assert kinds == {"w_w16": TensorProto.FLOAT16, "b": TensorProto.FLOAT, "big": TensorProto.FLOAT}
    assert p.ByteSize() < m.ByteSize() - w.nbytes // 2 + 300 and len(m.graph.node) == 3
    x = r.normal(size=(1, 64)).astype(np.float32)
    out = [ort.InferenceSession(q.SerializeToString(), providers=["CPUExecutionProvider"]).run(None, {"input": x})[0] for q in (m, p)]
    assert out[1].dtype == np.float32 and np.allclose(out[0], (x @ w + b) / 1e6, rtol=1e-3) and np.allclose(out[0], out[1], rtol=0, atol=1e-2 / 1e6)
    assert not np.array_equal(out[0], out[1])  # fp16으로 줄인 흔적은 남는다


def test_best_run_uses_only_validation_loss(tmp_path):
    import json

    from src.phase2.export_student import best_run
    for name, lr, losses in (("a", 1e-3, [0.3, 0.12, 0.13]), ("b", 3e-4, [0.4, 0.2, 0.11])):
        (tmp_path / name).mkdir()
        h = [{"epoch": i + 1, "val_loss": v} for i, v in enumerate(losses)]
        (tmp_path / name / "log.json").write_text(json.dumps({"student": "s", "lr": lr, "best_epoch": int(np.argmin(losses)) + 1, "history": h}))
    run, log, h = best_run([tmp_path / "a", tmp_path / "b"])
    assert (run.name, log["lr"], h["epoch"]) == ("b", 3e-4, 3)


def test_paired_rmse_difference():
    from src.phase2.compare import paired
    r = np.random.default_rng(0)
    y, g = r.normal(50, 20, 400), np.repeat(np.arange(200), 2)
    e = r.normal(0, 10, 400)
    same = paired(y, g, y + e, y + e, boot=600)
    assert same["diff"] == 0 and same["ci95"] == [0, 0]
    d = paired(y, g, y + e, y + 2 * e, boot=600)  # 오차가 두 배면 차이는 -RMSE(e)
    assert d["diff"] == pytest.approx(-np.sqrt((e**2).mean())) and d["ci95"][0] < d["diff"] < d["ci95"][1] < 0
    back = paired(y, g, y + 2 * e, y + e, boot=600)
    assert back["ci95"] == pytest.approx([-d["ci95"][1], -d["ci95"][0]])


def test_final_head_equals_cross_validation_rule():
    from src.phase2 import final_h1 as F
    from src.validation import baselines as B
    import pandas as pd
    r = np.random.default_rng(5)
    x, g = r.normal(size=(240, 6)) * [1, 5, 1, 1, 0.1, 1], np.repeat(np.arange(80), 3)
    y = 40 + x @ [3, 1, 0, 0, 2, 0] + r.normal(0, 5, 240)
    t = pd.concat([pd.DataFrame({"Pawpularity": y, "group": g}), pd.DataFrame(x).add_prefix("emb:m:")], axis=1)
    log = []
    want = B.paw_embedding_ridge_cv("m", True, log)(t[:180], t[180:])
    h = F.fit(x[:180], y[:180], g[:180])
    assert h["alpha"] == log[0]["alpha"] and np.allclose(F.predict(h, x[180:]), want)


def test_embed_only_reads_listed_photos(tmp_path):
    onnx = pytest.importorskip("onnx")
    import json
    import subprocess
    import sys
    from onnx import TensorProto, helper
    g = helper.make_graph([helper.make_node("ReduceMean", ["input", "axes"], ["feature"], keepdims=0)], "g", [helper.make_tensor_value_info("input", TensorProto.FLOAT, [1, 3, 224, 224])],
                          [helper.make_tensor_value_info("feature", TensorProto.FLOAT, [1, 3])], [helper.make_tensor("axes", TensorProto.INT64, [2], [2, 3])])
    onnx.save(helper.make_model(g, opset_imports=[helper.make_opsetid("", 18)], ir_version=10), tmp_path / "m.w16.onnx")
    (tmp_path / "m.json").write_text(json.dumps({"mean": [0, 0, 0], "std": [1, 1, 1]}))
    n = 224 * 224 * 3
    np.concatenate([np.full(n, v, np.uint8) for v in (0, 51, 255)]).tofile(tmp_path / "c.bin")
    np.savez(tmp_path / "c.npz", ids=np.array(["a", "b", "c"]), owner=np.array(["a", "b", "c"]), fold=np.zeros(3, int), hashes=np.zeros(3, np.uint64), offsets=np.arange(4) * n)
    run = lambda ids: ((tmp_path / "l.txt").write_text(ids), subprocess.run([sys.executable, "-m", "src.phase2.embed_files", "--cache", str(tmp_path / "c"), "--out-dir", str(tmp_path), "--only", str(tmp_path / "l.txt"), f"o={tmp_path / 'm.w16.onnx'}"], capture_output=True))[1].returncode
    assert run("c\nb\n") == 0
    z = np.load(tmp_path / "o.npz")
    assert z["ids"].tolist() == ["b", "c"] and np.allclose(z["emb"], [[0.2] * 3, [1] * 3]) and len(str(z["model_sha256"])) == 64
    assert run("b\nzz\n") != 0

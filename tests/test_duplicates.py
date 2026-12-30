"""실험 2b 시험(합성 사진)."""
import io

import numpy as np
import pytest
from PIL import Image

from src.phase2 import duplicates as D
from src.validation.groups import phash


def photo(seed=0, size=(300, 200)):
    r = np.random.default_rng(seed)
    return Image.fromarray(r.integers(0, 256, (6, 8, 3), np.uint8)).resize(size, Image.BICUBIC)


def test_variants_change_what_they_say():
    im = photo()
    out = {k: Image.open(io.BytesIO(D.variant(im, k))) for k in D.MAIN + D.EXTRA}
    assert out["half"].size == (150, 100) and out["crop10"].size == (240, 160) and out["screenshot"].size == (1080, 2340)
    assert len(D.variant(im, "jpeg30")) < len(D.variant(im, "jpeg60"))
    m = {k: np.asarray(v.convert("L"), float).mean() for k, v in out.items()}
    assert m["bright-20"] < m["jpeg60"] * 0.85 and m["bright+20"] > m["jpeg60"] * 1.1
    a, f = np.asarray(im, float), np.asarray(out["flip"], float)
    assert np.abs(a[:, ::-1] - f).mean() < 5 < np.abs(a - f).mean()
    d = np.abs(a - np.asarray(out["sticker"], float)).max(2) > 40
    assert 0.12 < d.mean() < 0.28
    h = phash(im)
    assert np.bitwise_count(h ^ phash(out["jpeg60"])) <= 4 < np.bitwise_count(h ^ phash(out["flip"]))


def test_sources_do_not_overlap_or_touch_query_fold():
    fold = np.random.default_rng(1).integers(0, 5, 4000)
    s = D.sources(fold)
    assert len(s["dev"]) == 300 and len(s["test"]) == 500 and not set(s["dev"]) & set(s["test"])
    assert set(fold[s["dev"]]) == {0, 1, 2} and set(fold[s["test"]]) == {0, 1, 2, 3}


def test_pick_rule_keeps_false_alarm_limit_and_combines_signals():
    cb, db = np.array([0.99, 0.98, 0.5, 0.5]), np.array([20, 20, 2, 20])
    cg, dg = np.linspace(0, 0.9, 100), np.full(100, 20)
    dg[:2] = 5
    both = D.pick_rule(cb, db, cg, dg, True, True)
    assert D.flagged(cb, db, both).tolist() == [True, True, True, False] and D.flagged(cg, dg, both).mean() <= 0.02
    assert D.flagged(cb, db, D.pick_rule(cb, db, cg, dg, True, False)).tolist() == [True, True, False, False]
    only = D.pick_rule(cb, db, cg, dg, False, True)
    assert only["cos"] is None and D.flagged(cb, db, only).tolist() == [False, False, True, False]


def test_nearest_matches_brute_force():
    r = np.random.default_rng(2)
    e, E = (x / np.linalg.norm(x, axis=1, keepdims=True) for x in (r.normal(size=(7, 5)), r.normal(size=(11, 5))))
    h, H = r.integers(0, 2**63, 7, np.uint64), r.integers(0, 2**63, 11, np.uint64)
    c, d = D.nearest(e, h, E, H, chunk=3)
    assert np.allclose(c, [max(a @ b for b in E) for a in e]) and d.tolist() == [min(bin(int(a) ^ int(b)).count("1") for b in H) for a in h]


def test_equal_recall_prefers_fewer_false_alarms():
    for dtype in (np.float32, np.float64):
        cg = np.linspace(0, 0.9, 100, dtype=dtype)
        r = D.pick_rule(np.array([0.98, 0.99], dtype), np.full(2, 40), cg, np.full(100, 40), True, False)
        assert D.flagged(np.array([0.98, 0.99], dtype), np.full(2, 40), r).all() and not D.flagged(cg, np.full(100, 40), r).any()
        # 변형본이 통과할 사진들 사이에 있으면 재현율을 지키는 데 필요한 오탐만 남긴다
        r = D.pick_rule(np.array([0.895, 0.99], dtype), np.full(2, 40), cg, np.full(100, 40), True, False)
        assert D.flagged(cg, np.full(100, 40), r).sum() == 1 and D.flagged(np.array([0.895], dtype), np.array([40]), r).all()


def test_rule_survives_strict_json():
    import json
    r = D.pick_rule(np.zeros(2), np.array([1, 9]), np.zeros(100), np.full(100, 9), False, True)
    assert json.loads(json.dumps(r, allow_nan=False)) == r and r["cos"] is None


def test_source_bootstrap_is_wider_than_independent():
    f = np.repeat(np.random.default_rng(3).random(100) < 0.7, 7).astype(float)
    a, b = D.boot_sources(f, np.repeat(np.arange(100), 7)), D.boot_sources(f, np.arange(700))
    assert a[1] - a[0] > 2 * (b[1] - b[0])


def test_measure_hides_test_rows_and_uses_locked_rule():
    r = np.random.default_rng(4)
    fold, group = np.arange(500) % 5, np.arange(500)
    group[10] = group[0]  # 겹 0의 실제 묶음
    e, h = r.normal(size=(500, 16)), r.integers(0, 2**63, 500, np.uint64)
    e[10], src = e[0], np.r_[np.flatnonzero(fold < 3)[:40], np.flatnonzero(fold < 4)[60:100]]
    kind, part = np.tile(D.MAIN + D.EXTRA, 80), np.repeat(["dev", "test"], 40 * 9)
    at = np.repeat(src, 9)
    x = {"hashes": h, "fold": fold, "group": group, "v_hashes": h[at], "kind": kind, "part": part, "source": at.astype(str)}
    ev = e[at] + r.normal(0, 0.05, (720, 16))
    a = D.measure(e, ev, x, True, False, True)
    assert a["test"]["recall"]["rate"] > 0.95 and a["test"]["recall"]["n"] == 40 * 7 and a["test"]["false_alarm"]["n"] == 100
    e2, ev2 = e.copy(), ev.copy()
    e2[fold == 4], ev2[part == "test"] = np.nan, np.nan
    d = D.measure(e2, ev2, x, True, False)
    assert "test" not in d and d["rule"] == a["rule"] and d["dev"] == a["dev"] and d["real_groups"]["groups"] == 1
    lock = {**a["rule"], "cos": a["rule"]["cos"] + 5e-5}
    assert D.measure(e, ev, x, True, False, True, lock)["rule"] == lock
    with pytest.raises(ValueError):
        D.measure(e, ev, x, True, False, True, {**lock, "cos": lock["cos"] - 0.01})

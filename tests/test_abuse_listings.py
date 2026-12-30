"""실험 2a와 3b 계산 시험(합성 자료)."""
import numpy as np
import pandas as pd
import pytest

from src.phase2 import abuse as A
from src.phase2 import abuse2 as A2
from src.phase2 import listings as L


def test_threshold_is_lowest_within_false_alarm_limit():
    good = np.random.default_rng(1).permutation(100.0 * np.arange(100))
    for limit, blocked in ((0, 0), (0.02, 2), (0.029, 2), (0.05, 5)):
        c = A.pick_threshold(good, limit)
        assert (good >= c).sum() == blocked and (good >= np.nextafter(c, -np.inf)).sum() == blocked + 1
    assert (np.ones(100) >= A.pick_threshold(np.ones(100), 0.02)).sum() == 0  # 동점은 나누지 않고 모두 통과시킨다


def test_abuse_split_is_disjoint_and_test_never_moves_threshold():
    r = np.random.default_rng(0)
    cats = [*A.MAIN, "other_animal"]
    t = pd.DataFrame([(f"{s}{c}{i}", s, c) for s, n in (("validation", 40), ("test", 20)) for c in cats for i in range(n)], columns=["id", "split", "category"])
    p = A.parts(t)
    assert set(p[t["split"] == "test"]) == {"test"} and (pd.Series(p[t["category"] == "toy"]).value_counts()[["fit", "test", "dev"]] == [30, 20, 10]).all()
    fold, human = np.arange(500) % 5, (np.arange(500) // 5) % 2
    bad, good = r.normal(1, 0.5, (len(t), 8)), r.normal(-1, 0.5, (500, 8))
    a = A.run(t, bad, fold, human, good, True)
    for v in (0, np.nan):  # 기본 실행: 시험 행을 정규화하면 0/0, 점수를 계산하면 NaN 때문에 오류가 난다
        hid_b, hid_g = bad.copy(), good.copy()
        hid_b[p == "test"], hid_g[fold == 4] = v, v
        with np.errstate(invalid="raise"):
            d = A.run(t, hid_b, fold, human, hid_g)
        assert "test" not in d and d["dev"] == a["dev"] and d["threshold"] == a["threshold"]
    assert a["test"]["recall"]["rate"] > 0.95 and a["test"]["false_alarm"]["rate"] <= 0.1 and a["test"]["recall"]["n"] == 120
    pets, kind = np.vstack([good[:30], bad[:10]]), np.array(["cat"] * 30 + ["dog"] * 10)
    q = A.run(t, bad, fold, human, good, False, pets, kind)  # 대조군은 학습과 문턱을 바꾸지 않는다
    assert {k: q[k] for k in ("threshold", "dev", "n_fit")} == {k: a[k] for k in ("threshold", "dev", "n_fit")}
    s = q["same_source_false_alarm"]
    assert s["dog"]["rate"] >= 0.9 and s["cat"]["rate"] <= 0.1 and s["all"]["blocked"] == s["dog"]["blocked"] + s["cat"]["blocked"]
    bad2, good2 = bad.copy(), good.copy()
    bad2[p == "test"], good2[fold == 4] = -1, 1
    b = A.run(t, bad2, fold, human, good2, True)
    assert b["threshold"] == a["threshold"] and b["dev"] == a["dev"] and b["test"]["recall"]["rate"] == 0


def test_weights_balance_classes_and_sources():
    w = A2.weights(100, 400, 50)
    assert w.sum() == pytest.approx(550) and w[:100].sum() == pytest.approx(275) and w[100:500].sum() == pytest.approx(137.5) and w[500:].sum() == pytest.approx(137.5)


def test_second_design_passes_same_source_pets_and_hides_test_rows():
    """좌표 0은 출처, 좌표 1은 반려동물 여부. 1판은 출처로도 가르지만 2판은 같은 출처의 개·고양이를 통과시켜야 한다."""
    r = np.random.default_rng(0)
    make = lambda n, source, pet: r.normal(0, 0.3, (n, 6)) + np.array([source, pet, 0, 0, 0, 3])
    bad = pd.DataFrame([(s, c) for s, n in (("validation", 40), ("test", 20)) for c in [*A.MAIN, "other_animal"] for _ in range(n)], columns=["split", "category"])
    pets = pd.DataFrame([(c, q) for q, n in (("fit", 60), ("dev", 60), ("test", 60)) for c in ("dog", "cat") for _ in range(n)], columns=["category", "role"])
    fold, human = np.arange(1000) % 5, np.arange(1000) // 5 % 2
    e_bad, e_paw, e_pet, e_ctl, kind = make(len(bad), 2, -2), make(1000, -2, 2), make(len(pets), 2, 2), make(60, 2, 2), np.repeat(["cat", "dog"], 30)
    first = A.run(bad.assign(id=range(len(bad))), e_bad, fold, human, e_paw, False, e_ctl, kind)["same_source_false_alarm"]["all"]["rate"]
    a = A2.run(bad, e_bad, fold, human, e_paw, pets, e_pet, e_ctl, kind, True)
    assert first > 0.2 and a["control_false_alarm"]["all"]["rate"] <= 0.1
    assert a["test"]["recall"]["rate"] > 0.95 and a["test"]["recall"]["n"] == 120 and a["test"]["false_alarm_openimages"]["all"]["n"] == 120
    assert a["dev"]["false_alarm_petfinder"]["rate"] <= 0.02 and a["dev"]["false_alarm_openimages"]["all"]["rate"] <= 0.02
    assert a["threshold"] == max(a["threshold_petfinder_openimages"])
    for v in (0, np.nan):  # 시험 행이 하나라도 계산에 들어가면 오류가 난다
        x, y, z = e_bad.copy(), e_paw.copy(), e_pet.copy()
        x[bad["split"] == "test"], y[fold == 4], z[pets["role"] == "test"] = v, v, v
        with np.errstate(invalid="raise"):
            d = A2.run(bad, x, fold, human, y, pets, z, e_ctl, kind)
        assert "test" not in d and all(d[k] == a[k] for k in d)


def test_per_listing_by_hand():
    s = pd.Series([3.0, 5, 1, 7, 2, 2], index=["a-1", "a-2", "a-10", "b-1", "c-2", "c-1"])
    t = L.per_listing(s)
    assert t.loc["a", ["n", "cover", "max", "mean", "cover_first"]].tolist() == [3, 3, 5, 3, 0]
    assert t.loc["b", "cover_first"] == 1 and t.loc["c", "cover_first"] == 0.5
    r = L.cover_report(t, pd.Series(["r1", "r2", "r3"], index=["a", "b", "c"]))["all"]
    assert (r["listings"], r["cover_first"], r["gap_mean"]) == (2, 0.25, 1) and r["random_first"] == pytest.approx(5 / 12)


def test_test_split_needs_lock_and_runs_once(tmp_path):
    lock, out = tmp_path / "dev.json", tmp_path / "test.json"
    lock.write_text('{"models": {"m": {"threshold": 1}}}')
    assert A2.locked_models(False, None, out) == {} and A2.locked_models(True, lock, out)["m"]["threshold"] == 1
    for args in ((True, None), (False, lock)):
        with pytest.raises(ValueError):
            A2.locked_models(*args, out)
    out.write_text("{}")
    with pytest.raises(FileExistsError):
        A2.locked_models(True, lock, out)
    assert A2.one_model({"model_sha256": "a"}, {"model_sha256": "a"}) == "a" and A2.one_model({}, {}) is None
    with pytest.raises(ValueError):
        A2.one_model({"model_sha256": "a"}, {})

"""공개된 열 구조를 본뜬 소형 합성 표로 분할, 지표, 기준선을 시험한다(대회 데이터 없음)."""
import numpy as np
import pandas as pd
import pytest
from PIL import Image

from src.validation import baselines as B
from src.validation import groups as G
from src.validation import metrics as M
from src.validation import splits as S


@pytest.fixture(autouse=True)
def one_thread(monkeypatch):
    """작은 합성 자료에 4스레드를 쓰면 PC가 바쁠 때 스레드끼리 기다리느라 수백 배 느려진다."""
    monkeypatch.setitem(B.LGB, "num_threads", 1)


@pytest.fixture(scope="module")
def adoption():
    r = np.random.default_rng(0)
    n = 900
    resc = r.choice(120, n, p=(lambda w: w / w.sum())(1 / np.arange(1, 121)))
    d = pd.DataFrame({c: r.integers(1, 4, n) for c in B.ADOPT_CAT})
    d["Age"], d["Quantity"], d["Fee"] = r.integers(0, 120, n), 1, r.integers(0, 100, n)
    d["VideoAmt"], d["PhotoAmt"] = 0, r.integers(0, 10, n).astype(float)
    d["Name"] = np.where(r.random(n) < 0.2, None, "이름")
    d["Description"] = np.where(r.random(n) < 0.1, None, "short text")
    d["RescuerID"] = [f"r{x:03d}" for x in resc]
    d["PetID"] = [f"p{x:04d}" for x in r.permutation(n)]
    d["AdoptionSpeed"] = np.clip(d["Age"] // 30 + r.integers(0, 2, n), 0, 4)
    return d


@pytest.fixture(scope="module")
def paw():
    r = np.random.default_rng(1)
    d = pd.DataFrame({c: r.integers(0, 2, 400) for c in B.PAW_FLAGS})
    d.insert(0, "Id", [f"{x:032x}" for x in r.permutation(400)])
    d["Pawpularity"] = (30 + 20 * d["Eyes"] + r.normal(0, 5, 400)).clip(1, 100).astype(int)
    return d


def test_split_keeps_groups_whole_and_sizes(adoption):
    f = S.group_split(adoption["RescuerID"])
    assert pd.Series(f).groupby(adoption["RescuerID"].to_numpy()).nunique().max() == 1
    assert set(f) == {-1, 0, 1, 2, 3, 4}
    assert (f == -1).mean() == pytest.approx(0.15, abs=0.01)


def test_split_is_deterministic(adoption):
    a, b = (S.group_split(adoption["RescuerID"]) for _ in range(2))
    assert (a == b).all()
    assert (a != S.group_split(adoption["RescuerID"], seed=1)).any()


def test_split_rejects_missing_group():
    with pytest.raises(ValueError):
        S.group_split(["a", None, "b"])


def test_split_file_roundtrip_and_no_overwrite(adoption, tmp_path):
    f, p = S.group_split(adoption["RescuerID"]), tmp_path / "s.csv"
    S.save(adoption["PetID"], f, p)
    assert list(pd.read_csv(p).columns) == ["id", "fold"]
    shuffled = adoption.sample(frac=1, random_state=0)
    assert (S.load(p, shuffled["PetID"]) == f[shuffled.index]).all()
    with pytest.raises(FileExistsError):
        S.save(adoption["PetID"], f, p)
    with pytest.raises(ValueError):
        S.load(p, adoption["PetID"][:-1])


def _photo(seed):
    a = np.random.default_rng(seed).integers(0, 255, (6, 6, 3), dtype=np.uint8)
    return Image.fromarray(a).resize((400, 300), Image.BICUBIC)


def test_phash_survives_resize_and_separates():
    a, b = _photo(1), _photo(2)
    h = np.array([G.phash(a), G.phash(a.resize((200, 150))), G.phash(b)], np.uint64)
    i, j, d = G.hamming_pairs(h, 64)
    dist = dict(zip(zip(i, j), d))
    assert dist[0, 1] <= 4 and dist[0, 2] >= 16 and dist[1, 2] >= 16


def test_pairs_match_bruteforce():
    r = np.random.default_rng(3)
    h, e = r.integers(0, 2**63, 60, dtype=np.uint64), r.normal(size=(60, 8))
    i, j, d = G.hamming_pairs(h, 28, chunk=7)
    want = {(a, b): bin(int(h[a]) ^ int(h[b])).count("1") for a in range(60) for b in range(a + 1, 60)}
    assert dict(zip(zip(i.tolist(), j.tolist()), d.tolist())) == {k: v for k, v in want.items() if v <= 28}
    i, j, c = G.cosine_pairs(e, 0.5, chunk=7)
    n = e / np.linalg.norm(e, axis=1, keepdims=True)
    assert set(zip(i.tolist(), j.tolist())) == {(a, b) for a in range(60) for b in range(a + 1, 60) if n[a] @ n[b] >= 0.5}


def test_groups_chain_and_either_signal():
    assert G.connected_groups(6, [(1, 2), (2, 4), (3, 5)]).tolist() == [0, 1, 1, 3, 1, 3]
    h = np.array([0, 1, 2**40 - 1, 2**63], np.uint64)  # 0-1은 해시로, 1-3은 임베딩으로 이어진다
    e = np.array([[1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 1, 0.01]])
    assert G.duplicate_groups(h, e, max_hash_dist=1, min_cos=0.99).tolist() == [0, 0, 2, 0]
    with pytest.raises(TypeError):
        G.duplicate_groups(h, e)  # 임계값 기본값 없음


def test_noise_floor_matches_pair_formula_and_known_noise():
    r = np.random.default_rng(4)
    truth, g = np.repeat(r.normal(40, 20, 3000), 2), np.repeat(np.arange(3000), 2)
    s = truth + r.normal(0, 7, 6000)
    out = M.noise_floor(s, g, boot=200)
    d = s[::2] - s[1::2]
    assert out["sd"] == pytest.approx(np.sqrt((d**2).mean() / 2)) and out["sd"] == pytest.approx(7, abs=0.3)
    assert out["ci95"][0] < out["sd"] < out["ci95"][1]


def test_top_hit_rate():
    y = np.array([4] * 5 + [0] * 45)
    out = M.top_hit_rate(y, risk=y)
    assert out == {"k": 5, "hit": 1.0, "base": 0.1, "lift": 10.0}


def test_out_of_fold_hides_labels_and_rejects_holdout(paw):
    def spy(tr, va):
        assert "Pawpularity" not in va and not set(tr["Id"]) & set(va["Id"])
        return np.zeros(len(va))
    f = S.group_split(paw["Id"])
    with pytest.raises(ValueError):
        B.out_of_fold(paw, f, spy)
    d, k = B.dev_only(paw, f)
    assert len(d) == (f != -1).sum() and np.isfinite(B.out_of_fold(d, k, spy)).all()


def test_pawpularity_runner(paw):
    emb = pd.DataFrame(np.random.default_rng(5).normal(size=(400, 4))).add_prefix("emb:toy:")
    emb["emb:toy:0"] += paw["Pawpularity"]
    out = B.run_pawpularity(pd.concat([paw.assign(group=np.arange(400)), emb], axis=1), S.group_split(paw["Id"]))
    for s in ("photo_group", "random_split"):
        assert out["toy_ridge"][s]["rmse_oof"] < out["lgbm_flags12"][s]["rmse_oof"] < out["mean"][s]["rmse_oof"]
        assert sum(out["mean"][s]["n_folds"]) == out["n_dev"]
    o = {m: out[m]["order"]["diff20"]["mean"] for m in ("mean", "lgbm_flags12", "toy_ridge")}
    assert o["mean"] == 0.5 < o["lgbm_flags12"] < o["toy_ridge"] and out["mean"]["order"]["spearman"]["mean"] is None


def _noisy_embedding(n=300, dim=60):
    r = np.random.default_rng(8)
    d = pd.DataFrame(r.normal(size=(n, dim)).astype(np.float32)).add_prefix("emb:toy:")
    d["Pawpularity"] = 40 + 4 * d["emb:toy:0"] + r.normal(0, 15, n)
    d["group"] = r.integers(0, 120, n)
    return d, S.group_split(d["group"], holdout=0.0)


def test_ridge_path_matches_sklearn():
    from sklearn.linear_model import Ridge
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import StandardScaler
    d, _ = _noisy_embedding()
    x, y = d.filter(like="emb:").to_numpy(np.float64).copy(), d["Pawpularity"].to_numpy()
    x[:, 1] = 3.0  # 값이 하나뿐인 특징
    got = B.ridge_path(x[:200], y[:200], x[200:])
    for i, a in enumerate(B.RIDGE_ALPHAS):
        assert np.allclose(got[:, i], make_pipeline(StandardScaler(), Ridge(a)).fit(x[:200], y[:200]).predict(x[200:]))


def test_alpha_candidates_and_tie_rule():
    assert np.allclose(np.log10(B.RIDGE_ALPHAS), [0, .5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6])
    c = np.full(13, 9.0)
    c[[2, 7]] = 5.0
    assert B.pick_alpha(c) == B.RIDGE_ALPHAS[7]


def test_inner_folds_keep_photo_groups_whole():
    d, fold = _noisy_embedding()
    tr = d[fold != 0]
    k = B.inner_folds(tr, grouped=True)
    assert set(k) == {0, 1, 2, 3} and pd.Series(k).groupby(tr["group"].to_numpy()).nunique().max() == 1


@pytest.mark.parametrize("grouped", [True, False])
def test_alpha_choice_ignores_outer_validation_labels(grouped):
    d, fold = _noisy_embedding()
    base, changed = [], []
    B.out_of_fold(d, fold, B.paw_embedding_ridge_cv("toy", grouped, base))
    q = d.copy()
    q.loc[fold == 2, "Pawpularity"] = np.random.default_rng(9).normal(0, 1000, (fold == 2).sum())
    B.out_of_fold(q, fold, B.paw_embedding_ridge_cv("toy", grouped, changed))
    assert base[2] == changed[2]                                             # 겹 2가 검증일 때는 그 정답이 영향을 주지 않는다
    others = [(base[k], changed[k]) for k in (0, 1, 3, 4)]                   # 겹 2가 학습일 때는 영향을 준다(시험이 둔하지 않다)
    assert all(a["inner_rmse"] != b["inner_rmse"] for a, b in others) and any(a["alpha"] != b["alpha"] for a, b in others)


def test_order_accuracy_by_hand_and_bruteforce():
    # 20점 이상 차이 나는 쌍: (10,30) 맞음, (10,60) 틀림, (10,65) 같음, (30,60) 틀림, (30,65) 틀림 -> 1.5 / 5
    y, p = [30, 10, 65, 60, 15], [9, 5, 5, 4, 7]
    # 15와 다른 사진: (15,60) 틀림, (15,65) 틀림 -> 합계 1.5 / 7. (15,30)은 15점 차이라 빠진다
    out = M.order_accuracy(y, p, 20)
    assert out["pairs"] == 7 and out["acc"] == pytest.approx(1.5 / 7)
    r = np.random.default_rng(7)
    y, p = r.integers(1, 101, 200), r.integers(0, 30, 200)
    for d in (10, 20, 30):
        s = [0.5 if p[i] == p[j] else float((p[i] > p[j]) == (y[i] > y[j])) for i in range(200) for j in range(i) if abs(y[i] - y[j]) >= d]
        assert M.order_accuracy(y, p, d) == {"pairs": len(s), "acc": pytest.approx(np.mean(s))}


def test_photo_groups_never_split_across_folds_or_holdout():
    r = np.random.default_rng(6)
    h, e = r.integers(0, 2**63, 500, dtype=np.uint64), r.normal(size=(500, 32))
    h[1:20] = h[0]                                    # 해시로 이어진 20장
    e[100:140] = e[100] + r.normal(0, 0.05, (40, 32))  # 임베딩으로 이어진 40장
    h[139] = h[200]                                   # 두 신호로 이어지는 사슬
    g = G.duplicate_groups(h, e, max_hash_dist=6, min_cos=0.86)
    assert np.bincount(g).max() == 41 and len(set(g[:20])) == 1 and g[200] == g[100]
    for seed in range(20):
        assert pd.Series(S.group_split(g, seed=seed)).groupby(g).nunique().max() == 1


def test_holdout_labels_do_not_change_results(paw):
    f = S.group_split(paw["Id"])
    q = paw.copy()
    q.loc[f == -1, "Pawpularity"] = 1
    assert B.run_pawpularity(paw, f) == B.run_pawpularity(q, f)


def test_adoption_runner(adoption):
    p = B.adoption_rule(adoption[:600], adoption[600:].drop(columns="AdoptionSpeed"))
    assert np.allclose(p.sum(1), 1)
    out = B.run_adoption(adoption, S.group_split(adoption["RescuerID"]))
    for m in ("rule_breed_age", "lgbm_table"):
        assert out[m]["rescuer_group"]["mean"]["qwk"] > 0.5
        assert out[m]["rescuer_group"]["mean"]["lift"] > 1


def test_pair_noise_matches_formula_and_resamples_components():
    from src.validation.noise import pair_noise
    score = np.array([10, 14, 50, 50, 30, 36, 33])
    p = pd.DataFrame({"i": [0, 2, 4, 4], "j": [1, 3, 5, 6]})  # 4-5와 4-6은 한 연결 요소
    out = pair_noise(p, score, boot=500)
    assert out["floor"] == pytest.approx(np.sqrt((16 + 0 + 36 + 9) / 4 / 2)) and out["components"] == 3 and out["pairs"] == 4

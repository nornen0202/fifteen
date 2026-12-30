"""앱이 읽는 모델 파일이 잠근 값과 같은지 본다. 산출물 폴더가 없는 PC에서는 파일 시험을 건너뛴다."""
import json

import numpy as np
import pytest

from src import app_export as X
from src.clean_model import clean, same
from src.paths import ARTIFACTS as OUT

LOCK = json.loads(X.LOCK.read_text(encoding="utf-8"))
needs_files = pytest.mark.skipif(not (OUT / "app/model").exists(), reason="산출물 폴더가 없다")


PROTOCOL = X.ROOT / "docs/PROTOCOL-phase2.md"


@pytest.mark.skipif(not PROTOCOL.exists(), reason="내부 기록이라 공개용 사본에는 없다")
def test_lock_matches_protocol():
    text = PROTOCOL.read_text(encoding="utf-8")
    model = LOCK["files"]["model.onnx"]
    assert model["derived_from"] == X.MODEL_SHA and X.MODEL_SHA in text and model["sha256"] in text
    assert LOCK["score"]["head_npz_sha256"] == X.HEAD_SHA and X.HEAD_SHA in text


def test_thresholds_match_locked_results():
    raw = lambda n: json.loads((X.ROOT / "results/raw" / n).read_text(encoding="utf-8"))["models"]
    assert LOCK["not_pet"]["threshold"] == raw("phase2_abuse2_d1_test.json")["v4_d1_pool"]["threshold"]
    assert LOCK["duplicate"]["cos"] == raw("phase2_dup_d1_test.json")["v4_d1_pool+phash"]["rule"]["cos"]


ORIGINAL = OUT / "app/model-original/model.onnx"


@pytest.mark.skipif(not ORIGINAL.exists(), reason="원본은 이 PC의 산출물 폴더에만 있다")
def test_served_model_is_the_tested_one_without_notes():
    a = ORIGINAL.read_bytes()
    assert X.sha256(ORIGINAL) == X.MODEL_SHA and clean(a) == X.app_model().read_bytes()
    same(a, clean(a), 4)


@needs_files
def test_served_files_match_lock():
    for name, want in LOCK["files"].items():
        p = OUT / "app/model" / name
        assert (X.sha256(p), p.stat().st_size) == (want["sha256"], want["bytes"])


@pytest.mark.skipif(not (OUT / "heads/v4_d1_pool_h1.npz").exists(), reason="회귀 원본이 없다. 공개용 사본에는 접어 넣은 heads.bin만 있다")
def test_folded_regression_equals_locked_head():
    h = np.load(OUT / "heads/v4_d1_pool_h1.npz")
    w = np.fromfile(OUT / "app/model/heads.bin", "<f4")[: LOCK["dim"]]
    x = np.random.default_rng(0).normal(h["mean"], h["scale"], (50, LOCK["dim"]))
    want = (x - h["mean"]) / h["scale"] @ h["coef"] + float(h["intercept"])
    assert np.abs(x @ w + LOCK["score"]["bias"] - want).max() < 1e-3

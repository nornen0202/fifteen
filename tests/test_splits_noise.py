"""분할 파일 검증과, 잡음 통계에 최종 시험용 사진이 들어가지 않는지 본다(합성 자료)."""
import json
import pathlib
import sys

import numpy as np
import pandas as pd
import pytest

from src.phase2 import evaluate
from src.validation import noise, splits

ROOT = pathlib.Path(__file__).resolve().parents[1]
IDS = list("abcdefghij")
FOLD = np.array([0, 0, 1, 1, 2, 3, 4, 4, -1, -1])


def test_noise_ignores_holdout(tmp_path, monkeypatch):
    splits.save(IDS, FOLD, tmp_path / "s.csv")
    h = np.array([0, 0, 255, 65535, 0xFFF << 50, 0xFF << 44, 0xF0F0 << 20, 0xFFFF << 30, 0xFFFFFFFF << 32, 0xFFFFFFFF << 32], np.uint64)
    np.savez(tmp_path / "f.npz", ids=IDS, hashes=h, emb=np.eye(9)[[0, 1, 2, 2, 3, 4, 5, 6, 7, 8]])
    monkeypatch.setattr(sys, "argv", ["noise", "--train-csv", str(tmp_path / "y.csv"), "--features", str(tmp_path / "f.npz"), "--split", str(tmp_path / "s.csv"), "--hash", "6", "--aux-cos", "0.95", "--out", str(tmp_path / "o.json")])

    def calc(last):
        pd.DataFrame({"Id": IDS, "Pawpularity": [1, 11, 21, 30, 40, 50, 60, 70, 1, last]}).to_csv(tmp_path / "y.csv", index=False)
        noise.main()
        return json.loads((tmp_path / "o.json").read_text(encoding="utf-8"))
    a = calc(2)
    assert a == calc(99) and a["n_dev"] == 8 and a["main"]["pairs"] == 1


@pytest.mark.parametrize("fold,why", [([0, 1, 2, 3, 4, -1, -2], "잘못된 겹"), ([0, 1, 2, 3, 4, -1, 5], "잘못된 겹"), ([0, 1, 2, 3, 4, -1, 0.5], "잘못된 겹"), ([0, 1, 2, 3, 4, -1, np.nan], "빈 값"), ([0, 1, 2, 3, 3, -1, 0], "빈 겹"), ([0, 1, 2, 3, 4, 4, 0], "빈 겹")])
def test_bad_split_file_stops(tmp_path, fold, why):
    splits.save(IDS[:7], np.array(fold), tmp_path / "s.csv")
    with pytest.raises(ValueError, match=why):
        splits.load(tmp_path / "s.csv", IDS[:7])


def test_phase2_evaluation_rejects_split_groups(tmp_path, monkeypatch):
    splits.save(IDS, FOLD, tmp_path / "s.csv")
    pd.DataFrame({"id": IDS, "group": [0, 0, 1, 1, 2, 3, 4, 5, 5, 6]}).to_csv(tmp_path / "g.csv", index=False)  # 5번 묶음이 겹 4와 시험에 걸친다
    pd.DataFrame({"Id": IDS, "Pawpularity": range(10)}).to_csv(tmp_path / "y.csv", index=False)
    monkeypatch.setattr(sys, "argv", ["e", "--train-csv", str(tmp_path / "y.csv"), "--split", str(tmp_path / "s.csv"), "--groups-csv", str(tmp_path / "g.csv"), "--out", "x", "--oof", "x", "a=none.npz"])
    with pytest.raises(ValueError, match="분할과 맞지 않는다"):
        evaluate.main()


@pytest.mark.parametrize("name", ["adoption", "pawpularity"])
def test_committed_splits_pass(name):
    if not (ROOT / f"splits/{name}.csv").exists():
        pytest.skip("대회 사진 번호가 든 분할은 공개 사본에 없다")
    ids = pd.read_csv(ROOT / f"splits/{name}.csv")["id"]
    assert set(splits.load(ROOT / f"splits/{name}.csv", ids)) == {-1, 0, 1, 2, 3, 4}

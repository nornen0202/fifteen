"""번호 없는 분할(splits/folds.json): 번호가 든 분할과 모든 행에서 같고, 다른 자료에는 붙지 않는다."""
import json
import re

import pandas as pd
import pytest

from src.paths import ARTIFACTS, DATA
from src.public_records import redact
from src.validation import folds as F

SAVED = json.loads(F.FILE.read_text(encoding="utf-8"))
CSV = {"pawpularity": "petfinder-pawpularity-score/train.csv", "adoption": "petfinder-adoption-prediction/train/train.csv"}


def test_round_trip_any_order_and_groups():
    ids, fold, group = ["c", "a", "d", "b"], [1, -1, 1, 0], ["c", "a", "c", "b"]
    s = F.encode(ids, fold, group)
    assert (s["rows"], s["fold"], s["group"]) == (4, [-1, 0, 1, 1], [0, 1, 2, 2])
    d = F.decode(s, ["d", "b", "a", "c"]).set_index("id").loc[ids]
    assert d["fold"].tolist() == fold and d["group"].tolist() == group


@pytest.mark.parametrize("ids", [["a", "b"], ["a", "b", "x"], ["a", "b", "c", "d"], ["a", "b", "b"]])
def test_other_rows_are_refused(ids):
    with pytest.raises(ValueError, match="다르다"):
        F.decode(F.encode(["a", "b", "c"], [0, 1, 2]), ids)


def test_file_holds_no_ids():
    text = F.FILE.read_text(encoding="utf-8")
    assert set(SAVED) == set(F.ID) and all(set(v) <= {"rows", "ids_sha256", "fold", "group"} for v in SAVED.values())
    assert re.findall(r"[0-9a-f]{9,}", text.replace(SAVED["pawpularity"]["ids_sha256"], "").replace(SAVED["adoption"]["ids_sha256"], "")) == []
    assert all(len(v["fold"]) == v["rows"] and set(v["fold"]) == {-1, 0, 1, 2, 3, 4} for v in SAVED.values())


@pytest.mark.parametrize("name", list(F.ID))
def test_same_as_the_split_with_ids_on_every_row(name):
    p, raw = F.ROOT / f"splits/{name}.csv", DATA / "competition/raw" / CSV[name]
    if not p.exists():
        pytest.skip("대회 번호가 든 분할은 공개 사본에 없다")
    want = pd.read_csv(p)
    got = F.decode(SAVED[name], pd.read_csv(raw)[F.ID[name]] if raw.exists() else want["id"].sample(frac=1, random_state=0))
    assert len(got) == len(want) and (got.set_index("id")["fold"].loc[want["id"]].to_numpy() == want["fold"].to_numpy()).all()
    groups = ARTIFACTS / "dup-calibration/groups.csv"
    if name == "pawpularity" and groups.exists():
        g = pd.read_csv(groups).set_index("id")["group"]
        assert (got.set_index("id")["group"].loc[g.index].to_numpy() == g.to_numpy()).all()


def test_redact_keeps_the_numbers():
    fake = "0123456789abcdef" * 2
    a = json.loads(redact("phase3_trim_parity.json", json.dumps({"bad": {fake + "-shot": [1, 0.97]}, "files": 400}).encode()))
    assert list(a["bad"].values()) == [[1, 0.97]] and a["files"] == 400 and fake not in json.dumps(a)
    b = json.loads(redact("phase3_parity.json", json.dumps({"worst": [fake], "cos_min": 0.99}).encode()))
    assert b["cos_min"] == 0.99 and fake not in json.dumps(b)
    assert json.loads(redact("phase2_h1_final.json", json.dumps({"seed": 1, "approved": "x", "rmse": 2.5}, indent=1).encode())) == {"seed": 1, "rmse": 2.5}
    raw = F.ROOT / "results/raw/phase2_abuse2_d1_test.json"
    assert redact(raw.name, raw.read_bytes()) == raw.read_bytes()

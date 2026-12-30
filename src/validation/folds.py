"""분할을 대회 번호 없이 담는다: 번호를 정렬한 순서의 겹 번호 배열(splits/folds.json). 대회 자료를 가진 사람만 번호와 다시 이을 수 있다.

  rows        행 수
  ids_sha256  정렬한 번호를 줄바꿈으로 이은 글의 SHA-256. 다르면 잇지 않고 멈춘다
  fold        겹 번호. -1은 최종 시험
  group       (Pawpularity) 닮은 사진 묶음. 묶음에서 맨 앞 사진의 자리

사용:
  python -m src.validation.folds write --groups-csv <groups.csv>        splits/*.csv → splits/folds.json (번호가 든 파일을 가진 저장소에서만)
  python -m src.validation.folds restore pawpularity --train-csv <train.csv> --out splits/pawpularity.csv [--groups-out <groups.csv>]
  python -m src.validation.folds restore adoption --train-csv <train.csv> --out splits/adoption.csv
"""
import argparse
import hashlib
import json
import pathlib

import numpy as np
import pandas as pd

from .splits import save

ROOT = pathlib.Path(__file__).resolve().parents[2]
FILE = ROOT / "splits/folds.json"
ID = {"pawpularity": "Id", "adoption": "PetID"}


def encode(ids, fold, group=None) -> dict:
    """group은 묶음을 대표하는 사진의 번호다(groups.py가 쓰는 모양)."""
    d = pd.DataFrame({"id": list(ids), "fold": np.asarray(fold, int)})
    if group is not None:
        d["group"] = list(group)
    d = d.sort_values("id")
    order = d["id"].tolist()
    if len(set(order)) != len(order):
        raise ValueError("번호가 겹친다")
    out = {"rows": len(d), "ids_sha256": hashlib.sha256("\n".join(order).encode()).hexdigest(), "fold": d["fold"].tolist()}
    if group is not None:
        out["group"] = d["group"].map({v: k for k, v in enumerate(order)}).astype(int).tolist()
    return out


def decode(saved: dict, ids) -> pd.DataFrame:
    """번호 순서의 표(id, fold[, group]). 행 수나 번호가 하나라도 다르면 멈춘다."""
    order = sorted(ids)
    if len(order) != saved["rows"] or hashlib.sha256("\n".join(order).encode()).hexdigest() != saved["ids_sha256"]:
        raise ValueError("이 자료의 번호가 분할을 만들 때와 다르다")
    d = pd.DataFrame({"id": order, "fold": saved["fold"]})
    return d.assign(group=np.array(order, object)[saved["group"]]) if "group" in saved else d


def main() -> None:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("write")
    p.add_argument("--groups-csv", required=True)
    p = sub.add_parser("restore")
    p.add_argument("task", choices=list(ID))
    p.add_argument("--train-csv", required=True)
    p.add_argument("--out", required=True, type=pathlib.Path)
    p.add_argument("--groups-out", type=pathlib.Path)
    a = ap.parse_args()
    if a.cmd == "write":
        t, g = {k: pd.read_csv(ROOT / f"splits/{k}.csv") for k in ID}, pd.read_csv(a.groups_csv).set_index("id")["group"]
        out = {"pawpularity": encode(t["pawpularity"]["id"], t["pawpularity"]["fold"], g.loc[t["pawpularity"]["id"]]), "adoption": encode(t["adoption"]["id"], t["adoption"]["fold"])}
        FILE.write_text("{\n" + ",\n".join(f' "{k}": {json.dumps(v)}' for k, v in out.items()) + "\n}\n", encoding="utf-8", newline="\n")
        print({k: v["rows"] for k, v in out.items()}, FILE.stat().st_size)
        return
    d = decode(json.loads(FILE.read_text(encoding="utf-8"))[a.task], pd.read_csv(a.train_csv)[ID[a.task]])
    save(d["id"], d["fold"].to_numpy(), a.out)
    if a.groups_out:
        if a.groups_out.exists():
            raise FileExistsError(a.groups_out)
        d[["id", "group"]].to_csv(a.groups_out, index=False, lineterminator="\n")
    print(a.task, len(d), "행")


if __name__ == "__main__":
    main()

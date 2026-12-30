"""docs/PROTOCOL.md의 분할: 묶음 단위로 최종 시험용 15%를 먼저 떼고, 나머지를 묶음 단위 5겹으로 나눈다.

저장 형식은 CSV 두 열(id, fold)이다. fold가 -1이면 최종 시험용이다.

사용:
  python -m src.validation.splits adoption --train-csv <train.csv> --out splits/adoption.csv
  python -m src.validation.splits pawpularity --train-csv <train.csv> --groups-csv <id,group> --out splits/pawpularity.csv
"""
import argparse
import pathlib

import numpy as np
import pandas as pd
from sklearn.model_selection import GroupKFold

SEED, FOLDS, HOLDOUT, TEST = 2027, 5, 0.15, -1


def group_split(groups, *, seed: int = SEED, folds: int = FOLDS, holdout: float = HOLDOUT) -> np.ndarray:
    """행마다 겹 번호를 준다. 묶음은 쪼개지지 않는다."""
    codes, uniq = pd.factorize(pd.Series(groups), sort=True)
    if (codes < 0).any():
        raise ValueError("묶음 값이 빈 행이 있다")
    sizes = np.bincount(codes)
    target, total, held = round(len(codes) * holdout), 0, np.zeros(len(uniq), bool)
    for g in np.random.default_rng(seed).permutation(len(uniq)):
        if total + sizes[g] <= target:
            held[g] = True
            total += sizes[g]
    fold = np.full(len(codes), TEST)
    dev = np.flatnonzero(~held[codes])
    cv = GroupKFold(n_splits=folds, shuffle=True, random_state=seed)
    for k, (_, va) in enumerate(cv.split(dev, groups=codes[dev])):
        fold[dev[va]] = k
    if pd.Series(fold).groupby(codes).nunique().max() != 1:
        raise AssertionError("묶음이 쪼개졌다")
    return fold


def save(ids, fold: np.ndarray, out: pathlib.Path) -> None:
    """한 번 만든 분할은 덮어쓰지 않는다."""
    if out.exists():
        raise FileExistsError(f"{out}: 분할은 한 번 만든 뒤 바꾸지 않는다")
    out.parent.mkdir(parents=True, exist_ok=True)
    pd.DataFrame({"id": ids, "fold": fold}).sort_values("id").to_csv(out, index=False, lineterminator="\n")


def load(path, ids) -> np.ndarray:
    """분할 파일을 표의 행 순서에 맞춰 읽는다. ID가 하나라도 다르면 멈춘다."""
    s = pd.read_csv(path).set_index("id")["fold"]
    ids = pd.Index(ids)
    if not s.index.is_unique or not ids.is_unique or set(s.index) != set(ids):
        raise ValueError("분할 파일과 표의 ID가 다르다")
    want = {TEST, *range(FOLDS)}
    if s.isna().any() or not set(s) <= want:
        raise ValueError("분할 파일에 빈 값이나 잘못된 겹 번호가 있다")
    if set(s) != want:
        raise ValueError(f"분할 파일에 빈 겹이 있다: {sorted(want - set(s))}")
    return s.loc[ids].to_numpy(int)


def check_groups(fold: np.ndarray, group) -> None:
    """한 묶음이 두 겹(또는 시험과 개발)에 걸치거나 묶음 값이 비어 있으면 멈춘다."""
    g = pd.Series(np.asarray(group))
    if g.isna().any():
        raise ValueError("묶음 값이 빈 행이 있다")
    if pd.Series(np.asarray(fold)).groupby(g).nunique().max() != 1:
        raise ValueError("묶음 파일이 분할과 맞지 않는다")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("task", choices=["adoption", "pawpularity"])
    ap.add_argument("--train-csv", required=True)
    ap.add_argument("--groups-csv")
    ap.add_argument("--out", required=True, type=pathlib.Path)
    a = ap.parse_args()
    df = pd.read_csv(a.train_csv)
    if a.task == "adoption":
        ids, groups = df["PetID"], df["RescuerID"]
    else:
        if not a.groups_csv:
            ap.error("pawpularity에는 --groups-csv가 필요하다")
        g = pd.read_csv(a.groups_csv).set_index("id")["group"]
        ids = df["Id"]
        if set(g.index) != set(ids):
            raise ValueError("묶음 파일과 표의 ID가 다르다")
        groups = g.loc[ids].to_numpy()
    fold = group_split(groups)
    save(ids, fold, a.out)
    n = pd.Series(fold).value_counts().sort_index()
    print("행 수:", n.to_dict(), "| 최종 시험용 비율:", round(float((fold == TEST).mean()), 4), "| 묶음 수:", pd.Series(groups).nunique())


if __name__ == "__main__":
    main()

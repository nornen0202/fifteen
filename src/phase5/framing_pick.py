"""H6(화면 구도)의 사진 고르기. 규칙은 results/phase5-framing.md에 적은 그대로다.

사용:
  python -m src.phase5.framing_pick order --meta <폴더> --n 480 --out <받을 목록 csv>
  python -m src.data.openimages fetch --list <받을 목록 csv> --out <사진 폴더>
  python -m src.phase5.framing_pick split --meta <폴더> --list <받을 목록 csv> --images <사진 폴더> --out splits/h6_openimages_boxes.csv --credits <csv>

Open Images V7 validation과 test의 사람이 그린 상자(파일은 v5부터 같다). 개와 고양이 상자를 합쳐 정확히 하나이고 묶음 표시(IsGroupOf)가 없는 사진, CC BY 2.0, 회전 0.
앞 실험(2a의 학습·문턱·시험, 같은 출처 대조군)에 나온 사진은 모두 뺀다. 가로인지는 받아 봐야 알므로 시드로 정한 순서대로 받고, 가로 사진을 앞에서부터 개발 100장, 시험 200장으로 나눈다.
"""
import argparse
import pathlib

import numpy as np
import pandas as pd
from PIL import Image

from ..data.openimages import CREDITS, LICENSE
from ..validation.splits import SEED

DEV, TEST = 100, 200
USED = ["splits/h4_openimages.csv", "splits/h4_openimages_pets.csv", "splits/h4_openimages_pets2.csv"]
BOX = ["XMin", "XMax", "YMin", "YMax"]


def candidates(meta: pathlib.Path) -> pd.DataFrame:
    code = pd.read_csv(meta / "oidv7-class-descriptions.csv").drop_duplicates("DisplayName").set_index("DisplayName")["LabelName"]
    kind, used, out = {code["Dog"]: "dog", code["Cat"]: "cat"}, set().union(*(pd.read_csv(f)["id"] for f in USED)), []
    for split in ("validation", "test"):
        info = pd.read_csv(meta / f"{split}-images-with-rotation.csv").set_index("ImageID")
        ok = info[(info["License"] == LICENSE) & (info["Rotation"] == 0)]
        b = pd.read_csv(meta / f"oidv5-{split}-annotations-bbox.csv")
        b = b[b["LabelName"].isin(kind)]
        one = b[(b.groupby("ImageID")["LabelName"].transform("size") == 1) & (b["IsGroupOf"] == 0) & b["ImageID"].isin(ok.index)]
        got = one[~one["ImageID"].isin(used)]
        print(split, "상자 하나", len(one), "앞 실험에 쓴 것", len(one) - len(got), "후보", len(got))
        out.append(got.assign(id=got["ImageID"], split=split, category=got["LabelName"].map(kind))[["id", "split", "category", *BOX, "IsDepiction"]].join(ok[CREDITS], on="id"))
    return pd.concat(out).sort_values("id").reset_index(drop=True)


def order(a) -> None:
    c = candidates(a.meta)
    c = c.iloc[np.random.default_rng(SEED).permutation(len(c))[:a.n]]
    c[["id", "split"]].to_csv(a.out, index=False, lineterminator="\n")
    print("받을 순서", len(c))


def split(a) -> None:
    t, size = pd.read_csv(a.list), []
    for i in t["id"]:
        with Image.open(a.images / f"{i}.jpg") as im:
            size.append(im.size)
    t[["width", "height"]] = size
    wide = t[t["width"] > t["height"]].head(DEV + TEST)
    print("받은 사진", len(t), "가로", int((t["width"] > t["height"]).sum()), "씀", len(wide))
    assert len(wide) == DEV + TEST, "가로 사진이 모자란다. --n을 늘린다"
    wide = wide.assign(role=np.repeat(["dev", "test"], [DEV, TEST])).drop(columns="split").merge(candidates(a.meta), on="id", validate="one_to_one")
    wide[["id", "split", "category", "role", "width", "height", *BOX, "IsDepiction"]].to_csv(a.out, mode="x", index=False, lineterminator="\n")
    wide[["id", "split", "category", "role", *CREDITS]].to_csv(a.credits, mode="x", index=False, encoding="utf-8", lineterminator="\n")
    print(wide.groupby(["role", "category"]).size().to_dict(), "그림 표시", wide.groupby("role")["IsDepiction"].sum().to_dict(), "겹치는 저작자", len(set(wide.loc[wide.role == "dev", "Author"]) & set(wide.loc[wide.role == "test", "Author"])))


def main() -> None:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    o, s = sub.add_parser("order"), sub.add_parser("split")
    o.add_argument("--n", type=int, default=480)
    s.add_argument("--list", required=True)
    s.add_argument("--images", required=True, type=pathlib.Path)
    s.add_argument("--credits", required=True, type=pathlib.Path)
    for p in (o, s):
        p.add_argument("--meta", required=True, type=pathlib.Path)
        p.add_argument("--out", required=True, type=pathlib.Path)
    a = ap.parse_args()
    {"order": order, "split": split}[a.cmd](a)


if __name__ == "__main__":
    main()

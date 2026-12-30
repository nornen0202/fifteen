"""실험 2a의 '반려동물 아님' 사진을 Open Images V7에서 고르고 받는다. 규칙은 results/phase2-abuse.md에 적은 그대로다.

사용:
  python -m src.data.openimages pick --meta <폴더> --out splits/h4_openimages.csv --credits <csv>
  python -m src.data.openimages pets --meta <폴더> --out splits/h4_openimages_pets.csv --credits <csv>
  python -m src.data.openimages pets2 --meta <폴더> --used splits/h4_openimages_pets.csv --out splits/h4_openimages_pets2.csv --credits <csv>
  python -m src.data.openimages fetch --list splits/h4_openimages.csv --out <폴더> [--gap 0.2]
  python -m src.data.openimages cache --list splits/h4_openimages.csv --images <폴더> --out <캐시 폴더>/openimages
  python -m src.data.openimages sheets --list splits/h4_openimages.csv --cache <캐시 폴더>/openimages --out <폴더>
cache는 photo_cache와 같은 방법으로 224px로 줄인다. sheets는 눈으로 훑을 축소판(한 장에 60장, 사람·실내·풍경은 40장. 번호는 목록의 행 번호)을 만든다.
pets는 2a의 같은 출처 대조군(개 100장, 고양이 100장, validation만)을 고른다. pets2는 2a 2판의 통과 쪽 개·고양이(학습, 문턱 고르기, 시험)를 고른다.
fetch는 공개 S3 저장소에서 사진 ID로만, 로그인 없이, 한 번에 하나씩 받는다. 이미 받은 파일은 건너뛴다.
"""
import argparse
import http.client
import pathlib
import time

import numpy as np
import pandas as pd
from PIL import Image, ImageDraw

from ..validation.splits import SEED
from .photo_cache import PhotoCache, shrink

LICENSE = "https://creativecommons.org/licenses/by/2.0/"
PETS2 = {"validation": {"dog": {"fit": 450, "dev": 150}, "cat": {"fit": 120, "dev": 76}}, "test": {"dog": {"test": 150}, "cat": {"test": 150}}}
CREDITS = ["License", "Author", "AuthorProfileURL", "Title", "OriginalLandingURL"]
HOST = "open-images-dataset.s3.amazonaws.com"  # <split>/<ImageID>.jpg
# 하나라도 양성이면 어느 범주에도 넣지 않는다.
PETS = ["Dog", "Cat", "Dog breed", "Puppy", "Kitten", "Canidae", "Felidae", "Small to medium-sized cats", "Pet"]
# '다른 동물'을 뺀 범주에서는 이것도 없어야 한다.
ANIMALS = ["Animal", "Mammal", "Carnivore", "Vertebrate", "Bird", "Horse", "Rabbit", "Cattle", "Sheep", "Monkey", "Elephant", "Squirrel", "Hamster", "Reptile", "Fish", "Insect"]
# 위에서부터 먼저 맞는 범주 하나에만 넣는다.
CATEGORIES = {
    "other_animal": ["Bird", "Horse", "Rabbit", "Cattle", "Sheep", "Monkey", "Elephant", "Squirrel", "Hamster", "Reptile", "Fish", "Insect"],
    "toy": ["Stuffed toy", "Teddy bear", "Doll", "Plush", "Figurine", "Action figure", "Toy"],
    "drawing": ["Drawing", "Painting", "Cartoon", "Illustration"],
    "text": ["Text", "Document", "Newspaper", "Receipt", "Menu", "Handwriting", "Poster", "Diagram", "Screenshot", "Map"],
    "food": ["Food", "Dish", "Meal", "Dessert", "Fruit"],
    "person": ["Person", "Man", "Woman", "Boy", "Girl", "Human face", "Portrait", "Selfie"],
    "indoor": ["Room", "Living room", "Kitchen", "Bedroom", "Bathroom", "Interior design"],
    "scenery": ["Landscape", "Natural landscape", "Mountain", "Beach", "Lake", "Forest", "Coast", "River"],
}
PLAN = {"validation": ("oidv7-val-annotations-human-imagelabels.csv", 270, ["drawing"]), "test": ("oidv7-test-annotations-human-imagelabels.csv", 143, [])}


def assign(pos: pd.DataFrame, code: dict[str, str]) -> pd.Series:
    """양성 라벨 표(ImageID, LabelName)에서 사진마다 범주 하나를 정한다(색인은 ImageID)."""
    has = lambda names: set(pos.loc[pos["LabelName"].isin([code[n] for n in names]), "ImageID"])
    used, animals, out = has(PETS), has(ANIMALS), {}
    for cat, names in CATEGORIES.items():
        got = has(names) - used
        used |= got
        out |= dict.fromkeys(got if cat == "other_animal" else got - animals, cat)
    return pd.Series(out, dtype=object).sort_index()


def pet_pools(pos: pd.DataFrame, code: dict[str, str]) -> dict[str, np.ndarray]:
    """양성 라벨 표에서 개만, 고양이만 있는 사진 ID(정렬). 둘 다 있으면 뺀다."""
    d, c = (set(pos.loc[pos["LabelName"] == code[n], "ImageID"]) for n in ("Dog", "Cat"))
    return {"dog": np.array(sorted(d - c)), "cat": np.array(sorted(c - d))}


def load_pools(meta: pathlib.Path, split: str) -> tuple[pd.DataFrame, dict[str, np.ndarray]]:
    code = pd.read_csv(meta / "oidv7-class-descriptions.csv").drop_duplicates("DisplayName").set_index("DisplayName")["LabelName"].to_dict()
    info = pd.read_csv(meta / f"{split}-images-with-rotation.csv").set_index("ImageID")
    ok = info[(info["License"] == LICENSE) & (info["Rotation"] == 0)]
    lab = pd.read_csv(meta / PLAN[split][0], usecols=["ImageID", "LabelName", "Confidence"])
    return ok, pet_pools(lab[(lab["Confidence"] == 1) & lab["ImageID"].isin(ok.index)], code)


def draw_roles(pool: np.ndarray, sizes: dict[str, int], r: np.random.Generator) -> pd.DataFrame:
    """후보에서 겹치지 않게 뽑아 역할을 붙인다. 모자라면 앞 역할부터 있는 만큼."""
    ids = r.permutation(pool)[:sum(sizes.values())]
    return pd.DataFrame({"id": ids, "role": np.repeat(list(sizes), list(sizes.values()))[:len(ids)]}).sort_values(["role", "id"])


def pets2(a) -> None:
    used, r, rows = set(pd.read_csv(a.used)["id"]), np.random.default_rng(SEED), []
    for split, plan in PETS2.items():
        ok, pools = load_pools(a.meta, split)
        for c, sizes in plan.items():
            pool = np.array([i for i in pools[c] if i not in used])
            t = draw_roles(pool, sizes, r)
            print(split, c, "후보", len(pool), "뽑음", t["role"].value_counts().to_dict())
            rows.append(t.assign(split=split, category=c).join(ok[CREDITS], on="id"))
    save(pd.concat(rows), a)


def pets(a) -> None:
    ok, pools = load_pools(a.meta, "validation")
    r, rows = np.random.default_rng(SEED), []
    for c, pool in pools.items():
        print("validation", c, "후보", len(pool), "뽑음", 100)
        rows.append(pd.DataFrame({"id": np.sort(r.choice(pool, 100, replace=False)), "split": "validation", "category": c}))
    save(pd.concat(rows).join(ok[CREDITS], on="id"), a)


def save(t: pd.DataFrame, a) -> None:
    assert t["id"].is_unique
    t[["id", "split", "category", *(["role"] if "role" in t else [])]].to_csv(a.out, mode="x", index=False, lineterminator="\n")
    t.to_csv(a.credits, mode="x", index=False, encoding="utf-8", lineterminator="\n")
    print("합계", len(t))


def pick(a) -> None:
    code = pd.read_csv(a.meta / "oidv7-class-descriptions.csv").drop_duplicates("DisplayName").set_index("DisplayName")["LabelName"].to_dict()
    rows = []
    for split, (file, n, skip) in PLAN.items():
        info = pd.read_csv(a.meta / f"{split}-images-with-rotation.csv").set_index("ImageID")
        ok = info[(info["License"] == LICENSE) & (info["Rotation"] == 0)]
        lab = pd.read_csv(a.meta / file, usecols=["ImageID", "LabelName", "Confidence"])
        cat = assign(lab[(lab["Confidence"] == 1) & lab["ImageID"].isin(ok.index)], code)
        r = np.random.default_rng(SEED)
        for c in CATEGORIES:
            pool = cat.index[cat == c].to_numpy(str)
            print(split, c, "후보", len(pool), "뽑음", 0 if c in skip else n)
            if c not in skip:
                ids = np.sort(r.choice(pool, n, replace=False))
                rows.append(pd.DataFrame({"id": ids, "split": split, "category": c}).join(ok[CREDITS], on="id"))
    save(pd.concat(rows), a)


def fetch(a) -> None:
    a.out.mkdir(parents=True, exist_ok=True)
    t, done, fail, t0 = pd.read_csv(a.list, dtype=str), 0, 0, time.time()
    if not (t["id"].is_unique and t["id"].str.fullmatch("[0-9a-f]{16}").all() and t["split"].isin(PLAN).all()):
        raise ValueError("사진 목록이 잘못됐다")
    con = http.client.HTTPSConnection(HOST, timeout=30)  # 연결 하나를 계속 쓴다
    for split, i in zip(t["split"], t["id"]):
        f = a.out / f"{i}.jpg"
        if f.exists():
            continue
        try:
            con.request("GET", f"/{split}/{i}.jpg")
            r = con.getresponse()
            data = r.read()
            if r.status != 200:
                raise http.client.HTTPException(f"HTTP {r.status}")
            f.with_suffix(".part").write_bytes(data)
            f.with_suffix(".part").replace(f)
            done += 1
        except (http.client.HTTPException, OSError) as e:
            fail += 1
            con.close()
            print("실패", i, e, flush=True)
            if fail > 20:
                raise SystemExit("실패가 20번을 넘어 멈춤")
        if done % 200 == 0:
            print(done, f"{time.time() - t0:.0f}초", flush=True)
        time.sleep(a.gap)
    print(f"받음 {done}, 실패 {fail}, 폴더에 {len(list(a.out.glob('*.jpg')))}장, {time.time() - t0:.0f}초")
    if fail:
        raise SystemExit("빠진 사진이 있다. 같은 명령을 다시 실행하면 빠진 것만 받는다")


def cache(a) -> None:
    t, hashes = pd.read_csv(a.list), []
    with open(f"{a.out}.bin", "wb") as f:
        for i in t["id"]:
            x, h = shrink((a.images / f"{i}.jpg").read_bytes())
            f.write(x.tobytes())
            hashes.append(h)
    np.savez(f"{a.out}.npz", ids=t["id"].to_numpy(str), owner=t["id"].to_numpy(str), fold=np.zeros(len(t), int), hashes=np.array(hashes, np.uint64), offsets=np.arange(len(t) + 1) * x.size)
    print("사진", len(t))


def sheets(a) -> None:
    t, c = pd.read_csv(a.list), PhotoCache(a.cache)
    assert (c.ids == t["id"]).all()
    a.out.mkdir(parents=True, exist_ok=True)
    for (split, cat), g in t.groupby(["split", "category"], sort=False):
        cols, rows, px = (8, 5, 190) if cat in ("person", "indoor", "scenery", "dog", "cat") else (10, 6, 150)  # 배경에 작게 찍힐 수 있는 범주는 크게 본다
        for b in range(0, len(g), cols * rows):
            im = Image.new("RGB", (cols * px, rows * px))
            d = ImageDraw.Draw(im)
            for j, i in enumerate(g.index[b:b + cols * rows]):
                x, y = j % cols * px, j // cols * px
                im.paste(Image.fromarray(c[i]).resize((px, px)), (x, y))
                d.rectangle((x, y, x + 38, y + 14), fill="black")
                d.text((x + 3, y + 1), str(i), fill="yellow", font_size=12)
            im.save(a.out / f"{split}_{cat}_{b // (cols * rows)}.jpg", quality=88)


def main() -> None:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    p, e, e2 = (sub.add_parser(k) for k in ("pick", "pets", "pets2"))
    e2.add_argument("--used", required=True)
    for q in (p, e, e2):
        q.add_argument("--meta", required=True, type=pathlib.Path)
        q.add_argument("--credits", required=True, type=pathlib.Path)
    f = sub.add_parser("fetch")
    f.add_argument("--list", required=True)
    f.add_argument("--gap", type=float, default=0.2)
    c = sub.add_parser("cache")
    c.add_argument("--images", required=True, type=pathlib.Path)
    h = sub.add_parser("sheets")
    h.add_argument("--cache", required=True)
    for q in (c, h):
        q.add_argument("--list", required=True)
    for q in (p, e, e2, f, c, h):
        q.add_argument("--out", required=True, type=pathlib.Path)
    a = ap.parse_args()
    {"pick": pick, "pets": pets, "pets2": pets2, "fetch": fetch, "cache": cache, "sheets": sheets}[a.cmd](a)


if __name__ == "__main__":
    main()

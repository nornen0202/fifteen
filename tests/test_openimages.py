"""Open Images 고르기 규칙 시험(합성 라벨)."""
import pathlib

import numpy as np
import pandas as pd

from src.data.openimages import ANIMALS, CATEGORIES, PETS, assign, draw_roles, pet_pools


def test_assign_excludes_pets_and_uses_first_matching_category():
    code = {n: n for n in {*PETS, *ANIMALS, *(x for v in CATEGORIES.values() for x in v)}}
    rows = {"dog_person": ["Dog", "Person"], "person": ["Person", "Man"], "teddy_room": ["Teddy bear", "Room"], "bird_beach": ["Bird", "Beach"], "food": ["Food", "Person"],
            "animal_person": ["Animal", "Person"], "lion": ["Felidae", "Mammal"], "none": ["Sky"], "animal_toy": ["Animal", "Toy", "Person"]}
    pos = pd.DataFrame([(i, n) for i, v in rows.items() for n in v], columns=["ImageID", "LabelName"])
    assert assign(pos, code).to_dict() == {"person": "person", "teddy_room": "toy", "bird_beach": "other_animal", "food": "food"}


def test_pet_pools_drop_photos_with_both():
    pos = pd.DataFrame([("b", "Dog"), ("a", "Dog"), ("c", "Cat"), ("d", "Dog"), ("d", "Cat"), ("e", "Bird")], columns=["ImageID", "LabelName"])
    assert {k: v.tolist() for k, v in pet_pools(pos, {"Dog": "Dog", "Cat": "Cat"}).items()} == {"dog": ["a", "b"], "cat": ["c"]}


def test_draw_roles_is_disjoint_and_short_pool_fills_first_role():
    pool = np.array([f"{i:03d}" for i in range(100)])
    t = draw_roles(pool, {"fit": 60, "dev": 20}, np.random.default_rng(1))
    assert t["id"].is_unique and t["role"].value_counts().to_dict() == {"fit": 60, "dev": 20}
    assert draw_roles(pool[:70], {"fit": 60, "dev": 20}, np.random.default_rng(1))["role"].value_counts().to_dict() == {"fit": 60, "dev": 10}


def test_committed_list_is_unique_and_balanced():
    t = pd.read_csv(pathlib.Path(__file__).resolve().parents[1] / "splits/h4_openimages.csv", dtype=str)
    assert t["id"].is_unique and t["id"].str.fullmatch("[0-9a-f]{16}").all()
    want = {(s, c): n for s, n in (("validation", 270), ("test", 143)) for c in CATEGORIES if s == "test" or c != "drawing"}
    assert t.groupby(["split", "category"]).size().to_dict() == want

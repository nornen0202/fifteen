"""공개용 노트북을 만든다. 본문은 notebook/source.md(영어) 하나만 고친다. 올리지 않는다.

  inputs  노트북에 붙일 입력 폴더를 만든다: 잠근 모델과 계수, 번호를 뺀 분할과 사진 묶음(splits/folds.json), 기록된 결과, 다시 배포할 수 없는 Open Images 사진의 특징값,
          브라우저가 낸 200장의 값. 대회 원본(사진, 점수 표)과 대회 번호는 넣지 않는다. 행마다 있는 값은 번호를 정렬한 순서의 자리로 가리킨다.
          만든 폴더는 python tools/public/make.py --check <입력 폴더>로 검사한다.
  ipynb   source.md의 ```python 묶음을 코드 칸으로, 나머지를 글 칸으로 바꿔 fifteen-cover-photo.ipynb를 쓴다(출력 없음).

사용: python notebook/build.py inputs --artifacts <artifacts 폴더> --out <입력 폴더>
      python notebook/build.py ipynb
실행(새 환경): FUR_DATA=<대회 zip이나 폴더> FUR_MODEL=<입력 폴더> jupyter nbconvert --to notebook --execute notebook/fifteen-cover-photo.ipynb --output-dir <폴더>
"""
import argparse
import hashlib
import json
import pathlib
import re
import shutil
import sys

import numpy as np
import pandas as pd

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT))
from src.public_records import redact  # noqa: E402

MODEL_SHA = "d6c3f7192321fe1e98fd8c906cb401149c7323514a3e030304d8f6bf43fe04b8"  # 시험을 잰 원본. 특징값과 회귀는 이 해시를 가리킨다
HEAD_SHA = "743a4f3c90924b7991732c13c91cc852152758d881561f922e091d2c861c6be4"
# 기록된 결과와 만든 명령. 경로 자리는 <이름>으로 적는다
RECORDED = {
    "pawpularity_baselines": "python -m src.validation.baselines pawpularity --train-csv <train.csv> --split splits/pawpularity.csv --groups-csv <groups.csv> --emb dinov2_s=<npz> --out <json>",
    "adoption_baselines": "python -m src.validation.baselines adoption --train-csv <train.csv> --split splits/adoption.csv --out <json>",
    "phase2_b0": "python -m src.phase2.evaluate --train-csv <train.csv> --split splits/pawpularity.csv --groups-csv <groups.csv> --out <json> --oof <npz> --flags dinov2_s=<npz> ...",
    "phase2_b0_w16": "python -m src.phase2.evaluate --train-csv <train.csv> --split splits/pawpularity.csv --groups-csv <groups.csv> --out <json> --oof <npz> <model>.w16=<npz> ...",
    "phase2_d1_v4_lr1e-3_pool": "python -m src.phase2.distill train --student <student> --lr 1e-3 --epochs 9 ... ; python -m src.phase2.export_student ... ; python -m src.phase2.evaluate ...",
    "phase2_d1_paired": "python -m src.phase2.compare --out <json> --base teacher=<npz>:dinov2_s ...",
    "phase2_h1_final": "python -m src.phase2.final_h1 test --approved <id> --zip <zip> --model <onnx> --head <npz> --train-csv <train.csv> --groups-csv <groups.csv> --out <json>",
    "phase2_pick_d1": "python -m src.phase2.pick_photo --oof <npz> --out <json>",
    "pawpularity_noise_dev": "python -m src.validation.noise --train-csv <train.csv> --features <npz> --hash 6 --aux-cos 0.95 --split splits/pawpularity.csv --out <json>",
    "phase2_abuse2_d1_test": "python -m src.phase2.abuse2 --test --locked <dev json> --paw-csv <train.csv> --out <json> ...",
    "phase2_dup_d1_test": "python -m src.phase2.duplicates run --test --locked <dev json> --groups-csv <groups.csv> --out <json> ...",
    "phase3_trim_fold3": "python -m src.phase3.trim final --out <json>",
    "phase3_trim_parity": "python -m app.tests.trim_parity make && node app/tests/trim_parity.mjs && python -m app.tests.trim_parity compare",
    "phase3_bots": "node app/bots/bots.mjs final <json>",
    "phase2_listings": "python -m src.phase2.listings --paw-csv <train.csv> --adoption-csv <train.csv> --out <json> ...",
    "phase5_framing": "node app/bench/framing.mjs dev && node app/bench/framing.mjs test && node app/bench/framing.mjs time && python -m src.phase5.framing_report",
    "phase3_phone": "node app/bench/phone.mjs",
    "phase3_parity": "python -m app.tests.parity pick && node app/tests/parity.mjs && python -m app.tests.parity compare",
}
ENGLISH = {"교사": "teacher", "구조 직후 한 번에 20건": "20 posts at once after a rescue", "한 배 새끼들의 닮은 사진": "look-alike photos of one litter", "써 둔 소개 글 붙여넣기": "pasting a prepared story",
           "컴퓨터 한 대를 여러 보호소가 함께 씀": "several shelters sharing one computer", "연결이 끊겨 같은 등록을 다시 보냄": "the same post sent again after a dropped connection",
           "S5 base, 새 nonce(덧붙임)": "S5 base, fresh code (added later)", "S5 hidden, 새 nonce(덧붙임)": "S5 hidden, fresh code (added later)", "겹 3에 한 번(개발용 분할)": "fold 3, once (development split)"}


def sha256(p: pathlib.Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def english(v):
    if isinstance(v, dict):
        return {ENGLISH.get(k, k): english(x) for k, x in v.items() if k != "note"}
    return [english(x) for x in v] if isinstance(v, list) else ENGLISH.get(v, v) if isinstance(v, str) else v


def inputs(a) -> None:
    art, out = a.artifacts, a.out
    src = {"model.onnx": art / "app/model/model.onnx", "heads.bin": art / "app/model/heads.bin", "score_head.npz": art / "heads/v4_d1_pool_h1.npz",
           "model.lock.json": ROOT / "app/www/model.lock.json", "folds.json": ROOT / "splits/folds.json", "README.md": HERE / "input-README.md"}
    model = json.loads(src["model.lock.json"].read_text(encoding="utf-8"))["files"]["model.onnx"]
    if (sha256(src["model.onnx"]), model["derived_from"], sha256(src["score_head.npz"])) != (model["sha256"], MODEL_SHA, HEAD_SHA):
        raise ValueError("잠근 모델이나 회귀 파일이 아니다")
    if out.exists() and any(out.iterdir()):
        raise FileExistsError(f"{out}: 비어 있지 않다. 옛 파일이 섞이지 않게 새 폴더에 만든다")
    out.mkdir(parents=True, exist_ok=True)
    for name, p in src.items():
        shutil.copyfile(p, out / name)
    parts = {}
    for key, table, emb in (("bad", "h4_openimages", "bad_all"), ("pet", "h4_openimages_pets2", "pets2_all")):
        t, z = pd.read_csv(ROOT / f"splits/{table}.csv"), np.load(art / f"embeddings/v4_d1_pool/{emb}.npz")
        if str(z["model_sha256"]) != MODEL_SHA:
            raise ValueError(f"{emb}: 다른 모델의 특징값이다")
        t = t[~t["id"].isin(pd.read_csv(ROOT / f"splits/{table}_removed.csv")["id"])]
        t = t[t["split" if key == "bad" else "role"] == "test"]
        parts |= {f"{key}_ids": t["id"].to_numpy(str), f"{key}_category": t["category"].to_numpy(str), f"{key}_emb": pd.DataFrame(z["emb"], index=z["ids"]).loc[t["id"]].to_numpy()}
    np.savez(out / "openimages_test_features.npz", **parts)
    ids, n = np.load(art / "app/parity/python.npz")["ids"], 200  # 뒤의 8장은 직접 그린 큰 사진
    order = np.sort(pd.read_csv(ROOT / "splits/pawpularity.csv")["id"].to_numpy(str))
    at = np.searchsorted(order, ids[:n])
    assert (order[at] == ids[:n]).all()
    browser = np.fromfile(art / "app/parity/browser.bin", "<f4").reshape(len(ids), -1)
    np.savez(out / "browser_200.npz", at=at, emb=browser[:n], score=np.array(json.loads((art / "app/parity/browser_scores.json").read_text()))[:n])
    rec = {}
    for k, cmd in RECORDED.items():
        p = ROOT / f"results/raw/{k}.json"
        rec[k] = {"file": f"results/raw/{k}.json", "sha256": sha256(p), "command": cmd, "data": english(json.loads(redact(p.name, p.read_bytes())))}
    text = json.dumps(rec, indent=1, ensure_ascii=False)
    if left := sorted(set(re.findall(r'"[^"\n]*[가-힣][^"\n]*"', text))):
        raise ValueError(f"영어로 옮기지 않은 값: {left}")
    (out / "recorded.json").write_text(text, encoding="utf-8", newline="\n")
    print({p.name: p.stat().st_size for p in sorted(out.iterdir())})


def ipynb() -> None:
    cells = []
    for i, part in enumerate(re.split(r"^```python\n(.*?)^```\n", (HERE / "source.md").read_text(encoding="utf-8"), flags=re.S | re.M)):
        if part := part.strip("\n"):
            code = {"cell_type": "code", "execution_count": None, "outputs": []} if i % 2 else {"cell_type": "markdown"}
            cells.append({**code, "id": f"c{len(cells):02d}", "metadata": {}, "source": part.splitlines(keepends=True)})
    nb = {"cells": cells, "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"}, "language_info": {"name": "python"}}, "nbformat": 4, "nbformat_minor": 5}
    (HERE / "fifteen-cover-photo.ipynb").write_text(json.dumps(nb, indent=1, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    print("칸", len(cells))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("inputs")
    p.add_argument("--artifacts", required=True, type=pathlib.Path)
    p.add_argument("--out", required=True, type=pathlib.Path)
    sub.add_parser("ipynb")
    a = ap.parse_args()
    inputs(a) if a.cmd == "inputs" else ipynb()

"""증류한 학생을 제출 형식(가중치 fp16 저장, fp32 실행)으로 내보낸다.

학생마다 두 파일을 쓴다: <이름>_proj(384차원 선형층 출력, 길이 1)와 <이름>_pool(선형층 앞의 풀링 특징).
사용: python -m src.phase2.export_student --weights <폴더> --out <폴더> [--name <출력 이름>] <실행 폴더> [<실행 폴더> ...]
같은 학생의 실행 폴더를 모두 주면 log.json의 검증 손실이 가장 낮은 실행의 best.pt를 쓴다.
"""
import argparse
import json
import pathlib

import numpy as np
import onnx
import onnxruntime as ort
import torch

from .distill import build
from .pack_w16 import pack


def best_run(runs: list[pathlib.Path]) -> tuple[pathlib.Path, dict, dict]:
    """(실행 폴더, 설정, 고른 epoch 기록). 검증 손실만 본다."""
    logs = [(r, json.loads((r / "log.json").read_text(encoding="utf-8"))) for r in runs]
    assert len({g["student"] for _, g in logs}) == 1, "서로 다른 학생을 섞었다"
    run, log = min(logs, key=lambda x: min(h["val_loss"] for h in x[1]["history"]))
    h = min(log["history"], key=lambda h: h["val_loss"])
    assert h["epoch"] == log["best_epoch"], (h, log["best_epoch"])
    return run, log, h


def export(module: torch.nn.Module, meta: dict, path: pathlib.Path) -> dict:
    """fp32 ONNX를 만들어 w16으로 바꿔 저장하고, torch 출력과의 코사인 최솟값을 돌려준다."""
    module = module.eval().to(memory_format=torch.contiguous_format)
    x = torch.from_numpy(np.random.default_rng(0).normal(size=(8, 3, 224, 224)).astype(np.float32))
    tmp = path.with_suffix(".tmp")
    torch.onnx.export(module, (x[:1],), str(tmp), input_names=["input"], output_names=["feature"], opset_version=18, dynamo=True, external_data=False)
    onnx.save(pack(onnx.load(tmp)), path)
    tmp.unlink()
    s = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    got = np.concatenate([s.run(None, {"input": v[None].numpy()})[0] for v in x])
    with torch.no_grad():
        ref = module(x).numpy()
    cos = (ref * got).sum(1) / np.linalg.norm(ref, axis=1) / np.linalg.norm(got, axis=1)
    (path.parent / f"{path.name.split('.')[0]}.json").write_text(json.dumps({"mean": meta["mean"], "std": meta["std"], "timm": meta["timm"], "feature_dim": ref.shape[1]}, indent=1))
    return {"file": path.name, "bytes": path.stat().st_size, "dim": ref.shape[1], "cos_min": round(float(cos.min()), 6)}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--weights", required=True, type=pathlib.Path)
    ap.add_argument("--out", required=True, type=pathlib.Path)
    ap.add_argument("--name")
    ap.add_argument("runs", nargs="+", type=pathlib.Path)
    a = ap.parse_args()
    run, log, h = best_run(a.runs)
    model, meta = build(log["student"], a.weights)
    model.load_state_dict(torch.load(run / "best.pt", weights_only=True))
    a.out.mkdir(parents=True, exist_ok=True)
    name = a.name or f"{log['student']}_d1"
    print(json.dumps({"student": log["student"], "run": run.name, "lr": log["lr"], **h}))
    for kind, m in (("proj", model), ("pool", model.backbone)):
        print(json.dumps(export(m, meta, a.out / f"{name}_{kind}.w16.onnx")), flush=True)


if __name__ == "__main__":
    main()

"""H6 판정: 시험 200장의 사진별 값에서 비율, 차이, 사진 단위로 짝지은 부트스트랩 구간을 낸다. 모델은 돌리지 않는다.

사용: python -m src.phase5.framing_report   (results/raw/phase5_framing_test.json → results/raw/phase5_framing.json)
"""
import json
import pathlib

import numpy as np

from ..validation.splits import SEED

RAW, GOOD, N = pathlib.Path("results/raw"), 0.9, 10_000


def paired(a: np.ndarray, b: np.ndarray) -> dict:
    """b가 a보다 높은 폭과 95% 구간(%p가 아니라 비율)"""
    d = b.astype(float) - a.astype(float)
    boot = d[np.random.default_rng(SEED).integers(0, len(d), (N, len(d)))].mean(1)
    return {"from": float(a.mean()), "to": float(b.mean()), "diff": float(d.mean()), "ci95": [float(x) for x in np.quantile(boot, [0.025, 0.975])], "better": int((d > 0).sum()), "worse": int((d < 0).sum())}


def main() -> None:
    test, dev, time = (json.loads((RAW / f"phase5_framing_{k}.json").read_text(encoding="utf-8")) for k in ("test", "dev", "time"))
    ok = {k: np.array([r[k] for r in test["rows"]]) >= GOOD - 1e-9 for k in test["rates"]}
    main_ = paired(ok["center_stop"], ok["model_stop"])
    out = {"photos": len(test["rows"]), "good": GOOD, "bootstrap": N, "seed": SEED, "target_diff": 0.10, "chosen": test["chosen"],
           "stop_center_vs_model": main_, "met": bool(main_["diff"] >= 0.10 - 1e-9 and main_["ci95"][0] > 0),
           "start_reach_09_vs_03_center": paired(ok["center_start_now"], ok["center_start_new"]), "start_model": float(ok["model_start"].mean()),
           "dev": {"center": dev["center_stop"], "model": dev["chosen_stop"], "start_now": dev["center_start_now"], "start_new": next(s["start"] for s in dev["reach_center"] if s["reach"] == dev["chosen"]["center_reach"])}, "time": time["rows"]}
    (RAW / "phase5_framing.json").write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()

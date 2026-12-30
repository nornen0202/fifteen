"""Pawpularity 기준선 JSON을 H1, H2 마크다운 표로 바꾼다.

사용: python -m src.validation.paw_tables results/raw/pawpularity_baselines.json [results/raw/pawpularity_embeddings.json]
"""
import json
import math
import sys

sys.stdout.reconfigure(encoding="utf-8")
r = json.load(open(sys.argv[1], encoding="utf-8"))
info = json.load(open(sys.argv[2], encoding="utf-8")) if len(sys.argv) > 2 else {}
EMB = {"dinov2_s": "DINOv2-S", "mobilenetv3_small": "MobileNetV3-small", "mobilenetv4_conv_small": "MobileNetV4-conv-small", "efficientnet_lite0": "EfficientNet-Lite0"}
NAMES = {"mean": "평균 예측", "lgbm_flags12": "구도 표시 12개 LightGBM"}
for e, n in EMB.items():
    NAMES |= {f"{e}_ridge": f"{n} + 선형, alpha 100 고정", f"{e}_ridge_cv": f"{n} + 선형, **겹 안 선택**"}
rows = [(k, n) for k, n in NAMES.items() if k in r]


def table(head: str, body: list[str]) -> None:
    print(f"| {head} |\n|" + " --- |" * (head.count("|") + 1) + "\n" + "\n".join(f"| {b} |" for b in body) + "\n")


def folds(xs, d: int) -> str:
    return " / ".join(f"{x:.{d}f}" for x in xs)


def order(o: dict, d: str) -> str:
    return f"{o[d]['mean']:.1%} ± {100 * o[d]['sd']:.1f}"


table("모델 | 묶음 5겹 RMSE | 겹별 | 무작위 5겹 | 무작위 - 묶음", [
    f"{n} | {g['rmse_oof']:.2f} | {folds(g['rmse_folds'], 2)} | {d:.2f} | {d - g['rmse_oof']:+.2f}"
    for k, n in rows for g, d in [(r[k]["photo_group"], r[k]["random_split"]["rmse_oof"])]])
table("모델 | 학습 RMSE | 검증 RMSE | 예측 표준편차 | 보정 기울기", [
    f"{n} | {t['rmse_train']:.2f} | {r[k]['photo_group']['rmse_oof']:.2f} | {t['pred_sd']:.2f} | {t['calib_slope']:.2f}"
    for k, n in rows if "fit" in r[k] for t in [r[k]["fit"]]])
ends = {min(r["ridge_alphas"]), max(r["ridge_alphas"])}
exp = lambda s: " / ".join(f"10^{math.log10(x['alpha']):g}" + (" (끝값)" if x["alpha"] in ends else "") for x in s["inner"])
table("모델 | 고른 alpha, 묶음 5겹(겹 0~4) | 고른 alpha, 무작위 5겹(겹 0~4)", [
    f"{n} | {exp(r[e + '_ridge_cv']['photo_group'])} | {exp(r[e + '_ridge_cv']['random_split'])}" for e, n in EMB.items() if e + "_ridge_cv" in r])
table("모델 | 20점 이상(판정) | 겹별 | 10점 이상 | 30점 이상 | 스피어만", [
    f"{n} | {order(o, 'diff20')} | {folds([100 * x for x in o['diff20']['folds']], 1)} | {order(o, 'diff10')} | {order(o, 'diff30')} | {'정의 안 됨' if s is None else f'{s:.2f}'}"
    for k, n in rows for o in [r[k]["order"]] for s in [o["spearman"]["mean"]]])
if info:
    table("모델 | 임베딩 차원 | fp32 MB | fp16 MB | fp16과 fp32의 코사인 평균(최소), 사진 수", [
        f"{EMB[k]} | {v['dim']} | {v['bytes']['fp32'] / 1e6:.2f} | {v['bytes']['fp16'] / 1e6:.2f} | {c['cos_mean']:.5f} ({c['cos_min']:.5f}), {c['photos']:,}장"
        for k, v in info.items() for c in [v["fp16_vs_fp32"]]])

"""results/raw의 기준선 JSON을 마크다운 표로 바꾼다. 사용: python -m src.validation.baseline_tables <adoption json>"""
import json
import sys

sys.stdout.reconfigure(encoding="utf-8")  # Windows에서 파일로 넘길 때 cp949로 깨지는 것을 막는다

r = json.load(open(sys.argv[1], encoding="utf-8"))
names = {"rule_breed_age": "품종·나이 규칙", "lgbm_table": "표 특징 LightGBM"}
splits = {"rescuer_group": "RescuerID 5겹", "random_split": "무작위 5겹"}
print("| 모델 | 분할 | QWK(겹 평균 ± 표준편차) | 상위 10% 적중률 | 기저율 | 배수 |\n| --- | --- | --- | --- | --- | --- |")
for m, mk in names.items():
    for s, sk in splits.items():
        x = r[m][s]
        a = x["mean"]
        print(f"| {mk} | {sk} | {a['qwk']:.3f} ± {x['qwk_sd']:.3f} | {a['hit']:.1%} | {a['base']:.1%} | {a['lift']:.2f} |")
print("\n| 겹 | 행 수 | 규칙 QWK | LightGBM QWK | 규칙 적중률 | LightGBM 적중률 | 기저율 |\n| --- | --- | --- | --- | --- | --- | --- |")
for a, b in zip(r["rule_breed_age"]["rescuer_group"]["folds"], r["lgbm_table"]["rescuer_group"]["folds"]):
    print(f"| {a['fold']} | {a['n']:,} | {a['qwk']:.3f} | {b['qwk']:.3f} | {a['hit']:.1%} | {b['hit']:.1%} | {a['base']:.1%} |")

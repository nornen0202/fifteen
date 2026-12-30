"""활성 사용자 1,000명당 월 운영비와 기대 모금액. 예측이 아니라 고정한 가정으로 한 계산이다. 설명은 docs/ECONOMICS.md.

가정은 assumptions.json에서만, 서버 사용량은 에뮬레이터 실측(phase3_server_cost.json, phase4_pet_cost.json)에서만 읽는다.
사용: python -m src.phase4.economics   → results/raw/phase4_economics.json, app/www/economics.json(화면이 읽는 몇 개)
"""
import json
import math
import pathlib

HERE = pathlib.Path(__file__).parent
ROOT = HERE.parents[1]
RAW = ROOT / "results" / "raw"
MONTHS, SIZES = (1, 12), (1_000, 10_000, 100_000)
BUSY_READS = 500 + 20  # 하루 등록이 많을 때 만들기 한 번이 더 읽는 최대(하루 500줄, 최근 20줄). docs/HOSTING.md


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def fee(a, method, amount):
    f = a["fees"][method]
    return f.get("flat_rm", 0) + f.get("rate", 0) * amount


def poisson_cdf(k, mean):
    return sum(math.exp(-mean + i * math.log(mean) - math.lgamma(i + 1)) for i in range(k + 1))


def poisson_quantile(q, mean):
    k = 0
    while poisson_cdf(k, mean) < q:
        k += 1
    return k


def raised(a, s, users=None):
    """한 달의 기댓값(RM). 봉사자의 후원은 0. 수수료는 센으로 올리지 않은 값이다."""
    u, amount = users or a["users"], s["gift_rm"]
    visitors, pets = u["visitors"] * s["visitor_rate"], u["pet_owners"] * s["pet_rate"]
    gifts = visitors + pets
    paid, fees = gifts * amount, gifts * fee(a, s["method"], amount)
    return {
        "visitor_gifts": visitors, "pet_gifts": pets, "gifts": gifts, "paid_rm": paid, "fees_rm": fees, "shelter_rm": paid - fees,
        "gifts_90pct": [poisson_quantile(0.05, gifts), poisson_quantile(0.95, gifts)], "no_gift_probability": math.exp(-gifts),
        "if_sponsor_max_extra_rm": paid,  # 1:1 매칭의 상한. 기대 모금액에 넣지 않는다
    }


def usage(a, flow, pet, users, month):
    """활성 사용자 users명이 month달째 이어질 때 한 달의 서버 사용량. 확인된 보호소의 캠페인은 지워지지 않아 저장이 쌓인다."""
    k, u, s, days = users / 1000, a["users"], a["scenarios"]["base"], a["days_per_month"]
    steps, grow, p = flow["steps"], pet["growth"], pet["steps"]
    campaigns, pets, opens = k * u["volunteers"] * a["campaigns_per_volunteer"], k * u["pet_owners"], k * u["visitors"] * a["opens_per_visitor"]
    gifts_v, gifts_p, stock = k * u["visitors"] * s["visitor_rate"], pets * s["pet_rate"], campaigns * month
    list_rows = grow["list_rows_per_campaign"] * stock  # 목록은 캠페인 표를 모두 훑는다
    clean_rows = grow["cleanup_rows_per_campaign"] * stock + grow["few"]["cleanup_rows_read"] - grow["cleanup_rows_per_campaign"] * grow["few"]["campaigns"]

    def add(key):
        return (campaigns * (steps["make"][key] + steps["maker_opens_ledger"][key]) + opens * steps["visitor_opens_qr"][key]
                + pets * (p["reel"][key] + p["full_version"][key]) + gifts_v * steps["gift_and_ledger"][key] + gifts_p * p["gift"][key])

    requests = add("worker_requests")
    return {
        "campaigns_kept": stock,
        "requests": requests,
        "d1_rows_read": add("rows_read") + campaigns * BUSY_READS + pets * (list_rows - grow["few"]["list_rows_read"]) + days * clean_rows,
        "d1_rows_written": add("rows_written") + campaigns * steps["daily_cleanup"]["rows_written"] + gifts_v + gifts_p,
        "kv_reads": add("kv_get"),
        "kv_writes": add("kv_put"),
        "cpu_ms": campaigns * flow["cpu"]["create_8_photos_max_size_ms"] + (requests - campaigns) * flow["cpu"]["view_150_gifts_ms"],
        "kv_bytes": stock * flow["flow_total"]["kv_bytes"],
        "d1_bytes": stock * flow["flow_total"]["d1_bytes"],
    }


def free_share(a, use):
    """무료 한도의 몇 배를 쓰는지. 하루 한도에는 한 달의 하루 평균을 댄다."""
    f = a["platform"]
    return {**{k: use[k] / a["days_per_month"] / v for k, v in f["free_per_day"].items()}, **{k: use[k] / v for k, v in f["free_stored"].items()}}


def fills_at(share_of, key):
    """한도 key가 꽉 차는 활성 사용자 수"""
    low, high = 0.0, 1e9
    for _ in range(100):
        mid = (low + high) / 2
        low, high = (mid, high) if share_of(mid)[key] < 1 else (low, mid)
    return math.floor(low)


def paid_usd(a, use):
    f = a["platform"]
    return f["paid_usd_per_month"] + sum(max(0, use[k] - f["paid_included"][k]) / unit * usd for k, (usd, unit) in f["paid_usd_per_extra"].items())


def tidy(x):
    if isinstance(x, dict):
        return {k: tidy(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [tidy(v) for v in x]
    return float(f"{x:.6g}") if isinstance(x, float) and abs(x) < 1 else round(x, 4) if isinstance(x, float) else x


def compute(a, flow, pet):
    base, rate = a["scenarios"]["base"], a["rm_per_usd"]
    scenarios = {n: raised(a, s) for n, s in a["scenarios"].items()}
    swing = {}
    for key in ("visitor_rate", "pet_rate", "gift_rm", "method"):
        swing[key] = {n: raised(a, {**base, key: a["scenarios"][n][key]})["shelter_rm"] for n in ("low", "high")}
    swing["mix"] = {"low": raised(a, base, a["mixes"]["more_visitors"])["shelter_rm"], "high": raised(a, base, a["mixes"]["fewer_visitors"])["shelter_rm"], "low_is": "more_visitors", "high_is": "fewer_visitors"}
    spread = {k: v["high"] - v["low"] for k, v in swing.items()}

    def use(users, month):
        return usage(a, flow, pet, users, month)

    limits = [*a["platform"]["free_per_day"], *a["platform"]["free_stored"]]
    free = {}
    for m in MONTHS:
        full = {k: fills_at(lambda n: free_share(a, use(n, m)), k) for k in limits}
        free[f"month_{m}"] = {"share_at_1000": free_share(a, use(1000, m)), "active_users_when_full": full, "first_full": min(full, key=full.get)}
    kv_month = use(1000, 1)["kv_bytes"]
    cost = {}
    for n in SIZES:
        for m in MONTHS:
            share, usd = max(free_share(a, use(n, m)).values()), paid_usd(a, use(n, m))
            cost[f"{n}_users_month_{m}"] = {"fits_free_plan": share < 1, "free_plan_peak_share": share, "paid_plan_usd": usd, "paid_plan_rm": usd * rate, "monthly_use": use(n, m)}
    plan_rm = a["platform"]["paid_usd_per_month"] * rate
    each = {n: r["shelter_rm"] / r["gifts"] for n, r in scenarios.items()}
    return tidy({
        "note": "예측이 아니라 고정한 가정으로 한 계산. 서버 사용량은 에뮬레이터 실측이고 플랫폼 실측이 아니다",
        "assumptions": "src/phase4/assumptions.json", "per_active_users": 1000,
        "scenarios": scenarios,
        "sensitivity_base_shelter_rm": swing, "sensitivity_spread_rm": spread, "largest_swing": max(spread, key=spread.get),
        "free_plan": free, "months_until_1000_users_fill_free_storage": a["platform"]["free_stored"]["kv_bytes"] / kv_month,
        "cost": cost,
        "paid_plan_covered_by": {"plan_rm": plan_rm, "shelter_rm_per_gift": each, "gifts_equal_to_plan": {n: math.ceil(plan_rm / v) for n, v in each.items()}, "note": "크기 비교일 뿐이다. Fifteen은 몫을 떼지 않으므로 후원금으로 운영비를 내지 않는다"},
    })


def for_app(a, out):
    """화면이 읽는 값만. how.js의 표"""
    names = {"low": "Low", "base": "Middle", "high": "High"}
    return {
        "active_users": 1000,
        "scenarios": [{"name": names[n], "visitor_rate": s["visitor_rate"], "pet_rate": s["pet_rate"], "gift_rm": s["gift_rm"], "gifts": round(out["scenarios"][n]["gifts"], 1), "shelter_rm": round(out["scenarios"][n]["shelter_rm"], 2)} for n, s in a["scenarios"].items()],
        "users": {k: v for k, v in a["users"].items() if k != "source"},
        "cost": {"free_plan_usd": 0, "paid_plan_usd": a["platform"]["paid_usd_per_month"], "paid_plan_rm": out["paid_plan_covered_by"]["plan_rm"], "free_plan_months": math.floor(out["months_until_1000_users_fill_free_storage"])},
    }


def save(path, x):
    path.write_text(json.dumps(x, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    A = load(HERE / "assumptions.json")
    OUT = compute(A, load(RAW / "phase3_server_cost.json"), load(RAW / "phase4_pet_cost.json"))
    save(RAW / "phase4_economics.json", OUT)
    save(ROOT / "app" / "www" / "economics.json", for_app(A, OUT))
    print(json.dumps(OUT, ensure_ascii=False, indent=1))

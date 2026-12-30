"""비용과 모금 계산: 손으로 푼 값과 같고, 저장된 결과와 화면의 값이 지금의 가정에서 나온 것인지 본다."""
import json
import math
import re

import pytest

from src.phase4 import economics as E

A = E.load(E.HERE / "assumptions.json")
FLOW, PET = E.load(E.RAW / "phase3_server_cost.json"), E.load(E.RAW / "phase4_pet_cost.json")
OUT = E.compute(A, FLOW, PET)


@pytest.mark.parametrize("name, visitors, pets, paid, fees, shelter", [
    ("low", 2.8, 1.4, 42.00, 5.25, 36.75),
    ("base", 5.6, 2.8, 210.00, 3.15, 206.85),
    ("high", 11.2, 5.6, 840.00, 12.60, 827.40),
])
def test_matches_hand_calculation(name, visitors, pets, paid, fees, shelter):
    r = E.raised(A, A["scenarios"][name])
    got = [r[k] for k in ("visitor_gifts", "pet_gifts", "gifts", "paid_rm", "fees_rm", "shelter_rm")]
    assert got == pytest.approx([visitors, pets, visitors + pets, paid, fees, shelter])


def test_fixed_assumptions():
    """과제에서 고정한 표 그대로인가"""
    assert [A["users"][k] for k in ("volunteers", "pet_owners", "visitors")] == [20, 280, 700]
    s = A["scenarios"]
    assert [tuple(s[n].values()) for n in ("low", "base", "high")] == [(0.004, 0.005, 10, "fpx"), (0.008, 0.01, 25, "ewallet"), (0.016, 0.02, 50, "ewallet")]
    assert (A["campaigns_per_volunteer"], A["opens_per_visitor"], A["rm_per_usd"]) == (3, 2, 5)
    assert all(sum(m.values()) == 1000 for m in A["mixes"].values())


def test_every_outside_number_has_source_and_date():
    for s in [*A["scenario_sources"].values(), A["fees"]["source"]]:
        assert s["url"].startswith("https://") and s["quote"] and s["checked"] == "2026-12-28"
    assert A["platform"]["checked"] == "2026-12-28" and all(u.startswith("https://") for u in A["platform"]["sources"].values())


def test_poisson_range():
    pmf = [math.exp(-8.4) * 8.4**k / math.factorial(k) for k in range(60)]
    low, high = E.raised(A, A["scenarios"]["base"])["gifts_90pct"]
    assert (low, high) == (4, 13) and sum(pmf[low:high + 1]) >= 0.9
    assert sum(pmf[:low]) < 0.05 and sum(pmf[high + 1:]) <= 0.05


def test_sensitivity_and_sponsor_kept_apart():
    s = OUT["sensitivity_base_shelter_rm"]
    assert (s["visitor_rate"]["low"], s["visitor_rate"]["high"]) == (137.9, 344.75)
    assert (s["gift_rm"]["low"], s["gift_rm"]["high"], s["method"]["low"]) == (82.74, 413.7, 199.5)
    assert (s["mix"]["low"], s["mix"]["high"], OUT["largest_swing"]) == (197.0, 221.625, "gift_rm")
    assert all(r["shelter_rm"] < r["paid_rm"] for r in OUT["scenarios"].values())  # 매칭이 섞이지 않음


def test_usage_by_hand():
    u = E.usage(A, FLOW, PET, 1000, 12)
    # 요청: 만들기 60×(2+1), 방문 1,400×2, 반려인 280×(14+1), 후원 5.6×2 + 2.8×4
    assert u["requests"] == pytest.approx(180 + 2800 + 4200 + 22.4)
    assert (u["campaigns_kept"], u["kv_writes"], u["kv_bytes"]) == (720, 60, 720 * 582_626)
    # 저장만 한도를 넘는 10,000명의 12개월째: $5 + 3.1949GB × $0.50
    assert E.paid_usd(A, E.usage(A, FLOW, PET, 10_000, 12)) == pytest.approx(5 + (7200 * 582_626 / 1e9 - 1) * 0.5)


def test_free_limit_is_exact():
    for month in E.MONTHS:
        f = OUT["free_plan"][f"month_{month}"]
        n, key = f["active_users_when_full"][f["first_full"]], f["first_full"]
        assert E.free_share(A, E.usage(A, FLOW, PET, n, month))[key] <= 1 < E.free_share(A, E.usage(A, FLOW, PET, n + 1, month))[key]


def test_saved_files_and_app_agree():
    assert E.load(E.RAW / "phase4_economics.json") == json.loads(json.dumps(OUT))
    assert E.load(E.ROOT / "app/www/economics.json") == json.loads(json.dumps(E.for_app(A, OUT)))
    money = (E.ROOT / "app/www/js/money.js").read_text(encoding="utf-8")
    assert int(re.search(r"fpx: .*flat: (\d+)", money)[1]) == A["fees"]["fpx"]["flat_rm"] * 100
    assert {float(x) for x in re.findall(r"rate: ([\d.]+)", money)} == {A["fees"]["ewallet"]["rate"]}

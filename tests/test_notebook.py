"""공개용 노트북: source.md와 ipynb가 같고, 경로·비밀값·한국어·출력이 섞이지 않았는지 본다. 값의 일치는 노트북이 스스로 확인한다."""
import json
import pathlib
import re

import pytest

from notebook import build

NB = json.loads((build.HERE / "fifteen-cover-photo.ipynb").read_text(encoding="utf-8"))
TEXT = "\n".join("".join(c["source"]) for c in NB["cells"])


def test_ipynb_is_built_from_source(tmp_path, monkeypatch):
    (tmp_path / "source.md").write_bytes((build.HERE / "source.md").read_bytes())
    monkeypatch.setattr(build, "HERE", tmp_path)
    build.ipynb()
    assert json.loads((tmp_path / "fifteen-cover-photo.ipynb").read_text(encoding="utf-8")) == NB


def test_nothing_private_or_local():
    assert not re.search(r"\b[A-Za-z]:[\\/](?!/)|/home/|/Users/|api[_-]?key|token|password|@gmail", TEXT, re.I)
    assert not re.search(r"[가-힣]", TEXT)
    assert all(not c.get("outputs") for c in NB["cells"])  # 출력에는 대회 사진이 들어간다. 저장소에 넣지 않는다


def test_figures_and_measured_numbers():
    code = ["".join(c["source"]) for c in NB["cells"] if c["cell_type"] == "code"]
    assert sum(len(re.findall(r"^figure\(", c, re.M)) for c in code) <= 5
    # 글 칸에 측정값을 손으로 적지 않는다. 소수점이 있는 수는 미리 정한 기준 18.5뿐이다
    prose = "\n".join("".join(c["source"]) for c in NB["cells"] if c["cell_type"] == "markdown")
    assert set(re.findall(r"\d+\.\d+", prose)) <= {"18.5"}


def test_english_refuses_to_leave_korean_values():
    assert build.english({"교사": {"note": "버림", "x": [1, "S1"]}}) == {"teacher": {"x": [1, "S1"]}}


@pytest.mark.parametrize("phrase", ["increases adoption", "more adoptions", "0.12 s", "stops bots", "blocks bots", "chosen badly in", "same animal is found"])
def test_forbidden_claims(phrase):
    assert phrase not in TEXT.lower()

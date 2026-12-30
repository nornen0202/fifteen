"""이 PC에만 있는 자리. 환경 변수가 먼저고, 없으면 app/local.json(저장소에 넣지 않는다), 그것도 없으면 저장소 안의 폴더다. app/paths.mjs와 같은 규칙."""
import json
import os
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[1]
_FILE = ROOT / "app/local.json"
_LOCAL = json.loads(_FILE.read_text(encoding="utf-8")) if _FILE.exists() else {}


def _at(env: str, key: str, default: str) -> pathlib.Path:
    return pathlib.Path(os.environ.get(env) or _LOCAL.get(key) or ROOT / default)


ARTIFACTS = _at("FIFTEEN_ARTIFACTS", "artifacts", "artifacts")  # 모델, 임베딩, 시험 산출물
DATA = _at("FIFTEEN_DATA", "data", "data")  # 받은 자료. 대회 zip은 competition/ 아래
CACHE = _at("PETFINDER_CACHE", "cache", "artifacts/cache")  # 줄인 사진

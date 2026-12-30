"""사진을 224x224 RGB로 줄여 한 파일에 모은다. 학습과 임베딩 계산이 JPEG를 다시 풀지 않게 한다.

줄이는 방법은 src/validation/dup_features.py, embed.py와 같다(사진 전체를 눌러 넣음). 지각 해시도 함께 적는다.
최종 시험용(fold -1) 사진은 넣지 않는다.

사용:
  python -m src.data.photo_cache pawpularity --zip <대회 zip> --split splits/pawpularity.csv [--out <폴더>]
  python -m src.data.photo_cache adoption --zip <대회 zip> --split splits/adoption.csv [--out <폴더>]
폴더 기본값은 src/paths.py의 CACHE다(환경 변수 PETFINDER_CACHE로 바꾼다).
결과: <out>/<이름>.bin과 <이름>.npz (ids, owner, fold, hashes, offsets)
  Pawpularity는 픽셀 그대로(1단계 임베딩과 같은 입력), 사진이 많은 Adoption은 JPEG(품질 95, 색차 축소 없음)로 담는다.
  이미 끝난 캐시가 있으면 멈춘다. npz는 맨 끝에 쓰므로 npz가 없으면 만들다 끊긴 것이다.
  느린 디스크에서도 되도록 앞에서부터 차례로 쓴다.
"""
import argparse
import concurrent.futures as cf
import io
import pathlib
import threading
import zipfile

import numpy as np
import pandas as pd
from PIL import Image

from ..paths import CACHE
from ..validation.groups import phash

SIZE = 224
CACHE_DIR = CACHE
PREFIX = {"pawpularity": "petfinder-pawpularity-score/train/", "adoption": "petfinder-adoption-prediction/train_images/"}


def owner_of(task: str, stem: str) -> str:
    """분할 파일의 id. Adoption 사진 이름은 <PetID>-<번호>다."""
    return stem.rsplit("-", 1)[0] if task == "adoption" else stem


def shrink(data: bytes) -> tuple[np.ndarray, np.uint64]:
    with Image.open(io.BytesIO(data)) as im:
        im.draft("RGB", (2 * SIZE, 2 * SIZE))
        im = im.convert("RGB")
        return np.asarray(im.resize((SIZE, SIZE), Image.BICUBIC)), phash(im)


def encode(x: np.ndarray, jpeg: bool) -> bytes:
    if not jpeg:
        return x.tobytes()
    b = io.BytesIO()
    Image.fromarray(x).save(b, "JPEG", quality=95, subsampling=0)
    return b.getvalue()


class PhotoCache:
    """캐시 읽기. cache[i]는 (224,224,3) uint8이고, batch는 여러 장을 한 배열로 준다."""

    def __init__(self, base: str):
        m = np.load(f"{base}.npz")
        self.ids, self.owner, self.fold, self.hashes, self.offsets = (m[k] for k in ("ids", "owner", "fold", "hashes", "offsets"))
        n, size = len(self.ids), pathlib.Path(f"{base}.bin").stat().st_size
        if not (len(self.owner) == len(self.fold) == len(self.hashes) == n == len(self.offsets) - 1 and self.offsets[0] == 0 and self.offsets[-1] == size and (np.diff(self.offsets) > 0).all()):
            raise ValueError(f"{base}: 캐시 크기가 목록과 다르다(만들다 끊겼을 수 있다)")
        if not np.isin(self.fold, range(5)).all():
            raise ValueError(f"{base}: 개발용이 아닌 겹의 사진이 있다")
        self.data = np.memmap(f"{base}.bin", np.uint8, "r")

    def __len__(self) -> int:
        return len(self.ids)

    def __getitem__(self, i: int) -> np.ndarray:
        b = self.data[self.offsets[i]:self.offsets[i + 1]]
        if len(b) == SIZE * SIZE * 3:
            return np.asarray(b).reshape(SIZE, SIZE, 3)
        return np.asarray(Image.open(io.BytesIO(b.tobytes())))

    def batch(self, idx, pool: cf.Executor | None = None) -> np.ndarray:
        return np.stack(list((pool.map if pool else map)(self.__getitem__, idx)))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("task", choices=list(PREFIX))
    ap.add_argument("--zip", required=True)
    ap.add_argument("--split", required=True)
    ap.add_argument("--out", default=CACHE_DIR, type=pathlib.Path)
    a = ap.parse_args()
    if (a.out / f"{a.task}.npz").exists():
        raise FileExistsError(f"{a.out / a.task}: 이미 있는 캐시는 덮어쓰지 않는다")
    fold = pd.read_csv(a.split).set_index("id")["fold"]
    names = sorted(n for n in zipfile.ZipFile(a.zip).namelist() if n.startswith(PREFIX[a.task]) and n.endswith(".jpg"))
    ids = [pathlib.PurePosixPath(n).stem for n in names]
    f = fold.loc[[owner_of(a.task, i) for i in ids]].to_numpy()
    keep = [k for k in range(len(ids)) if f[k] != -1]
    print(f"사진 {len(ids):,}장, 최종 시험용 {len(ids) - len(keep):,}장 뺌, 남은 {len(keep):,}장", flush=True)
    a.out.mkdir(parents=True, exist_ok=True)
    local, hashes, sizes, jpeg = threading.local(), [], [], a.task == "adoption"

    def work(k: int):
        if not hasattr(local, "z"):
            local.z = zipfile.ZipFile(a.zip)  # 스레드마다 따로 연다
        x, h = shrink(local.z.read(names[k]))
        return encode(x, jpeg), h

    with cf.ThreadPoolExecutor(2) as ex, open(a.out / f"{a.task}.bin", "wb") as out:
        for b in range(0, len(keep), 512):
            for x, h in ex.map(work, keep[b:b + 512]):
                out.write(x)
                hashes.append(h), sizes.append(len(x))
            if b % 8192 == 0:
                print(b, flush=True)
    np.savez(a.out / f"{a.task}.npz", ids=np.array([ids[k] for k in keep]), owner=np.array([owner_of(a.task, ids[k]) for k in keep]), fold=f[keep],
             hashes=np.array(hashes, np.uint64), offsets=np.concatenate([[0], np.cumsum(sizes)]))
    print("끝", flush=True)


if __name__ == "__main__":
    main()

"""경계 입력 시험용 사진을 예시 사진에서 다시 만든다. 예시 사진을 바꾸면 돌린다: python -m app.tests.fixtures
app/tests/jpegs.json(서버의 사진 검사 시험이 쓰는 작은 JPEG들)도 다시 그린다.
bowl.jpg는 직접 그린 그릇 그림이다. food.jpg(동물이 없는 사진)는 폴더에 있으면 그대로 두고, 없으면 다른 그릇 그림으로 채운다."""
import base64
import io
import json
import pathlib

import numpy as np
from PIL import Image, ImageCms, ImageDraw, ImageFilter, ImageOps

from src.paths import ARTIFACTS
from src.phase2.duplicates import variant

OUT, SAMPLES = ARTIFACTS / "app/tmp/fixtures", pathlib.Path("app/www/samples")


def bowl(seed: int) -> Image.Image:
    """나무 탁자 위의 채소 그릇. 외부 사진 없이 그린다."""
    rng, (w, h) = np.random.default_rng(seed), (1200, 900)
    im = Image.fromarray((np.array([150, 105, 65]) + rng.normal(0, 14, (h, 1, 1))).clip(0, 255).astype(np.uint8).repeat(w, 1))
    d = ImageDraw.Draw(im)
    d.ellipse((200, 60, 1000, 860), fill=(235, 235, 228))
    d.ellipse((260, 120, 940, 800), fill=(214, 216, 205))
    for _ in range(420):
        a, r, s = rng.uniform(0, 6.283), 290 * rng.uniform() ** 0.5, rng.integers(14, 46)
        x, y = 600 + r * np.cos(a), 460 + r * np.sin(a)
        d.ellipse((x - s, y - s * 0.6, x + s, y + s * 0.6), fill=tuple(int(v) for v in rng.integers((40, 110, 20), (120, 200, 70))))
    im = im.filter(ImageFilter.GaussianBlur(1.5))
    return Image.fromarray((np.asarray(im, np.float32) + rng.normal(0, 6, (h, w, 1))).clip(0, 255).astype(np.uint8))


def jpegs() -> dict[str, str]:
    """압축 방법과 붙은 정보가 서로 다른 작은 그림들. 정보에는 PRIVATE라는 글자를 넣어 남았는지 본다."""
    im, exif = bowl(2029).resize((96, 72)), Image.Exif()
    exif[0x010E], exif[0x0112] = "PRIVATE", 6
    icc = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    icc = icc[:24] + bytes(12) + icc[36:]  # 만든 시각. 돌릴 때마다 파일이 달라지지 않게 비운다
    ways = {
        "baseline": {}, "progressive": {"progressive": True}, "no_subsampling": {"subsampling": 0}, "optimized": {"optimize": True}, "restart": {"restart_marker_blocks": 2},
        "progressive_restart": {"progressive": True, "restart_marker_rows": 1}, "tagged": {"exif": exif, "icc_profile": icc, "comment": "PRIVATE", "xmp": b"PRIVATE"}, "progressive_tagged": {"progressive": True, "exif": exif, "icc_profile": icc},
    }
    out = {k: (im, v) for k, v in ways.items()} | {"gray": (im.convert("L"), {}), "gray_progressive": (im.convert("L"), {"progressive": True}), "cmyk": (im.convert("CMYK"), {})}
    done = {}
    for k, (x, v) in out.items():
        b = io.BytesIO()
        x.save(b, "JPEG", quality=80, **v)
        done[k] = base64.b64encode(b.getvalue()).decode()
    return done


def main() -> None:
    pathlib.Path("app/tests/jpegs.json").write_text(json.dumps(jpegs(), indent=1) + "\n", encoding="utf-8")
    OUT.mkdir(parents=True, exist_ok=True)
    im = Image.open(SAMPLES / "oyen-2.jpg").convert("RGB")
    exif = Image.Exif()
    exif[0x0112] = 6  # 보는 쪽에서 시계 방향으로 90도 돌려야 바로 선다
    im.rotate(90, expand=True).save(OUT / "rotated.jpg", quality=95, exif=exif)
    im.resize((60, 40)).save(OUT / "tiny.jpg")
    k = Image.open(SAMPLES / "kopi-1.jpg").convert("RGB")
    w, h = k.size
    ImageOps.mirror(k.crop((int(w * 0.05), int(h * 0.05), int(w * 0.95), int(h * 0.95)))).save(OUT / "used.jpg", quality=70)
    (OUT / "shot.jpg").write_bytes(variant(k, "screenshot"))
    (OUT / "broken.jpg").write_bytes((SAMPLES / "oyen-1.jpg").read_bytes()[:200])
    (OUT / "notes.jpg").write_bytes(b"not a photo")
    bowl(2027).save(OUT / "bowl.jpg", quality=88)
    if not (OUT / "food.jpg").exists():
        bowl(2028).save(OUT / "food.jpg", quality=88)


if __name__ == "__main__":
    main()

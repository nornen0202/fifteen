"""측정용 자리표시 사진 8장을 직접 그린다(외부 사진 없음, 시드 2027).

휴대폰 사진과 해독 부담이 비슷하도록 3000x4000(12MP) JPEG로 만들고 질감 잡음을 넣는다.
사용: python spikes/tools/make_photos.py <출력 폴더>
"""
import pathlib
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W, H, N, SEED = 3000, 4000, 8, 2027


def draw(i: int, rng: np.random.Generator) -> Image.Image:
    small = rng.integers(40, 215, (6, 5, 3), dtype=np.uint8)
    im = Image.fromarray(small).resize((W, H), Image.BICUBIC)
    d = ImageDraw.Draw(im)
    fur = tuple(int(v) for v in rng.integers(70, 230, 3))
    dark = tuple(int(v * 0.6) for v in fur)
    cx, cy, r = W // 2 + int(rng.integers(-400, 400)), int(H * 0.42), int(rng.integers(650, 900))
    d.ellipse([cx - r, cy + r * 0.6, cx + r, cy + r * 3.0], fill=dark)
    for s in (-1, 1):
        if i % 2:  # 고양이: 뾰족한 귀
            d.polygon([(cx + s * r * 0.9, cy - r * 0.3), (cx + s * r * 0.8, cy - r * 1.4), (cx + s * r * 0.15, cy - r * 0.8)], fill=dark)
        else:  # 개: 처진 귀
            d.ellipse([cx + s * r * 0.95 - r * 0.3, cy - r * 0.7, cx + s * r * 0.95 + r * 0.3, cy + r * 0.8], fill=dark)
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=fur)
    for s in (-1, 1):
        ex = cx + s * r * 0.4
        d.ellipse([ex - 110, cy - 220, ex + 110, cy], fill="white")
        d.ellipse([ex - 65, cy - 180, ex + 65, cy - 40], fill="black")
    d.ellipse([cx - 90, cy + 130, cx + 90, cy + 250], fill=(40, 25, 25))
    d.arc([cx - 220, cy + 180, cx, cy + 420], 10, 170, fill=(40, 25, 25), width=22)
    d.arc([cx, cy + 180, cx + 220, cy + 420], 10, 170, fill=(40, 25, 25), width=22)
    a = np.asarray(im.filter(ImageFilter.GaussianBlur(2)), dtype=np.int16)
    a = a + rng.normal(0, 7, (H, W, 1)).astype(np.int16)
    return Image.fromarray(a.clip(0, 255).astype(np.uint8))


def main() -> None:
    out = pathlib.Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(SEED)
    for i in range(N):
        p = out / f"pet{i + 1}.jpg"
        draw(i, rng).save(p, quality=88)
        print(p.name, p.stat().st_size)


if __name__ == "__main__":
    main()

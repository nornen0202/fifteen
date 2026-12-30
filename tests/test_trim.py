"""여백 자르기 규칙(src/phase3/trim.py)"""
import io

import numpy as np
from PIL import Image

from src.phase2.duplicates import variant
from src.phase3.trim import box, photo_rect, pixels, query_sources, trimmed

R = np.random.default_rng(2027)


def noise(w, h):
    return Image.fromarray(R.integers(0, 256, (h // 60 + 1, w // 60 + 1, 3), np.uint8)).resize((w, h), Image.BICUBIC)


def small(im):
    return np.asarray(im.resize((224, 224), Image.BICUBIC))


def test_plain_photo_is_left_alone():
    assert box(small(noise(800, 600))) is None


def test_flat_image_and_tiny_rest_give_nothing():
    assert box(np.full((224, 224, 3), 90, np.uint8)) is None
    x = np.full((224, 224, 3), 90, np.uint8)
    x[100:120] = R.integers(0, 256, (20, 224, 3))  # 높이의 15%보다 작다
    assert box(x) is None


def test_screenshot_is_cut_back_to_the_photo():
    for w, h in ((900, 900), (1200, 700), (700, 1000)):
        im = noise(w, h)
        d = variant(im, "screenshot")
        s = Image.open(io.BytesIO(d))
        b = box(small(s.convert("RGB")))
        top, bottom = photo_rect(w, h)
        assert b[0] == 0 and b[2] == 224 and abs(b[1] / 224 - top) < 0.01 and abs(b[3] / 224 - bottom) < 0.01
        assert np.abs(trimmed(d, b).astype(int) - small(im).astype(int)).mean() < 12  # 같은 사진이 남는다


def test_side_bars_and_pixel_snapping():
    c = Image.new("RGB", (1600, 900), (0, 0, 0))
    c.paste(noise(600, 900), (500, 0))
    b = box(small(c))
    assert b[1] == 0 and b[3] == 224 and abs(b[0] - 70) <= 1 and abs(b[2] - 154) <= 1
    x0, y0, x1, y1 = pixels(b, 1600, 900)
    assert x0 % 8 == 0 and x1 % 8 == 0 and (y0, y1) == (0, 900) and 490 <= x0 <= 516 and 1084 <= x1 <= 1110  # 경계 한 줄(약 7px)은 섞인 색이라 남을 수 있다


def test_queries_never_touch_the_test_sources():
    class C:
        fold = np.repeat([0, 1, 2, 3, 4], 700)
    from src.phase2.duplicates import sources
    s, dev, final = sources(C.fold), query_sources(C, False), query_sources(C, True)
    assert set(C.fold[dev]) == {0, 1} and set(C.fold[final]) == {3} and len(final) == 300
    assert not set(final) & set(s["test"]) and not set(dev) & set(s["test"])

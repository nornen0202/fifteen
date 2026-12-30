"""기록된 결과(results/raw)를 공개할 모양으로 바꾼다. 측정값은 그대로 두고 대회 사진 번호, 내부 메시지 번호, 이 PC의 경로만 가린다.
공개용 사본(tools/public/make.py)과 노트북 입력(notebook/build.py)이 함께 쓴다. 저장소의 원래 기록은 고치지 않는다."""
import re

HIDDEN = "competition photo id removed"


def redact(name: str, b: bytes) -> bytes:
    """name은 results/raw 안의 파일 이름"""
    if name == "phase2_h1_final.json":
        return re.sub(rb'\s*"approved": "[^"]*",', b"", b)
    if name == "phase3_parity.json":
        return re.sub(rb'"[0-9a-f]{32}"', f'"{HIDDEN}"'.encode(), b)
    if name == "phase3_trim_parity.json":
        n = iter(range(1, 1000))
        return re.sub(rb'"[0-9a-f]{32}(-shot)?"', lambda m: f'"{HIDDEN} {next(n)}{(m[1] or b"").decode()}"'.encode(), b)
    if name == "reel_saved.json":
        return re.sub(rb"[A-Z]:/\S*/(?=reel\.mp4)", b"<artifacts>/videos/", b)
    return b

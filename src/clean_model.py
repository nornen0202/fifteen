"""모델 파일에서 내보내기 도구가 남긴 메모(호출 기록, 이름표)를 지운다. 호출 기록에는 내보낸 PC의 경로와 사용자 이름이 들어 있다.
가중치, 연산, 연결은 건드리지 않는다. 잠근 원본은 그대로 두고 새 파일을 쓴다. 해시가 달라지므로 app/www/model.lock.json에
새 해시(sha256)와 원본 해시(derived_from)를 함께 적는다. 앱에 싣는 파일은 이것으로 만들었다(docs/PROTOCOL-phase2.md, 2026-12-29).

사용: python -m src.clean_model <원본 onnx> <새 onnx>
"""
import pathlib
import sys

import numpy as np
import onnx


def clean(b: bytes) -> bytes:
    m = onnx.load_from_string(b)
    g = m.graph
    assert not m.functions and not any(a.HasField("g") or a.graphs for n in g.node for a in n.attribute), "안쪽 그래프는 다루지 않는다"
    for x in (m, g, *g.node, *g.input, *g.output, *g.value_info, *g.initializer):
        x.ClearField("metadata_props")
        x.ClearField("doc_string")
    onnx.checker.check_model(m)
    return m.SerializeToString(deterministic=True)


def same(a: bytes, b: bytes, n: int = 64) -> None:
    """메모 말고는 같은지 본다: 연산과 가중치의 바이트, 무작위 입력 n장의 출력 바이트"""
    import onnxruntime as ort

    x, y = onnx.load_from_string(a).graph, onnx.load_from_string(b).graph
    assert [(k.op_type, k.input, k.output, k.attribute) for k in x.node] == [(k.op_type, k.input, k.output, k.attribute) for k in y.node], "연산이 다르다"
    assert [(k.name, k.dims, k.data_type, onnx.numpy_helper.to_array(k).tobytes()) for k in x.initializer] == [(k.name, k.dims, k.data_type, onnx.numpy_helper.to_array(k).tobytes()) for k in y.initializer], "가중치가 다르다"
    so = ort.SessionOptions()
    so.intra_op_num_threads = 1
    s, t = (ort.InferenceSession(v, so, providers=["CPUExecutionProvider"]) for v in (a, b))
    rng = np.random.default_rng(2027)
    for _ in range(n):
        v = {"input": rng.normal(0, 1, (1, 3, 224, 224)).astype(np.float32)}
        assert s.run(None, v)[0].tobytes() == t.run(None, v)[0].tobytes(), "출력이 다르다"


if __name__ == "__main__":
    src, dst = map(pathlib.Path, sys.argv[1:3])
    assert src.resolve() != dst.resolve(), "원본에 덮어쓰지 않는다"
    a = src.read_bytes()
    b = clean(a)
    same(a, b)
    dst.write_bytes(b)
    print(f"{len(a):,} → {len(b):,}바이트. 연산, 가중치, 무작위 입력 64장의 출력이 같다")

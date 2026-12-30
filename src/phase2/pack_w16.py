"""fp32 ONNX의 큰 가중치만 fp16으로 저장하고, 그 뒤에 fp32로 바꾸는 Cast 노드를 넣는다.

onnxruntime이 세션을 만들 때 Cast를 미리 계산하므로 실행은 fp32로 한다. 계산 노드와 입출력 형식은 그대로다.
사용: python -m src.phase2.pack_w16 <모델>.fp32.onnx ...   (옆에 <모델>.w16.onnx를 쓴다)
"""
import pathlib
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

MIN_SIZE = 64  # 이보다 작은 상수(축, 눈금 등)는 줄여도 얻는 것이 없어 fp32로 둔다


def pack(model: onnx.ModelProto) -> onnx.ModelProto:
    out = onnx.ModelProto()
    out.CopyFrom(model)
    g, casts = out.graph, []
    for t in g.initializer:
        a = numpy_helper.to_array(t) if t.data_type == TensorProto.FLOAT else None
        if a is None or a.size < MIN_SIZE or np.abs(a).max() > np.finfo(np.float16).max:
            continue
        name = t.name
        t.CopyFrom(numpy_helper.from_array(a.astype(np.float16), name + "_w16"))
        casts.append(helper.make_node("Cast", [name + "_w16"], [name], name=name + "_to_fp32", to=TensorProto.FLOAT))
    nodes = [*casts, *g.node]
    del g.node[:]
    g.node.extend(nodes)
    onnx.checker.check_model(out)
    return out


def main() -> None:
    for f in map(pathlib.Path, sys.argv[1:]):
        o = f.with_name(f.name.replace(".fp32.onnx", ".w16.onnx"))
        assert o != f, f
        onnx.save(pack(onnx.load(f)), o)
        print(o.name, o.stat().st_size, f"fp32의 {o.stat().st_size / f.stat().st_size:.1%}")


if __name__ == "__main__":
    main()

"""지정한 인증 파일의 키를 이 프로세스의 환경 변수로만 넘겨 kaggle CLI를 실행한다.

키 값을 출력하거나 저장하지 않고, 인증 파일을 고치거나 옮기지 않는다.
사용: python src/data/kaggle_cli.py <인증 파일> <kaggle 인자 ...>
"""
import json
import os
import pathlib
import sys


def main() -> None:
    cred = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8-sig"))
    os.environ["KAGGLE_USERNAME"], os.environ["KAGGLE_KEY"] = cred["username"], cred["key"]
    del cred
    from kaggle.cli import main as cli_main

    sys.argv = ["kaggle", *sys.argv[2:]]
    cli_main()


if __name__ == "__main__":
    main()

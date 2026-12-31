# 공개용 노트북 (Kaggle에 비공개로 올림, 공개는 제출할 때)

`fifteen-cover-photo.ipynb`는 Kaggle CPU 환경에서 처음부터 끝까지 도는 노트북이다. 본문은 영어이고, 고칠 때는 `source.md`만 고친 뒤 다시 만든다.

```bash
python notebook/build.py ipynb                                   # source.md → ipynb (출력 없음)
python notebook/build.py inputs --artifacts <artifacts> --out <입력 폴더>   # 빈 폴더에만 만든다
python tools/public/make.py --check <입력 폴더>                    # 대회 번호·행·글·사진, 메시지 번호, PC 경로가 없는지
FUR_DATA=<대회 zip이나 폴더> FUR_MODEL=<입력 폴더> python -m nbconvert --to notebook --execute notebook/fifteen-cover-photo.ipynb --output-dir <폴더>
```

- 필요한 패키지: numpy, scipy, pandas, scikit-learn, lightgbm, onnxruntime, pillow(10.1 이상)는 `requirements.txt`의 버전으로 확인했다. psutil, ipython, 그리고 명령으로 돌릴 때의 ipykernel, nbconvert, nbclient는 거기에 없으므로 따로 설치한다.
- `inputs`는 이 PC의 중간 파일을 읽는다: 점수 계수(`heads/v4_d1_pool_h1.npz`), Open Images 사진의 특징값(`embeddings/v4_d1_pool/`), 브라우저가 낸 200장의 값(`app/parity/`). 저장소만으로는 입력 폴더를 만들 수 없다. 검사 도구 `tools/public/make.py`도 작업 저장소에만 있고 공개용 사본에는 없다.
- Kaggle에서는 환경 변수 없이 `/kaggle/input` 아래에서 대회 데이터와 입력 폴더를 찾는다. onnxruntime이 없으면 설치하므로 인터넷을 켜거나 wheel을 입력으로 붙인다.
- 입력 폴더에는 대회 번호가 없다. 분할과 사진 묶음은 `splits/folds.json`(번호를 정렬한 순서의 겹 번호 배열)이고, 노트북이 붙어 있는 대회 자료의 번호를 정렬해 행 수와 해시가 맞을 때만 잇는다. 폴더의 설명은 `input-README.md`(영어)다. Kaggle에는 비공개 데이터셋으로만 있다.
- 실행한 노트북과 HTML에는 대회 사진 다섯 장이 작게 들어간다. 저장소에는 출력 없는 파일만 둔다.

| 다시 계산하는 것 | 기록을 읽는 것(recorded) |
| --- | --- |
| Pawpularity 9,912장과 Adoption 개발용 50,125장의 특징, 기준선, 5겹, 최종 시험(잠근 파일로 같은 값 재현), 표지 모의 계산, 라벨 잡음, 2a의 PetFinder.my 쪽, 2b(변형본도 새로 만듦), 입양 모델, 브라우저 값과의 대조 | 교사와 증류 전 모델, 짝지은 차이, Open Images 사진의 특징값, 지각 해시 대조군, 여백 자르기, 합성 봇, 브라우저가 낸 200장의 값 |

확인한 결과(2026-12-28, 이 PC, CPU 스레드 4개):

| 환경 | 결과 |
| --- | --- |
| 새 가상 환경, 기록과 같은 버전 | 대조 91개 모두 셋째 자리까지 일치 |
| 위와 같은 환경, 대회 번호를 뺀 새 입력과 메모를 지운 모델(2026-12-29) | 대조 91개 모두 셋째 자리까지 일치 |
| Kaggle의 CPU 환경, 비공개 3판(2026-12-31. python 3.13.18, numpy 2.1.3, pandas 2.3.3, scikit-learn 1.6.1, lightgbm 4.6.0, onnxruntime 1.32.0, pillow 13.0.0) | 대조 91개 모두 셋째 자리까지 일치. 약 12분, 메모리 최대 1.4GB(1판에서 잰 값). 같은 날 9b절과 채점표의 글만 고친 4판도 끝까지 돌았다(대조 표는 다시 열어 보지 않음) |
| 옛 버전 조합(python 3.12, numpy 2.0.2, scikit-learn 1.5.2, lightgbm 4.5.0, onnxruntime 1.20.1, pillow 11.1.0) | 최종 시험 값은 모두 일치. 표지 모의 계산 17개와 사진 점수를 더한 입양 모델 2개가 셋째 자리에서 다름(가장 큰 차이 약 1%) |

실행한 노트북에는 대회 사진이 들어가 저장소에 두지 않으므로, 이 표의 결과에는 기록 파일이 없다.

두 환경의 차이는 사진을 풀고 추론할 때 끝자리가 달라지기 때문으로 보인다(원인을 따로 나눠 보지는 않았다). 그래서 마지막 칸은 버전이 기록과 같으면 전부 일치를 요구하고, 다르면 3% 안인지만 보고 차이를 적는다. 2026-12-31에 Kaggle의 실제 환경(CPU, 비공개)에서 끝까지 돌렸고 91개 모두 셋째 자리까지 같았다.

최종 시험 세 가지는 기록과 소수 셋째 자리까지 다르면 그 자리에서 멈춘다. 새 모델이나 문턱을 시험 분할에 대 보는 칸은 없다. Adoption의 최종 시험 구조자는 열지 않는다.

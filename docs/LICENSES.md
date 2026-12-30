# 쓰는 모델, 라이브러리, 데이터의 라이선스

2026-12-26에 확인했다. 새로 쓰는 것이 생기면 여기에 먼저 적는다. "작품 포함"은 최종 웹 앱에 실려 나갈 후보라는 뜻이다.

## 모델 가중치

| 이름 | 출처(고정 커밋) | 모델 카드의 라이선스 문구 | 작품 포함 |
| --- | --- | --- | --- |
| MobileNetV3-small 1.0 | [timm/mobilenetv3_small_100.lamb_in1k](https://huggingface.co/timm/mobilenetv3_small_100.lamb_in1k) `76b303e` | `license: apache-2.0` | 후보 |
| MobileNetV4-conv-small | [timm/mobilenetv4_conv_small.e2400_r224_in1k](https://huggingface.co/timm/mobilenetv4_conv_small.e2400_r224_in1k) `331fb80` | `license: apache-2.0` | 후보 |
| EfficientNet-Lite0 | [timm/tf_efficientnet_lite0.in1k](https://huggingface.co/timm/tf_efficientnet_lite0.in1k) `e074755` | `license: apache-2.0` | 후보 |
| DINOv2 ViT-S/14 | [timm/vit_small_patch14_dinov2.lvd142m](https://huggingface.co/timm/vit_small_patch14_dinov2.lvd142m) `4610ca1` | `license: apache-2.0` | 상한 비교, 중복 사진 찾기 |

앞의 세 가중치는 ImageNet-1k로 학습됐다고 모델 카드에 적혀 있다. 가중치 표기는 Apache 2.0이지만 ImageNet 사진 자체의 이용 조건은 별개다. 프로토콜의 기준은 가중치 표기이므로 허용으로 두고 위험으로만 적는다.

## 브라우저 라이브러리

| 이름, 버전 | 라이선스 | 출처 | 작품 포함 |
| --- | --- | --- | --- |
| onnxruntime-web 1.31.1 | MIT | [npm](https://www.npmjs.com/package/onnxruntime-web) | 후보 |
| mp4-muxer 5.2.2 | MIT | [npm](https://www.npmjs.com/package/mp4-muxer) | 후보. npm에 지원 종료(deprecated)로 표시됨 |
| qrcode-generator 2.0.4 | MIT | [npm](https://www.npmjs.com/package/qrcode-generator) | 예(QR 만들기) |
| jsQR 1.4.0 | Apache-2.0 | [npm](https://www.npmjs.com/package/jsqr) | 아니요(시험에서 QR 읽기) |
| puppeteer-core 26.3.0 | Apache-2.0 | [npm](https://www.npmjs.com/package/puppeteer-core) | 아니요(측정 전용) |

2026-12-28에 npm의 `license` 칸으로 qrcode-generator와 jsQR을 확인했다.

## 로컬 서버 도구 (작품에 싣지 않음)

2026-12-28에 설치된 패키지의 `license` 칸으로 확인했다. 서버 코드(`app/server/worker.js`)는 라이브러리를 쓰지 않는다.

| 이름, 버전 | 라이선스 | 쓰임 |
| --- | --- | --- |
| miniflare 5.20261217.1 | MIT | Workers, D1, KV를 이 PC에서 흉내 낸다 |
| workerd 1.20261217.1, `@cloudflare/workerd-windows-64` | Apache-2.0 | Workers 런타임. 실행 파일은 `artifacts/app/tools/`에 둔다 |
| undici 8.13.1, ws 8.23.4, zod 4.6.7, youch 4.1.0-beta.10, `@cspotcode/source-map-support` 0.8.1 | MIT | miniflare의 의존성. ws는 휴대폰 시험(`app/tests/phone-page.mjs`)에서도 쓴다 |
| sharp 0.35.5 | Apache-2.0 | miniflare의 의존성. 부르지 않는다 |
| **wrangler 4.177.0**(2026-12-29 추가, 개발 의존성, 판 고정) | MIT OR Apache-2.0 | 배포 도구. 배포와 운영 명령에 쓴다. 작품에는 들어가지 않는다 |
| `@cloudflare/kv-asset-handler` 0.5.1, `@cloudflare/unenv-preset` 2.16.2 | MIT OR Apache-2.0 | wrangler의 의존성 |
| esbuild 0.28.2(`@esbuild/win32-x64` 포함), chalk 5.3.0, path-to-regexp 6.3.0, pathe 2.0.3, unenv 2.0.0-rc.24, `@types/yargs` 17.0.24, `@types/yargs-parser` 21.0.3 | MIT | wrangler의 의존성. esbuild 실행 파일은 `artifacts/app/tools/`에 둔다 |
| dotenv 16.3.1 | BSD-2-Clause | wrangler의 의존성 |
| devtools-protocol 0.0.1756183 | BSD-3-Clause | wrangler와 puppeteer-core의 의존성 |

쓰지 않음: sharp의 플랫폼 바이너리(`@img/sharp-*`)는 `Apache-2.0 AND LGPL-3.0-or-later`라 `.npmrc`의 `omit=optional`로 받지 않는다. miniflare를 따라온 작은 패키지에는 ISC(semver)가 있다. 개발 PC에만 있고 작품에는 들어가지 않는다.

## 글꼴 (작품 포함)

| 이름 | 라이선스 | 출처 |
| --- | --- | --- |
| Gabarito Variable(라틴) | OFL-1.1 | [@fontsource-variable/gabarito 6.0.0](https://www.npmjs.com/package/@fontsource-variable/gabarito) |
| Hanken Grotesk Variable(라틴) | OFL-1.1 | [@fontsource-variable/hanken-grotesk 6.0.1](https://www.npmjs.com/package/@fontsource-variable/hanken-grotesk) |

글꼴 파일과 라이선스 원문은 `app/www/fonts/`에 함께 둔다. 외부 주소에서 부르지 않는다. 글꼴 자체의 이름과 파일은 바꾸지 않았다.

쓰지 않음: mediabunny 1.66.8은 mp4-muxer의 후속작이지만 MPL-2.0이라 프로토콜의 허용 목록(CC0, CC BY, MIT, Apache 2.0, BSD)에 없다. 상업 이용은 가능하고, 이 라이브러리의 파일을 고쳐 배포하면 그 파일의 소스를 공개해야 하는 조건이 붙는다.

## 파이썬 라이브러리 (학습, 분석, 내보내기 전용)

| 라이선스 | 이름과 버전 |
| --- | --- |
| Apache-2.0 | timm 1.0.32, safetensors 0.8.0, onnx 1.24.0, kaggle 2.2.6 |
| MIT | onnxruntime 1.32.0, onnxscript 0.7.2, onnxconverter-common 1.16.0, lightgbm 4.7.0, pytest 9.2.0 |
| BSD | torchvision 0.29.2, pandas 3.1.2, scipy 1.18.1, scikit-learn 1.10.0 |
| MIT-CMU | pillow 13.0.0 |
| 복합(패키지 표기 그대로) | torch 2.16.0(Apache-2.0, BSD, BSL-1.0, ISC, MIT, Zlib), numpy 2.5.5(BSD-3-Clause, 0BSD, MIT, Zlib, CC0-1.0) |

각 패키지의 메타데이터에서 확인했다. 작품에는 싣지 않는다.

### 공개용 노트북을 돌리는 도구 (2026-12-28 추가)

노트북(`notebook/`)이 새로 부르는 것은 psutil 7.2.2와 IPython 9.19.1(둘 다 BSD-3-Clause)뿐이다. 이 PC에서 실행하고 HTML로 바꾸는 데 ipykernel 7.4.0, nbconvert 7.18.0, nbformat 5.11.1, nbclient 0.11.0(모두 BSD-3-Clause)을 쓴다. 이 도구들의 의존성 중 defusedxml 0.7.1과 typing_extensions 4.16.0은 PSF 라이선스다. 로컬 실행 도구일 뿐 저장소나 작품에 싣지 않는다.

쓰지 않음: matplotlib은 PSF 계열 라이선스라 프로토콜의 허용 목록에 없다. 그림은 노트북이 직접 쓴 SVG로 그린다.

### 영상 초벌을 만드는 도구와 사진 (2026-12-28 추가)

`video/`는 앱에서 이미 쓰는 것만 쓴다: puppeteer-core(녹화), Chrome의 WebCodecs와 mp4-muxer(합성과 압축), jsQR(QR 확인), 앱의 두 글꼴. 새로 설치한 것은 없다.

| 이름 | 라이선스 | 쓰임 |
| --- | --- | --- |
| ffmpeg, ffprobe n8.1.2(BtbN `win64-lgpl` 빌드) | LGPL-3.0(같은 폴더의 `LICENSE.txt`, `BUILD_INFO.txt`) | 이 PC에 있던 실행 파일. 장면 이어 붙이기(다시 압축하지 않음), 프레임 뽑기, 앱 시험의 영상 확인. 프로토콜의 허용 목록에는 없지만 로컬 도구일 뿐 저장소와 작품에 싣지 않는다 |

영상에만 나오는 사진이 한 장 있다(반려동물이 없는 사진): [ο μαιντανο : parsley](https://www.flickr.com/photos/dullhunk/6233842848), [Duncan Hull](https://www.flickr.com/people/dullhunk/), Open Images `00385794700c832e`, [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/). 2026-12-28에 원본 페이지에서 확인했다. 앱에는 싣지 않는다.

영상 2판과 3판의 주인공은 앱의 예시(Oyen, Kopi)에 없는 동물이다(3판의 반려인 장면에는 예시 Kopi가 도움받는 동물로 나온다). Open Images V7 train에서 저작자와 제목이 같은 묶음을 고르고 무늬를 눈으로 비교해 같은 동물로 판단했다. 원본 페이지 9개를 로그인 없이 한 장씩 열어, 페이지의 검색 엔진용 정보(`ImageObject.license`)가 모두 CC BY 2.0인 것을 확인했다. 이름(Kelabu, Domino)과 이야기는 지어낸 것이다. 사진 파일은 저장소와 배포 묶음에 넣지 않고 산출물 폴더의 `video/photos/`에 둔다. 5판부터는 공개한 데모에서 영상을 찍으므로 Kelabu 사진 다섯 장이 고정한 후원 페이지에 2027년 4월 30일까지 올라가 있고, 앱의 'Photo credits'(`#/how/credits`)에 저작자를 적었다. 대회 사진이나 우리가 나눈 시험 분할의 사진이 아니다.

| 파일 | 제목과 원본 | 저작자 | Open Images ID | 지금 표시된 라이선스 | 확인한 날 |
| --- | --- | --- | --- | --- | --- |
| `kelabu-1.jpg` | [Misty](https://www.flickr.com/photos/x1brett/11650402635) | [Brett Jordan](https://www.flickr.com/people/x1brett/) | `d586d74b050c236a` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |
| `kelabu-2.jpg` | [Misty](https://www.flickr.com/photos/x1brett/15953442337) | [Brett Jordan](https://www.flickr.com/people/x1brett/) | `059e08aa861d02bf` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |
| `kelabu-3.jpg` | [Misty](https://www.flickr.com/photos/x1brett/11629432155) | [Brett Jordan](https://www.flickr.com/people/x1brett/) | `fb9d87619eab8517` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |
| `kelabu-4.jpg` | [Misty](https://www.flickr.com/photos/x1brett/11650771404) | [Brett Jordan](https://www.flickr.com/people/x1brett/) | `d34f40c01043edcc` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |
| `kelabu-5.jpg` | [Misty](https://www.flickr.com/photos/x1brett/16138449762) | [Brett Jordan](https://www.flickr.com/people/x1brett/) | `e8ef204eb1271857` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |
| `domino-1.jpg` | [Angie](https://www.flickr.com/photos/blumenbiene/13587791423) | [Maja Dumat](https://www.flickr.com/people/blumenbiene/) | `d8fd9fe44685cbe2` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |
| `domino-2.jpg` | [Angie](https://www.flickr.com/photos/blumenbiene/10764359984) | [Maja Dumat](https://www.flickr.com/people/blumenbiene/) | `d46aad7c72c0efef` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |
| `domino-3.jpg` | [Dalmatiner Angie](https://www.flickr.com/photos/blumenbiene/7649937520) | [Maja Dumat](https://www.flickr.com/people/blumenbiene/) | `005970d29c7a4adb` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |
| `domino-4.jpg` | [Dalmatiner Angie](https://www.flickr.com/photos/blumenbiene/7649956710) | [Maja Dumat](https://www.flickr.com/people/blumenbiene/) | `ce163a0fb7de89c6` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |

## 데이터

| 이름 | 출처 | 라이선스 문구 | 저장 위치 |
| --- | --- | --- | --- |
| Karlan & List (2007) 매칭 기부 실험 | 원 등록: [doi:10.7910/DVN/27853](https://doi.org/10.7910/DVN/27853) | DataCite 등록 정보: "Creative Commons Zero v1.0 Universal" (`cc0-1.0`), 버전 4.2 | `data/external/karlan_list_2007/` (git 제외) |
| Gneezy, Keenan, Gneezy (2014) 운영비 실험 | [doi:10.7910/DVN/27366](https://doi.org/10.7910/DVN/27366) | DataCite 등록 정보: "Creative Commons Zero v1.0 Universal" (`cc0-1.0`), 버전 1.0 | 받지 못함(`results/phase1-spike.md` C절) |
| PetFinder.my - AI Fur Good 대회 데이터 | Kaggle `petfinder-ai-fur-good` | 대회와 비상업 용도만, 재배포 금지(대회 규정) | `data/competition/` (git 제외) |
| Open Images V7 사진 4,810장(2a 3,034장, 같은 출처 대조군 200장, 2판 개·고양이 1,096장, 화면 구도 480장 중 300장 사용), 라벨, 사람이 그린 상자(`oidv5-{validation,test}-annotations-bbox.csv`, 2026-12-28 받음) | [공식 설명 페이지](https://storage.googleapis.com/openimages/web/factsfigures_v7.html), 사진은 공개 S3 `open-images-dataset` | "The annotations are licensed by Google LLC under CC BY 4.0 license. The images are listed as having a CC BY 2.0 license."(2026-12-26 확인). 사진별 표기도 모두 CC BY 2.0 | `data/external/openimages/` (git 제외) |
| 측정용 사진 8장 | `spikes/tools/make_photos.py`로 직접 그림 | 외부 자료 없음 | `artifacts/photos/` (git 제외) |

Karlan & List 파일은 Harvard Dataverse가 자동 접속을 막고 있어서 스탠퍼드 GSB의 공개 저장소 [gsbDBI/ExperimentData](https://github.com/gsbDBI/ExperimentData)(커밋 `b816de3`)에 있는 사본 `AER merged.dta`를 받았다. 이 저장소 자체에는 라이선스 표기가 없고 CC0는 원 등록 자료의 표기다. Dataverse의 원본과 해시를 맞춰 보지는 못했다(미확인). 논문 표 2A의 수치는 모두 일치한다(`results/phase1-spike.md` C절, `results/raw/karlan_list.json`).

Open Images의 사진 라이선스는 구글이 보증하지 않는다. 원문: "Note: while we tried to identify images that are licensed under a Creative Commons Attribution license, we make no representations or warranties regarding the license status of each image and you should verify the license for each image yourself." 원본 페이지를 하나씩 확인하지는 않았다(미확인). 학습과 평가에만 쓰고, 아래 '앱에 싣는 예시 사진' 9장 말고는 사진을 다시 배포하지 않는다. 사진별 저작자, 제목, 원본 주소, 라이선스 목록은 `data/external/openimages/`의 `credits.csv`, `credits_pets.csv`, `credits_pets2.csv`, `framing/credits_framing.csv`(화면 구도에 쓴 300장)에 있고, 사진 ID 목록은 `splits/`의 `h4_openimages.csv`, `h4_openimages_pets.csv`, `h4_openimages_pets2.csv`, `h6_openimages_boxes.csv`에 있다. 화면 구도의 눈 확인용 그림(`artifacts/app/framing/`)도 이 PC에만 두고 올리지 않는다.

## 앱에 싣는 예시 사진 (작품 포함)

Open Images V7 train의 고양이 한 마리(5장)와 개 한 마리(4장)다. 묶음마다 저작자가 한 명이고, 제목의 이름과 무늬를 보고 같은 동물로 판단했다. 메타데이터의 라이선스는 모두 [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/)이다. 앱의 "How it works" 화면에도 저작자와 원본 주소를 적었다. 원본을 품질 80의 JPEG로 다시 압축했고, 영상에서는 잘라 쓴다. 앱에서 쓰는 이름과 이야기는 지어낸 것이다.

**2026-12-28에 원본 페이지 9개를 로그인 없이 한 장씩 확인했다. 9장 모두 지금도 CC BY 2.0이고, 제목과 저작자도 아래 표와 같다.** 페이지가 화면에 거는 라이선스 링크와 검색 엔진용 정보(`ImageObject.license`)가 둘 다 `creativecommons.org/licenses/by/2.0/`이었다. 라이선스는 저작자가 나중에 바꿀 수 있으므로 공개 직전에 한 번 더 본다. 다르거나 페이지가 없으면 그 사진을 바꾼다. 대회 사진은 앱에 넣지 않았다.

| 파일(`app/www/samples/`) | 제목과 원본 | 저작자 | Open Images ID | 지금 표시된 라이선스 | 확인한 날 |
| --- | --- | --- | --- | --- | --- |
| `oyen-1.jpg` | [Gillie in the kitchen](https://www.flickr.com/photos/photofarmer/445482938) | [Dwight Sipler](https://www.flickr.com/people/photofarmer/) | `7442c07895cabc58` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |
| `oyen-2.jpg` | [Gillie resting](https://www.flickr.com/photos/photofarmer/2550675385) | [Dwight Sipler](https://www.flickr.com/people/photofarmer/) | `02bbe2d96610e514` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |
| `oyen-3.jpg` | [Gillie on porch](https://www.flickr.com/photos/photofarmer/366251850) | [Dwight Sipler](https://www.flickr.com/people/photofarmer/) | `1623f91d2675862d` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |
| `oyen-4.jpg` | [Gillie enjoying his nap](https://www.flickr.com/photos/photofarmer/1934140391) | [Dwight Sipler](https://www.flickr.com/people/photofarmer/) | `018bafef4b3ca0c6` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |
| `oyen-5.jpg` | [Gillie on the greenhouse](https://www.flickr.com/photos/photofarmer/485186904) | [Dwight Sipler](https://www.flickr.com/people/photofarmer/) | `accdf5ae85130d68` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |
| `kopi-1.jpg` | [Cairo @ 1st & St. Chas](https://www.flickr.com/photos/derek_b/4691623913/) | [Derek Bridges](https://www.flickr.com/people/derek_b/) | `e137ac73004946f1` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |
| `kopi-2.jpg` | [Cairo](https://www.flickr.com/photos/derek_b/4755058686) | [Derek Bridges](https://www.flickr.com/people/derek_b/) | `cff147a12d6e8adf` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |
| `kopi-3.jpg` | [Cairo_1](https://www.flickr.com/photos/derek_b/4414041972) | [Derek Bridges](https://www.flickr.com/people/derek_b/) | `39364dd542014cfa` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |
| `kopi-4.jpg` | [Cairo_5](https://www.flickr.com/photos/derek_b/5275985262/) | [Derek Bridges](https://www.flickr.com/people/derek_b/) | `813f57acedde07d1` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 2026-12-28 |

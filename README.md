# Fifteen

Phone photos of a shelter animal in, a 15-second vertical reel for one priced need out, with a QR code to a giving page and a public ledger. The photos are checked and the video is made in the browser. A browser that can't encode the video offers an image card instead. The QR code is added only once the giving page is online.

This is an entry for the Kaggle hackathon *PetFinder.my - AI Fur Good*. It isn't connected to PetFinder.my.

**Every payment, the shelter, the sponsor and the animals' stories are simulated.** No real money moves.

Live demo: https://fifteen.petreel.workers.dev (until 30 April 2027). It runs on Cloudflare's free plan and accepts 100 new pages a day. Everything below runs on your own computer.

## Run it

You need Node.js 22 or newer and Google Chrome.

```bash
npm ci --include=optional
node app/serve.mjs            # http://localhost:8780/
```

`--include=optional` matters: `.npmrc` leaves optional packages out, and the local server needs one of them (`workerd`, the Cloudflare Workers runtime). It also brings in sharp's prebuilt binary, which is LGPL. We don't call it or ship it.

The server listens on 127.0.0.1 only. Pages, gifts and photos are stored in `artifacts/app/server-state/`.

## Test it

The tests also need Python 3.14 and `ffmpeg` and `ffprobe` on the PATH. If ffmpeg is somewhere else, set `FFMPEG_DIR` to its folder.

```bash
python -m venv .venv && . .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt --extra-index-url https://download.pytorch.org/whl/cpu   # the CPU build of torch
python -m app.tests.fixtures                      # test photos, made from the sample photos and drawings
python spikes/tools/make_photos.py artifacts/photos   # eight drawn 12-megapixel photos

python -m pytest -q
node --test app/tests/server.test.mjs app/tests/holes.test.mjs app/tests/unit.test.mjs app/tests/guard.test.mjs app/tests/ops.test.mjs tests/preprocess.test.mjs
node app/tests/flow.mjs       # also: pet, two, blocked, edge, widths, frames, phone
```

`flow.mjs` and the others in that line drive a real, invisible Chrome through whole journeys. `phone.mjs` uses a stand-in for `adb`. `live.mjs` and `live_cpu.mjs` check our deployed demo and need our Cloudflare login. Two scripts talk to a real Android phone over `adb`, so run them only if you mean to: `app/tests/phone_walk.mjs` and `app/bench/phone.mjs`.

Some tests skip themselves here because they need files we can't share. `app/tests/parity.py`, `parity.mjs`, `trim_parity.py` and `trim_parity.mjs` need the competition photos. In our own run `trim_parity` misses its target: on 11 of 400 images (none of the 200 originals, 11 of the 200 screenshots) the browser's crop differs from Python's by one row of pixels, and on 5 of them the feature vectors end up further apart than we allow (1.25%, against a limit of 1%). The reused-photo answer was the same for all 200 screenshots (`results/raw/phase3_trim_parity.json`).

## Get the data

**None of the competition data is in this repository**, and its rules don't allow anyone to redistribute it. To retrain or re-measure anything:

1. Accept the rules on Kaggle, then `kaggle competitions download -c petfinder-ai-fur-good -p data/competition`. Unzip it too: `python -m zipfile -e data/competition/petfinder-ai-fur-good.zip data/competition`. Some scripts read the zip and others read the folders. `<adoption train.csv>` below is `petfinder-adoption-prediction/train/train.csv`, and the Pawpularity one is `petfinder-pawpularity-score/train.csv`.
2. The two split files hold competition photo and listing IDs, so they're left out too. `splits/folds.json` holds the same splits without IDs: one fold number per row, in the order of the sorted IDs. These commands put the IDs back, and stop if your copy of the data has different rows:

   ```bash
   python -m src.validation.folds restore adoption --train-csv <adoption train.csv> --out splits/adoption.csv
   python -m src.validation.folds restore pawpularity --train-csv <pawpularity train.csv> --out splits/pawpularity.csv --groups-out <groups.csv>
   ```

   The commands that first made them, with the same fixed seed, are below. You can't run the second one from this copy alone: `dinov2_s.fp32.onnx` is DINOv2 ViT-S/14 (`timm/vit_small_patch14_dinov2.lvd142m`, 224 px) exported to ONNX, and neither the file nor our export script is here.

   ```bash
   python -m src.validation.splits adoption --train-csv <adoption train.csv> --out splits/adoption.csv
   python -m src.validation.dup_features --images <pawpularity train folder> --model <dinov2_s.fp32.onnx> --out <features.npz>
   python -m src.validation.groups --features <features.npz> --cos 0.86 --hash 6 --out <groups.csv>
   python -m src.validation.splits pawpularity --train-csv <pawpularity train.csv> --groups-csv <groups.csv> --out splits/pawpularity.csv
   ```

3. Open Images photos (CC BY 2.0 as listed) are fetched by ID: `python -m src.data.openimages fetch --list splits/h4_openimages.csv --out <folder>`.

### What you can't rebuild from this copy

- **Retraining the model.** `src/phase2/distill.py` needs the starting weights (`--weights`, a folder per model with `model.safetensors` and `config.json` from the `timm` pages listed in `docs/LICENSES.md`) and the larger model's outputs (`src/validation/embed.py`), which come from the same missing `dinov2_s.fp32.onnx`. Nothing here prepares those files.
- **The notebook's input folder.** `notebook/build.py inputs` reads files that only our computer has: the score layer, the features of the Open Images photos and the browser's output for 200 photos. We haven't published the folder yet, so for now the notebook can be read here but not run.
- **The posting bots.** `app/bots/bots.mjs` reads photo features that `python -m app.bots.photos` makes from the competition photos and our saved features.
- **Five measurements that only run on Windows:** `app/tests/cost.mjs time`, `app/bench/framing.mjs time` and `apptime`, `app/tests/server_cost.mjs` and `src/validation/dup_report.py`. They use PowerShell, a Windows call that slows the processor, or a Windows font.

Once you have the input folder, running the notebook also needs `pip install psutil ipython ipykernel nbconvert nbclient`.

Each script starts with its own usage line. Data goes in `data/` and models in `artifacts/`. `FIFTEEN_DATA`, `FIFTEEN_ARTIFACTS` and `PETFINDER_CACHE` move them.

## What's where

| Folder | What it holds |
| --- | --- |
| `app/www/` | The web app: plain JavaScript modules, no build step |
| `app/server/` | The server (a Cloudflare Worker with D1 and KV) and the commands to deploy and run it |
| `app/tests/`, `tests/` | Tests |
| `app/bench/`, `app/bots/` | Speed and framing measurements, the made-up posting bots |
| `artifacts/app/model/` | The 5.0 MB model and its linear layers. `app/www/model.lock.json` holds their hashes, and the app refuses other files. We removed the export tool's debug notes from the tested `model.onnx` with `src/clean_model.py`. `results/raw/` names the original by its hash, `d6c3f719…`, which the lock file keeps as `derived_from`. Weights, operations and outputs are the same |
| `src/` | Training, evaluation and the cost model |
| `results/raw/` | Recorded results, straight from the scripts. We took out a few competition photo IDs, a local path and an internal message number |
| `splits/` | Which photos went into which split. Competition rows are listed without IDs (`folds.json`) |
| `notebook/` | The public notebook. It needs the competition data and an input folder we haven't published yet |
| `docs/` | How the app, server, costs and bot tests work |

Comments and `docs/` are in Korean. The app, this page and the notebook are in English. Some comments and docs name working notes (`docs/PROTOCOL.md`, `docs/strategy.md`, `docs/DEPLOY.md`, `results/*.md`) that aren't in this copy.

## Limits

- No real donor or shelter has used it. We don't know whether a reel raises more than a photo and a button.
- The model's score comes from page views of old listings, not gifts or adoptions. On the held-out test its typical error was 18.40 points against a target of 18.5, and the 95% interval (17.54 to 19.27) goes above the target.
- The "is this a pet?" check missed its target: it wrongly flagged 5.4% of pets from one of two sources, against 5% allowed. The app warns and never blocks.
- The reused-photo check found 99.6% of copies we altered in seven ways, with 0.9% false alarms. Those seven don't include screenshots: before we added border trimming, it found 44.8% of 500 screenshots we simulated. We have no final-test result for the check with trimming, and none for screenshots from real phones. Its numbers come from the visitor's device, so a changed browser could fool it.
- The rules that look for scripted posting caught none of the 100 simulated runs that used a new device for every made-up shelter.
- Speed was measured on one high-end phone. We haven't tried a mid-range one.

## Licences

- **Code:** Apache License 2.0, in `LICENSE`.
- **Model files:** see `NOTICE`. They were trained on competition data, which is for the competition and non-commercial use.
- **Sample photos:** CC BY 2.0, credited one by one in `PHOTO-CREDITS.md`.
- **Fonts:** SIL Open Font License 1.1, texts in `app/www/fonts/`.
- **Everything else we use:** `docs/LICENSES.md`.

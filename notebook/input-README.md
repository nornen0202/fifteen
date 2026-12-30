# Inputs for the notebook "Which photo goes first?"

Attach this folder together with the competition data *PetFinder.my - AI Fur Good*. It holds no competition photos, scores, text or IDs.

| File | What it is |
| --- | --- |
| `model.onnx` | The locked 5.0 MB network. It's the tested file without the notes its export tool had left in it; weights and operations are the same |
| `heads.bin`, `score_head.npz` | The linear layers on top, as the app loads them and as they were fitted |
| `model.lock.json` | Hashes of the files above, two thresholds. `derived_from` is the hash of the tested original |
| `folds.json` | The splits, without IDs: for the competition IDs in sorted order, one fold number per row (-1 is the final test) and, for Pawpularity, the position of the first photo of each near-duplicate group. The row count and a SHA-256 of the sorted IDs show whether it fits your copy of the data |
| `browser_200.npz` | What the app's browser code produced for 200 development photos: feature vectors and predicted scores. `at` is each photo's position among the sorted IDs |
| `openimages_test_features.npz` | Feature vectors of 1,423 Open Images V7 test photos, with their IDs and categories. The photos themselves are not included |
| `recorded.json` | Recorded results and the command behind each. A few competition photo IDs and an internal message number were taken out, so the `sha256` of those records is that of the original file |

The network was trained on the competition's photos, whose data is for the competition and non-commercial use. It started from `timm/mobilenetv4_conv_small.e2400_r224_in1k` and learned from `timm/vit_small_patch14_dinov2.lvd142m` (both Apache-2.0). Open Images annotations are licensed by Google LLC under CC BY 4.0.

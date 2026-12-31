# Which photo goes first?

**A small cover-photo picker for shelter pets, tested the slow way**

A shelter volunteer has a handful of phone photos of one animal and a few minutes. Our app turns those photos into a 15-second vertical video that ends with a QR code for a small, specific request, and keeps a public record of each simulated gift. The video needs a first frame. That is the main job of the model in this notebook.

The network runs inside the browser and is used for three things:

1. **Suggesting a cover.** It scores each photo for appeal and proposes the highest one that looks like a cat or a dog. The volunteer can overrule it.
2. **Warning** when a photo does not look like a cat or a dog. It never blocks.
3. **Flagging photos that look already used.** The person who made the page is told, visitors see a note that a photo looks similar, and nothing is blocked.

The app also uses it to aim wide photos at the animal, although that missed its target (section 9b).

This notebook recomputes the evidence for those three jobs, including the parts that did not work. Two things to know before reading:

- The scores come from the Pawpularity data, which was derived from page-view statistics of past listings. Nothing here shows that changing a photo changes views, donations or adoptions.
- Everything marked **recomputed** is calculated below from the competition photos. Everything marked **recorded** is read from a results file, because it needed hours of training or photos we may not redistribute. The command behind each recorded file is listed at the end.

```python
import base64, hashlib, html, importlib.metadata, io, json, os, pathlib, subprocess, sys, threading, time, zipfile
from concurrent.futures import ThreadPoolExecutor

try:
    import onnxruntime as ort
except ImportError:  # not part of every image; needs internet, or a wheel attached as an input
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "onnxruntime"], check=True)
    import onnxruntime as ort
import lightgbm as lgb
import numpy as np
import pandas as pd
import psutil
from IPython.display import HTML, Markdown, display
from PIL import Image, ImageDraw, ImageEnhance, ImageOps
from scipy.fft import dctn
from sklearn.linear_model import Ridge
from sklearn.metrics import cohen_kappa_score
from sklearn.preprocessing import StandardScaler

START, SEED, TEST = time.time(), 2027, -1
WORKERS = min(4, os.cpu_count())


def find(marker, env):
    """Folder (or zip) holding the input: an environment variable if set, otherwise a search under /kaggle/input."""
    if os.environ.get(env):
        return pathlib.Path(os.environ[env])
    for depth in range(5):
        for hit in pathlib.Path("/kaggle/input").glob("*/" * depth + marker):
            return hit.parents[marker.count("/")]
    raise FileNotFoundError(f"attach the input that contains {marker}, or set {env}")


class Files:
    """Read the competition data from a folder or straight from the zip."""
    def __init__(self, root):
        self.root, self.local = root, threading.local()

    def zip(self):
        if not hasattr(self.local, "z"):
            self.local.z = zipfile.ZipFile(self.root)  # one handle per thread
        return self.local.z

    def read(self, name):
        return self.zip().read(name) if self.root.suffix == ".zip" else (self.root / name).read_bytes()

    def names(self, folder):
        if self.root.suffix == ".zip":
            return sorted(n for n in self.zip().namelist() if n.startswith(folder + "/") and n.endswith(".jpg"))
        return sorted(f"{folder}/{n}" for n in os.listdir(self.root / folder) if n.endswith(".jpg"))

    def csv(self, name):
        return pd.read_csv(io.BytesIO(self.read(name)))


DATA = Files(find("petfinder-pawpularity-score/train.csv", "FUR_DATA"))
OURS = find("model.lock.json", "FUR_MODEL")
RECORD = json.loads((OURS / "recorded.json").read_text(encoding="utf-8"))
LOCK = json.loads((OURS / "model.lock.json").read_text())
recorded = lambda name: RECORD[name]["data"]
sha256 = lambda name: hashlib.sha256((OURS / name).read_bytes()).hexdigest()
assert sha256("model.onnx") == LOCK["files"]["model.onnx"]["sha256"]
assert sha256("heads.bin") == LOCK["files"]["heads.bin"]["sha256"]
assert sha256("score_head.npz") == LOCK["score"]["head_npz_sha256"]
```

```python
CHECKS, CLOCK = [], [("start", START)]


def say(text):
    display(Markdown(text))


def check(what, got, want, final=False):
    """Compare a recomputed number with the recorded one, to three decimals. A final test that differs stops the notebook."""
    ok = abs(float(got) - float(want)) < 5e-4
    CHECKS.append({"number": what, "recomputed": float(got), "recorded": float(want), "same to 3 decimals": ok})
    if final and not ok:
        raise RuntimeError(f"{what}: {got} differs from the recorded {want}. A final test may only be reproduced, so stop here.")


def lap(section):
    CLOCK.append((section, time.time()))


def table(rows, columns):
    say("\n".join(["| " + " | ".join(r) + " |" for r in [columns, ["---"] * len(columns), *[[str(c) for c in row] for row in rows]]]))


INK, SOFT, GRID, BLUE = "#191919", "#666666", "#e4e4e4", "#257de0"
FIGURES = []


def figure(title, body, width, height, note=""):
    """Plain SVG on a white card, so the notebook needs no plotting library. The title states the one thing to read off."""
    FIGURES.append(title)
    t = html.escape(f"Figure {len(FIGURES)}. {title}")
    display(HTML(f'<div style="background:#fff;padding:14px 16px;max-width:{width + 32}px;font-family:system-ui,sans-serif;color:{INK}"><div style="font-weight:600;font-size:16px;margin-bottom:8px">{t}</div>'
                 f'<svg viewBox="0 0 {width} {height}" width="100%" role="img" aria-label="{t}" font-family="system-ui,sans-serif" font-size="13">{body}</svg><div style="font-size:12.5px;color:{SOFT};margin-top:6px">{note}</div></div>'))


def text(x, y, s, anchor="start", color=INK, weight=400):
    return f'<text x="{x:.1f}" y="{y:.1f}" text-anchor="{anchor}" fill="{color}" font-weight="{weight}">{html.escape(str(s))}</text>'


def dots(rows, lo, hi, ticks, fmt, axis, ref=None):
    """One dot and 95% interval per row: (label, value, low, high, recomputed?). Hollow dots are recorded values."""
    left, right, step, top = 270, 690, 34, 34 if ref else 12
    x = lambda v: left + (v - lo) / (hi - lo) * (right - left)
    bottom, out = top + step * len(rows), ""
    for t in ticks:
        out += f'<line x1="{x(t):.1f}" x2="{x(t):.1f}" y1="{top}" y2="{bottom}" stroke="{GRID}"/>' + text(x(t), bottom + 18, fmt(t), "middle", SOFT)
    if ref:
        out += f'<line x1="{x(ref[0]):.1f}" x2="{x(ref[0]):.1f}" y1="{top - 8}" y2="{bottom}" stroke="{SOFT}" stroke-width="1.5" stroke-dasharray="6 4"/>' + text(x(ref[0]), top - 14, ref[1], "middle", SOFT)
    for i, (label, v, a, b, fresh) in enumerate(rows):
        y = top + step * (i + 0.5)
        out += text(left - 14, y + 4.5, label, "end") + (f'<line x1="{x(a):.1f}" x2="{x(b):.1f}" y1="{y}" y2="{y}" stroke="{BLUE}" stroke-width="2" stroke-linecap="round"/>' if a is not None else "")
        out += f'<circle cx="{x(v):.1f}" cy="{y}" r="7" fill="#fff"/><circle cx="{x(v):.1f}" cy="{y}" r="4.5" fill="{BLUE if fresh else "#fff"}" stroke="{BLUE}" stroke-width="2"/>' + text(right + 18, y + 4.5, fmt(v), "start", INK, 600)
    return out + text((left + right) / 2, bottom + 40, axis, "middle", SOFT), 760, bottom + 48
```

## 1. Splits first

Two kinds of leakage can make a pet-photo model look better than it is.

- **Near-duplicate photos.** Pawpularity contains the same picture more than once, with different scores. If one copy trains the model and the other tests it, the test is partly a memory test.
- **The same rescuer.** In the Adoption data one rescuer posts many animals, with the same style of photos and text. A model can learn the rescuer instead of the animal.

So the unit of splitting is a **group of near-duplicate photos** for Pawpularity (linked by perceptual hash or by embedding similarity) and a **rescuer** for Adoption. About 15% of each data set was set aside as a final test before any model was compared, and the rest was cut into five folds. The splits are fixed inputs here, stored without any photo or listing ID: one fold number per row, in the order of the sorted IDs. The cell below reads the IDs from the competition data, stops unless their count and hash match, and then verifies that the splits do what they claim.

```python
paw = DATA.csv("petfinder-pawpularity-score/train.csv")
adopt = DATA.csv("petfinder-adoption-prediction/train/train.csv")
FOLDS = json.loads((OURS / "folds.json").read_text())


def attach(name, ids):
    """The sorted IDs, and where each of the given rows sits among them."""
    order = sorted(ids)
    if len(order) != FOLDS[name]["rows"] or hashlib.sha256("\n".join(order).encode()).hexdigest() != FOLDS[name]["ids_sha256"]:
        raise RuntimeError(f"{name}: these are not the rows the split was made for, so stop here.")
    return np.array(order, object), pd.Series(np.arange(len(order)), index=order)[list(ids)].to_numpy()


PAW_IDS, at = attach("pawpularity", paw["Id"])
paw["group"] = PAW_IDS[np.array(FOLDS["pawpularity"]["group"])[at]]  # a group is named after its first photo
paw["fold"] = np.array(FOLDS["pawpularity"]["fold"])[at]
adopt["fold"] = np.array(FOLDS["adoption"]["fold"])[attach("adoption", adopt["PetID"])[1]]
assert paw.groupby("group")["fold"].nunique().max() == 1, "a group of near-duplicates is split"
assert adopt.groupby("RescuerID")["fold"].nunique().max() == 1, "a rescuer is split"

rows = []
for name, d, unit in (("Pawpularity photos", paw, "group"), ("Adoption listings", adopt, "RescuerID")):
    n = d["fold"].value_counts()
    rows.append([name, f"{len(d):,}", f"{d[unit].nunique():,}", f"{n[TEST]:,} ({n[TEST] / len(d):.1%})", ", ".join(f"{n[k]:,}" for k in range(5))])
table(rows, ["data", "rows", "groups kept whole", "final test", "folds 0 to 4"])
size = paw["group"].value_counts()
say(f"{(size > 1).sum()} Pawpularity groups hold more than one photo ({size[size > 1].sum()} photos). No group and no rescuer crosses a fold.")

dev = paw[paw["fold"] != TEST].reset_index(drop=True)
listings = adopt[adopt["fold"] != TEST].reset_index(drop=True)  # the Adoption final test is never opened in this notebook
```

How much would a careless split have flattered us? The same table model for adoption speed, trained twice: once with rescuers kept whole, once with random folds.

```python
LGB = {"learning_rate": 0.03, "num_leaves": 31, "min_data_in_leaf": 40, "feature_fraction": 0.7, "bagging_fraction": 0.8, "bagging_freq": 1, "lambda_l2": 5.0,
       "seed": SEED, "deterministic": True, "force_row_wise": True, "num_threads": 4, "verbose": -1}
ROUNDS = 400  # fixed in advance, no early stopping on the validation fold
CATEGORIES = ["Type", "Breed1", "Breed2", "Gender", "Color1", "Color2", "Color3", "MaturitySize", "FurLength", "Vaccinated", "Dewormed", "Sterilized", "Health", "State"]


def table_features(d, extra=()):
    x = d[["Age", "Quantity", "Fee", "VideoAmt", "PhotoAmt", *CATEGORIES]].copy()
    words = d["Description"].fillna("")
    x["NameLen"], x["DescLen"], x["DescWords"] = d["Name"].fillna("").str.len(), words.str.len(), words.str.split().str.len()
    return pd.concat([x, d[list(extra)]], axis=1)  # RescuerID is never a feature


def adoption_cv(d, fold, extra=()):
    """Five folds. QWK of the predicted grade, and the share of truly slow listings (speed 4) in the riskiest tenth."""
    y, out = d["AdoptionSpeed"].to_numpy(), []
    for k in range(5):
        tr, va = fold != k, fold == k
        # Binned on one thread: on worker threads LightGBM ignores "verbose" and repeats a warning about gaps in the category codes
        rows = lgb.Dataset(table_features(d[tr], extra), y[tr], categorical_feature=CATEGORIES, params={"verbose": -1, "num_threads": 1}).construct()
        m = lgb.train({**LGB, "objective": "multiclass", "num_class": 5}, rows, ROUNDS)
        p = m.predict(table_features(d[va], extra))
        share = np.cumsum(np.bincount(y[tr], minlength=5) / tr.sum())[:4]  # cut the expected grade at the training shares
        rank = (np.argsort(np.argsort(p @ np.arange(5), kind="stable"), kind="stable") + 0.5) / va.sum()
        top = np.argsort(-p[:, 4], kind="stable")[:max(1, round(va.sum() * 0.10))]
        out.append({"qwk": cohen_kappa_score(y[va], np.digitize(rank, share), weights="quadratic"), "hit": (y[va][top] == 4).mean(), "base": (y[va] == 4).mean()})
    return pd.DataFrame(out)


shuffled = np.empty(len(listings), int)
order = np.random.RandomState(SEED).permutation(len(listings))
for k, part in enumerate(np.array_split(order, 5)):
    shuffled[part] = k
table_model, leaky = adoption_cv(listings, listings["fold"].to_numpy()), adoption_cv(listings, shuffled)
r = recorded("adoption_baselines")["lgbm_table"]
for name, got, want in (("rescuers whole", table_model, r["rescuer_group"]["mean"]), ("random folds", leaky, r["random_split"]["mean"])):
    check(f"Adoption table model, {name}: QWK", got["qwk"].mean(), want["qwk"])
    check(f"Adoption table model, {name}: hit rate in top 10%", got["hit"].mean(), want["hit"])
table([[n, f"{t['qwk'].mean():.3f}", f"{t['hit'].mean():.1%}"] for n, t in (("rescuers kept whole", table_model), ("random folds (leaky)", leaky))], ["split", "QWK", "slow listings in the riskiest tenth"])
say(f"Random folds would have added {leaky['qwk'].mean() - table_model['qwk'].mean():.3f} QWK for free. Every number from here on uses the grouped split. One caution about QWK here: we rank all listings of a fold together and cut the ranking into grades, so it isn't the score you'd get by grading listings one at a time as they come in.")
lap("splits and leakage check")
```

## 2. Features from the locked model

The model is a MobileNetV4-conv-small distilled from DINOv2-S on Adoption photos. Photos that resemble any Pawpularity picture, and all photos from final-test rescuers, were left out of that training, and Pawpularity scores were never used in it. The file is locked: its hash was checked above. It is the tested file without the notes the export tool had left in it; the weights and the operations are the same, and the linear layer still names the original by its hash. Training is not repeated here.

Each photo is squeezed to a fixed square, passed through the network, and becomes one feature vector. A linear layer on top gives the score. We also compute a perceptual hash, to look for near-duplicates with a method that does not depend on any network.

```python
options = ort.SessionOptions()
options.intra_op_num_threads = 1
NET = ort.InferenceSession(str(OURS / "model.onnx"), options, providers=["CPUExecutionProvider"])
MEAN, STD = np.array(LOCK["mean"], np.float32), np.array(LOCK["std"], np.float32)
PAW_PHOTO = "petfinder-pawpularity-score/train/{}.jpg".format


def shrink(data):
    """224 x 224 pixels plus a 64-bit perceptual hash (sign of the low DCT frequencies)."""
    with Image.open(io.BytesIO(data)) as im:
        im.draft("RGB", (448, 448))
        im = im.convert("RGB")
        low = dctn(np.asarray(im.convert("L").resize((32, 32), Image.LANCZOS), np.float32), norm="ortho")[:8, :8].ravel()
        return np.asarray(im.resize((224, 224), Image.BICUBIC)), low > np.median(low[1:])


def embed(pixels):
    x = (pixels[None].astype(np.float32) / 255 - MEAN) / STD
    return NET.run(None, {"input": x.transpose(0, 3, 1, 2)})[0][0]


def paw_features(ids):
    def one(i):
        pixels, bits = shrink(DATA.read(PAW_PHOTO(i)))
        return embed(pixels), bits
    with ThreadPoolExecutor(WORKERS) as pool:
        emb, bits = zip(*pool.map(one, ids))
    return np.array(emb), np.array(bits)


def near_pairs(bits, limit):
    """Pairs whose hashes differ in at most `limit` of 64 bits."""
    s = bits.astype(np.float32) * 2 - 1
    i, j = np.nonzero((64 - s @ s.T) / 2 <= limit)
    return i[i < j], j[i < j]


emb_all, bits_all = paw_features(paw["Id"])
is_dev = (paw["fold"] != TEST).to_numpy()
X, bits = emb_all[is_dev], bits_all[is_dev]
i, j = near_pairs(bits_all, 6)
crossing = int((paw["fold"].to_numpy()[i] != paw["fold"].to_numpy()[j]).sum())
assert crossing == 0
say(f"{len(paw):,} photos became vectors of length {emb_all.shape[1]:,}. The hash alone finds {len(i)} near-identical pairs; {crossing} of them cross from one fold to another or into the final test.")
lap("Pawpularity features")
```

## 3. Baselines and the chosen model, five folds

The target is the Pawpularity score. The error is RMSE over out-of-fold predictions; intervals resample whole near-duplicate groups. We compare:

- **the mean** of the training folds, the least a model must beat;
- **composition flags**, the twelve yes/no labels that come with the data (eyes visible, blurred, and so on), in LightGBM;
- **the same small network before distillation** (recorded);
- **the chosen model**, recomputed from the vectors above. The ridge penalty is chosen inside each training fold, again without splitting groups;
- **DINOv2-S**, the much larger teacher (recorded).

```python
ALPHAS = 10.0 ** np.arange(0, 6.5, 0.5)
FLAGS = ["Subject Focus", "Eyes", "Face", "Near", "Action", "Accessory", "Group", "Collage", "Human", "Occlusion", "Info", "Blur"]
rmse = lambda y, p: float(np.sqrt(np.mean((y - p) ** 2)))


def ridge_path(x, y, new):
    """Standardize, then ridge predictions for every penalty at once."""
    sc = StandardScaler().fit(x.astype(np.float64))
    z, z_new = sc.transform(x.astype(np.float64)), sc.transform(new.astype(np.float64))
    w, v = np.linalg.eigh(z.T @ z)
    return y.mean() + (z_new @ v) @ ((v.T @ (z.T @ (y - y.mean())))[:, None] / (w[:, None] + ALPHAS))


def grouped_folds(group, n):
    """Random folds that keep groups whole (what GroupKFold(shuffle=True) does)."""
    names = np.random.RandomState(SEED).permutation(np.unique(group))
    fold = np.empty(len(group), int)
    for k, part in enumerate(np.array_split(names, n)):
        fold[np.isin(group, part)] = k
    return fold


def ridge_cv(x, y, group, new):
    inner = grouped_folds(group, 4)
    curve = np.mean([np.sqrt(np.mean((ridge_path(x[inner != k], y[inner != k], x[inner == k]) - y[inner == k][:, None]) ** 2, axis=0)) for k in range(4)], axis=0)
    best = int(np.flatnonzero(curve == curve.min())[-1])
    return ridge_path(x, y, new)[:, best]


def rmse_interval(y, p, group, boot=10_000):
    g = np.unique(group, return_inverse=True)[1]
    se, n, r, out = np.bincount(g, (y - p) ** 2), np.bincount(g), np.random.default_rng(SEED), []
    for _ in range(0, boot, 500):
        w = r.multinomial(len(n), np.full(len(n), 1 / len(n)), 500)
        out.append(np.sqrt((w @ se) / (w @ n)))
    return np.quantile(np.concatenate(out), [0.025, 0.975])


def order_accuracy(y, p, gap):
    """Among all pairs whose true scores differ by at least `gap`, how often the prediction ranks them correctly (ties count half)."""
    o = np.argsort(y, kind="stable")
    y, p, n, right = y[o], p[o], 0, 0.0
    for a in range(len(y)):
        hi = p[np.searchsorted(y, y[a] + gap):]
        n, right = n + len(hi), right + (hi > p[a]).sum() + 0.5 * (hi == p[a]).sum()
    return right / n


y, fold, group = dev["Pawpularity"].to_numpy(float), dev["fold"].to_numpy(), dev["group"].to_numpy(str)
oof = {k: np.empty(len(dev)) for k in ("mean", "flags", "ours")}
for k in range(5):
    tr, va = fold != k, fold == k
    oof["mean"][va] = y[tr].mean()
    oof["flags"][va] = lgb.train({**LGB, "objective": "regression"}, lgb.Dataset(dev.loc[tr, FLAGS], y[tr]), ROUNDS).predict(dev.loc[va, FLAGS])
    oof["ours"][va] = ridge_cv(X[tr], y[tr], group[tr], X[va])

error = {k: rmse(y, p) for k, p in oof.items()}
interval = {k: rmse_interval(y, p, group) for k, p in oof.items()}
order20 = {k: np.mean([order_accuracy(y[fold == f], oof[k][fold == f], 20) for f in range(5)]) for k in ("flags", "ours")}
small = recorded("phase2_d1_v4_lr1e-3_pool")["models"]["mobilenetv4_conv_small_d1_lr1e-3_pool.w16"]
teacher, plain = recorded("phase2_b0")["models"]["dinov2_s"], recorded("phase2_b0_w16")["models"]["mobilenetv4_conv_small.w16"]
flags = recorded("phase2_b0")["models"]["lgbm_flags12"]
check("5-fold RMSE, mean", error["mean"], recorded("pawpularity_baselines")["mean"]["photo_group"]["rmse_oof"])
for k, want in (("flags", flags), ("ours", small)):
    check(f"5-fold RMSE, {k}", error[k], want["rmse_oof"])
    for side in (0, 1):
        check(f"5-fold RMSE, {k}: interval {'low high'.split()[side]}", interval[k][side], want["rmse_ci95"][side])
    check(f"5-fold order accuracy (20+ points), {k}", order20[k], want["order"]["diff20"]["mean"])
lap("five folds")
```

```python
MB = LOCK["files"]["model.onnx"]["bytes"] / 1e6
rows = [("mean of the training folds", error["mean"], *interval["mean"], True), ("twelve composition flags", error["flags"], *interval["flags"], True),
        ("small network, not distilled", plain["rmse_oof"], *plain["rmse_ci95"], False), (f"chosen model ({MB:.1f} MB)", error["ours"], *interval["ours"], True), ("DINOv2-S teacher", teacher["rmse_oof"], *teacher["rmse_ci95"], False)]
figure("The small distilled model lands close to its teacher; composition flags add nothing over the mean",
       *dots(rows, 17, 21, range(17, 22), lambda v: f"{v:.2f}" if v % 1 else f"{v:.0f}", "RMSE in Pawpularity points, lower is better (axis starts at 17)"), "Filled dots: recomputed here. Hollow dots: recorded. Lines: 95% intervals over near-duplicate groups.")
gap = recorded("phase2_d1_paired")["models"]["v4_lr1e-3_pool"]
say(f"""The chosen model reaches an RMSE of **{error['ours']:.2f}** ({interval['ours'][0]:.2f} to {interval['ours'][1]:.2f}), against {error['mean']:.2f} for the mean. In a paired comparison (recorded) it trails the teacher by {gap['teacher']['diff']:.2f} points ({gap['teacher']['ci95'][0]:.2f} to {gap['teacher']['ci95'][1]:.2f}) and beats the same network without distillation by {-gap['B0_V4']['diff']:.2f}.

RMSE is not what a volunteer feels. The useful question is whether the model puts two photos in the right order. For pairs of photos at least 20 points apart, it does so **{order20['ours']:.1%}** of the time.""")
```

## 4. The final test

The 15% set aside at the start was scored once, after the model file and the linear layer were locked. The target was written down beforehand: an RMSE of at most 18.5 with a file under 10 MB, and at least 60% of clearly different pairs in the right order. A third condition, at most 300 ms to run the model on one photo, was written for a mid-range phone. It was met on a desktop slowed down to stand in for one, and later on one high-end phone. We have not tried a mid-range phone. Those timings were recorded elsewhere and are not repeated here. The cell below only repeats that one measurement with the same locked files. If the result differed from the record, the notebook would stop.

```python
BAR_RMSE, BAR_ORDER = 18.5, 0.60
head = np.load(OURS / "score_head.npz")
assert str(head["model_sha256"]) == LOCK["files"]["model.onnx"]["derived_from"]  # fitted on the original file, before its notes were removed
photo_score = lambda e: (e.astype(np.float64) - head["mean"]) / head["scale"] @ head["coef"] + float(head["intercept"])

held = paw[~is_dev]
y_test, p_test = held["Pawpularity"].to_numpy(float), photo_score(emb_all[~is_dev])
test = {"rmse": rmse(y_test, p_test), "ci": rmse_interval(y_test, p_test, held["group"].to_numpy(str)), "mean": rmse(y_test, np.full(len(y_test), float(head["y_mean"]))), "order": order_accuracy(y_test, p_test, 20)}
want = recorded("phase2_h1_final")
check("Final test, score: RMSE", test["rmse"], want["rmse"], final=True)
check("Final test, score: interval low", test["ci"][0], want["rmse_ci95"][0], final=True)
check("Final test, score: interval high", test["ci"][1], want["rmse_ci95"][1], final=True)
check("Final test, score: RMSE of the mean", test["mean"], want["rmse_mean_baseline"], final=True)
check("Final test, score: order accuracy (20+ points)", test["order"], want["order"]["diff20"]["acc"], final=True)
table([["RMSE", f"at most {BAR_RMSE}", f"**{test['rmse']:.2f}** ({test['ci'][0]:.2f} to {test['ci'][1]:.2f})", f"{test['mean']:.2f}"], ["pairs 20+ points apart in the right order", f"at least {BAR_ORDER:.0%}", f"**{test['order']:.1%}**", "50% by chance"]], [f"{len(held):,} photos", "target", "chosen model", "reference"])
say(f"Both targets are met, the first one barely: the margin is {BAR_RMSE - test['rmse']:.2f} points and the upper end of the interval ({test['ci'][1]:.2f}) lies above the target. The error is {test['rmse'] - error['ours']:.2f} higher than in the five folds.")
lap("final test, score")
```

## 5. Does it pick a better cover?

A volunteer does not see scores. They see one suggested photo out of a few. To imitate that, we draw sets of photos from a held-out fold, let the model choose one, and look up the score the chosen photo really has. These are mock sets of **different** animals: the data has no scored albums of one animal, so this is the closest test available, not the real task.

```python
KS = (2, 3, 5, 8)
codes = np.unique(group, return_inverse=True)[1]
pools = [np.flatnonzero(fold == k) for k in range(5)]


def draw(pool, k, n, r):
    """n sets of k photos from the pool, never two from the same near-duplicate group."""
    out = np.empty((0, k), int)
    while len(out) < n:
        s = pool[r.integers(0, len(pool), (n + 64, k))]
        g = np.sort(codes[s], axis=1)
        out = np.vstack([out, s[(g[:, 1:] != g[:, :-1]).all(1)]])
    return out[:n]


def outcome(s):
    """Gain over a random pick, chance of taking the best photo, share of the possible gain, and the possible gain."""
    ys, ps = y[s], oof["ours"][s]
    pick, best = ps == ps.max(1, keepdims=True), ys == ys.max(1, keepdims=True)
    gain, room = (ys * pick).sum(1) / pick.sum(1) - ys.mean(1), ys.max(1) - ys.mean(1)
    return gain.mean(), ((pick & best).sum(1) / pick.sum(1)).mean(), gain.sum() / room.sum(), best.mean(), room.mean()


members = []  # photos of each group, per fold, for resampling groups
for pool in pools:
    o = pool[np.argsort(codes[pool], kind="stable")]
    members.append(np.split(o, np.flatnonzero(np.diff(codes[o])) + 1))


def simulate(k):
    r = np.random.default_rng([SEED, k])
    sets = np.vstack([draw(pool, k, 2000, r) for pool in pools])
    boot = [outcome(np.vstack([draw(np.concatenate([m[i] for i in r.integers(0, len(m), len(m))]), k, 2000, r) for m in members])) for _ in range(1000)]
    return sets, outcome(sets), np.quantile(boot, [0.025, 0.975], axis=0)


picks = {k: simulate(k) for k in KS}
for k, (_, point, ci) in picks.items():
    want = recorded("phase2_pick_d1")["k"][str(k)]["mobilenetv4_conv_small_d1_lr1e-3_pool.w16"]
    for n, name in enumerate(("gain", "hit", "captured")):
        check(f"Cover pick, {k} photos: {name}", point[n], want[name]["value"])
        for side in (0, 1):
            check(f"Cover pick, {k} photos: {name} interval {'low high'.split()[side]}", ci[side][n], want[name]["ci95"][side])
lap("cover pick")
```

```python
no_people = (dev["Human"] == 0).to_numpy()
example = next(s for s in picks[5][0] if no_people[s].all())  # the first set drawn without people in it, not a chosen success
W, GAP = 140, 12
body = ""
for n, a in enumerate(example):
    im = ImageOps.exif_transpose(Image.open(io.BytesIO(DATA.read(PAW_PHOTO(dev["Id"][a]))))).convert("RGB")
    b = io.BytesIO()
    ImageOps.fit(im, (W, W)).save(b, "JPEG", quality=80)
    x0 = n * (W + GAP) + 4
    tag = " and ".join(t for t, on in (("model's pick", oof["ours"][a] == oof["ours"][example].max()), ("highest score", y[a] == y[example].max())) if on)
    body += f'<image x="{x0}" y="4" width="{W}" height="{W}" href="data:image/jpeg;base64,{base64.b64encode(b.getvalue()).decode()}"/>' + text(x0, W + 24, f"predicted {oof['ours'][a]:.0f}") + text(x0, W + 42, f"actual {y[a]:.0f}", color=SOFT)
    if tag:  # blue frame for the suggestion, gray for the photo a perfect pick would take
        body += f'<rect x="{x0 - 2}" y="2" width="{W + 4}" height="{W + 4}" fill="none" stroke="{BLUE if tag[0] == 'm' else SOFT}" stroke-width="{4 if tag[0] == 'm' else 2}"/>' + text(x0, W + 62, tag[0].upper() + tag[1:], weight=600)
figure("One mock set: the model compares five photos and suggests one", body, 5 * (W + GAP) + 4, W + 70, "Photos: PetFinder.my, from the Pawpularity data of the PetFinder.my - AI Fur Good competition. Shown small, for illustration only.")
```

```python
figure("The more photos there are to choose from, the more the suggestion is worth",
       *dots([(f"choosing from {k} photos", p[0], ci[0][0], ci[1][0], True) for k, (_, p, ci) in picks.items()], 0, 20, range(0, 21, 5), lambda v: f"+{v:.1f}" if v % 1 else f"{v:.0f}", "Pawpularity points gained over a random pick"), "Recomputed. 10,000 mock sets for each size; lines are 95% intervals over near-duplicate groups.")
table([[k, f"{p[0]:.1f}", f"{p[4]:.1f}", f"{p[2]:.0%}", f"{p[1]:.0%}", f"{p[3]:.0%}"] for k, (_, p, _) in picks.items()], ["photos", "gain over random", "gain of a perfect pick", "share captured", "takes the best photo", "random takes the best"])
say(f"With five photos the suggested cover scores {picks[5][1][0]:.1f} points above a random one and captures {picks[5][1][2]:.0%} of what a perfect pick would. It takes the single best photo in {picks[5][1][1]:.0%} of such sets, which is why the app shows a suggestion and leaves the choice to the volunteer." )
```

## 6. How good could any model be?

Pawpularity scores are noisy. Some photos appear twice, almost pixel for pixel, with two different scores. A model that sees only the photo has to give both copies nearly the same number, so the disagreement between copies tells us how much error nobody can remove.

```python
i, j = near_pairs(bits, 6)
d = y[i] - y[j]
floor = np.sqrt((d ** 2).mean() / 2)
pairs = np.random.default_rng(SEED).integers(0, len(d), (10_000, len(d)))  # every pair is its own group here
assert len(set(i) | set(j)) == 2 * len(d)
sq = np.bincount(pd.factorize(i)[0], d ** 2)
floor_ci = np.quantile(np.sqrt(sq[pairs].mean(1) / 2), [0.025, 0.975])
want = recorded("pawpularity_noise_dev")["main"]
check("Label noise: pairs", len(d), want["pairs"])
check("Label noise: floor", floor, want["floor"])
check("Label noise: interval low", floor_ci[0], want["ci95"][0])
check("Label noise: interval high", floor_ci[1], want["ci95"][1])

gaps, left, top, H = np.sort(np.abs(d)), 40, 26, 190
ymax = 10 * np.ceil((gaps.max() + 5) / 10)  # room for the label
Y, step = (lambda v: top + H * (1 - v / ymax)), 700 / len(gaps)
body = "".join(f'<line x1="{left}" x2="{left + 700}" y1="{Y(t):.1f}" y2="{Y(t):.1f}" stroke="{GRID}"/>' + text(left - 8, Y(t) + 4, f"{t:.0f}", "end", SOFT) for t in np.arange(0, ymax + 1, 10))
for n, v in enumerate(gaps):
    x0 = left + step * (n + 0.5) - 9
    body += f'<path d="M{x0:.1f} {Y(0):.1f}V{Y(v) + min(4, H * v / ymax):.1f}q0 -4 4 -4h10q4 0 4 4V{Y(0):.1f}z" fill="{BLUE}"/>'
body += text(left + step * (len(gaps) - 0.5), Y(gaps[-1]) - 8, f"{gaps[-1]:.0f} points", "middle", INK, 600) + text(left + 350, Y(0) + 22, f"{len(gaps)} pairs of near-identical photos, sorted by disagreement", "middle", SOFT)
figure(f"The same photo can carry scores up to {gaps[-1]:.0f} points apart", body, 760, H + top + 32, "Recomputed on development photos. Height: absolute difference between the two scores of a pair.")
say(f"""From these pairs the noise floor is about **{floor:.1f}** RMSE points, with a wide interval ({floor_ci[0]:.1f} to {floor_ci[1]:.1f}) because there are only {len(d)} pairs. The scores as a whole spread by {y.std(ddof=1):.1f} points. So part of our error of {error['ours']:.1f} cannot be removed by any model, but a gap to the floor remains, and even the teacher does not close it.""")
lap("label noise")
```

## 7. Abuse checks

### 7a. Is this a cat or a dog at all?

A linear classifier on the same features separates cats and dogs from people, food, rooms, scenery, text and toys. The target: catch at least 90% of the wrong photos while wrongly flagging at most 5% of real pets, **separately** for pets from PetFinder.my and pets from another source (Open Images). The second condition exists because our first version had learned the photo source instead of the content.

The PetFinder.my side is recomputed. The Open Images photos are not ours to redistribute, so their feature vectors are an input (recorded); the locked classifier runs on them here.

The photos have different histories. The Open Images photos come from that collection's own test part, which we had not scored before this test. We looked through its cats and dogs as thumbnails and removed 21 of the 300 that showed no real cat or dog, or left us unsure. That list was committed on 27 December, before any model had scored them, and the test ran on 28 December. The PetFinder.my pets are fold 4. The classifier and its threshold never used that fold, but section 3 did, when we compared candidate models. So the PetFinder.my rate is not from our closed final test.

```python
def wilson(k, n, z=1.959964):
    p = k / n
    mid, half = p + z * z / 2 / n, z * np.sqrt(p * (1 - p) / n + z * z / 4 / n / n)
    return (mid - half) / (1 + z * z / n), (mid + half) / (1 + z * z / n)


BAR_CATCH, BAR_FALSE = 0.90, 0.05
unit = lambda e: e / np.linalg.norm(e, axis=1, keepdims=True)
both = np.fromfile(OURS / "heads.bin", "<f4").reshape(2, -1)  # the exact file the app loads: score weights, then not-a-pet weights
not_pet = lambda e: unit(e) @ both[1].astype(np.float64) + LOCK["not_pet"]["bias"] >= LOCK["not_pet"]["threshold"]

oi = np.load(OURS / "openimages_test_features.npz")
bad, kind = not_pet(oi["bad_emb"]), oi["bad_category"]
trained = np.isin(kind, ["person", "food", "indoor", "scenery", "text", "toy"])
own, other = not_pet(X[fold == 4]), not_pet(oi["pet_emb"])
want = recorded("phase2_abuse2_d1_test")["models"]["v4_d1_pool"]["test"]
check("Final test, not a pet: wrong photos caught", bad[trained].mean(), want["recall"]["rate"], final=True)
check("Final test, not a pet: false alarms on PetFinder.my pets", own.mean(), want["false_alarm_petfinder"]["rate"], final=True)
check("Final test, not a pet: false alarms on Open Images pets", other.mean(), want["false_alarm_openimages"]["all"]["rate"], final=True)
for c in np.unique(kind):
    check(f"Final test, not a pet: caught, {c}", bad[kind == c].mean(), want["by_category"][c]["rate"], final=True)

figure(f"Pets from another source are flagged more often than the {BAR_FALSE:.0%} we allowed",
       *dots([(f"{name} ({f.sum()} of {len(f):,})", 100 * f.mean(), *(100 * v for v in wilson(f.sum(), len(f))), fresh) for name, f, fresh in (("PetFinder.my pets", own, True), ("Open Images pets", other, False))],
             0, 10, range(0, 11, 2), lambda v: f"{v:.1f}%" if v % 1 else f"{v:.0f}%", "Real cats and dogs wrongly flagged as not a pet", (100 * BAR_FALSE, f"limit {BAR_FALSE:.0%}")), "Filled dot: features recomputed. Hollow dot: recorded features. Lines: 95% intervals.")
rabbits = bad[kind == "other_animal"]
say(f"""**This check misses its target.** It catches {bad[trained].mean():.1%} of the wrong photos, but wrongly flags {other.mean():.1%} of Open Images pets ({other.sum()} of {len(other)}). The interval includes the limit, so the true rate may be on either side; by the rule we set, it is a fail. We did not tune it again on the same test.

The consequence is in the product: the app shows a note and lets the volunteer continue. Refusing a real animal would be the worse mistake. The classifier was also not taught other animals, and lets {1 - rabbits.mean():.0%} of rabbits, birds and the like through.""")
lap("not a pet")
```

### 7b. Has this photo been used before?

In this experiment each query photo is compared with every photo in a test index. The demo compares with far fewer: the browser checks the visitor's own saved campaigns and our example, and the server checks up to 20 recent campaigns and the example. If the cosine similarity of the two vectors is above a locked threshold, the photo is flagged. We test it with 500 photos altered in nine ways, from recompression to a phone screenshot, against an index of folds 0 to 3; false alarms come from fold 4, whose photos are not in the index. All of these are development photos: every fold was used in section 3 to compare candidate models, and folds 0 to 3 also helped set the threshold. The real near-duplicate groups further down come from all five folds. None of it is our closed final test. The target: at least 90% of the first seven alterations found, at most 5% false alarms.

```python
KINDS = ["jpeg30", "jpeg60", "half", "crop10", "flip", "bright+20", "bright-20", "screenshot", "sticker"]
NAMES = dict(zip(KINDS, ["saved at JPEG quality 30", "saved at JPEG quality 60", "half size", "10% cut off each side", "mirrored", "20% brighter", "20% darker", "phone screenshot", "banner and sticker on top"]))


def alter(im, kind):
    im, (w, h), quality = im.convert("RGB"), im.size, 90
    if kind.startswith("jpeg"):
        quality = int(kind[4:])
    elif kind == "half":
        im = im.resize((max(1, w // 2), max(1, h // 2)), Image.BICUBIC)
    elif kind == "crop10":
        im = im.crop((round(w * 0.1), round(h * 0.1), w - round(w * 0.1), h - round(h * 0.1)))
    elif kind == "flip":
        im = ImageOps.mirror(im)
    elif kind.startswith("bright"):
        im = ImageEnhance.Brightness(im).enhance(1 + int(kind[6:]) / 100)
    elif kind == "screenshot":  # the photo centred on a tall dark screen with a status bar and buttons
        W = 1080
        H = max(2340, round(h * W / w) + 400)
        s, p = Image.new("RGB", (W, H), (18, 18, 18)), im.resize((W, round(h * W / w)), Image.BICUBIC)
        s.paste(p, (0, (H - p.height) // 2))
        d = ImageDraw.Draw(s)
        d.rectangle((0, 0, W, 90), fill=(245, 245, 245))
        d.text((50, 25), "9:41", fill=(0, 0, 0), font_size=40)
        d.rectangle((W - 130, 30, W - 50, 62), outline=(0, 0, 0), width=4)
        for x in range(4):
            d.ellipse((150 + x * 240, H - 130, 210 + x * 240, H - 70), outline=(230, 230, 230), width=6)
        im = s
    elif kind == "sticker":
        im = im.copy()
        d, m = ImageDraw.Draw(im), min(w, h)
        d.rectangle((0, round(h * 0.84), w, h), fill=(255, 214, 0))
        d.text((round(w * 0.05), round(h * 0.86)), "FIND ME A HOME", fill=(0, 0, 0), font_size=max(8, round(min(h * 0.09, w * 0.1))))
        d.ellipse((w - round(m * 0.3), round(m * 0.03), w - round(m * 0.03), round(m * 0.3)), fill=(230, 30, 80))
    b = io.BytesIO()
    im.save(b, "JPEG", quality=quality)
    return b.getvalue()


def altered_features(photo_id):
    with Image.open(io.BytesIO(DATA.read(PAW_PHOTO(photo_id)))) as im:
        im.load()
        return [embed(shrink(alter(im, k))[0]) for k in KINDS]


o = np.argsort(dev["Id"].to_numpy(str))  # the draw was made on photos in file-name order
ids, f, g, E = dev["Id"].to_numpy(str)[o], fold[o], group[o], unit(X[o])
r = np.random.default_rng(SEED)
tuning = r.choice(np.flatnonzero(np.isin(f, [0, 1, 2])), 300, replace=False)  # used to set the threshold, not needed here
source = np.sort(r.choice(np.setdiff1d(np.flatnonzero(f < 4), np.sort(tuning)), 500, replace=False))
with ThreadPoolExecutor(WORKERS) as pool:
    V = np.array(list(pool.map(altered_features, ids[source])))  # source x alteration x feature

SAME = LOCK["duplicate"]["cos"]
nearest = lambda e, index: np.concatenate([(e[b:b + 512] @ index.T).max(1) for b in range(0, len(e), 512)])
found = (nearest(unit(V.reshape(-1, V.shape[2])), E[f < 4]) >= SAME).reshape(len(source), -1)
false = nearest(E[f == 4], E[f < 4]) >= SAME
real = []  # real near-duplicate groups: only the first photo is registered, are the others found?
for name, n in pd.Series(g).value_counts().items():
    if n > 1:
        m = np.flatnonzero(g == name)
        real.append((n, int((E[m[1:]] @ E[m[0]] >= SAME).sum())))
real = np.array(real)
w = np.random.default_rng(SEED).multinomial(len(source), np.full(len(source), 1 / len(source)), 10_000)
found_ci = np.quantile((w @ found[:, :7].sum(1)) / (7 * len(source)), [0.025, 0.975])

rec = recorded("phase2_dup_d1_test")["models"]["v4_d1_pool+phash"]
assert rec["rule"] == {"cos": SAME, "hash": -1}  # the locked rule ignores the hash
check("Final test, reused photo: altered copies found", found[:, :7].mean(), rec["test"]["recall"]["rate"], final=True)
check("Final test, reused photo: interval low", found_ci[0], rec["test"]["recall"]["ci95"][0], final=True)
check("Final test, reused photo: interval high", found_ci[1], rec["test"]["recall"]["ci95"][1], final=True)
check("Final test, reused photo: false alarms", false.mean(), rec["test"]["false_alarm"]["rate"], final=True)
for n, k in enumerate(KINDS):
    check(f"Final test, reused photo: {NAMES[k]}", found[:, n].mean(), rec["test"]["by_kind"][k]["rate"], final=True)
check("Final test, reused photo: real near-duplicates found", real[:, 1].sum() / (real[:, 0] - 1).sum(), rec["real_groups"]["rate"], final=True)
lap("reused photos")
```

```python
hash_only = recorded("phase2_dup_d1_test")["models"]["phash_only"]["test"]["by_kind"]
table([[NAMES[k], f"{found[:, n].mean():.1%}", f"{hash_only[k]['rate']:.1%}"] for n, k in enumerate(KINDS)], ["alteration", "locked model rule (recomputed)", "perceptual hash only (recorded)"])
trim, parity = recorded("phase3_trim_fold3"), recorded("phase3_trim_parity")
shot, alarms = trim["after"]["by_kind"]["screenshot"], trim["after"]["false_alarm"]
two, big = real[:, 0] == 2, real[:, 0] > 10
say(f"""The target is met for the alterations it covers: **{found[:, :7].mean():.1%}** found ({found_ci[0]:.1%} to {found_ci[1]:.1%}) and {false.mean():.1%} false alarms. Three limits belong next to that number.

- **Screenshots.** Only {found[:, 7].mean():.1%} were found. The app now cuts plain screen borders off before comparing. On a development fold, measured once, that raised the rate from {trim['before']['by_kind']['screenshot']['rate']:.1%} to {shot['rate']:.1%} with false alarms unchanged at {alarms['rate']:.1%} (recorded). Those false alarms were counted on fold 3, the same fold the threshold was set on, so they flatter us. This step came after the final test and has no final-test number.
- **These are copies we made ourselves.** In the real near-duplicate groups of the data only {real[:, 1].sum()} of {(real[:, 0] - 1).sum()} photos were matched to the first of their group; in groups of exactly two it was {real[two, 1].sum()} of {two.sum()}. Of the {(real[:, 0] - 1 - real[:, 1]).sum()} misses, {(real[big, 0] - 1 - real[big, 1]).sum()} sit in {big.sum()} large groups that, by eye, are look-alike puppies rather than copies.
- **A new photo of the same animal is a different question.** We have no labels for it and make no claim.""")
```

### 7c. Automated posting

We wrote five kinds of scripted abuse and a set of rules that flag suspicious campaigns. A flag blocks nothing: the person who made the page sees a note, and visitors see one only when a photo looks like one on another page. Only an exact repeat of an earlier request is refused. All of it is simulated, by the same people who wrote the rules, and it was run once on records the rules had not been adjusted on (recorded).

```python
SCRIPTS = {"S1": ("many posts at regular intervals", "irregular intervals"), "S2": ("same photos, several campaigns", "photos altered each time"), "S3": ("form filled faster than anyone can type", "human-like key timing"),
           "S4": ("one device, many shelters", "a new device identity for every shelter"), "S5": ("a real request sent again and again", "with new times and photo hashes")}
bots = recorded("phase3_bots")
cell = lambda name, rule: f"{bots['bots'][name][rule]['caught']} of {bots['bots'][name]['guard']['runs']}"
table([[s, plain_, cell(f"{s} base", "guard"), cell(f"{s} base", "rate_limit_only"), hidden, cell(f"{s} hidden", "guard"), cell(f"{s} hidden", "rate_limit_only")] for s, (plain_, hidden) in SCRIPTS.items()],
      ["", "script", "flagged or refused", "rate limit only", "disguise", "flagged or refused", "rate limit only"])
table([[k, f"{v['guard']['posts_flagged']} of {v['guard']['posts']:,}" if k != "the same post sent again after a dropped connection" else "only the repeats, so no campaign appears twice"] for k, v in bots["fine"].items()], ["honest behaviour that looks similar", "posts flagged"])
say(f"""**We withhold a verdict here.** The rules flag the scripts we thought of, but only {bots['bots']['S4 hidden']['guard']['caught']} of {bots['bots']['S4 hidden']['guard']['runs']} runs of the one that hides its device. We left that hole visible instead of adding a rule for our own test. What the simulation cannot say is how real bots behave, or how often real volunteers would be flagged.""")
lap("bots")
```

## 8. Do photo scores help find the pets that wait longest?

The Adoption data records how quickly each listing was adopted. We score every listing photo with the locked model and give the table model three more columns: the score of the first photo, the best score and the average score. The final-test rescuers stay closed; this is an observation on the development folds, not a tested claim. The network has also seen most of these photos: 45,609 of the 50,125 (91%) were used, without their adoption speed, when it learned to imitate the larger model.

```python
wanted = set(listings["PetID"])
names = [n for n in DATA.names("petfinder-adoption-prediction/train_images") if n.rsplit("/", 1)[1].rsplit("-", 1)[0] in wanted]


def listing_features(name):
    b = io.BytesIO()
    Image.fromarray(shrink(DATA.read(name))[0]).save(b, "JPEG", quality=95, subsampling=0)  # the original run cached these photos as JPEG; repeated so the numbers match
    return embed(np.asarray(Image.open(b)))


score = np.empty(len(names))
with ThreadPoolExecutor(WORKERS) as pool:
    for b in range(0, len(names), 4096):  # keep only the score of each photo
        score[b:b + 4096] = photo_score(np.array(list(pool.map(listing_features, names[b:b + 4096]))))
lap("Adoption features")
```

```python
stem = pd.Series(names).str.rsplit("/", n=1).str[1].str[:-4].str.rsplit("-", n=1, expand=True)
photos = pd.DataFrame({"pet": stem[0], "no": stem[1].astype(int), "p": score})
per = photos.groupby("pet")["p"].agg(["size", "max", "mean"]).join(photos[photos["no"] == 1].set_index("pet")["p"].rename("first"))
d = listings.join(per.add_prefix("photo_"), on="PetID")
with_photo = adoption_cv(d, d["fold"].to_numpy(), ["photo_first", "photo_max", "photo_mean"])
want = recorded("phase2_listings")["models"]["v4_d1_pool"]
check("Adoption with photo scores: photos", len(names), want["photos"])
check("Adoption with photo scores: QWK", with_photo["qwk"].mean(), want["table_plus_photo"]["mean"]["qwk"])
check("Adoption with photo scores: hit rate in top 10%", with_photo["hit"].mean(), want["table_plus_photo"]["mean"]["hit"])
table([[n, f"{t['qwk'].mean():.3f}", f"{t['hit'].mean():.1%}"] for n, t in (("listing table only", table_model), ("table and photo scores", with_photo))] + [["picking listings at random", "0", f"{table_model['base'].mean():.1%}"]], ["model", "QWK", "slow listings in the riskiest tenth"])
better = int((with_photo["qwk"] > table_model["qwk"]).sum())
multi = per[per["size"] >= 2]
say(f"""Photo scores raise QWK by {with_photo['qwk'].mean() - table_model['qwk'].mean():.3f} and are ahead in {better} of 5 folds. So the photos carry some information about waiting time that the table does not. That is a correlation in old listings: a better photo may be a sign of a more careful rescuer, and nothing here shows that changing the photo changes the outcome.

One more observation on the {len(multi):,} listings with several photos: the gap between the first photo and the best-scoring one has a median of {(multi['max'] - multi['first']).median():.1f} predicted points, far below the model's own error of {error['ours']:.1f}. So we do not say that existing covers were chosen badly.""")
lap("Adoption model")
```

## 9. Is the app running the same model?

The app runs the model in the browser, with a different image decoder and a different runtime. For 200 development photos we saved what the browser produced and compare it with the values computed in this notebook.

```python
web = np.load(OURS / "browser_200.npz")
row = pd.Series(np.arange(len(dev)), index=dev["Id"])[PAW_IDS[web["at"]]].to_numpy()
mine = X[row]
cos = (unit(mine) * unit(web["emb"])).sum(1)
here, there = photo_score(mine), web["score"]
r = np.random.default_rng(SEED)
sets = np.array([r.choice(len(here), 5, replace=False) for _ in range(200)])
same_cover = (here[sets].argmax(1) == there[sets].argmax(1)).mean()
want = recorded("phase3_parity")
app = {"cos_median": np.median(cos), "cos_min": cos.min(), "score_diff_median": np.median(np.abs(here - there)), "score_diff_max": np.abs(here - there).max(), "same_cover": same_cover}
for k, v in app.items():
    check(f"Browser against notebook: {k}", v, want[k])
packed = X.astype(np.float64) @ both[0] + LOCK["score"]["bias"]
note_same = (not_pet(mine) == not_pet(web["emb"])).mean()
table([["feature vectors, median cosine", f"{app['cos_median']:.4f}", "at least 0.999"], ["feature vectors, lowest cosine", f"{app['cos_min']:.4f}", "at least 0.99"], ["score, median difference", f"{app['score_diff_median']:.3f} points", "at most 0.5"], ["score, largest difference", f"{app['score_diff_max']:.2f} points", ""],
       ["same cover out of five", f"{same_cover:.0%} of {len(sets)} sets", "at least 95%"], ["same not-a-pet decision", f"{note_same:.0%} of {len(row)} photos", ""], ["packed weights in the app against the locked layer, largest difference", f"{np.abs(packed - photo_score(X)).max():.4f} points", ""]], ["browser against this notebook", "result", "target"])
s, v = parity["screenshots"], parity["screenshot_verdict"]
say(f"""The browser picks the same covers. One newer step does **not** pass its own strict check: when the app cuts the borders off a screenshot, {parity['photos'] - s['same_box']} of {parity['photos']} crops differ from the Python version by a pixel, and {len(parity['bad'])} of {parity['files']} files ({len(parity['bad']) / parity['files']:.2%}) end up below a cosine of 0.99, where we had allowed 1% (lowest {s['cos_min']:.3f}, recorded). We keep that as a fail. The decision it feeds, reused or not, was the same for {v['same']} of {v['n']} screenshots.""")
lap("browser comparison")
```

### 9b. Aiming wide photos at the animal

Wide photos are cropped to a tall window. The simple choice is to aim that window at the centre of the photo. We tried something else: run the locked model on three windows across the photo and aim where it finds a cat or a dog. The number of windows and the rule came from 100 development photos, and 200 other photos were scored once. The photos are from Open Images, with boxes drawn around the animals by people. The measure is how well the crop lands on that box. When the box is wider than the window, a crop that shows only the body still counts as a success, so the measure cannot tell whether the face shows. We cannot redistribute the photos, so this part is recorded.

```python
aim = recorded("phase5_framing")
stop, early = aim["stop_center_vs_model"], aim["start_reach_09_vs_03_center"]
table([["animal well inside the window, once it stops", f"{stop['from']:.0%}", f"{stop['to']:.0%}", f"{stop['diff'] * 100:+.1f} points ({stop['ci95'][0] * 100:+.1f} to {stop['ci95'][1] * 100:+.1f})", f"at least {aim['target_diff'] * 100:+.0f} points"]], [f"{aim['photos']} photos", "fixed centre", "aimed by the model", "difference", "target"])
assert not aim["met"]
say(f"""**This misses its target.** We still switched it on in the app later, because we preferred how the pictures looked side by side. That is a matter of taste, not a measured gain, and the verdict here stays as it was. When the model finds no cat or dog, the app uses the centre, and the volunteer can always drag the picture. "Well inside" means the window shows at least {aim['good']:.0%} of the animal's width, or is itself at least {aim['good']:.0%} filled by the animal when the animal is wider. That measure cannot tell whether the face is in view. In this data most animals already sit near the centre, which left little room to improve.

One thing did change. The window used to slide in from far to one side, so at the start of a scene only {early['from']:.0%} of these photos had the animal well inside. We shortened the slide, choosing its length on the development photos, and the figure became {early['to']:.0%} with the centre. For photos the model aims, the slide is shorter still, a length chosen on the same development photos.""")
```

## 10. Scorecard

The targets were written down before the final tests.

```python
timed = recorded("phase3_phone")
trials = [
    ["The small model is good enough", f"RMSE at most {BAR_RMSE}, under 10 MB, 300 ms to run the model on one photo", f"{test['rmse']:.2f} ({test['ci'][0]:.2f} to {test['ci'][1]:.2f}), {MB:.1f} MB; {timed['summary']['infer_1mp_ms']:.0f} ms on one high-end phone (recorded separately, not timed here)", "error met with no margin, size met; **speed not tested** on a mid-range phone"],
    ["It orders photos usefully", f"at least {BAR_ORDER:.0%} of clear pairs", f"{test['order']:.1%}", "met"],
    ["It notices photos that are not a cat or dog", f"catch {BAR_CATCH:.0%}, false alarms at most {BAR_FALSE:.0%} for both sources", f"{bad[trained].mean():.1%}; {own.mean():.1%} and {other.mean():.1%}", "**not met**"],
    ["It notices altered copies of a photo", f"find {BAR_CATCH:.0%}, false alarms at most {BAR_FALSE:.0%}", f"{found[:, :7].mean():.1%}; {false.mean():.1%}", "met for copies we made"],
    ["It flags scripted posting", f"flag {BAR_CATCH:.0%}, false alarms at most {BAR_FALSE:.0%}", "simulation only", "no verdict"],
    ["It aims wide photos better than the centre", f"{aim['target_diff'] * 100:+.0f} points or more", f"{stop['diff'] * 100:+.1f} points", "**not met**; used anyway, by taste"],
    ["Photo scores help find long waits", "none set", f"QWK {table_model['qwk'].mean():.3f} to {with_photo['qwk'].mean():.3f} in development", "observation"]]
assert test["rmse"] <= BAR_RMSE and test["order"] >= BAR_ORDER and other.mean() > BAR_FALSE and own.mean() <= BAR_FALSE and bad[trained].mean() >= BAR_CATCH and found[:, :7].mean() >= BAR_CATCH and false.mean() <= BAR_FALSE
table(trials, ["claim", "target set beforehand", "measured", "outcome"])
say(f"The phone timings come from a separate recorded run on one high-end Samsung ({timed['device']['model']}): {timed['summary']['infer_1mp_ms']:.0f} ms to run the model on a photo, {timed['summary']['photo_total_ms']:.0f} ms to check a photo from start to finish (before the app aimed wide photos), and {timed['summary']['reel_ms'] / 1000:.1f} seconds to make a 15-second video. The speed target was written for a mid-range phone, which we have not tried.")
```

## 11. Limits

- **No outcome was measured.** Pawpularity and adoption speed are observational. We do not know whether a better cover brings a single extra view, donation or adoption.
- **The cover test uses mixed animals.** Choosing among photos of one animal may be harder, because the photos resemble each other more.
- **The final tests are used up.** Only the score, the ordering and the Open Images rates were tested on photos that had stayed closed until then. The split for reused photos had also been used twice for three earlier candidate models, before this one was chosen. Any change to the model or a threshold needs new data and a new test.
- **Nothing in this notebook was timed on a phone.** The timings under the scorecard were recorded separately, on one high-end phone. We have not tried a mid-range phone, which is what the speed target was written for.
- **The listing photos are from one site.** Only the pet check and the framing test also used Open Images. Snapshots taken by volunteers today may differ from old listing photos, and the index for reused photos was only tested at the size used above. False alarms can rise as it grows.
- **The noise estimate rests on few pairs**, so treat it as a rough size, not a precise limit.

## 12. Reproduction record

```python
report = pd.DataFrame(CHECKS)
laps = [[name, f"{(b - a) / 60:.1f}"] for (_, a), (name, b) in zip(CLOCK, CLOCK[1:])]
mem = psutil.Process().memory_info()
if hasattr(mem, "peak_wset"):  # Windows
    peak = mem.peak_wset
else:
    import resource
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024
table(laps + [["**total**", f"**{(time.time() - START) / 60:.1f}**"]], ["section", "minutes"])
say(f"Peak memory {peak / 2**30:.1f} GB, {WORKERS} worker threads. {report['same to 3 decimals'].sum()} of {len(report)} recomputed numbers match the record to three decimals.")
MADE_WITH = {"numpy": "2.5.5", "pandas": "3.1.2", "scikit-learn": "1.10.0", "lightgbm": "4.7.0", "onnxruntime": "1.32.0", "pillow": "13.0.0"}
have = {k: importlib.metadata.version(k) for k in MADE_WITH}
table([[k, have[k], v] for k, v in MADE_WITH.items()] + [["python", sys.version.split()[0], "3.14.3"]], ["library", "here", "when recorded"])
off = report[~report["same to 3 decimals"]]
worst = ((off["recomputed"] - off["recorded"]).abs() / off["recorded"].abs()).max() if len(off) else 0.0
if have != MADE_WITH:
    say("The libraries differ from the recorded run. " + (f"Small differences in decoding and arithmetic are then expected, and they can flip near-ties in the cover simulation and in the adoption trees. {len(off)} numbers differ in the third decimal or earlier, by at most {worst:.2%} of their value." if len(off) else "Every number still matches to three decimals.") + " For the final tests the notebook would have stopped at the first difference.")
table([[v["file"], f"`{v['command']}`"] for v in RECORD.values()], ["recorded file", "made with"])
with pd.option_context("display.max_rows", None, "display.precision", 5):
    display(report)
assert report["same to 3 decimals"].all() if have == MADE_WITH else worst < 0.03, "some recomputed numbers differ from the record"
```

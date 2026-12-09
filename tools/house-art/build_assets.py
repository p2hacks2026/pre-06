"""箱庭の絵を、アプリで使う形に組み立てる（#383）。使い方：python3 tools/house-art/build_assets.py <絵のフォルダ> app/public/house

入力（ART）：house-day-01.png・house-night-01.png（GPT Image、1536x1024）、
nb3/ の Nano Banana 3 の 2720x1530（歩き・ポーズのシート、手前の壁・家具のマスク）。
出力（OUT = app/public/house/）：
- house-day.webp・house-night.webp：家の絵
- front-day.webp・front-night.webp：手前の家具のかたまりを 1 枚に詰めたもの（夜は昼のかたちで夜の絵を切り抜く）
- nemu.webp・nelka.webp：コマを 1 枚に詰めたもの
- house.json：手前の家具のかたまり（詰めた場所・家の絵の中の場所・奥行きの y）と、コマ（詰めた場所・足もとの点）
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ART = Path(sys.argv[1])
OUT = Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)

day = Image.open(ART / "house-day-01.png").convert("RGBA")
night = Image.open(ART / "house-night-01.png").convert("RGBA")
W, H = day.size
day.save(OUT / "house-day.webp", quality=88, method=6)
night.save(OUT / "house-night.webp", quality=88, method=6)


def pack(items, width=2048, pad=2):
    """items: [(key, Image)] を棚詰めにする。{key: (x, y)} と atlas の大きさを返す"""
    items = sorted(items, key=lambda kv: -kv[1].size[1])
    x = y = shelf = 0
    pos = {}
    for key, im in items:
        w, h = im.size
        if x + w > width:
            x, y, shelf = 0, y + shelf + pad, 0
        pos[key] = (x, y)
        x += w + pad
        shelf = max(shelf, h)
    return pos, (width, y + shelf)


# ---- 手前の家具：NB3 に塗り分けてもらったマスク ----
# 入力は家の絵を 16:9（1824x1026）に余白で広げたもの（左に 144・上に 1）。NB3 は手前の壁・家具をマゼンタ、ほかを白で返す
mimg = Image.open(ART / "nb3" / "house-day-occluder-mask-01.png").convert("RGB")
mimg = mimg.resize((1824, 1026), Image.LANCZOS).crop((144, 1, 144 + W, 1 + H))
ma = np.asarray(mimg).astype(int)
mask = (ma[..., 0] > 170) & (ma[..., 2] > 170) & (ma[..., 1] < 120)
mask &= np.asarray(day)[:, :, 3] > 20
mask = ndimage.binary_opening(mask, iterations=1)
soft = ndimage.gaussian_filter(mask.astype(np.float32), 0.7)
soft = (np.clip(soft, 0, 1) * 255).astype(np.uint8)
# 長い壁は 1 つのかたまりだと奥行きが決まらないので、たて 48px の帯に切ってから、帯ごとにかたまりに分ける
BAND = 48
labels = np.zeros(mask.shape, np.int32)
n = 0
for bx in range(0, W, BAND):
    lab, k = ndimage.label(mask[:, bx:bx + BAND], structure=np.ones((3, 3)))
    lab[lab > 0] += n
    labels[:, bx:bx + BAND] = lab
    n += k
parts = []
for i, sl in enumerate(ndimage.find_objects(labels), start=1):
    if sl is None:
        continue
    y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
    if (labels[sl] == i).sum() < 60:
        continue
    parts.append((i, x0, y0, x1, y1))
front = {"day": [], "night": []}
items = {"day": [], "night": []}
meta = []
for i, x0, y0, x1, y1 in parts:
    m = (labels[y0:y1, x0:x1] == i)
    a = np.where(m, soft[y0:y1, x0:x1], 0).astype(np.uint8)
    for key, src in (("day", day), ("night", night)):
        crop = np.asarray(src.crop((x0, y0, x1, y1))).copy()
        crop[:, :, 3] = np.minimum(crop[:, :, 3], a)
        items[key].append((f"f{i}", Image.fromarray(crop)))
    # 奥行き：かたまりのいちばん下（手前）の y
    meta.append({"id": f"f{i}", "x": x0, "y": y0, "w": x1 - x0, "h": y1 - y0, "baseY": int(y1)})
pos, size = pack(items["day"])
for key in ("day", "night"):
    atlas = Image.new("RGBA", size)
    for k, im in items[key]:
        atlas.paste(im, pos[k])
    atlas.save(OUT / f"front-{key}.webp", quality=90, method=6)
for m in meta:
    m["ax"], m["ay"] = pos[m["id"]]
print("手前の家具", len(meta))


# ---- キャラのコマ ----
def frames(path, rows):
    """シートを透明でないかたまりに分け、行ごとに左から並べる"""
    im = Image.open(path).convert("RGBA")
    a = np.asarray(im)[:, :, 3] > 30
    merged = ndimage.binary_dilation(a, iterations=18)
    lab, n = ndimage.label(merged)
    boxes = []
    for i, sl in enumerate(ndimage.find_objects(lab), start=1):
        area = (a[sl] & (lab[sl] == i)).sum()
        if area < 3000:
            continue
        y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
        sub = a[y0:y1, x0:x1] & (lab[y0:y1, x0:x1] == i)
        ys, xs = np.nonzero(sub)
        boxes.append((x0 + xs.min(), y0 + ys.min(), x0 + xs.max() + 1, y0 + ys.max() + 1, i))
    boxes.sort(key=lambda b: (b[1] + b[3]) / 2)
    out = []
    per = len(boxes) // rows
    assert per * rows == len(boxes), (path, len(boxes))
    for r in range(rows):
        row = sorted(boxes[r * per:(r + 1) * per], key=lambda b: b[0])
        for x0, y0, x1, y1, i in row:
            crop = np.asarray(im.crop((x0, y0, x1, y1))).copy()
            keep = lab[y0:y1, x0:x1] == i
            crop[:, :, 3] = np.where(keep, crop[:, :, 3], 0)
            out.append(Image.fromarray(crop))
    return out


def scaled(im, s):
    return im.resize((max(1, round(im.size[0] * s)), max(1, round(im.size[1] * s))), Image.LANCZOS)


STAND = 150  # 家の絵の中で、立っているときの高さ（px）
NB = ART / "nb3"
chars = {}
for who, walk_files, pose_names in (
    ("nemu", [("walk-fr", "nemu-walk-fr-01.png", 1), ("walk-bl", "nemu-walk-bl-01.png", 1)],
     ["desk", "sleep", "phone", "sofa", "eat", "beanbag"]),
    ("nelka", [("walk", "nelka-walk-01.png", 2)],
     ["desk", "sleep", "cook", "eat", "scold", "laptop"]),
):
    named = {}
    walk_h = []
    for name, file, rows in walk_files:
        fs = frames(NB / file, rows)
        walk_h += [f.size[1] for f in fs]
        if rows == 2:
            for k, f in enumerate(fs):
                named[f"{'walk-fr' if k < 4 else 'walk-bl'}-{k % 4}"] = f
        else:
            for k, f in enumerate(fs):
                named[f"{name}-{k}"] = f
    s_walk = STAND / np.median(walk_h)
    poses = frames(NB / f"{who}-poses-01.png", 2)
    # ポーズのシートは、立ちのコマがあるネルカはそれに合わせる。ネムはネルカと同じ倍率の比で合わせる
    for k, f in enumerate(poses):
        named[pose_names[k]] = f
    chars[who] = {"named": named, "s_walk": s_walk}
s_pose_nelka = STAND / chars["nelka"]["named"]["scold"].size[1]
s_pose = {"nelka": s_pose_nelka, "nemu": s_pose_nelka}
sprite_meta = {}
for who, c in chars.items():
    items_c = []
    info = {}
    for name, f in c["named"].items():
        s = c["s_walk"] if name.startswith("walk") else s_pose[who]
        g = scaled(f, s)
        items_c.append((name, g))
        info[name] = {"w": g.size[0], "h": g.size[1]}
    pos, size = pack(items_c, width=1024)
    atlas = Image.new("RGBA", size)
    for k, im in items_c:
        atlas.paste(im, pos[k])
    atlas.save(OUT / f"{who}.webp", quality=90, method=6)
    for k in info:
        info[k]["x"], info[k]["y"] = pos[k]
    sprite_meta[who] = info
    print(who, {k: (v["w"], v["h"]) for k, v in info.items()})

json.dump({"size": [W, H], "front": meta, "sprites": sprite_meta}, open(OUT / "house.json", "w"), ensure_ascii=False, indent=1)

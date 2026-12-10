"""箱庭の絵を、アプリで使う形に組み立てる（pre-06 #383）。

入力（ART）：house-day-01.png・house-night-01.png（GPT Image、1536x1024）、
nb3/ の Nano Banana 3 の 2720x1530（歩きのシート、手前の壁・家具のマスク）、
scene/ の NB3 で家の絵にキャラを描き込んだもの（crops.json と out/）と、その動きのコマ（anim/）、\npinch/out/ のつままれた絵（1024 四方、背景は透明）。
出力（OUT = app/public/house/）：
- house-day.webp・house-night.webp：家の絵
- front-day.webp・front-night.webp：手前の家具のかたまりを 1 枚に詰めたもの（夜は昼のかたちで夜の絵を切り抜く）
- nemu.webp・nelka.webp：歩きのコマと、つままれた絵（pinch-0・pinch-1、つまむ点が px・py）を 1 枚に詰めたもの
- scene-day.webp・scene-night.webp：座る・寝るところ（家の絵にキャラを椅子ごと描き込んだ部分）を詰めたもの
- lightmap.webp：夜と昼の明るさの比（1/8）。歩いているキャラを夜の明るさに合わせるのに使う
- house.json：手前の家具のかたまり（詰めた場所・家の絵の中の場所・奥行きの y）、歩きのコマ、座る・寝るところ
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
# 01 は壁・ソファ・食卓・台所・冷蔵庫・げた箱、02 は照明・テレビ台・植物・ローテーブル・椅子・ビーズクッション・かさ立て
mask = np.zeros((H, W), bool)
for name in ("house-day-occluder-mask-01.png", "house-day-occluder-mask-02.jpg"):
    mimg = Image.open(ART / "nb3" / name).convert("RGB")
    mimg = mimg.resize((1824, 1026), Image.LANCZOS).crop((144, 1, 144 + W, 1 + H))
    ma = np.asarray(mimg).astype(int)
    mask |= (ma[..., 0] > 170) & (ma[..., 2] > 170) & (ma[..., 1] < 120)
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
# つままれた絵（pinch/out/、1024 四方）のつまむ点：ネムはフードの先、ネルカはアホ毛の付け根
PINCH = {"nemu": (512, 40), "nelka": (507, 115)}
PINCH_H = 1.05  # 1 枚目の高さ（立っているときの何倍か）
pivots = {}
sprite_meta = {}
for who, walk_files in (
    ("nemu", [("walk-fr", "nemu-walk-fr-02.png", 1), ("walk-bl", "nemu-walk-bl-01.png", 1)]),
    ("nelka", [("walk", "nelka-walk-01.png", 2)]),
):
    named = {}
    for name, file, rows in walk_files:
        fs = frames(NB / file, rows)
        for k, f in enumerate(fs):
            named[f"{'walk-fr' if k < 4 else 'walk-bl'}-{k % 4}" if rows == 2 else f"{name}-{k}"] = f
    s_walk = STAND / np.median([f.size[1] for f in named.values()])
    items_c = [(name, scaled(f, s_walk)) for name, f in named.items()]
    # つままれた絵：つまむ点（pivot）を中心に左右そろえて切り抜き、1 枚目の高さを立っているときの高さに合わせる
    pin = PINCH[who]
    s_pin = None
    for k in (0, 1):
        im = Image.open(ART / "pinch" / "out" / f"{who}-pinch-0{k + 1}.png").convert("RGBA")
        x0, y0, x1, y1 = im.getbbox()
        half = max(pin[0] - x0, x1 - pin[0])
        crop = im.crop((pin[0] - half, min(y0, pin[1]), pin[0] + half, y1))
        s_pin = s_pin or STAND * PINCH_H / crop.size[1]
        items_c.append((f"pinch-{k}", scaled(crop, s_pin)))
        pivots[(who, f"pinch-{k}")] = (round(half * s_pin), round((pin[1] - min(y0, pin[1])) * s_pin))
    pos, size = pack(items_c, width=1024)
    atlas = Image.new("RGBA", size)
    for k, im in items_c:
        atlas.paste(im, pos[k])
    atlas.save(OUT / f"{who}.webp", quality=90, method=6)
    sprite_meta[who] = {k: {"x": pos[k][0], "y": pos[k][1], "w": im.size[0], "h": im.size[1]} for k, im in items_c}
    for k in ("pinch-0", "pinch-1"):
        sprite_meta[who][k]["px"], sprite_meta[who][k]["py"] = pivots[(who, k)]
    print(who, {k: (v["w"], v["h"]) for k, v in sprite_meta[who].items()})


# ---- 座っている・寝ているところ：家の絵のその場所に、NB3 でキャラを椅子ごと描き込んでもらったもの ----
# 入力は家の絵（昼）の 16:9 の切り抜き（scene/crops.json：中心 x・y と幅）。NB3 の 2720x1530 を切り抜きの大きさに戻し、
# 元の絵との差が大きいところ（キャラと、描き直された椅子・布団）だけを切り抜く。色は、まわりの変わっていないところで元の絵にそろえる。
# 夜のコマは、昼と夜の家の絵の明るさの比（ぼかしたもの）を掛けて作る。
SC = ART / "scene"
CROPS = json.load(open(SC / "crops.json"))
SCENES = {
    "nemu-desk": "nemu-desk", "nemu-sleep": "bed-nemu", "nemu-phone": "bed-nemu", "nemu-beanbag": "beanbag",
    "nemu-sofa": "sofa", "nemu-eat": "dining", "nelka-eat": "dining", "both-eat": "dining",
    "nelka-desk": "nelka-desk", "nelka-sleep": "bed-nelka", "nelka-cook": "kitchen",
}
dayf = np.asarray(day).astype(np.float32)
nightf = np.asarray(night).astype(np.float32)


def blur_ratio(num, den, sigma):
    return ndimage.gaussian_filter(num, (sigma, sigma, 0)) / np.maximum(ndimage.gaussian_filter(den, (sigma, sigma, 0)), 4)


# 夜と昼の明るさの比。キャラ（歩き）を夜に暗くするのにも使う（1/8 の大きさで lightmap.webp）
ratio_full = np.clip(blur_ratio(nightf[..., :3], dayf[..., :3], 6), 0, 1.6)
lm = np.clip(blur_ratio(nightf[..., :3], dayf[..., :3], 14), 0, 1)
Image.fromarray((lm * 255).astype(np.uint8)).resize((W // 8, H // 8), Image.BILINEAR).save(OUT / "lightmap.webp", quality=92)

front_mask = np.zeros((H, W), np.int32)
for k, m in enumerate(meta, start=1):
    front_mask[m["y"]:m["y"] + m["h"], m["x"]:m["x"] + m["w"]] = np.where(
        labels[m["y"]:m["y"] + m["h"], m["x"]:m["x"] + m["w"]] == int(m["id"][1:]), k,
        front_mask[m["y"]:m["y"] + m["h"], m["x"]:m["x"] + m["w"]])
scene_items = {"day": [], "night": []}
scene_meta = {}
for name, ck in SCENES.items():
    cx, cy, w = CROPS[ck]
    h = round(w * 9 / 16)
    x0, y0 = cx - w // 2, cy - h // 2
    inp = dayf[y0:y0 + h, x0:x0 + w, :3]
    a_in = dayf[y0:y0 + h, x0:x0 + w, 3]
    out = Image.open(SC / "out" / f"{name}.png").convert("RGB")
    small = np.asarray(out.resize((w, h), Image.LANCZOS)).astype(np.float32)
    # NB3 はほぼずれずに返す。1px のずれだけ探す
    best = min(((np.median(np.abs(np.roll(np.roll(small, dy, 0), dx, 1) - inp)[4:-4, 4:-4]), dx, dy)
                for dx in (-1, 0, 1) for dy in (-1, 0, 1)))
    al = np.roll(np.roll(small, best[2], 0), best[1], 1)
    diff = ndimage.gaussian_filter(np.abs(al - inp).sum(axis=2), 1.5)
    strong = ndimage.binary_opening(diff > 45, iterations=3)
    lab, n = ndimage.label(strong)
    sizes = ndimage.sum(strong, lab, range(1, n + 1))
    keep = np.isin(lab, 1 + np.nonzero(sizes >= 0.15 * sizes.max())[0])
    keep = ndimage.binary_dilation(keep, iterations=3)
    keep = ndimage.binary_closing(keep, iterations=4)
    keep = ndimage.binary_fill_holes(keep)
    keep = ndimage.binary_dilation(keep, iterations=1)
    keep[:2] = keep[-2:] = False
    keep[:, :2] = keep[:, -2:] = False
    # 色合わせ：まわりの輪（変わっていないところ）で、チャンネルごとの比を元の絵にそろえる
    ring = ndimage.binary_dilation(keep, iterations=12) & ~ndimage.binary_dilation(keep, iterations=3) & (a_in > 200)
    gain = np.clip(inp[ring].mean(axis=0) / np.maximum(al[ring].mean(axis=0), 1), 0.85, 1.15)
    al = np.clip(al * gain, 0, 255)
    soft = np.clip(ndimage.gaussian_filter(keep.astype(np.float32), 1.2) * 1.15, 0, 1)
    alpha = (soft * a_in).astype(np.float32)
    ys, xs = np.nonzero(alpha > 2)
    bx0, by0, bx1, by1 = xs.min(), ys.min(), xs.max() + 1, ys.max() + 1
    rgb_day = al[by0:by1, bx0:bx1]
    rgb_night = np.clip(rgb_day * ratio_full[y0 + by0:y0 + by1, x0 + bx0:x0 + bx1], 0, 255)
    a = alpha[by0:by1, bx0:bx1, None]
    for key, rgb in (("day", rgb_day), ("night", rgb_night)):
        scene_items[key].append((name, Image.fromarray(np.concatenate([rgb, a], axis=2).astype(np.uint8), "RGBA")))
    # 奥行き：描き込んだところに重なる手前の家具のうち、いちばん手前のもの（そのかたまりより手前に描く）
    sub = front_mask[y0 + by0:y0 + by1, x0 + bx0:x0 + bx1][keep[by0:by1, bx0:bx1]]
    over = [meta[k - 1]["baseY"] for k, c in zip(*np.unique(sub[sub > 0], return_counts=True)) if c >= 150]
    scene_meta[name] = {"x": int(x0 + bx0), "y": int(y0 + by0), "w": int(bx1 - bx0), "h": int(by1 - by0),
                        "baseY": int(max(over, default=0)), "gain": [round(float(v), 3) for v in gain], "frames": []}
    # 動きのコマ：NB3 に描き込みを渡して描いてもらった次のコマ（scene/anim/<名前>-<番号>.jpg）。
    # 1 コマ目（上の描き込み）との差があるところだけを切り抜いて、1 コマ目の上に重ねる（変わらない家具がちらつかないように）
    al0 = al / gain
    near = ndimage.binary_dilation(keep, iterations=24)
    for path in sorted((SC / "anim").glob(f"{name}-*.jpg")):
        fr = np.asarray(Image.open(path).convert("RGB").resize((w, h), Image.LANCZOS)).astype(np.float32)
        b2 = min(((np.median(np.abs(np.roll(np.roll(fr, dy, 0), dx, 1) - al0)[4:-4, 4:-4]), dx, dy)
                  for dx in (-1, 0, 1) for dy in (-1, 0, 1)))
        fr = np.roll(np.roll(fr, b2[2], 0), b2[1], 1)
        d = ndimage.gaussian_filter(np.abs(fr - al0).sum(axis=2), 1.2)
        mk = ndimage.binary_opening(d > 30, iterations=1) & near
        lab, n = ndimage.label(mk)
        if n:
            sizes = ndimage.sum(mk, lab, range(1, n + 1))
            mk = np.isin(lab, 1 + np.nonzero(sizes >= 40)[0])
        mk = ndimage.binary_closing(ndimage.binary_dilation(mk, iterations=2), iterations=2)
        mk = ndimage.binary_fill_holes(mk)
        mk[:2] = mk[-2:] = False
        mk[:, :2] = mk[:, -2:] = False
        if not mk.any() or mk.mean() > 0.3:
            print("  コマを使わない", path.name, round(float(mk.mean()), 3), b2)
            continue
        sa = np.clip(ndimage.gaussian_filter(mk.astype(np.float32), 1.0) * 1.2, 0, 1) * a_in
        ys, xs = np.nonzero(sa > 2)
        fx0, fy0, fx1, fy1 = xs.min(), ys.min(), xs.max() + 1, ys.max() + 1
        rd = np.clip(fr * gain, 0, 255)[fy0:fy1, fx0:fx1]
        rn = np.clip(rd * ratio_full[y0 + fy0:y0 + fy1, x0 + fx0:x0 + fx1], 0, 255)
        fa = sa[fy0:fy1, fx0:fx1, None]
        key = f"{name}#{len(scene_meta[name]['frames']) + 1}"
        for kk, rgb in (("day", rd), ("night", rn)):
            scene_items[kk].append((key, Image.fromarray(np.concatenate([rgb, fa], axis=2).astype(np.uint8), "RGBA")))
        scene_meta[name]["frames"].append({"key": key, "x": int(x0 + fx0), "y": int(y0 + fy0), "w": int(fx1 - fx0), "h": int(fy1 - fy0)})
pos, size = pack(scene_items["day"])
for key in ("day", "night"):
    atlas = Image.new("RGBA", size)
    for k, im in scene_items[key]:
        atlas.paste(im, pos[k])
    atlas.save(OUT / f"scene-{key}.webp", quality=90, method=6)
for k, m in scene_meta.items():
    m["ax"], m["ay"] = pos[k]
    for f in m["frames"]:
        f["ax"], f["ay"] = pos[f.pop("key")]
    print(k, {kk: v for kk, v in m.items() if kk != "frames"}, "コマ", len(m["frames"]))
for m in scene_meta.values():
    m.pop("gain")

json.dump({"size": [W, H], "front": meta, "sprites": sprite_meta, "scenes": scene_meta}, open(OUT / "house.json", "w"), ensure_ascii=False, indent=1)

"""Draw the lip sync mouths (あいうえお, small and wide, and closed) for NEMU. and Nelka.

Each mouth is a 512 x 512 cell of the model's mouth atlas, drawn in the model's own colours:
an outline, a dark inside with a darker band at the top, the tongue and the upper teeth (3 tones, like the other cells).
Shapes are drawn 4 times as large and scaled down, for smooth edges.

    python draw_mouths.py nemu out/nemu-lips.png
    python draw_mouths.py nelka out/nelka-lips.png [--nose atlas.png]

The result is 8 x 2 cells (4096 x 1024): row 1 is A1 A2 I1 I2 U1 U2 E1 E2, row 2 is O1 O2 N and 5 empty cells.
build_vrm.py puts it under the model's atlas.
"""

import argparse
import math

from PIL import Image, ImageChops, ImageDraw, ImageFilter

CELL = 512
SCALE = 4
ORDER = ["A1", "A2", "I1", "I2", "U1", "U2", "E1", "E2", "O1", "O2", "N"]

STYLES = {
    # Colours taken from the model's own mouth cells
    "nemu": {
        "outline": (66, 36, 84), "inside": (176, 80, 128), "shade": (140, 62, 110),
        "tongue": (240, 136, 176), "teeth": (250, 248, 252), "teeth_shade": (226, 214, 238),
        "line": 8.0, "center": 283, "size": 4.2, "closed": (84, 50, 94),
    },
    "nelka": {
        "outline": (64, 18, 46), "inside": (156, 48, 54), "shade": (104, 26, 38),
        "tongue": (234, 136, 140), "teeth": (252, 250, 250), "teeth_shade": (232, 220, 224),
        "line": 5.5, "center": 283, "size": 2.0, "closed": (64, 27, 47),
    },
}

# Shapes follow the usual anime "あいうえお" mouths: pointed corners, an almost flat upper lip,
# a round lower edge. あ and え are a half moon (え flatter), い the same half moon filled with the upper teeth,
# う a small oval, お a tall round.
# w: half width. top: how far the upper edge rises in the middle. bottom: depth of the lower edge.
# top_curve / bottom_curve: 1 = a parabola (pointed corners), 2 = an ellipse (round corners).
# teeth: 1 fills the mouth with the teeth (い), 0 shows the inside. tongue: how much of the tongue shows (0..1).
SHAPES = {
    "A1": dict(w=40, top=3, bottom=30, top_curve=1.0, bottom_curve=1.8, teeth=0, tongue=0.45),
    "A2": dict(w=48, top=5, bottom=50, top_curve=1.0, bottom_curve=1.9, teeth=0, tongue=0.5),
    "I1": dict(w=36, top=2, bottom=27, top_curve=1.0, bottom_curve=1.6, teeth=1, tongue=0),
    "I2": dict(w=50, top=3, bottom=34, top_curve=1.0, bottom_curve=1.7, teeth=1, tongue=0),
    "U1": dict(w=17, top=9, bottom=10, top_curve=2.0, bottom_curve=2.0, teeth=0, tongue=0),
    "U2": dict(w=24, top=13, bottom=14, top_curve=2.0, bottom_curve=2.0, teeth=0, tongue=0.3),
    "E1": dict(w=36, top=2, bottom=26, top_curve=1.0, bottom_curve=1.7, teeth=0, tongue=0.4),
    "E2": dict(w=48, top=3, bottom=36, top_curve=1.0, bottom_curve=1.8, teeth=0, tongue=0.45),
    "O1": dict(w=26, top=25, bottom=26, top_curve=2.0, bottom_curve=2.0, teeth=0, tongue=0.4),
    "O2": dict(w=34, top=33, bottom=34, top_curve=2.0, bottom_curve=2.0, teeth=0, tongue=0.45),
}


def edge(x, height, curve):
    """The height of an edge at x (-1..1): a parabola (curve 1) or an ellipse (curve 2), 0 at the corners."""
    return height * max(0.0, 1 - abs(x) ** 2) ** (1 / curve)


def outline_points(shape, cx, cy, size, steps=160):
    """The closed outline of an open mouth (upper edge left to right, lower edge right to left)."""
    w = shape["w"] * size
    top, bottom = shape["top"] * size, shape["bottom"] * size
    xs = [-1 + 2 * i / steps for i in range(steps + 1)]
    upper = [(cx + x * w, cy - edge(x, top, shape["top_curve"])) for x in xs]
    lower = [(cx + x * w, cy + edge(x, bottom, shape["bottom_curve"])) for x in reversed(xs)]
    return upper + lower


def open_mouth(shape, style):
    big = CELL * SCALE
    size = style["size"] * SCALE
    # The shape's vertical middle sits at style["center"]
    cy = style["center"] * SCALE + (shape["top"] - shape["bottom"]) * size / 2
    cx = big / 2
    points = outline_points(shape, cx, cy, size)
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).polygon(points, fill=255)
    w = shape["w"] * size
    top = cy - shape["top"] * size
    bottom = cy + shape["bottom"] * size
    height = bottom - top
    if shape["teeth"]:
        # い: the upper teeth fill the mouth, with a soft shade along the lower edge
        inside = Image.new("RGBA", (big, big), style["teeth"] + (255,))
        shade = outline_points(dict(shape, top=-shape["bottom"] * 0.45), cx, cy, size)
        ImageDraw.Draw(inside).polygon(shade, fill=style["teeth_shade"] + (255,))
    else:
        inside = Image.new("RGBA", (big, big), style["inside"] + (255,))
        draw = ImageDraw.Draw(inside)
        # A darker band under the upper lip
        draw.ellipse([cx - w * 1.2, top - height * 0.8, cx + w * 1.2, top + height * 0.3], fill=style["shade"] + (255,))
        if shape["tongue"]:
            rise = height * shape["tongue"]
            draw.ellipse([cx - w * 0.7, bottom - rise, cx + w * 0.7, bottom + rise * 1.1], fill=style["tongue"] + (255,))
    cell = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    cell.paste(inside, (0, 0), mask)
    line = Image.new("L", (big, big), 0)
    ImageDraw.Draw(line).line(points + [points[0]], fill=255, width=int(style["line"] * SCALE), joint="curve")
    cell.paste(style["outline"] + (255,), (0, 0), line)
    return cell


def closed_mouth(style):
    """Lips pressed together in the middle of speaking (ん, っ, m, p, b): a short, almost straight line."""
    big = CELL * SCALE
    size = style["size"] * SCALE
    cx, cy = big / 2, style["center"] * SCALE + 4 * SCALE
    w = 34 * size
    points = [(cx + x * w, cy + 5 * size * (x * x) - 2 * size) for x in [i / 40 - 1 for i in range(81)]]
    line = Image.new("L", (big, big), 0)
    draw = ImageDraw.Draw(line)
    draw.line(points, fill=255, width=int(style["line"] * 1.25 * SCALE), joint="curve")
    for x, y in (points[0], points[-1]):
        r = style["line"] * 1.25 * SCALE / 2
        draw.ellipse([x - r, y - r, x + r, y + r], fill=255)
    cell = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    cell.paste(style["closed"] + (255,), (0, 0), line)
    return cell


def draw(who, nose=None):
    style = STYLES[who]
    sheet = Image.new("RGBA", (CELL * 8, CELL * 2), (0, 0, 0, 0))
    for index, name in enumerate(ORDER):
        big = closed_mouth(style) if name == "N" else open_mouth(SHAPES[name], style)
        cell = big.resize((CELL, CELL), Image.LANCZOS)
        if nose is not None:
            # Nelka's cells carry the tip of the nose above the mouth: keep it in every new cell too
            cell = Image.alpha_composite(nose, cell)
        sheet.paste(cell, ((index % 8) * CELL, (index // 8) * CELL))
    return sheet


def nose_of(atlas_path):
    """The part of the closed-mouth cell (top left) above the mouth: Nelka's nose tip."""
    atlas = Image.open(atlas_path).convert("RGBA")
    cell = atlas.crop((0, 0, CELL, CELL))
    keep = Image.new("L", (CELL, CELL), 0)
    ImageDraw.Draw(keep).rectangle([0, 0, CELL, 200], fill=255)
    nose = Image.new("RGBA", (CELL, CELL), (0, 0, 0, 0))
    nose.paste(cell, (0, 0), ImageChops.multiply(keep, cell.getchannel("A")))
    return nose


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("who", choices=sorted(STYLES))
    parser.add_argument("out")
    parser.add_argument("--nose", help="the model's mouth atlas, to copy the nose tip into each cell")
    args = parser.parse_args()
    draw(args.who, nose_of(args.nose) if args.nose else None).save(args.out)

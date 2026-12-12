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
        "line": 7.0, "center": 283, "size": 2.0, "closed": (84, 50, 94),
    },
    "nelka": {
        "outline": (64, 18, 46), "inside": (156, 48, 54), "shade": (104, 26, 38),
        "tongue": (234, 136, 140), "teeth": (252, 250, 250), "teeth_shade": (232, 220, 224),
        "line": 5.0, "center": 283, "size": 1.15, "closed": (64, 27, 47),
    },
}

# Half width, height of the top edge above the middle line (negative: the top dips), depth of the bottom edge,
# roundness of the top and bottom (2 = ellipse, larger = squarer), teeth (thickness), tongue (how much shows, 0..1)
SHAPES = {
    "A1": dict(w=70, top=10, bottom=58, round_top=2.0, round_bottom=2.2, teeth=0, tongue=0.45),
    "A2": dict(w=86, top=18, bottom=112, round_top=2.0, round_bottom=2.4, teeth=16, tongue=0.55),
    "I1": dict(w=84, top=4, bottom=22, round_top=2.0, round_bottom=2.6, teeth=13, tongue=0),
    "I2": dict(w=100, top=8, bottom=40, round_top=2.2, round_bottom=2.8, teeth=22, tongue=0),
    "U1": dict(w=27, top=24, bottom=26, round_top=2.0, round_bottom=2.0, teeth=0, tongue=0),
    "U2": dict(w=36, top=34, bottom=38, round_top=2.0, round_bottom=2.0, teeth=0, tongue=0.25),
    "E1": dict(w=80, top=6, bottom=40, round_top=2.0, round_bottom=2.4, teeth=13, tongue=0.35),
    "E2": dict(w=96, top=10, bottom=74, round_top=2.0, round_bottom=2.6, teeth=19, tongue=0.45),
    "O1": dict(w=42, top=38, bottom=46, round_top=2.0, round_bottom=2.1, teeth=0, tongue=0.4),
    "O2": dict(w=54, top=58, bottom=74, round_top=2.0, round_bottom=2.2, teeth=6, tongue=0.5),
}


def edge(x, height, roundness):
    """The height of a superellipse edge at x (-1..1)."""
    return height * max(0.0, 1 - abs(x) ** roundness) ** (1 / roundness)


def outline_points(shape, cx, cy, size):
    """The closed outline of an open mouth (top edge left to right, bottom edge right to left)."""
    w = shape["w"] * size
    top, bottom = shape["top"] * size, shape["bottom"] * size
    steps = 160
    points = []
    for i in range(steps + 1):
        x = -1 + 2 * i / steps
        points.append((cx + x * w, cy - edge(x, top, shape["round_top"])))
    for i in range(steps, -1, -1):
        x = -1 + 2 * i / steps
        points.append((cx + x * w, cy + edge(x, bottom, shape["round_bottom"])))
    return points


def open_mouth(shape, style):
    big = CELL * SCALE
    size = style["size"] * SCALE
    # Middle line: the shape's vertical middle sits at style["center"]
    cy = style["center"] * SCALE + (shape["top"] - shape["bottom"]) * size / 2
    cx = big / 2
    points = outline_points(shape, cx, cy, size)
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).polygon(points, fill=255)
    inside = Image.new("RGBA", (big, big), style["inside"] + (255,))
    draw = ImageDraw.Draw(inside)
    w = shape["w"] * size
    top = cy - shape["top"] * size
    bottom = cy + shape["bottom"] * size
    height = bottom - top
    # Darker band at the top (the roof of the mouth)
    draw.ellipse([cx - w * 1.3, top - height * 0.9, cx + w * 1.3, top + height * 0.42], fill=style["shade"] + (255,))
    # Tongue at the bottom
    if shape["tongue"]:
        rise = height * shape["tongue"]
        draw.ellipse([cx - w * 0.78, bottom - rise, cx + w * 0.78, bottom + rise * 1.1], fill=style["tongue"] + (255,))
    # Upper teeth: a band along the top edge
    if shape["teeth"]:
        teeth = Image.new("L", (big, big), 0)
        band = shape["teeth"] * size
        lower = [(x, y + band) for x, y in points[:161]]
        ImageDraw.Draw(teeth).polygon(points[:161] + lower[::-1], fill=255)
        shade = Image.new("L", (big, big), 0)
        ImageDraw.Draw(shade).polygon([(x, y + band * 0.55) for x, y in points[:161]] + lower[::-1], fill=255)
        inside.paste(style["teeth"] + (255,), (0, 0), teeth)
        inside.paste(style["teeth_shade"] + (255,), (0, 0), shade)
    cell = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    cell.paste(inside, (0, 0), mask)
    # Outline
    line = Image.new("L", (big, big), 0)
    ImageDraw.Draw(line).line(points + [points[0]], fill=255, width=int(style["line"] * SCALE), joint="curve")
    cell.paste(style["outline"] + (255,), (0, 0), line)
    return cell


def closed_mouth(style):
    """Lips pressed together in the middle of speaking (ん, っ, m, p, b): a short, almost straight line."""
    big = CELL * SCALE
    size = style["size"] * SCALE
    cx, cy = big / 2, style["center"] * SCALE + 4 * SCALE
    w = 62 * size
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

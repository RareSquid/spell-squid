#!/usr/bin/env python3
"""Draw the toolbar icon set into icons/.

A Squid Suite badge — badge #1B1E23 on nothing, 1px edge #3D434C — carrying a
bone "A" over a pink squiggle. Drawn at 8x and downsampled so the 16 px cut
still reads. Rerun `npm run icons` after any change; the PNGs are committed so
a build never needs Python.

Requires Pillow (`pip install pillow`).
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icons"
FONT = ROOT / "assets" / "fonts" / "DMSans-Bold.ttf"

BADGE = (27, 30, 35, 255)      # --badge  #1B1E23
EDGE = (61, 67, 76, 255)       # --edge   #3D434C
BONE = (221, 225, 230, 255)    # --bone   #DDE1E6
PINK = (255, 160, 196, 255)    # --secondary #FFA0C4
SIZES = (16, 32, 48, 96, 128)
SUPERSAMPLE = 8


def draw_icon(size: int) -> Image.Image:
    s = size * SUPERSAMPLE
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    radius = int(s * 0.19)
    d.rounded_rectangle([0, 0, s - 1, s - 1], radius=radius, fill=BADGE)
    # Inset hairline: strokes sit inside the badge, never outside it.
    inset = max(1, int(s * 0.008))
    d.rounded_rectangle(
        [inset, inset, s - 1 - inset, s - 1 - inset],
        radius=max(1, radius - inset),
        outline=EDGE,
        width=max(1, int(s * 0.018)),
    )

    # The letter A, optically centred in the upper two thirds.
    cap = int(s * 0.58)
    font = ImageFont.truetype(str(FONT), cap)
    box = font.getbbox("A")
    text_w = box[2] - box[0]
    text_h = box[3] - box[1]
    tx = (s - text_w) / 2 - box[0]
    ty = s * 0.445 - text_h / 2 - box[1]
    d.text((tx, ty), "A", font=font, fill=BONE)

    # Squiggle sitting clear below the letter's feet: two sine periods, pink.
    wave_y = int(s * 0.795)
    amp = s * 0.032
    thickness = max(2, int(s * 0.038))
    left = s * 0.26
    right = s * 0.74
    steps = 240
    points = []
    import math

    for i in range(steps + 1):
        t = i / steps
        x = left + (right - left) * t
        y = wave_y + amp * math.sin(t * math.pi * 4)
        points.append((x, y))
    d.line(points, fill=PINK, width=thickness, joint="curve")

    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    OUT.mkdir(exist_ok=True)
    for size in SIZES:
        path = OUT / f"icon-{size}.png"
        draw_icon(size).save(path)
        print(f"{path.relative_to(ROOT)}  {size}x{size}")


if __name__ == "__main__":
    main()
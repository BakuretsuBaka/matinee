"""Builds every Matinee app icon from build/icon-source.png (the museum-with-a-play-button artwork).

Writes build/icon.png (Windows/Linux, near full-bleed), build/icon.icns (macOS, on Apple's icon grid with a
drop shadow) and the Android launcher icons (legacy square + round, and the adaptive foreground). The source
is a rounded square on pure black; the black around it becomes transparent. Needs Pillow; the .icns step
needs macOS (iconutil).

    python3 -m pip install Pillow && python3 build/make-icon.py
"""
import os
import shutil
import subprocess
import tempfile
from collections import deque

from PIL import Image, ImageChops, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, "..", "android", "app", "src", "main", "res")
SIZE = 1024


def squircle():
    """The artwork's rounded square, cropped square, with transparent corners."""
    src = Image.open(os.path.join(HERE, "icon-source.png")).convert("RGB")
    w, h = src.size
    px = src.load()
    # the black outside the shape is connected to the corners: flood it
    outside = bytearray(w * h)
    q = deque([(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)])
    while q:
        x, y = q.popleft()
        if x < 0 or y < 0 or x >= w or y >= h or outside[y * w + x] or max(px[x, y]) > 2:
            continue
        outside[y * w + x] = 1
        q.extend(((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)))
    mask = Image.new("L", (w, h))
    mask.putdata([0 if o else 255 for o in outside])
    mask = mask.filter(ImageFilter.MinFilter(7)).filter(ImageFilter.MaxFilter(7))  # drop stray specks of dust
    mask = mask.filter(ImageFilter.GaussianBlur(1.2))  # soften the stair-steps
    box = mask.point(lambda a: 255 if a > 127 else 0).getbbox()
    side = max(box[2] - box[0], box[3] - box[1])
    cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    crop = (round(cx - side / 2), round(cy - side / 2), round(cx + side / 2), round(cy + side / 2))
    out = src.convert("RGBA")
    out.putalpha(mask)
    return out.crop(crop)


def on_canvas(art, side, offset, shadow=False):
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    if shadow:
        sh = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
        m = art.resize((side, side), Image.LANCZOS).getchannel("A").point(lambda a: a * 110 // 255)
        sh.paste((0, 0, 0, 255), (offset, offset + 14), m)
        img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(18)))
    img.alpha_composite(art.resize((side, side), Image.LANCZOS), (offset, offset))
    return img


def glyph(art):
    """Just the white building and play button, on transparent: Android's adaptive-icon foreground."""
    g = Image.new("RGBA", art.size, (250, 250, 250, 0))
    a = art.convert("RGB").point(lambda v: max(0, min(255, (v - 60) * 255 // 130))).split()[0]
    g.putalpha(ImageChops.multiply(a, art.getchannel("A")))
    return g


def android(art):
    dens = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    g = glyph(art)
    for name, px in dens.items():
        d = os.path.join(RES, f"mipmap-{name}")
        art.resize((px, px), Image.LANCZOS).save(os.path.join(d, "ic_launcher.png"))
        rnd = Image.new("RGBA", (px * 4, px * 4), (0, 0, 0, 0))
        circle = Image.new("L", rnd.size, 0)
        ImageDraw.Draw(circle).ellipse((0, 0, rnd.size[0] - 1, rnd.size[1] - 1), fill=255)
        rnd.paste(art.resize(rnd.size, Image.LANCZOS), mask=circle)
        rnd.resize((px, px), Image.LANCZOS).save(os.path.join(d, "ic_launcher_round.png"))
        # adaptive foreground: 108dp canvas, launchers show the middle 72dp, so the artwork's width maps to 72dp
        full = round(px * 108 / 48)
        inner = round(full * 72 / 108)
        fg = Image.new("RGBA", (full, full), (0, 0, 0, 0))
        fg.alpha_composite(g.resize((inner, inner), Image.LANCZOS), ((full - inner) // 2, (full - inner) // 2))
        fg.save(os.path.join(d, "ic_launcher_foreground.png"))


def main():
    art = squircle()
    # Windows / Linux: almost full-bleed rounded square
    on_canvas(art, 976, 24).save(os.path.join(HERE, "icon.png"))

    # macOS: Apple's grid (824px shape centred on 1024, with shadow)
    mac = on_canvas(art, 824, 100, shadow=True)
    if shutil.which("iconutil"):
        with tempfile.TemporaryDirectory() as tmp:
            iset = os.path.join(tmp, "icon.iconset")
            os.mkdir(iset)
            for pt in (16, 32, 128, 256, 512):
                for scale in (1, 2):
                    px = pt * scale
                    name = f"icon_{pt}x{pt}{'@2x' if scale == 2 else ''}.png"
                    mac.resize((px, px), Image.LANCZOS).save(os.path.join(iset, name))
            subprocess.run(["iconutil", "-c", "icns", iset, "-o", os.path.join(HERE, "icon.icns")], check=True)
    else:
        print("iconutil not found (not on macOS?): skipped icon.icns")

    android(art)


if __name__ == "__main__":
    main()

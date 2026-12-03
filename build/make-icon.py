"""Generates the Matinee app icon: a gold "M" inside a lit cinema marquee.

Writes build/icon.png (Windows/Linux, near full-bleed) and build/icon.icns
(macOS, on Apple's icon grid with a drop shadow). Needs Pillow; the .icns step
needs macOS (iconutil).

    python3 -m pip install Pillow && python3 build/make-icon.py
"""
import os
import shutil
import subprocess
import tempfile

from PIL import Image, ImageChops, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
SS = 4  # supersampling factor for smooth edges
SIZE = 1024
GOLD_HI = (250, 216, 130)
GOLD_LO = (214, 146, 44)
BULB = (255, 214, 120)


def vgradient(w, h, top, bottom):
    g = Image.new("RGB", (1, h))
    for y in range(h):
        t = y / max(h - 1, 1)
        g.putpixel((0, y), tuple(round(a + (b - a) * t) for a, b in zip(top, bottom)))
    return g.resize((w, h))


def rrect_mask(size, box, radius):
    m = Image.new("L", size, 0)
    ImageDraw.Draw(m).rounded_rectangle(box, radius=radius, fill=255)
    return m


def render(x0, y0, side, radius, shadow):
    S = SIZE * SS
    s = lambda v: round(v * SS)
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    box = (s(x0), s(y0), s(x0 + side), s(y0 + side))

    if shadow:
        sh = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        ImageDraw.Draw(sh).rounded_rectangle(
            (box[0], box[1] + s(14), box[2], box[3] + s(14)), radius=s(radius), fill=(0, 0, 0, 110))
        img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(s(18))))

    shape = rrect_mask((S, S), box, s(radius))

    # background: dark gradient with a warm spotlight in the middle
    bg = vgradient(S, S, (38, 36, 48), (10, 10, 14)).convert("RGBA")
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    cx, cy, r = s(x0 + side / 2), s(y0 + side * 0.5), s(side * 0.42)
    ImageDraw.Draw(glow).ellipse((cx - r, cy - r, cx + r, cy + r), fill=(232, 176, 74, 70))
    bg.alpha_composite(glow.filter(ImageFilter.GaussianBlur(s(side * 0.16))))

    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    layer.paste(bg, mask=shape)

    # marquee bulbs around the edge, with a soft halo
    inset = side * 0.085
    bx0, by0, bx1, by1 = x0 + inset, y0 + inset, x0 + side - inset, y0 + side - inset
    n = 9  # bulbs per side (corners shared)
    pts = set()
    for i in range(n):
        t = i / (n - 1)
        pts |= {(bx0 + (bx1 - bx0) * t, by0), (bx0 + (bx1 - bx0) * t, by1),
                (bx0, by0 + (by1 - by0) * t), (bx1, by0 + (by1 - by0) * t)}
    br = side * 0.021
    halo = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    bulbs = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    hd, bd = ImageDraw.Draw(halo), ImageDraw.Draw(bulbs)
    for px, py in pts:
        hr = br * 2.2
        hd.ellipse((s(px - hr), s(py - hr), s(px + hr), s(py + hr)), fill=BULB + (120,))
        bd.ellipse((s(px - br), s(py - br), s(px + br), s(py + br)), fill=BULB + (255,))
        cr = br * 0.45
        bd.ellipse((s(px - cr - br * 0.2), s(py - cr - br * 0.2), s(px + cr - br * 0.2), s(py + cr - br * 0.2)),
                   fill=(255, 246, 220, 255))
    layer.alpha_composite(halo.filter(ImageFilter.GaussianBlur(s(br * 1.1))))
    layer.alpha_composite(bulbs)

    # inner sign panel with a thin gold rule
    pin = side * 0.16
    pbox = (s(x0 + pin), s(y0 + pin), s(x0 + side - pin), s(y0 + side - pin))
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle(pbox, radius=s(side * 0.07), fill=(14, 14, 19, 235),
                        outline=GOLD_LO + (255,), width=s(side * 0.008))

    # the M, gold gradient
    mw, mh = side * 0.42, side * 0.34
    mx, my = x0 + (side - mw) / 2, y0 + (side - mh) / 2
    shape_uv = [(0, 1), (0, 0), (.2, 0), (.5, .48), (.8, 0), (1, 0), (1, 1), (.8, 1),
                (.8, .36), (.57, .72), (.43, .72), (.2, .36), (.2, 1)]
    poly = [(s(mx + u * mw), s(my + v * mh)) for u, v in shape_uv]
    mmask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mmask).polygon(poly, fill=255)
    gold = vgradient(S, S, GOLD_HI, GOLD_LO)
    # subtle glow under the letter
    mglow = Image.new("RGBA", (S, S), GOLD_LO + (0,))
    mglow.putalpha(mmask.point(lambda a: a * 0.55))
    layer.alpha_composite(mglow.filter(ImageFilter.GaussianBlur(s(side * 0.03))))
    layer.paste(gold, mask=mmask)

    # clip everything to the icon shape
    a = ImageChops.multiply(layer.getchannel("A"), shape)
    layer.putalpha(a)
    img.alpha_composite(layer)
    return img.resize((SIZE, SIZE), Image.LANCZOS)


def main():
    # Windows / Linux: almost full-bleed rounded square
    render(24, 24, 976, 190, shadow=False).save(os.path.join(HERE, "icon.png"))

    # macOS: Apple's grid (824px shape centred on 1024, with shadow)
    mac = render(100, 100, 824, 185, shadow=True)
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
    mac.save(os.path.join(HERE, "icon-mac-preview.png")) if os.environ.get("PREVIEW") else None


if __name__ == "__main__":
    main()

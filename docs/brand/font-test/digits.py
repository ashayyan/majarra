"""Pixel-font digit legibility test for BRAND.md.

For each candidate font and each device pixel size (CSS 12/14/16/20/24/36 at 100/125/150% scale),
rasterise glyphs with a 50% threshold (same rule as the T3 Electron test) and measure:
  - min pairwise differing pixels between digits 0-9 (and which pair)
  - differing pixels between '5' and 'S' (the Pixelify failure), and 5 vs s
  - missing glyphs for the dashboard character set
Also writes a contact sheet PNG for visual review.
Fonts: google/fonts ofl/ (Jersey10-Regular, Silkscreen-Regular, Micro5-Regular, Tiny5[...] saved as Tiny5.ttf,
PixelifySans[wght] saved as PixelifySans.ttf). Needs Pillow.
Usage: python3 digits.py <fonts_dir> <out_dir>
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FONTS = {
    "Pixelify Sans": "PixelifySans.ttf",
    "Silkscreen": "Silkscreen-Regular.ttf",
    "Jersey 10": "Jersey10-Regular.ttf",
    "Tiny5": "Tiny5.ttf",
    "Micro 5": "Micro5-Regular.ttf",
}
CSS = [12, 14, 16, 20, 24, 36]
SCALES = [1.0, 1.25, 1.5]
NEEDED = "0123456789,.$%:+-SABCDEFGHIJKLMNOPQRTUVWXYZ"
DIGITS = "0123456789"


def bitmap(font, ch, size):
    w, h = size * 2, size * 2
    im = Image.new("L", (w, h), 0)
    ImageDraw.Draw(im).text((size // 4, size // 4), ch, font=font, fill=255)
    return [1 if p > 127 else 0 for p in im.getdata()]


def diff(a, b):
    return sum(x != y for x, y in zip(a, b))


def main(fdir, odir):
    fdir, odir = Path(fdir), Path(odir)
    odir.mkdir(parents=True, exist_ok=True)
    results = {}
    for name, file in FONTS.items():
        path = fdir / file
        nf = ImageFont.truetype(str(path), 40)
        notdef = bitmap(nf, chr(0xFFFF), 40)
        missing = [c for c in NEEDED if bitmap(nf, c, 40) == notdef]
        res = {"missing": missing, "sizes": {}}
        for css in CSS:
            for sc in SCALES:
                px = round(css * sc)
                f = ImageFont.truetype(str(path), px)
                maps = {c: bitmap(f, c, px) for c in DIGITS + "Ss"}
                best = (None, 10**9)
                for i in range(10):
                    for j in range(i + 1, 10):
                        d = diff(maps[DIGITS[i]], maps[DIGITS[j]])
                        if d < best[1]:
                            best = (DIGITS[i] + DIGITS[j], d)
                res["sizes"][f"{css}@{int(sc*100)}"] = {
                    "devicePx": px,
                    "minPair": best[0],
                    "minDiff": best[1],
                    "five_vs_S": diff(maps["5"], maps["S"]),
                    "five_vs_s": diff(maps["5"], maps["s"]),
                    "empty": [c for c in DIGITS if sum(maps[c]) == 0],
                }
        results[name] = res
    (odir / "results.json").write_text(json.dumps(results, indent=2))
    for name, res in results.items():
        print(f"\n{name}  missing={''.join(res['missing']) or '-'}")
        for k, v in res["sizes"].items():
            print(f"  {k:>7} dev{v['devicePx']:>3}  minPair {v['minPair']} {v['minDiff']:>4}   5vsS {v['five_vs_S']:>4}  5vss {v['five_vs_s']:>4}  empty {v['empty']}")

    # contact sheet: each font at 12/16/24/36 CSS px, 100% scale, plus 5/S side by side
    sample = "0123456789  128,450  $0.84  17:05  5S 5S"
    rows = []
    for name, file in FONTS.items():
        for css in [12, 16, 24, 36]:
            rows.append((name, file, css))
    H = sum(c + 14 for _, _, c in rows) + 20
    sheet = Image.new("RGB", (900, H), (11, 10, 26))
    d = ImageDraw.Draw(sheet)
    label = ImageFont.load_default()
    y = 10
    for name, file, css in rows:
        f = ImageFont.truetype(str(fdir / file), css)
        d.text((8, y + css // 2 - 5), f"{name} {css}px", font=label, fill=(160, 146, 124))
        d.text((170, y), sample, font=f, fill=(255, 244, 214))
        y += css + 14
    sheet.save(odir / "sheet.png")
    big = sheet.resize((sheet.width * 2, sheet.height * 2), Image.NEAREST)
    big.save(odir / "sheet@2x.png")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])

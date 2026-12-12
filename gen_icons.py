"""アイコン生成スクリプト（要 Pillow）。揺れる3本の線（赤・青・墨）を数式で描く。"""
import math
from pathlib import Path

from PIL import Image, ImageDraw

ICONS_DIR = Path(__file__).parent / "icons"
ICONS_DIR.mkdir(exist_ok=True)

FRAME = (47, 125, 91)    # #2F7D5B（タイムシートの緑）
PAPER = (249, 252, 248)  # #F9FCF8
LINES = [(201, 47, 71), (38, 43, 48), (36, 99, 198)]  # 赤えんぴつ・黒鉛・青えんぴつ


def points(index):
    """512×512 の座標系。index 本目の波線の点列"""
    base = 162 + index * 94
    return [
        (x, base + math.sin(x / 40 + index * 1.7) * 26 + math.sin(x / 13 + index * 4) * 5)
        for x in range(112, 401, 6)
    ]


def draw_png(size, inset=0.0):
    scale = 4
    big = Image.new("RGB", (512 * scale, 512 * scale), FRAME)
    draw = ImageDraw.Draw(big)
    margin = 56 + 512 * inset
    k = (512 - 2 * margin) / 400

    def at(x, y):
        return ((margin + (x - 56) * k) * scale, (margin + (y - 56) * k) * scale)

    draw.rounded_rectangle([*at(56, 56), *at(456, 456)], radius=56 * k * scale, fill=PAPER)
    width = int(30 * k * scale)
    for i, color in enumerate(LINES):
        pts = [at(x, y) for x, y in points(i)]
        draw.line(pts, fill=color, width=width, joint="curve")
        for x, y in (pts[0], pts[-1]):
            draw.ellipse([x - width / 2, y - width / 2, x + width / 2, y + width / 2], fill=color)
    return big.resize((size, size), Image.LANCZOS)


def save_svg():
    paths = "".join(
        f'<polyline points="{" ".join(f"{x},{y:.1f}" for x, y in points(i))}" fill="none" '
        f'stroke="rgb{color}" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/>'
        for i, color in enumerate(LINES)
    )
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">'
        f'<rect width="512" height="512" rx="96" fill="rgb{FRAME}"/>'
        f'<rect x="56" y="56" width="400" height="400" rx="56" fill="rgb{PAPER}"/>{paths}</svg>'
    )
    (ICONS_DIR / "icon.svg").write_text(svg, encoding="utf-8")


save_svg()
draw_png(192).save(ICONS_DIR / "icon-192.png")
draw_png(512).save(ICONS_DIR / "icon-512.png")
draw_png(512, inset=0.08).save(ICONS_DIR / "icon-maskable-512.png")
print("icons generated")

"""test.mjs が書き出したファイルを、Pillow(別実装のデコーダ)で読み直して照合する。

実行: python tests/verify.py <test.mjsの出力先フォルダ>
"""
import io
import sys
import zipfile
from pathlib import Path

from PIL import Image, ImageChops, ImageStat

W, H = 320, 240
out = Path(sys.argv[1])
frames = [Image.frombytes("RGBA", (W, H), (out / f"frame{i}.rgba").read_bytes()) for i in range(3)]


def same(a, b):
    # 完全に透明な画素の色は問わない
    blank = Image.new("RGBA", a.size)
    a = Image.composite(a, blank, a.getchannel("A").point(lambda v: 255 if v else 0))
    b = Image.composite(b, blank, b.getchannel("A").point(lambda v: 255 if v else 0))
    return ImageChops.difference(a, b).getbbox(alpha_only=False) is None


def seek_all(name):
    with Image.open(out / name) as image:
        for i in range(image.n_frames):
            image.seek(i)
            yield image.convert("RGBA"), image.info.get("duration"), image.info.get("loop")


apng = list(seek_all("anim.png"))
assert len(apng) == 3 and all(same(f, src) for (f, _, _), src in zip(apng, frames)), "APNGが一致しない"
assert apng[0][1] == 125 and apng[0][2] == 0

assert same(Image.open(out / "still.png").convert("RGBA"), frames[0]), "PNGが一致しない"

for name in ("out.gif", "dither.gif"):
    gif = list(seek_all(name))
    assert len(gif) == 3 and gif[0][2] == 0, f"{name}: コマ数かループが違う"
    for (decoded, _, _), src in zip(gif, frames):
        mask = src.getchannel("A").point(lambda v: 255 if v >= 128 else 0)
        diff = ImageChops.difference(decoded.convert("RGB"), src.convert("RGB"))
        mean = sum(ImageStat.Stat(diff, mask).mean) / 3
        # 右半分は乱数ノイズ(255色では表せない)なので、平均誤差で見る
        assert mean < 14, f"{name}: 色の誤差が大きい {mean}"
        left = ImageStat.Stat(diff.crop((0, 0, W // 2 - 8, H)), mask.crop((0, 0, W // 2 - 8, H))).mean
        assert max(left) < 8, f"{name}: 平らな部分の誤差が大きい {left}"

assert [d for _, d, _ in seek_all("out.gif")] == [130, 120, 130] or sum(d for _, d, _ in seek_all("out.gif")) == 380

with zipfile.ZipFile(out / "frames.zip") as archive:
    assert archive.testzip() is None and archive.namelist() == ["frame_01.png", "frame_02.png"]
    assert same(Image.open(io.BytesIO(archive.read("frame_02.png"))).convert("RGBA"), frames[1])

print("OK: PNG / APNG / GIF / ZIP を確認しました")

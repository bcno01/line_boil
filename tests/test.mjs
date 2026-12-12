// 加工エンジンと書き出しのテスト。実行: node tests/test.mjs [出力先フォルダ]
// 出力先を指定すると、できたファイルを書き出す(tests/verify.py で中身を検査できる)。
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { prepare, renderFrame } from "../src/engine.js";
import { encodeGif } from "../src/encode/gif.js";
import { encodeApng, encodePng } from "../src/encode/png.js";
import { encodeZip } from "../src/encode/zip.js";

const W = 320;
const H = 240;

/** 透明地に、塗りのある四角と黒い輪郭線。右半分はノイズでLZWの辞書リセットを起こす */
function testImage({ noisy = false } = {}) {
  const data = new Uint8ClampedArray(W * H * 4);
  let s = 1;
  const rand = () => (s = (Math.imul(s, 48271) >>> 0) % 2147483647) & 255;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const inside = x >= 40 && x < 280 && y >= 40 && y < 200;
      const line = inside && (x < 46 || x >= 274 || y < 46 || y >= 194);
      if (noisy && x > W / 2) data.set([rand(), rand(), rand(), 255], i);
      else if (line) data.set([20, 20, 30, 255], i);
      else if (inside) data.set([240, 138, 93, 255], i);
    }
  }
  return { width: W, height: H, data };
}

const params = {
  mode: "edge", frames: 3, fps: 8, seed: 1, amount: 2.5, scale: 40, rough: 0.6, pulse: 0.4,
  paper: 0.2, focus: 0.8, colorOffset: 4, threshold: 0.22, wash: 0.15, ink: "#24406b",
  background: "none", backgroundColor: "#bfe3e0",
};
const still = { ...params, amount: 0, rough: 0, pulse: 0, paper: 0, colorOffset: 0 };
const render = (image, p, mask = null) => {
  const prep = prepare(image, p, mask);
  return Array.from({ length: p.frames }, (_, i) => renderFrame(prep, p, i));
};
const differing = (a, b) => a.reduce((n, v, i) => n + (Math.abs(v - b[i]) > 2 ? 1 : 0), 0);

const image = testImage();

// 揺れを全部0にすると元画像のまま
for (const mode of ["edge", "whole"]) {
  assert.equal(differing(render(image, { ...still, mode })[0], image.data), 0, `${mode}: 0なら変化なし`);
}
// 色ずれは、揺れ0でもほぼ元画像(線の境目の混色だけ)
assert.ok(differing(render(image, { ...still, mode: "offset" })[0], image.data) < 2000);

// どの種類でも、コマごとに絵が変わり、同じ設定なら同じ結果になる
for (const mode of ["edge", "whole", "offset", "sketch"]) {
  const frames = render(image, { ...params, mode });
  assert.ok(differing(frames[0], frames[1]) > 100, `${mode}: コマが違う`);
  assert.equal(differing(frames[0], render(image, { ...params, mode })[0]), 0, `${mode}: 再現する`);
}

// 固定した場所は動かない(紙のがたつきは全体が動くので0にする)
const mask = new Uint8Array(W * H).fill(255);
const locked = render(image, { ...params, mode: "whole", paper: 0 }, mask);
assert.equal(differing(locked[0], image.data), 0, "全面固定なら変化なし");

// 色ずれで、暗い色の広い塗りが周りの色に置き換わらない(細い線だけを線として扱う)
const dark = testImage();
for (let y = 70; y < 170; y++) {
  for (let x = 100; x < 220; x++) dark.data.set([61, 90, 128, 255], (y * W + x) * 4);
}
const shifted = render(dark, { ...still, mode: "offset" })[0];
assert.deepEqual([...shifted.subarray((120 * W + 160) * 4, (120 * W + 160) * 4 + 4)], [61, 90, 128, 255]);

// 背景を指定すると不透明になる
const filled = render(image, { ...params, background: "cream" })[0];
assert.ok(filled.every((v, i) => i % 4 !== 3 || v === 255));
assert.deepEqual([...filled.subarray(0, 3)], [247, 241, 225]);

const frames = render(testImage({ noisy: true }), params);
const files = {
  "out.gif": encodeGif(frames, W, H, 8),
  "dither.gif": encodeGif(frames, W, H, 12, { dither: true }),
  "anim.png": await encodeApng(frames, W, H, 8),
  "still.png": await encodePng(frames[0], W, H),
  "frames.zip": encodeZip([
    { name: "frame_01.png", data: new Uint8Array(await (await encodePng(frames[0], W, H)).arrayBuffer()) },
    { name: "frame_02.png", data: new Uint8Array(await (await encodePng(frames[1], W, H)).arrayBuffer()) },
  ]),
};
const outDir = process.argv[2];
if (outDir) {
  await mkdir(outDir, { recursive: true });
  for (const [name, blob] of Object.entries(files)) {
    await writeFile(join(outDir, name), new Uint8Array(await blob.arrayBuffer()));
  }
  for (let i = 0; i < frames.length; i++) await writeFile(join(outDir, `frame${i}.rgba`), frames[i]);
}
console.log("OK: すべてのテストに合格しました");

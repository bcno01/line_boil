// PNG / APNG の書き出し(RGBA 8bit)。圧縮はブラウザ標準の CompressionStream を使う。
import { crc32 } from "./crc32.js";

const SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function header(width, height) {
  const data = new Uint8Array(13);
  const view = new DataView(data.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  data[8] = 8; // ビット深度
  data[9] = 6; // RGBA
  return chunk("IHDR", data);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** 行ごとに一番小さくなりそうなフィルターを選んでから圧縮する */
async function compress(rgba, width, height) {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  const candidates = [0, 1, 2, 4].map((type) => ({ type, line: new Uint8Array(stride) }));
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    let best = null;
    let bestScore = Infinity;
    for (const candidate of candidates) {
      const { type, line } = candidate;
      let score = 0;
      for (let i = 0; i < stride; i++) {
        const left = i >= 4 ? rgba[row + i - 4] : 0;
        const up = y > 0 ? rgba[row - stride + i] : 0;
        const corner = y > 0 && i >= 4 ? rgba[row - stride + i - 4] : 0;
        const predict = type === 0 ? 0 : type === 1 ? left : type === 2 ? up : paeth(left, up, corner);
        const v = (rgba[row + i] - predict) & 255;
        line[i] = v;
        score += v < 128 ? v : 256 - v;
      }
      if (score < bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
    raw[y * (stride + 1)] = best.type;
    raw.set(best.line, y * (stride + 1) + 1);
  }
  const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function encodePng(rgba, width, height) {
  const data = await compress(rgba, width, height);
  return new Blob([SIGNATURE, header(width, height), chunk("IDAT", data), chunk("IEND", new Uint8Array(0))], {
    type: "image/png",
  });
}

export async function encodeApng(frames, width, height, fps) {
  const parts = [SIGNATURE, header(width, height)];
  const actl = new Uint8Array(8); // コマ数と繰り返し回数(0=無限)
  new DataView(actl.buffer).setUint32(0, frames.length);
  parts.push(chunk("acTL", actl));

  let sequence = 0;
  for (let i = 0; i < frames.length; i++) {
    const fctl = new Uint8Array(26);
    const view = new DataView(fctl.buffer);
    view.setUint32(0, sequence++);
    view.setUint32(4, width);
    view.setUint32(8, height);
    view.setUint16(20, 1); // 表示時間 = 1/fps 秒
    view.setUint16(22, fps);
    // dispose_op=0, blend_op=0(毎コマ全面を置き換える)
    parts.push(chunk("fcTL", fctl));

    const data = await compress(frames[i], width, height);
    if (i === 0) {
      parts.push(chunk("IDAT", data));
    } else {
      const body = new Uint8Array(4 + data.length);
      new DataView(body.buffer).setUint32(0, sequence++);
      body.set(data, 4);
      parts.push(chunk("fdAT", body));
    }
  }
  parts.push(chunk("IEND", new Uint8Array(0)));
  return new Blob(parts, { type: "image/png" });
}

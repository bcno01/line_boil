// アニメGIFの書き出し。全コマ共通の255色(メディアンカット法)+透明1色。

const TRANSPARENT = 255;
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

const bin = (r, g, b) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

function buildPalette(frames, maxColors) {
  const count = new Float64Array(32768);
  const sum = [new Float64Array(32768), new Float64Array(32768), new Float64Array(32768)];
  for (const frame of frames) {
    for (let i = 0; i < frame.length; i += 4) {
      if (frame[i + 3] < 128) continue;
      const key = bin(frame[i], frame[i + 1], frame[i + 2]);
      count[key]++;
      sum[0][key] += frame[i];
      sum[1][key] += frame[i + 1];
      sum[2][key] += frame[i + 2];
    }
  }
  const colors = [];
  for (let key = 0; key < 32768; key++) {
    if (!count[key]) continue;
    colors.push({ n: count[key], c: [0, 1, 2].map((ch) => sum[ch][key] / count[key]) });
  }

  const measure = (items) => {
    let channel = 0;
    let range = -1;
    let n = 0;
    for (const item of items) n += item.n;
    for (let ch = 0; ch < 3; ch++) {
      let lo = 255;
      let hi = 0;
      for (const item of items) {
        lo = Math.min(lo, item.c[ch]);
        hi = Math.max(hi, item.c[ch]);
      }
      if (hi - lo > range) {
        range = hi - lo;
        channel = ch;
      }
    }
    return { items, channel, score: items.length > 1 ? range * Math.sqrt(n) : -1, n };
  };

  const boxes = colors.length ? [measure(colors)] : [];
  while (boxes.length && boxes.length < maxColors) {
    let target = 0;
    for (let i = 1; i < boxes.length; i++) if (boxes[i].score > boxes[target].score) target = i;
    const box = boxes[target];
    if (box.score < 0) break;
    box.items.sort((a, b) => a.c[box.channel] - b.c[box.channel]);
    let half = 0;
    let cut = 0;
    while (cut < box.items.length - 1 && half < box.n / 2) half += box.items[cut++].n;
    cut = Math.max(1, cut);
    boxes.splice(target, 1, measure(box.items.slice(0, cut)), measure(box.items.slice(cut)));
  }

  return boxes.map(({ items, n }) =>
    [0, 1, 2].map((ch) => Math.round(items.reduce((s, item) => s + item.c[ch] * item.n, 0) / n))
  );
}

function indexFrame(rgba, width, palette, cache, dither) {
  const out = new Uint8Array(rgba.length / 4);
  for (let i = 0, p = 0; p < out.length; i += 4, p++) {
    if (rgba[i + 3] < 128) {
      out[p] = TRANSPARENT;
      continue;
    }
    let r = rgba[i];
    let g = rgba[i + 1];
    let b = rgba[i + 2];
    if (dither) {
      // コマ間でちらつかないよう、位置だけで決まる組織的ディザにする
      const t = (BAYER[((p / width) & 3) * 4 + (p % width & 3)] - 7.5) * 1.5;
      r = Math.max(0, Math.min(255, r + t));
      g = Math.max(0, Math.min(255, g + t));
      b = Math.max(0, Math.min(255, b + t));
    }
    const key = bin(r, g, b);
    let index = cache[key];
    if (index < 0) {
      let best = Infinity;
      for (let c = 0; c < palette.length; c++) {
        const d = (palette[c][0] - r) ** 2 * 3 + (palette[c][1] - g) ** 2 * 4 + (palette[c][2] - b) ** 2 * 2;
        if (d < best) {
          best = d;
          index = c;
        }
      }
      cache[key] = index;
    }
    out[p] = index;
  }
  return out;
}

/** GIFのLZW圧縮(最小コード長8) */
function lzw(indices) {
  const CLEAR = 256;
  const END = 257;
  const out = [];
  const table = new Int16Array(4096 * 256).fill(-1);
  let size = 9;
  let next = END + 1;
  let buffer = 0;
  let bits = 0;
  const emit = (code) => {
    buffer |= code << bits;
    bits += size;
    while (bits >= 8) {
      out.push(buffer & 255);
      buffer >>>= 8;
      bits -= 8;
    }
  };

  emit(CLEAR);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    if (table[key] >= 0) {
      prefix = table[key];
      continue;
    }
    emit(prefix);
    if (next < 4096) {
      if (next >= 1 << size) size++;
      table[key] = next++;
    } else {
      emit(CLEAR);
      table.fill(-1);
      size = 9;
      next = END + 1;
    }
    prefix = k;
  }
  emit(prefix);
  emit(END);
  if (bits > 0) out.push(buffer & 255);
  return out;
}

export function encodeGif(frames, width, height, fps, { dither = false } = {}) {
  const palette = buildPalette(frames, 255);
  if (!palette.length) palette.push([0, 0, 0]);
  const cache = new Int16Array(32768).fill(-1);
  const bytes = [];
  const word = (v) => bytes.push(v & 255, (v >> 8) & 255);
  const text = (s) => bytes.push(...[...s].map((c) => c.charCodeAt(0)));

  text("GIF89a");
  word(width);
  word(height);
  bytes.push(0xf7, 0, 0); // 256色の全体パレット
  for (let i = 0; i < 256; i++) bytes.push(...(palette[i] ?? [0, 0, 0]));
  bytes.push(0x21, 0xff, 11);
  text("NETSCAPE2.0");
  bytes.push(3, 1, 0, 0, 0); // 無限ループ

  const parts = [new Uint8Array(bytes)];
  let elapsed = 0;
  for (let f = 0; f < frames.length; f++) {
    // GIFの時間は1/100秒単位なので、丸め誤差が積もらないように割り振る
    const until = Math.round(((f + 1) * 100) / fps);
    const delay = until - elapsed;
    elapsed = until;
    const data = lzw(indexFrame(frames[f], width, palette, cache, dither));
    const block = [0x21, 0xf9, 4, 0x09, delay & 255, delay >> 8, TRANSPARENT, 0, 0x2c, 0, 0, 0, 0];
    block.push(width & 255, width >> 8, height & 255, height >> 8, 0, 8);
    for (let i = 0; i < data.length; i += 255) {
      const length = Math.min(255, data.length - i);
      block.push(length);
      for (let j = 0; j < length; j++) block.push(data[i + j]);
    }
    block.push(0);
    parts.push(new Uint8Array(block));
  }
  parts.push(new Uint8Array([0x3b]));
  return new Blob(parts, { type: "image/gif" });
}

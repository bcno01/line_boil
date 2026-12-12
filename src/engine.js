// ラインボイルの加工エンジン。DOMに依存しない純粋な数値計算だけで、乱数(ノイズ)で画素の参照位置をずらす。
// 学習モデルや外部サービスは一切使わない。

/** 画素数で指定する値は「長辺800px」を基準にしているので、実際の大きさに合わせて拡大縮小する */
const REFERENCE_SIZE = 800;

const BACKGROUNDS = { cream: "#f7f1e1", white: "#ffffff" };

export function hexToRgb(hex) {
  const n = parseInt(String(hex).replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hash(a, b, c) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1440662683);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** -1〜1の決定的な乱数 */
const random = (a, b, c) => hash(a, b, c) / 2147483647.5 - 1;

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** 2次元パーリンノイズ(周期period、おおよそ±amp)を out に加算する */
export function addNoise(out, w, h, period, seed, amp) {
  if (!amp) return;
  const p = Math.max(1.5, period);
  const offX = (random(seed, 1, 7) + 1) / 2;
  const offY = (random(seed, 2, 7) + 1) / 2;
  const gw = Math.ceil(w / p) + 3;
  const gh = Math.ceil(h / p) + 3;
  const gx = new Float32Array(gw * gh);
  const gy = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const angle = (hash(i, j, seed) / 4294967296) * Math.PI * 2;
      gx[j * gw + i] = Math.cos(angle);
      gy[j * gw + i] = Math.sin(angle);
    }
  }
  const cellX = new Int32Array(w);
  const fracX = new Float32Array(w);
  const fadeX = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const u = x / p + offX;
    cellX[x] = Math.floor(u);
    fracX[x] = u - cellX[x];
    fadeX[x] = fade(fracX[x]);
  }
  const gain = amp * 1.41;
  for (let y = 0, i = 0; y < h; y++) {
    const v = y / p + offY;
    const cy = Math.floor(v);
    const fy = v - cy;
    const sy = fade(fy);
    for (let x = 0; x < w; x++, i++) {
      const a = cy * gw + cellX[x];
      const b = a + gw;
      const fx = fracX[x];
      const n00 = gx[a] * fx + gy[a] * fy;
      const n10 = gx[a + 1] * (fx - 1) + gy[a + 1] * fy;
      const n01 = gx[b] * fx + gy[b] * (fy - 1);
      const n11 = gx[b + 1] * (fx - 1) + gy[b + 1] * (fy - 1);
      const top = n00 + (n10 - n00) * fadeX[x];
      const bottom = n01 + (n11 - n01) * fadeX[x];
      out[i] += (top + (bottom - top) * sy) * gain;
    }
  }
}

/** 一辺 2r+1 の平均(縦横に分けて計算する) */
export function boxBlur(src, w, h, r) {
  if (r < 1) return Float32Array.from(src);
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  blurAxis(src, tmp, h, w, w, 1, r);
  blurAxis(tmp, out, w, h, 1, w, r);
  return out;
}

function blurAxis(src, dst, lines, length, lineStep, step, r) {
  const norm = 1 / (2 * r + 1);
  for (let line = 0; line < lines; line++) {
    const base = line * lineStep;
    const at = (i) => src[base + (i < 0 ? 0 : i >= length ? length - 1 : i) * step];
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += at(i);
    for (let i = 0; i < length; i++) {
      dst[base + i * step] = sum * norm;
      sum += at(i + r + 1) - at(i - r);
    }
  }
}

/** 一辺 2r+1 の最大値(線のまわりへ影響範囲を広げる) */
function dilate(src, w, h, r) {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  maxAxis(src, tmp, h, w, w, 1, r);
  maxAxis(tmp, out, w, h, 1, w, r);
  return out;
}

function maxAxis(src, dst, lines, length, lineStep, step, r) {
  const size = 2 * r + 1;
  const forward = new Float32Array(length);
  const backward = new Float32Array(length);
  for (let line = 0; line < lines; line++) {
    const base = line * lineStep;
    for (let i = 0; i < length; i++) {
      const v = src[base + i * step];
      forward[i] = i % size === 0 ? v : Math.max(forward[i - 1], v);
    }
    for (let i = length - 1; i >= 0; i--) {
      const v = src[base + i * step];
      backward[i] = i === length - 1 || i % size === size - 1 ? v : Math.max(backward[i + 1], v);
    }
    for (let i = 0; i < length; i++) {
      dst[base + i * step] = Math.max(backward[Math.max(0, i - r)], forward[Math.min(length - 1, i + r)]);
    }
  }
}

function premultiply(data) {
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    out[i] = data[i] * a;
    out[i + 1] = data[i + 1] * a;
    out[i + 2] = data[i + 2] * a;
    out[i + 3] = data[i + 3];
  }
  return out;
}

/** 白の上に重ねたときの明るさ(0〜1) */
function luminance(data) {
  const out = new Float32Array(data.length / 4);
  for (let i = 0, p = 0; p < out.length; i += 4, p++) {
    const a = data[i + 3] / 255;
    const l = (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) / 255;
    out[p] = l * a + (1 - a);
  }
  return out;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** 線画抽出: まわりより暗い画素をインクにする(適応的しきい値) */
function sketchLayer(data, lum, w, h, k, params) {
  const near = boxBlur(lum, w, h, Math.round(0.6 * k));
  const around = boxBlur(boxBlur(lum, w, h, Math.max(1, Math.round(3 * k))), w, h, Math.max(1, Math.round(3 * k)));
  const [ir, ig, ib] = hexToRgb(params.ink);
  const low = params.threshold * 0.3;
  const out = new Uint8ClampedArray(data.length);
  for (let p = 0, i = 0; p < lum.length; p++, i += 4) {
    const ink = clamp01((around[p] - near[p] - low) / 0.07);
    const washA = (data[i + 3] / 255) * params.wash;
    const rest = washA * (1 - ink);
    out[i] = ir * ink + data[i] * rest;
    out[i + 1] = ig * ink + data[i + 1] * rest;
    out[i + 2] = ib * ink + data[i + 2] * rest;
    out[i + 3] = 255 * (ink + rest);
  }
  return out;
}

/** 色ズレ用に「線の層」と「線を周囲の色で埋めた塗りの層」に分ける */
function splitLines(data, lum, w, h, k) {
  const n = w * h;
  // 明るさのクロージング(膨張→収縮)は細い暗部だけを消すので、その差が大きい画素が「線」。
  // 暗い色で塗られた広い面は差が出ず、塗りのまま残る
  const radius = Math.max(2, Math.round(14 * k));
  const widened = dilate(lum, w, h, radius);
  for (let p = 0; p < n; p++) widened[p] = 1 - widened[p];
  const closed = dilate(widened, w, h, radius);
  for (let p = 0; p < n; p++) closed[p] = 1 - closed[p];
  const line = new Uint8ClampedArray(n * 4);
  const paint = premultiply(data);
  const known = new Uint8Array(n);
  const queued = new Uint8Array(n);
  const amount = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const a = data[p * 4 + 3] / 255;
    // 透明な画素は明るさ1(白)扱いなので線にならない
    // 中途半端な値は塗りを薄くしてしまうので、切り替わりの幅は狭くする
    amount[p] = a > 0 ? clamp01((0.46 - lum[p]) / 0.08) * clamp01((closed[p] - lum[p] - 0.15) / 0.1) : 0;
    known[p] = amount[p] === 0 ? 1 : 0;
    for (let c = 0; c < 4; c++) line[p * 4 + c] = paint[p * 4 + c] * amount[p];
  }

  const neighbours = [0, 0, 0, 0];
  const around = (p) => {
    const x = p % w;
    neighbours[0] = x > 0 ? p - 1 : -1;
    neighbours[1] = x < w - 1 ? p + 1 : -1;
    neighbours[2] = p >= w ? p - w : -1;
    neighbours[3] = p < n - w ? p + w : -1;
    return neighbours;
  };

  let frontier = [];
  for (let p = 0; p < n; p++) {
    if (!known[p] && around(p).some((q) => q >= 0 && known[q])) {
      frontier.push(p);
      queued[p] = 1;
    }
  }
  while (frontier.length) {
    for (const p of frontier) {
      let r = 0, g = 0, b = 0, a = 0, count = 0;
      for (const q of around(p)) {
        if (q < 0 || !known[q]) continue;
        r += paint[q * 4];
        g += paint[q * 4 + 1];
        b += paint[q * 4 + 2];
        a += paint[q * 4 + 3];
        count++;
      }
      paint[p * 4] = r / count;
      paint[p * 4 + 1] = g / count;
      paint[p * 4 + 2] = b / count;
      paint[p * 4 + 3] = a / count;
    }
    for (const p of frontier) known[p] = 1;
    const next = [];
    for (const p of frontier) {
      for (const q of around(p)) {
        if (q >= 0 && !known[q] && !queued[q]) {
          next.push(q);
          queued[q] = 1;
        }
      }
    }
    frontier = next;
  }
  return { line, paint };
}

/** 輪郭の近くほど1になる重み */
function edgeWeight(lum, data, w, h, radius) {
  const mag = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const up = y > 0 ? -w : 0;
    const down = y < h - 1 ? w : 0;
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const l = x > 0 ? p - 1 : p;
      const r = x < w - 1 ? p + 1 : p;
      const dl = Math.abs(lum[r] - lum[l]) + Math.abs(lum[p + down] - lum[p + up]);
      const da = Math.abs(data[r * 4 + 3] - data[l * 4 + 3]) + Math.abs(data[(p + down) * 4 + 3] - data[(p + up) * 4 + 3]);
      mag[p] = clamp01((dl + da / 255 - 0.04) * 4);
    }
  }
  return boxBlur(dilate(mag, w, h, radius), w, h, radius);
}

/** 暗→明の向き。この向きに参照位置をずらすと線が細く、逆にずらすと太くなる */
function gradientField(lum, w, h, k) {
  const soft = boxBlur(lum, w, h, Math.max(1, Math.round(1.2 * k)));
  const nx = new Float32Array(w * h);
  const ny = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const up = y > 0 ? -w : 0;
    const down = y < h - 1 ? w : 0;
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const dx = soft[x < w - 1 ? p + 1 : p] - soft[x > 0 ? p - 1 : p];
      const dy = soft[p + down] - soft[p + up];
      const len = Math.hypot(dx, dy) + 0.04;
      nx[p] = dx / len;
      ny[p] = dy / len;
    }
  }
  return { nx, ny };
}

/**
 * 元画像(アルファ非乗算RGBA)と設定から、全コマで使い回す下ごしらえをする。
 * mask は画素ごとの「固定する度合い」(0〜255)。null なら固定なし。
 */
export function prepare({ width: w, height: h, data }, params, mask = null) {
  const k = Math.max(w, h) / REFERENCE_SIZE;
  let lum = luminance(data);
  let base = null;
  let paint = null;
  let shape = data;

  if (params.mode === "sketch") {
    base = sketchLayer(data, lum, w, h, k, params);
    // 揺れの重みは抽出後の線を基準にする
    shape = base;
    lum = new Float32Array(w * h);
    for (let p = 0; p < lum.length; p++) lum[p] = 1 - base[p * 4 + 3] / 255;
  } else if (params.mode === "offset") {
    const layers = splitLines(data, lum, w, h, k);
    base = layers.line;
    paint = layers.paint;
  } else {
    base = premultiply(data);
  }

  const radius = Math.max(2, Math.round((params.amount + 2) * k));
  const weight = params.mode === "whole" || !params.focus ? null : edgeWeight(lum, shape, w, h, radius);
  const gradient = params.pulse ? gradientField(lum, w, h, k) : null;

  let keep = null;
  if (mask && mask.some((v) => v > 0)) {
    const locked = new Float32Array(w * h);
    for (let p = 0; p < locked.length; p++) locked[p] = mask[p] / 255;
    const soft = boxBlur(locked, w, h, Math.max(1, Math.round(4 * k)));
    keep = new Float32Array(w * h);
    for (let p = 0; p < keep.length; p++) keep[p] = 1 - soft[p];
  }

  return { w, h, k, base, paint, weight, gradient, keep };
}

/** 乗算済みRGBAを (x, y) から双線形補間で読み、out に書く */
function sample(src, w, h, x, y, out) {
  x = x < 0 ? 0 : x > w - 1 ? w - 1 : x;
  y = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
  const x0 = x | 0;
  const y0 = y | 0;
  const fx = x - x0;
  const fy = y - y0;
  const a = (y0 * w + x0) * 4;
  const b = x0 < w - 1 ? a + 4 : a;
  const down = y0 < h - 1 ? w * 4 : 0;
  const wa = (1 - fx) * (1 - fy);
  const wb = fx * (1 - fy);
  const wc = (1 - fx) * fy;
  const wd = fx * fy;
  for (let c = 0; c < 4; c++) {
    out[c] = src[a + c] * wa + src[b + c] * wb + src[a + down + c] * wc + src[b + down + c] * wd;
  }
}

/** 1コマ分の参照位置のずれを作る */
function displacement(prep, params, frame) {
  const { w, h, k, weight, gradient, keep } = prep;
  const seed = hash(params.seed, frame, 101) | 0;
  const dx = new Float32Array(w * h);
  const dy = new Float32Array(w * h);
  addNoise(dx, w, h, params.scale * k, seed + 1, params.amount * k);
  addNoise(dy, w, h, params.scale * k, seed + 2, params.amount * k);
  addNoise(dx, w, h, 3.5 * k, seed + 3, params.rough * k);
  addNoise(dy, w, h, 3.5 * k, seed + 4, params.rough * k);

  let pulse = null;
  if (gradient) {
    pulse = new Float32Array(w * h);
    addNoise(pulse, w, h, Math.max(8, params.scale * 0.8) * k, seed + 5, params.pulse * 2.2 * k);
  }
  const focus = weight ? params.focus : 0;
  if (focus || pulse || keep) {
    for (let p = 0; p < dx.length; p++) {
      const wt = focus ? 1 - focus + focus * weight[p] : 1;
      let x = dx[p] * wt;
      let y = dy[p] * wt;
      if (pulse) {
        x += gradient.nx[p] * pulse[p];
        y += gradient.ny[p] * pulse[p];
      }
      if (keep) {
        x *= keep[p];
        y *= keep[p];
      }
      dx[p] = x;
      dy[p] = y;
    }
  }
  return { dx, dy, seed };
}

/** 1コマを描く。戻り値はアルファ非乗算のRGBA */
export function renderFrame(prep, params, frame) {
  const { w, h, k, base, paint, keep } = prep;
  const { dx, dy, seed } = displacement(prep, params, frame);

  // 用紙全体のガタつき(平行移動とわずかな回転)
  const jitter = params.paper * k * 2;
  const tx = random(seed, 11, 0) * jitter;
  const ty = random(seed, 12, 0) * jitter;
  const turn = (random(seed, 13, 0) * jitter) / (Math.max(w, h) / 2);

  let paintX = null;
  let paintY = null;
  let shiftX = 0;
  let shiftY = 0;
  if (paint) {
    paintX = new Float32Array(w * h);
    paintY = new Float32Array(w * h);
    addNoise(paintX, w, h, params.scale * 1.6 * k, seed + 6, params.amount * k);
    addNoise(paintY, w, h, params.scale * 1.6 * k, seed + 7, params.amount * k);
    const angle = Math.PI * 0.22 + random(seed, 14, 0) * 0.7;
    shiftX = Math.cos(angle) * params.colorOffset * k;
    shiftY = Math.sin(angle) * params.colorOffset * k;
  }

  const bgHex = params.background === "custom" ? params.backgroundColor : BACKGROUNDS[params.background];
  const bg = bgHex ? hexToRgb(bgHex) : null;
  const out = new Uint8ClampedArray(w * h * 4);
  const top = [0, 0, 0, 0];
  const under = [0, 0, 0, 0];

  for (let y = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, p++) {
      const rx = x + tx - turn * (y - h / 2);
      const ry = y + ty + turn * (x - w / 2);
      sample(base, w, h, rx + dx[p], ry + dy[p], top);
      if (paint) {
        const hold = keep ? keep[p] : 1;
        sample(paint, w, h, rx + (paintX[p] - shiftX) * hold, ry + (paintY[p] - shiftY) * hold, under);
        const rest = 1 - top[3] / 255;
        for (let c = 0; c < 4; c++) top[c] += under[c] * rest;
      }
      const i = p * 4;
      const a = top[3];
      if (bg) {
        const rest = 1 - a / 255;
        out[i] = top[0] + bg[0] * rest;
        out[i + 1] = top[1] + bg[1] * rest;
        out[i + 2] = top[2] + bg[2] * rest;
        out[i + 3] = 255;
      } else if (a > 0.5) {
        const inv = 255 / a;
        out[i] = top[0] * inv;
        out[i + 1] = top[1] * inv;
        out[i + 2] = top[2] * inv;
        out[i + 3] = a;
      }
    }
  }
  return out;
}

// 画面の操作。加工と書き出しは worker.js、動画の録画は video.js が受け持つ。
import { SAMPLES } from "./samples.js";
import { recordVideo, videoType } from "./video.js";

const STORAGE_KEY = "yuresen-settings";
const MAX_SIDE = 4096;
const PREVIEW_SIDE = 1200;

const DEFAULTS = {
  mode: "edge", frames: 3, fps: 8, seed: 1,
  amount: 2.5, scale: 40, rough: 0.6, pulse: 0.4, paper: 0.2, focus: 0.8,
  colorOffset: 3.5, threshold: 0.22, wash: 0.15, ink: "#24406b",
  background: "none", backgroundColor: "#bfe3e0",
};
const OUTPUT_DEFAULTS = { size: "800", seconds: "5", dither: false };

const PRESETS = [
  { name: "定番の3コマ", values: {} },
  { name: "ぷるぷるステッカー", values: { mode: "whole", amount: 5, scale: 72, rough: 0.3, pulse: 0.3, paper: 0.6 } },
  { name: "静かな息づかい", values: { frames: 4, fps: 6, amount: 1.2, scale: 52, rough: 0.35, pulse: 0.25, paper: 0.05, focus: 0.9 } },
  { name: "版ずれ印刷", values: { mode: "offset", amount: 2, rough: 0.4, colorOffset: 4 } },
  { name: "青えんぴつ下描き", values: { mode: "sketch", fps: 10, rough: 1.1, wash: 0.1, background: "white" } },
  { name: "大あばれ", values: { mode: "whole", frames: 4, fps: 12, amount: 7, scale: 24, rough: 1.5, pulse: 0.9, paper: 1.4 } },
];

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const view = $("#view");
const viewContext = view.getContext("2d");
const maskCanvas = $("#mask");
const maskContext = maskCanvas.getContext("2d", { willReadFrequently: true });

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
    return { params: { ...DEFAULTS, ...saved.params }, output: { ...OUTPUT_DEFAULTS, ...saved.output } };
  } catch {
    return { params: { ...DEFAULTS }, output: { ...OUTPUT_DEFAULTS } };
  }
}

const { params, output } = loadSettings();

function saveSettings() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ params, output }));
  } catch {
    // 保存できない環境(プライベートブラウズ等)では覚えないだけ
  }
}

const state = {
  image: null, // 読み込んだ画像(ImageBitmapかcanvas)
  name: "yuresen",
  original: null, // プレビュー寸法に縮めた元画像
  frames: [], // 加工済みの ImageData
  onion: new Map(),
  index: 0,
  time: 0, // タイムシート上の位置(1/24秒単位)
  playing: true,
  comparing: false,
  onionOn: false,
  brushOn: false,
  rendering: false,
  pending: false,
  job: 0,
  exporting: false,
  result: null,
};

function setStatus(text, isError = false) {
  $("#status").textContent = text;
  $("#status").classList.toggle("error", isError);
}

// ---- 画像の寸法合わせ ----

function targetSize(limit) {
  const { width, height } = state.image;
  const long = Math.max(width, height);
  const side = Math.min(long, limit || MAX_SIDE, MAX_SIDE);
  const ratio = side / long;
  return [Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio))];
}

function scaled(image, width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, width, height);
  return canvas;
}

const pixels = (canvas) => canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);

/** 固定ブラシの塗り(透明度)を指定の寸法で取り出す */
function maskBytes(width, height) {
  const data = pixels(scaled(maskCanvas, width, height)).data;
  const out = new Uint8Array(width * height);
  let any = false;
  for (let p = 0; p < out.length; p++) {
    out[p] = data[p * 4 + 3];
    any ||= out[p] > 0;
  }
  return any ? out : null;
}

function sendSource(worker, width, height) {
  const { data } = pixels(scaled(state.image, width, height));
  worker.postMessage({ type: "source", source: { width, height, data } }, [data.buffer]);
  worker.postMessage({ type: "mask", mask: maskBytes(width, height) });
}

// ---- プレビュー ----

const previewWorker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });

previewWorker.onmessage = ({ data }) => {
  if (data.type === "progress") return;
  state.rendering = false;
  if (data.id === state.job) {
    if (data.type === "error") {
      setStatus(`加工に失敗しました: ${data.message}`, true);
    } else if (data.type === "frames") {
      showFrames(data);
    }
  }
  if (state.pending) requestRender();
};
previewWorker.onerror = () => setStatus("加工の処理を始められませんでした。新しいブラウザで開き直してください。", true);

function requestRender() {
  if (!state.image) return;
  if (state.rendering) {
    state.pending = true;
    return;
  }
  state.pending = false;
  state.rendering = true;
  state.startedAt = performance.now();
  previewWorker.postMessage({ type: "render", id: ++state.job, params: { ...params } });
  setStatus("加工しています…");
}

let renderTimer = 0;
function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(requestRender, 60);
}

function showFrames({ width, height, buffers }) {
  state.frames = buffers.map((buffer) => new ImageData(new Uint8ClampedArray(buffer), width, height));
  state.onion.clear();
  state.index = state.playing ? celAt(state.time) : state.index % state.frames.length;
  draw();
  const [outW, outH] = targetSize(Number(output.size));
  const seconds = ((performance.now() - state.startedAt) / 1000).toFixed(1);
  setStatus(`出力サイズ ${outW}×${outH}px / ${state.frames.length}コマ / ${params.fps}fps（プレビュー更新 ${seconds}秒）`);
}

/** 画像や出力の大きさが変わったときに、プレビュー用の画像を作り直す */
function resetPreview() {
  if (!state.image) return;
  const limit = Number(output.size) || MAX_SIDE;
  const [width, height] = targetSize(Math.min(limit, PREVIEW_SIDE));
  state.original = scaled(state.image, width, height);
  if (maskCanvas.width !== width || maskCanvas.height !== height) {
    const old = maskCanvas.width ? scaled(maskCanvas, maskCanvas.width, maskCanvas.height) : null;
    maskCanvas.width = width;
    maskCanvas.height = height;
    if (old) maskContext.drawImage(old, 0, 0, width, height);
  }
  view.width = width;
  view.height = height;
  state.frames = [];
  state.onion.clear();
  viewContext.drawImage(state.original, 0, 0);
  state.job++; // 作り直し前の結果は捨てる
  sendSource(previewWorker, width, height);
  requestRender();
}

function onionImage(index) {
  if (!state.onion.has(index)) {
    const n = state.frames.length;
    const { width, height } = view;
    const layers = [
      [state.frames[(index + n - 1) % n], [224, 70, 60], 0.55],
      [state.frames[(index + 1) % n], [40, 110, 220], 0.55],
      [state.frames[index], [30, 30, 36], 0.9],
    ];
    const out = new ImageData(width, height);
    out.data.fill(255);
    for (const [frame, color, strength] of layers) {
      const src = frame.data;
      for (let i = 0; i < src.length; i += 4) {
        const dark = 1 - (src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114) / 255;
        const a = dark * (src[i + 3] / 255) * strength;
        for (let c = 0; c < 3; c++) out.data[i + c] += (color[c] - out.data[i + c]) * a;
      }
    }
    state.onion.set(index, out);
  }
  return state.onion.get(index);
}

function draw() {
  if (state.comparing && state.original) {
    viewContext.clearRect(0, 0, view.width, view.height);
    viewContext.drawImage(state.original, 0, 0);
  } else if (state.frames.length) {
    viewContext.putImageData(state.onionOn ? onionImage(state.index) : state.frames[state.index], 0, 0);
  }
  drawSheet();
}

// ---- タイムシート(24コマ=1秒) ----

const SHEET_FRAMES = 24;

/** タイムシートの frame コマ目に映る絵の番号 */
function celAt(frame) {
  return Math.floor((frame * params.fps) / SHEET_FRAMES + 1e-6) % (state.frames.length || 1);
}

let sheetKey = "";
function drawSheet() {
  const count = state.frames.length;
  if (!count) return;
  const second = Math.floor(state.time / SHEET_FRAMES);
  const first = second * SHEET_FRAMES;
  const key = `${second}/${params.fps}/${count}`;
  if (key !== sheetKey) {
    sheetKey = key;
    // 同じ絵が続く区間ごとに1つのボタンにする
    const starts = [];
    for (let i = 0; i < SHEET_FRAMES; i++) {
      if (i === 0 || celAt(first + i) !== celAt(first + i - 1)) starts.push(i);
    }
    $("#cels").replaceChildren(
      ...starts.map((start, n) => {
        const cel = celAt(first + start);
        const button = document.createElement("button");
        button.type = "button";
        button.className = "cel";
        button.textContent = cel + 1;
        button.title = `${cel + 1}枚目の絵で止める`;
        button.style.gridColumn = `${start + 1} / ${(starts[n + 1] ?? SHEET_FRAMES) + 1}`;
        button.addEventListener("click", () => {
          setPlaying(false);
          state.time = first + start;
          state.index = cel;
          draw();
        });
        return button;
      })
    );
    const held = SHEET_FRAMES / params.fps;
    $("#timing").textContent = Number.isInteger(held)
      ? `24コマで1秒。今は${held}コマ打ち（1秒に${params.fps}枚）です。`
      : `24コマで1秒。今は1秒に${params.fps}枚です。`;
  }
  $("#playhead").style.left = `${((state.time % SHEET_FRAMES) / SHEET_FRAMES) * 100}%`;
}

let lastNow = 0;
let pendingTime = 0;
function tick(now) {
  if (state.playing && !state.comparing && state.frames.length) {
    pendingTime += Math.min(250, now - lastNow);
    const steps = Math.floor((pendingTime * SHEET_FRAMES) / 1000);
    if (steps > 0) {
      pendingTime -= (steps * 1000) / SHEET_FRAMES;
      state.time += steps;
      const next = celAt(state.time);
      if (next === state.index) drawSheet();
      else {
        state.index = next;
        draw();
      }
    }
  } else {
    pendingTime = 0;
  }
  lastNow = now;
  requestAnimationFrame(tick);
}

function setPlaying(playing) {
  state.playing = playing;
  $("#play").textContent = playing ? "停止" : "再生";
}

// ---- 画像の読み込み ----

function useImage(image, name) {
  state.image = image;
  state.name = name;
  maskContext.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
  maskCanvas.width = 0;
  clearResult();
  resetPreview();
}

async function openFile(file) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  try {
    const element = new Image();
    element.src = url;
    await element.decode();
    if (!element.naturalWidth || !element.naturalHeight) throw new Error("大きさの分からない画像です");
    const bitmap = scaled(element, element.naturalWidth, element.naturalHeight);
    useImage(bitmap, file.name.replace(/\.[^.]*$/, "") || "yuresen");
  } catch {
    setStatus(`この画像は開けませんでした: ${file.name}`, true);
  } finally {
    URL.revokeObjectURL(url);
  }
}

$("#open").addEventListener("click", () => $("#file").click());
$("#file").addEventListener("change", (event) => {
  openFile(event.target.files[0]);
  event.target.value = "";
});
for (const button of $$("[data-sample]")) {
  button.addEventListener("click", () => useImage(SAMPLES[button.dataset.sample](), button.dataset.sample));
}

const stage = $("#stage");
for (const type of ["dragenter", "dragover", "dragleave", "drop"]) {
  document.addEventListener(type, (event) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    stage.classList.toggle("dragging", type === "dragenter" || type === "dragover");
    if (type === "drop") openFile(event.dataTransfer.files[0]);
  });
}
document.addEventListener("paste", (event) => {
  const item = [...(event.clipboardData?.items ?? [])].find((i) => i.type.startsWith("image/"));
  if (item) openFile(item.getAsFile());
});

// ---- 再生まわり ----

$("#play").addEventListener("click", () => setPlaying(!state.playing));
document.addEventListener("keydown", (event) => {
  if (event.code !== "Space" || /^(INPUT|SELECT|TEXTAREA|BUTTON|A|VIDEO)$/.test(event.target.tagName)) return;
  event.preventDefault();
  setPlaying(!state.playing);
});

$("#onion").addEventListener("click", () => {
  state.onionOn = !state.onionOn;
  $("#onion").setAttribute("aria-pressed", String(state.onionOn));
  if (state.onionOn) setPlaying(false);
  draw();
});

const compare = $("#compare");
const setComparing = (on) => {
  state.comparing = on;
  draw();
};
compare.addEventListener("pointerdown", () => setComparing(true));
for (const type of ["pointerup", "pointerleave", "pointercancel", "blur", "keyup"]) {
  compare.addEventListener(type, () => setComparing(false));
}
compare.addEventListener("keydown", (event) => {
  if (event.code === "Space" || event.code === "Enter") setComparing(true);
});
compare.addEventListener("contextmenu", (event) => event.preventDefault());

// ---- 固定ブラシ ----

$("#protect").addEventListener("click", () => {
  state.brushOn = !state.brushOn;
  $("#protect").setAttribute("aria-pressed", String(state.brushOn));
  $("#brush-panel").hidden = !state.brushOn;
  maskCanvas.hidden = !state.brushOn;
});

let stroke = null;

function brushPoint(event) {
  const rect = maskCanvas.getBoundingClientRect();
  const ratio = maskCanvas.width / rect.width;
  return { x: (event.clientX - rect.left) * ratio, y: (event.clientY - rect.top) * ratio, ratio };
}

function paint(from, to) {
  const erase = $("#brush-erase").checked;
  maskContext.globalCompositeOperation = erase ? "destination-out" : "source-over";
  maskContext.strokeStyle = "#e0342a";
  maskContext.lineCap = maskContext.lineJoin = "round";
  maskContext.lineWidth = Number($("#brush-size").value) * to.ratio;
  maskContext.beginPath();
  maskContext.moveTo(from.x, from.y);
  maskContext.lineTo(to.x + 0.01, to.y);
  maskContext.stroke();
}

function applyMask() {
  previewWorker.postMessage({ type: "mask", mask: maskBytes(maskCanvas.width, maskCanvas.height) });
  scheduleRender();
}

maskCanvas.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  maskCanvas.setPointerCapture(event.pointerId);
  stroke = brushPoint(event);
  paint(stroke, stroke);
});
maskCanvas.addEventListener("pointermove", (event) => {
  if (!stroke) return;
  const point = brushPoint(event);
  paint(stroke, point);
  stroke = point;
});
for (const type of ["pointerup", "pointercancel"]) {
  maskCanvas.addEventListener(type, () => {
    if (!stroke) return;
    stroke = null;
    applyMask();
  });
}
$("#clear-mask").addEventListener("click", () => {
  maskContext.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
  applyMask();
});

// ---- 設定 ----

const sliders = $$("[data-param]").map((label) => ({
  key: label.dataset.param,
  input: label.querySelector("input"),
  out: label.querySelector("output"),
}));

function formatValue(value, unit) {
  if (unit === "%") return `${Math.round(value * 100)}%`;
  return `${value}${unit ?? ""}`;
}

/** 設定の値を画面の部品へ反映する */
function syncControls() {
  for (const { key, input, out } of sliders) {
    input.value = params[key];
    out.textContent = formatValue(params[key], input.dataset.unit);
  }
  $(`#mode-${params.mode}`).checked = true;
  $(`#bg-${params.background}`).checked = true;
  $("#ink").value = params.ink;
  $("#bg-color").value = params.backgroundColor;
  $("#bg-color-row").hidden = params.background !== "custom";
  for (const element of $$("[data-modes]")) element.hidden = !element.dataset.modes.split(" ").includes(params.mode);
  $$("#presets button").forEach((button, i) => {
    const wanted = { ...DEFAULTS, ...PRESETS[i].values };
    button.setAttribute("aria-pressed", String(Object.keys(wanted).every((k) => k === "seed" || wanted[k] === params[k])));
  });
}

function change(values) {
  Object.assign(params, values);
  syncControls();
  saveSettings();
  clearResult();
  scheduleRender();
}

for (const { key, input } of sliders) {
  input.addEventListener("input", () => change({ [key]: Number(input.value) }));
  input.addEventListener("dblclick", () => change({ [key]: DEFAULTS[key] }));
}
for (const radio of $$('input[name="mode"]')) radio.addEventListener("change", () => change({ mode: radio.value }));
for (const radio of $$('input[name="background"]')) {
  radio.addEventListener("change", () => change({ background: radio.value }));
}
$("#ink").addEventListener("input", (event) => change({ ink: event.target.value }));
$("#bg-color").addEventListener("input", (event) => change({ backgroundColor: event.target.value }));
$("#reroll").addEventListener("click", () => change({ seed: 1 + Math.floor(Math.random() * 1e6) }));
$("#reset").addEventListener("click", () => change({ ...DEFAULTS }));

$("#presets").append(
  ...PRESETS.map((preset) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn small";
    button.textContent = preset.name;
    button.addEventListener("click", () => change({ ...DEFAULTS, ...preset.values, seed: params.seed }));
    return button;
  })
);

$("#size").value = output.size;
$("#seconds").value = output.seconds;
$("#dither").checked = output.dither;
$("#size").addEventListener("change", (event) => {
  output.size = event.target.value;
  saveSettings();
  clearResult();
  resetPreview();
});
$("#seconds").addEventListener("change", (event) => {
  output.seconds = event.target.value;
  saveSettings();
});
$("#dither").addEventListener("change", (event) => {
  output.dither = event.target.checked;
  saveSettings();
});

// ---- 書き出し ----

function clearResult() {
  if (state.result) URL.revokeObjectURL(state.result.url);
  state.result = null;
  $("#result").hidden = true;
  $("#result-image").removeAttribute("src");
  $("#result-video").removeAttribute("src");
}

function formatBytes(bytes) {
  return bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)}KB` : `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

function showResult(blob, fileName, note) {
  clearResult();
  const url = URL.createObjectURL(blob);
  const file = new File([blob], fileName, { type: blob.type });
  state.result = { url, file };
  $("#result-note").textContent = `${fileName}（${formatBytes(blob.size)}）${note ? ` ${note}` : ""}`;
  const isVideo = blob.type.startsWith("video/");
  const isImage = blob.type.startsWith("image/");
  $("#result-image").hidden = !isImage;
  $("#result-video").hidden = !isVideo;
  if (isImage) $("#result-image").src = url;
  if (isVideo) {
    $("#result-video").src = url;
    $("#result-video").play().catch(() => {});
  }
  $("#download").href = url;
  $("#download").download = fileName;
  $("#share").hidden = !navigator.canShare?.({ files: [file] });
  $("#result").hidden = false;
}

/** 書き出し専用のワーカーを使い捨てで動かし、結果を受け取る */
function runExport(width, height, message) {
  const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => {
      if (data.type === "progress") setStatus(`書き出し中… コマを加工 ${data.done}/${data.total}`);
      else if (data.type === "error") reject(new Error(data.message));
      else resolve(data);
    };
    worker.onerror = () => reject(new Error("処理がとまりました。出力の大きさを下げてください。"));
    sendSource(worker, width, height);
    worker.postMessage(message);
  }).finally(() => worker.terminate());
}

async function exportAs(format) {
  if (!state.image || state.exporting) return;
  state.exporting = true;
  $$(".export").forEach((button) => (button.disabled = true));
  clearResult();
  try {
    const [width, height] = targetSize(Number(output.size));
    const settings = { ...params };
    const { fps } = settings;
    const { dither, seconds } = output;
    setStatus("書き出し中…");
    const data = await runExport(width, height, { type: "export", id: 1, params: settings, format, fps, dither });
    const base = `${state.name}_yuresen`;
    if (format === "video") {
      const frames = data.buffers.map((buffer) => new Uint8ClampedArray(buffer));
      const video = await recordVideo(frames, width, height, fps, Number(seconds), (done, total) =>
        setStatus(`録画中… ${Math.round((done / total) * 100)}%（この画面を表示したままにしてください）`)
      );
      showResult(video.blob, `${base}.${video.extension}`);
    } else {
      const extension = { gif: "gif", apng: "png", zip: "zip", sheet: "png" }[format];
      const suffix = { apng: "_anim", sheet: "_sheet" }[format] ?? "";
      showResult(data.blob, `${base}${suffix}.${extension}`, data.note);
    }
    setStatus("書き出しました。下の「保存」を押してください。");
    $("#result").scrollIntoView({ block: "nearest", behavior: "smooth" });
  } catch (error) {
    setStatus(`書き出しに失敗しました: ${error.message}`, true);
  } finally {
    state.exporting = false;
    $$(".export").forEach((button) => (button.disabled = false));
  }
}

for (const button of $$(".export")) button.addEventListener("click", () => exportAs(button.dataset.format));
$("#share").addEventListener("click", () => {
  navigator.share({ files: [state.result.file] }).catch(() => {});
});

const type = videoType();
$("#video-kind").textContent = type ? `ループ${type.startsWith("video/mp4") ? "MP4" : "WebM"}` : "このブラウザは非対応";
$('[data-format="video"]').disabled = !type;

// ---- PWA ----

let installPrompt = null;
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  $("#install").hidden = false;
});
$("#install").addEventListener("click", async () => {
  await installPrompt?.prompt();
  installPrompt = null;
  $("#install").hidden = true;
});
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

syncControls();
// 動きを減らす設定の人には、止まった状態から始める
if (matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(false);
useImage(SAMPLES.doodle(), "doodle");
requestAnimationFrame(tick);

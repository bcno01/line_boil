// 重い計算(加工と書き出し)を画面の外で行うワーカー。
import { prepare, renderFrame } from "./engine.js";
import { encodeGif } from "./encode/gif.js";
import { encodeApng, encodePng } from "./encode/png.js";
import { encodeZip } from "./encode/zip.js";

let source = null;
let mask = null;

/** スプライトシート: 横一列。長くなりすぎる場合は格子状に並べる */
function sheetLayout(count, width) {
  const cols = width * count <= 8192 ? count : Math.ceil(Math.sqrt(count));
  return { cols, rows: Math.ceil(count / cols) };
}

async function exportFile(frames, { format, fps, dither }) {
  const { width, height } = source;
  if (format === "gif") return { blob: encodeGif(frames, width, height, fps, { dither }) };
  if (format === "apng") return { blob: await encodeApng(frames, width, height, fps) };
  if (format === "zip") {
    const files = [];
    for (let i = 0; i < frames.length; i++) {
      const png = await encodePng(frames[i], width, height);
      files.push({ name: `frame_${String(i + 1).padStart(2, "0")}.png`, data: new Uint8Array(await png.arrayBuffer()) });
    }
    return { blob: encodeZip(files) };
  }
  if (format === "sheet") {
    const { cols, rows } = sheetLayout(frames.length, width);
    const sheet = new Uint8ClampedArray(width * cols * height * rows * 4);
    frames.forEach((frame, i) => {
      const left = (i % cols) * width;
      const top = Math.floor(i / cols) * height;
      for (let y = 0; y < height; y++) {
        sheet.set(frame.subarray(y * width * 4, (y + 1) * width * 4), ((top + y) * width * cols + left) * 4);
      }
    });
    return {
      blob: await encodePng(sheet, width * cols, height * rows),
      note: `横${cols}×縦${rows}コマ(1コマ ${width}×${height}px)`,
    };
  }
  throw new Error(`未対応の形式です: ${format}`);
}

self.onmessage = async ({ data: message }) => {
  try {
    if (message.type === "source") {
      source = message.source;
    } else if (message.type === "mask") {
      mask = message.mask;
    } else if (message.type === "render" || message.type === "export") {
      const { id, params } = message;
      const prep = prepare(source, params, mask);
      const frames = [];
      for (let i = 0; i < params.frames; i++) {
        frames.push(renderFrame(prep, params, i));
        self.postMessage({ type: "progress", id, done: i + 1, total: params.frames });
      }
      // video は画面側で録画するので、コマをそのまま返す
      if (message.type === "render" || message.format === "video") {
        const buffers = frames.map((f) => f.buffer);
        self.postMessage({ type: "frames", id, width: source.width, height: source.height, buffers }, buffers);
      } else {
        const result = await exportFile(frames, message);
        self.postMessage({ type: "file", id, ...result });
      }
    }
  } catch (error) {
    self.postMessage({ type: "error", id: message.id, message: String(error?.message ?? error) });
  }
};

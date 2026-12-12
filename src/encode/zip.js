// 無圧縮(store)のZIP。中身のPNGは圧縮済みなので再圧縮しない。
import { crc32 } from "./crc32.js";

function record(length, fields) {
  const out = new Uint8Array(length);
  const view = new DataView(out.buffer);
  for (const [offset, size, value] of fields) {
    if (size === 2) view.setUint16(offset, value, true);
    else view.setUint32(offset, value, true);
  }
  return out;
}

/** files: [{ name, data: Uint8Array }] (名前は半角英数字) */
export function encodeZip(files, date = new Date()) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBytes = new TextEncoder().encode(name);
    const crc = crc32(data);
    const local = record(30, [
      [0, 4, 0x04034b50], [4, 2, 20], [10, 2, time], [12, 2, day],
      [14, 4, crc], [18, 4, data.length], [22, 4, data.length], [26, 2, nameBytes.length],
    ]);
    parts.push(local, nameBytes, data);
    directory.push(
      record(46, [
        [0, 4, 0x02014b50], [4, 2, 20], [6, 2, 20], [12, 2, time], [14, 2, day],
        [16, 4, crc], [20, 4, data.length], [24, 4, data.length], [28, 2, nameBytes.length], [42, 4, offset],
      ]),
      nameBytes
    );
    offset += local.length + nameBytes.length + data.length;
  }
  const size = directory.reduce((sum, part) => sum + part.length, 0);
  const end = record(22, [
    [0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length], [12, 4, size], [16, 4, offset],
  ]);
  return new Blob([...parts, ...directory, end], { type: "application/zip" });
}

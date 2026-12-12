// コマの並びをブラウザ標準の MediaRecorder でループ動画にする(実時間で録画する)。

const CANDIDATES = [
  "video/mp4;codecs=avc1",
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8",
  "video/webm",
  "video/mp4",
];
const OUTPUT_FPS = 30;

export function videoType() {
  if (typeof MediaRecorder === "undefined") return null;
  return CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
}

export async function recordVideo(frames, width, height, fps, seconds, onProgress) {
  const mimeType = videoType();
  if (!mimeType) throw new Error("このブラウザは動画の書き出しに対応していません。GIFかAPNGを使ってください。");

  // H.264は縦横が偶数である必要がある
  const canvas = document.createElement("canvas");
  canvas.width = width - (width % 2);
  canvas.height = height - (height % 2);
  const context = canvas.getContext("2d");
  // 動画は透明を持てないので白地に重ねる
  const cels = frames.map((data) => {
    const source = document.createElement("canvas");
    source.width = width;
    source.height = height;
    source.getContext("2d").putImageData(new ImageData(data, width, height), 0, 0);
    return source;
  });
  const draw = (index) => {
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    context.drawImage(cels[index % cels.length], 0, 0);
  };

  draw(0);
  const stream = canvas.captureStream(0);
  const [track] = stream.getVideoTracks();
  // requestFrame は、ブラウザによってトラックかストリームのどちらかにある
  const push = () => (track.requestFrame ? track : stream).requestFrame?.();
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: Math.min(16e6, Math.max(2e6, width * height * OUTPUT_FPS * 0.2)),
  });
  const chunks = [];
  recorder.ondataavailable = (event) => event.data.size && chunks.push(event.data);
  const stopped = new Promise((resolve, reject) => {
    recorder.onstop = resolve;
    recorder.onerror = (event) => reject(event.error ?? new Error("録画に失敗しました"));
  });

  recorder.start();
  const total = Math.round(seconds * OUTPUT_FPS);
  const start = performance.now();
  for (let i = 0; i < total; i++) {
    draw(Math.floor((i / OUTPUT_FPS) * fps));
    push();
    onProgress(i + 1, total);
    const wait = start + ((i + 1) * 1000) / OUTPUT_FPS - performance.now();
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, wait)));
  }
  recorder.stop();
  await stopped;
  track.stop();
  const type = mimeType.split(";")[0];
  return { blob: new Blob(chunks, { type }), extension: type === "video/mp4" ? "mp4" : "webm" };
}

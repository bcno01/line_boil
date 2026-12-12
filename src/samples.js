// 見本画像。画像ファイルは持たず、その場で図形を描いて作る。

const INK = "#20222b";

function canvas(width, height) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

function shape(g, fill, draw, lineWidth = 12) {
  g.beginPath();
  draw();
  if (fill) {
    g.fillStyle = fill;
    g.fill();
  }
  if (lineWidth) {
    g.lineWidth = lineWidth;
    g.strokeStyle = INK;
    g.stroke();
  }
}

function lettering() {
  const c = canvas(1200, 800);
  const g = c.getContext("2d");
  g.lineCap = g.lineJoin = "round";
  shape(g, "#ffd45c", () => {
    for (let i = 0; i < 24; i++) {
      const r = i % 2 ? 300 : 370;
      const a = (i / 24) * Math.PI * 2;
      g.lineTo(600 + Math.cos(a) * r * 1.45, 400 + Math.sin(a) * r);
    }
    g.closePath();
  });
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = '900 190px "Hiragino Maru Gothic ProN", "Meiryo UI", sans-serif';
  g.lineWidth = 34;
  g.strokeStyle = INK;
  g.strokeText("ゆれる線", 600, 390);
  g.fillStyle = "#fff";
  g.fillText("ゆれる線", 600, 390);
  g.font = '700 56px "Meiryo UI", sans-serif';
  g.fillStyle = INK;
  g.fillText("LINE BOIL SAMPLE", 600, 560);
  return c;
}

function doodle() {
  const c = canvas(1000, 1000);
  const g = c.getContext("2d");
  g.lineCap = g.lineJoin = "round";
  g.fillStyle = "#bfe3e0";
  g.fillRect(0, 0, 1000, 1000);
  // ポット型の生きもの
  shape(g, null, () => g.ellipse(790, 590, 90, 120, 0, -Math.PI / 2, Math.PI / 2), 44);
  shape(g, "#f08a5d", () => {
    g.moveTo(250, 420);
    g.bezierCurveTo(150, 620, 210, 850, 500, 850);
    g.bezierCurveTo(790, 850, 850, 620, 750, 420);
    g.closePath();
  });
  shape(g, "#f08a5d", () => {
    g.moveTo(235, 650);
    g.quadraticCurveTo(110, 640, 90, 480);
    g.lineTo(160, 460);
    g.quadraticCurveTo(170, 560, 245, 540);
  });
  shape(g, "#fff3d6", () => g.ellipse(500, 420, 260, 70, 0, 0, Math.PI * 2));
  shape(g, "#3d5a80", () => g.ellipse(500, 350, 55, 40, 0, 0, Math.PI * 2));
  for (const x of [400, 600]) {
    shape(g, INK, () => g.ellipse(x, 610, 28, 40, 0, 0, Math.PI * 2), 0);
    shape(g, "#fff", () => g.arc(x + 9, 596, 10, 0, Math.PI * 2), 0);
    shape(g, "#e2556b", () => g.ellipse(x + (x < 500 ? -55 : 55), 680, 38, 20, 0, 0, Math.PI * 2), 0);
  }
  shape(g, "#8c2f39", () => {
    g.moveTo(450, 680);
    g.quadraticCurveTo(500, 760, 550, 680);
    g.closePath();
  });
  for (const [x, y, s] of [[420, 230, 1], [520, 170, 1.3], [610, 250, 0.8]]) {
    shape(g, "#fff", () => g.arc(x, y, 42 * s, 0, Math.PI * 2), 10);
  }
  return c;
}

export const SAMPLES = { doodle, lettering };

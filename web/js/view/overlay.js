// Drawing detected landmarks over the video (processing screen, recording preview, editor).

/** Body connections between MediaPipe landmarks (face points left out for clarity). */
export const CONNECTIONS = [
  [11, 12], [11, 13], [13, 15], [15, 19], [15, 17], [17, 19], [12, 14], [14, 16], [16, 20], [16, 18], [18, 20],
  [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [27, 29], [29, 31], [27, 31], [24, 26], [26, 28], [28, 30], [30, 32], [28, 32],
  [7, 0], [8, 0],
];

/**
 * Draw one frame's image landmarks on a 2D context covering width×height.
 * Left side orange, right side blue (as seen by the camera), like most mocap tools.
 */
export function drawLandmarks(ctx, image, vis, width, height, { mirror = false, lineWidth = 3 } = {}) {
  if (!image) return;
  const px = (i) => [(mirror ? 1 - image[i][0] : image[i][0]) * width, image[i][1] * height];
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  for (const [a, b] of CONNECTIONS) {
    if (vis && (vis[a] < 0.3 || vis[b] < 0.3)) continue;
    const left = a % 2 === 1 && b % 2 === 1;
    const right = a % 2 === 0 && b % 2 === 0 && a !== 0 && b !== 0;
    ctx.strokeStyle = left ? "#ffffff" : right ? "#a1a1a6" : "#d4d4d4";
    const [x1, y1] = px(a);
    const [x2, y2] = px(b);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.fillStyle = "#ffffff";
  for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
    if (vis && vis[i] < 0.3) continue;
    const [x, y] = px(i);
    ctx.beginPath();
    ctx.arc(x, y, lineWidth * 1.2, 0, Math.PI * 2);
    ctx.fill();
  }
}

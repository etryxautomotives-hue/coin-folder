// Finds coins on a plain background, on the phone itself: no AI, no limits.
import { shrink } from "./media.js";

function plane(points) { // least squares v = a + b*x + c*y
  let n = 0, x = 0, y = 0, xx = 0, yy = 0, xy = 0, v = 0, vx = 0, vy = 0;
  for (const [px, py, pv] of points) { n++; x += px; y += py; xx += px * px; yy += py * py; xy += px * py; v += pv; vx += pv * px; vy += pv * py; }
  const D = n * (xx * yy - xy * xy) - x * (x * yy - xy * y) + y * (x * xy - xx * y);
  if (!D) return () => v / n;
  const a = (v * (xx * yy - xy * xy) - x * (vx * yy - xy * vy) + y * (vx * xy - xx * vy)) / D;
  const b = (n * (vx * yy - xy * vy) - v * (x * yy - xy * y) + y * (x * vy - vx * y)) / D;
  const c = (n * (xx * vy - vx * xy) - x * (x * vy - vx * y) + v * (x * xy - xx * y)) / D;
  return (px, py) => a + b * px + c * py;
}
function otsu(d) {
  const hist = new Float64Array(256); for (const v of d) hist[Math.min(255, v | 0)]++;
  let sum = 0; hist.forEach((c, i) => (sum += c * i));
  let w = 0, s = 0, best = 0, at = 0;
  for (let i = 0; i < 256; i++) {
    w += hist[i]; s += hist[i] * i; const r = d.length - w; if (!w || !r) continue;
    const gap = w * r * (s / w - (sum - s) / r) ** 2; if (gap > best) { best = gap; at = i; }
  }
  return at;
}

/** RGBA pixels in, [[ymin, xmin, ymax, xmax], ...] in 0-1000 units out. */
export function findCoinsIn(data, w, h) {
  const n = w * h, ch = [0, 1, 2].map((k) => { // light blur
    const o = new Float32Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, c = 0;
      for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) { s += data[(j * w + i) * 4 + k]; c++; }
      o[y * w + x] = s / c;
    }
    return o;
  });
  // The background is what the edge of the picture looks like, allowing for light falling off to one side.
  const m = Math.max(2, Math.round(Math.min(w, h) * .03)); let edge = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < m || y < m || x >= w - m || y >= h - m) edge.push([x, y]);
  let bg;
  for (let pass = 0; pass < 4; pass++) {
    bg = ch.map((c) => plane(edge.map(([x, y]) => [x, y, c[y * w + x]])));
    const err = edge.map(([x, y]) => ch.reduce((s, c, k) => s + Math.abs(c[y * w + x] - bg[k](x, y)), 0));
    const cut = [...err].sort((a, b) => a - b)[Math.floor(err.length * .75)];
    edge = edge.filter((_, i) => err[i] <= cut + 1);
  }
  const dist = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, d = ch.map((c, k) => c[i] - bg[k](x, y)), l = (d[0] + d[1] + d[2]) / 3;
    const colour = Math.hypot(d[0] - l, d[1] - l, d[2] - l);
    dist[i] = Math.min(255, Math.hypot(l < 0 ? l * .6 : l, colour * 1.6)); // a plain shadow only gets darker, so it counts less
  }
  // Silver on white barely differs in colour, but its rim and relief still make sharp edges. Soft shadows don't.
  const lum = ch[0].map((v, i) => (v + ch[1][i] + ch[2][i]) / 3), rim = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; rim[i] = Math.hypot(lum[i + 1] - lum[i - 1], lum[i + w] - lum[i - w]); }
  const noise = [...edge.map(([x, y]) => rim[y * w + x])].sort((a, b) => a - b)[Math.floor(edge.length * .98)] || 0;
  const cut = Math.max(9, Math.min(45, otsu(dist) * .8));
  for (let i = 0; i < n; i++) if (rim[i] > Math.max(14, noise * 2)) dist[i] = Math.max(dist[i], cut + 1);
  // Everything the background can't reach from the edge is coin, even a patch that happens to match the table.
  const out = new Uint8Array(n), stack = [];
  const push = (i) => { if (!out[i] && dist[i] < cut) { out[i] = 1; stack.push(i); } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (stack.length) { const i = stack.pop(), x = i % w; if (x) push(i - 1); if (x < w - 1) push(i + 1); if (i >= w) push(i - w); if (i < n - w) push(i + w); }
  // Distance to the background: its peaks are coin centres, which also separates coins that touch.
  const D = new Float32Array(n), S = Math.SQRT2;
  for (let i = 0; i < n; i++) D[i] = out[i] ? 0 : 1e6;
  const at = (x, y) => x < 0 || y < 0 || x >= w || y >= h ? 0 : D[y * w + x];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; D[i] = Math.min(D[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + S, at(x + 1, y - 1) + S); }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; D[i] = Math.min(D[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + S, at(x - 1, y + 1) + S); }
  const seen = new Uint8Array(n), coins = [], least = Math.min(w, h) * .018;
  for (let start = 0; start < n; start++) {
    if (out[start] || seen[start]) continue;
    const part = [start]; seen[start] = 1;
    for (let q = 0; q < part.length; q++) {
      const i = part[q], x = i % w;
      for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && !out[j] && !seen[j]) { seen[j] = 1; part.push(j); }
    }
    const peaks = part.filter((i) => D[i] > least).sort((a, b) => D[b] - D[a]), mine = [];
    for (const i of peaks) {
      const c = { x: i % w, y: Math.floor(i / w), r: D[i] * 1.03 };
      if (mine.length && c.r < mine[0].r * .5) break;
      if (mine.every((k) => Math.hypot(k.x - c.x, k.y - c.y) > k.r * .8 + c.r * .8)) mine.push(c);
    }
    if (mine.length === 1) { // one coin on its own: use its real outline, which also suits coins that aren't perfectly round
      let x0 = w, x1 = 0, y0 = h, y1 = 0;
      for (const i of part) { const x = i % w, y = (i - x) / w; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1, fill = part.length / (bw * bh);
      if (Math.min(bw, bh) / Math.max(bw, bh) > .72 && fill > .66) { coins.push({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, r: Math.max(bw, bh) / 2 }); continue; }
    }
    const round = mine.reduce((s, c) => s + Math.PI * c.r * c.r, 0) / part.length;
    if (round > .55) coins.push(...mine); // long or ragged shapes are not coins
  }
  if (!coins.length) return [];
  const mid = coins.map((c) => c.r).sort((a, b) => a - b)[coins.length >> 1];
  return coins.filter((c) => c.r > mid * .45 && c.r < mid * 2.2 && c.x - c.r > -c.r * .15 && c.y - c.r > -c.r * .15 && c.x + c.r < w + c.r * .15 && c.y + c.r < h + c.r * .15)
    .map((c) => [(c.y - c.r) / h, (c.x - c.r) / w, (c.y + c.r) / h, (c.x + c.r) / w].map((v) => Math.max(0, Math.min(1000, v * 1000))));
}
export function findCoins(canvas, size = 640) {
  const c = shrink(canvas, size);
  return findCoinsIn(c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data, c.width, c.height);
}
/** For a single coin: the biggest one found, or null when it fills the picture. */
export const biggest = (canvas) => findCoins(canvas).sort((a, b) => (b[2] - b[0]) - (a[2] - a[0]))[0] ?? null;

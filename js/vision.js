// The scanning agent's eyes. Pure maths on small grey pictures: fast enough to run on every video frame.
export function grey(data, w, h) {
  const n = w * h, a = new Float32Array(n), o = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = .3 * data[i * 4] + .59 * data[i * 4 + 1] + .11 * data[i * 4 + 2];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; o[i] = (a[i - w - 1] + a[i - w] + a[i - w + 1] + a[i - 1] + a[i] + a[i + 1] + a[i + w - 1] + a[i + w] + a[i + w + 1]) / 9; }
  for (let x = 0; x < w; x++) { o[x] = a[x]; o[n - w + x] = a[n - w + x]; } for (let y = 0; y < h; y++) { o[y * w] = a[y * w]; o[y * w + w - 1] = a[y * w + w - 1]; }
  return o;
}
function slopes(g, w, h) {
  const n = w * h, gx = new Float32Array(n), gy = new Float32Array(n), m = new Float32Array(n), all = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x; gx[i] = g[i + 1] - g[i - 1]; gy[i] = g[i + w] - g[i - w]; m[i] = Math.hypot(gx[i], gy[i]); if (!(i & 3)) all.push(m[i]);
  }
  all.sort((p, q) => p - q);
  return { gx, gy, m, cut: Math.max(5, all[Math.floor(all.length * .82)] ?? 5) };
}
const RAYS = Array.from({ length: 72 }, (_, i) => [Math.cos(i / 36 * Math.PI), Math.sin(i / 36 * Math.PI)]);
/** How much of a circle's edge is really there, 0 to 1. A hand or a shadow scores low, a coin high. */
function support(s, w, h, x, y, r) {
  let hit = 0; const slack = Math.max(1.5, r * .06);
  for (const [cx, cy] of RAYS) {
    for (let d = -slack; d <= slack; d++) {
      const px = Math.round(x + cx * (r + d)), py = Math.round(y + cy * (r + d)); if (px < 1 || py < 1 || px >= w - 1 || py >= h - 1) continue;
      const i = py * w + px; if (s.m[i] > s.cut * .8 && Math.abs(s.gx[i] * cx + s.gy[i] * cy) > s.m[i] * .8) { hit++; break; }
    }
  }
  return hit / RAYS.length;
}
/** Finds the coin by its round edge, on any background. `hint` is a circle another method proposed. */
export function findCircle(g, w, h, hint = null) {
  const s = slopes(g, w, h), min = Math.min(w, h), lo = min * .15, hi = min * .56, votes = new Uint16Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x; if (s.m[i] < s.cut) continue;
    const dx = s.gx[i] / s.m[i], dy = s.gy[i] / s.m[i];
    for (const k of [-1, 1]) for (let r = lo; r <= hi; r += 1.5) { const px = (x + dx * r * k + .5) | 0, py = (y + dy * r * k + .5) | 0; if (px < 0 || py < 0 || px >= w || py >= h) break; votes[py * w + px]++; }
  }
  const sum = new Uint32Array(w * h); // small neighbourhood, so a slightly oval coin still adds up
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) { let t = 0; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) t += votes[(y + j) * w + x + i]; sum[y * w + x] = t; }
  const tries = hint ? [hint] : [];
  for (let k = 0; k < 4; k++) {
    let at = 0; for (let i = 1; i < sum.length; i++) if (sum[i] > sum[at]) at = i;
    if (!sum[at]) break; const x = at % w, y = (at / w) | 0; tries.push({ x, y });
    for (let j = -6; j <= 6; j++) for (let i = -6; i <= 6; i++) { const q = (y + j) * w + x + i; if (q >= 0 && q < sum.length) sum[q] = 0; }
  }
  // On cloth or wood every circle finds some edges, so only what beats chance counts.
  let chance = 0; const spots = [[.3, .3], [.7, .3], [.3, .7], [.7, .7], [.5, .2], [.5, .8]], sizes = [.2, .3, .4];
  for (const [u, v] of spots) for (const k of sizes) chance += support(s, w, h, w * u, h * v, min * k) / (spots.length * sizes.length);
  chance = Math.min(.8, chance);
  const real = (c) => (c - chance) / (1 - chance);
  let best = null;
  for (const t of tries) {
    const list = [];
    for (let r = lo; r <= hi; r += 1) for (const [ox, oy] of [[0, 0], [1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]]) list.push({ x: t.x + ox, y: t.y + oy, r, support: real(support(s, w, h, t.x + ox, t.y + oy, r)) });
    const top = Math.max(...list.map((c) => c.support)); if (top < .5) continue;
    // Coins have rings inside rings: take the outermost one that is nearly as complete.
    const c = list.filter((q) => q.support >= Math.max(.5, top * .8)).reduce((p, q) => q.r > p.r + 1 || (Math.abs(q.r - p.r) <= 1 && q.support > p.support) ? q : p);
    const value = c.support * (1 + c.r / min); if (!best || value > best.value) best = { ...c, value };
  }
  return best;
}
/** Sharpness of a coin cut-out, measured against its own contrast so dark and light coins compare. */
export function sharp(g, w, h) {
  let n = 0, a = 0, b = 0, l1 = 0, l2 = 0; const R = w * .4;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    if (Math.hypot(x - w / 2, y - h / 2) > R) continue;
    const i = y * w + x, l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]; n++; a += g[i]; b += g[i] * g[i]; l1 += l; l2 += l * l;
  }
  return Math.sqrt((l2 / n - (l1 / n) ** 2) / (b / n - (a / n) ** 2 + 60));
}
const A = 64, RINGS = [.16, .25, .34, .43, .52, .61, .7, .79];
function soften(g, w) { // two box blurs: small position errors then matter less
  let p = g;
  for (let pass = 0; pass < 2; pass++) for (const step of [1, w]) {
    const o = new Float32Array(p.length); for (let i = 2 * step; i < p.length - 2 * step; i++) o[i] = (p[i - 2 * step] + p[i - step] + p[i] + p[i + step] + p[i + 2 * step]) / 5; p = o;
  }
  return p;
}
function one(g, w, ox, oy, size) {
  const o = new Float32Array(A * RINGS.length), cx = (w - 1) / 2 + ox, cy = (w - 1) / 2 + oy, k = w / 2 / 1.12 * size; let e = 0;
  for (let j = 0; j < RINGS.length; j++) {
    let m = 0, c1 = 0, s1 = 0; const q = RINGS[j] * k;
    for (let i = 0; i < A; i++) {
      const c = COS[i], s = SIN[i], x = cx + c * q, y = cy + s * q, x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, p = y0 * w + x0;
      const v = (g[p] * (1 - fx) + g[p + 1] * fx) * (1 - fy) + (g[p + w] * (1 - fx) + g[p + w + 1] * fx) * fy; o[j * A + i] = v; m += v / A; c1 += v * c * 2 / A; s1 += v * s * 2 / A;
    }
    let sd = 0; // the average and the light coming from one side are taken out: only the design counts
    for (let i = 0; i < A; i++) { const v = o[j * A + i] - m - c1 * COS[i] - s1 * SIN[i]; o[j * A + i] = v; sd += v * v; }
    sd = Math.sqrt(sd / A) + 1.5; for (let i = 0; i < A; i++) { o[j * A + i] /= sd; e += o[j * A + i] ** 2; }
  }
  e = Math.sqrt(e) || 1; for (let i = 0; i < o.length; i++) o[i] /= e; return o;
}
const COS = Array.from({ length: A }, (_, i) => Math.cos(i / A * 2 * Math.PI)), SIN = Array.from({ length: A }, (_, i) => Math.sin(i / A * 2 * Math.PI));
const NUDGE = []; for (const y of [-3, 0, 3]) for (const x of [-3, 0, 3]) NUDGE.push([x, y, 1]); NUDGE.push([0, 0, .94], [0, 0, 1.06]);
/** A fingerprint of one side of a coin. Turning the phone or the coin only shifts it, which `alike` allows for. */
export function print(g, w) { const p = soften(g, w); return NUDGE.map(([x, y, s]) => one(p, w, x, y, s)); }
/** 1 for the same side, around 0.3 for a different one. */
export function alike(p, q) {
  const a = p[4]; let best = -1; // p's middle version against each of q's slightly shifted ones
  for (const b of q) for (let s = 0; s < A; s++) { let t = 0; for (let j = 0; j < a.length; j += A) for (let i = 0, k = s; i < A; i++) { t += a[j + i] * b[j + k]; if (++k === A) k = 0; } if (t > best) best = t; }
  return best;
}
import { findCoinsIn } from "./detect.js";
/** The coin in this frame, or null. `prev` (where it was a moment ago) makes this much quicker. */
export function see(data, w, h, prev = null) {
  const g = grey(data, w, h), s = slopes(g, w, h), whole = (c) => c.x - c.r > -c.r * .12 && c.y - c.r > -c.r * .12 && c.x + c.r < w + c.r * .12 && c.y + c.r < h + c.r * .12;
  if (prev) {
    let best = null;
    const near = (c, step, reach, sizes) => { for (let y = -reach; y <= reach; y += step) for (let x = -reach; x <= reach; x += step) for (const k of sizes) { const q = { x: c.x + x, y: c.y + y, r: c.r * k }; q.support = support(s, w, h, q.x, q.y, q.r); if (!best || q.support > best.support) best = q; } };
    near(prev, 4, 16, [.93, 1, 1.07]); near({ ...best }, 1.5, 3, [.97, 1, 1.03]);
    if (best.support >= .72 && whole(best)) return best;
  }
  const plain = findCoinsIn(data, w, h).map(([y0, x0, y1, x1]) => ({ x: (x0 + x1) / 2000 * w, y: (y0 + y1) / 2000 * h, r: ((x1 - x0) * w + (y1 - y0) * h) / 4000 }))
    .filter((c) => c.r > Math.min(w, h) * .14).sort((a, b) => b.r - a.r)[0];
  if (plain) { plain.support = support(s, w, h, plain.x, plain.y, plain.r); if (plain.support >= .55) return plain; }
  const c = findCircle(g, w, h); return c && whole(c) ? c : null;
}

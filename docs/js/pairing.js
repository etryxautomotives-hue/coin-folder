// Pairs the coins in the front photo with the coins in the back photo by position.
const centre = ([y0, x0, y1, x1], ratio) => ({ x: (x0 + x1) / 2 * ratio, y: (y0 + y1) / 2 });

// Hungarian algorithm, rows <= columns. Returns the column for each row.
function assign(cost) {
  const n = cost.length, m = cost[0].length;
  const u = Array(n + 1).fill(0), v = Array(m + 1).fill(0), p = Array(m + 1).fill(0), way = Array(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i; let j0 = 0;
    const min = Array(m + 1).fill(Infinity), used = Array(m + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0]; let delta = Infinity, j1 = 0;
      for (let j = 1; j <= m; j++) if (!used[j]) {
        const c = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (c < min[j]) { min[j] = c; way[j] = j0; }
        if (min[j] < delta) { delta = min[j]; j1 = j; }
      }
      for (let j = 0; j <= m; j++) if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else min[j] -= delta;
      j0 = j1;
    } while (p[j0]);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const out = Array(n).fill(-1);
  for (let j = 1; j <= m; j++) if (p[j]) out[p[j] - 1] = j - 1;
  return out;
}

const mean = (l, k) => l.reduce((s, p) => s + p[k], 0) / l.length;
function fit(from, to) { // scale + shift that best maps `from` onto `to`
  const fx = mean(from, "x"), fy = mean(from, "y"), tx = mean(to, "x"), ty = mean(to, "y");
  let num = 0, den = 0;
  from.forEach((p, i) => {
    num += (p.x - fx) * (to[i].x - tx) + (p.y - fy) * (to[i].y - ty);
    den += (p.x - fx) ** 2 + (p.y - fy) ** 2;
  });
  const s = den ? Math.min(2, Math.max(0.5, num / den)) : 1;
  return (p) => ({ x: (p.x - fx) * s + tx, y: (p.y - fy) * s + ty });
}
const spread = (l) => Math.sqrt(l.reduce((s, p) => s + (p.x - mean(l, "x")) ** 2 + (p.y - mean(l, "y")) ** 2, 0) / l.length) || 1;

/** Returns [[frontIndex | null, backIndex | null], ...] in reading order. */
export function pairCoins(front, back, frontRatio = 1, backRatio = 1) {
  if (!front.length || !back.length) {
    return [...front.map((_, i) => [i, null]), ...back.map((_, i) => [null, i])];
  }
  const flip = front.length > back.length;
  const A = (flip ? back : front).map((b) => centre(b, flip ? backRatio : frontRatio));
  const C = (flip ? front : back).map((b) => centre(b, flip ? frontRatio : backRatio));
  const same = (p) => p;
  const k = spread(C) / spread(A);
  const centred = (p) => ({ x: (p.x - mean(A, "x")) * k + mean(C, "x"), y: (p.y - mean(A, "y")) * k + mean(C, "y") });
  let best = null;
  for (let move of [same, centred]) {
    let match, cost;
    for (let step = 0; step < 8; step++) {
      const m = A.map(move);
      const d = m.map((p) => C.map((q) => (p.x - q.x) ** 2 + (p.y - q.y) ** 2));
      match = assign(d);
      cost = match.reduce((s, j, i) => s + d[i][j], 0);
      if (A.length < 2) break;
      move = fit(A, match.map((j) => C[j]));
    }
    if (!best || cost < best.cost) best = { cost, match };
  }
  const pairs = best.match.map((j, i) => flip ? [j, i] : [i, j]);
  const used = new Set(best.match);
  C.forEach((_, j) => { if (!used.has(j)) pairs.push(flip ? [j, null] : [null, j]); });
  const at = ([f, b]) => f != null ? centre(front[f], 1) : centre(back[b], 1);
  const size = front.reduce((s, b) => s + b[2] - b[0], 0) / front.length;
  return pairs.sort((p, q) => {
    const a = at(p), b = at(q);
    return Math.round(a.y / size) - Math.round(b.y / size) || a.x - b.x;
  });
}

// The scanning agent. It watches every frame the camera can deliver, follows the coin while things move,
// keeps only the sharpest view of each side, and decides by itself when a side is done, when the coin has
// been turned over and when a new coin has arrived. Nobody has to hold still or press anything.
import { grey, sharp, print, alike, see } from "./vision.js";
import { findCoinsIn } from "./detect.js";
import { pairCoins } from "./pairing.js";

export const SAME = .66, SURE = .78, OTHER = .56; // side fingerprints: above SURE is certainly the same side, below OTHER a different one
const canvas = (w, h) => typeof OffscreenCanvas === "undefined" ? Object.assign(document.createElement("canvas"), { width: w, height: h }) : new OffscreenCanvas(w, h);

export class Agent {
  constructor(emit) { this.emit = emit; this.eye = canvas(1, 1); this.lens = canvas(96, 96); this.reset("one"); }
  reset(mode, auto = true) {
    this.mode = mode; this.auto = auto; this.side = "front"; this.best = null; this.front = null; this.past = null; this.free = true; this.gone = true;
    this.lost = null; this.since = null; this.track = null; this.ref = 0; this.n = 0; this.force = false; this.odd = null; this.off = 0;
  }
  small(src, w, h, short) {
    const k = Math.min(1, short / Math.min(w, h)), W = Math.round(w * k), H = Math.round(h * k);
    if (this.eye.width !== W || this.eye.height !== H) { this.eye.width = W; this.eye.height = H; }
    const c = this.eye.getContext("2d", { willReadFrequently: true }); c.drawImage(src, 0, 0, W, H); return { data: c.getImageData(0, 0, W, H).data, W, H, k };
  }
  /** Square cut-out with a small margin, the shape the rest of the app expects. */
  cut(src, w, h, c, size) {
    const side = c.r * 2.24, out = canvas(Math.round(Math.min(size, side)), Math.round(Math.min(size, side))), g = out.getContext("2d"), k = out.width / side;
    g.fillStyle = "#fff"; g.fillRect(0, 0, out.width, out.height); g.imageSmoothingQuality = "high"; g.drawImage(src, (side / 2 - c.x) * k, (side / 2 - c.y) * k, w * k, h * k); return out;
  }
  inspect(src, w, h, c) {
    const g = this.lens.getContext("2d", { willReadFrequently: true }), side = c.r * 2.24, k = 96 / side;
    g.fillStyle = "#808080"; g.fillRect(0, 0, 96, 96); g.imageSmoothingQuality = "high"; g.drawImage(src, (side / 2 - c.x) * k, (side / 2 - c.y) * k, w * k, h * k);
    const p = grey(g.getImageData(0, 0, 96, 96).data, 96, 96); return { q: sharp(p, 96, 96), id: print(p, 96) };
  }
  /** One frame. `still` is a picture from the gallery: always accepted. */
  frame(src, w, h, now, still = false) {
    if (still) this.force = true;
    return this.mode === "one" ? this.oneCoin(src, w, h, now) : this.tray(src, w, h, now);
  }

  oneCoin(src, w, h, now) {
    const { data, W, H, k } = this.small(src, w, h, 200);
    let c = see(data, W, H, ++this.n % 8 && !this.force ? this.track : null);
    if (!c && this.force) c = { x: W / 2, y: H / 2, r: Math.min(W, H) * .4 }; // pressed by hand: trust the person
    this.track = c;
    if (!c) {
      this.lost ??= now;
      if (now - this.lost > 200) {
        // The coin left quickly, but there was already a good look at it.
        if (this.auto && this.best && this.best.frames >= 2 && this.best.q > this.ref * .55) this.commit();
        this.best = null; this.odd = null;
      }
      if (now - this.lost > 220) this.gone = true; // it was taken away: what comes next only has to look a little different
      if (now - this.lost > 900) this.free = true;
      return this.emit({ type: "see", coin: null, phase: this.side, done: 0 });
    }
    this.lost = null;
    const full = { x: c.x / k, y: c.y / k, r: c.r / k }, { q, id } = this.inspect(src, w, h, full);
    this.ref = Math.max(this.ref * .995, q);
    const good_ = (x) => x > this.ref * .6;
    const show = (phase, done = 0) => this.emit({ type: "see", coin: { x: full.x / w, y: full.y / h, r: full.r / w }, phase, done });
    const view = () => ({ q, id, pic: this.cut(src, w, h, full, 768) });
    if (this.force) { this.force = false; this.best = { ...view(), frames: 1, from: now }; this.commit(); return show(this.side, 1); }
    if (!this.auto) return show(this.side);
    if (q < this.ref * .38) return show(this.side, this.best?.done ?? 0); // a smear: don't judge anything on it

    if (this.side === "back") {
      const s = alike(id, this.front.id);
      if (s > SURE) { this.odd = null; if (q > this.front.q) this.front = { ...view(), frames: 1 }; this.best = null; return show("back"); } // still the front: keep improving it
      // Some backs resemble their front. If a clear view stays only half alike for a while, it is the back.
      if (s > OTHER) { if (good_(q)) this.odd ??= now; if (this.odd == null || now - this.odd < 700) return show("back"); }
    } else if (this.past && !this.free) { // the finished coin is still lying there
      const s = Math.max(alike(id, this.past[0]), alike(id, this.past[1]));
      if (s > SURE) { this.odd = null; return show("next"); }
      if (s > OTHER && !this.gone) { if (good_(q)) this.odd ??= now; if (this.odd == null || now - this.odd < 1600) return show("next"); }
    }
    if (this.best && alike(id, this.best.id) < OTHER * .9) { // one odd frame is noise, several in a row is another coin
      if (++this.off < 4) return show(this.side, this.best.done ?? 0);
      this.best = null;
    }
    this.off = 0;
    if (!this.best) this.best = { ...view(), frames: 1, from: now };
    else { this.best.frames++; if (q > this.best.q) Object.assign(this.best, view()); }
    // Good and seen for a moment is enough. A poor view gets a little longer to improve.
    const age = now - this.best.from, good = this.best.q > this.ref * .72, need = good ? 380 : 1300;
    this.best.done = Math.min(1, age / need);
    show(this.side, this.best.done);
    if (age >= need && this.best.frames >= 3) this.commit();
  }
  commit() {
    const b = this.best; this.best = null; this.odd = null;
    if (this.side === "front") { this.front = b; this.side = "back"; this.emit({ type: "side", pic: b.pic }); return; }
    const front = this.front; this.past = [front.id, b.id]; this.free = this.gone = false; this.front = null; this.side = "front";
    this.emit({ type: "coin", front: front.pic, back: b.pic });
  }

  // A whole tray: waits for the count to settle, then keeps the sharpest frame of the last second.
  tray(src, w, h, now) {
    const { data, W, H, k } = this.small(src, w, h, 360), boxes = findCoinsIn(data, W, H), n = boxes.length;
    const all = grey(data, W, H), q = sharp(all, W, H), at = ([y0, x0, y1, x1]) => ({ x: (x0 + x1) / 2000 * w, y: (y0 + y1) / 2000 * h, r: ((x1 - x0) * w + (y1 - y0) * h) / 4000 });
    let turned = true;
    if (this.side === "back" && !this.force) {
      turned = false;
      if (n === this.front.ids.length) {
        const pairs = pairCoins(this.front.boxes, boxes, this.front.ratio, w / h).filter(([a, b]) => a != null && b != null);
        turned = pairs.filter(([a, b]) => alike(this.inspect(src, w, h, at(boxes[b])).id, this.front.ids[a]) > SAME).length <= n * .15;
      }
    }
    if (n !== this.count || !turned) { this.count = n; this.since = now; this.best = null; }
    this.emit({ type: "see", coins: boxes, phase: this.side, done: n > 1 && turned ? Math.min(1, (now - this.since) / 1000) : 0 });
    if (!this.force && (!this.auto || n < 2 || !turned)) return;
    if (!this.best || q > this.best.q) { const s = Math.min(1, 2560 / Math.max(w, h)), pic = canvas(Math.round(w * s), Math.round(h * s)); pic.getContext("2d").drawImage(src, 0, 0, pic.width, pic.height); this.best = { q, pic, boxes, ratio: w / h, ids: this.side === "front" ? boxes.map((b) => this.inspect(src, w, h, at(b)).id) : [] }; }
    if (!this.force && now - this.since < 1000) return;
    this.force = false; const b = this.best; this.best = null; this.since = now; this.count = -1;
    if (this.side === "front") { this.front = b; this.side = "back"; this.emit({ type: "side", pic: b.pic }); }
    else { const f = this.front; this.front = null; this.side = "front"; this.emit({ type: "tray", front: f.pic, back: b.pic }); }
  }
}

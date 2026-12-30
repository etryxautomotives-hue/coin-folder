// Photos and videos in, sharp upright canvases out. Everything here runs on the phone.
export const MAX_SIDE = 2560;

function canvasOf(source, w, h, max) {
  const k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(source, 0, 0, c.width, c.height);
  return c;
}

export async function photoToCanvas(file, max = MAX_SIDE) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch { throw new Error("This photo can't be opened. Set your camera to save JPEG, then take it again."); }
  const c = canvasOf(bmp, bmp.width, bmp.height, max);
  bmp.close();
  return c;
}

/** Variance of the Laplacian: higher means sharper. */
export function sharpness(canvas) {
  const c = canvasOf(canvas, canvas.width, canvas.height, 480);
  const { data, width: w, height: h } = c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
  const g = new Float32Array(w * h);
  for (let i = 0; i < g.length; i++) g[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  let n = 0, sum = 0, sq = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
    n++; sum += l; sq += l * l;
  }
  return sq / n - (sum / n) ** 2;
}

const once = (el, ok, ms, msg) => new Promise((res, rej) => {
  const stop = () => { clearTimeout(t); el.removeEventListener(ok, good); el.removeEventListener("error", bad); };
  const good = () => { stop(); res(); }, bad = () => { stop(); rej(new Error(msg)); };
  const t = setTimeout(bad, ms);
  el.addEventListener(ok, good); el.addEventListener("error", bad);
});
const CANT = "This video can't be read. In your camera settings turn off HEVC (high efficiency) video, or take a photo instead.";

/** The sharpest moments of a video, best first. The shaky start and end are skipped. */
export async function videoToFrames(file, onProgress = () => {}, samples = 20, keep = 4) {
  const v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.preload = "auto";
  const url = URL.createObjectURL(file);
  try {
    const ready = once(v, "loadeddata", 20000, CANT);
    v.src = url; v.load(); await ready;
    if (!Number.isFinite(v.duration)) { // some recorders leave the length out
      const s = once(v, "durationchange", 10000, CANT); v.currentTime = 1e7; await s;
    }
    if (!v.videoWidth || !Number.isFinite(v.duration)) throw new Error(CANT);
    const seek = async (t) => { const s = once(v, "seeked", 10000, CANT); v.currentTime = t; await s; };
    const shots = [];
    for (let i = 0; i < samples; i++) {
      const t = v.duration * (0.1 + 0.8 * i / (samples - 1));
      await seek(t);
      shots.push({ t, s: sharpness(canvasOf(v, v.videoWidth, v.videoHeight, 960)) });
      onProgress((i + 1) / samples);
    }
    shots.sort((a, b) => b.s - a.s);
    const picked = [];
    for (const s of shots) {
      if (picked.length < keep && picked.every((p) => Math.abs(p.t - s.t) > v.duration * 0.12)) picked.push(s);
    }
    const frames = [];
    for (const p of picked) { await seek(p.t); frames.push(canvasOf(v, v.videoWidth, v.videoHeight, MAX_SIDE)); }
    return frames;
  } finally { v.removeAttribute("src"); v.load(); URL.revokeObjectURL(url); }
}

/** Square cut-out around a [ymin, xmin, ymax, xmax] box in 0-1000 units. */
export function crop(canvas, box, size = 768, pad = 0.06) {
  const c = document.createElement("canvas");
  const [y0, x0, y1, x1] = box ?? [0, 0, 1000, 1000];
  const W = canvas.width, H = canvas.height;
  const w = (x1 - x0) / 1000 * W, h = (y1 - y0) / 1000 * H;
  const side = Math.max(w, h) * (1 + 2 * pad), cx = (x0 + x1) / 2000 * W, cy = (y0 + y1) / 2000 * H;
  c.width = c.height = Math.max(1, Math.round(Math.min(size, side)));
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = "high";
  const k = c.width / side;
  g.drawImage(canvas, (side / 2 - cx) * k, (side / 2 - cy) * k, W * k, H * k);
  return c;
}

export const shrink = (canvas, max) => canvasOf(canvas, canvas.width, canvas.height, max);
export const toData = (canvas, q = 0.88) => ({ data: canvas.toDataURL("image/jpeg", q).split(",")[1] });
export const toBlob = (canvas, q = 0.85) => new Promise((r, x) =>
  canvas.toBlob((b) => b ? r(b) : x(new Error("The photo couldn't be prepared.")), "image/jpeg", q));

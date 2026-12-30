// The live camera. It never leaves the phone: only the cut-out coins are sent on.
import { photoToCanvas, sharpness, shrink } from "./media.js";
import { findCoins } from "./detect.js";

export async function cameraState() {
  try { return (await navigator.permissions.query({ name: "camera" })).state; } catch { return "prompt"; }
}
export class Camera {
  constructor() {
    this.video = Object.assign(document.createElement("video"), { muted: true, playsInline: true, autoplay: true });
    this.video.setAttribute("playsinline", ""); this.video.setAttribute("aria-label", "Camera view");
  }
  async open() {
    this.close();
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser has no camera access. Open the app in Chrome.");
    const turn = this.turn = {};
    let s;
    try { s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } } }); }
    catch (e) {
      throw Object.assign(new Error(e.name === "NotAllowedError" ? "The camera is blocked. Tap the icon left of the web address, or hold the app icon and open App info, then allow Camera."
        : e.name === "NotFoundError" ? "No camera was found on this device." : "The camera is busy. Close other camera apps and try again."), { name: e.name });
    }
    if (this.turn !== turn) { s.getTracks().forEach((t) => t.stop()); return; }
    this.stream = s; this.track = s.getVideoTracks()[0]; this.caps = this.track.getCapabilities?.() ?? {};
    this.video.srcObject = s; await this.video.play().catch(() => {});
    if (this.caps.focusMode?.includes("continuous")) await this.track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
  }
  get torch() { return !!this.caps?.torch; }
  light(on) { return this.track?.applyConstraints({ advanced: [{ torch: on }] }).catch(() => {}); }
  /** Small coins focus better from a little further away, zoomed in. */
  zoom(x) { const z = this.caps?.zoom; if (z) return this.track.applyConstraints({ advanced: [{ zoom: Math.min(z.max, Math.max(z.min, x)) }] }).catch(() => {}); }
  get live() { return this.track?.readyState === "live" && this.video.videoWidth > 0; }
  frame(max = 4096) {
    const v = this.video, c = document.createElement("canvas"), k = Math.min(1, max / Math.max(v.videoWidth, v.videoHeight));
    c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k); c.getContext("2d").drawImage(v, 0, 0, c.width, c.height); return c;
  }
  /** A full-quality photo where the phone allows it, otherwise the sharpest of a short burst. */
  async shoot() {
    let best = null, top = -1;
    for (let i = 0; i < 5; i++) { const f = this.frame(2560), s = sharpness(f); if (s > top) { top = s; best = f; } await new Promise((r) => setTimeout(r, 70)); }
    try {
      const blob = await Promise.race([new ImageCapture(this.track).takePhoto(), new Promise((_, no) => setTimeout(no, 3500))]);
      const photo = await photoToCanvas(blob);
      if (sharpness(photo) > top * .55 && photo.width * photo.height > best.width * best.height * .9) return photo; // a shaken photo loses to the burst
    } catch { /* not supported */ }
    return best;
  }
  coins(size = 260) { return this.live ? findCoins(this.frame(size), size) : []; }
  /** A tiny grey picture, to notice when the coin has been turned over. */
  glance() {
    const g = shrink(this.frame(200), 24).getContext("2d").getImageData(0, 0, 13, 13).data, o = [];
    for (let i = 0; i < g.length; i += 4) o.push((g[i] + g[i + 1] + g[i + 2]) / 3); return o;
  }
  close() { this.turn = null; this.stream?.getTracks().forEach((t) => t.stop()); this.stream = this.track = null; this.video.srcObject = null; }
}

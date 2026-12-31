// The live camera. It never leaves the phone: only the finished cut-outs are sent on.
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
    try { s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 2560 }, height: { ideal: 1440 }, frameRate: { ideal: 30 } } }); }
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
  /** The current picture, ready to hand to the scanning agent. */
  grab() { return createImageBitmap(this.video); }
  close() { this.turn = null; this.stream?.getTracks().forEach((t) => t.stop()); this.stream = this.track = null; this.video.srcObject = null; }
}

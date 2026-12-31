// Runs the scanning agent beside the app, so the camera view stays smooth.
import { Agent } from "./agent.js";
const bitmap = (c) => c.transferToImageBitmap();
const agent = new Agent((e) => {
  const m = { ...e }, move = [];
  for (const k of ["pic", "front", "back"]) if (m[k]) { // the agent may still need a front to compare with, so a copy is sent
    const c = new OffscreenCanvas(m[k].width, m[k].height); c.getContext("2d").drawImage(m[k], 0, 0); m[k] = bitmap(c); move.push(m[k]);
  }
  postMessage(m, move);
});
onmessage = ({ data: m }) => {
  if (m.type === "reset") return agent.reset(m.mode, m.auto);
  if (m.type === "auto") return void (agent.auto = m.auto);
  if (m.type === "force") return void (agent.force = true);
  try { agent.frame(m.image, m.image.width, m.image.height, m.now, m.still); }
  catch (e) { console.error(e); }
  finally { m.image.close(); postMessage({ type: "ready", still: m.still }); }
};

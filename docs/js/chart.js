// Value over time. A solid line is recorded, a dashed line is an estimate, the shaded fan is the range ahead.
const NS = "http://www.w3.org/2000/svg", W = 360, H = 210, L = 44, R = 12, T = 14, B = 26;
const s = (tag, a = {}, text) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); if (text != null) e.textContent = text; return e; };
const nice = (max) => { const p = 10 ** Math.floor(Math.log10(max / 3)), u = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((k) => k * p).find((k) => k * 3 >= max); return [0, u, 2 * u, 3 * u]; };
const year = (t) => new Date(t).getUTCFullYear();

export function valueChart(h, d, money) {
  const all = [...d.past, ...d.real, ...d.future], max = Math.max(...d.future.map((p) => p.hi), ...all.map((p) => p.v), .01), ticks = nice(max), top = ticks.at(-1);
  const x = (t) => L + (t - d.first) / (d.end - d.first) * (W - L - R), y = (v) => H - B - v / top * (H - T - B), line = (ps, k = "v") => ps.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p[k]).toFixed(1)}`).join("");
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", tabindex: 0, "aria-label": `Value from ${year(d.first)} to ${year(d.end)}. Today ${money(d.real.at(-1).v)}. In ten years between ${money(d.future.at(-1).lo)} and ${money(d.future.at(-1).hi)}, estimated.` });
  for (const v of ticks) svg.append(s("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: "grid-line" }), s("text", { x: L - 7, y: y(v) + 4, "text-anchor": "end" }, v ? money(v, true) : "€0"));
  const now = x(d.today);
  svg.append(s("path", { d: line(d.future, "hi") + line([...d.future].reverse(), "lo").replace("M", "L") + "Z", class: "fan" }));
  if (d.past.length) svg.append(s("path", { d: line(d.past), class: "guess" }));
  svg.append(s("path", { d: line(d.future), class: "guess" }), s("path", { d: line(d.real), class: "real" }), s("line", { x1: now, x2: now, y1: T, y2: H - B, class: "now" }));
  if (d.starts) svg.append(s("circle", { cx: x(d.starts.t), cy: y(d.starts.v), r: 4.5, class: "dot" }));
  svg.append(s("circle", { cx: now, cy: y(d.real.at(-1).v), r: 5, class: "dot" }));
  const far = now - L > 70; if (far) svg.append(s("text", { x: L, y: H - 8 }, year(d.first)));
  svg.append(s("text", { x: now, y: H - 8, "text-anchor": W - R - now < 60 ? "end" : "middle" }, "Today")); if (W - R - now > 58) svg.append(s("text", { x: W - R, y: H - 8, "text-anchor": "end" }, year(d.end)));
  const hair = s("line", { y1: T, y2: H - B, class: "hair", visibility: "hidden" }), spot = s("circle", { r: 5, class: "spot", visibility: "hidden" }); svg.append(hair, spot);
  const out = h("p", { class: "readout", "aria-live": "polite" }), rest = () => { out.textContent = "Slide along the line to see any year."; hair.setAttribute("visibility", "hidden"); spot.setAttribute("visibility", "hidden"); }; let at = all.length - 1;
  const show = (i) => {
    at = Math.max(0, Math.min(all.length - 1, i)); const p = all[at], real = d.real.includes(p), start = d.starts && at === 0;
    hair.setAttribute("x1", x(p.t)); hair.setAttribute("x2", x(p.t)); spot.setAttribute("cx", x(p.t)); spot.setAttribute("cy", y(p.v)); hair.setAttribute("visibility", "visible"); spot.setAttribute("visibility", "visible");
    out.textContent = p.t > d.today ? `${year(p.t)}: ${money(p.lo)} to ${money(p.hi)}, estimate` : `${real && d.real.length > 1 && p.t !== d.today ? new Date(p.t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : p.t === d.today ? "Today" : year(p.t)}: ${money(p.v)}${start ? ", face value when it came out" : real ? "" : ", estimate"}`;
  };
  const move = (e) => { const b = svg.getBoundingClientRect(), px = (e.clientX - b.left) / b.width * W; let best = 0; all.forEach((p, i) => { if (Math.abs(x(p.t) - px) < Math.abs(x(all[best].t) - px)) best = i; }); show(best); };
  svg.addEventListener("pointerdown", move); svg.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" || e.pressure > 0) move(e); }); svg.addEventListener("pointerleave", rest);
  svg.addEventListener("keydown", (e) => { const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (k) { e.preventDefault(); show(at + k); } }); rest();
  const pick = [...(d.past.length ? [0, 20, 40].map((i) => d.past[i]) : []), d.real.at(-1), d.future[10], d.future[20]];
  return h("figure", { class: "value" }, svg, out, h("div", { class: "keys" }, h("span", {}, h("i", { class: "k-real" }), "Recorded"), h("span", {}, h("i", { class: "k-guess" }), "Estimate"), h("span", {}, h("i", { class: "k-fan" }), "Range ahead")),
    h("details", {}, h("summary", {}, "See the figures"), h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Year"), h("th", {}, "Value"), h("th", {}, "Kind"))), h("tbody", {}, pick.map((p, i) => h("tr", {}, h("td", {}, p.t === d.today ? "Today" : year(p.t)), h("td", {}, p.t > d.today ? `${money(p.lo)} to ${money(p.hi)}` : money(p.v)), h("td", {}, p.t > d.today ? "Estimate" : d.real.includes(p) ? "Recorded" : i === 0 && d.starts ? "Face value" : "Estimate")))))));
}

/** Recorded prices only, on their own scale. points: [{t, v}] from old to new. */
export function lineChart(h, points, money) {
  const out = h("p", { class: "readout", "aria-live": "polite" }), day = (t) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  if (points.length < 2) { out.textContent = points.length ? `First recorded on ${day(points[0].t)}. The line starts with the next one.` : "Nothing recorded yet."; return out; }
  const vs = points.map((p) => p.v), a = Math.min(...vs), b = Math.max(...vs), pad = (b - a || b || 1) * .15, lo = Math.max(0, a - pad), hi = b + pad, t0 = points[0].t, t1 = points.at(-1).t, span = t1 - t0;
  const x = (p, i) => L + 10 + (span ? (p.t - t0) / span : i / (points.length - 1)) * (W - L - R - 10), y = (v) => H - B - (v - lo) / (hi - lo) * (H - T - B);
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", tabindex: 0, "aria-label": `${points.length} recorded prices, from ${money(vs[0])} to ${money(vs.at(-1))}.` });
  for (const v of [lo, (lo + hi) / 2, hi]) svg.append(s("line", { x1: L + 6, x2: W - R, y1: y(v), y2: y(v), class: "grid-line" }), s("text", { x: L, y: y(v) + 4, "text-anchor": "end" }, v >= 1000 ? `€${(v / 1000).toFixed(1)}k` : v >= 100 ? `€${Math.round(v)}` : `€${v.toFixed(2)}`));
  svg.append(s("path", { d: points.map((p, i) => `${i ? "L" : "M"}${x(p, i).toFixed(1)} ${y(p.v).toFixed(1)}`).join(""), class: "real" }), s("circle", { cx: x(points.at(-1), points.length - 1), cy: y(vs.at(-1)), r: 5, class: "dot" }), s("text", { x: L + 10, y: H - 8 }, day(t0)), s("text", { x: W - R, y: H - 8, "text-anchor": "end" }, day(t1)));
  const spot = s("circle", { r: 5, class: "spot", visibility: "hidden" }); svg.append(spot); let at = points.length - 1;
  const pick = (i) => { at = Math.max(0, Math.min(points.length - 1, i)); spot.setAttribute("cx", x(points[at], at)); spot.setAttribute("cy", y(vs[at])); spot.setAttribute("visibility", "visible"); out.textContent = `${day(points[at].t)}: ${money(vs[at])}`; };
  const go = (e) => { const r = svg.getBoundingClientRect(), px = (e.clientX - r.left) / r.width * W; let best = 0; points.forEach((p, i) => { if (Math.abs(x(p, i) - px) < Math.abs(x(points[best], best) - px)) best = i; }); pick(best); };
  svg.addEventListener("pointerdown", go); svg.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" || e.pressure > 0) go(e); });
  svg.addEventListener("keydown", (e) => { const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (k) { e.preventDefault(); pick(at + k); } });
  out.textContent = "Slide along the line to see each price.";
  return h("figure", { class: "value" }, svg, out);
}

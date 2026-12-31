import * as cfg from "../config.js";
import { GRADES, GRADE_NAMES, GRADE_HELP, priceFor, euro, filterCoins, total, toCsv } from "./value.js";
import { pairCoins } from "./pairing.js";
import { photoToCanvas, videoToFrames, crop, shrink, toBlob } from "./media.js";
import { findCoins, biggest } from "./detect.js";
import { recogniser } from "./recognise.js";
import { coin3d, houseCoin } from "./coin3d.js";
import { Camera, cameraState } from "./camera.js";

const app = document.getElementById("app");
const COLUMNS = ["title", "country", "denomination", "currency", "year", "year_text", "mint_mark", "metal", "weight_g", "diameter_mm",
  "mintage", "grade", "grade_confidence", "grade_notes", "confidence", "prices", "value_eur", "value_low", "value_high", "value_source",
  "numista_type_id", "numista_issue_id", "numista_url", "details", "candidates", "quantity", "notes"];
let db, reader, user, coins = [], urls = {}, view = { currency: "", sort: "year", q: "" }, scrollY = 0, installer = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installer = e; document.querySelectorAll("[data-install]").forEach((b) => (b.hidden = false)); });
addEventListener("appinstalled", () => { installer = null; document.querySelectorAll("[data-install]").forEach((b) => (b.hidden = true)); });

// ---------- small helpers ----------
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat(9).filter((x) => x != null && x !== false));
  return el;
}
let toastTimer, toastAt = 0;
function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.className = "on"; toastAt = Date.now();
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.className = ""), 6000);
}
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const buzz = (p) => { try { navigator.vibrate?.(p); } catch { /* not allowed */ } };
const plural = (n, one, more = one + "s") => `${n} ${n === 1 ? one : more}`;

// One screen at a time. `back` is what the phone's back button does; without it, back leaves the app.
// Clean-ups are registered while a screen is being built, and run when the next one appears.
let goBack = null, ends = [], leaving = [], quiet = false;
const onLeave = (f) => (ends.push(f), f);
function show(name, back, ...kids) {
  if (Date.now() - toastAt > 1500) document.getElementById("toast").className = "";
  leaving.forEach((f) => f()); leaving = ends; ends = [];
  goBack = back;
  document.body.dataset.scene = name;
  app.replaceChildren(h("div", { class: "scene " + name }, ...kids));
  if (!calm.matches) app.firstChild.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: "ease-out" });
  window.scrollTo(0, 0);
  if (back && !history.state?.deep) history.pushState({ deep: true }, "");
  else if (!back && history.state?.deep) { quiet = true; history.back(); }
}
addEventListener("popstate", () => {
  if (quiet) quiet = false; else goBack?.();
  if (goBack && !history.state?.deep) history.pushState({ deep: true }, "");
});
async function busy(button, label, work) {
  const old = button.textContent;
  button.disabled = true; button.textContent = label;
  try { return await work(); }
  catch (e) { toast(e.message || "Something went wrong. Try again."); }
  finally { button.disabled = false; button.textContent = old; }
}
function sheet(title, ...kids) {
  const d = h("dialog", { class: "sheet", "aria-label": title }, h("div", { class: "row between" }, h("h2", {}, title), h("button", { class: "text", onclick: () => d.close() }, "Close")), ...kids);
  d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
  d.addEventListener("close", () => d.remove());
  document.body.append(d); d.showModal(); return d;
}
function ask(question, yes, no = "Cancel") {
  return new Promise((done) => {
    let answer = false;
    const d = h("dialog", { class: "sheet" }, h("h2", {}, question), h("div", { class: "row" },
      h("button", { class: "plain grow", onclick: () => d.close() }, no), h("button", { class: "grow", onclick() { answer = true; d.close(); } }, yes)));
    d.addEventListener("close", () => { d.remove(); done(answer); });
    document.body.append(d); d.showModal();
  });
}
function picker(label, accept, onfile, cls = "btn", capture = false) {
  const input = h("input", { type: "file", accept, capture: capture ? "environment" : null });
  input.addEventListener("change", () => { const f = input.files[0]; input.value = ""; if (f) onfile(f); });
  return h("label", { class: cls }, label, input);
}
const disc = (pic, alt = "") => h("span", { class: "disc" }, pic instanceof HTMLCanvasElement ? pic : pic ? h("img", { src: pic, alt, loading: "lazy", decoding: "async" }) : null);
const copy = (canvas) => shrink(canvas, 320);
function stage(opts) { const c = coin3d(opts); onLeave(() => c.stop()); return c; }
let house; const ours = () => (house ??= houseCoin());
const picture = (url) => new Promise((ok, no) => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => ok(i); i.onerror = no; i.src = url; });
async function awake(work) { // a sleeping screen would pause the scan
  let lock; try { lock = await navigator.wakeLock.request("screen"); } catch { /* not supported */ }
  try { return await work(); } finally { lock?.release().catch(() => {}); }
}
const installButton = () => h("button", { class: "plain", "data-install": true, hidden: !installer, async onclick() { const i = installer; if (!i) return; i.prompt(); await i.userChoice; } }, "Install on this phone");
async function notify(text) {
  if (!document.hidden || window.Notification?.permission !== "granted") return;
  try { (await navigator.serviceWorker.ready).showNotification("Esergo", { body: text, icon: "icons/icon-192.png", badge: "icons/icon-192.png", tag: "scan" }); } catch { /* not supported */ }
}

async function scan(action, body) {
  let data, error;
  for (let go = 0; go < 3; go++) { // a dropped connection gets two more chances; a real answer never repeats
    if (go) await new Promise((r) => setTimeout(r, 1500 * go));
    ({ data, error } = await db.functions.invoke("scan", { body: { action, ...body } }));
    if (!error) return data;
    if (error.context?.status) break;
  }
  let info = {};
  try { info = await error.context.json(); } catch { /* no connection */ }
  if (error.context?.status === 404) info.error = "The scan function isn't installed in Supabase yet, or isn't named \"scan\".";
  throw Object.assign(new Error(info.error || "The scanner can't be reached. Check your connection and try again."), { code: info.code });
}

// ---------- start, setup, sign in ----------
async function start() {
  const url = cfg.SUPABASE_URL || store.get("sb-url"), key = cfg.SUPABASE_KEY || store.get("sb-key");
  await Promise.race([document.fonts.load("40px Marcellus"), new Promise((r) => setTimeout(r, 1500))]).catch(() => {}); // the house coin is lettered with it
  if (!url || !key) return setupScreen();
  db = window.supabase.createClient(url, key);
  reader = recogniser(db, scan);
  const { data } = await db.auth.getSession();
  user = data.session?.user;
  db.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") { user = null; coins = []; urls = {}; loginScreen(); } });
  if (!user) return loginScreen();
  await enter();
}
async function enter() {
  await load();
  if (!store.get("welcomed")) return welcomeScreen();
  if (new URLSearchParams(location.search).has("scan")) { history.replaceState(null, "", location.pathname); return scanScreen(); }
  homeScreen();
}

function setupScreen() {
  const url = h("input", { type: "url", required: true, placeholder: "https://abc.supabase.co", autocapitalize: "off" });
  const key = h("input", { required: true, autocapitalize: "off", autocomplete: "off" });
  show("gate", null, h("h1", {}, "Connect your Supabase project"),
    h("form", { class: "stack", onsubmit(e) {
      e.preventDefault();
      const u = url.value.trim().replace(/\/+$/, ""), k = key.value.trim();
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(u)) return toast("The project URL looks like https://abc.supabase.co");
      let role = "";
      try { role = JSON.parse(atob(k.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role; } catch { /* new-style key */ }
      if (k.startsWith("sb_secret_") || role === "service_role") return toast("That's a secret key. Use the publishable key instead.");
      store.set("sb-url", u); store.set("sb-key", k); start();
    } }, h("label", { class: "field" }, "Project URL", url), h("label", { class: "field" }, "Publishable key", key), h("button", {}, "Connect")),
    h("p", { class: "soft small" }, "Both are in Supabase under Project Settings, API Keys. They are saved on this phone only."));
}

function loginScreen() {
  const email = h("input", { type: "email", required: true, autocomplete: "username" });
  const pass = h("input", { type: "password", required: true, autocomplete: "current-password" });
  const go = h("button", {}, "Sign in"), [front, back] = ours();
  const eye = h("button", { type: "button", class: "text small", onclick() { const on = pass.type === "password"; pass.type = on ? "text" : "password"; eye.textContent = on ? "Hide password" : "Show password"; } }, "Show password");
  show("gate", null, stage({ front, back, label: "Esergo coin. Tap to turn it over." }).el, h("h1", { class: "name" }, "Esergo"), h("p", { class: "lead" }, "Every coin you own, in its best light."),
    h("form", { class: "stack", onsubmit(e) {
      e.preventDefault();
      busy(go, "Signing in", async () => {
        const { data, error } = await db.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
        if (error) throw new Error(error.message === "Invalid login credentials" ? "Wrong email or password." : error.message);
        user = data.user; await enter();
      });
    } }, h("label", { class: "field" }, "Email", email), h("div", { class: "tight" }, h("label", { class: "field" }, "Password", pass), eye), go), installButton());
}

async function load() {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("coins").select("*").order("created_at").order("id").range(from, from + 999);
    if (error) { toast("Your coins couldn't be loaded: " + error.message); break; }
    all.push(...data);
    if (data.length < 1000) break;
  }
  coins = all;
  await signPhotos(coins);
}
let signedAt = 0;
async function signPhotos(list) {
  const paths = list.flatMap((c) => [c.front_path, c.back_path]).filter(Boolean);
  for (let i = 0; i < paths.length; i += 200) {
    const { data } = await db.storage.from("coins").createSignedUrls(paths.slice(i, i + 200), 86400);
    for (const d of data ?? []) if (d.signedUrl) urls[d.path] = d.signedUrl;
  }
  signedAt = Date.now();
}
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState === "visible" && user && Date.now() - signedAt > 8e7) await signPhotos(coins);
});

// ---------- permissions ----------
function permissions() {
  const box = h("div", { class: "asks" });
  const line = (title, why, state, label, act) => h("div", { class: "ask" }, h("div", { class: "grow" }, h("h3", {}, title), h("p", { class: "soft small" }, why)),
    state === "granted" ? h("span", { class: "ok" }, "Allowed") : h("button", { class: "small-btn", onclick: act }, label));
  async function draw() {
    const cam = await cameraState(), note = window.Notification?.permission;
    box.replaceChildren(
      line("Camera", cam === "denied" ? "Blocked. Tap the icon left of the web address, or hold the app icon and open App info, then allow Camera." : "To photograph your coins. Used only on the scan screen.", cam, cam === "denied" ? "Check again" : "Allow", async (e) => {
        const c = new Camera(); e.target.disabled = true;
        try { await c.open(); store.set("cam", "1"); } catch (x) { toast(x.message); } finally { c.close(); draw(); }
      }),
      note ? line("Notifications", note === "denied" ? "Blocked. You can allow them in the app's settings." : "To tell you a big scan is finished while you use another app. Optional.", note, note === "denied" ? "Check again" : "Allow", async () => { await Notification.requestPermission(); draw(); }) : "");
  }
  draw(); return box;
}
function welcomeScreen() {
  const [front, back] = ours();
  show("gate", null, stage({ front, back, label: "Esergo coin. Tap to turn it over." }).el, h("h1", {}, "Before the first coin"), h("p", { class: "lead" }, "Esergo asks for two things, and nothing else."),
    permissions(), installButton(), h("button", { onclick() { store.set("welcomed", "1"); homeScreen(); } }, "Open my collection"));
}

// ---------- the collection ----------
function homeScreen(keepScroll = false) {
  const list = h("div", { class: "years" }), chips = h("div", { class: "chips", role: "group", "aria-label": "Currency" }), sorts = h("div", { class: "seg", role: "group", "aria-label": "Order" });
  const names = [...new Set(coins.map((c) => c.currency || "Unknown"))].sort((a, b) => a.localeCompare(b));
  if (view.currency && !names.includes(view.currency)) view.currency = "";
  const sum = h("p", { class: "worth" }), line = h("p", { class: "soft" });
  const search = h("input", { type: "search", placeholder: "Search country, coin, year or metal", "aria-label": "Search", value: view.q, oninput(e) { view.q = e.target.value; draw(); } });
  const open = (c) => { scrollY = window.scrollY; coinScreen(c); };

  const slot = (c, withYear) => h("button", { class: "slot", onclick: () => open(c) }, disc(urls[c.front_path]),
    h("span", { class: "t" }, c.title || c.denomination || "Unnamed coin"), withYear && h("span", { class: "soft" }, c.year ?? "No year"),
    h("span", { class: "v" }, euro(c.value_eur)), h("span", { class: "soft" }, [c.grade?.toUpperCase(), c.quantity > 1 && plural(c.quantity, "piece")].filter(Boolean).join(", ")));

  function draw() {
    chips.replaceChildren(...["", ...names].map((n) => h("button", { "aria-pressed": String(view.currency === n), onclick() { view.currency = n; draw(); } }, n || "All")));
    sorts.replaceChildren(...[["year", "By year"], ["low", "Lowest value"], ["high", "Highest value"]].map(([k, t]) => h("button", { "aria-pressed": String(view.sort === k), onclick() { view.sort = k; draw(); } }, t)));
    const shown = filterCoins(coins, view), pieces = shown.reduce((s, c) => s + c.quantity, 0), blank = shown.filter((c) => c.value_eur == null).length;
    sum.textContent = euro(total(shown));
    line.textContent = plural(pieces, "coin") + (blank ? `, ${blank} without a price` : "");
    if (!shown.length) return list.replaceChildren(h("p", { class: "soft" }, "No coins match. Change the search or the currency."));
    if (view.sort !== "year") return list.replaceChildren(h("div", { class: "tray" }, shown.map((c) => slot(c, true))));
    const years = new Map();
    for (const c of shown) { const y = c.year ?? "No year"; if (!years.has(y)) years.set(y, []); years.get(y).push(c); }
    list.replaceChildren(...[...years].map(([y, cs]) => h("section", {}, h("h2", { class: "year" }, y), h("div", { class: "tray" }, cs.map((c) => slot(c))))));
  }

  const top = h("header", { class: "bar" }, h("span", { class: "mark" }, "Esergo"), h("button", { class: "text", onclick: menu }, "Menu"));
  const dock = h("nav", { class: "dock" }, h("button", { onclick: () => scanScreen() }, coins.length ? "Scan coins" : "Scan my first coin"));
  const [front, back] = ours();
  if (!coins.length) {
    return show("home empty", null, top, stage({ front, back, label: "Esergo coin. Tap to turn it over." }).el,
      h("h1", {}, "An empty tray, waiting"), h("p", { class: "lead" }, "Scan a coin and it takes its place here, under the year it was struck."), dock);
  }
  // The most valuable coin opens the collection.
  const star = [...coins].sort((a, b) => (Number(b.value_eur) || 0) - (Number(a.value_eur) || 0) || (b.created_at > a.created_at ? 1 : -1))[0];
  const hero = stage({ front, back, label: `${star.title}. Tap to turn it over.` });
  hero.el.classList.add("wait");
  Promise.all([picture(urls[star.front_path]), picture(urls[star.back_path])]).then(([f, b]) => hero.set(f, b)).catch(() => {}).finally(() => hero.el.classList.remove("wait"));
  const waiting = coins.filter((c) => c.details?.pending);
  const fetchPrices = h("button", { class: "plain", onclick: () => busy(fetchPrices, "Getting prices", async () => {
    let n = 0;
    try { for (const c of waiting) { await fillPrice(c); n++; } } finally { if (n) toast(`${plural(n, "coin")} updated.`); if (app.contains(list)) homeScreen(); }
  }) }, `Get ${plural(waiting.length, "missing price")}`);
  show("home", null, top,
    h("section", { class: "hero" }, hero.el, h("button", { class: "text star", onclick: () => open(star) }, [star.title, star.year].filter(Boolean).join(", "))),
    h("section", { class: "sum" }, h("h1", {}, "Your collection"), sum, line), waiting.length > 0 && fetchPrices,
    h("div", { class: "tools" }, search, names.length > 1 && chips, sorts), list, dock);
  draw();
  if (keepScroll) window.scrollTo(0, scrollY);
}
function menu() {
  const pc = h("p", { class: "soft small" }, "Checking");
  reader.pcOnline().then((on) => (pc.textContent = on ? "On. Your PC reads the coins, without a limit." : "Off. Start the scanner on your PC for unlimited scans. Until then, Gemini's free tier is used if you added a key."));
  const d = sheet("Menu", h("div", { class: "ask" }, h("div", {}, h("h3", {}, "PC scanner"), pc)), permissions(), installButton(),
    coins.length > 0 && h("button", { class: "plain", onclick: exportCsv }, "Download the list as CSV"),
    h("button", { class: "plain", onclick() { d.close(); db.auth.signOut(); } }, "Sign out"));
}
async function fillPrice(c) {
  const { coin: found } = await scan("lookup", { coin: c, type_id: c.numista_type_id ?? undefined });
  if (found.details?.pending) throw new Error(found.warning || "Prices aren't available yet. Try again later.");
  const next = { ...c, ...found, year: c.year, year_text: c.year_text, mint_mark: c.mint_mark, grade: c.grade, grade_notes: c.grade_notes, grade_confidence: c.grade_confidence, confidence: c.confidence };
  if (c.value_source !== "manual") Object.assign(next, priceFor(next.prices, next.grade, next.details?.face_eur));
  const { data, error } = await db.from("coins").update(row(next)).eq("id", c.id).select().single();
  if (error) throw error;
  Object.assign(c, data);
}

function exportCsv() {
  const url = URL.createObjectURL(new Blob([toCsv(filterCoins(coins, view))], { type: "text/csv" }));
  h("a", { href: url, download: "esergo-coins.csv" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ---------- scanning ----------
let mode = "one", auto = store.get("auto") !== "0";
function scanScreen() {
  const cam = new Camera(), shots = { front: null, back: null };
  let side = "front", working = false, armed = true, glance = null, steady = 0, was = null, torch = false, timer;
  const say = h("p", { class: "say", "aria-live": "polite" }), ring = h("div", { class: "ring" }), slots = h("div", { class: "slots" }), problem = h("div", { class: "problem", hidden: true });
  const shutter = h("button", { class: "shutter", "aria-label": "Take the picture", onclick: () => shoot() });
  const modes = h("div", { class: "seg", role: "group", "aria-label": "How many coins" }), extras = h("div", { class: "row between extras" });
  const lamp = h("button", { class: "glass", hidden: true, onclick() { torch = !torch; cam.light(torch); lamp.setAttribute("aria-pressed", String(torch)); } }, "Light");
  const hands = h("button", { class: "glass", onclick() { auto = !auto; store.set("auto", auto ? "1" : "0"); draw(); } });
  const text = () => mode === "one" ? (side === "front" ? "Place the coin in the circle, front up" : "Now turn the coin over") : (side === "front" ? "Lay the coins apart, fronts up, all in view" : "Turn each coin over in its own place");
  function draw() {
    say.textContent = text(); hands.textContent = auto ? "Auto on" : "Auto off"; hands.setAttribute("aria-pressed", String(auto)); hands.hidden = mode === "many";
    ring.hidden = mode === "many"; ring.classList.remove("found", "take");
    modes.replaceChildren(...[["one", "One coin"], ["many", "Many coins"]].map(([k, t]) => h("button", { "aria-pressed": String(mode === k), onclick() { if (working || mode === k) return; mode = k; reset(); } }, t)));
    slots.replaceChildren(...["front", "back"].map((s) => h("button", { class: "mini" + (s === side ? " now" : ""), "aria-label": shots[s] ? `Retake the ${s}` : s, onclick() { if (!working && shots[s]) { shots[s] = null; side = s; armed = true; steady = 0; draw(); } } }, shots[s] ? shrink(mode === "one" ? crop(shots[s], biggest(shots[s]), 160) : shots[s], 160) : s === "front" ? "Front" : "Back")));
    extras.replaceChildren(picker("Gallery", "image/*", async (f) => { try { take(await photoToCanvas(f)); } catch (e) { toast(e.message); } }, "btn glass"), mode === "many" ? picker("Film instead", "video/*", film, "btn glass", true) : "");
  }
  function reset() { shots.front = shots.back = null; side = "front"; armed = true; steady = 0; was = null; cam.zoom(mode === "one" ? 2 : 1); draw(); }
  async function shoot() {
    if (working) return;
    if (!cam.live) return toast("The camera isn't ready. Allow it, or pick a photo from your gallery.");
    working = true; ring.classList.add("take"); say.textContent = "Hold still";
    try { const seen = cam.glance(), pic = await cam.shoot(); buzz(30); flash(); glance = seen; working = false; take(pic); }
    catch { working = false; draw(); toast("The picture didn't work. Try again."); }
  }
  const flash = () => { if (!calm.matches) view_.animate([{ filter: "brightness(2.2)" }, { filter: "none" }], { duration: 260 }); };
  function take(pic) {
    shots[side] = pic;
    const next = !shots.front ? "front" : !shots.back ? "back" : null;
    if (next) { side = next; armed = !glance; steady = 0; was = null; return draw(); }
    draw(); mode === "one" ? readOne(shots) : findMany(shots);
  }
  async function film(file) {
    working = true;
    try {
      const frames = await videoToFrames(file, (p) => (say.textContent = `Finding the sharpest moment, ${Math.round(p * 100)}%`));
      working = false;
      if (frames.length < 2) return take(frames[0]);
      const d = sheet("Pick the sharpest picture that shows every coin", h("div", { class: "frames" }, frames.map((f, i) => h("button", { "aria-label": `Picture ${i + 1}`, onclick() { d.close(); take(f); } }, shrink(f, 480)))));
      draw();
    } catch (e) { working = false; draw(); toast(e.message); }
  }
  // Watches the live picture: the ring lights up on a coin, and takes it once it stops moving.
  function watch() {
    timer = setTimeout(watch, mode === "one" ? 280 : 800);
    if (working || !cam.live || document.hidden || document.querySelector("dialog")) return;
    if (mode === "many") { const n = cam.coins(360).length; say.textContent = text() + (n ? `. ${plural(n, "coin")} seen` : ""); return; }
    if (!armed && glance) { // wait until the coin has really been moved before taking the second side
      const g = cam.glance(); if (g.reduce((s, x, i) => s + Math.abs(x - glance[i]), 0) / g.length > 16) armed = true;
    }
    const b = cam.coins(240).sort((p, q) => (q[2] - q[0]) - (p[2] - p[0]))[0], v = cam.video;
    const ok = b && Math.min((b[2] - b[0]) * v.videoHeight, (b[3] - b[1]) * v.videoWidth) / 1000 > Math.min(v.videoWidth, v.videoHeight) * .24;
    ring.classList.toggle("found", !!ok && armed);
    if (!ok || !armed) { steady = 0; was = null; return; }
    const moved = was ? Math.max(...b.map((x, i) => Math.abs(x - was[i]))) : 999; was = b;
    steady = moved < 22 ? steady + 1 : 0;
    if (auto && steady >= 4) { steady = 0; shoot(); }
  }
  async function open() {
    problem.hidden = true; view_.classList.remove("off"); say.hidden = false;
    try { await cam.open(); if (!cam.stream) return; lamp.hidden = !cam.torch; cam.zoom(mode === "one" ? 2 : 1); }
    catch (e) {
      problem.replaceChildren(h("h2", {}, "The camera is off"), h("p", {}, e.message), h("button", { onclick: open }, "Allow the camera"), h("p", { class: "small" }, "You can also pick photos from your gallery."));
      problem.hidden = false; view_.classList.add("off"); say.hidden = true;
    }
  }
  const wake = () => { if (!document.hidden && !cam.live) open(); };
  document.addEventListener("visibilitychange", wake);
  const view_ = h("div", { class: "view" }, cam.video, ring);
  onLeave(() => { clearTimeout(timer); document.removeEventListener("visibilitychange", wake); cam.close(); });
  show("scan", () => homeScreen(true), view_, h("header", { class: "bar" }, h("button", { class: "glass", onclick: () => homeScreen(true) }, "Close"), h("span", { class: "grow" }), hands, lamp),
    say, problem, h("div", { class: "deck" }, extras, h("div", { class: "row between" }, slots, shutter, h("span", { class: "balance" })), modes));
  draw(); open(); watch();
}

/** Coins turning in the light while they are read. */
function readingScreen(pairs) {
  const spin = stage({ front: pairs[0].front, back: pairs[0].back, spin: true, label: "The coin being read" });
  const status = h("p", { class: "lead", "aria-live": "polite" }), bar = h("progress", { max: pairs.length, value: 0, "aria-label": "Progress" });
  show("reading", async () => { if (await ask("Stop reading these coins?", "Stop", "Keep going")) scanScreen(); }, spin.el, h("h1", {}, pairs.length === 1 ? "Reading your coin" : "Reading your coins"), status, pairs.length > 1 && bar,
    h("p", { class: "soft small" }, "Keep the app open."));
  const mine = app.firstChild;
  return { here: () => app.contains(mine), status(t, n) { status.textContent = t; bar.value = n; const p = pairs[Math.min(n, pairs.length - 1)]; if (n && mine.isConnected) spin.set(p.front, p.back); } };
}
function readOne(shots) {
  const cut = (c) => crop(c, biggest(c), 1024);
  readPair({ front: cut(shots.front), back: cut(shots.back) });
}
async function readPair(pair) {
  const s = readingScreen([pair]); let got = null, error = "";
  try { const out = await awake(() => reader.read([pair], { done: (p, c) => (got = draft(c, p.front, p.back)), status: (t) => s.status("Looking for the date, the lettering and the wear", 0) })); error = out.error; } catch (e) { error = e.message; }
  notify(got ? "Your coin has been read." : "The coin couldn't be read.");
  if (!s.here()) return;
  if (got) { buzz([20, 60, 40]); return coinScreen(got, { fresh: true }); }
  const f = stageless(pair);
  show("reading", () => homeScreen(), f, h("h1", {}, "Not read yet"), h("p", { class: "lead" }, error || "Something went wrong."), h("div", { class: "row" }, h("button", { class: "plain grow", onclick: () => scanScreen() }, "New pictures"), h("button", { class: "grow", onclick: () => readPair(pair) }, "Try again")));
}
const stageless = (p) => stage({ front: p.front, back: p.back }).el;

async function findMany(shots) {
  await new Promise((r) => setTimeout(r, 40)); // let the last picture appear first
  const f = shots.front, b = shots.back, a = findCoins(f), z = findCoins(b);
  if (!a.length || !z.length) { toast("No coins found. Use a plain, coloured background, such as a dark cloth, and more light."); return scanScreen(); }
  pairsScreen(pairCoins(a, z, f.width / f.height, b.width / b.height).map(([i, j]) => ({ front: i == null ? null : crop(f, a[i]), back: j == null ? null : crop(b, z[j]) })), a.length, z.length);
}
function pairsScreen(pairs, nf, nb) {
  let held = null;
  const grid = h("div", { class: "pairs" }), go = h("button", { class: "grow" });
  go.addEventListener("click", () => identifyMany(pairs.filter((p) => p.front && p.back)));
  function draw() {
    const ready = pairs.filter((p) => p.front && p.back).length;
    go.textContent = `Read ${plural(ready, "coin")}`; go.disabled = !ready;
    grid.replaceChildren(...pairs.map((p, i) => h("div", { class: "pair" }, disc(p.front ? copy(p.front) : null),
      h("button", { "aria-label": `Back of coin ${i + 1}`, "aria-pressed": String(held === i), onclick() {
        if (held == null) held = i;
        else { [pairs[held].back, pairs[i].back] = [pairs[i].back, pairs[held].back]; held = null; pairs = pairs.filter((x) => x.front || x.back); }
        draw();
      } }, p.back ? disc(copy(p.back)) : h("span", { class: "disc" }, "No back")),
      h("button", { class: "text small out", onclick() { pairs.splice(i, 1); held = null; draw(); } }, "Leave out"))));
  }
  draw();
  show("pairing", () => scanScreen(), h("h1", {}, "Do these belong together?"),
    nf !== nb && h("p", { class: "warn" }, `${plural(nf, "front")} but ${plural(nb, "back")} found. Check these closely.`),
    h("p", { class: "soft" }, "Front on the left, back on the right. To swap two backs, tap one and then the other."),
    grid, h("nav", { class: "dock" }, h("button", { class: "plain", onclick: () => scanScreen() }, "Retake"), go));
}
async function identifyMany(pairs) {
  const s = readingScreen(pairs), done = [];
  const { failed, error } = await awake(() => reader.read(pairs, { done: (p, c) => done.push(Object.assign(draft(c, p.front, p.back), { at: pairs.indexOf(p) })), status: s.status }));
  notify(`${plural(done.length, "coin")} read${failed.length ? `, ${failed.length} not read` : ""}.`);
  if (!s.here()) return;
  buzz([20, 60, 40]); resultsScreen(done.sort((a, b) => a.at - b.at), failed, error);
}

// ---------- results ----------
function draft(c, front, back) {
  const d = { ...c, quantity: 1, notes: "", front, back };
  return Object.assign(d, priceFor(d.prices, d.grade, d.details?.face_eur));
}
const doubt = (c) => c.warning || (c.same_coin === false && "These two sides may be different coins.") || (c.confidence < .7 && "Not sure about this one. Check it.") || (!c.year && "The year couldn't be read.");
const twin = (c) => c.numista_type_id && coins.find((x) => x.numista_type_id === c.numista_type_id && x.year === c.year && (x.mint_mark || "") === (c.mint_mark || ""));
const range = (c) => c.value_source === "numista" && c.value_low !== c.value_high ? `${euro(c.value_low)} to ${euro(c.value_high)}, depending on condition` : c.value_source === "face" ? "Face value" : c.value_source === "manual" ? "Your own value" : "";

function resultsScreen(list, failed = [], error = "") {
  const box = h("div"), title = h("h1"), save = h("button", { class: "grow", onclick: () => busy(save, "Saving", saveAll) });
  async function saveAll() {
    const n = list.length;
    while (list.length) { await saveNew(list[0]); list.shift(); draw(); } // whatever fails stays on screen
    buzz(40); toast(`${plural(n, "coin")} saved.`);
    if (!failed.length) homeScreen();
  }
  function draw() {
    title.textContent = `${plural(list.length, "coin")} read`;
    save.textContent = `Save ${plural(list.length, "coin")}`; save.disabled = !list.length;
    box.replaceChildren(...list.map((c, i) => h("article", { class: "result" }, h("div", { class: "duo" }, disc(copy(c.front)), disc(copy(c.back))),
      h("div", { class: "tight" }, h("h2", {}, [c.title || "Unknown coin", c.year].filter(Boolean).join(", ")), h("p", { class: "soft small" }, c.country),
        h("p", { class: "v" }, euro(c.value_eur)), c.grade && h("p", { class: "small" }, `${GRADE_NAMES[c.grade]} (${c.grade.toUpperCase()}). ${c.grade_notes || ""}`),
        doubt(c) && h("p", { class: "warn small" }, doubt(c)), twin(c) && h("p", { class: "small" }, "You already have this coin. Saving adds a second entry."),
        h("div", { class: "row" }, h("button", { class: "text", onclick: () => coinScreen(c, { done: () => resultsScreen(list, failed, error) }) }, "Look closer"),
          h("button", { class: "text danger", onclick() { list.splice(i, 1); draw(); } }, "Discard"))))));
  }
  const leave = async () => { if (!list.length || await ask(`Leave without saving ${plural(list.length, "coin")}?`, "Leave")) homeScreen(); };
  draw();
  show("results", leave, title,
    failed.length > 0 && h("div", { class: "stack" }, h("p", { class: "warn" }, `${failed.length} not read yet. ${error}`), h("button", { class: "plain", onclick: () => retryFailed(list, failed) }, `Retry ${failed.length}`)),
    box, list.some((c) => c.value_source === "numista") && h("p", { class: "soft small" }, "Catalogue prices from Numista, estimated for the grade shown."),
    h("nav", { class: "dock" }, h("button", { class: "plain", onclick: leave }, "Cancel"), save));
}
async function retryFailed(list, failed) {
  if (list.length) { try { while (list.length) { await saveNew(list[0]); list.shift(); } toast("The coins already read are saved."); } catch (e) { return toast(e.message); } }
  identifyMany(failed);
}

const row = (c) => Object.fromEntries(COLUMNS.map((k) => [k, c[k] === "" || c[k] === undefined ? (k === "title" ? "" : k === "quantity" ? 1 : null) : c[k]]));
async function saveNew(c) {
  c.id ??= crypto.randomUUID();
  const paths = { front_path: `${user.id}/${c.id}-front.jpg`, back_path: `${user.id}/${c.id}-back.jpg` };
  for (const side of ["front", "back"]) {
    const { error } = await db.storage.from("coins").upload(paths[side + "_path"], await toBlob(shrink(c[side], 512), .8), { contentType: "image/jpeg", upsert: true });
    if (error) throw new Error("The photo couldn't be saved: " + error.message);
  }
  const { data, error } = await db.from("coins").upsert({ id: c.id, ...row(c), ...paths }).select().single();
  if (error) throw new Error("The coin couldn't be saved: " + error.message);
  coins.push(data); await signPhotos([data]);
}

// ---------- one coin ----------
// saved coin: changes are kept when you leave. fresh: a single scan, not saved yet. done: a coin from a batch, not saved yet.
function coinScreen(coin, { fresh = false, done = null } = {}) {
  const saved = !fresh && !done;
  let c = structuredClone(Object.fromEntries(Object.entries(coin).filter(([k]) => k !== "front" && k !== "back"))), dirty = false;
  const reprice = () => { if (c.value_source !== "manual") Object.assign(c, priceFor(c.prices, c.grade, c.details?.face_eur)); };
  const [hf, hb] = saved ? ours() : [coin.front, coin.back];
  const metal = stage({ front: hf, back: hb });
  if (saved) { metal.el.classList.add("wait"); Promise.all([picture(urls[coin.front_path]), picture(urls[coin.back_path])]).then(([f, b]) => metal.set(f, b)).catch(() => toast("The photos couldn't be loaded.")).finally(() => metal.el.classList.remove("wait")); }
  const field = (k, label, props = {}) => h("label", { class: "field" }, label, h("input", { value: c[k] ?? "", oninput(e) { dirty = true; c[k] = props.type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value; }, ...props }));
  const body = h("div", { class: "stack" });
  const tidy = () => { c.quantity = Math.min(9999, Math.max(1, Math.round(Number(c.quantity) || 1))); c.year = c.year == null ? null : Math.trunc(c.year); };

  async function relook(type_id) {
    const sent = { country: c.country, denomination: c.denomination, year: c.year, mint_mark: c.mint_mark, metal: c.metal, subject: c.subject, currency: c.currency };
    const { coin: found } = await scan("lookup", { coin: sent, type_id });
    const keep = { grade: c.grade, grade_notes: c.grade_notes, grade_confidence: c.grade_confidence, confidence: c.confidence, year: c.year, year_text: c.year_text, mint_mark: c.mint_mark, same_coin: c.same_coin, is_coin: true, candidates: found.candidates?.length ? found.candidates : c.candidates };
    c = { ...c, ...found, ...keep, warning: found.warning ?? null, confidence: type_id ? 1 : c.confidence };
    dirty = true; reprice(); draw();
    toast(found.warning || (Object.keys(c.prices ?? {}).length ? "Details and price updated." : "Details updated. Numista has no price for this year."));
  }
  const opened = new Set(c.numista_type_id ? [] : ["match", "fix"]);
  const fold = (id, title, ...kids) => { const d = h("details", { open: opened.has(id) }, h("summary", {}, title), ...kids); d.addEventListener("toggle", () => d.open ? opened.add(id) : opened.delete(id)); return d; };
  function draw() {
    const d = c.details ?? {}, facts = [["Country", c.country], ["Currency", c.currency], ["On the coin", c.year_text && c.year_text !== String(c.year) && c.year_text], ["Mint mark", c.mint_mark],
      ["Metal", c.metal], ["Weight", c.weight_g && `${c.weight_g} g`], ["Diameter", c.diameter_mm && `${c.diameter_mm} mm`], ["Minted", c.mintage && Number(c.mintage).toLocaleString("en-IE")],
      ["Ruler", d.ruler], ["Type", d.type], ["Front", d.obverse], ["Back", d.reverse], ["Edge", d.edge], ["Issue", d.issue_comment]].filter(([, v]) => v);
    const manual = h("input", { type: "number", min: 0, step: "0.01", inputmode: "decimal", value: c.value_source === "manual" ? c.value_eur : "", placeholder: "Catalogue price",
      onchange(e) { const v = e.target.value; dirty = true; if (v === "") { c.value_source = null; reprice(); } else Object.assign(c, { value_eur: Number(v), value_low: Number(v), value_high: Number(v), value_source: "manual" }); draw(); } });
    const look = h("button", { class: "plain", onclick: () => busy(look, "Looking up", () => relook()) }, "Look up again");
    const plain = saved ? [urls[coin.front_path], urls[coin.back_path]] : [coin.front, coin.back].map((x) => shrink(x, 700));
    body.replaceChildren(h("div", { class: "title" }, h("h1", {}, c.title || "Unknown coin"), h("p", { class: "year" }, c.year ?? "No year")),
      h("div", { class: "tight" }, h("p", { class: "worth" }, euro(c.value_eur)), range(c) && h("p", { class: "soft" }, range(c)),
        c.value_eur == null && h("p", { class: "soft" }, d.pending ? "The price can be fetched later from the collection." : "Numista has no price for this coin, or the match needs correcting below."),
        !saved && doubt(c) && h("p", { class: "warn" }, doubt(c)), !saved && twin(c) && h("p", { class: "soft" }, "You already have this coin. Saving adds a second entry.")),
      h("section", { class: "stack" }, h("h2", {}, "Condition"),
        h("div", { class: "grades" }, GRADES.map((g) => h("button", { type: "button", "aria-pressed": String(c.grade === g), "aria-label": GRADE_NAMES[g], onclick() { if (c.grade !== g) { dirty = true; c.grade = g; c.grade_notes = ""; c.grade_confidence = null; buzz(10); } reprice(); draw(); } },
          g.toUpperCase(), h("small", {}, c.prices?.[g] ? (c.prices[g] >= 100 ? "€" + Math.round(c.prices[g]) : "€" + Number(c.prices[g]).toFixed(2)) : "")))),
        c.grade && h("p", {}, `${GRADE_NAMES[c.grade]}: ${GRADE_HELP[c.grade].toLowerCase()}.`), c.grade_notes && h("p", { class: "soft" }, c.grade_notes),
        c.grade_confidence != null && c.grade_confidence < .6 && h("p", { class: "warn" }, "The photos don't settle the grade. Compare it by eye."),
        fold("flat", "See the plain photos", h("div", { class: "duo flat" }, plain.map((x, i) => x instanceof HTMLCanvasElement ? x : h("img", { src: x, alt: i ? "Back" : "Front" }))))),
      facts.length > 0 && h("section", { class: "stack" }, h("h2", {}, "About this coin"), h("dl", {}, facts.map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])),
        c.numista_url && /^https:\/\/en\.numista\.com\/\d+$/.test(c.numista_url) && h("a", { href: c.numista_url, target: "_blank", rel: "noopener" }, `Data and prices from Numista, N# ${c.numista_type_id}`)),
      h("div", { class: "folds" }, c.candidates?.length > 0 && fold("match", "Not this coin?",
        h("div", { class: "cands" }, c.candidates.map((t) => { const b = h("button", { type: "button", "aria-pressed": String(t.id === c.numista_type_id), onclick() { b.disabled = true; relook(t.id).catch((e) => toast(e.message)).finally(() => (b.disabled = false)); } },
          t.front && h("img", { src: t.front, alt: "", loading: "lazy" }), t.back && h("img", { src: t.back, alt: "", loading: "lazy" }), h("span", {}, `${t.title}, ${t.issuer}, ${t.min_year ?? "?"} to ${t.max_year ?? "?"}`)); return b; }))),
      fold("fix", "Correct the details", h("div", { class: "stack" }, field("title", "Name"), h("div", { class: "two" }, field("country", "Country"), field("denomination", "Denomination")),
        h("div", { class: "two" }, field("year", "Year", { type: "number", step: 1 }), field("mint_mark", "Mint mark")), h("div", { class: "two" }, field("currency", "Currency"), field("metal", "Metal")), look)),
      fold("own", "Quantity, notes and your own value", h("div", { class: "stack" }, h("div", { class: "two" }, field("quantity", "How many", { type: "number", min: 1, max: 9999, step: 1 }), h("label", { class: "field" }, "Your value (€)", manual)), field("notes", "Notes")))),
      saved && h("button", { class: "text danger", onclick: remove }, "Delete this coin"));
  }
  async function remove() {
    if (!await ask("Delete this coin and its photos?", "Delete", "Keep it")) return;
    const { error } = await db.from("coins").delete().eq("id", coin.id);
    if (error) return toast(error.message);
    await db.storage.from("coins").remove([coin.front_path, coin.back_path].filter(Boolean));
    coins = coins.filter((x) => x.id !== coin.id); homeScreen(true); toast("Coin deleted.");
  }
  let going = false;
  async function leave() {
    if (going) return; going = true;
    try {
      if (fresh) { if (await ask("Leave without saving this coin?", "Leave")) homeScreen(); return; }
      tidy();
      if (done) { Object.assign(coin, c); return done(); }
      if (dirty) { const { data, error } = await db.from("coins").update(row(c)).eq("id", coin.id).select().single(); if (error) throw error; Object.assign(coin, data); toast("Changes saved."); }
      homeScreen(true);
    } catch (e) { toast("Your changes couldn't be saved: " + e.message); } finally { going = false; }
  }
  const store_ = (then) => (e) => busy(e.target, "Saving", async () => { tidy(); Object.assign(coin, c); await saveNew(coin); buzz(40); then(); toast(`${c.title || "Coin"} saved.`); });
  draw();
  show("coin", leave, h("header", { class: "bar" }, h("button", { class: "text", onclick: leave }, saved ? "Collection" : "Back")), metal.el, body,
    fresh && h("nav", { class: "dock" }, h("button", { class: "plain grow", onclick: store_(() => homeScreen()) }, "Save"), h("button", { class: "grow", onclick: store_(() => scanScreen()) }, "Save, next coin")),
    done && h("nav", { class: "dock" }, h("button", { class: "grow", onclick: leave }, "Use these details")));
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
if (history.state?.deep) history.replaceState(null, "");
start().catch((e) => { console.error(e); show("gate", null, h("h1", {}, "Esergo couldn't start"), h("p", {}, e.message), h("button", { onclick: () => location.reload() }, "Try again")); });

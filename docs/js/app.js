import * as cfg from "../config.js";
import { GRADES, GRADE_NAMES, GRADE_HELP, priceFor, euro, filterCoins, total, toCsv } from "./value.js";
import { pairCoins } from "./pairing.js";
import { photoToCanvas, videoToFrames, crop, shrink, toBlob } from "./media.js";
import { findCoins, biggest } from "./detect.js";
import { recogniser } from "./recognise.js";

const app = document.getElementById("app");
const COLUMNS = ["title", "country", "denomination", "currency", "year", "year_text", "mint_mark", "metal", "weight_g", "diameter_mm",
  "mintage", "grade", "grade_confidence", "grade_notes", "confidence", "prices", "value_eur", "value_low", "value_high", "value_source",
  "numista_type_id", "numista_issue_id", "numista_url", "details", "candidates", "quantity", "notes"];
let db, reader, user, coins = [], urls = {}, view = { currency: "", sort: "year", q: "" }, scrollY = 0;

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
function show(...kids) {
  if (Date.now() - toastAt > 1500) document.getElementById("toast").className = ""; // an old message belongs to the old screen
  app.replaceChildren(h("div", { class: "stack" }, ...kids)); window.scrollTo(0, 0); }
async function busy(button, label, work) {
  const old = button.textContent;
  button.disabled = true; button.textContent = label;
  try { return await work(); }
  catch (e) { toast(e.message || "Something went wrong. Try again."); }
  finally { button.disabled = false; button.textContent = old; }
}
function picker(label, accept, onfile, cls = "btn", capture = true) {
  const input = h("input", { type: "file", accept, capture: capture ? "environment" : null });
  input.addEventListener("change", () => { const f = input.files[0]; input.value = ""; if (f) onfile(f); });
  return h("label", { class: cls }, label, input);
}
const hole = (pic, alt = "") => h("span", { class: "hole" },
  pic instanceof HTMLCanvasElement ? pic : pic ? h("img", { src: pic, alt, loading: "lazy" }) : null);
const copy = (canvas) => shrink(canvas, 320);
// Says which scanner will be used, so there are no surprises.
function engineLine() {
  const p = h("p", { class: "soft small" });
  reader.pcOnline().then((on) => (p.textContent = on ? "Your PC reads the coins. No limit." : "Your PC scanner is off, so Gemini's limited free tier is used. Start the scanner on your PC for unlimited scans."));
  return p;
}
async function awake(work) { // a sleeping screen would pause the scan
  let lock; try { lock = await navigator.wakeLock.request("screen"); } catch { /* not supported */ }
  try { return await work(); } finally { lock?.release().catch(() => {}); }
}

async function scan(action, body) {
  const { data, error } = await db.functions.invoke("scan", { body: { action, ...body } });
  if (!error) return data;
  let info = {};
  try { info = await error.context.json(); } catch { /* no connection */ }
  if (error.context?.status === 404) info.error = "The scan function isn't installed in Supabase yet, or isn't named \"scan\".";
  throw Object.assign(new Error(info.error || "The scanner can't be reached. Check your connection and try again."), { code: info.code });
}

// ---------- start, setup, sign in ----------
async function start() {
  const url = cfg.SUPABASE_URL || store.get("sb-url"), key = cfg.SUPABASE_KEY || store.get("sb-key");
  if (!url || !key) return setupScreen();
  db = window.supabase.createClient(url, key);
  reader = recogniser(db, scan);
  const { data } = await db.auth.getSession();
  user = data.session?.user;
  db.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") { user = null; coins = []; loginScreen(); } });
  if (!user) return loginScreen();
  await load(); catalogScreen();
}

function setupScreen() {
  const url = h("input", { type: "url", required: true, placeholder: "https://abc.supabase.co", autocapitalize: "off" });
  const key = h("input", { required: true, autocapitalize: "off", autocomplete: "off" });
  show(h("h1", {}, "Connect your Supabase project"),
    h("form", { class: "stack", onsubmit(e) {
      e.preventDefault();
      const u = url.value.trim().replace(/\/+$/, ""), k = key.value.trim();
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(u)) return toast("The project URL looks like https://abc.supabase.co");
      let role = "";
      try { role = JSON.parse(atob(k.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role; } catch { /* new-style key */ }
      if (k.startsWith("sb_secret_") || role === "service_role") return toast("That's a secret key. Use the publishable key instead.");
      store.set("sb-url", u); store.set("sb-key", k); start();
    } },
      h("label", { class: "field" }, "Project URL", url), h("label", { class: "field" }, "Publishable key", key),
      h("button", {}, "Connect")),
    h("p", { class: "soft small" }, "Both are in Supabase under Project Settings, API Keys. They are saved on this phone only."));
}

function loginScreen() {
  const email = h("input", { type: "email", required: true, autocomplete: "username" });
  const pass = h("input", { type: "password", required: true, autocomplete: "current-password" });
  const go = h("button", {}, "Sign in");
  show(h("h1", {}, "Coin Folder"),
    h("form", { class: "stack", onsubmit(e) {
      e.preventDefault();
      busy(go, "Signing in", async () => {
        const { data, error } = await db.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
        if (error) throw new Error(error.message === "Invalid login credentials" ? "Wrong email or password." : error.message);
        user = data.user; await load(); catalogScreen();
      });
    } }, h("label", { class: "field" }, "Email", email), h("label", { class: "field" }, "Password", pass), go));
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

// ---------- catalog ----------
function catalogScreen(keepScroll = false) {
  const list = h("div");
  const names = [...new Set(coins.map((c) => c.currency || "Unknown"))].sort((a, b) => a.localeCompare(b));
  if (view.currency && !names.includes(view.currency)) view.currency = "";
  const currency = h("select", { "aria-label": "Currency", onchange(e) { view.currency = e.target.value; draw(); } },
    h("option", { value: "" }, "All currencies"), names.map((n) => h("option", { value: n }, n)));
  currency.value = view.currency;
  const sort = h("select", { "aria-label": "Order", onchange(e) { view.sort = e.target.value; draw(); } },
    h("option", { value: "year" }, "By year"), h("option", { value: "low" }, "Value, low to high"), h("option", { value: "high" }, "Value, high to low"));
  sort.value = view.sort;
  const search = h("input", { type: "search", placeholder: "Search country, coin or metal", "aria-label": "Search", value: view.q, oninput(e) { view.q = e.target.value; draw(); } });
  const sum = h("h1"), line = h("p", { class: "soft" });

  const slot = (c, withYear) => h("button", { class: "slot", onclick() { scrollY = window.scrollY; coinScreen(c); } },
    hole(urls[c.front_path], ""), h("span", {}, c.title || c.denomination || "Unnamed coin"),
    withYear && h("span", {}, c.year ?? "No year"),
    h("span", { class: "val" }, euro(c.value_eur)),
    h("span", {}, [c.grade?.toUpperCase(), c.quantity > 1 && `${c.quantity} pieces`].filter(Boolean).join(", ")));

  function draw() {
    const shown = filterCoins(coins, view);
    const pieces = shown.reduce((s, c) => s + c.quantity, 0), unpriced = shown.filter((c) => c.value_eur == null).length;
    sum.textContent = euro(total(shown));
    line.textContent = `${pieces} ${pieces === 1 ? "coin" : "coins"}` + (unpriced ? `, ${unpriced} without a price` : "");
    if (!coins.length) return list.replaceChildren(h("div", { class: "stack" }, h("h2", {}, "Your folder is empty"), h("p", {}, "Scan a coin to put it in the first slot.")));
    if (!shown.length) return list.replaceChildren(h("p", {}, "No coins match. Change the search or the currency."));
    if (view.sort !== "year") return list.replaceChildren(h("section", { class: "page" }, h("div", { class: "grid" }, shown.map((c) => slot(c, true)))));
    const years = new Map();
    for (const c of shown) { const y = c.year ?? "No year"; if (!years.has(y)) years.set(y, []); years.get(y).push(c); }
    list.replaceChildren(...[...years].map(([y, cs]) => h("section", { class: "page" }, h("h2", { class: "year" }, y), h("div", { class: "grid" }, cs.map((c) => slot(c))))));
  }
  const waiting = coins.filter((c) => c.details?.pending);
  const fetchPrices = h("button", { class: "plain", onclick: () => busy(fetchPrices, "Getting prices", async () => {
    let n = 0;
    try { for (const c of waiting) { await fillPrice(c); n++; } } finally { if (n) toast(`${n} ${n === 1 ? "coin" : "coins"} updated.`); if (app.contains(list)) catalogScreen(); }
  }) }, `Get ${waiting.length} missing ${waiting.length === 1 ? "price" : "prices"}`);
  show(h("header", { class: "tight" }, sum, line), waiting.length > 0 && fetchPrices, coins.length > 0 && h("div", { class: "tools" }, search, currency, sort), list,
    h("div", { class: "row between" },
      coins.length > 0 && h("button", { class: "text", onclick: exportCsv }, "Download as CSV"),
      h("button", { class: "text", onclick: () => db.auth.signOut() }, "Sign out")),
    h("nav", {}, h("button", { onclick: singleScreen }, "Scan one coin"), h("button", { class: "plain", onclick: manyScreen }, "Scan many")));
  draw();
  if (keepScroll) window.scrollTo(0, scrollY);
}

async function fillPrice(c) {
  const { coin: found } = await scan("lookup", { coin: c, type_id: c.numista_type_id ?? undefined });
  if (found.details?.pending) throw new Error("Numista's free lookups are still used up. They start again next month.");
  const next = { ...c, ...found, year: c.year, year_text: c.year_text, mint_mark: c.mint_mark, grade: c.grade, grade_notes: c.grade_notes, grade_confidence: c.grade_confidence, confidence: c.confidence };
  if (c.value_source !== "manual") Object.assign(next, priceFor(next.prices, next.grade, next.details?.face_eur));
  const { data, error } = await db.from("coins").update(row(next)).eq("id", c.id).select().single();
  if (error) throw error;
  Object.assign(c, data);
}

function exportCsv() {
  const url = URL.createObjectURL(new Blob([toCsv(filterCoins(coins, view))], { type: "text/csv" }));
  h("a", { href: url, download: "coins.csv" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const backNav = (label, fn, ...more) => h("nav", {}, h("button", { class: "plain", onclick: fn }, label), ...more);

// ---------- scan one ----------
function singleScreen() {
  const shots = { front: null, back: null };
  const status = h("p", { "aria-live": "polite" }, "Use plain light and fill the frame with the coin.");
  const retry = h("button", { hidden: true, onclick: run }, "Try again");
  const slots = h("div", { class: "capture" });
  function draw() {
    slots.replaceChildren(...["front", "back"].map((side) => {
      const p = picker(shots[side] ? "" : side === "front" ? "Front" : "Back", "image/*", async (f) => {
        try { shots[side] = await photoToCanvas(f); draw(); if (shots.front && shots.back) run(); } catch (e) { toast(e.message); }
      }, "hole");
      p.firstElementChild.setAttribute("aria-label", `Photograph the ${side}`);
      if (shots[side]) p.prepend(crop(shots[side], null, 400, 0));
      return p;
    }));
  }
  let running = false;
  async function run() {
    if (running) return; running = true; retry.hidden = true;
    status.textContent = "Identifying and grading the coin";
    const cut = (c) => crop(c, biggest(c), 1024);
    let got = null;
    try {
      const out = await awake(() => reader.read([{ front: cut(shots.front), back: cut(shots.back) }], { done: (p, c) => (got = draft(c, p.front, p.back)), status() {} }));
      if (!got) throw new Error(out.error);
      if (app.contains(slots)) resultsScreen([got]);
    } catch (e) { status.textContent = e.message; retry.hidden = false; }
    running = false;
  }
  draw();
  show(h("h1", {}, "Scan one coin"), slots, status, retry, engineLine(), backNav("Back to catalog", () => catalogScreen()));
}

// ---------- scan many ----------
function manyScreen() {
  const sides = { front: null, back: null }; // { frames, pick }
  const body = h("div", { class: "stack" });
  const find = h("button", { onclick: () => busy(find, "Finding the coins", detect) }, "Find the coins");
  async function take(side, file, video) {
    const bar = h("progress", { max: 1, value: 0 });
    body.replaceChildren(h("p", {}, video ? "Looking for the sharpest moment" : "Opening the photo"), bar);
    try {
      const frames = video ? await videoToFrames(file, (p) => (bar.value = p)) : [await photoToCanvas(file)];
      sides[side] = { frames, pick: 0 };
    } catch (e) { toast(e.message); }
    draw();
  }
  function block(side) {
    const s = sides[side], first = side === "front";
    return h("section", { class: "choice" }, h("h2", {}, first ? "1. Fronts" : "2. Backs"),
      h("p", { class: "soft" }, first ? "Lay the coins apart on a plain, coloured surface. Hold the phone above them with every coin in view."
        : "Flip each coin over in its own place, then film from the same side."),
      s && h("img", { class: "shot", src: s.frames[s.pick].toDataURL("image/jpeg", .6), alt: `Chosen picture of the ${side}s` }),
      s?.frames.length > 1 && h("div", { class: "tight" }, h("p", { class: "small" }, "Pick the sharpest picture that shows every coin."),
        h("div", { class: "thumbs" }, s.frames.map((f, i) => h("button", { "aria-label": `Picture ${i + 1}`, "aria-pressed": String(i === s.pick), onclick() { s.pick = i; draw(); } }, shrink(f, 200))))),
      h("div", { class: "row" }, picker(s ? "Film again" : `Film the ${side}s`, "video/*", (f) => take(side, f, true), "btn grow" + (s ? " plain" : "")),
        picker(s ? "New photo" : "Take a photo", "image/*", (f) => take(side, f, false), "btn plain grow")));
  }
  const draw = () => body.replaceChildren(block("front"), sides.front ? block("back") : "", sides.front && sides.back ? find : "");
  async function detect() {
    const f = sides.front.frames[sides.front.pick], b = sides.back.frames[sides.back.pick];
    await new Promise((r) => setTimeout(r, 30)); // let the button update first
    const out = { front: findCoins(f), back: findCoins(b) };
    if (!out.front.length || !out.back.length) throw new Error("No coins found. Use a plain, coloured background, such as a dark cloth, and more light.");
    const pairs = pairCoins(out.front, out.back, f.width / f.height, b.width / b.height)
      .map(([i, j]) => ({ front: i == null ? null : crop(f, out.front[i]), back: j == null ? null : crop(b, out.back[j]) }));
    pairsScreen(pairs, out.front.length, out.back.length);
  }
  draw();
  show(h("h1", {}, "Scan many coins"), h("p", {}, "Up to about 20 at a time keeps each coin sharp enough to grade. A photo is sharper than a video."),
    engineLine(), body, backNav("Back to catalog", () => catalogScreen()));
}

function pairsScreen(pairs, nf, nb) {
  let held = null;
  const grid = h("div", { class: "pairs" }), go = h("button", {});
  go.addEventListener("click", () => identifyMany(pairs.filter((p) => p.front && p.back)));
  function draw() {
    const ready = pairs.filter((p) => p.front && p.back).length;
    go.textContent = `Identify ${ready} ${ready === 1 ? "coin" : "coins"}`; go.disabled = !ready;
    grid.replaceChildren(...pairs.map((p, i) => h("div", { class: "pair" }, hole(p.front ? copy(p.front) : null),
      h("button", { "aria-label": `Back of coin ${i + 1}`, "aria-pressed": String(held === i), onclick() {
        if (held == null) held = i;
        else { [pairs[held].back, pairs[i].back] = [pairs[i].back, pairs[held].back]; held = null; pairs = pairs.filter((x) => x.front || x.back); }
        draw();
      } }, p.back ? hole(copy(p.back)) : h("span", { class: "hole" }, "No back")),
      h("button", { class: "remove", onclick() { pairs.splice(i, 1); held = null; draw(); } }, "Leave out"))));
  }
  draw();
  show(h("h1", {}, "Check the pairs"),
    nf !== nb && h("p", { class: "warn" }, `${nf} fronts but ${nb} backs were found. Check these closely.`),
    h("p", {}, "Front on the left, back on the right. To swap two backs, tap one and then the other."),
    grid, backNav("Film again", manyScreen, go));
}

async function identifyMany(pairs) {
  const bar = h("progress", { max: pairs.length, value: 0 }), status = h("p", { "aria-live": "polite" });
  const page = h("div", { class: "stack" }, status, bar);
  show(h("h1", {}, "Identifying and grading"), page, h("p", { class: "soft" }, "Keep this page open."));
  const done = [];
  const { failed, error } = await awake(() => reader.read(pairs, {
    done: (p, c) => done.push(Object.assign(draft(c, p.front, p.back), { at: pairs.indexOf(p) })),
    status(text, n) { status.textContent = text; bar.value = n; },
  }));
  resultsScreen(done.sort((a, b) => a.at - b.at), failed, error);
}

// ---------- results ----------
function draft(c, front, back) {
  const d = { ...c, quantity: 1, notes: "", front, back };
  return Object.assign(d, priceFor(d.prices, d.grade, d.details?.face_eur));
}
const doubt = (c) => c.warning || (!c.same_coin && "These two sides may be different coins.") || (c.confidence < .7 && "Not sure about this one. Check it.") || (!c.year && "The year couldn't be read.");
const twin = (c) => c.numista_type_id && coins.find((x) => x.numista_type_id === c.numista_type_id && x.year === c.year && (x.mint_mark || "") === (c.mint_mark || ""));
const range = (c) => c.value_source === "numista" && c.value_low !== c.value_high ? `${euro(c.value_low)} to ${euro(c.value_high)}` : c.value_source === "face" ? "Face value" : c.value_source === "manual" ? "Your own value" : "";

function resultsScreen(list, failed = [], error = "") {
  const box = h("div"), save = h("button", { onclick: () => busy(save, "Saving", saveAll) });
  async function saveAll() {
    const n = list.length;
    while (list.length) { await saveNew(list[0]); list.shift(); draw(); } // whatever fails stays on screen
    toast(`${n} ${n === 1 ? "coin" : "coins"} saved.`);
    if (!failed.length) catalogScreen();
  }
  function draw() {
    save.textContent = `Save ${list.length} ${list.length === 1 ? "coin" : "coins"}`; save.disabled = !list.length;
    box.replaceChildren(...list.map((c, i) => h("article", { class: "result" },
      h("div", { class: "duo" }, hole(copy(c.front)), hole(copy(c.back))),
      h("div", { class: "tight" }, h("h2", {}, [c.title || "Unknown coin", c.year].filter(Boolean).join(", ")),
        h("p", { class: "soft small" }, c.country), h("p", { class: "price" }, euro(c.value_eur)), range(c) && h("p", { class: "small" }, range(c)),
        c.grade && h("p", { class: "small" }, `${c.grade.toUpperCase()}, ${GRADE_NAMES[c.grade].toLowerCase()}. ${c.grade_notes || ""}`),
        doubt(c) && h("p", { class: "warn small" }, doubt(c)), twin(c) && h("p", { class: "small" }, "You already have this coin. Saving adds a second entry."),
        h("div", { class: "row" }, h("button", { class: "text", onclick: () => coinScreen(c, () => resultsScreen(list, failed, error)) }, "Check or correct"),
          h("button", { class: "text danger", onclick() { list.splice(i, 1); draw(); } }, "Discard"))))));
  }
  draw();
  show(h("h1", {}, list.length === 1 ? "Your coin" : `${list.length} coins read`),
    failed.length > 0 && h("div", { class: "tight" }, h("p", { class: "warn" }, `${failed.length} not read yet. ${error}`),
      h("button", { class: "plain", onclick: () => retryFailed(list, failed) }, `Retry ${failed.length}`)),
    box, list.some((c) => c.value_source === "numista") && h("p", { class: "soft small" }, "Catalogue prices from Numista, estimates for the grade shown."),
    backNav("Cancel", () => { if (!list.length || confirmLeave(list.length)) catalogScreen(); }, save));
}
const confirmLeave = (n) => window.confirm(`Leave without saving ${n} ${n === 1 ? "coin" : "coins"}?`);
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

// ---------- one coin: details and corrections (saved coin, or a scan result before saving) ----------
function coinScreen(coin, done) {
  const saved = !done;
  let c = structuredClone(Object.fromEntries(Object.entries(coin).filter(([k]) => k !== "front" && k !== "back")));
  const leave = done ?? (() => catalogScreen(true));
  const reprice = () => { if (c.value_source !== "manual") Object.assign(c, priceFor(c.prices, c.grade, c.details?.face_eur)); };
  const pic = (side) => hole(saved ? urls[coin[side + "_path"]] : copy(coin[side]), side);
  const fields = {};
  const field = (k, label, props = {}) => h("label", { class: "field" }, label, fields[k] = h("input", { value: c[k] ?? "", oninput(e) { c[k] = props.type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value; }, ...props }));
  const body = h("div", { class: "stack" });

  async function relook(type_id) {
    const sent = { country: c.country, denomination: c.denomination, year: c.year, mint_mark: c.mint_mark, metal: c.metal, subject: c.subject, currency: c.currency };
    const { coin: found } = await scan("lookup", { coin: sent, type_id });
    const keep = { grade: c.grade, grade_notes: c.grade_notes, grade_confidence: c.grade_confidence, confidence: c.confidence, year: c.year, year_text: c.year_text, mint_mark: c.mint_mark, same_coin: c.same_coin, is_coin: true, candidates: found.candidates?.length ? found.candidates : c.candidates };
    c = { ...c, ...found, ...keep, warning: found.warning ?? null, confidence: type_id ? 1 : c.confidence };
    reprice(); draw();
    toast(found.warning || (Object.keys(c.prices ?? {}).length ? "Details and price updated." : "Details updated. Numista has no price for this year."));
  }
  function draw() {
    const d = c.details ?? {}, facts = [["Country", c.country], ["Currency", c.currency], ["Year", c.year_text && c.year_text !== String(c.year) ? `${c.year ?? "?"} (on the coin: ${c.year_text})` : c.year], ["Mint mark", c.mint_mark],
      ["Metal", c.metal], ["Weight", c.weight_g && `${c.weight_g} g`], ["Diameter", c.diameter_mm && `${c.diameter_mm} mm`], ["Minted", c.mintage && Number(c.mintage).toLocaleString("en-IE")],
      ["Ruler", d.ruler], ["Type", d.type], ["Front", d.obverse], ["Back", d.reverse], ["Edge", d.edge], ["Issue", d.issue_comment]].filter(([, v]) => v);
    const manual = h("input", { type: "number", min: 0, step: "0.01", inputmode: "decimal", value: c.value_source === "manual" ? c.value_eur : "", placeholder: "Use the catalogue price",
      onchange(e) { const v = e.target.value; if (v === "") { c.value_source = null; reprice(); } else Object.assign(c, { value_eur: Number(v), value_low: Number(v), value_high: Number(v), value_source: "manual" }); draw(); } });
    const look = h("button", { class: "plain", onclick: () => busy(look, "Looking up", () => relook()) }, "Look up again");
    body.replaceChildren(h("div", { class: "duo" }, pic("front"), pic("back")),
      h("div", { class: "tight" }, h("h1", {}, [c.title || "Unknown coin", c.year].filter(Boolean).join(", ")), h("p", { class: "big" }, euro(c.value_eur)), range(c) && h("p", {}, range(c)),
        c.value_eur == null && h("p", { class: "soft" }, "Numista has no price for this coin, or the match needs correcting below."),
        !saved && doubt(c) && h("p", { class: "warn" }, doubt(c))),
      h("section", { class: "tight" }, h("h2", {}, "Condition"),
        h("div", { class: "grades" }, GRADES.map((g) => h("button", { type: "button", "aria-pressed": String(c.grade === g), "aria-label": GRADE_NAMES[g], onclick() { if (c.grade !== g) { c.grade = g; c.grade_notes = ""; c.grade_confidence = null; } reprice(); draw(); } },
          g.toUpperCase(), h("small", {}, c.prices?.[g] ? (c.prices[g] >= 100 ? "€" + Math.round(c.prices[g]) : "€" + Number(c.prices[g]).toFixed(2)) : "")))),
        c.grade && h("p", {}, `${GRADE_NAMES[c.grade]}: ${GRADE_HELP[c.grade].toLowerCase()}.`),
        c.grade_notes && h("p", {}, "Seen on your coin: " + c.grade_notes),
        c.grade_confidence != null && c.grade_confidence < .6 && h("p", { class: "warn" }, "The photos don't settle the grade. Compare it by eye.")),
      facts.length > 0 && h("dl", {}, facts.map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])),
      c.numista_url && /^https:\/\/en\.numista\.com\/\d+$/.test(c.numista_url) && h("a", { href: c.numista_url, target: "_blank", rel: "noopener" }, `Data and prices from Numista, N# ${c.numista_type_id}`),
      c.candidates?.length > 0 && h("details", { open: !c.numista_type_id }, h("summary", {}, "Not this coin? See other matches"),
        h("div", { class: "cands" }, c.candidates.map((t) => { const b = h("button", { type: "button", "aria-pressed": String(t.id === c.numista_type_id), onclick() { b.disabled = true; relook(t.id).catch((e) => toast(e.message)).finally(() => (b.disabled = false)); } },
          t.front && h("img", { src: t.front, alt: "", loading: "lazy" }), t.back && h("img", { src: t.back, alt: "", loading: "lazy" }), h("span", {}, `${t.title}, ${t.issuer}, ${t.min_year ?? "?"} to ${t.max_year ?? "?"}`)); return b; }))),
      h("details", { open: !c.numista_type_id }, h("summary", {}, "Correct the details"), h("div", { class: "stack" }, field("title", "Name"),
        h("div", { class: "two" }, field("country", "Country"), field("denomination", "Denomination")),
        h("div", { class: "two" }, field("year", "Year", { type: "number", step: 1 }), field("mint_mark", "Mint mark")),
        h("div", { class: "two" }, field("currency", "Currency"), field("metal", "Metal")), look)),
      h("div", { class: "two" }, h("label", { class: "field" }, "Your own value (€)", manual), field("quantity", "How many", { type: "number", min: 1, max: 9999, step: 1 })),
      field("notes", "Notes"),
      saved && h("button", { class: "plain danger", onclick: remove }, "Delete this coin"));
  }
  async function remove() {
    if (!window.confirm("Delete this coin and its photos?")) return;
    const { error } = await db.from("coins").delete().eq("id", coin.id);
    if (error) return toast(error.message);
    await db.storage.from("coins").remove([coin.front_path, coin.back_path].filter(Boolean));
    coins = coins.filter((x) => x.id !== coin.id); catalogScreen(true); toast("Coin deleted.");
  }
  const keep = h("button", { onclick: () => busy(keep, "Saving", async () => {
    c.quantity = Math.min(9999, Math.max(1, Math.round(Number(c.quantity) || 1)));
    c.year = c.year == null ? null : Math.trunc(c.year);
    if (saved) {
      const { data, error } = await db.from("coins").update(row(c)).eq("id", coin.id).select().single();
      if (error) throw error;
      Object.assign(coin, data);
    } else Object.assign(coin, c);
    leave();
  }) }, saved ? "Save changes" : "Use these details");
  draw();
  show(body, backNav("Back", leave, keep));
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
start().catch((e) => { console.error(e); show(h("h1", {}, "The app couldn't start"), h("p", {}, e.message), h("button", { onclick: () => location.reload() }, "Try again")); });

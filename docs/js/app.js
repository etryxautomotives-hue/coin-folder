import * as cfg from "../config.js";
import { GRADES, GRADE_NAMES, GRADE_HELP, priceFor, euro, filterCoins, total, toCsv } from "./value.js";
import { pairCoins } from "./pairing.js";
import { photoToCanvas, videoToFrames, crop, shrink, toBlob } from "./media.js";
import { findCoins } from "./detect.js";
import { recogniser } from "./recognise.js";
import { coin3d, houseCoin } from "./coin3d.js";
import { Camera, cameraState } from "./camera.js";
import { rarity, achievements, byCountry, timeline } from "./insights.js";
import { valueChart } from "./chart.js";
import { market as makeMarket } from "./market.js";
import { grading, short } from "./grading.js";
import { SIZE, LAND, DOTS } from "./world.js";
const HOME = cfg.HOME ?? location.origin + location.pathname;

const app = document.getElementById("app");
const COLUMNS = ["title", "country", "denomination", "currency", "year", "year_text", "mint_mark", "metal", "weight_g", "diameter_mm",
  "mintage", "grade", "grade_confidence", "grade_notes", "confidence", "prices", "value_eur", "value_low", "value_high", "value_source",
  "numista_type_id", "numista_issue_id", "numista_url", "details", "quantity", "notes"]; // never `live` or `candidates`: that is catalogue data we may show but not keep
let db, reader, user, me = null, records = new Map(), coins = [], urls = {}, view = { currency: "", sort: "year", q: "" }, scrollY = 0, installer = null;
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
  const number = new URLSearchParams(location.search).get("grade"); // a record can be checked by anyone
  if (number) return grade.card(number, () => { history.replaceState(history.state, "", location.pathname); start(); });
  const { data } = await db.auth.getSession();
  user = data.session?.user;
  db.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") { user = null; me = null; coins = []; urls = {}; values = null; loginScreen(); } });
  if (new URLSearchParams(location.search).has("reset")) return resetScreen();
  if (!user) return new URLSearchParams(location.search).has("invite") ? joinScreen() : loginScreen();
  await enter();
}
async function refreshMe() { const { data, error } = await db.rpc("me"); if (!error) me = data; return !error; }
async function enter() {
  if (!await refreshMe()) throw new Error("Your account couldn't be loaded. Check your connection and try again.");
  if (!me) { await db.auth.signOut(); return toast("This account has no invitation. Use the invitation link you were sent."); }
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
    h("p", { class: "soft" }, "Scan a coin, see what it is and what it's worth, have its condition graded by other collectors, and trade it."),
    h("form", { class: "stack", onsubmit(e) {
      e.preventDefault();
      busy(go, "Signing in", async () => {
        const { data, error } = await db.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
        if (error) throw new Error(error.message === "Invalid login credentials" ? "Wrong email or password." : error.message);
        user = data.user; await enter();
      });
    } }, h("label", { class: "field" }, "Email", email), h("div", { class: "tight" }, h("label", { class: "field" }, "Password", pass), eye), go), h("button", { class: "text", onclick: resetScreen }, "Forgot your password?"), h("button", { class: "plain", onclick: joinScreen }, "I have an invitation"), askPlace(), installButton());
}
/** Esergo is invitation only during the test, so a visitor without one gets a way to ask. */
const askPlace = () => h("p", { class: "soft small" }, "No invitation yet? ", h("a", { href: "mailto:etryxautomotives@gmail.com?subject=" + encodeURIComponent("A test place for Esergo") + "&body=" + encodeURIComponent("Hello, I'd like to test Esergo. I am 18 or older. I collect: ") }, "Ask for a test place"), ". It's free, and there are 20 places.");
/** Calls the "members" function and turns its answers into readable errors. */
async function members(action, body = {}) {
  const { data, error } = await db.functions.invoke("members", { body: { action, ...body } }); if (!error) return data;
  let info = {}; try { info = await error.context.json(); } catch { /* offline */ } throw new Error(info.error || "No connection. Try again.");
}
/** Shows a recovery code once. Resolves when it has been put away. */
function keepCode(code) {
  return new Promise((done) => {
    if (!code) return done();
    const copy_ = h("button", { class: "plain", async onclick() { try { await navigator.clipboard.writeText(code); toast("Code copied. Paste it somewhere safe."); } catch { toast("Write the code down."); } } }, "Copy the code");
    const d = sheet("Your recovery code", h("p", {}, "Forgot your password one day? This code lets you choose a new one. It is shown only now, so save it in your password manager or write it down."), h("p", { class: "code" }, code), copy_, h("button", { onclick: () => d.close() }, "I've saved it"));
    d.addEventListener("close", done);
  });
}
function resetScreen() {
  const given = new URLSearchParams(location.search).get("reset") ?? ""; if (given) history.replaceState(history.state, "", location.pathname); // a used link must not stay in the address
  const code = h("input", { required: true, autocapitalize: "characters", autocomplete: "off", value: given }), pass = h("input", { type: "password", required: true, minlength: 10, maxlength: 72, autocomplete: "new-password" }), go = h("button", {}, "Save the new password");
  show("gate", loginScreen, h("h1", {}, "Choose a new password"), h("p", { class: "lead" }, "Use your recovery code, or the link Esergo sent you."),
    h("form", { class: "stack", onsubmit(e) {
      e.preventDefault();
      busy(go, "Saving", async () => {
        const r = await members("reset", { code: code.value, password: pass.value }); await keepCode(r.recovery);
        const s = r.email ? await db.auth.signInWithPassword({ email: r.email, password: pass.value }) : { error: true }; if (s.error) { loginScreen(); return toast("Your password is changed. Sign in with it."); }
        user = s.data.user; await enter(); toast("Your password is changed. Other phones are signed out.");
      });
    } }, h("label", { class: "field" }, "Recovery code", code), h("label", { class: "field" }, "New password, at least 10 characters", pass), go),
    h("p", { class: "soft small" }, "Lost the code too? Ask the person who invited you for a new link."), h("button", { class: "text", onclick: loginScreen }, "Back to sign in"));
}
function joinScreen() {
  const code = h("input", { required: true, autocapitalize: "characters", autocomplete: "off", value: new URLSearchParams(location.search).get("invite") ?? "" }), name = h("input", { required: true, minlength: 3, maxlength: 30, autocomplete: "nickname" });
  const email = h("input", { type: "email", required: true, autocomplete: "username" }), pass = h("input", { type: "password", required: true, minlength: 10, maxlength: 72, autocomplete: "new-password" });
  const adult = h("input", { type: "checkbox", required: true }), agree = h("input", { type: "checkbox", required: true }), go = h("button", {}, "Join Esergo");
  show("gate", loginScreen, h("h1", {}, "Join Esergo"), h("p", { class: "lead" }, "Esergo is being tested by a small group of collectors."),
    h("form", { class: "stack", onsubmit(e) {
      e.preventDefault();
      busy(go, "Joining", async () => {
        const made = await members("join", { code: code.value, name: name.value, email: email.value, password: pass.value, adult: adult.checked, agree: agree.checked });
        await keepCode(made.recovery);
        history.replaceState(history.state, "", location.pathname);
        const s = await db.auth.signInWithPassword({ email: email.value.trim(), password: pass.value }); if (s.error) { loginScreen(); throw new Error("Your account is ready. Sign in now."); }
        user = s.data.user; await enter();
      });
    } }, h("label", { class: "field" }, "Invitation code", code), h("label", { class: "field" }, "Your name in the market", name), h("label", { class: "field" }, "Email", email), h("label", { class: "field" }, "Password, at least 10 characters", pass),
      h("p", { class: "soft small" }, "After this you get a recovery code, in case you ever forget your password."),
      h("label", { class: "check" }, adult, h("span", {}, "I am 18 or older.")), h("label", { class: "check" }, agree, h("span", {}, "I have read the ", h("a", { href: "privacy.html", target: "_blank" }, "privacy page and market rules"), ", and agree to the rules.")), go), h("button", { class: "text", onclick: loginScreen }, "I already have an account"), askPlace());
}

async function load() {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("coins").select("*").is("sold_at", null).order("created_at").order("id").range(from, from + 999);
    if (error) { toast("Your coins couldn't be loaded: " + error.message); break; }
    all.push(...data);
    if (data.length < 1000) break;
  }
  coins = all;
  await loadRecords();
  await signPhotos(coins);
}
async function loadRecords() {
  const { data: gs } = await db.from("grades").select("id,no,coin_id,coin_key,grade,status,problems").neq("status", "draft").order("created_at"); if (gs) records = new Map(gs.map((g) => [g.coin_id, g])); // the newest one wins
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
  const sum = h("p", { class: "worth" }, euro(total(coins))), line = h("p", { class: "soft" }), part = h("p", { class: "part" });
  const search = h("input", { type: "search", placeholder: "Search country, coin, year or metal", "aria-label": "Search", value: view.q, oninput(e) { view.q = e.target.value; draw(); } });
  const open = (c) => { scrollY = window.scrollY; coinScreen(c); };

  const slot = (c, withYear) => h("button", { class: "slot", onclick: () => open(c) }, h("span", { class: "pile" }, disc(urls[c.front_path]), c.quantity > 1 && h("b", { "aria-label": plural(c.quantity, "piece") }, `\u00d7${c.quantity}`)),
    h("span", { class: "t" }, c.title || c.denomination || "Unnamed coin"), withYear && h("span", { class: "soft" }, c.year ?? "No year"),
    h("span", { class: "v" }, euro(c.value_eur)), h("span", { class: "soft" }, c.grade?.toUpperCase()));

  function draw() {
    chips.replaceChildren(...["", ...names].map((n) => h("button", { "aria-pressed": String(view.currency === n), onclick() { view.currency = n; draw(); } }, n || "All")));
    sorts.replaceChildren(...[["year", "By year"], ["low", "Lowest value"], ["high", "Highest value"]].map(([k, t]) => h("button", { "aria-pressed": String(view.sort === k), onclick() { view.sort = k; draw(); } }, t)));
    const shown = filterCoins(coins, view), pieces = shown.reduce((s, c) => s + c.quantity, 0), blank = shown.filter((c) => c.value_eur == null).length;
    const cut = shown.length !== coins.length; part.hidden = !cut; part.textContent = `This selection: ${euro(total(shown))}, ${plural(pieces, "coin")}`;
    line.textContent = `${plural(coins.reduce((s, c) => s + c.quantity, 0), "coin")}, ${plural(coins.length, "kind")}` + (blank && !cut ? `, ${blank} without a price` : "");
    if (!shown.length) return list.replaceChildren(h("p", { class: "soft" }, "No coins match. Change the search or the currency."));
    if (view.sort !== "year") return list.replaceChildren(h("div", { class: "tray" }, shown.map((c) => slot(c, true))));
    const years = new Map();
    for (const c of shown) { const y = c.year ?? "No year"; if (!years.has(y)) years.set(y, []); years.get(y).push(c); }
    list.replaceChildren(...[...years].map(([y, cs]) => h("section", {}, h("h2", { class: "year" }, y), h("div", { class: "tray" }, cs.map((c) => slot(c))))));
  }

  const top = h("header", { class: "bar" }, h("span", { class: "mark" }, "Esergo"), h("button", { class: "text", onclick: menu }, "Menu"));
  const dock = h("nav", { class: "dock three" }, h("button", { class: "plain", onclick: discoverScreen }, "Discover"), h("button", { class: "plain", onclick: () => trade.home() }, me?.todo ? `Market (${me.todo})` : "Market"), h("button", { onclick: () => scanScreen() }, "Scan"));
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
  show("home", null, top,
    h("section", { class: "hero" }, hero.el, h("button", { class: "text star", onclick: () => open(star) }, [star.title, star.year].filter(Boolean).join(", "))),
    h("section", { class: "sum" }, h("h1", {}, "Total value of your collection"), sum, line),
    h("div", { class: "tools" }, search, names.length > 1 && chips, sorts), part, list, dock);
  draw(); newWins();
  if (keepScroll) window.scrollTo(0, scrollY);
}
function menu() {
  const pc = h("p", { class: "soft small" }, "Checking");
  reader.pcOnline().then((on) => (pc.textContent = on ? "On. Your PC reads the coins." : "Off. Coins are read online."));
  const word = () => store.get("sound") === "0" ? "Off" : "On", quietly = h("button", { class: "small-btn plain", onclick() { store.set("sound", word() === "On" ? "0" : "1"); quietly.textContent = word(); chime(1); } }, word());
  const boss = me?.role === "owner", trust = h("input", { type: "checkbox", onchange: (e) => busy(nameIt, "Saving", () => profile(me.name, e.target.checked)) }); trust.checked = !!me?.trader;
  const profile = async (n, t) => { const { error } = await db.rpc("set_profile", { p_name: n, p_trader: t }); if (error) { trust.checked = !!me.trader; throw new Error(error.message); } Object.assign(me, { name: n.trim(), trader: t }); who.textContent = me.name; };
  const who = h("p", { class: "soft small" }, me?.name), nameIt = h("button", { class: "small-btn plain", onclick() { const n = h("input", { required: true, minlength: 3, maxlength: 30, value: me.name }), go = h("button", {}, "Save"), s = sheet("Your name in the market", h("form", { class: "stack", onsubmit(e) { e.preventDefault(); busy(go, "Saving", async () => { await profile(n.value, me.trader); s.close(); }); } }, n, go)); } }, "Change");
  const gone = async () => { if (!await ask("Delete your account, your coins and all photos? This can't be undone.", "Delete everything", "Keep it")) return; try { await members("delete"); } catch (e) { return toast(e.message); } d.close(); await db.auth.signOut({ scope: "local" }); loginScreen(); toast("Your account is deleted."); };
  const d = sheet("Menu", h("div", { class: "ask" }, h("div", { class: "grow" }, h("h3", {}, "Your name in the market"), who), nameIt), h("label", { class: "check" }, trust, h("span", {}, "I sell coins as a business")),
    boss ? h("div", { class: "two" }, h("button", { class: "plain", onclick: inviteSheet }, "Invite testers"), h("button", { class: "plain", onclick: reportSheet }, "Reports")) : h("p", { class: "soft" }, `${me?.scans ?? 0} of ${me?.scan_limit ?? 0} scans used this month.`),
    boss && h("div", { class: "ask" }, h("div", {}, h("h3", {}, "PC scanner"), pc)), permissions(), h("div", { class: "ask" }, h("h3", { class: "grow" }, "Sounds"), quietly), installButton(),
    coins.length > 0 && h("button", { class: "plain", onclick: exportCsv }, "Download the list as CSV"),
    h("a", { href: "privacy.html", target: "_blank" }, "Privacy and market rules"),
    h("a", { href: "grading.html", target: "_blank" }, "How we grade"),
    h("button", { class: "plain", onclick: (e) => busy(e.target, "Making a code", async () => { const r = await members("recovery"); await keepCode(r.code); }) }, "New recovery code"),
    h("button", { class: "plain", onclick() { d.close(); db.auth.signOut(); } }, "Sign out"), !boss && h("button", { class: "text danger", onclick: gone }, "Delete my account"));
}
/** Invitation links, for the owner only. The database checks that too. */
async function inviteSheet() {
  const box = h("div", { class: "stack" }), link = (c) => `${HOME}?invite=${c}`;
  const reads = h("p", { class: "soft small" }), make = h("button", { onclick() { busy(make, "Making a link", async () => { const { error } = await db.rpc("make_invite"); if (error) throw new Error(error.message); await draw(); }); } }, "Make an invitation link");
  const send = async (url, title) => { try { navigator.share ? await navigator.share({ title, url }) : (await navigator.clipboard.writeText(url), toast("Link copied.")); } catch { /* closed */ } };
  async function draw() {
    const { data, error } = await db.rpc("list_invites"); if (error) return box.replaceChildren(h("p", { class: "warn" }, error.message));
    box.replaceChildren(h("p", { class: "soft" }, `${data.length} of 20 places used or invited. Each link works once.`), ...data.map((i) => h("div", { class: "ask" }, h("div", { class: "grow" }, h("h3", {}, i.name ?? i.code), h("p", { class: "soft small" }, i.name ? "Joined" : "Not used yet")), i.name ? h("button", { class: "small-btn plain", onclick: (e) => busy(e.target, "Making", async () => { const r = await members("link", { name: i.name }); await send(`${HOME}?reset=${r.code}`, `New Esergo password for ${i.name}`); toast(`This link works once, for one day. Send it only to ${i.name}.`); }) }, "Reset password") : h("button", { class: "small-btn plain", onclick: () => send(link(i.code), "Test Esergo") }, "Share"))));
  }
  sheet("Invite testers", box, reads, make); draw();
  scan("readers", {}).then((r) => (reads.textContent = r.members ? "Testers' coins are read automatically." : "Testers photograph a coin and say what it is, because no reader is connected for them yet.")).catch(() => {});
}
async function reportSheet() {
  const box = h("div", {}); sheet("Reported coins", box); draw();
  async function draw() {
    const { data, error } = await db.rpc("admin_reports"); if (error) return box.replaceChildren(h("p", { class: "warn" }, error.message));
    const act = (r, to, label, cls = "plain") => { const b = h("button", { class: "small-btn " + cls, onclick: () => busy(b, "Saving", async () => { const { error } = await db.rpc("admin_act", { p_report: r.id, p_do: to }); if (error) throw new Error(error.message); await draw(); }) }, label); return b; };
    box.replaceChildren(...(data.length ? data.map((r) => h("div", { class: "ask" }, h("div", { class: "grow tight" }, h("h3", {}, `${r.coin}, sold by ${r.seller}`), h("p", {}, r.reason), h("div", { class: "row wrap" }, act(r, "dismiss", "Nothing wrong"), act(r, "hide", "Remove the coin"), act(r, "block", "Block the seller", "plain danger"))))) : [h("p", { class: "soft" }, "No open reports.")]));
  }
}
/** A coin bought in the market joins the collection. */
async function adopt(l, eur, url) {
  const c = { id: crypto.randomUUID(), title: l.coin.name, country: l.coin.country, denomination: l.coin.denomination, year: l.coin.year, metal: l.coin.metal, numista_type_id: l.coin.numista_type_id, grade: l.grade, quantity: 1, prices: {}, details: {}, value_eur: eur, value_low: eur, value_high: eur, value_source: "market" };
  const have = !l.grade_id && twin(c); if (have) { await addTo(have); return null; }
  const paths = { front_path: `${user.id}/${c.id}-front.jpg`, back_path: `${user.id}/${c.id}-back.jpg` };
  for (const s of ["front_path", "back_path"]) { const r = await fetch(url(l[s])); if (!r.ok) throw new Error("the photo couldn't be read."); const { error } = await db.storage.from("coins").upload(paths[s], new Blob([await r.arrayBuffer()], { type: "image/jpeg" }), { contentType: "image/jpeg", upsert: true }); if (error) throw error; }
  const { data, error } = await db.from("coins").insert({ id: c.id, ...row(c), ...paths }).select().single(); if (error) throw error;
  coins.push(data); await signPhotos([data]); revalue(); return data;
}
const gradeOf = (c) => { const g = records.get(c.id); return g && g.coin_key === c.coin_key ? g : null; };
const grade = grading({ h, show, ask, busy, toast, plural, db: () => db, url: (p) => urls[p], reload: () => load(), home: () => homeScreen(true) });
const trade = makeMarket({ grade, gradeOf, reload: () => load(), h, show, sheet, ask, busy, toast, disc, plural, stage, picture, ours, scan, menu, adopt, refreshMe, db: () => db, user: () => user, me: () => me, coins: () => coins, url: (p) => urls[p], home: async () => { await load(); homeScreen(true); } });
function exportCsv() {
  const url = URL.createObjectURL(new Blob([toCsv(filterCoins(coins, view))], { type: "text/csv" }));
  h("a", { href: url, download: "esergo-coins.csv" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ---------- the valuation agent's records ----------
let values = null, valuing = null;
async function loadValues(fresh = false) {
  if (values && !fresh) return values;
  const all = [];
  for (let from = 0; ; from += 1000) { const { data, error } = await db.from("coin_values").select("coin_id,day,kind,eur").order("id").range(from, from + 999); if (error) throw new Error("The recorded values couldn't be loaded: " + error.message); all.push(...data); if (data.length < 1000) break; }
  return (values = all);
}
/** Tells the agent there is something new. It also runs by itself every night. */
function revalue() { clearTimeout(valuing); valuing = setTimeout(() => db?.functions.invoke("valuer", { body: {} }).then(() => loadValues(true)).catch(() => {}), 1500); }
const cash = (n, short) => n >= 1000 && short ? `€${+(n / 1000).toFixed(1)}k` : n >= 100 ? `€${Math.round(n)}` : short && Number.isInteger(n) ? `€${n}` : `€${n.toFixed(2)}`;
const pct = (g) => `${(Math.abs(g) * 100).toFixed(1)}% a year`;

// ---------- moments ----------
let audio;
function chime(level = 1) { // a coin ringing: a few high notes that don't quite fit together
  if (store.get("sound") === "0") return;
  try {
    audio ??= new AudioContext(); audio.resume(); const t = audio.currentTime, out = audio.createGain(); out.gain.value = .16; out.connect(audio.destination);
    const strike = (at, f) => [1, 2.32, 4.25, 6.63].forEach((k, i) => { const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = f * k; g.gain.setValueAtTime(0, t + at); g.gain.linearRampToValueAtTime(.5 / (i + 1), t + at + .004); g.gain.exponentialRampToValueAtTime(.0001, t + at + 1.7 / (i + 1)); o.connect(g).connect(out); o.start(t + at); o.stop(t + at + 1.8); });
    [1100, 1320, 1650, 2200].slice(0, level + 1).forEach((f, i) => strike(i * .13, f));
  } catch { /* no sound on this device */ }
}
/** A rare coin gets the stage to itself for a moment. Only the best one of a round, and only once. */
async function moment(list) {
  const top = list.map((c) => ({ c, r: rarity(c) })).filter((x) => x.r?.rank >= 2 && !x.c.shown && !doubt(x.c)).sort((a, b) => b.r.rank - a.r.rank || (b.c.value_eur ?? 0) - (a.c.value_eur ?? 0))[0];
  if (!top) return; top.c.shown = true;
  await new Promise((done) => {
    const { c, r } = top, coin = coin3d({ front: c.front, back: c.back, spin: true, label: c.title });
    const d = h("dialog", { class: "moment rank" + r.rank, "aria-label": r.name }, h("div", { class: "rays", "aria-hidden": "true" }), coin.el, h("h1", {}, r.name), h("p", { class: "lead" }, [c.title, c.year].filter(Boolean).join(", ")), h("p", { class: "worth" }, euro(c.value_eur)), h("p", { class: "soft" }, r.why), h("button", { onclick: () => d.close() }, "Continue"));
    d.addEventListener("close", () => { coin.stop(); d.remove(); done(); }); document.body.append(d); d.showModal(); chime(r.rank); buzz([30, 60, 30, 60, 90]); setTimeout(() => coin.spin(false), 2600);
  });
}
const medal = (a) => h("div", { class: "medal" + (a.done ? " won" : "") }, h("span", { class: "seal", "aria-hidden": "true" }), h("div", { class: "grow" }, h("h3", {}, a.name), h("p", { class: "soft small" }, a.what), !a.done && a.goal > 1 && h("div", { class: "row" }, h("progress", { max: a.goal, value: a.have, "aria-label": `${a.name}: progress` }), h("span", { class: "small soft num" }, a.money ? `€${a.have} of €${a.goal}` : `${a.have} of ${a.goal}`))), a.done && h("span", { class: "ok small" }, "Earned"));
function newWins() {
  let seen = []; try { seen = JSON.parse(store.get("wins") || "[]"); } catch { /* start over */ }
  const won = achievements(coins).filter((a) => a.done), fresh = won.filter((a) => !seen.includes(a.id)); if (!fresh.length) return;
  store.set("wins", JSON.stringify([...new Set([...seen, ...won.map((a) => a.id)])]));
  setTimeout(() => { if (document.body.dataset.scene !== "home" || document.querySelector("dialog")) return; chime(2); buzz([20, 50, 40]); sheet(fresh.length === 1 ? "Achievement earned" : `${fresh.length} achievements earned`, h("div", {}, fresh.map(medal))); }, 900);
}

// ---------- discover ----------
let atlas = "world";
function discoverScreen() {
  const graph = h("div", { class: "stack" }, h("p", { class: "soft" }, "Loading the recorded values")), lit = byCountry(coins); let mean = false;
  const pick = h("div", { class: "seg", role: "group", "aria-label": "What to show" });
  function draw(rows) {
    pick.replaceChildren(...[[false, "Whole collection"], [true, "Average coin"]].map(([k, t]) => h("button", { "aria-pressed": String(mean === k), onclick() { mean = k; draw(rows); } }, t)));
    const d = timeline(coins, rows, { mean });
    if (!d) return graph.replaceChildren(h("p", {}, "Save a coin with a price and its value appears here."));
    const f = d.future.at(-1);
    graph.replaceChildren(pick, h("p", {}, "In ten years: ", h("b", { class: "v" }, `${euro(f.lo)} to ${euro(f.hi)}`)), valueChart(h, d, cash),
      h("p", { class: "soft small" }, `Face value in the year each coin came out is known for ${d.known} of ${d.of}. Between then and now no free source keeps prices, so that part is estimated. An agent records each coin every night. Values move with real sales in the market and with gold and silver; until a coin has three sales, its value is an estimate. This is not financial advice.`));
  }
  if (coins.length) loadValues().then((rows) => { if (rows.length || !coins.length) return rows; revalue(); return rows; }).then(draw).catch((e) => graph.replaceChildren(h("p", { class: "warn" }, e.message)));
  else graph.replaceChildren(h("p", {}, "Save a coin with a price and its value appears here."));

  const NS = "http://www.w3.org/2000/svg", map = document.createElementNS(NS, "svg"), zoom = h("div", { class: "seg", role: "group", "aria-label": "Part of the world" });
  map.setAttribute("class", "map"); map.setAttribute("role", "img"); map.setAttribute("aria-label", `World map. ${plural(lit.size, "country", "countries")} lit up.`);
  const add = (tag, a, name) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); if (lit.has(name)) { e.setAttribute("class", "lit"); e.addEventListener("click", () => land(name)); } map.append(e); };
  for (const [n, d] of LAND) add("path", { d }, n); for (const [n, cx, cy] of DOTS) add("circle", { cx, cy, r: lit.has(n) ? 2.6 : 1.2 }, n);
  const frame = () => { map.setAttribute("viewBox", atlas === "world" ? `0 0 ${SIZE.join(" ")}` : "452 52 168 104"); zoom.replaceChildren(...[["world", "World"], ["europe", "Europe"]].map(([k, t]) => h("button", { "aria-pressed": String(atlas === k), onclick() { atlas = k; frame(); } }, t))); }; frame();
  const land = (name) => { const d = sheet(name, h("div", { class: "tray" }, lit.get(name).map((c) => h("button", { class: "slot", onclick() { d.close(); coinScreen(c, { from: discoverScreen }); } }, disc(urls[c.front_path]), h("span", { class: "t" }, c.title), h("span", { class: "soft" }, c.year ?? "No year"), h("span", { class: "v" }, euro(c.value_eur)))))); };
  const all = achievements(coins), won = all.filter((a) => a.done), next = all.filter((a) => !a.done).sort((a, b) => b.have / b.goal - a.have / a.goal);
  show("discover", () => homeScreen(true), h("header", { class: "bar" }, h("button", { class: "text", onclick: () => homeScreen(true) }, "Collection"), h("button", { class: "text", onclick: menu }, "Menu")),
    h("h1", {}, "Discover"),
    h("section", { class: "stack" }, h("h2", {}, "Value over time"), graph),
    h("section", { class: "stack" }, h("h2", {}, plural(lit.size, "country lit up", "countries lit up")), map, zoom,
      lit.size ? h("div", { class: "lands" }, [...lit].sort((a, b) => b[1].length - a[1].length).map(([n, l]) => h("button", { onclick: () => land(n) }, `${n}, ${l.reduce((s, c) => s + c.quantity, 0)}`))) : h("p", { class: "soft" }, "Every coin you scan lights up the country it came from.")),
    h("section", { class: "stack" }, h("h2", {}, `Achievements, ${won.length} of ${all.length}`), h("div", {}, [...won.reverse(), ...next].map(medal))),
    h("nav", { class: "dock" }, h("button", { onclick: () => scanScreen() }, "Scan coins")));
}

// ---------- scanning ----------
/** Coins of this round: read in the background while the next ones are being shown to the camera. */
class Round {
  items = []; busy = 0; onchange = () => {};
  add(front, back) { this.items.push({ pair: { front, back }, state: "wait", tries: 0 }); this.pump(); }
  drop(i) { this.items = this.items.filter((x) => x !== i); this.onchange(); }
  get open() { return this.items.filter((i) => i.state === "wait" || i.state === "read").length; }
  pump() {
    this.onchange();
    const next = this.items.filter((i) => i.state === "wait").slice(0, 5);
    if (!next.length || this.busy >= 2) return;
    this.busy++; next.forEach((i) => { i.state = "read"; i.tries++; }); this.onchange();
    const of = new Map(next.map((i) => [i.pair, i]));
    reader.read(next.map((i) => i.pair), { status() {}, done: (p, c) => { const i = of.get(p); i.coin = draft(c, p.front, p.back); i.state = "ok"; this.onchange(i); } })
      .catch((e) => ({ error: e.message, stop: true })).then(({ error, code }) => {
        for (const i of next) if (i.state === "read") { i.error = error || "Not read."; i.state = i.tries < 2 && !["rate_limited", "pc_off", "auth", "setup", "limit"].includes(code) ? "wait" : "bad"; }
        this.busy--; this.pump();
      });
    if (this.busy < 2) this.pump();
  }
  settled() { return new Promise((ok) => { const was = this.onchange, look = () => { was(); if (!this.open) { this.onchange = () => {}; ok(); } }; this.onchange = look; look(); }); }
}
let mode = "one", auto = store.get("auto") !== "0";
const toCanvas = (b) => { const c = document.createElement("canvas"); c.width = b.width; c.height = b.height; c.getContext("2d").drawImage(b, 0, 0); b.close(); return c; };

function scanScreen() {
  const cam = new Camera(), round = new Round(), agent = new Worker(new URL("./scan-worker.js", import.meta.url), { type: "module" });
  let side = "front", fronts = null, torch = false, idle = true, alive = true, news = "", newsAt = 0;
  const say = h("p", { class: "say", "aria-live": "polite" }), problem = h("div", { class: "problem", hidden: true }), strip = h("div", { class: "strip" });
  const NS = "http://www.w3.org/2000/svg", ring = document.createElementNS(NS, "svg"); ring.setAttribute("viewBox", "0 0 100 100"); ring.setAttribute("class", "halo");
  ring.innerHTML = '<circle cx="50" cy="50" r="48"/><circle class="arc" cx="50" cy="50" r="48" pathLength="1"/>'; const arc = ring.lastChild;
  const dots = h("div", { class: "dots" });
  const shutter = h("button", { class: "shutter", "aria-label": "Take it now", onclick() { cam.live ? agent.postMessage({ type: "force" }) : toast("The camera isn't ready. Allow it, or pick a photo from your gallery."); } });
  const modes = h("div", { class: "seg", role: "group", "aria-label": "How many coins" }), extras = h("div", { class: "row between extras" });
  const review = h("button", { class: "review", hidden: true, onclick: finish });
  const lamp = h("button", { class: "glass", hidden: true, onclick() { torch = !torch; cam.light(torch); lamp.setAttribute("aria-pressed", String(torch)); } }, "Light");
  const hands = h("button", { class: "glass", onclick() { auto = !auto; store.set("auto", auto ? "1" : "0"); agent.postMessage({ type: "auto", auto }); draw(); } });
  const words = (phase) => mode === "one"
    ? phase === "back" ? "Got it. Turn the coin over" : phase === "next" ? "Done. Show the next coin" : round.items.length ? "Show the next coin" : "Show a coin. You can keep moving"
    : side === "front" ? "Lay the coins apart, fronts up, all in view" : "Now turn every coin over in its place";
  function tell(text) { if (say.textContent !== text) say.textContent = text; }
  function draw() {
    hands.textContent = auto ? "Auto on" : "Auto off"; hands.setAttribute("aria-pressed", String(auto));
    modes.replaceChildren(...[["one", "One by one"], ["many", "All at once"]].map(([k, t]) => h("button", { "aria-pressed": String(mode === k), onclick() { if (mode === k) return; mode = k; reset(); } }, t)));
    extras.replaceChildren(picker("Gallery", "image/*", still, "btn glass"), mode === "many" ? picker("Film instead", "video/*", film, "btn glass", true) : fronts ? h("button", { class: "glass", onclick: reset }, "Redo the front") : "");
    list();
  }
  function list() {
    strip.replaceChildren(...round.items.map((i) => h("button", { class: "bead " + i.state, "aria-label": i.coin ? `${i.coin.title}. Remove?` : i.state === "bad" ? "Not read. Remove?" : "Being read", async onclick() { if (await ask(i.coin ? `Remove ${i.coin.title}?` : "Remove this coin?", "Remove", "Keep it")) round.drop(i); } }, i.dot ??= shrink(i.pair.front, 120))), fronts && mode === "one" ? h("span", { class: "bead half" }, shrink(fronts, 120)) : "");
    strip.scrollLeft = 1e5;
    review.hidden = !round.items.length; review.textContent = `Review ${round.items.length}`;
  }
  round.onchange = (i) => { if (i?.coin) { news = i.coin.manual ? "Both sides are in" : `${i.coin.title || "Coin"}${i.coin.year ? ", " + i.coin.year : ""}: ${euro(i.coin.value_eur)}`; newsAt = Date.now(); tell(news); } list(); };
  function reset() { side = "front"; fronts = null; agent.postMessage({ type: "reset", mode, auto }); cam.zoom(mode === "one" ? 1.6 : 1); ring.style.opacity = 0; dots.replaceChildren(); tell(words("front")); draw(); }
  const place = (x, y, r, el) => { // from picture position to screen position: the view crops the picture to fill
    const v = cam.video, W = view_.clientWidth, H = view_.clientHeight, s = Math.max(W / v.videoWidth, H / v.videoHeight), d = r * v.videoWidth * s * 2.06;
    el.style.width = el.style.height = d + "px"; el.style.transform = `translate(${x * v.videoWidth * s - (v.videoWidth * s - W) / 2 - d / 2}px, ${y * v.videoHeight * s - (v.videoHeight * s - H) / 2 - d / 2}px)`;
  };
  agent.onmessage = ({ data: m }) => {
    if (!alive) return;
    if (m.type === "ready") { idle = true; return; }
    if (m.type === "see") {
      if (m.coins) { while (dots.children.length < m.coins.length) dots.append(h("i")); while (dots.children.length > m.coins.length) dots.lastChild.remove(); m.coins.forEach(([y0, x0, y1, x1], i) => cam.live && place((x0 + x1) / 2000, (y0 + y1) / 2000, (x1 - x0) / 2000, dots.children[i])); tell(words() + (m.coins.length ? `. ${plural(m.coins.length, "coin")} seen` : "")); return; }
      ring.style.opacity = m.coin && cam.live ? 1 : 0; ring.classList.toggle("done", m.phase === "next");
      if (m.coin && cam.live) place(m.coin.x, m.coin.y, m.coin.r, ring);
      arc.style.strokeDasharray = `${m.done} 1`;
      if (Date.now() - newsAt > 1800) tell(words(m.phase));
    }
    if (m.type === "side") { fronts = toCanvas(m.pic); side = "back"; buzz(35); pulse(); newsAt = 0; draw(); }
    if (m.type === "coin") { fronts = null; side = "front"; buzz([25, 50, 25]); pulse(); newsAt = 0; round.add(toCanvas(m.front), toCanvas(m.back)); draw(); }
    if (m.type === "tray") { buzz([25, 50, 25]); findMany({ front: toCanvas(m.front), back: toCanvas(m.back) }); }
  };
  agent.onerror = () => toast("The scanning agent couldn't start. Close Esergo and open it again.");
  const pulse = () => { if (!calm.matches) view_.animate([{ filter: "brightness(1.9)" }, { filter: "none" }], { duration: 240 }); };
  async function pump() { // hands the agent a new frame the moment it has finished the last one
    if (!alive) return;
    if (idle && cam.live && !document.hidden && !document.querySelector("dialog")) {
      idle = false;
      try { const image = await cam.grab(); agent.postMessage({ type: "frame", image, now: performance.now() }, [image]); } catch { idle = true; }
    }
    "requestVideoFrameCallback" in cam.video && cam.live && !document.hidden ? cam.video.requestVideoFrameCallback(pump) : setTimeout(pump, 120);
  }
  async function still(file) { try { const image = await createImageBitmap(await photoToCanvas(file)); agent.postMessage({ type: "frame", image, now: performance.now(), still: true }, [image]); } catch (e) { toast(e.message); } }
  async function film(file) {
    try {
      const frames = await videoToFrames(file, (p) => { newsAt = Date.now(); tell(`Finding the sharpest moment, ${Math.round(p * 100)}%`); });
      const use = async (f) => { const image = await createImageBitmap(f); agent.postMessage({ type: "frame", image, now: performance.now(), still: true }, [image]); };
      if (frames.length < 2) return use(frames[0]);
      const d = sheet("Pick the sharpest picture that shows every coin", h("div", { class: "frames" }, frames.map((f, i) => h("button", { "aria-label": `Picture ${i + 1}`, onclick() { d.close(); use(f); } }, shrink(f, 480)))));
    } catch (e) { toast(e.message); }
  }
  async function open() {
    problem.hidden = true; view_.classList.remove("off"); say.hidden = false;
    try { await cam.open(); if (!cam.stream) return; lamp.hidden = !cam.torch; cam.zoom(mode === "one" ? 1.6 : 1); }
    catch (e) {
      problem.replaceChildren(h("h2", {}, "The camera is off"), h("p", {}, e.message), h("button", { onclick: open }, "Allow the camera"), h("p", { class: "small" }, "You can also pick photos from your gallery."));
      problem.hidden = false; view_.classList.add("off"); say.hidden = true;
    }
  }
  async function finish() {
    const items = round.items;
    if (round.open) { const s = readingScreen(items.map((i) => i.pair)); s.status(`Finishing the last ${plural(round.open, "coin")}`, items.length - round.open); await round.settled(); if (!s.here()) return; }
    const good = round.items.filter((i) => i.coin).map((i) => i.coin), bad = round.items.filter((i) => !i.coin);
    await moment(good); if (!alive && !app.querySelector(".reading")) return;
    if (good.length === 1 && !bad.length) return coinScreen(good[0], { fresh: true });
    resultsScreen(good, bad.map((i) => i.pair), bad[0]?.error ?? "");
  }
  const leave = async () => { if (!round.items.length || await ask(`Leave without saving ${plural(round.items.length, "coin")}?`, "Leave", "Keep scanning")) homeScreen(true); };
  const wake = () => { if (!document.hidden && !cam.live) open(); };
  document.addEventListener("visibilitychange", wake);
  let lock; navigator.wakeLock?.request("screen").then((l) => (lock = l), () => {});
  const view_ = h("div", { class: "view" }, cam.video, dots, ring);
  onLeave(() => { alive = false; agent.terminate(); document.removeEventListener("visibilitychange", wake); cam.close(); lock?.release().catch(() => {}); });
  show("scan", leave, view_, h("header", { class: "bar" }, h("button", { class: "glass", onclick: leave }, "Close"), h("span", { class: "grow" }), hands, lamp),
    say, problem, h("div", { class: "deck" }, strip, extras, h("div", { class: "row between" }, h("span", { class: "balance" }), shutter, h("span", { class: "balance end" }, review)), modes));
  reset(); open(); pump();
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
  buzz([20, 60, 40]); await moment(done); resultsScreen(done.sort((a, b) => a.at - b.at), failed, error);
}

// ---------- results ----------
function draft(c, front, back) {
  const d = { ...c, quantity: 1, notes: "", front, back };
  return Object.assign(d, priceFor(d.prices, d.grade, d.details?.face_eur));
}
/** Coins saved before January 2027 still hold catalogue prices; everything newer holds its own estimate. */
const origin = (c) => "obverse" in (c.details ?? {}) ? "numista" : "estimate";
const catalogueNow = (c) => c.live ? priceFor(c.live.prices, c.grade).value_eur : null;
const unnamed = (c) => c.manual && !c.denomination && !c.title;
const doubt = (c) => c.warning || (unnamed(c) && "Say what this coin is before you save it.") || (c.same_coin === false && "These two sides may be different coins.") || (c.confidence < .7 && "Not sure about this one. Check it.") || (!c.year && "The year couldn't be read.");
/** Adds a scanned coin that is already in the collection to its count. */
async function addTo(old, n = 1) {
  const { data, error } = await db.from("coins").update({ quantity: Math.min(9999, old.quantity + n) }).eq("id", old.id).select().single();
  if (error) throw new Error("The count couldn't be changed: " + error.message);
  Object.assign(old, data); revalue();
}
const counter = (c, changed) => { // - 3 +
  const out = h("output", {}, c.quantity), set = (d) => { c.quantity = Math.min(9999, Math.max(1, (Number(c.quantity) || 1) + d)); out.textContent = c.quantity; buzz(8); changed?.(); };
  return h("div", { class: "count", role: "group", "aria-label": "How many you have" }, h("button", { type: "button", "aria-label": "One less", onclick: () => set(-1) }, "\u2212"), out, h("button", { type: "button", "aria-label": "One more", onclick: () => set(1) }, "+"));
};
const twin = (c) => c.numista_type_id && coins.find((x) => x.numista_type_id === c.numista_type_id && x.year === c.year && (x.mint_mark || "") === (c.mint_mark || ""));
const range = (c) => c.value_source === "numista" && c.value_low !== c.value_high ? `${euro(c.value_low)} to ${euro(c.value_high)}, depending on condition` : c.value_source === "face" ? "Face value" : c.value_source === "manual" ? "Your own value" : c.value_source === "estimate" ? `Rough AI estimate${c.value_low !== c.value_high ? `, ${euro(c.value_low)} to ${euro(c.value_high)}` : ""}` : c.value_source === "metal" ? "Worth of its metal today" : c.value_source === "market" ? "From real sales in Esergo" : "";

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
        h("p", { class: "v" }, euro(c.value_eur)), h("p", { class: "soft small" }, range(c)), catalogueNow(c) != null && h("p", { class: "small" }, `Numista catalogue today: ${euro(catalogueNow(c))}`), c.grade && h("p", { class: "small" }, `${GRADE_NAMES[c.grade]} (${c.grade.toUpperCase()}). ${c.grade_notes || ""}`),
        doubt(c) && h("p", { class: "warn small" }, doubt(c)), twin(c) && h("p", { class: "small" }, `You already have ${twin(c).quantity}. Saving adds to that count.`), counter(c),
        h("div", { class: "row" }, h("button", { class: "text", onclick: () => coinScreen(c, { done: () => resultsScreen(list, failed, error) }) }, "Look closer"),
          h("button", { class: "text danger", onclick() { list.splice(i, 1); draw(); } }, "Discard"))))));
  }
  const leave = async () => { if (!list.length || await ask(`Leave without saving ${plural(list.length, "coin")}?`, "Leave")) homeScreen(); };
  draw();
  show("results", leave, title,
    failed.length > 0 && h("div", { class: "stack" }, h("p", { class: "warn" }, `${failed.length} not read yet. ${error}`), h("button", { class: "plain", onclick: () => retryFailed(list, failed) }, `Retry ${failed.length}`)),
    box, list.some((c) => c.live) && h("p", { class: "soft small" }, "Catalogue prices are provided by Numista and shown only now. What is saved is the estimate, which real sales replace later."),
    h("nav", { class: "dock" }, h("button", { class: "plain", onclick: leave }, "Cancel"), save));
}
async function retryFailed(list, failed) {
  if (list.length) { try { while (list.length) { await saveNew(list[0]); list.shift(); } toast("The coins already read are saved."); } catch (e) { return toast(e.message); } }
  identifyMany(failed);
}

/** Fills in what follows from what you typed: a name, the currency, and what a euro coin is worth at least. */
function complete(c) {
  if (!c.manual) return;
  const d = (c.denomination || "").trim(), euro_ = /euro/i.test(d), unit = d.replace(/^[\d.,/\s]+/, ""); c.title ||= d;
  if (!c.currency && d) c.currency = euro_ ? "Euro" : unit ? `${unit}${c.country ? ` (${c.country})` : ""}` : "";
  if (euro_) { const n = Number(d.replace(",", ".").match(/^\d+(\.\d+)?/)?.[0] ?? 0) * (/cent/i.test(d) ? .01 : 1); if (n) { c.details = { ...c.details, face_eur: n }; if (c.value_eur == null) Object.assign(c, { value_eur: n, value_low: n, value_high: n, value_source: "face" }); } }
}
const row = (c) => Object.fromEntries(COLUMNS.map((k) => [k, c[k] === "" || c[k] === undefined ? (k === "title" ? "" : k === "quantity" ? 1 : null) : c[k]]));
async function saveNew(c) {
  complete(c); if (unnamed(c)) throw new Error("Say what each coin is first: country, denomination and year.");
  const have = twin(c); if (have) return addTo(have, c.quantity || 1);
  c.id ??= crypto.randomUUID();
  const paths = { front_path: `${user.id}/${c.id}-front.jpg`, back_path: `${user.id}/${c.id}-back.jpg` };
  for (const side of ["front", "back"]) {
    const { error } = await db.storage.from("coins").upload(paths[side + "_path"], await toBlob(shrink(c[side], 900), .82), { contentType: "image/jpeg", upsert: true });
    if (error) throw new Error("The photo couldn't be saved: " + error.message);
  }
  const { data, error } = await db.from("coins").upsert({ id: c.id, ...row(c), ...paths }).select().single();
  if (error) throw new Error("The coin couldn't be saved: " + error.message);
  coins.push(data); await signPhotos([data]); revalue();
}

// ---------- one coin ----------
// saved coin: changes are kept when you leave. fresh: a single scan, not saved yet. done: a coin from a batch, not saved yet.
function coinScreen(coin, { fresh = false, done = null, from = null } = {}) {
  const saved = !fresh && !done;
  let c = structuredClone(Object.fromEntries(Object.entries(coin).filter(([k]) => k !== "front" && k !== "back"))), dirty = false;
  const reprice = () => { if (!["manual", "market", "metal"].includes(c.value_source)) Object.assign(c, priceFor(c.prices, c.grade, c.details?.face_eur, origin(c))); };
  const [hf, hb] = saved ? ours() : [coin.front, coin.back];
  const metal = stage({ front: hf, back: hb });
  if (saved) { metal.el.classList.add("wait"); Promise.all([picture(urls[coin.front_path]), picture(urls[coin.back_path])]).then(([f, b]) => metal.set(f, b)).catch(() => toast("The photos couldn't be loaded.")).finally(() => metal.el.classList.remove("wait")); }
  const field = (k, label, props = {}) => h("label", { class: "field" }, label, h("input", { value: c[k] ?? "", oninput(e) { dirty = true; c[k] = props.type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value; }, ...props }));
  const body = h("div", { class: "stack" }), rank = rarity(coin);
  const tidy = () => { complete(c); c.quantity = Math.min(9999, Math.max(1, Math.round(Number(c.quantity) || 1))); c.year = c.year == null ? null : Math.trunc(c.year); };

  async function relook(type_id) {
    const sent = { country: c.country, denomination: c.denomination, year: c.year, mint_mark: c.mint_mark, metal: c.metal, subject: c.subject, currency: c.currency };
    const { coin: found } = await scan("lookup", { coin: sent, type_id });
    const keep = { grade: c.grade, grade_notes: c.grade_notes, grade_confidence: c.grade_confidence, confidence: c.confidence, year: c.year, year_text: c.year_text, mint_mark: c.mint_mark, same_coin: c.same_coin, is_coin: true, candidates: found.candidates?.length ? found.candidates : c.candidates };
    const { title, prices, details, currency, country, denomination, metal, subject, ...extra } = found; // a look-up adds the catalogue number, and never overwrites your details
    c = { ...c, ...extra, ...keep, warning: found.warning ?? null, confidence: type_id ? 1 : c.confidence };
    complete(c); dirty = true; draw();
    toast(found.warning || found.note || (found.live ? "Found in the catalogue." : "No sure match in the catalogue."));
  }
  const past = h("section", { class: "stack" });
  if (saved && coin.value_eur != null) loadValues().then((rows) => {
    const d = timeline([coin], rows); if (!d) return; const g = d.growth, f = d.future.at(-1), up = g.growth != null && g.growth >= 0;
    past.replaceChildren(h("h2", {}, "Value over time"), h("p", {}, d.starts ? `It came out worth ${euro(d.starts.v)} and is worth ${euro(g.now)} today` + (g.growth != null && Math.abs(g.growth) >= .0005 ? `, ${up ? "up" : "down"} about ${pct(g.growth)}.` : ".") : "Its value when it came out isn't known."),
      h("p", {}, "In ten years: ", h("b", { class: "v" }, `${euro(f.lo)} to ${euro(f.hi)}`)), valueChart(h, d, cash), h("p", { class: "soft small" }, "The dashed parts are estimates. Old money is converted to euros at the official or earliest known rate, without inflation."));
  }).catch(() => {});
  const opened = new Set(c.numista_type_id ? [] : ["match", "fix"]);
  const fold = (id, title, ...kids) => { const d = h("details", { open: opened.has(id) }, h("summary", {}, title), ...kids); d.addEventListener("toggle", () => d.open ? opened.add(id) : opened.delete(id)); return d; };
  function draw() {
    const d = c.details ?? {}, facts = [["Country", c.country], ["Currency", c.currency], ["On the coin", c.year_text && c.year_text !== String(c.year) && c.year_text], ["Mint mark", c.mint_mark],
      ["Metal", c.metal], ["Weight", c.weight_g && `${c.weight_g} g`], ["Diameter", c.diameter_mm && `${c.diameter_mm} mm`], ["Minted", c.mintage && Number(c.mintage).toLocaleString("en-IE")],
      ["Ruler", d.ruler], ["Type", d.type], ["Front", d.obverse], ["Back", d.reverse], ["Edge", d.edge], ["Issue", d.issue_comment], ["Pure metal", d.fine_g && `About ${d.fine_g} g ${d.precious}`]].filter(([, v]) => v);
    const l = c.live, lf = l && [["Name", l.title], ["Metal", l.metal], ["Weight", l.weight_g && `${l.weight_g} g`], ["Diameter", l.diameter_mm && `${l.diameter_mm} mm`], ["Minted", l.mintage && Number(l.mintage).toLocaleString("en-IE")], ["Ruler", l.ruler], ["Front", l.obverse], ["Back", l.reverse], ["Edge", l.edge], ["Issue", l.comment], ...GRADES.filter((g) => l.prices[g] > 0).map((g) => [GRADE_NAMES[g], euro(l.prices[g])])].filter(([, v]) => v);
    const manual = h("input", { type: "number", min: 0, step: "0.01", inputmode: "decimal", value: c.value_source === "manual" ? c.value_eur : "", placeholder: "Use the estimate",
      onchange(e) { const v = e.target.value; dirty = true; if (v === "") { c.value_source = null; Object.assign(c, priceFor(c.prices, c.grade, c.details?.face_eur, origin(c))); } else Object.assign(c, { value_eur: Number(v), value_low: Number(v), value_high: Number(v), value_source: "manual" }); draw(); } });
    const look = h("button", { class: "plain", onclick: () => busy(look, "Looking up", () => relook()) }, c.manual ? "Find it in the catalogue" : "Look up again");
    const worth = () => c.quantity > 1 && c.value_eur != null ? `${c.quantity} together: ${euro(c.value_eur * c.quantity)}` : c.quantity > 1 ? `${c.quantity} pieces` : "", many = h("p", { class: "v" }, worth());
    const plain = saved ? [urls[coin.front_path], urls[coin.back_path]] : [coin.front, coin.back].map((x) => shrink(x, 700));
    body.replaceChildren(...[h("div", { class: "title" }, rank && h("p", { class: "find" }, `${rank.name}. ${rank.why}`), h("h1", {}, c.title || (c.manual ? "Which coin is this?" : "Unknown coin")), h("p", { class: "year" }, c.year ?? "No year")),
      h("div", { class: "tight" }, h("p", { class: "worth" }, euro(c.value_eur)), range(c) && h("p", { class: "soft" }, range(c)),
        catalogueNow(c) != null && h("p", {}, "Numista catalogue today: ", h("b", { class: "v" }, euro(catalogueNow(c)))), c.value_eur == null && h("p", { class: "soft" }, "No value yet. It comes with the first sales in the market, or type your own below."), c.note && h("p", { class: "soft small" }, c.note),
        !saved && doubt(c) && h("p", { class: "warn" }, doubt(c)), !saved && twin(c) && h("p", { class: "soft" }, `You already have ${twin(c).quantity}. Saving adds to that count.`), counter(c, () => { dirty = true; many.textContent = worth(); }), many),
      h("section", { class: "stack" }, h("h2", {}, "Condition"), saved && (gradeOf(coin) ? h("button", { onclick: async () => { const g = gradeOf(coin); grade.card(g.no, () => coinScreen(coin, { from })); } }, `Esergo Grade ${short(gradeOf(coin))}`) : h("button", { class: "plain", onclick: () => grade.form(coin, () => coinScreen(coin, { from })) }, "Get an Esergo Grade")),
        h("div", { class: "grades" }, GRADES.map((g) => h("button", { type: "button", "aria-pressed": String(c.grade === g), "aria-label": GRADE_NAMES[g], onclick() { if (c.grade !== g) { dirty = true; c.grade = g; c.grade_notes = ""; c.grade_confidence = null; buzz(10); } reprice(); draw(); } },
          g.toUpperCase(), h("small", {}, c.prices?.[g] ? (c.prices[g] >= 100 ? "€" + Math.round(c.prices[g]) : "€" + Number(c.prices[g]).toFixed(2)) : "")))),
        c.grade && h("p", {}, `${GRADE_NAMES[c.grade]}: ${GRADE_HELP[c.grade].toLowerCase()}.`), c.grade_notes && h("p", { class: "soft" }, c.grade_notes),
        c.grade_confidence != null && c.grade_confidence < .6 && h("p", { class: "warn" }, "The photos don't settle the grade. Compare it by eye."),
        fold("flat", "See the plain photos", h("div", { class: "duo flat" }, plain.map((x, i) => x instanceof HTMLCanvasElement ? x : h("img", { src: x, alt: i ? "Back" : "Front" }))))),
      saved && h("button", { class: "plain", onclick: async () => { if (dirty) { tidy(); const { data, error } = await db.from("coins").update(row(c)).eq("id", coin.id).select().single(); if (error) return toast(error.message); Object.assign(coin, data); dirty = false; } trade.sell(coin, () => trade.home()); } }, "Sell this coin"),
      saved && past,
      facts.length > 0 && h("section", { class: "stack" }, h("h2", {}, "About this coin"), h("dl", {}, facts.map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])),
        c.numista_url && /^https:\/\/en\.numista\.com\/\d+$/.test(c.numista_url) && h("a", { href: c.numista_url, target: "_blank", rel: "noopener" }, `See it on Numista, N# ${c.numista_type_id}`)),
      lf?.length > 0 && h("section", { class: "stack" }, h("h2", {}, "In the catalogue, right now"), h("dl", {}, lf.map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])), h("p", { class: "soft small" }, `Data and prices provided by Numista, N# ${c.numista_type_id}. Shown live, not saved.`)),
      !l && c.numista_type_id && h("button", { class: "plain", onclick: (e) => busy(e.target, "Asking the catalogue", () => relook(c.numista_type_id)) }, "Show today's catalogue price"),
      h("div", { class: "folds" }, c.candidates?.length > 0 && fold("match", "Not this coin?",
        h("div", { class: "cands" }, c.candidates.map((t) => { const b = h("button", { type: "button", "aria-pressed": String(t.id === c.numista_type_id), onclick() { b.disabled = true; relook(t.id).catch((e) => toast(e.message)).finally(() => (b.disabled = false)); } },
          t.front && h("img", { src: t.front, alt: "", loading: "lazy" }), t.back && h("img", { src: t.back, alt: "", loading: "lazy" }), h("span", {}, `${t.title}, ${t.issuer}, ${t.min_year ?? "?"} to ${t.max_year ?? "?"}`)); return b; }))),
      fold("fix", c.manual ? "Say what it is" : "Correct the details", h("div", { class: "stack" }, field("title", "Name"), h("div", { class: "two" }, field("country", "Country"), field("denomination", "Denomination")),
        h("div", { class: "two" }, field("year", "Year", { type: "number", step: 1 }), field("mint_mark", "Mint mark")), h("div", { class: "two" }, field("currency", "Currency"), field("metal", "Metal")), look)),
      fold("own", "Notes and your own value", h("div", { class: "stack" }, h("label", { class: "field" }, "Your value for one coin (€)", manual), field("notes", "Notes")))),
      saved && h("button", { class: "text danger", onclick: remove }, "Delete this coin")].filter(Boolean));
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
      if (dirty) { const { data, error } = await db.from("coins").update(row(c)).eq("id", coin.id).select().single(); if (error) throw error; Object.assign(coin, data); revalue(); toast("Changes saved."); }
      from ? from() : homeScreen(true);
    } catch (e) { toast("Your changes couldn't be saved: " + e.message); } finally { going = false; }
  }
  const store_ = (then) => (e) => busy(e.target, "Saving", async () => { tidy(); Object.assign(coin, c); await saveNew(coin); buzz(40); then(); toast(`${c.title || "Coin"} saved.`); });
  draw();
  if (saved) { const was = JSON.stringify(gradeOf(coin)); loadRecords().then(() => { const g = gradeOf(coin); if (JSON.stringify(g) === was || !body.isConnected) return; if (g && !dirty) { coin.grade = c.grade = g.grade; } draw(); }).catch(() => {}); } // others may have graded it meanwhile
  show("coin", leave, h("header", { class: "bar" }, h("button", { class: "text", onclick: leave }, saved && !from ? "Collection" : "Back")), metal.el, body,
    fresh && h("nav", { class: "dock" }, h("button", { class: "plain grow", onclick: store_(() => homeScreen()) }, "Save"), h("button", { class: "grow", onclick: store_(() => scanScreen()) }, "Save, next coin")),
    done && h("nav", { class: "dock" }, h("button", { class: "grow", onclick: leave }, "Use these details")));
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
if (history.state?.deep) history.replaceState(null, "");
start().catch((e) => { console.error(e); show("gate", null, h("h1", {}, "Esergo couldn't start"), h("p", {}, e.message), h("button", { onclick: () => location.reload() }, "Try again")); });

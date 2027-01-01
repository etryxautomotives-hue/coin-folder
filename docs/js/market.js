// The market: look up, buy, sell and follow coins. Every rule (who may do what, what counts as a price) lives in
// the database (supabase/market.sql). This file only shows it. `x` holds what it borrows from app.js.
import { lineChart } from "./chart.js";
import { euro, GRADES, GRADE_NAMES } from "./value.js";
import { short } from "./grading.js";

const DEAL = { agreed: "Agreed, not paid yet", paid: "Paid, waiting to be sent", sent: "On its way", done: "Finished", cancelled: "Cancelled" };
const SHIPS = { post: "Sent by post", meet: "Handed over in person", both: "By post or in person" };
const when = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
/** Share of change between two prices, or null when there is nothing to compare. */
export const move = (now, before) => now > 0 && before > 0 ? now / before - 1 : null;

export function market(x) {
  const { h, show, sheet, ask, busy, toast, disc, plural } = x;
  let tab = "buy", q = "", urls = {}; const marks = new Map(); // grade records of coins for sale
  const change = (m) => m == null ? h("span", { class: "soft small" }, "New price") : Math.abs(m) < .0005 ? h("span", { class: "soft small" }, "No change") : h("span", { class: "small " + (m > 0 ? "up" : "down") }, `${m > 0 ? "\u25b2 Up" : "\u25bc Down"} ${(Math.abs(m) * 100).toFixed(1)}%`);
  const get = async (query) => { const { data, error } = await query; if (error) throw new Error(error.message); return data; };
  const call = (fn, args = {}) => get(x.db().rpc(fn, args));
  const name = (c) => [c?.name || "Coin", c?.year].filter(Boolean).join(", ");
  const LIST = "id,seller,coin_id,coin_key,grade,grade_id,price_eur,note,ships,front_path,back_path,status,created_at,coin:market_coins!listings_coin_key_fkey(key,name,country,denomination,year,metal,numista_type_id),from:members!listings_seller_fkey(name,trader,joined_at)";
  async function sign(list) {
    const ids = [...new Set(list.map((l) => l.grade_id).filter(Boolean))]; if (ids.length) for (const g of await call("listing_grades", { p_ids: ids })) marks.set(g.id, g);
    const paths = list.flatMap((l) => [l.front_path, l.back_path]).filter((p) => p && !urls[p]);
    for (let i = 0; i < paths.length; i += 200) for (const d of (await x.db().storage.from("market").createSignedUrls(paths.slice(i, i + 200), 43200)).data ?? []) if (d.signedUrl) urls[d.path] = d.signedUrl;
    return list;
  }
  const tile = (l, back) => h("button", { class: "slot", onclick: () => listing(l, back) }, disc(urls[l.front_path]), h("span", { class: "t" }, name(l.coin)), h("span", { class: "soft" }, l.coin?.country), h("span", { class: "v" }, euro(l.price_eur)), h("span", { class: "soft" }, l.status === "reserved" ? "Reserved" : marks.has(l.grade_id) ? short(marks.get(l.grade_id)) : l.grade ? `Seller: ${l.grade.toUpperCase()}` : "Not graded"));
  const wait = (text) => h("p", { class: "soft" }, text);
  /** Fills a box once its data is there, unless the screen has changed in the meantime. */
  async function fill(box, work) { try { const kids = await work(); box.replaceChildren(...[kids].flat(9).filter(Boolean)); } catch (e) { box.replaceChildren(h("p", { class: "warn" }, e.message)); } }

  // ---------- the market itself ----------
  function home() {
    const box = h("div", { class: "stack" }), tabs = h("div", { class: "seg", role: "group", "aria-label": "Market" }); let typing;
    const search = h("input", { type: "search", placeholder: "Country, coin and year", "aria-label": "Look up a coin", value: q, oninput(e) { q = e.target.value; clearTimeout(typing); typing = setTimeout(draw, 300); } });
    const world = h("button", { class: "plain", onclick: () => busy(world, "Searching", lookup) }, "Search the world catalogue"), found = h("div", { class: "stack" });
    async function lookup() {
      const r = await x.scan("search", { q });
      found.replaceChildren(h("h2", {}, r.coins.length ? "In the world catalogue" : "Nothing found in the catalogue"), h("div", { class: "cands" }, r.coins.map((t) => h("button", { type: "button", onclick: () => catalogue(t, r.year) }, t.front && h("img", { src: t.front, alt: "", loading: "lazy" }), t.back && h("img", { src: t.back, alt: "", loading: "lazy" }), h("span", {}, `${t.title}, ${t.issuer}, ${t.min_year ?? "?"} to ${t.max_year ?? "?"}`, h("span", { class: "soft small" }, ` N# ${t.id}`))))),
        r.coins.length > 0 && h("p", { class: "soft small" }, "Data provided by Numista."));
    }
    function draw() {
      const todo = x.me()?.todo;
      tabs.replaceChildren(...[["buy", "For sale"], ["prices", "Prices"], ["mine", todo ? `My trades (${todo})` : "My trades"]].map(([k, t]) => h("button", { "aria-pressed": String(tab === k), onclick() { tab = k; draw(); } }, t)));
      search.hidden = tab === "mine"; world.hidden = tab === "mine" || q.trim().length < 2; found.replaceChildren();
      box.replaceChildren(wait("Loading")); const my = tab, asked = q; fill(box, async () => { const kids = await (tab === "buy" ? buy() : tab === "prices" ? prices() : mine()); return my === tab && asked === q ? kids : [...box.childNodes]; });
    }
    show("market", x.home, h("header", { class: "bar" }, h("button", { class: "text", onclick: x.home }, "Collection"), h("button", { class: "text", onclick: x.menu }, "Menu")), h("h1", {}, "Market"), tabs, search, box, world, found,
      h("nav", { class: "dock two-up" }, h("button", { class: "plain", onclick: () => x.grade.blind(home) }, "Grade for others"), h("button", { onclick: sellPicker }, "Sell a coin")));
    draw(); x.refreshMe().then(() => { if (document.contains(tabs)) { const b = tabs.lastChild, n = x.me()?.todo; if (b) b.textContent = n ? `My trades (${n})` : "My trades"; } });
  }
  async function buy() {
    const want = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = (await get(x.db().from("listings").select(LIST).eq("status", "active").order("created_at", { ascending: false }).limit(300))).filter((l) => { const s = [l.coin?.name, l.coin?.country, l.coin?.year, l.coin?.metal].join(" ").toLowerCase(); return want.every((w) => s.includes(w)); });
    await sign(list);
    if (!list.length) return h("p", { class: "lead" }, want.length ? "Nobody is selling that right now." : "Nothing is for sale yet. Be the first to offer a coin.");
    return h("div", { class: "tray" }, list.map((l) => tile(l, home)));
  }
  async function prices() {
    const [board, metal] = await Promise.all([call("market_board", { p_q: q }), get(x.db().from("metal_days").select("metal,day,eur_g").order("day", { ascending: false }).limit(800))]);
    const tick = (m, title) => { const d = metal.filter((r) => r.metal === m).reverse().map((r) => ({ t: Date.parse(r.day), v: Number(r.eur_g) })); if (!d.length) return null; const old = d.findLast((p) => p.t <= d.at(-1).t - 29 * 864e5) ?? d[0];
      return h("button", { class: "quote", onclick: () => sheet(title, h("p", { class: "worth" }, `${euro(d.at(-1).v)} a gram`), lineChart(h, d, euro), h("p", { class: "soft small" }, "Checked once a day. An indication, not a trading price. Source: ", h("a", { href: "https://xaus.com", target: "_blank", rel: "noopener" }, "xaus.com"))) }, h("span", { class: "grow" }, h("b", {}, title), h("span", { class: "soft small" }, "Per gram")), h("span", { class: "end" }, h("b", { class: "v" }, euro(d.at(-1).v)), change(d.length > 1 ? move(d.at(-1).v, old.v) : null))); };
    const line = (c) => h("button", { class: "quote", onclick: () => coin(c.key, home) }, h("span", { class: "grow" }, h("b", {}, name(c)), h("span", { class: "soft small" }, [c.country, c.sales ? plural(c.sales, "sale") : null, c.offered ? `${c.offered} for sale` : null, c.watched ? "followed" : null].filter(Boolean).join(", "))),
      h("span", { class: "end" }, c.price != null ? [h("b", { class: "v" }, euro(c.price)), change(move(c.price, c.before))] : c.ask != null ? [h("b", { class: "v" }, euro(c.ask)), h("span", { class: "soft small" }, "Asked")] : h("span", { class: "soft small" }, "No price yet")));
    const mineFirst = [...board].sort((a, b) => b.watched - a.watched);
    return [!q && h("div", {}, tick("gold", "Gold"), tick("silver", "Silver")), board.length ? h("div", {}, mineFirst.map(line)) : h("p", { class: "lead" }, q ? "No prices for that coin yet." : "Coin prices appear here with the first sale."),
      h("p", { class: "soft small" }, "A coin's price is the middle of its last five finished sales in Esergo. Conditions differ, so look at the sales before you decide.")];
  }

  // ---------- one kind of coin ----------
  async function coin(key, back) {
    const box = h("div", { class: "stack" }, wait("Loading")); let c;
    show("coin", back, h("header", { class: "bar" }, h("button", { class: "text", onclick: back }, "Back")), box);
    const again = () => coin(key, back);
    await fill(box, async () => {
      const [one, sales, list, eye] = await Promise.all([get(x.db().from("market_coins").select("*").eq("key", key).maybeSingle()), get(x.db().from("sales").select("day,eur,grade").eq("coin_key", key).order("id", { ascending: false }).limit(200)),
        get(x.db().from("listings").select(LIST).eq("coin_key", key).eq("status", "active").order("price_eur").limit(60)), get(x.db().from("watches").select("coin_key").eq("coin_key", key))]);
      c = one; if (!c) throw new Error("This coin isn't in the market."); await sign(list); let on = eye.length > 0;
      const last = sales.slice(0, 5).map((s) => Number(s.eur)).sort((a, b) => a - b), mid = last.length ? last.length % 2 ? last[last.length >> 1] : (last[last.length / 2 - 1] + last[last.length / 2]) / 2 : null;
      const star = h("button", { class: "plain", "aria-pressed": String(on), onclick: () => busy(star, "Saving", async () => { const t = x.db().from("watches"); await get(on ? t.delete().eq("coin_key", key) : t.insert({ coin_key: key })); on = !on; }).then(() => { star.textContent = on ? "Stop following" : "Follow this coin"; star.setAttribute("aria-pressed", String(on)); }) }, on ? "Stop following" : "Follow this coin");
      return [h("div", { class: "title" }, h("h1", {}, c.name), h("p", { class: "year" }, c.year ?? "No year")), h("p", { class: "soft" }, [c.country, c.metal].filter(Boolean).join(", ")),
        h("div", { class: "tight" }, h("p", { class: "worth" }, mid == null ? "No sales yet" : euro(mid)), h("p", { class: "soft" }, mid == null ? "Its price starts with the first finished sale." : `Middle of the last ${plural(last.length, "sale")}`)), star,
        sales.length > 1 && h("section", { class: "stack" }, h("h2", {}, "Sales over time"), lineChart(h, [...sales].reverse().map((s) => ({ t: Date.parse(s.day), v: Number(s.eur) })), euro)),
        h("section", { class: "stack" }, h("h2", {}, "For sale"), list.length ? h("div", { class: "tray" }, list.map((l) => tile(l, again))) : h("p", { class: "soft" }, "Nobody is selling this coin right now.")),
        sales.length > 0 && h("section", { class: "stack" }, h("h2", {}, "Last sales"), h("dl", {}, sales.slice(0, 10).map((s) => [h("dt", {}, when(s.day)), h("dd", {}, `${euro(s.eur)}${s.grade ? `, ${GRADE_NAMES[s.grade]?.toLowerCase()}` : ""}`)]))),
        c.numista_type_id && h("a", { href: `https://en.numista.com/${c.numista_type_id}`, target: "_blank", rel: "noopener" }, `See it on Numista, N# ${c.numista_type_id}`)];
    });
  }
  /** A coin from the world catalogue: shown live, never stored. */
  function catalogue(t, year) {
    const box = h("div", { class: "stack" }, wait("Asking the catalogue"));
    sheet(t.title, box);
    const look = (y) => fill(box, async () => {
      const { coin: r } = await x.scan("lookup", { type_id: t.id, coin: { country: t.issuer, denomination: t.title, year: y } }), l = r.live, have = GRADES.filter((g) => l.prices[g] > 0);
      const key = y ? `n${t.id}-${y}` : "", here = key ? (await get(x.db().from("market_coins").select("key").eq("key", key))).length > 0 : false;
      const pick = h("select", { onchange: (e) => { box.replaceChildren(wait("Asking the catalogue")); look(Number(e.target.value)); } }, h("option", { value: "" }, "Choose a year"), l.years.map((n) => h("option", { value: n, selected: n === y }, n)));
      return [l.front && l.back && h("div", { class: "duo" }, disc(l.front), disc(l.back)), h("p", { class: "soft" }, [l.country, l.metal, l.weight_g && `${l.weight_g} g`, l.diameter_mm && `${l.diameter_mm} mm`].filter(Boolean).join(", ")), l.years.length > 0 && h("label", { class: "field" }, "Year", pick),
        have.length ? h("dl", {}, have.map((g) => [h("dt", {}, GRADE_NAMES[g]), h("dd", { class: "v" }, euro(l.prices[g]))])) : h("p", {}, y ? "The catalogue has no price for this year." : "Choose a year to see its prices."),
        l.mintage && h("p", { class: "soft" }, `${Number(l.mintage).toLocaleString("en-IE")} made`), here && h("button", { onclick() { document.querySelector("dialog")?.close(); coin(key, home); } }, "See it in the market"),
        h("a", { href: r.numista_url, target: "_blank", rel: "noopener" }, `Data and prices provided by Numista, N# ${t.id}`)];
    });
    look(year || (t.min_year === t.max_year ? t.min_year : null));
  }

  // ---------- one coin for sale ----------
  function listing(l, back) {
    const own = l.seller === x.user().id, [hf, hb] = x.ours(), metal = x.stage({ front: hf, back: hb, label: name(l.coin) + ". Tap to turn it over." }); metal.el.classList.add("wait");
    Promise.all([x.picture(urls[l.front_path]), x.picture(urls[l.back_path])]).then(([f, b]) => metal.set(f, b)).catch(() => toast("The photos couldn't be loaded.")).finally(() => metal.el.classList.remove("wait"));
    const again = () => listing(l, back), open = l.status === "active", g = marks.get(l.grade_id);
    const take = h("button", { class: "grow", onclick: async () => { if (await ask(`Buy ${name(l.coin)} for ${euro(l.price_eur)}? You agree to pay ${l.from?.name}. Postage is arranged between you.`, "Buy")) busy(take, "Buying", async () => deal(await call("market_buy", { p_id: l.id, p_price: l.price_eur }), home)); } }, `Buy for ${euro(l.price_eur)}`);
    const less = h("button", { class: "plain", onclick: () => amount("Make an offer", "Your offer (€)", "Send the offer", async (eur) => { await call("market_offer", { p_id: l.id, p_eur: eur }); toast("Offer sent. You'll find it under My trades."); }) }, "Offer less");
    const edit = h("button", { class: "grow", onclick: () => amount("Change the price", "New price (€)", "Save the price", async (eur) => { await call("market_change", { p_id: l.id, p_price: eur }); l.price_eur = eur; again(); }) }, "Change the price");
    const off = h("button", { class: "plain", onclick: async () => { if (await ask("Take this coin off the market?", "Take it off", "Keep it")) busy(off, "Removing", async () => { await call("market_change", { p_id: l.id, p_price: null }); home(); toast("The coin is off the market. It stays in your collection."); }); } }, "Take it off");
    const wrong = () => { const why = h("input", { maxlength: 500, required: true, placeholder: "For example: this is a copy" }), go = h("button", {}, "Send the report"), d = sheet("What is wrong?", h("form", { class: "stack", onsubmit(e) { e.preventDefault(); busy(go, "Sending", async () => { await call("market_report", { p_id: l.id, p_reason: why.value }); d.close(); toast("Thank you. We'll look at it."); }); } }, why, go)); };
    show("coin", back, h("header", { class: "bar" }, h("button", { class: "text", onclick: back }, "Back")), metal.el, h("div", { class: "stack" },
      h("div", { class: "title" }, h("h1", {}, l.coin?.name), h("p", { class: "year" }, l.coin?.year ?? "No year")), h("p", { class: "worth mid" }, euro(l.price_eur)), !open && h("p", { class: "ok" }, l.status === "sold" ? "Sold" : l.status === "reserved" ? "Reserved for a buyer" : "Not for sale any more"), l.note && h("p", {}, l.note),
      h("dl", {}, [["Condition", g ? `Esergo Grade ${short(g)}` : l.grade ? `${GRADE_NAMES[l.grade]}, says the seller. No Esergo Grade` : "Not graded"], ["Country", l.coin?.country], ["Metal", l.coin?.metal], ["Delivery", SHIPS[l.ships]], ["Seller", own ? "You" : `${l.from?.name}, ${l.from?.trader ? "a professional seller" : "a private person"}, member since ${when(l.from?.joined_at)}`], ["On the market since", when(l.created_at)]].filter(([, v]) => v).map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])),
      !own && l.from && !l.from.trader && h("p", { class: "soft small" }, "You buy from a private person, so the legal right to return a purchase within 14 days doesn't apply."),
      g && h("button", { onclick: () => x.grade.card(g.no, again) }, `Check grade record ${g.no}`), h("button", { class: "plain", onclick: () => coin(l.coin_key, again) }, "See its price history"), !own && h("button", { class: "text danger", onclick: wrong }, "Report this coin")),
      open && h("nav", { class: "dock" }, own ? [off, edit] : [less, take]));
  }
  function amount(title, label, button, work) {
    const eur = h("input", { type: "number", min: .1, max: 100000, step: .01, inputmode: "decimal", required: true }), go = h("button", {}, button);
    const d = sheet(title, h("form", { class: "stack", onsubmit(e) { e.preventDefault(); busy(go, "Sending", async () => { await work(Number(eur.value)); d.close(); }); } }, h("label", { class: "field" }, label, eur), go));
  }

  // ---------- selling ----------
  function sellPicker() {
    const own = x.coins(); if (!own.length) return toast("Scan and save a coin first. Then you can sell it.");
    const d = sheet("Which coin do you want to sell?", h("div", { class: "tray" }, own.map((c) => h("button", { class: "slot", onclick() { d.close(); sell(c, home); } }, disc(x.url(c.front_path)), h("span", { class: "t" }, c.title || "Coin"), h("span", { class: "soft" }, c.year ?? "No year"), h("span", { class: "v" }, euro(c.value_eur))))));
  }
  function sell(c, after) {
    const price = h("input", { type: "number", min: .1, max: 100000, step: .01, inputmode: "decimal", required: true, value: c.value_eur != null ? Math.max(.1, Number(c.value_eur)).toFixed(2) : "" }), note = h("textarea", { maxlength: 500, rows: 3, placeholder: "Damage, cleaning, where it came from" });
    const ships = h("select", {}, [["post", "Send it by post"], ["meet", "Hand it over in person"], ["both", "Either"]].map(([v, t]) => h("option", { value: v }, t))), real = h("input", { type: "checkbox", required: true }), go = h("button", {}, "Put it up for sale"), guide = h("p", { class: "soft small" });
    call("market_board", { p_q: "" }).then((b) => { const m = b.find((r) => r.key === c.coin_key); guide.textContent = m?.price != null ? `Sold here for about ${euro(m.price)}.` : m?.ask != null ? `Others ask ${euro(m.ask)} or more.` : "No sales of this coin here yet. Your price sets the start."; }).catch(() => {});
    const has = x.gradeOf(c);
    const d = sheet(`Sell ${c.title || "this coin"}`, has ? h("p", { class: "ok" }, `Sold with Esergo Grade ${short(has)}.`) : h("div", { class: "stack" }, h("p", {}, "Buyers trust a graded coin more. It takes about a minute."), h("button", { class: "plain", onclick() { d.close(); x.grade.form(c, after); } }, "Grade it first")), h("form", { class: "stack", onsubmit(e) {
      e.preventDefault();
      busy(go, "Putting it up", async () => {
        const id = crypto.randomUUID(), box = x.db().storage.from("market");
        for (const side of ["front", "back"]) {
          const r = await fetch(x.url(c[side + "_path"])); if (!r.ok) throw new Error("The photo couldn't be read. Check your connection.");
          const { error } = await box.upload(`${x.user().id}/${id}-${side}.jpg`, new Blob([await r.arrayBuffer()], { type: "image/jpeg" }), { contentType: "image/jpeg" }); if (error) throw new Error("The photo couldn't be sent: " + error.message);
        }
        try { await call("market_list", { p_id: id, p_coin: c.id, p_price: Number(price.value), p_note: note.value.trim(), p_ships: ships.value }); }
        catch (e) { box.remove(["front", "back"].map((s) => `${x.user().id}/${id}-${s}.jpg`)); throw e; }
        d.close(); tab = "buy"; q = ""; after(); toast(`${c.title || "Your coin"} is for sale.`);
      });
    } }, h("label", { class: "field" }, "Your price (€)", price), guide, h("label", { class: "field" }, "Anything a buyer should know", note), h("label", { class: "field" }, "Delivery", ships),
      h("label", { class: "check" }, real, h("span", {}, "This coin is mine, it is genuine as far as I know, and I have described any damage.")), go, h("p", { class: "soft small" }, "All members can see these photos, your name and the price.")));
  }

  // ---------- trades ----------
  async function mine() {
    const me = x.user().id, [offers, deals, list] = await Promise.all([get(x.db().from("offers").select(`id,eur,buyer,created_at,status,listing:listings(${LIST}),from:members!offers_buyer_fkey(name)`).eq("status", "open").order("created_at")),
      get(x.db().from("deals").select(`id,eur,status,buyer,seller,created_at,listing:listings(${LIST})`).order("changed_at", { ascending: false }).limit(100)), get(x.db().from("listings").select(LIST).eq("seller", me).in("status", ["active", "reserved", "hidden"]).order("created_at", { ascending: false }))]);
    await sign([...list, ...offers.map((o) => o.listing), ...deals.map((d) => d.listing)].filter(Boolean));
    const got = offers.filter((o) => o.buyer !== me), sent = offers.filter((o) => o.buyer === me), now = deals.filter((d) => !["done", "cancelled"].includes(d.status)), past = deals.filter((d) => ["done", "cancelled"].includes(d.status));
    const offer = (o, own) => { const yes = h("button", { class: "small-btn", onclick: () => busy(yes, "Accepting", async () => deal(await call("market_answer", { p_offer: o.id, p_yes: true }), home)) }, "Accept"), no = h("button", { class: "small-btn plain", onclick: () => busy(no, "Sending", async () => { await call("market_answer", { p_offer: o.id, p_yes: false }); home(); }) }, own ? "Take back" : "Decline");
      return h("div", { class: "trade" }, disc(urls[o.listing?.front_path]), h("div", { class: "grow tight" }, h("h3", {}, name(o.listing?.coin)), h("p", {}, h("b", { class: "v" }, euro(o.eur)), ` instead of ${euro(o.listing?.price_eur)}`), h("p", { class: "soft small" }, own ? "Your offer" : `From ${o.from?.name}`), h("div", { class: "row" }, !own && yes, no))); };
    const row = (d) => h("button", { class: "trade", onclick: () => deal(d.id, home) }, disc(urls[d.listing?.front_path]), h("span", { class: "grow tight" }, h("b", {}, name(d.listing?.coin)), h("span", {}, `${d.buyer === me ? "You buy" : "You sell"} for `, h("b", { class: "v" }, euro(d.eur))), h("span", { class: "soft small" }, DEAL[d.status])));
    const part = (title, kids) => kids.length > 0 && h("section", { class: "stack" }, h("h2", {}, title), kids);
    const all = [part("Offers on your coins", got.map((o) => offer(o))), part("Open deals", now.map(row)), part("Offers you made", sent.map((o) => offer(o, true))), part("Your coins for sale", list.length ? [h("div", { class: "tray" }, list.map((l) => tile(l, home)))] : []), part("Earlier deals", past.map(row))].filter(Boolean);
    return all.length ? all : h("p", { class: "lead" }, "No trades yet. Buy a coin, or sell one from your collection.");
  }
  async function deal(id, back) {
    const box = h("div", { class: "stack" }, wait("Loading")), again = () => deal(id, back);
    show("coin", back, h("header", { class: "bar" }, h("button", { class: "text", onclick: back }, "Back")), box);
    await fill(box, async () => {
      const [d, talk] = await Promise.all([get(x.db().from("deals").select(`*,listing:listings(${LIST}),b:members!deals_buyer_fkey(name),s:members!deals_seller_fkey(name)`).eq("id", id).single()), get(x.db().from("messages").select("sender,text,created_at").eq("deal_id", id).order("id").limit(500))]);
      await sign([d.listing]); const me = x.user().id, buyer = d.buyer === me, other = buyer ? d.s?.name : d.b?.name, open = !["done", "cancelled"].includes(d.status);
      const step = (to, label, question, cls = "", then) => { const b = h("button", { class: cls, onclick: async () => { if (await ask(question, label)) busy(b, "Saving", async () => { await call("market_step", { p_deal: id, p_to: to }); if (then) await then(d); again(); x.refreshMe(); }); } }, label); return b; };
      const text = h("input", { maxlength: 1000, required: true, placeholder: `Write to ${other}`, "aria-label": `Write to ${other}` }), go = h("button", {}, "Send");
      const next = d.status === "agreed" ? buyer ? "Agree with the seller how to pay and where to send the coin. Press \"I've paid\" afterwards." : "Tell the buyer how to pay you. Send the coin once the money is there." : d.status === "paid" ? buyer ? "The seller checks your payment and sends the coin." : "Check that the money has really arrived before you send the coin." : d.status === "sent" ? buyer ? "Press the button below when the coin is in your hands." : "Waiting for the buyer to confirm the coin has arrived." : "";
      return [h("div", { class: "trade" }, disc(urls[d.listing?.front_path]), h("div", { class: "grow tight" }, h("h1", {}, name(d.listing?.coin)), h("p", {}, `${buyer ? "You buy it from" : "You sell it to"} ${other} for `, h("b", { class: "v" }, euro(d.eur))))),
        h("p", { class: d.status === "done" ? "ok" : "lead" }, DEAL[d.status]), buyer && d.status === "done" && d.listing?.grade_id && !d.graded && h("section", { class: "stack" }, h("h2", {}, "Is the coin as it was graded?"), h("p", { class: "soft" }, "Your answer is counted without your name. It shows everyone how reliable the grades are."), h("div", { class: "row wrap" }, [["better", "Better"], ["same", "As graded"], ["worse", "Worse"]].map(([k, t]) => { const b = h("button", { class: "small-btn" + (k === "same" ? "" : " plain"), onclick: () => busy(b, "Saving", async () => { await call("market_judge", { p_deal: id, p_is: k }); again(); toast("Thank you. That keeps the grades honest."); }) }, t); return b; }))), next && h("p", {}, next), open && h("p", { class: "warn small" }, "Esergo doesn't handle the payment and can't get money back. Don't pay strangers in a way you can't undo, and share bank or address details only here."),
        h("div", { class: "stack" }, buyer && d.status === "agreed" && step("paid", "I've paid", `Have you paid ${other} ${euro(d.eur)}?`), !buyer && ["agreed", "paid"].includes(d.status) && step("sent", "I've sent it", "Is the coin on its way, or handed over?"),
          buyer && open && step("done", "I have the coin", "Is the coin in your hands, and is it what you bought? This finishes the deal.", d.status === "sent" ? "" : "plain", keep),
          (d.status === "agreed" || (!buyer && d.status === "paid")) && step("cancelled", "Cancel the deal", d.status === "paid" ? "Cancel the deal? Give the money back first." : "Cancel this deal? The coin goes back on the market.", "text danger")),
        h("section", { class: "stack" }, h("h2", {}, "Messages"), talk.length ? h("div", { class: "talk" }, talk.map((m) => h("p", { class: m.sender === me ? "mine" : "" }, m.text, h("span", { class: "small" }, `${m.sender === me ? "You" : other}, ${new Date(m.created_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`)))) : h("p", { class: "soft" }, "No messages yet."),
          h("form", { class: "row", onsubmit(e) { e.preventDefault(); if (text.value.trim()) busy(go, "Sending", async () => { await call("market_say", { p_deal: id, p_text: text.value }); again(); }); } }, text, go))];
    });
  }
  /** The bought coin moves into the buyer's own collection, photos included. */
  async function keep(d) {
    try { const c = await x.adopt(d.listing, Number(d.eur), (p) => urls[p]); if (c && d.listing.grade_id) { await call("grade_follow", { p_deal: d.id, p_coin: c.id }); await x.reload(); } toast("The coin is in your collection."); } catch (e) { toast("The deal is finished, but the coin couldn't be added to your collection: " + e.message); }
  }
  return { home, sell };
}

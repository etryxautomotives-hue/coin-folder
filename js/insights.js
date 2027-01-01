// The sums behind Discover: rarity, achievements, countries and value over time. No screen code here.
import { LAND, DOTS } from "./world.js";
import { priceFor } from "./value.js";
const YEAR = 365.25 * 864e5;

// ---------- rarity ----------
/** Our own rule of thumb from price and mintage, not an official rating. */
export function rarity(c) {
  // Only a catalogue price, a real sale or metal counts. A price you typed or an estimate is not a find.
  const live = c.live ? priceFor(c.live.prices, c.grade).value_eur : null, v = Number(live ?? (["manual", "estimate"].includes(c.value_source) ? 0 : c.value_eur)) || 0, m = Number(c.live?.mintage ?? c.mintage) || 0;
  if (c.value_source === "manual") return null;
  if (v >= 50 || (m && m < 20000)) return { rank: 3, name: "Treasure", why: m && m < 20000 ? `Only ${m.toLocaleString("en-IE")} were made` : "Worth €50 or more" };
  if (v >= 15 || (m && m < 200000)) return { rank: 2, name: "Rare find", why: m && m < 200000 ? `Only ${m.toLocaleString("en-IE")} were made` : "Worth €15 or more" };
  if (v >= 5 || (m && m < 1000000)) return { rank: 1, name: "Good find", why: m && m < 1000000 ? "Fewer than a million were made" : "Worth €5 or more" };
  return null;
}

// ---------- countries ----------
const ALIAS = [[/german/, "Germany"], [/soviet|russia|ussr/, "Russia"], [/yugoslav|serbia/, "Serbia"], [/czecho|czech|bohemia/, "Czechia"], [/slovakia/, "Slovakia"], [/united states/, "United States of America"], [/united kingdom|great britain|england|scotland|wales/, "United Kingdom"], [/hong kong/, "Hong Kong"], [/macau|macao/, "Macau"], [/taiwan/, "Taiwan"], [/china/, "China"],
  [/north korea|korea, dem|democratic people.*korea/, "North Korea"], [/korea/, "South Korea"], [/two sicilies|papal|tuscany|sardinia|venice|ital/, "Italy"], [/vatican/, "Vatican City"], [/ottoman|turk/, "Turkey"], [/persia|iran/, "Iran"], [/ceylon|sri lanka/, "Sri Lanka"], [/burma|myanmar/, "Myanmar"], [/siam|thailand/, "Thailand"], [/austria/, "Austria"], [/zaire|dem.*congo|congo.*dem|belgian congo/, "Dem. Rep. Congo"], [/congo/, "Congo"],
  [/bosnia/, "Bosnia and Herz."], [/macedonia/, "Macedonia"], [/dominican/, "Dominican Rep."], [/ivory|ivoire/, "Côte d'Ivoire"], [/emirates/, "United Arab Emirates"], [/swazi/, "eSwatini"], [/netherlands antilles|curacao|curaçao/, "Curacao"], [/netherlands east indies/, "Indonesia"], [/netherl|holland/, "Netherlands"], [/french indochina|vietnam|viet nam/, "Vietnam"], [/rhodesia|zimbabwe/, "Zimbabwe"], [/british india|^india/, "India"], [/equatorial guinea/, "Eq. Guinea"], [/papua/, "Papua New Guinea"], [/guinea-bissau/, "Guinea-Bissau"], [/ireland/, "Ireland"], [/central african/, "Central African Rep."], [/solomon/, "Solomon Is."], [/falkland/, "Falkland Is."], [/niger$/, "Niger"]];
const NAMES = [...LAND.map((l) => l[0]), ...DOTS.map((d) => d[0])].sort((a, b) => b.length - a.length);
/** Today's country for a coin's issuer: a Soviet coin lights up Russia. Null when there is no fair answer. */
export function countryOf(c) {
  const s = (c.country || "").toLowerCase(); if (!s || /euro(pean)? (union|area)|west african|east african|central african states|east caribbean/.test(s)) return null;
  return ALIAS.find(([r]) => r.test(s))?.[1] ?? NAMES.find((n) => s.includes(n.toLowerCase())) ?? null;
}
export function byCountry(coins) { const m = new Map(); for (const c of coins) { const n = countryOf(c); if (n) m.set(n, [...(m.get(n) ?? []), c]); } return m; }

// ---------- achievements ----------
export function achievements(coins, now = new Date().getFullYear()) {
  const n = coins.reduce((s, c) => s + (c.quantity || 1), 0), lands = byCountry(coins).size, worth = coins.reduce((s, c) => s + (Number(c.value_eur) || 0) * (c.quantity || 1), 0);
  const years = coins.map((c) => c.year).filter((y) => y > 0), oldest = years.length ? now - Math.min(...years) : 0, decades = new Set(years.map((y) => Math.floor(y / 10))).size;
  const metal = (r) => coins.filter((c) => r.test(c.metal || "")).length, best = Math.max(0, ...coins.map((c) => rarity(c)?.rank ?? 0));
  const a = (id, name, what, have, goal, money = false) => ({ id, name, what, have: Math.min(have, goal), goal, money, done: have >= goal });
  return [
    a("first", "First strike", "Save your first coin", n, 1), a("ten", "A pocketful", "Have 10 coins", n, 10), a("fifty", "The tray fills", "Have 50 coins", n, 50), a("hundred", "Cabinet keeper", "Have 100 coins", n, 100), a("fivehundred", "Master of the mint", "Have 500 coins", n, 500),
    a("five", "Border crosser", "Coins from 5 countries", lands, 5), a("tenlands", "Globetrotter", "Coins from 10 countries", lands, 10), a("thirty", "Around the world", "Coins from 30 countries", lands, 30),
    a("half", "Half a century", "A coin at least 50 years old", oldest, 50), a("century", "A century in your hand", "A coin at least 100 years old", oldest, 100), a("two", "Before the light bulb", "A coin at least 150 years old", oldest, 150), a("decades", "Time traveller", "Coins from 8 different decades", decades, 8),
    // "nickel silver" and "German silver" contain no silver, "Nordic gold" no gold
    a("silver", "Moonlight", "A coin made with real silver", metal(/^(?!.*(nickel|german) silver).*silver(?!ed| plat)/i), 1), a("gold", "Sunlight", "A coin made with real gold", metal(/^(?!.*nordic).*\bgold\b(?!en|-plat| plat)/i), 1),
    a("find", "Lucky eye", "A rare find", best >= 2 ? 1 : 0, 1), a("treasure", "Treasure hunter", "A treasure", best >= 3 ? 1 : 0, 1), a("mint", "Untouched", "5 uncirculated coins", coins.filter((c) => c.grade === "unc").length, 5),
    a("w50", "Worth a dinner", "A collection worth €50", Math.floor(worth), 50, true), a("w250", "Worth insuring", "A collection worth €250", Math.floor(worth), 250, true), a("w1000", "Four figures", "A collection worth €1,000", Math.floor(worth), 1000, true),
  ];
}

// ---------- value over time ----------
const time = (d) => Date.parse(d);
/** One coin's story: real points, and what is needed to estimate the rest. */
export function story(coin, rows, today = Date.now()) {
  const mine = rows.filter((r) => r.coin_id === coin.id), issue = mine.find((r) => r.kind === "issue" && r.eur != null);
  const points = mine.filter((r) => r.kind === "price").map((r) => ({ t: time(r.day), v: Number(r.eur) })).sort((a, b) => a.t - b.t);
  const v = coin.value_eur == null ? null : Number(coin.value_eur); if (v == null) return null;
  if (!points.length) points.push({ t: today, v });
  const start = issue ? { t: time(issue.day), v: Number(issue.eur) } : null, span = start ? (points[0].t - start.t) / YEAR : 0;
  // Yearly growth: from recorded prices once there is at least a year of them, before that from face value to first price.
  const rec = points.at(-1).t - points[0].t; let g = null, from = "";
  if (points.length >= 3 && rec >= YEAR) { g = (points.at(-1).v / points[0].v) ** (YEAR / rec) - 1; from = "recorded"; }
  else if (start && span >= 3 && start.v > 0) { g = (points[0].v / start.v) ** (1 / span) - 1; from = "issue"; }
  return { start, points, now: v, growth: g, from, low: Math.min(0, g ?? 0, .0) - .01, mid: Math.max(-.02, Math.min(.05, g ?? 0)), high: Math.max(-.02, Math.min(.05, g ?? 0)) + .03 };
}
export function valueAt(s, t, today = Date.now(), path = "mid") {
  if (t > today) { const k = (t - today) / YEAR; return s.now * (1 + s[path]) ** k; }
  const p = s.points; if (t >= p[0].t) { let v = p[0].v; for (const q of p) if (q.t <= t) v = q.v; return v; }
  if (!s.start) return null; if (t < s.start.t) return 0;
  const a = Math.max(.001, s.start.v), k = (t - s.start.t) / Math.max(1, p[0].t - s.start.t); return a * (p[0].v / a) ** k;
}
/** The line for one coin or a whole collection. `mean` divides by the coins that existed at that moment. */
export function timeline(list, rows, { mean = false, ahead = 10, today = Date.now() } = {}) {
  const all = list.map((c) => ({ q: list.length === 1 ? 1 : c.quantity || 1, s: story(c, rows, today) })).filter((x) => x.s); if (!all.length) return null;
  const known = all.filter((x) => x.s.start), first = Math.min(...all.map((x) => x.s.start?.t ?? x.s.points[0].t)), record = Math.min(...all.map((x) => x.s.points[0].t)), end = today + ahead * YEAR;
  const at = (t, path) => { let v = 0, n = 0; for (const { q, s } of all) { const x = valueAt(s, t, today, path); if (x) { v += x * q; n += q; } } return n ? (mean ? v / n : v) : 0; };
  const cut = Math.min(today, record), past = [], real = [], future = [];
  const steps = 60; if (cut - first > YEAR / 12) for (let i = 0; i <= steps; i++) { const t = first + (cut - first) * i / steps; past.push({ t, v: at(t) }); }
  for (const t of [...new Set([cut, ...all.flatMap((x) => x.s.points.map((p) => p.t)), today])].filter((t) => t <= today).sort((a, b) => a - b)) real.push({ t, v: at(t) });
  for (let i = 0; i <= 20; i++) { const t = today + (end - today) * i / 20; future.push({ t, v: at(t, "mid"), lo: at(t, "low"), hi: at(t, "high") }); }
  return { past, real, future, first, today, end, known: known.length, of: all.length, starts: all.length === 1 && all[0].s.start ? all[0].s.start : null, growth: all.length === 1 ? all[0].s : null };
}

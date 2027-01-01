// Esergo's valuation agent. Runs by itself every night (see the schedule in schema.sql) and:
//   1. notes what each new coin was worth the year it came out (its face value, in euros),
//   2. fetches today's gold and silver price,
//   3. moves every coin's value with real sales in the market and with the metal price,
//   4. records today's value of every coin and of the whole collection.
// It makes no Numista lookups: those are only for newly scanned coins.
const env = (k: string) => Deno.env.get(k) ?? "";
const GRADES = ["g", "vg", "f", "vf", "xf", "au", "unc"];
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

function admin(): Record<string, string> {
  let k = "";
  try { const v = Object.values(JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}"))[0]; if (typeof v === "string") k = v; } catch { /* older projects */ }
  k ||= env("SUPABASE_SERVICE_ROLE_KEY");
  return { apikey: k, "Content-Type": "application/json", ...(k.startsWith("sb_") ? {} : { Authorization: `Bearer ${k}` }) };
}
async function db(path: string, method = "GET", body?: unknown, prefer = "return=minimal"): Promise<any> {
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/${path}`, { method, headers: { ...admin(), Prefer: prefer }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); if (!r.ok) throw new Error(`database ${r.status}: ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : null;
}

/** The nightly schedule proves itself with a private key; the app with your sign-in. Returns whose coins to do, or null. */
async function caller(req: Request): Promise<{ user: string | null } | null> {
  const key = req.headers.get("x-agent-key");
  if (key) { const [row] = await db("agent_key?select=token&id=eq.1"); return row?.token && row.token === key ? { user: null } : null; }
  const auth = req.headers.get("Authorization"); if (!auth) return null;
  const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, { headers: { Authorization: auth, apikey: req.headers.get("apikey") || env("SUPABASE_ANON_KEY") } });
  return r.ok ? { user: (await r.json()).id } : null;
}

// ---------- what a coin was worth when it came out ----------
// Countries that joined the euro: the fixed official rate. [issuer, rate, year before which 100 old units made 1 new one]
const FIXED: [RegExp, number, number?][] = [[/ital|san marino|vatican/, 1936.27], [/belg|luxemb/, 40.3399], [/franc|monaco/, 6.55957, 1960], [/german/, 1.95583], [/netherl/, 2.20371], [/spain/, 166.386],
  [/portug/, 200.482], [/austria/, 13.7603], [/finland/, 5.94573, 1963], [/ireland/, .787564], [/greece/, 340.75], [/sloven/, 239.64], [/slovak/, 30.126], [/cyprus/, .585274], [/malta/, .4293], [/eston/, 15.6466], [/latvia/, .702804], [/lithuan/, 3.4528], [/croatia/, 7.5345], [/bulgaria/, 1.95583, 0]];
// Others: the market rate. [issuer, currency code, first year of today's currency]
const MARKET: [RegExp, string, number][] = [[/united kingdom|great britain|england/, "GBP", 0], [/united states/, "USD", 0], [/switzerl/, "CHF", 0], [/sweden/, "SEK", 0], [/denmark/, "DKK", 0], [/norway/, "NOK", 0], [/iceland/, "ISK", 1981],
  [/poland/, "PLN", 1995], [/czech/, "CZK", 1993], [/hungary/, "HUF", 1946], [/romania/, "RON", 2005], [/turk/, "TRY", 2005], [/japan/, "JPY", 1950], [/china/, "CNY", 1955], [/hong kong/, "HKD", 0], [/canada/, "CAD", 0], [/australia/, "AUD", 1966], [/new zealand/, "NZD", 1967],
  [/india$/, "INR", 1957], [/indonesia/, "IDR", 1966], [/malaysia/, "MYR", 1967], [/singapore/, "SGD", 1967], [/thailand/, "THB", 0], [/korea/, "KRW", 1962], [/philippin/, "PHP", 1967], [/south africa/, "ZAR", 1961], [/israel/, "ILS", 1986], [/brazil/, "BRL", 1994], [/mexico/, "MXN", 1993]];

export async function faceValue(country: string, unit: string, amount: number, year: number): Promise<number | null> {
  if (!(amount > 0) || !(year > 0)) return null;
  const c = country.toLowerCase();
  if (/^euro/i.test(unit)) return amount;
  if (/democratic/.test(c) && /german|korea/.test(c)) return null; // no usable rate
  const f = FIXED.find(([r]) => r.test(c));
  if (f) return amount / f[1] / (f[2] && year < f[2] ? 100 : 1);
  const m = MARKET.find(([r]) => r.test(c)); if (!m || year < m[2]) return null;
  for (const y of [...new Set([Math.max(year, 1950), 1999, 2005, 2015])].filter((y) => y >= year || y === Math.max(year, 1950))) { // the first year with a known rate
    try {
      const date = y >= new Date().getUTCFullYear() ? "" : `date=${y}-06-30&`;
      const r = await fetch(`https://api.frankfurter.dev/v2/rates?${date}base=${m[1]}&quotes=EUR`, { signal: AbortSignal.timeout(10_000) });
      const rate = r.ok ? (await r.json())?.[0]?.rate : 0; if (rate > 0) return amount * rate;
    } catch { /* try the next year */ }
  }
  return null;
}

const SUB = /^(cents?|centimes?|centesim[oi]|c[eé]ntimos?|centavos?|pfennigs?|öre|øre|ore|groszy?|grosze|hal[eé]r[eůu]?|kopeks?|kopecks?|fen|stotink[ai]|stotinov|bani?|filler|fillér|rappen|penni[aä]?)$/i;
/** "100 Lire" with currency "Lira (Italy)" gives 100; "50 Centimes" gives 0.5; anything unclear gives null. */
export function amountOf(denomination: string, currency: string): number | null {
  const m = (denomination ?? "").trim().replace(",", ".").match(/^(\d+(?:\.\d+)?|\d+\/\d+)\s+(?:euro\s+)?(\S+)/i); if (!m) return null;
  const [x, y] = m[1].split("/").map(Number), n = y ? x / y : x, unit = m[2].toLowerCase(), cur = (currency ?? "").toLowerCase();
  if (SUB.test(unit)) return n / 100;
  return cur && unit.slice(0, 3) === cur.slice(0, 3) ? n : null;
}

const OUNCE = 31.1034768;
/** Today's metal prices in euros per gram. Asked for once a day; the last known price stands in when the source is silent. */
async function metals(today: string): Promise<Record<string, number>> {
  const known = await db("metal_days?select=metal,day,eur_g&order=day.desc&limit=2"), out: Record<string, number> = {};
  for (const m of known) out[m.metal] ??= Number(m.eur_g);
  if (known.length === 2 && known.every((m: any) => m.day === today)) return out;
  try {
    const r = await fetch("https://xaus.com/api/v1/spot?currency=EUR&compact=1", { signal: AbortSignal.timeout(10_000) }), b = await r.json();
    const gold = Number(b.xau?.price) / OUNCE, silver = Number(b.silver_usd_oz) * Number(b.fx_rate) / OUNCE;
    // A price that jumps by more than a third in a day is a fault, not news.
    const fine = (v: number, old?: number) => v > 0 && v < 10_000 && (!old || (v / old > .67 && v / old < 1.5));
    if (!r.ok || b.stale || b.xau?.currency !== "EUR" || !fine(gold, out.gold) || !fine(silver, out.silver)) throw new Error(`unusable answer ${r.status}`);
    await db("metal_days?on_conflict=metal,day", "POST", [{ metal: "gold", day: today, eur_g: +gold.toFixed(4) }, { metal: "silver", day: today, eur_g: +silver.toFixed(4) }], "resolution=merge-duplicates");
    return { gold, silver };
  } catch (e) { console.error("metal prices", (e as Error).message); return out; }
}

const middle = (l: number[]) => { const s = [...l].sort((a, b) => a - b), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
/** Real sales first (at least three in a similar condition), then the coin's own estimate, never below its metal. Null: leave it. */
export function worth(c: any, sales: any[], metal: Record<string, number>) {
  if (c.value_source === "manual") return null;
  const at = GRADES.indexOf(c.grade), near = sales.filter((s) => at < 0 || Math.abs(GRADES.indexOf(s.grade) - at) <= 1).slice(0, 5).map((s) => Number(s.eur)), r = (n: number) => Math.round(n * 100) / 100;
  let v: any = null;
  if (near.length >= 3) v = { value_eur: r(middle(near)), value_low: Math.min(...near), value_high: Math.max(...near), value_source: "market" };
  const melt = r((metal[c.details?.precious] ?? 0) * (Number(c.details?.fine_g) || 0));
  const base = v ?? (c.value_source === "metal" || c.value_source === "market" ? estimate(c) : null);
  if (melt > 0 && melt > (base?.value_eur ?? c.value_eur ?? 0)) return { value_eur: melt, value_low: melt, value_high: Math.max(melt, base?.value_high ?? c.value_high ?? 0), value_source: "metal" };
  return base;
}
/** Same rule as the app: the estimate at the coin's grade, or the nearest grade that has one. */
function estimate(c: any) {
  const p = c.prices ?? {}, have = GRADES.filter((g) => p[g] > 0), at = GRADES.indexOf(c.grade); if (!have.length || at < 0) return null;
  const best = have.reduce((a, b) => Math.abs(GRADES.indexOf(b) - at) < Math.abs(GRADES.indexOf(a) - at) ? b : a), near = [...GRADES.slice(Math.max(0, at - 1), at + 2).filter((g) => p[g] > 0).map((g) => p[g]), p[best]];
  return { value_eur: p[best], value_low: Math.min(...near), value_high: Math.max(...near), value_source: "estimate" };
}

async function run(user: string | null) {
  const mine = user ? `&user_id=eq.${user}` : "", today = new Date().toISOString().slice(0, 10), done = { started: 0, moved: 0, recorded: 0, note: "" };
  if (!user) await db("rpc/market_tidy", "POST", {});
  const coins: any[] = [];
  for (let at = 0; ; at += 1000) { const part = await db(`coins?select=id,user_id,country,denomination,currency,coin_key,year,grade,quantity,prices,details,value_eur,value_high,value_source&sold_at=is.null&order=id&offset=${at}&limit=1000${mine}`); coins.push(...part); if (part.length < 1000) break; }
  const started = new Set<string>();
  for (let at = 0; ; at += 1000) { const part = await db(`coin_values?select=coin_id&kind=eq.issue&order=id&offset=${at}&limit=1000${mine}`); part.forEach((r: any) => started.add(r.coin_id)); if (part.length < 1000) break; }

  // 1. New coins: their value the year they came out. A row without a value means "looked, not known".
  for (const c of coins.filter((c) => !started.has(c.id) && c.year > 0).slice(0, 60)) {
    try {
      const n = amountOf(c.denomination, c.currency), eur = n ? await faceValue(c.country ?? "", c.currency ?? "", n, c.year) : null;
      await db("coin_values?on_conflict=coin_id,day,kind", "POST", { user_id: c.user_id, coin_id: c.id, day: `${String(c.year).padStart(4, "0")}-01-01`, kind: "issue", eur }, "resolution=merge-duplicates");
      done.started++;
    } catch (e) { done.note = (e as Error).message; }
  }

  // 2 and 3. Metal prices, real sales, and what they mean for each coin.
  const metal = await metals(today), sales = new Map<string, any[]>();
  const since = new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10);
  for (const s of await db(`sales?select=coin_key,eur,grade&day=gte.${since}&order=id.desc&limit=1000`)) sales.set(s.coin_key, [...(sales.get(s.coin_key) ?? []), s]);
  for (const c of coins) {
    const v = worth(c, sales.get(c.coin_key) ?? [], metal); if (!v || (v.value_eur === Number(c.value_eur) && v.value_source === c.value_source)) continue;
    await db(`coins?id=eq.${c.id}`, "PATCH", v); Object.assign(c, v); done.moved++;
  }

  // 4. Record today.
  const rows = coins.filter((c) => c.value_eur != null).map((c) => ({ user_id: c.user_id, coin_id: c.id, day: today, kind: "price", eur: Number(c.value_eur) }));
  const last = new Map<string, number>();
  for (const r of await db(`coin_values_latest?select=coin_id,eur${mine}`)) last.set(r.coin_id, Number(r.eur));
  const changed = rows.filter((r) => last.get(r.coin_id) !== r.eur); // a point only when something changed keeps years of history small
  for (let i = 0; i < changed.length; i += 500) await db("coin_values?on_conflict=coin_id,day,kind", "POST", changed.slice(i, i + 500), "resolution=merge-duplicates");
  done.recorded = changed.length;
  const sums = new Map<string, any>();
  for (const c of coins) { const s = sums.get(c.user_id) ?? { user_id: c.user_id, day: today, total: 0, pieces: 0, kinds: 0 }; s.total += (Number(c.value_eur) || 0) * c.quantity; s.pieces += c.quantity; s.kinds++; sums.set(c.user_id, s); }
  if (sums.size) await db("collection_values?on_conflict=user_id,day", "POST", [...sums.values()].map((s) => ({ ...s, total: Math.round(s.total * 100) / 100 })), "resolution=merge-duplicates");
  return done;
}

export async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const who = req.method === "POST" ? await caller(req) : null;
    if (!who) return reply({ error: "Not allowed." }, 401);
    const done = await run(who.user); console.log("valuer", who.user ? "app" : "night", JSON.stringify(done)); return reply(done);
  } catch (e) { console.error("valuer", (e as Error).message); return reply({ error: "The valuation didn't finish. Check the logs." }, 500); }
}
Deno.serve(handler);

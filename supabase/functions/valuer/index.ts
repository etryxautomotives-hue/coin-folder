// Esergo's valuation agent. Runs by itself every night (see the schedule in schema.sql) and:
//   1. notes what each new coin was worth the year it came out (its face value, in euros),
//   2. refreshes the oldest prices from Numista, a few per night so the free limit is never used up,
//   3. records today's value of every coin and of the whole collection.
// Only real figures are stored. Estimates are drawn by the app and always marked as estimates.
const env = (k: string) => Deno.env.get(k) ?? "";
const plain = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
function typedKey(k: string): string {
  if (env(k)) return env(k).trim();
  try {
    for (const [n, v] of Object.entries(Deno.env.toObject())) if (plain(n).length >= 9 && plain(k).endsWith(plain(n)) && v) return v.trim();
  } catch { /* names can't be listed here */ }
  return "";
}
const DAY = 86_400_000, PER_NIGHT = 25, FRESH_DAYS = 28;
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

class Limit extends Error {}
async function numista(path: string, fresh = false): Promise<any> {
  if (!fresh) { const [hit] = await db(`numista_cache?select=body&path=eq.${encodeURIComponent(path)}`); if (hit) return hit.body; }
  const key = typedKey("NUMISTA_API_KEY"); if (!key) throw new Limit("no Numista key");
  const r = await fetch(`https://api.numista.com/v3${path}`, { headers: { "Numista-API-Key": key }, signal: AbortSignal.timeout(20_000) });
  if ([401, 403, 429].includes(r.status)) throw new Limit(`Numista ${r.status}`);
  if (!r.ok) return null;
  const body = await r.json();
  await db("numista_cache?on_conflict=path", "POST", { path, body, fetched_at: new Date().toISOString() }, "resolution=merge-duplicates");
  return body;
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

/** Same rule as the app: the price at the coin's grade, or the nearest grade that has one. */
export function priceFor(prices: Record<string, number>, grade: string | null, face: number | null) {
  const have = GRADES.filter((g) => prices?.[g] > 0), at = GRADES.indexOf(grade ?? ""); let v: any = { value_eur: null, value_low: null, value_high: null, value_source: null };
  if (have.length && at >= 0) {
    const best = have.reduce((a, b) => Math.abs(GRADES.indexOf(b) - at) < Math.abs(GRADES.indexOf(a) - at) ? b : a);
    const near = [...GRADES.slice(Math.max(0, at - 1), at + 2).filter((g) => prices[g] > 0).map((g) => prices[g]), prices[best]];
    v = { value_eur: prices[best], value_low: Math.min(...near), value_high: Math.max(...near), value_source: "numista" };
  }
  if (face && face > 0 && (v.value_eur ?? 0) < face) v = { value_eur: face, value_low: face, value_high: Math.max(face, v.value_high ?? 0), value_source: "face" };
  return v;
}

async function run(user: string | null) {
  const mine = user ? `&user_id=eq.${user}` : "", today = new Date().toISOString().slice(0, 10), done = { started: 0, refreshed: 0, recorded: 0, note: "" };
  const coins: any[] = [];
  for (let at = 0; ; at += 1000) { const part = await db(`coins?select=id,user_id,country,year,grade,quantity,prices,details,value_eur,value_source,numista_type_id,numista_issue_id&order=id&offset=${at}&limit=1000${mine}`); coins.push(...part); if (part.length < 1000) break; }
  const started = new Set<string>();
  for (let at = 0; ; at += 1000) { const part = await db(`coin_values?select=coin_id&kind=eq.issue&order=id&offset=${at}&limit=1000${mine}`); part.forEach((r: any) => started.add(r.coin_id)); if (part.length < 1000) break; }

  // 1. New coins: their value the year they came out. A row without a value means "looked, not known".
  for (const c of coins.filter((c) => !started.has(c.id) && c.year > 0).slice(0, 60)) {
    try {
      const type = c.numista_type_id ? await numista(`/types/${c.numista_type_id}?lang=en`) : null;
      const eur = type ? await faceValue(type.issuer?.name ?? c.country ?? "", type.value?.currency?.name ?? "", Number(type.value?.numeric_value), c.year) : null;
      await db("coin_values?on_conflict=coin_id,day,kind", "POST", { user_id: c.user_id, coin_id: c.id, day: `${String(c.year).padStart(4, "0")}-01-01`, kind: "issue", eur }, "resolution=merge-duplicates");
      done.started++;
    } catch (e) { done.note = (e as Error).message; if (e instanceof Limit) break; }
  }

  // 2. Refresh the oldest prices. Only at night, so your own scans keep most of the free lookups.
  if (!user) {
    const seen = new Map<string, any[]>();
    for (const c of coins) if (c.numista_type_id && c.numista_issue_id) { const p = `/types/${c.numista_type_id}/issues/${c.numista_issue_id}/prices?currency=EUR&lang=en`; seen.set(p, [...(seen.get(p) ?? []), c]); }
    const old = await db(`numista_cache?select=path,fetched_at&path=like.*prices*&fetched_at=lt.${new Date(Date.now() - FRESH_DAYS * DAY).toISOString()}&order=fetched_at&limit=500`);
    for (const { path } of old.filter((o: any) => seen.has(o.path)).slice(0, PER_NIGHT)) {
      try {
        const body = await numista(path, true); if (body?.currency !== "EUR") continue;
        const prices: Record<string, number> = {}; for (const x of body.prices ?? []) if (GRADES.includes(x.grade) && x.price > 0) prices[x.grade] = x.price;
        if (!Object.keys(prices).length) continue; // never replace a known price with nothing
        for (const c of seen.get(path)!) {
          const v = c.value_source === "manual" ? {} : priceFor(prices, c.grade, c.details?.face_eur ?? null);
          await db(`coins?id=eq.${c.id}`, "PATCH", { prices, ...v }); Object.assign(c, { prices, ...v });
        }
        done.refreshed++;
      } catch (e) { done.note = (e as Error).message; if (e instanceof Limit) break; }
    }
  }

  // 3. Record today.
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

// deno test --allow-env tests/function.test.ts   (Gemini, Numista and Supabase are simulated)
const calls: string[] = []; const cache = new Map<string, any>();
let mode = "";
for (const [k, v] of Object.entries({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_SECRET_KEYS: '{"default":"sb_secret_x"}', GEMINI_API_KEY: "g", NUMISTA_API_KEY: "n", ALLOWED_EMAIL: "Me@x.be" })) Deno.env.set(k, v);
const J = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s });
const says = (o: unknown) => J({ candidates: [{ content: { parts: [{ text: JSON.stringify(o) }] } }] });
const types = [
  { id: 1, title: "100 Lire (Minerva)", issuer: { name: "Italy" }, min_year: 1955, max_year: 1989 },
  { id: 2, title: "100 Lire (F.A.O.)", issuer: { name: "Italy" }, min_year: 1979, max_year: 1979 },
  { id: 3, title: "100 Francs", issuer: { name: "France" }, min_year: 1982, max_year: 2001 }];
const coin = { index: 0, is_coin: true, same_coin: true, front_box: [100, 100, 900, 900], country: "Italy", denomination: "100 Lire", currency: "Lira", year: 1979, year_text: "1979", mint_mark: "R", metal: "Steel", subject: "FAO cow and calf", inscriptions: "", search_terms: "100 lire fao", confidence: .9, grade: "vf", grade_confidence: .7, grade_notes: "Wear on the cheek." };
globalThis.fetch = (async (u: any, o: any = {}) => {
  const url = new URL(String(u)); calls.push(url.hostname + url.pathname);
  if (url.pathname === "/auth/v1/user") return o.headers.Authorization === "Bearer ok" ? J({ email: "me@x.be" }) : o.headers.Authorization === "Bearer other" ? J({ email: "z@x.be" }) : J({}, 401);
  if (url.pathname.endsWith("numista_cache")) {
    if (o.method === "POST") { const b = JSON.parse(o.body); cache.set(b.path, b); return J(null, 201); }
    const hit = cache.get(url.searchParams.get("path")!.slice(3)); return J(hit ? [hit] : []);
  }
  if (url.hostname.startsWith("generative")) {
    if (mode === "429" || (mode === "fallback" && url.pathname.includes("3.8"))) return J({}, 429);
    const body = JSON.parse(o.body), t = body.contents[0].parts[0].text;
    if (t.startsWith("Two photos")) return says({ a: [{ box_2d: [0, 0, 100, 100] }, { box_2d: [5] }], b: [{ box_2d: [0, 0, 100, 100] }] });
    if (t.startsWith("Match")) return says([{ index: 0, id: mode === "badid" ? 999 : 2 }]);
    return says([coin]);
  }
  if (mode === "numista429") return J({}, 429);
  if (url.pathname === "/v3/types") return J({ types });
  if (url.pathname.endsWith("/prices")) return J({ currency: "EUR", prices: [{ grade: "f", price: .2 }, { grade: "vf", price: .5 }, { grade: "unc", price: 4 }] });
  if (url.pathname.endsWith("/issues")) return J([{ id: 7, year: 1979, gregorian_year: 1979, mint_letter: "R", mintage: 78340000 }, { id: 8, year: 1980, gregorian_year: 1980 }]);
  return J({ ...types.find((t) => t.id === Number(url.pathname.split("/").pop())), value: { text: "100 Lire", numeric_value: 100, currency: { name: "Lira" } }, composition: { text: "Acmonital" }, weight: 8, size: 27.8, demonetization: { is_demonetized: true } });
}) as any;
let handler: any; (Deno as any).serve = () => {};
({ handler } = await import("../supabase/functions/scan/index.ts"));
const { score, pickIssue } = await import("../supabase/functions/scan/index.ts");
const post = async (b: unknown, token = "ok") => { const r = await handler(new Request("https://f/", { method: "POST", headers: { Authorization: "Bearer " + token }, body: JSON.stringify(b) })); return { s: r.status, b: await r.json() }; };
const eq = (a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} != ${JSON.stringify(b)}`); };
const img = { data: "abc" }, one = { action: "identify", coins: [{ front: img, back: img }] };

Deno.test("only the owner gets in", async () => { eq((await post(one, "no")).s, 401); eq((await post(one, "other")).s, 403); });
Deno.test("identify, grade, match, price", async () => {
  const c = (await post(one)).b.coins[0];
  eq([c.numista_type_id, c.numista_issue_id, c.grade, c.prices.vf, c.currency, c.warning], [2, 7, "vf", .5, "Lira (Italy)", null]);
});
Deno.test("a repeat coin costs no Numista calls", async () => { calls.length = 0; await post(one); eq(calls.filter((c) => c.includes("api.numista")).length, 0); });
Deno.test("falls back to the second model, then reports the limit", async () => { mode = "fallback"; eq((await post(one)).s, 200); mode = "429"; const r = await post(one); eq([r.s, r.b.code], [429, "rate_limited"]); mode = ""; });
Deno.test("an id that was not offered is ignored", async () => { mode = "badid"; eq([1, 2].includes((await post(one)).b.coins[0].numista_type_id), true); mode = ""; });
Deno.test("Numista limit still returns the coin and grade", async () => { cache.clear(); mode = "numista429"; const c = (await post(one)).b.coins[0]; eq([c.country, c.grade, c.prices, !!c.warning], ["Italy", "vf", {}, true]); mode = ""; });
Deno.test("no price for a year that isn't listed", () => { eq(pickIssue([{ id: 1, gregorian_year: 1980 }], { year: 1979 }), null); });
Deno.test("plural units and country decide the score", () => { const c = { country: "Belgium", denomination: "50 cents", year: 1999 }; const t = (n: string, i: string) => ({ title: n, issuer: { name: i }, min_year: 1999, max_year: 2006 }); if (score(c, t("50 Euro Cent", "Belgium")) <= score(c, t("50 Euro Cent", "France"))) throw 1; });
Deno.test("bad input is refused", async () => { eq((await post({ action: "identify", coins: [] })).s, 400); eq((await post({ action: "identify", coins: [{ front: img }] })).s, 400); eq((await post({ action: "x" })).s, 400); });
Deno.test("PC results need no Gemini: close calls come back to the PC", async () => {
  cache.clear(); calls.length = 0; const r = (await post({ action: "lookup", by_pc: true, coin })).b.coin; const g = calls.filter((c) => c.startsWith("generative")).length;
  eq([g, r.choose ?? false, r.candidates.length > 0], [0, r.choose ?? false, true]);
  const d = (await post({ action: "lookup", coin, type_id: 2 })).b.coin; eq([d.numista_type_id, d.prices.vf, calls.filter((c) => c.startsWith("generative")).length], [2, .5, 0]);
});
Deno.test("another year of a known coin only costs its price", async () => {
  cache.clear(); const c = { ...coin, subject: "", year: 1979 }; await post({ action: "lookup", coin: c, type_id: 1 }); calls.length = 0;
  await post({ action: "lookup", coin: { ...c, year: 1980 }, type_id: 1 }); eq(calls.filter((x) => x.includes("api.numista")).length, 1);
});
Deno.test("when lookups run out the coin is marked for later", async () => { cache.clear(); mode = "numista429"; const c = (await post({ action: "lookup", by_pc: true, coin })).b.coin; eq([c.details.pending, c.grade], [true, "vf"]); mode = ""; });
Deno.test("without a Gemini key the app is told to start the PC", async () => { Deno.env.delete("GEMINI_API_KEY"); eq((await post(one)).b.code, "pc_off"); Deno.env.set("GEMINI_API_KEY", "g"); });
Deno.test("without ALLOWED_EMAIL only the fixed owner id gets in", async () => { Deno.env.delete("ALLOWED_EMAIL"); eq((await post(one)).s, 403); Deno.env.set("ALLOWED_EMAIL", "me@x.be"); });
Deno.test("without a Numista key the coin is still read", async () => { cache.clear(); Deno.env.delete("NUMISTA_API_KEY"); const c = (await post(one)).b.coins[0]; eq([c.country, c.year, c.details.pending], ["Italy", 1979, true]); Deno.env.set("NUMISTA_API_KEY", "n"); });
Deno.test("keys saved under a slightly wrong name still work", async () => {
  cache.clear(); Deno.env.delete("GEMINI_API_KEY"); Deno.env.delete("NUMISTA_API_KEY"); Deno.env.set("Gemini API Key", "g\n"); Deno.env.set("UMISTA_API_KEY", "n");
  const c = (await post(one)).b.coins[0]; eq([c.year, c.prices.vf], [1979, .5]);
  Deno.env.delete("Gemini API Key"); Deno.env.delete("UMISTA_API_KEY"); Deno.env.set("GEMINI_API_KEY", "g"); Deno.env.set("NUMISTA_API_KEY", "n");
});
Deno.test("a slow model hands over to the lighter one, and an unknown setting is dropped", async () => {
  const real = globalThis.fetch; const seen: string[] = [];
  globalThis.fetch = (async (u: any, o: any = {}) => {
    if (!String(u).includes("generative")) return real(u, o);
    const cfg = JSON.parse(o.body).generationConfig; seen.push((String(u).includes("3.8") ? "big" : "light") + (cfg.thinkingConfig ? "+low" : ""));
    if (String(u).includes("3.8")) throw new DOMException("slow", "TimeoutError");
    return cfg.thinkingConfig ? J({}, 400) : real(u, o);
  }) as any;
  try { const c = (await post(one)).b.coins[0]; eq([c.year, seen[0], seen[1], seen[2]], [1979, "big+low", "light+low", "light"]); } finally { globalThis.fetch = real; }
});

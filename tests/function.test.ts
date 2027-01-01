// deno test --allow-env tests/function.test.ts   (Gemini, Numista and Supabase are simulated)
const calls: string[] = []; 
let mode = ""; const quota: any[] = []; let allow = true, boss = true; const cf: any[] = [];
for (const [k, v] of Object.entries({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_SECRET_KEYS: '{"default":"sb_secret_x"}', GEMINI_API_KEY: "g", NUMISTA_API_KEY: "n" })) Deno.env.set(k, v);
const J = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s });
const says = (o: unknown) => J({ candidates: [{ content: { parts: [{ text: JSON.stringify(o) }] } }] });
const types = [
  { id: 1, title: "100 Lire (Minerva)", issuer: { name: "Italy" }, min_year: 1955, max_year: 1989 },
  { id: 2, title: "100 Lire (F.A.O.)", issuer: { name: "Italy" }, min_year: 1979, max_year: 1979 },
  { id: 3, title: "100 Francs", issuer: { name: "France" }, min_year: 1982, max_year: 2001 }];
const coin = { index: 0, is_coin: true, same_coin: true, front_box: [100, 100, 900, 900], country: "Italy", denomination: "100 Lire", currency: "Lira", year: 1979, year_text: "1979", mint_mark: "R", metal: "Steel", subject: "FAO cow and calf", inscriptions: "", search_terms: "100 lire fao", confidence: .9, grade: "vf", grade_confidence: .7, grade_notes: "Wear on the cheek.", name: "100 Lire, FAO", price_f: .2, price_vf: .6, price_unc: 5, precious: "none", fine_g: 0 };
globalThis.fetch = (async (u: any, o: any = {}) => {
  const url = new URL(String(u)); calls.push(url.hostname + url.pathname);
  if (url.pathname === "/auth/v1/user") return o.headers.Authorization === "Bearer ok" ? J({ id: "me" }) : o.headers.Authorization === "Bearer other" ? J({ id: "other" }) : J({}, 401);
  if (url.pathname.endsWith("/rpc/use_quota")) { const b = JSON.parse(o.body); quota.push([b.p_user, b.p_kind, b.p_n]); return J(b.p_user === "me" && allow); }
  if (url.pathname.endsWith("/rest/v1/members")) return J([{ role: boss ? "owner" : "tester" }]);
  if (url.hostname === "api.cloudflare.com") { cf.push(JSON.parse(o.body)); return J({ choices: [{ message: { content: "```json\n" + JSON.stringify({ list: [coin] }) + "\n```" } }] }); }
  if (url.pathname.endsWith("/rpc/use_numista")) return J(mode !== "month");
  if (url.pathname.endsWith("numista_cache")) throw new Error("nothing may be cached");
  if (url.hostname.startsWith("generative")) {
    if (mode === "429" || (mode === "fallback" && url.pathname.includes("lite"))) return J({}, 429);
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

Deno.test("only members with scans left get in", async () => {
  eq((await post(one, "no")).s, 401); let r = await post(one, "other"); eq([r.s, r.b.code], [429, "limit"]); allow = false; eq((await post(one)).b.code, "limit"); allow = true;
  quota.length = 0; await post(one); eq(quota, [["me", "scans", 1]]); mode = "429"; quota.length = 0; await post(one); eq(quota, [["me", "scans", 1], ["me", "scans", -1]]); mode = "";
});
Deno.test("the coin's own data and the catalogue's stay apart", async () => {
  const c = (await post(one)).b.coins[0];
  eq([c.title, c.currency, c.prices, c.numista_type_id, c.numista_issue_id, c.live.prices.vf, c.live.metal, c.live.years, c.warning], ["100 Lire, FAO", "Lira (Italy)", { f: .2, vf: .6, unc: 5 }, 2, 7, .5, "Acmonital", [1979, 1980], null]);
  eq([c.details, c.metal, "weight_g" in c, "mintage" in c], [{}, "Steel", false, false]); // nothing from the catalogue outside "live"
});
Deno.test("a scan stays within five catalogue requests", async () => { calls.length = 0; await post(one); const n = calls.filter((c) => c.includes("api.numista")).length; if (n > 5) throw new Error(String(n)); });
Deno.test("nonsense estimates are dropped, silver and euros are understood", async () => {
  const look = async (o: any) => (await post({ action: "lookup", by_pc: true, coin: { ...coin, ...o } })).b.coin;
  eq((await look({ price_f: 9 })).prices, {}); eq((await look({ price_f: 0, price_vf: 0, price_unc: 0 })).prices, {});
  eq((await look({ precious: "silver", fine_g: 9.2 })).details, { precious: "silver", fine_g: 9.2 }); eq((await look({ precious: "silver", fine_g: 99999 })).details, {});
  eq((await look({ denomination: "20 Euro Cent", currency: "Euro" })).details, { face_eur: .2 }); eq((await look({ denomination: "2 Euro", currency: "Euro" })).currency, "Euro");
});
Deno.test("looking up any coin", async () => { const r = (await post({ action: "search", q: "italy 100 lire 1979" })).b; eq([r.year, r.coins.length, r.coins[0].id], [1979, 3, 1]); eq((await post({ action: "search", q: "1" })).s, 400); });
Deno.test("falls back to the second model, then reports the limit", async () => { mode = "fallback"; eq((await post(one)).s, 200); mode = "429"; const r = await post(one); eq([r.s, r.b.code], [429, "rate_limited"]); mode = ""; });
Deno.test("an id that was not offered is ignored", async () => { mode = "badid"; eq([1, 2].includes((await post(one)).b.coins[0].numista_type_id), true); mode = ""; });
Deno.test("without catalogue lookups the coin is still read and valued", async () => { for (const m of ["numista429", "month"]) { mode = m; const c = (await post(one)).b.coins[0]; eq([c.country, c.grade, c.prices.vf, !!c.note, c.warning, c.live ?? null], ["Italy", "vf", .6, true, null, null]); } mode = ""; });
Deno.test("no price for a year that isn't listed", () => { eq(pickIssue([{ id: 1, gregorian_year: 1980 }], { year: 1979 }), null); });
Deno.test("plural units and country decide the score", () => { const c = { country: "Belgium", denomination: "50 cents", year: 1999 }; const t = (n: string, i: string) => ({ title: n, issuer: { name: i }, min_year: 1999, max_year: 2006 }); if (score(c, t("50 Euro Cent", "Belgium")) <= score(c, t("50 Euro Cent", "France"))) throw 1; });
Deno.test("bad input is refused", async () => { eq((await post({ action: "identify", coins: [] })).s, 400); eq((await post({ action: "identify", coins: [{ front: img }] })).s, 400); eq((await post({ action: "x" })).s, 400); });
Deno.test("PC results need no Gemini: close calls come back to the PC", async () => {
  calls.length = 0; const r = (await post({ action: "lookup", by_pc: true, coin })).b.coin; const g = calls.filter((c) => c.startsWith("generative")).length;
  eq([g, r.choose ?? false, r.candidates.length > 0], [0, r.choose ?? false, true]);
  const d = (await post({ action: "lookup", coin, type_id: 2 })).b.coin; eq([d.numista_type_id, d.live.prices.vf, calls.filter((c) => c.startsWith("generative")).length], [2, .5, 0]);
});
Deno.test("without a Gemini key the app is told there is no reader", async () => { Deno.env.delete("GEMINI_API_KEY"); eq((await post(one)).b.code, "no_reader"); Deno.env.set("GEMINI_API_KEY", "g"); });
Deno.test("without a Numista key the coin is still read", async () => { Deno.env.delete("NUMISTA_API_KEY"); const c = (await post(one)).b.coins[0]; eq([c.country, c.year, !!c.note], ["Italy", 1979, true]); Deno.env.set("NUMISTA_API_KEY", "n"); });
Deno.test("keys saved under a slightly wrong name still work", async () => {
  Deno.env.delete("GEMINI_API_KEY"); Deno.env.delete("NUMISTA_API_KEY"); Deno.env.set("Gemini API Key", "g\n"); Deno.env.set("UMISTA_API_KEY", "n");
  const c = (await post(one)).b.coins[0]; eq([c.year, c.live.prices.vf], [1979, .5]);
  Deno.env.delete("Gemini API Key"); Deno.env.delete("UMISTA_API_KEY"); Deno.env.set("GEMINI_API_KEY", "g"); Deno.env.set("NUMISTA_API_KEY", "n");
});
Deno.test("a slow model hands over to the next one, and an unknown setting is dropped", async () => {
  const real = globalThis.fetch; const seen: string[] = [];
  globalThis.fetch = (async (u: any, o: any = {}) => {
    if (!String(u).includes("generative")) return real(u, o);
    const cfg = JSON.parse(o.body).generationConfig; seen.push((String(u).includes("lite") ? "light" : "big") + (cfg.thinkingConfig ? "+low" : ""));
    if (String(u).includes("lite")) throw new DOMException("slow", "TimeoutError");
    return cfg.thinkingConfig ? J({}, 400) : real(u, o);
  }) as any;
  try { const c = (await post(one)).b.coins[0]; eq([c.year, seen[0], seen[1], seen[2]], [1979, "light+low", "big+low", "big"]); } finally { globalThis.fetch = real; }
});
Deno.test("members' photos never go to a free Gemini key", async () => {
  boss = false; calls.length = 0; quota.length = 0; eq((await post(one)).b.code, "no_reader"); eq([calls.some((c) => c.startsWith("generative")), quota.at(-1)], [false, ["me", "scans", -1]]); eq((await post({ action: "readers" })).b, { you: false, members: false });
  Deno.env.set("CLOUDFLARE_ACCOUNT_ID", "a"); Deno.env.set("CLOUDFLARE_AI_TOKEN", "t"); calls.length = 0; const c = (await post(one)).b.coins[0];
  eq([c.title, calls.some((c) => c.startsWith("generative")), cf[0].messages[0].content.filter((p: any) => p.type === "image_url").length, cf[0].response_format.json_schema.schema.properties.list.type], ["100 Lire, FAO", false, 2, "array"]);
  boss = true; mode = "429"; eq((await post(one)).b.coins[0].title, "100 Lire, FAO"); mode = ""; boss = false; Deno.env.set("GEMINI_BILLING", "On"); calls.length = 0; await post(one); eq(calls.some((c) => c.startsWith("generative")), true);
  for (const k of ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_AI_TOKEN", "GEMINI_BILLING"]) Deno.env.delete(k); boss = true;
});

Deno.test("cloudflare reads each coin on its own, and finds keys in a pasted example", async () => {
  const id = "0123456789abcdef".repeat(2), tok = "cfut_" + "x".repeat(40); boss = false; mode = ""; cf.length = 0;
  Deno.env.set("PASTED", `curl \\\n https://api.cloudflare.com/client/v4/accounts/${id}/ai/run/x -H "Authorization: Bearer ${tok}" -d '{}'`);
  const r = await post({ ...one, coins: [one.coins[0], one.coins[0], one.coins[0]] }); Deno.env.delete("PASTED"); boss = true;
  const seen = cf.filter((c) => c.messages[0].content.some((p: any) => p.type === "image_url"));
  eq([r.b.coins.length, r.b.coins.every((c: any) => c.is_coin), seen.length, seen[1].messages[0].content[1].text], [3, true, 3, "Coin 1, front:"]);
});

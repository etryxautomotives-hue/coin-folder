// deno test --no-check --allow-env tests/valuer.test.ts   (database, Numista and exchange rates are simulated)
for (const [k, v] of Object.entries({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_SECRET_KEYS: '{"default":"sb_secret_x"}', UMISTA_API_KEY: "n" })) Deno.env.set(k, v);
const J = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s });
let writes: any[] = [], priced = 0, limit = false;
const coin = (id: string, o = {}) => ({ id, user_id: "u", country: "Italy", year: 1979, grade: "vf", quantity: 2, prices: { vf: .5 }, details: {}, value_eur: .5, value_source: "numista", numista_type_id: 2, numista_issue_id: 7, ...o });
let coins: any[] = [];
globalThis.fetch = (async (u: any, o: any = {}) => {
  const url = new URL(String(u)), p = url.pathname, m = o.method ?? "GET";
  if (p === "/auth/v1/user") return o.headers.Authorization === "Bearer ok" ? J({ id: "u" }) : J({}, 401);
  if (url.hostname === "api.frankfurter.dev") return url.searchParams.get("date") === "1999-06-30" ? J([{ rate: .11 }]) : J([], 404);
  if (url.hostname === "api.numista.com") { priced++; return limit ? J({}, 429) : J({ currency: "EUR", prices: [{ grade: "vf", price: .9 }, { grade: "xf", price: 2 }] }); }
  const t = p.split("/").pop();
  if (m !== "GET") { writes.push([t, m, JSON.parse(o.body), url.search]); return new Response("", { status: 201 }); }
  if (t === "agent_key") return J([{ token: "night" }]);
  if (t === "coins") return J(url.searchParams.get("offset") === "0" ? coins : []);
  if (t === "coin_values" || t === "coin_values_latest") return J([]);
  if (t === "numista_cache") return url.search.includes("prices") ? J([{ path: "/types/2/issues/7/prices?currency=EUR&lang=en" }]) : J([{ body: { issuer: { name: "Italy" }, value: { numeric_value: 100, currency: { name: "Lira" } } } }]);
  return J([]);
}) as any;
(Deno as any).serve = () => {};
const { handler, faceValue, priceFor } = await import("../supabase/functions/valuer/index.ts");
const go = async (headers: any) => { writes = []; const r = await handler(new Request("https://f/", { method: "POST", headers })); return { s: r.status, b: await r.json() }; };
const eq = (a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} != ${JSON.stringify(b)}`); };
Deno.test("strangers can't start it", async () => { eq((await go({})).s, 401); eq((await go({ "x-agent-key": "guess" })).s, 401); eq((await go({ Authorization: "Bearer no" })).s, 401); });
Deno.test("the night run starts, refreshes and records", async () => {
  coins = [coin("a"), coin("b", { value_source: "manual", value_eur: 40 })]; const r = await go({ "x-agent-key": "night" });
  eq([r.b.started, r.b.refreshed, r.b.recorded], [2, 1, 2]); const issue = writes.find((w) => w[0] === "coin_values" && w[2].kind === "issue")[2]; eq([issue.day, issue.eur.toFixed(4)], ["1979-01-01", (100 / 1936.27).toFixed(4)]);
  const patch = writes.filter((w) => w[0] === "coins"); eq([patch[0][2].value_eur, patch[1][2].value_eur], [.9, undefined]); // your own value is left alone
  eq(writes.find((w) => w[0] === "collection_values")[2][0], { user_id: "u", day: new Date().toISOString().slice(0, 10), total: 81.8, pieces: 4, kinds: 2 });
});
Deno.test("the app only records, it never spends lookups on refreshing", async () => { priced = 0; coins = [coin("a")]; eq((await go({ Authorization: "Bearer ok" })).b.refreshed, 0); eq(priced, 0); });
Deno.test("a used-up limit still records today", async () => { limit = true; coins = [coin("a")]; const r = await go({ "x-agent-key": "night" }); eq([r.s, r.b.refreshed, r.b.recorded], [200, 0, 1]); limit = false; });
Deno.test("face values", async () => {
  const f = async (...a: any[]) => { const v = await (faceValue as any)(...a); return v && +v.toFixed(4); };
  eq([await f("Belgium", "Euro", 2, 2004), await f("France", "Franc", 100, 1955), await f("France", "Franc", 1, 1975), await f("Sweden", "Krona", 10, 1991), await f("Poland", "Zloty", 10, 1985), await f("Atlantis", "Shell", 1, 1990), await f("German Democratic Republic", "Mark", 1, 1980)], [2, .1524, .1524, 1.1, null, null, null]);
});
Deno.test("price rule matches the app", () => eq(priceFor({ f: 1, vf: 2, xf: 5 }, "vf", null), { value_eur: 2, value_low: 1, value_high: 5, value_source: "numista" }));

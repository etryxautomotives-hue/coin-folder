// deno test --no-check --allow-env tests/valuer.test.ts   (database, Numista and exchange rates are simulated)
for (const [k, v] of Object.entries({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_SECRET_KEYS: '{"default":"sb_secret_x"}' })) Deno.env.set(k, v);
const J = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s });
let writes: any[] = [], sales: any[] = [], metalDown = false, spot: any = { xau: { price: 3110.34768, currency: "EUR" }, silver_usd_oz: 62.2069536, fx_rate: .5 };
const coin = (id: string, o = {}) => ({ id, user_id: "u", country: "Italy", denomination: "100 Lire", currency: "Lira (Italy)", coin_key: "n2-1979", year: 1979, grade: "vf", quantity: 2, prices: { vf: .5 }, details: {}, value_eur: .5, value_source: "estimate", ...o });
let coins: any[] = [];
globalThis.fetch = (async (u: any, o: any = {}) => {
  const url = new URL(String(u)), p = url.pathname, m = o.method ?? "GET";
  if (p === "/auth/v1/user") return o.headers.Authorization === "Bearer ok" ? J({ id: "u" }) : J({}, 401);
  if (url.hostname === "api.frankfurter.dev") return url.searchParams.get("date") === "1999-06-30" ? J([{ rate: .11 }]) : J([], 404);
  if (url.hostname === "api.numista.com") throw new Error("the agent makes no Numista lookups");
  if (url.hostname === "xaus.com") return metalDown ? J({}, 503) : J(spot);
  const t = p.split("/").pop();
  if (m !== "GET") { writes.push([t, m, JSON.parse(o.body), url.search]); return new Response("", { status: 201 }); }
  if (t === "agent_key") return J([{ token: "night" }]);
  if (t === "coins") return J(url.searchParams.get("offset") === "0" ? coins : []);
  if (t === "coin_values" || t === "coin_values_latest") return J([]);
  if (t === "sales") return J(sales);
  return J([]);
}) as any;
(Deno as any).serve = () => {};
const { handler, faceValue, amountOf, worth } = await import("../supabase/functions/valuer/index.ts");
const go = async (headers: any) => { writes = []; const r = await handler(new Request("https://f/", { method: "POST", headers })); return { s: r.status, b: await r.json() }; };
const eq = (a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} != ${JSON.stringify(b)}`); };
Deno.test("strangers can't start it", async () => { eq((await go({})).s, 401); eq((await go({ "x-agent-key": "guess" })).s, 401); eq((await go({ Authorization: "Bearer no" })).s, 401); });
Deno.test("the night run tidies, starts, moves and records", async () => {
  coins = [coin("a"), coin("b", { value_source: "manual", value_eur: 40 }), coin("c", { quantity: 1, details: { precious: "silver", fine_g: 10 } })]; sales = []; const r = await go({ "x-agent-key": "night" });
  eq([r.b.started, r.b.moved, r.b.recorded, writes[0][0]], [3, 1, 3, "market_tidy"]); const issue = writes.find((w) => w[0] === "coin_values" && w[2].kind === "issue")[2]; eq([issue.day, issue.eur.toFixed(4)], ["1979-01-01", (100 / 1936.27).toFixed(4)]);
  eq(writes.find((w) => w[0] === "metal_days")[2].map((m: any) => m.eur_g), [100, 1]); eq(writes.filter((w) => w[0] === "coins").map((w) => w[2]), [{ value_eur: 10, value_low: 10, value_high: 10, value_source: "metal" }]);
  eq(writes.find((w) => w[0] === "collection_values")[2][0].total, 91);
});
Deno.test("a silent or absurd metal source changes nothing", async () => { metalDown = true; coins = [coin("a", { details: { precious: "silver", fine_g: 10 } })]; eq((await go({ "x-agent-key": "night" })).b.moved, 0); metalDown = false; const old = spot; spot = { ...old, silver_usd_oz: 1e9 }; eq((await go({ "x-agent-key": "night" })).b.moved, 0); spot = old; });
Deno.test("three sales in a similar condition set the value, your own value stays", () => {
  const s = (eur: number, grade = "vf") => ({ eur, grade }), c = coin("a");
  eq(worth(c, [s(3), s(9)], {}), null); eq(worth(c, [s(3), s(9), s(4), s(99, "unc")], {}), { value_eur: 4, value_low: 3, value_high: 9, value_source: "market" }); eq(worth(coin("a", { value_source: "manual" }), [s(3), s(9), s(4)], {}), null);
  eq(worth(coin("a", { value_source: "metal", value_eur: 9, details: { precious: "silver", fine_g: 1 } }), [], { silver: .1 })!.value_source, "estimate");
});
Deno.test("denominations", () => { eq(["100 Lire|Lira (Italy)", "50 Centimes|Franc (France)", "10 Kronor|Krona (Sweden)", "20 Euro Cent|Euro", "2 Euro, Dante|Euro", "1 Shell|Franc", "Ducat|Lira", "1/2 Franc|Franc"].map((x) => amountOf(...x.split("|") as [string, string])), [100, .5, 10, .2, 2, null, null, .5]); });
Deno.test("from the app it only does your coins", async () => { coins = [coin("a")]; eq((await go({ Authorization: "Bearer ok" })).b.recorded, 1); eq(writes.some((w) => w[0] === "market_tidy"), false); });
Deno.test("face values", async () => {
  const f = async (...a: any[]) => { const v = await (faceValue as any)(...a); return v && +v.toFixed(4); };
  eq([await f("Belgium", "Euro", 2, 2004), await f("France", "Franc", 100, 1955), await f("France", "Franc", 1, 1975), await f("Sweden", "Krona", 10, 1991), await f("Poland", "Zloty", 10, 1985), await f("Atlantis", "Shell", 1, 1990), await f("German Democratic Republic", "Mark", 1, 1980)], [2, .1524, .1524, 1.1, null, null, null]);
});

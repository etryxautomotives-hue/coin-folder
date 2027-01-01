// deno test --no-check --allow-env tests/members.test.ts   (Supabase is simulated)
for (const [k, v] of Object.entries({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_SECRET_KEYS: '{"default":"sb_secret_x"}' })) Deno.env.set(k, v);
const J = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s }); let log: string[] = [], claim = true, role = "tester", deals: any[] = [], photos = 2;
globalThis.fetch = (async (u: any, o: any = {}) => {
  const url = new URL(String(u)), p = url.pathname, m = o.method ?? "GET"; if (m !== "GET") log.push(`${m} ${p}`);
  if (p === "/auth/v1/user") return o.headers.Authorization === "Bearer ok" ? J({ id: "u1" }) : J({}, 401);
  if (p === "/rest/v1/invites") return J(url.searchParams.get("code") === "eq.ABCDEFGHJK" ? [{ code: "x" }] : []);
  if (p === "/rest/v1/members") return J(url.searchParams.has("name") ? url.searchParams.get("name") === "ilike.Taken" ? [{}] : [] : [{ role }]);
  if (p === "/auth/v1/admin/users") return J({ id: "new" }); if (p.endsWith("claim_invite")) return J(claim); if (p === "/rest/v1/deals") return J(deals);
  if (p.includes("/object/list/")) { const n = photos; return J(Array.from({ length: n }, (_, i) => ({ name: i + ".jpg" }))); }
  if (p.startsWith("/storage") && m === "DELETE") { photos = 0; return J([]); } return J({});
}) as any;
(Deno as any).serve = () => {}; const { handler } = await import("../supabase/functions/members/index.ts");
const post = async (b: unknown, t = "ok") => { log = []; const r = await handler(new Request("https://f/", { method: "POST", headers: { Authorization: "Bearer " + t }, body: JSON.stringify(b) })); return { s: r.status, b: await r.json() }; };
const eq = (a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} != ${JSON.stringify(b)}`); };
const good = { action: "join", code: "abcde-fghjk", email: "A@b.be", name: "Zoë", password: "longenough1", adult: true, agree: true };
Deno.test("a good invitation makes a member", async () => { eq((await post(good)).b, { ok: true }); eq(log, ["POST /auth/v1/admin/users", "POST /rest/v1/rpc/claim_invite"]); });
Deno.test("no account without a valid code, age, name and password", async () => { for (const o of [{ code: "WRONGWRONG" }, { code: "" }, { adult: false }, { agree: "yes" }, { name: "x" }, { name: "Taken" }, { name: "<b>a</b>" }, { password: "short" }, { email: "a" }]) { const r = await post({ ...good, ...o }); eq([r.s >= 400, log], [true, []]); } });
Deno.test("an invitation used a moment earlier leaves no account behind", async () => { claim = false; eq((await post(good)).s, 403); eq(log.at(-1), "DELETE /auth/v1/admin/users/new"); claim = true; });
Deno.test("deleting an account removes its photos first", async () => { eq((await post({ action: "delete" }, "no")).s, 401); deals = [{}]; eq((await post({ action: "delete" })).s, 400); deals = []; role = "owner"; eq((await post({ action: "delete" })).s, 400); role = "tester"; eq((await post({ action: "delete" })).b, { ok: true }); eq([log.includes("DELETE /storage/v1/object/coins"), log.at(-1)], [true, "DELETE /auth/v1/admin/users/u1"]); });

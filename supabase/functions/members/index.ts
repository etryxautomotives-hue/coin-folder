// Joining with an invitation, getting back in with a recovery code, and deleting your own account. Checks the caller itself, so verify_jwt is off.
const env = (k: string) => Deno.env.get(k) ?? "";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const no = (error: string, status = 400) => reply({ error }, status);
function key(): string {
  try { const v = Object.values(JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}"))[0]; if (typeof v === "string") return v; } catch { /* older projects */ }
  return env("SUPABASE_SERVICE_ROLE_KEY");
}
async function api(path: string, method = "GET", body?: unknown): Promise<{ ok: boolean; status: number; data: any }> {
  const k = key(), r = await fetch(env("SUPABASE_URL") + path, { method, headers: { apikey: k, ...(k.startsWith("sb_") ? {} : { Authorization: `Bearer ${k}` }), "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let data: any = null; try { data = JSON.parse(t); } catch { /* empty */ } return { ok: r.ok, status: r.status, data };
}

// ---------- recovery codes ----------
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const clean = (v: unknown) => String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
async function print(code: string): Promise<string> { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("esergo:" + code)))].map((x) => x.toString(16).padStart(2, "0")).join(""); }
function make(): string { let s = ""; while (s.length < 20) for (const x of crypto.getRandomValues(new Uint8Array(32))) if (x < 248 && s.length < 20) s += LETTERS[x % 31]; return s; }
/** A new code for this person. The one of the same kind before it stops working. */
async function fresh(user: string, kind: "recovery" | "link"): Promise<string | null> {
  const code = make();
  if (!(await api(`/rest/v1/resets?user_id=eq.${user}&kind=eq.${kind}`, "DELETE")).ok) return null;
  const r = await api("/rest/v1/resets", "POST", { hash: await print(code), user_id: user, kind, expires_at: kind === "link" ? new Date(Date.now() + 86_400_000).toISOString() : null });
  return r.ok ? code.match(/.{5}/g)!.join("-") : null;
}
async function me(req: Request): Promise<{ id: string; role: string } | null> {
  const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, { headers: { Authorization: req.headers.get("Authorization") ?? "", apikey: req.headers.get("apikey") || env("SUPABASE_ANON_KEY") } });
  if (!r.ok) return null;
  const id = (await r.json()).id as string, [m] = (await api(`/rest/v1/members?select=role&user_id=eq.${id}`)).data ?? []; return m ? { id, role: m.role } : null;
}
async function recovery(req: Request) { const u = await me(req); if (!u) return no("Sign in again first.", 401); const code = await fresh(u.id, "recovery"); return code ? reply({ code }) : no("The code couldn't be made. Try again.", 502); }
/** The owner helps a tester who lost both password and code. The link works once, for a day. */
async function resetLink(req: Request, b: any) {
  const u = await me(req); if (u?.role !== "owner") return no("Only the owner can do this.", 403);
  const [m] = (await api(`/rest/v1/members?select=user_id,role&name=eq.${encodeURIComponent(`"${String(b.name ?? "").replace(/["\\]/g, "")}"`)}`)).data ?? [];
  if (!m || m.role === "owner") return no("That member wasn't found.");
  const code = await fresh(m.user_id, "link"); return code ? reply({ code }) : no("The link couldn't be made. Try again.", 502);
}
async function reset(b: any) {
  const code = clean(b.code), password = String(b.password ?? "");
  if (password.length < 10 || password.length > 72) return no("Use a password of 10 to 72 characters.");
  const hash = await print(code), [r] = code.length === 20 ? (await api(`/rest/v1/resets?select=user_id,expires_at&hash=eq.${hash}`)).data ?? [] : [];
  if (!r || (r.expires_at && Date.parse(r.expires_at) < Date.now())) { await new Promise((w) => setTimeout(w, 800)); return no("This code isn't valid or was already used.", 403); }
  const set = await api(`/auth/v1/admin/users/${r.user_id}`, "PUT", { password });
  if (!set.ok) return no(set.data?.error_code === "weak_password" ? "Choose a stronger password." : set.data?.error_code === "same_password" ? "That is your old password. Choose a new one." : "The password couldn't be changed. Try again.");
  await api(`/rest/v1/resets?user_id=eq.${r.user_id}`, "DELETE"); // every older code stops working
  await api("/rest/v1/rpc/end_sessions", "POST", { p_user: r.user_id });
  return reply({ ok: true, email: set.data?.email ?? null, recovery: await fresh(r.user_id, "recovery") });
}

async function join(b: any) {
  const code = String(b.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, ""), email = String(b.email ?? "").trim().toLowerCase(), name = String(b.name ?? "").trim(), password = String(b.password ?? "");
  if (b.adult !== true || b.agree !== true) return no("Confirm that you are 18 or older and agree to the rules.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return no("Check your email address.");
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{1,28}[\p{L}\p{N}.]$/u.test(name)) return no("Choose a name of 3 to 30 letters or numbers.");
  if (password.length < 10 || password.length > 72) return no("Use a password of 10 to 72 characters.");
  // The invitation is checked before an account exists, and used up afterwards in one step.
  const found = code.length === 10 ? await api(`/rest/v1/invites?select=code&code=eq.${code}&used_at=is.null`) : null;
  if (!found?.data?.length) { await new Promise((r) => setTimeout(r, 800)); return no("This invitation isn't valid or was already used.", 403); }
  const taken = await api(`/rest/v1/members?select=name&name=ilike.${encodeURIComponent(name.replace(/[_%\\*]/g, "\\$&"))}`);
  if (taken.data?.length) return no("That name is taken.");
  const made = await api("/auth/v1/admin/users", "POST", { email, password, email_confirm: true });
  if (!made.ok) { console.error("join", made.status, made.data?.error_code ?? ""); return no(made.data?.error_code === "email_exists" ? "This email already has an account. Sign in instead." : made.data?.error_code === "weak_password" ? "Choose a stronger password." : "The account couldn't be made. Try again."); }
  const claim = await api("/rest/v1/rpc/claim_invite", "POST", { p_code: code, p_user: made.data.id, p_name: name });
  if (!claim.ok || claim.data !== true) { await api(`/auth/v1/admin/users/${made.data.id}`, "DELETE"); return no("This invitation isn't valid or was already used.", 403); }
  return reply({ ok: true, recovery: await fresh(made.data.id, "recovery") });
}

async function leave(req: Request) {
  const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, { headers: { Authorization: req.headers.get("Authorization") ?? "", apikey: req.headers.get("apikey") || env("SUPABASE_ANON_KEY") } });
  if (!r.ok) return no("Sign in again first.", 401);
  const id = (await r.json()).id as string, [m] = (await api(`/rest/v1/members?select=role&user_id=eq.${id}`)).data ?? [];
  if (m?.role === "owner") return no("The owner's account can't be deleted here.");
  const open = await api(`/rest/v1/deals?select=id&status=in.(agreed,paid,sent)&or=(buyer.eq.${id},seller.eq.${id})&limit=1`);
  if (!open.ok || open.data.length) return no("Finish or cancel your open deals first.");
  for (const bucket of ["coins", "market"]) for (;;) {
    const list = await api(`/storage/v1/object/list/${bucket}`, "POST", { prefix: id, limit: 100 }); if (!list.ok) return no("Your photos couldn't be deleted. Try again.", 502);
    if (!list.data.length) break;
    if (!(await api(`/storage/v1/object/${bucket}`, "DELETE", { prefixes: list.data.map((f: any) => `${id}/${f.name}`) })).ok) return no("Your photos couldn't be deleted. Try again.", 502);
  }
  return (await api(`/auth/v1/admin/users/${id}`, "DELETE")).ok ? reply({ ok: true }) : no("Your account couldn't be deleted. Try again.", 502);
}

export async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const b = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    return b.action === "join" ? await join(b) : b.action === "delete" ? await leave(req) : b.action === "recovery" ? await recovery(req) : b.action === "link" ? await resetLink(req, b) : b.action === "reset" ? await reset(b) : no("Unknown action.");
  } catch (e) { console.error("members", (e as Error).message); return no("Something went wrong. Try again.", 500); }
}
Deno.serve(handler);

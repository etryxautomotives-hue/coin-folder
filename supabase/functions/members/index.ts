// Joining with an invitation, and deleting your own account. Checks the caller itself, so verify_jwt is off.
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
  return reply({ ok: true });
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
    return b.action === "join" ? await join(b) : b.action === "delete" ? await leave(req) : no("Unknown action.");
  } catch (e) { console.error("members", (e as Error).message); return no("Something went wrong. Try again.", 500); }
}
Deno.serve(handler);

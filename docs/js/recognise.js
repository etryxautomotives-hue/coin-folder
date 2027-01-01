// Reads coins on your own PC when its scanner is running (no limits), otherwise with Gemini's free tier.
import { toData } from "./media.js";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const err = (message, code) => Object.assign(new Error(message), { code });

/** A photographed coin nobody has named yet. */
const blank = () => ({ is_coin: true, same_coin: true, manual: true, title: "", country: "", denomination: "", currency: "", year: null, year_text: "", mint_mark: "", metal: "", subject: "", prices: {}, details: {}, candidates: [], confidence: 1, grade: null, grade_notes: "", grade_confidence: null, warning: null });

export function recogniser(db, scan) {
  async function pcOnline() {
    const { data, error } = await db.rpc("pc_online");
    return !error && data === true;
  }
  async function queue(kind, input) {
    const { data, error } = await db.from("scan_jobs").insert({ kind, input }).select("id").single();
    if (error) throw err("The coin couldn't be sent to your PC: " + error.message);
    return data.id;
  }
  /** Waits for jobs and calls each(id, result | null, error) as they finish. */
  async function collect(ids, each) {
    const open = new Set(ids); let misses = 0;
    try {
      for (let turn = 1; open.size; turn++) {
        await wait(1500);
        const { data, error } = await db.from("scan_jobs").select("id,result,error,status").in("id", [...open].slice(0, 50)).in("status", ["done", "failed"]);
        if (error) { if (++misses > 40) throw err("The connection was lost. Try again."); continue; }
        misses = 0;
        for (const j of data) { open.delete(j.id); await db.from("scan_jobs").delete().eq("id", j.id); await each(j.id, j.status === "done" ? j.result : null, j.error); }
        if (!data.length && turn % 8 === 0 && !(await pcOnline())) { await wait(20000); if (!(await pcOnline())) throw err("Your PC scanner stopped. Start it again, then retry.", "pc_off"); }
      }
    } finally { if (open.size) await db.from("scan_jobs").delete().in("id", [...open]); }
  }
  async function catalogue(raw) {
    const { coin } = await scan("lookup", { coin: raw, by_pc: true });
    if (!coin.choose) return coin;
    let id = coin.candidates[0]?.id, sure = false; // close call: let the PC pick from the list
    try {
      const { country, denomination, year, metal, subject, inscriptions } = coin;
      const job = await queue("choose", { coin: { country, denomination, year, metal, subject, inscriptions }, candidates: coin.candidates });
      await collect([job], (_, r) => { if (r && (r.id === 0 || coin.candidates.some((c) => c.id === r.id))) { id = r.id; sure = true; } });
    } catch { /* fall back to the first match, marked as unsure */ }
    const base = { ...coin, choose: undefined, warning: sure ? null : "Several catalogue entries fit. Check the match." };
    if (!id) return { ...base, warning: "No sure catalogue match. Pick one or correct the details." };
    try { return { ...base, ...(await scan("lookup", { coin: raw, type_id: id })).coin }; }
    catch (e) { return { ...base, numista_type_id: id, note: e.message }; }
  }
  /** pairs: [{front, back}] canvases. Calls done(pair, coin) for each, returns {failed, error}. */
  async function read(pairs, { done, status }) {
    const failed = []; let error = "", code = "";
    if (await pcOnline()) {
      const jobs = new Map(); let n = 0;
      const say = () => status(`${n} of ${pairs.length} read on your PC`, n);
      say();
      try {
        for (const p of pairs) jobs.set(await queue("identify", { front: toData(p.front).data, back: toData(p.back).data }), p);
        await collect(jobs.keys(), async (id, r, why) => {
          const p = jobs.get(id); jobs.delete(id);
          try { if (!r) throw err(why || "Your PC couldn't read this coin."); done(p, await catalogue(r)); }
          catch (e) { error = e.message; failed.push(p); }
          n++; say();
        });
      } catch (e) { error = e.message; }
      const lost = pairs.filter((p) => [...jobs.values()].includes(p));
      if (jobs.size) await db.from("scan_jobs").delete().in("id", [...jobs.keys()]);
      const never = pairs.length - n - lost.length; // not queued because the connection broke
      return { failed: [...failed, ...lost, ...(never > 0 ? pairs.slice(-never) : [])], error };
    }
    for (let i = 0; i < pairs.length; i += 5) {
      const part = pairs.slice(i, i + 5);
      status(`${i} of ${pairs.length} read`, i);
      for (let attempt = 0; ; attempt++) {
        try {
          const out = await scan("identify", { coins: part.map((p) => ({ front: toData(p.front, .84), back: toData(p.back, .84) })) });
          out.coins.forEach((c, k) => done(part[k], c)); break;
        } catch (e) {
          if (e.code === "rate_limited" && !attempt && pairs.length > 1) { status("The reader needs a short break. Continuing in one minute.", i); await wait(61000); continue; }
          if (e.code === "no_reader") { pairs.slice(i).forEach((p) => done(p, blank())); return { failed: [], error: "", code: "" }; } // you say what it is
          error = e.code === "rate_limited" ? e.message : e.message;
          failed.push(...part); code = e.code;
          if (["rate_limited", "pc_off", "auth", "setup", "limit"].includes(e.code)) { failed.push(...pairs.slice(i + 5)); i = pairs.length; }
          break;
        }
      }
    }
    return { failed, error, code };
  }
  return { read, pcOnline };
}

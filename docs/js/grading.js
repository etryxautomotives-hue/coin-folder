import * as cfg from "../config.js";
const HOME = cfg.HOME ?? location.origin + location.pathname;
// The Esergo Grade: the checklist, the blind look and the record. The rules themselves are in supabase/grading.sql.
import { GRADES, GRADE_NAMES, GRADE_HELP, euro } from "./value.js";
const DETAIL = [[6, "Every detail", "Hair, feathers, leaves and letters are all complete"], [5, "Nearly every detail", "Only the very highest points are a little smooth"], [4, "Most details", "High points are smooth, the rest is clear"], [3, "About half", "Worn evenly, but all letters can be read"], [2, "Main shapes", "Flat inside, the outline is complete"], [1, "Outline only", "Parts of the edge or letters have gone"]];
const FRICTION = [["none", "No difference", "The highest points shine like the rest"], ["slight", "Slightly dull", "A faint change of colour on the highest points"], ["clear", "Clearly worn", "The highest points are flat or grey"]];
const SHINE = [["full", "Everywhere", "Light rolls across the whole coin"], ["part", "In places", "Only between the letters or in corners"], ["none", "Gone", "The surface is even and matt"]];
export const PROBLEMS = { cleaned: "Cleaned or polished", scratched: "Deep scratches", rim: "Dent in the edge", holed: "Hole or mount", corroded: "Corrosion or green spots", bent: "Bent", altered: "Repaired, engraved or coloured" };
const SHELDON = { g: "4 to 6", vg: "8 to 10", f: "12 to 15", vf: "20 to 35", xf: "40 to 45", au: "50 to 58", unc: "60 to 70" };
const STATUS = { open: "First look only", confirmed: "Confirmed", split: "Graders disagree" };
const day = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
/** "VF" or "VF Details": a damaged or cleaned coin never looks like a sound one. */
export const label = (g) => g.grade.toUpperCase() + (g.problems?.length ? " Details" : "");
export const short = (g) => `${label(g)}, ${g.status === "confirmed" ? "confirmed" : g.status === "split" ? "disputed" : "first look"}`;

export function grading(x) {
  const { h, show, ask, busy, toast, plural } = x;
  const call = async (fn, args = {}) => { const { data, error } = await x.db().rpc(fn, args); if (error) throw new Error(error.message); return data; };
  const photo = (id, side) => x.db().storage.from("graded").getPublicUrl(`${id}/${side}.jpg`).data.publicUrl;
  const bar = (back, text = "Back") => h("header", { class: "bar" }, h("button", { class: "text", onclick: back }, text));
  function choice(title, hint, options, set, pic) {
    const list = h("div", { class: "picks", role: "group", "aria-label": title }), draw = (now) => list.replaceChildren(...options.map(([v, t, why]) => h("button", { type: "button", "aria-pressed": String(now === v), onclick() { set(v); draw(v); } }, h("b", {}, t), h("span", { class: "small" }, why)))); draw(null);
    return h("section", { class: "stack" }, h("h2", {}, title), hint && h("p", { class: "soft" }, hint), pic, list);
  }
  const faults = (set) => h("div", { class: "stack" }, Object.entries(PROBLEMS).map(([k, t]) => h("label", { class: "check" }, h("input", { type: "checkbox", onchange: (e) => (e.target.checked ? set.add(k) : set.delete(k)) }), h("span", {}, t))));
  const big = (src, alt) => h("img", { class: "big", src, alt });

  // ---------- your own coin ----------
  function form(c, back) {
    const a = {}, bad = new Set(), glass = h("input", { type: "checkbox", onchange: (e) => (a.magnifier = e.target.checked) }), open = h("input", { type: "checkbox" }), go = h("button", { class: "grow" }, "Get the grade");
    go.addEventListener("click", () => {
      const miss = [["front", "the front"], ["back", "the back"], ["friction", "the highest points"], ["shine", "the shine"]].find(([k]) => a[k] == null); if (miss) return toast(`Answer the question about ${miss[1]} first.`);
      if (!open.checked) return toast("Agree that the photos become part of the public record, or go back.");
      busy(go, "Grading", async () => {
        const pics = await Promise.all(["front_path", "back_path"].map(async (k) => { const r = await fetch(x.url(c[k])); if (!r.ok) throw new Error("The photos couldn't be read. Check your connection."); return new Blob([await r.arrayBuffer()], { type: "image/jpeg" }); }));
        const g = await call("grade_start", { p_coin: c.id, p_answers: a, p_problems: [...bad] });
        for (const [i, side] of ["front", "back"].entries()) { const { error } = await x.db().storage.from("graded").upload(`${g.id}/${side}.jpg`, pics[i], { contentType: "image/jpeg" }); if (error) throw new Error("The photo couldn't be sent: " + error.message); }
        await call("grade_open", { p_id: g.id }); await x.reload(); card(g.no, x.home);
      });
    });
    show("grading", async () => { if (!Object.keys(a).length || await ask("Stop grading this coin?", "Stop", "Keep going")) back(); }, bar(back), h("h1", {}, "Esergo Grade"), h("p", { class: "lead" }, "Hold the coin by its edge, under one lamp. Answer what you see, not what you hope."),
      choice("How much detail is left on the front?", null, DETAIL, (v) => (a.front = v), big(x.url(c.front_path), "Front")), choice("And on the back?", null, DETAIL, (v) => (a.back = v), big(x.url(c.back_path), "Back")),
      choice("Look at the highest points", "Tilt the coin slowly under the lamp.", FRICTION, (v) => (a.friction = v)), choice("Is the shine from the mint still there?", "Mint shine moves when you tilt the coin. Polish doesn't.", SHINE, (v) => (a.shine = v)),
      h("section", { class: "stack" }, h("h2", {}, "Anything wrong with it?"), h("p", { class: "soft" }, "Buyers will see it anyway. An honest record sells better."), faults(bad)),
      h("label", { class: "check" }, glass, h("span", {}, "I used a magnifier")),
      h("label", { class: "check" }, open, h("span", {}, "Anyone with the number may see these photos and the record, and Esergo may use the photos to learn to recognise coins. My name isn't shown.")),
      h("a", { href: "grading.html", target: "_blank" }, "How the grade is decided"), h("nav", { class: "dock" }, go));
  }

  // ---------- a blind look at someone else's coin ----------
  async function blind(back) {
    let c; try { c = await call("grade_queue"); } catch (e) { return toast(e.message); }
    if (!c) return show("grading", back, bar(back), h("h1", {}, "Nothing to grade"), h("p", { class: "lead" }, "No coin needs your look right now. New ones appear when members grade their coins."));
    let g; const bad = new Set(), marks = h("div", { class: "picks", role: "group", "aria-label": "Condition" }), go = h("button", { class: "grow", onclick: () => g ? send(g, go) : toast("Pick the condition first.") }, "Give this grade"), skip = h("button", { class: "plain", onclick: () => send(null, skip) }, "Can't tell");
    const draw = () => marks.replaceChildren(...[...GRADES].reverse().map((k) => h("button", { type: "button", "aria-pressed": String(g === k), onclick() { g = k; draw(); } }, h("b", {}, `${GRADE_NAMES[k]} (${k.toUpperCase()})`), h("span", { class: "small" }, GRADE_HELP[k])))); draw();
    const send = (v, b) => busy(b, "Sending", async () => { const r = await call("grade_look", { p_id: c.id, p_grade: v, p_problems: [...bad] }); toast(r.status === "open" ? "Thank you. Your look is counted." : r.status === "split" ? "The graders don't agree, and the record now says so." : `Confirmed as ${GRADE_NAMES[r.grade].toLowerCase()}.`); blind(back); });
    show("grading", back, bar(back, "Stop"), h("h1", {}, [c.name, c.year].filter(Boolean).join(", ")), h("p", { class: "lead" }, "You don't see whose coin it is, its price or what others thought. That keeps your look honest."), big(photo(c.id, "front"), "Front"), big(photo(c.id, "back"), "Back"),
      h("section", { class: "stack" }, h("h2", {}, "Which condition is this?"), h("p", { class: "soft" }, "The weaker side counts. In doubt, take the lower one."), marks), h("section", { class: "stack" }, h("h2", {}, "Anything wrong with it?"), faults(bad)), h("nav", { class: "dock" }, skip, go));
  }

  // ---------- the record ----------
  async function card(no, back) {
    const box = h("div", { class: "stack" }, h("p", { class: "soft" }, "Loading the record")); show("grading", back, bar(back), box);
    let g, r; try { [g, r] = await Promise.all([call("grade_card", { p_no: no }), call("grade_record")]); } catch (e) { return box.replaceChildren(h("p", { class: "warn" }, e.message)); }
    if (!g) return box.replaceChildren(h("h1", {}, "No such record"), h("p", { class: "lead" }, `There is no Esergo Grade with the number ${no}. Check the number. If a seller gave it to you, be careful.`));
    const a = g.answers, say = (list, v) => list.find(([k]) => k === v)?.[1] ?? "", link = `${HOME}?grade=${g.no}`;
    const share = h("button", { class: "plain", async onclick() { try { navigator.share ? await navigator.share({ title: `Esergo Grade ${g.no}`, url: link }) : (await navigator.clipboard.writeText(link), toast("Link copied.")); } catch { /* closed */ } } }, "Share this record");
    box.replaceChildren(...[h("article", { class: "record " + g.status }, h("p", { class: "maker" }, "Esergo Grade"), h("div", { class: "duo" }, big(photo(g.id, "front"), "Front"), big(photo(g.id, "back"), "Back")),
      h("p", { class: "mark-big" }, g.grade.toUpperCase(), g.problems.length > 0 && h("small", {}, "Details")), h("h1", {}, GRADE_NAMES[g.grade]), g.problems.length > 0 && h("p", { class: "warn" }, g.problems.map((p) => PROBLEMS[p]).join(", ")),
      h("div", { class: "base" }, h("p", {}, [g.name, g.year].filter(Boolean).join(", ")), h("p", { class: "num" }, g.no)), h("p", { class: "state" }, STATUS[g.status], g.status === "confirmed" ? ` by ${plural(g.looks, "blind look")}` : g.status === "open" ? `, ${g.looks} of 2 blind looks in` : ` after ${plural(g.looks, "look")}`)),
      g.newer && h("p", { class: "warn" }, `This coin was graded again later. The newest record is ${g.newer}.`),
      h("section", { class: "stack" }, h("h2", {}, "How it was decided"), h("dl", {}, [["First look", `${GRADE_NAMES[g.first]}, from the owner's answers on ${day(g.created_at)}`], ["Detail left", `Front: ${say(DETAIL, a.front).toLowerCase()}. Back: ${say(DETAIL, a.back).toLowerCase()}`], ["Highest points", say(FRICTION, a.friction)], ["Mint shine", say(SHINE, a.shine)], ["Magnifier", a.magnifier ? "Used" : "Not used"],
        ["Blind looks", g.spread ? g.spread.map((v) => v.toUpperCase()).join(", ") : "Shown when the record closes"], ["Closed", g.closed_at && day(g.closed_at)], ["On the 70-point scale", `Roughly ${SHELDON[g.grade]}`], ["Same coin and year", g.census.graded ? `${g.census.graded} confirmed, ${g.census.finer} of them finer` : "None confirmed yet"]].filter(([, v]) => v).map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]))),
      h("section", { class: "stack" }, h("h2", {}, "How often we're right"), h("p", {}, r.judged >= 10 ? `Buyers held ${r.judged} graded coins in their hands. ${Math.round(r.same / r.judged * 100)}% were as graded, ${Math.round(r.better / r.judged * 100)}% better and ${Math.round(r.worse / r.judged * 100)}% worse.` : `We publish this after 10 buyers have judged a graded coin. So far: ${r.judged}.`)),
      h("p", { class: "soft small" }, "An opinion about condition, from photos. It doesn't prove that a coin is genuine, and it isn't a certificate from a professional grading company."), share, h("a", { href: "grading.html", target: "_blank" }, "How the grade is decided")].filter(Boolean));
  }
  return { form, blind, card };
}

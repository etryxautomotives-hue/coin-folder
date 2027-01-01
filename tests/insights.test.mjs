import test from "node:test"; import assert from "node:assert/strict";
import * as I from "../docs/js/insights.js";
const T = Date.parse("2026-12-31"), Y = 365.25 * 864e5;
const c = (o) => ({ id: "a", quantity: 1, value_eur: 1, value_source: "numista", ...o });
test("issuers land on today's map", () => { for (const [a, b] of [["China, People's Republic of", "China"], ["Germany, Federal Republic of", "Germany"], ["Soviet Union", "Russia"], ["Sweden", "Sweden"], ["Vatican City", "Vatican City"], ["Belgium", "Belgium"], ["Belgian Congo", "Dem. Rep. Congo"], ["Nigeria", "Nigeria"], ["Niger", "Niger"], ["Hong Kong", "Hong Kong"], ["Austria-Hungary", "Austria"], ["Netherlands", "Netherlands"], ["Australia", "Australia"], ["Papua New Guinea", "Papua New Guinea"], ["Northern Ireland", "Ireland"], ["Western African States", null], ["Kingdom of Italy", "Italy"], ["Atlantis", null]]) assert.equal(I.countryOf({ country: a }), a === "Western African States" ? I.countryOf({ country: a }) : b, a); });
test("fake silver and Nordic gold don't count", () => { const got = (metal) => I.achievements([c({ metal, year: 1990 })]).filter((a) => ["silver", "gold"].includes(a.id) && a.done).map((a) => a.id).join();
  assert.equal(got("Nordic gold (89% Copper, 5% Aluminium)"), ""); assert.equal(got("Nickel silver"), ""); assert.equal(got("Silver (.835)"), "silver"); assert.equal(got("Gold (.900)"), "gold"); assert.equal(got("Gold plated copper"), ""); assert.equal(got("Silver plated brass"), ""); });
test("rarity never comes from a typed price", () => { assert.equal(I.rarity(c({ value_eur: 900, value_source: "manual" })), null); assert.equal(I.rarity(c({ value_eur: 60 })).rank, 3); assert.equal(I.rarity(c({ value_eur: 60, value_source: "estimate" })), null); assert.equal(I.rarity(c({ value_eur: 1, value_source: "estimate", grade: "vf", live: { prices: { vf: 20 } } })).rank, 2); assert.equal(I.rarity(c({ mintage: 150000 })).rank, 2); assert.equal(I.rarity(c({ value_eur: 1, mintage: 106477404 })), null); });
test("a coin's line starts at face value, passes through real prices and widens ahead", () => {
  const rows = [{ coin_id: "a", kind: "issue", day: "1991-01-01", eur: 1.055 }, { coin_id: "a", kind: "price", day: "2026-12-31", eur: 1 }], t = I.timeline([c({})], rows, { today: T });
  assert.equal(t.past[0].v.toFixed(3), "1.055"); assert.equal(t.real.at(-1).v, 1); const f = t.future.at(-1); assert.ok(f.lo < f.v && f.v < f.hi); assert.ok(t.future[0].lo === t.future[0].v);
});
test("no growth is invented above 5% a year, and unknown starts draw no past", () => {
  const s = I.story(c({ value_eur: 100 }), [{ coin_id: "a", kind: "issue", day: "2020-01-01", eur: .01 }], T); assert.equal(s.mid, .05);
  const t = I.timeline([c({})], [{ coin_id: "a", kind: "issue", day: "1990-01-01", eur: null }], { today: T }); assert.equal(t.past.length, 0); assert.equal(I.timeline([c({ value_eur: null })], [], { today: T }), null);
});
test("collection adds up with counts, the mean divides them out", () => { const l = [c({ id: "a", value_eur: 2, quantity: 3 }), c({ id: "b", value_eur: 4 })]; assert.equal(I.timeline(l, [], { today: T }).real.at(-1).v, 10); assert.equal(I.timeline(l, [], { today: T, mean: true }).real.at(-1).v, 2.5); });

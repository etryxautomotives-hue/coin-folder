// node --test tests/app.test.mjs
import test from "node:test"; import assert from "node:assert/strict";
import { pairCoins } from "../docs/js/pairing.js"; import { priceFor, filterCoins, toCsv } from "../docs/js/value.js";
const box = (x, y, r = 40) => [y - r, x - r, y + r, x + r];
test("pairs survive a moved, zoomed and shuffled second shot", () => {
  let seed = 3; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647; let bad = 0;
  for (let run = 0; run < 100; run++) {
    const pts = []; for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) pts.push([170 + c * 160 + rnd() * 30, 170 + r * 200 + rnd() * 40]);
    const k = .85 + rnd() * .3, dx = rnd() * 120 - 60, dy = rnd() * 120 - 60;
    const order = pts.map((_, i) => i).sort(() => rnd() - .5);
    const back = order.map((i) => box((pts[i][0] - 500) * k + 500 + dx + rnd() * 16 - 8, (pts[i][1] - 500) * k + 500 + dy + rnd() * 16 - 8));
    if (pairCoins(pts.map((p) => box(...p)), back).some(([f, b]) => order[b] !== f)) bad++;
  }
  assert.equal(bad, 0);
});
test("a missed coin stays unpaired", () => {
  const f = [box(200, 200), box(500, 200), box(800, 200)]; const p = pairCoins(f, [f[0], f[2]]);
  assert.deepEqual(p, [[0, 0], [1, null], [2, 1]]); assert.deepEqual(pairCoins(f, []), [[0, null], [1, null], [2, null]]);
  assert.deepEqual(pairCoins([f[0]], [f[0], f[2]]), [[0, 0], [null, 1]]);
});
test("price follows the grade and is never invented", () => {
  assert.deepEqual(priceFor({ f: 1, vf: 2, xf: 5 }, "vf"), { value_eur: 2, value_low: 1, value_high: 5, value_source: "estimate" });
  assert.equal(priceFor({ f: 1, unc: 9 }, "au").value_eur, 9); assert.equal(priceFor({}, "vf").value_eur, null);
  assert.equal(priceFor({ vf: 1.2 }, "vf", 2).value_eur, 2);
});
test("filter and sort, unpriced last", () => {
  const l = [{ currency: "Euro", value_eur: 5, year: 2002 }, { currency: "Euro", value_eur: null, year: 1999 }, { currency: "Lira (Italy)", value_eur: 1, year: 1950 }, { currency: "Euro", value_eur: 2, year: 2010 }];
  assert.deepEqual(filterCoins(l, { sort: "low" }).map((c) => c.value_eur), [1, 2, 5, null]); assert.deepEqual(filterCoins(l, { sort: "high" }).map((c) => c.value_eur), [5, 2, 1, null]);
  assert.equal(filterCoins(l, { currency: "Euro" }).length, 3); assert.equal(filterCoins(l, {})[0].year, 1950);
});
test("csv quoting", () => assert.match(toCsv([{ title: 'a "b", c', notes: "=1+1" }]), /"a ""b"", c".*'=1\+1/));

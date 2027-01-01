export const GRADES = ["g", "vg", "f", "vf", "xf", "au", "unc"];
export const GRADE_NAMES = {
  g: "Good", vg: "Very good", f: "Fine", vf: "Very fine", xf: "Extremely fine", au: "About uncirculated", unc: "Uncirculated",
};
export const GRADE_HELP = {
  g: "Heavily worn, only the outline and main letters", vg: "Worn, main features clear but flat",
  f: "Moderate, even wear, all letters readable", vf: "Light to moderate wear on the high points",
  xf: "Slight wear on the highest points only", au: "Traces of friction, most shine left", unc: "No wear at all",
};

/** Price at the coin's grade; the range runs one grade down to one grade up. */
export function priceFor(prices = {}, grade, face = null, source = "estimate") {
  const have = GRADES.filter((g) => prices[g] > 0);
  const none = { value_eur: null, value_low: null, value_high: null, value_source: null };
  let out = none;
  if (have.length && grade) {
    const at = GRADES.indexOf(grade);
    const near = (list) => list.reduce((a, b) => Math.abs(GRADES.indexOf(b) - at) < Math.abs(GRADES.indexOf(a) - at) ? b : a);
    const best = near(have);
    const window = GRADES.slice(Math.max(0, at - 1), at + 2).filter((g) => prices[g] > 0).map((g) => prices[g]);
    const all = [...window, prices[best]];
    out = { value_eur: prices[best], value_low: Math.min(...all), value_high: Math.max(...all), value_source: source };
  }
  // A euro coin you can still spend is never worth less than its face value.
  if (face > 0 && (out.value_eur ?? 0) < face) {
    out = { value_eur: face, value_low: face, value_high: Math.max(face, out.value_high ?? 0), value_source: "face" };
  }
  return out;
}

export const euro = (n) => n == null ? "No price" :
  new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" }).format(n);

export function filterCoins(coins, { currency = "", sort = "year", q = "" }) {
  const needle = q.trim().toLowerCase();
  const list = coins.filter((c) => (!currency || (c.currency || "Unknown") === currency) &&
    (!needle || [c.title, c.country, c.denomination, c.currency, c.year, c.metal, c.notes, c.grade].join(" ").toLowerCase().includes(needle)));
  const v = (c) => c.value_eur == null ? null : Number(c.value_eur);
  const byValue = (dir) => (a, b) => {
    const x = v(a), y = v(b);
    if (x == null || y == null) return (x == null) - (y == null); // unpriced coins always last
    return dir * (x - y);
  };
  if (sort === "low") return list.sort(byValue(1));
  if (sort === "high") return list.sort(byValue(-1));
  return list.sort((a, b) => (a.year ?? 99999) - (b.year ?? 99999) || byValue(-1)(a, b));
}

export const total = (coins) => coins.reduce((s, c) => s + (Number(c.value_eur) || 0) * (c.quantity || 1), 0);

export function toCsv(coins) {
  const cols = ["year", "year_text", "country", "title", "denomination", "currency", "mint_mark", "metal", "grade", "grade_notes",
    "value_eur", "value_low", "value_high", "value_source", "quantity", "mintage", "weight_g", "diameter_mm", "numista_url", "notes"];
  const cell = (v) => {
    let s = String(v ?? "");
    if (/^[=+@\t\r]/.test(s) || /^-\D/.test(s)) s = "'" + s; // stop spreadsheets running it as a formula
    return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return "\ufeff" + [cols, ...coins.map((c) => cols.map((k) => c[k]))].map((r) => r.map(cell).join(",")).join("\r\n");
}

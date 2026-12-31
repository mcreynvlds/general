// Browser copy of app/engine.py so the page can respond while a slider moves.
// tests/test_parity.py runs both over the same lots and fails if they disagree.
(root => {
  const EPS = 1e-9, HA = 10000;
  const floor = x => Math.max(0, Math.floor(x + EPS)), ceil = x => Math.ceil(x - EPS);
  const DEFAULTS = {avg_unit_m2: 75, efficiency: .85, storey_height_m: 3, surface_parking: true, parking_m2_per_space: 30};
  const n = x => x.toLocaleString("en-CA", {maximumFractionDigits: 1});
  const rules = z => ({v: k => z.standards[k]?.value ?? null, s: (...ks) => [...new Set(ks.filter(k => z.standards[k]).map(k => z.standards[k].section))].sort()});

  function envelope(z, site) {
    const r = rules(z), yards = ["front_setback_m", "rear_setback_m", "side_setback_m"], opts = [];
    if (r.v("max_lot_coverage") !== null) opts.push([site.lot_area_m2 * r.v("max_lot_coverage"), r.s("max_lot_coverage"), "lot coverage"]);
    if (site.frontage_m && yards.every(k => r.v(k) !== null)) {
      const depth = site.depth_m ?? site.lot_area_m2 / site.frontage_m;
      opts.push([Math.max(0, site.frontage_m - r.v("side_setback_m") - (r.v("side_setback_2_m") ?? r.v("side_setback_m"))) * Math.max(0, depth - r.v("front_setback_m") - r.v("rear_setback_m")), r.s(...yards, "side_setback_2_m"), "setbacks"]);
    }
    return opts.length ? opts.reduce((a, b) => b[0] < a[0] ? b : a) : [null, [], ""];
  }

  function feasibility(z, site, assume = {}) {
    if (!(site.lot_area_m2 > 0 && isFinite(site.lot_area_m2))) throw Error("Lot area must be above zero");
    const a = {...DEFAULTS, ...assume}, r = rules(z), area = site.lot_area_m2, gross = a.avg_unit_m2 / a.efficiency;
    const limits = [], missing = [];
    const cap = (rule, units, sections, working, assumed = false) => limits.push({rule, max_units: floor(units), sections, working, assumed});
    let v;
    if ((v = r.v("max_units_per_lot")) !== null) cap("Units per lot", v, r.s("max_units_per_lot"), `${v} per lot`);
    if ((v = r.v("max_density_uph")) !== null) cap("Density", area / HA * v, r.s("max_density_uph"), `${n(area)} m² ÷ 10,000 × ${v} units per hectare`);
    if ((v = r.v("min_lot_area_per_unit_m2")) !== null) cap("Lot area per unit", area / v, r.s("min_lot_area_per_unit_m2"), `${n(area)} m² ÷ ${v} m² per unit`);
    if ((v = r.v("min_frontage_per_unit_m")) !== null) {
      if (site.frontage_m) cap("Frontage per unit", site.frontage_m / v, r.s("min_frontage_per_unit_m"), `${n(site.frontage_m)} m ÷ ${v} m per unit`);
      else missing.push("Frontage per unit (needs the lot frontage)");
    }
    if (!limits.length) missing.push("Direct unit or density limit");
    if ((v = r.v("max_fsi")) !== null) cap("Floor space index", area * v / gross, r.s("max_fsi"), `${n(area)} m² × ${v} ÷ ${n(gross)} m² gross per unit`, true);
    else missing.push("Floor space index");

    const tall = [];
    if (r.v("max_storeys") !== null) tall.push(r.v("max_storeys"));
    if (r.v("max_height_m") !== null) tall.push(floor(r.v("max_height_m") / a.storey_height_m));
    const storeys = tall.length ? Math.min(...tall) : null;
    const [fp, fpSections, fpBy] = envelope(z, site);
    if (storeys === null) missing.push("Building height");
    if (fp === null) missing.push("Building footprint");
    else if (!site.frontage_m) missing.push("Setbacks (needs the lot frontage)");
    if (storeys !== null && fp !== null) cap("Building envelope", fp * storeys / gross, [...new Set([...fpSections, ...r.s("max_height_m", "max_storeys")])].sort(),
      `${n(fp)} m² footprint, set by ${fpBy}, × ${storeys} storeys ÷ ${n(gross)} m² gross per unit`, true);

    const ratio = r.v("parking_per_unit");
    if (ratio === null) missing.push("Parking");
    else if (a.surface_parking && storeys) {
      const usable = area * (1 - (r.v("min_landscaped") || 0));
      const share = r.v("max_parking_coverage");
      const fits = u => {
        const parking = ceil(u * ratio) * a.parking_m2_per_space;
        return u * gross / storeys + parking <= usable + EPS && (share === null || parking <= area * share + EPS);
      };
      let u = floor(usable / (gross / storeys + ratio * a.parking_m2_per_space));
      while (u && !fits(u)) u--;
      cap("Surface parking fit", u, r.s("parking_per_unit", "min_landscaped", "max_parking_coverage"),
        `${n(usable)} m² left after landscaping, shared by the building and ${ratio} parking ${ratio === 1 ? "space" : "spaces"} per unit` + (share === null ? "" : `, with parking on at most ${n(share * 100)}% of the lot`), true);
    }
    const conformity = [];
    for (const [key, actual, rule] of [["min_lot_area_m2", area, "Lot area"], ["min_frontage_m", site.frontage_m ?? null, "Lot frontage"]]) {
      const need = r.v(key);
      if (need === null) missing.push(`Minimum ${rule.toLowerCase()}`);
      else conformity.push({rule, required: need, actual, sections: r.s(key), status: actual === null ? "unknown" : actual + EPS >= need ? "pass" : "fail"});
    }
    limits.sort((x, y) => x.max_units - y.max_units);
    const best = limits.length ? limits[0].max_units : null;
    return {zone: z.code, max_units: best, binding: limits.filter(l => l.max_units === best).map(l => l.rule), limits, lot_conformity: conformity,
      parking_required: best !== null && ratio !== null ? ceil(best * ratio) : null, net_density_uph: best === null ? null : best / area * HA,
      not_evaluated: [...missing, ...(z.not_modelled || [])], notes: z.notes || [], storeys, footprint_m2: fp, gross_per_unit: gross};
  }

  function check(z, site, p) {
    const r = rules(z), area = site.lot_area_m2, checks = [], has = x => x !== null && x !== undefined;
    const add = (key, rule, limit, proposed, isMax, unit = "") => {
      if (limit === null) return;
      const row = {rule, limit, isMax, unit, proposed: has(proposed) ? proposed : null, sections: r.s(key), shortfall: null, status: "not provided"};
      if (has(proposed)) {
        const gap = isMax ? proposed - limit : limit - proposed;
        row.status = gap > EPS ? "fail" : "pass";
        if (gap > EPS) row.shortfall = gap;
      }
      checks.push(row);
    };
    const pct = x => has(x) ? x * 100 : null, share = x => has(x) ? x / area * 100 : null;
    add("min_lot_area_m2", "Lot area", r.v("min_lot_area_m2"), area, false, " m²");
    add("min_frontage_m", "Lot frontage", r.v("min_frontage_m"), site.frontage_m, false, " m");
    add("max_units_per_lot", "Units per lot", r.v("max_units_per_lot"), p.units, true);
    add("max_density_uph", "Density", r.v("max_density_uph"), has(p.units) ? p.units / area * HA : null, true, " units/ha");
    add("min_lot_area_per_unit_m2", "Lot area per unit", r.v("min_lot_area_per_unit_m2"), p.units ? area / p.units : null, false, " m²");
    add("min_frontage_per_unit_m", "Frontage per unit", r.v("min_frontage_per_unit_m"), p.units && site.frontage_m ? site.frontage_m / p.units : null, false, " m");
    add("max_storeys", "Storeys", r.v("max_storeys"), p.storeys, true);
    add("max_height_m", "Height", r.v("max_height_m"), p.height_m, true, " m");
    add("max_lot_coverage", "Lot coverage", pct(r.v("max_lot_coverage")), share(p.footprint_m2), true, "%");
    add("max_fsi", "Floor space index", r.v("max_fsi"), has(p.gfa_m2) ? p.gfa_m2 / area : null, true);
    add("min_landscaped", "Landscaped space", pct(r.v("min_landscaped")), share(p.landscaped_m2), false, "%");
    const ratio = r.v("parking_per_unit");
    if (ratio !== null && has(p.units)) add("parking_per_unit", "Parking spaces", ceil(p.units * ratio), p.parking_spaces, false);
    const failed = checks.filter(c => c.status === "fail").map(c => c.rule), unknown = checks.filter(c => c.status === "not provided").map(c => c.rule);
    return {result: failed.length ? "does not comply" : unknown.length || !checks.length ? "incomplete" : "complies with the rules checked", failed, not_provided: unknown, checks};
  }

  // The highest yield among a zone's building types; ties keep the bylaw's order.
  const best = (zones, site, assume) => zones.map(zone => ({zone, r: feasibility(zone, site, assume)})).reduce((a, b) => (b.r.max_units ?? -1) > (a.r.max_units ?? -1) ? b : a);

  const withChange = (z, key, value) => ({...z, standards: {...z.standards, [key]: {...z.standards[key], value}}});
  // Building types of the same zone that share a rule change together.
  const shares = (z, zone, key) => z.base === zone.base && z.standards[key]?.value === zone.standards[key].value && z.standards[key].section === zone.standards[key].section;
  const amend = (zones, zone, key, value) => zones.map(z => shares(z, zone, key) ? withChange(z, key, value) : z);

  // The same BM25 search as app/store.py, with the word lists kept in step by the parity test.
  const STOP = new Set((`a an and are at be by can do does for from how i in is it many much my of on or per the this to what when which with you me we our there any get have has had must should
    would could will need want add put build built allowed permitted allow long big close count rule rules apply applies special one if so`).split(/\s+/));
  const SYN = {
    tall: ["height"], taller: ["height"], high: ["height"], higher: ["height"], floors: ["storey"], stories: ["storey"], story: ["storey"],
    far: ["floor", "space", "index"], fsi: ["floor", "space", "index"], fourplex: ["multiple", "dwelling"], triplex: ["multiple", "dwelling"], duplex: ["dwelling"],
    condo: ["apartment"], townhome: ["townhouse"], house: ["dwelling", "residential"], houses: ["dwelling", "residential"], home: ["dwelling", "residential"],
    homes: ["dwelling", "residential"], semi: ["detached", "dwelling"], units: ["density", "dwelling"], basement: ["additional", "unit"], suite: ["additional", "unit"],
    granny: ["additional", "unit"], coach: ["additional", "unit"], backyard: ["accessory", "additional"], garden: ["accessory", "additional"],
    laneway: ["accessory", "additional"], shed: ["accessory", "building"], garage: ["accessory", "building"], shop: ["commercial"], shops: ["commercial"],
    store: ["commercial"], stores: ["commercial"], downtown: ["central", "area", "commercial"], car: ["parking"], cars: ["parking"], park: ["parking"],
    yard: ["setback"], setback: ["yard"], wide: ["frontage", "width"], width: ["frontage"], ground: ["level"], floor: ["storey"], green: ["landscaped"],
    amenity: ["outdoor"], patio: ["deck"], beside: ["abutting"], next: ["abutting"],
  };
  const ADDRESS = /\b\d+ [a-z]{3,}|\b[a-z]{3,} (?:road|street|drive|avenue|crescent|court|lane|boulevard|parkway|way)\b/;
  const MEANING = /\b(means?|defin\w*|counts? as|includes?|measure[ds]?)\b/i;
  const stem = w => w.length > 4 && w.endsWith("ies") ? w.slice(0, -3) + "y" : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
  const split = t => (t.toLowerCase().match(/[a-z0-9]+(?:\.[0-9]+)*/g) || []).filter(w => !STOP.has(w));
  const words = t => split(t).map(stem);
  // Everyday words also stand for the bylaw's own, at a lower weight than what was typed.
  function queryWords(q) {
    const out = new Map(), add = (w, x) => out.set(w, Math.max(out.get(w) || 0, x));
    for (const w of split(q)) {add(stem(w), 1); for (const x of SYN[w] || []) add(stem(x), .6)}
    return out;
  }
  const indexes = new WeakMap();
  function index(sections) {
    if (indexes.has(sections)) return indexes.get(sections);
    const docs = sections.map(s => {
      const count = new Map(), list = words(`${s.section.replace(/^[\d.]+/, "")} ${s.title} ${s.title} ${s.text}`);
      for (const w of list) count.set(w, (count.get(w) || 0) + 1);
      return {count, length: list.length};
    }), df = new Map();
    for (const d of docs) for (const w of d.count.keys()) df.set(w, (df.get(w) || 0) + 1);
    const ix = {docs, df, average: docs.reduce((t, d) => t + d.length, 0) / Math.max(1, docs.length)};
    indexes.set(sections, ix);
    return ix;
  }
  function search(sections, query, k = 5, {exceptions = "", zones = []} = {}) {
    const {docs, df, average} = index(sections), text = query.toLowerCase(), q = queryWords(query), address = text.match(ADDRESS)?.[0], wanted = address || /\bsp\b/.test(text), meaning = MEANING.test(text);
    const named = new Set(text.match(/[a-z0-9-]+/g)), cited = new Map();
    for (const z of zones) for (const r of Object.values(z.standards)) cited.set(r.section, cited.get(r.section) || named.has(z.base.toLowerCase()) || named.has(z.code.toLowerCase()));
    return docs.map((d, i) => {
      const s = sections[i], id = s.section.toLowerCase(); let score = 0;
      for (const [w, weight] of q) {
        const f = d.count.get(w);
        if (f) score += weight * Math.log(1 + (docs.length - df.get(w) + .5) / (df.get(w) + .5)) * f * 2.2 / (f + 1.2 * (.6 + .4 * d.length / average));
      }
      if (exceptions && id.startsWith(exceptions)) {if (!wanted) score *= .5; else if (address && `${s.title} ${s.text.slice(0, 200)}`.toLowerCase().includes(address)) score += 10}
      const term = id.includes(" ") && id.slice(id.indexOf(" ") + 1);
      if (term) score = meaning ? score + (text.includes(term) ? 5 : 0) : score * .6;
      if (cited.has(s.section)) score *= cited.get(s.section) ? 1.7 : 1.3;
      if (q.has(id)) score += 10;
      return [score, i];
    }).filter(x => x[0]).sort((x, y) => y[0] - x[0] || x[1] - y[1]).slice(0, k).map(x => sections[x[1]]);
  }
  const api = {feasibility, best, check, withChange, shares, amend, search, words, queryWords};
  if (typeof module !== "undefined") module.exports = api; else root.Zoning = api;
})(this);

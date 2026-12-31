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
      opts.push([Math.max(0, site.frontage_m - 2 * r.v("side_setback_m")) * Math.max(0, depth - r.v("front_setback_m") - r.v("rear_setback_m")), r.s(...yards), "setbacks"]);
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
      const fits = u => u * gross / storeys + ceil(u * ratio) * a.parking_m2_per_space <= usable + EPS;
      let u = floor(usable / (gross / storeys + ratio * a.parking_m2_per_space));
      while (u && !fits(u)) u--;
      cap("Surface parking fit", u, r.s("parking_per_unit", "min_landscaped"), `${n(usable)} m² left after landscaping, shared by the building and ${ratio} parking ${ratio === 1 ? "space" : "spaces"} per unit`, true);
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
      not_evaluated: missing, notes: z.notes || [], storeys, footprint_m2: fp, gross_per_unit: gross};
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

  const withChange = (z, key, value) => ({...z, standards: {...z.standards, [key]: {...z.standards[key], value}}});

  // Simple search for the page; the server uses BM25 in app/store.py.
  const STOP = new Set("a an and are at be by can do does for from how i in is it many much my of on or per the this to what when which with you".split(" "));
  const SYN = {tall: "height", stories: "storey", floors: "storey", basement: "additional", suite: "additional", townhome: "townhouse", condo: "apartment", car: "parking", bike: "bicycle", yard: "setback"};
  const words = t => (t.toLowerCase().match(/[a-z0-9]+(?:\.[0-9]+)*/g) || []).filter(w => !STOP.has(w)).map(w => SYN[w] || w).map(w => w.length > 3 ? w.replace(/s$/, "") : w);
  function search(sections, query, k = 5) {
    const docs = sections.map(s => [new Set(words(s.title)), new Set(words(s.text)), s]);
    return docs.map(([t, b, s]) => [[...new Set(words(query))].reduce((sum, w) => {
      const df = docs.filter(d => d[0].has(w) || d[1].has(w)).length;
      return sum + (df ? Math.log(1 + docs.length / df) * ((t.has(w) ? 2 : 0) + (b.has(w) ? 1 : 0)) : 0) + (s.section === w ? 20 : 0);
    }, 0), s]).filter(x => x[0]).sort((x, y) => y[0] - x[0]).slice(0, k).map(x => x[1]);
  }
  const api = {feasibility, check, withChange, search};
  if (typeof module !== "undefined") module.exports = api; else root.Zoning = api;
})(this);

// Browser copy of app/engine.py so the page can respond while a slider moves.
// tests/test_parity.py runs both over the same lots and fails if they disagree.
(root => {
  const EPS = 1e-9, HA = 10000;
  const floor = x => Math.max(0, Math.floor(x + EPS)), ceil = x => Math.ceil(x - EPS);
  const DEFAULTS = {avg_unit_m2: 75, efficiency: .85, storey_height_m: 3, surface_parking: true, parking_m2_per_space: 30, back_doors: null};
  const n = x => x.toLocaleString("en-CA", {maximumFractionDigits: 1});
  const rules = z => ({v: k => z.standards[k]?.value ?? null, s: (...ks) => [...new Set(ks.filter(k => z.standards[k]).map(k => z.standards[k].section))].sort()});

  const BAND = 5, STEP = 3, YARDS = ["front_setback_m", "rear_setback_m", "side_setback_m"], STRIPS = ["lot_edge_buffer_m", "home_buffer_m", "parking_buffer_m"];
  const STEPS = ["front_step_row", "rear_step_m", "all_step_row", "step_over_storeys", "street_wall_m", "front_band_share"];
  // Rules about where things sit on the lot. A list of totals for a building can't show whether they are met.
  const LAYOUT = ["front_step_row", "rear_step_m", "all_step_row", "street_wall_m", "front_band_share", "max_front_paving", "parking_buffer_m", "lot_edge_buffer_m", "home_buffer_m", "exit_yard_m", "private_road_m", "ground_floor_m"];
  const SPACE = new Set([...LAYOUT, "ground_amenity_per_unit_m2", "amenity_per_unit_m2", "amenity_over_units"]);
  const sum = l => l.reduce((a, b) => a + b, 0), union = (...l) => [...new Set(l.flat())].sort();
  // How far a floor stands back when it rises "over" metres above where a 45 degree plane starts.
  const step = (back, over) => over <= back + EPS ? back : Math.max(back + STEP, over);

  // Width of the landscaped strip along each side of the lot: [along the whole line, only beside parking].
  const strip = (r, homes, spaces) => [Math.max(r.v("lot_edge_buffer_m") || 0, homes ? r.v("home_buffer_m") || 0 : 0), homes && spaces > 4 ? r.v("parking_buffer_m") || 0 : 0];
  const strips = (z, site, spaces) => Object.fromEntries(["left", "right", "rear"].map(k => [k, Math.max(...strip(rules(z), site["homes_" + k] ?? true, spaces))]));

  // Yards, and the area each storey can have once coverage, yards and step-backs are taken off.
  function envelope(z, site, a) {
    const r = rules(z), g0 = Math.max(r.v("ground_floor_m") || 0, a.storey_height_m), tall = [];
    if (r.v("max_storeys") !== null) tall.push(Math.trunc(r.v("max_storeys")));
    if (r.v("max_height_m") !== null) tall.push(r.v("max_height_m") + EPS < g0 ? 0 : 1 + floor((r.v("max_height_m") - g0) / a.storey_height_m));
    const storeys = tall.length ? Math.min(...tall) : null, share = r.v("max_lot_coverage"), cover = share === null ? null : site.lot_area_m2 * share;
    const out = {storeys, plates: null, by: "lot coverage", sections: r.s("max_lot_coverage"), yards: null, floors: [], ground: g0};
    if (site.frontage_m && YARDS.every(k => r.v(k) !== null)) {
      const w = site.frontage_m, d = site.depth_m, edge = r.v("lot_edge_buffer_m") || 0, row = r.v("all_step_row");
      const yard = (key, homes, other = null) => {
        let base = other ?? r.v(key);
        if (homes) base = Math.max(r.v(key.replace("_m", "_homes_m")) ?? base, r.v("home_buffer_m") || 0);
        return Math.max(base, edge);
      };
      const y = out.yards = {front: r.v("front_setback_m"), rear: yard("rear_setback_m", site.homes_rear), left: yard("side_setback_m", site.homes_left),
        right: Math.max(yard("side_setback_m", site.homes_right, r.v("side_setback_2_m")), r.v("private_road_m") || 0)};
      const plates = count => {
        let front = 0, rear = 0, side = 0; const floors = [];
        for (let i = 0; i < count; i++) {
          const top = g0 + i * a.storey_height_m; let v;
          if ((v = r.v("front_step_row")) !== null) front = step(front, top - v * site.street_width_m);
          if ((v = r.v("rear_step_m")) !== null) rear = step(rear, top - v);
          if (row !== null && count > (r.v("step_over_storeys") || 0)) front = rear = side = step(side, top - row * site.street_width_m);
          let f = y.front + front;
          if ((v = r.v("street_wall_m")) !== null && top > v + EPS) f = Math.max(f, BAND);
          const width = Math.max(0, w - y.left - y.right - 2 * side), depth = Math.max(0, d - f - y.rear - rear); let area = width * depth;
          if ((v = r.v("front_band_share")) !== null) area -= Math.max(0, width - v * w) * Math.min(depth, Math.max(0, BAND - f));
          floors.push({top, front: f, rear: y.rear + rear, left: y.left + side, right: y.right + side, area});
        }
        return floors;
      };
      if (storeys) {
        const size = fl => Math.round(sum(fl.map(x => x.area)) * 1e6), counts = row !== null ? Array.from({length: storeys}, (_, i) => i + 1) : [storeys];
        const floors = counts.map(plates).reduce((p, q) => size(q) > size(p) ? q : p);
        while (floors.length > 1 && floors.at(-1).area <= EPS && floors[0].area > EPS) floors.pop();
        if (cover === null || floors[0].area <= cover) {out.by = "setbacks"; out.sections = r.s(...YARDS, "side_setback_2_m", "side_setback_homes_m", "rear_setback_homes_m", "private_road_m", "lot_edge_buffer_m", "home_buffer_m")}
        out.floors = floors; out.plates = floors.map(x => cover === null ? x.area : Math.min(x.area, cover)); out.storeys = floors.length;
        out.sections = union(out.sections, r.s(...STEPS));
      }
    } else if (cover !== null && storeys) out.plates = Array(storeys).fill(cover);
    return out;
  }

  function feasibility(z, given, assume = {}) {
    if (!(given.lot_area_m2 > 0 && isFinite(given.lot_area_m2))) throw Error("Lot area must be above zero");
    const site = {...given, depth_m: given.depth_m ?? (given.frontage_m ? given.lot_area_m2 / given.frontage_m : null), street_width_m: given.street_width_m ?? 20};
    for (const k of ["homes_left", "homes_right", "homes_rear"]) site[k] = given[k] ?? true;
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

    const shape = envelope(z, site, a), {storeys} = shape; let {plates} = shape;
    // Floors above a step-back are smaller, so a building counts as this many full storeys.
    const full = plates && plates[0] > EPS ? sum(plates) / plates[0] : storeys || 0, shopFloor = r.v("min_shops_ground") || 0, shops = r.s("min_shops_ground", "min_shops_lot");
    const shopLot = (r.v("min_shops_lot") || 0) * area;
    if ((v = r.v("max_fsi")) !== null) {
      const homes = (area * v - shopLot) * (full ? 1 - shopFloor / full : 1);
      cap("Floor space index", Math.max(0, homes) / gross, union(r.s("max_fsi"), shops), `${n(area)} m² × ${v}${shops.length ? `, less ${n(area * v - homes)} m² of shops,` : ""} ÷ ${n(gross)} m² gross per unit`, true);
    } else missing.push("Floor space index");
    if (storeys === null) missing.push("Building height");
    if (plates === null && storeys !== 0) missing.push("Building footprint");
    if (!site.frontage_m && [...YARDS, ...STRIPS, ...STEPS, "private_road_m", "max_front_paving"].some(k => r.v(k) !== null)) missing.push("Setbacks, landscaped strips and step-backs (need the lot frontage)");
    if (plates !== null || storeys === 0) {
      plates ??= [0];
      const taken = Math.max(shopFloor * plates[0], shopLot), even = Math.max(...plates) - Math.min(...plates) < 1;
      // Shops that must cover more of the lot than the yards leave free can't be built, and nor can homes above them.
      const fitsShops = shopLot <= plates[0] + EPS;
      cap("Building envelope", fitsShops ? Math.max(0, sum(plates) - taken) / gross : 0, union(shape.sections, r.s("max_height_m", "max_storeys", "ground_floor_m"), shops),
        !fitsShops ? `Shops must cover ${n(shopLot)} m² of the lot, but there is room for only ${n(plates[0])} m² of building` : (even ? `${n(plates[0])} m² footprint, set by ${shape.by}, × ${storeys} storeys` : `${n(sum(plates))} m² over ${storeys} storeys, from ${n(plates[0])} m² at the ground to ${n(plates.at(-1))} m² at the top`)
        + (shops.length ? `, less ${n(taken)} m² of shops,` : "") + ` ÷ ${n(gross)} m² gross per unit`, true);
    }

    const ratio = r.v("parking_per_unit"), surface = a.surface_parking && ratio !== null; 
    if (ratio === null) missing.push("Parking");
    const groundKeys = ["min_landscaped", ...STRIPS, "max_front_paving", "ground_amenity_per_unit_m2", "exit_yard_m", "private_road_m"];
    if (storeys && full > shopFloor && (surface || r.s(...groundKeys).length)) {
      const w = site.frontage_m, d = site.depth_m, y = shape.yards, doors = a.back_doors ?? !!z.back_doors;
      // A back door in a townhouse is as wide as the home. Elsewhere only the ground-floor homes have one.
      const [door, perDoor] = z.back_doors === "every home" ? [Math.sqrt(gross / full), 1] : [Math.sqrt(a.avg_unit_m2), storeys];
      // Square metres of the lot that u homes use up, by purpose.
      const use = u => {
        const building = Math.max(shopLot, (u * gross + shopLot) / (full - shopFloor)), spaces = surface ? ceil(u * ratio) : 0, parking = spaces * a.parking_m2_per_space;
        let edges = 0, front = 0, road = 0;
        if (w) {
          const rear = Math.max(...strip(r, site.homes_rear, spaces)); edges = rear * w;
          for (const homes of [site.homes_left, site.homes_right]) {
            const [whole, beside] = strip(r, homes, spaces); edges += Math.max(whole * (d - rear), beside * Math.min(d - rear, parking / w));
          }
          front = (1 - (r.v("max_front_paving") ?? 1)) * (r.v("front_setback_m") || 0) * w;
          if (y && r.v("private_road_m")) road = r.v("private_road_m") * Math.min(d, y.front + building / Math.max(1, w - y.left - y.right));
        }
        const exits = doors ? ceil(u / perDoor) * (r.v("exit_yard_m") || 0) * door : 0, amenity = (r.v("ground_amenity_per_unit_m2") || 0) * u;
        return {building, spaces, parking, road, green: Math.max((r.v("min_landscaped") || 0) * area, edges + front + amenity) + exits};
      };
      const share = r.v("max_parking_coverage"), fits = u => {const q = use(u); return q.building + q.parking + q.green + q.road <= area + EPS && (share === null || q.parking <= area * share + EPS)};
      // Every part grows with u, so the largest u that fits can be found by halving.
      let u = 0, over = floor(area * full / gross) + 1;
      while (over - u > 1) {const mid = Math.floor((u + over) / 2); if (fits(mid)) u = mid; else over = mid}
      const q = use(u);
      cap(surface ? "Surface parking fit" : "Open space fit", u, union(surface ? r.s("parking_per_unit", "max_parking_coverage") : [], r.s(...groundKeys.filter(k => k !== "exit_yard_m" || doors)), shops),
        `At ${u} ${u === 1 ? "home" : "homes"}: ${n(Math.round(q.building))} m² of building, ${surface ? `${n(Math.round(q.parking))} m² for ${q.spaces} parking ${q.spaces === 1 ? "space" : "spaces"}, ` : ""}${n(Math.round(q.green))} m² of landscaping${q.road ? ` and ${n(Math.round(q.road))} m² of private road` : ""}, on a ${n(area)} m² lot`
        + (surface && share !== null ? `, with parking on at most ${n(share * 100)}% of it` : ""), true);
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
      not_evaluated: [...missing, ...(z.not_modelled || [])], notes: z.notes || [], storeys, footprint_m2: plates ? plates[0] : null, gross_per_unit: gross, shape};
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
    for (const k of ["ground_amenity_per_unit_m2", "amenity_per_unit_m2"]) if (r.v(k) !== null && has(p.units) && p.units > (r.v("amenity_over_units") || 0)) add(k, "Amenity area", r.v(k) * p.units, p.amenity_m2, false, " m²");
    if (r.v("min_shops_ground") !== null && has(p.footprint_m2)) add("min_shops_ground", "Shops or services", r.v("min_shops_ground") * p.footprint_m2, p.shops_m2, false, " m²");
    if (r.v("min_shops_lot") !== null) add("min_shops_lot", "Shops or services", r.v("min_shops_lot") * area, p.shops_m2, false, " m²");
    const failed = checks.filter(c => c.status === "fail").map(c => c.rule), unknown = checks.filter(c => c.status === "not provided").map(c => c.rule);
    return {layout: LAYOUT.filter(k => z.standards[k]), result: failed.length ? "does not comply" : unknown.length || !checks.length ? "incomplete" : "complies with the rules checked", failed, not_provided: unknown, checks};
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
    for (const z of zones) for (const [k, r] of Object.entries(z.standards)) if (!SPACE.has(k)) cited.set(r.section, cited.get(r.section) || named.has(z.base.toLowerCase()) || named.has(z.code.toLowerCase()));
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
  const api = {feasibility, best, check, strips, withChange, shares, amend, search, words, queryWords};
  if (typeof module !== "undefined") module.exports = api; else root.Zoning = api;
})(this);

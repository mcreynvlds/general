// Answers from the stored bylaw and the person's own files, with no AI. Used wherever Claude isn't available.
// Every figure comes from zones.json, engine.js or the text itself, and is given with its section.
(root => {
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), cap = s => s[0].toUpperCase() + s.slice(1), lower = s => /^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;
  const num = x => x.toLocaleString("en-CA", {maximumFractionDigits: 2}), and = l => l.length < 3 ? l.join(" and ") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`, some = (n, w) => `${num(n)} ${w}${n === 1 ? "" : "s"}`;
  const cite = s => `[s. ${s}]`, unique = l => [...new Set(l)];
  const YARDS = ["front_setback_m", "rear_setback_m", "side_setback_m", "side_setback_2_m", "side_setback_homes_m", "rear_setback_homes_m"];
  // What a question is about, and the rules that answer it.
  const TOPICS = [
    [/\b(height|tall(er)?|high(er)?|storeys?|stories|floors)\b/, ["max_height_m", "max_storeys", "street_wall_m"]],
    [/\bcover(age|ed)?\b/, ["max_lot_coverage"]],
    [/\bfront (yard|setback)|(from|to) the (street|front|sidewalk)/, ["front_setback_m"]],
    [/\b(rear|back) (yard|setback)|(from|to) the (back|rear)/, ["rear_setback_m", "rear_setback_homes_m"]],
    [/\bside (yard|setback)|(from|to) the side/, ["side_setback_m", "side_setback_2_m", "side_setback_homes_m"]],
    [/\bsetbacks?|\byards\b|how close|property line|lot line/, YARDS],
    [/\bfrontage|(lot|how) (width|wide)|narrow/, ["min_frontage_m", "min_frontage_per_unit_m"]],
    [/\blot (size|area)|(big|large|small) .{0,20}\blot\b|minimum lot/, ["min_lot_area_m2", "min_lot_area_per_unit_m2"]],
    [/\bpark(ing)?\b|\bcars?\b|driveway/, ["parking_per_unit", "max_parking_coverage", "max_front_paving", "parking_buffer_m"]],
    [/landscap|green ?space|open space|grass/, ["min_landscaped", "lot_edge_buffer_m", "home_buffer_m", "parking_buffer_m"]],
    [/amenity|balcon/, ["amenity_per_unit_m2", "ground_amenity_per_unit_m2"]],
    [/floor space|\bfsi\b|floor area ratio/, ["max_fsi"]],
    [/\bdensity|per hectare/, ["max_density_uph", "max_units_per_lot"]],
    [/\bshops?\b|\bretail|storefront/, ["min_shops_ground", "min_shops_lot"]],
  ];
  // Everyday names for uses, and the words the bylaw has for them.
  const USES = [
    [/day ?care|child ?care|nursery/, /child care|day nursery/i, "child care"], [/home (business|office|occupation)|(business|office|salon|work) .{0,20}(from|at|in) (my )?home/, /home occupation/i, "a home business"],
    [/church|mosque|temple|synagogue|worship/, /worship/i, "a place of worship"], [/rooming|boarding|lodging/, /rooming|boarding|lodging/i, "a boarding or rooming house"], [/group home/, /group home/i, "a group home"],
    [/\b(b&b|bed and breakfast|airbnb)\b/, /bed and breakfast/i, "a bed and breakfast"], [/basement|granny|in-law|suite|laneway|coach house|garden suite|tiny home|second(ary)? (unit|dwelling)|additional/, /additional residential|with up to|accessory dwelling/i, "an additional unit"],
    [/town ?(house|home)|row ?house/, /townhouse/i, "townhouses"], [/apartments?|condos?|walk-?up/, /apartment/i, "apartments"], [/duplex/, /duplex/i, "a duplex"], [/semi/, /semi-detached/i, "a semi-detached house"],
    [/(single|detached) (family )?(house|home|dwelling)|detached house/, /single detached/i, "a detached house"], [/restaurant|caf[eé]|\bshops?\b|\bstores?\b|retail|\boffices?\b|commercial/, /commercial|retail|shops?|office|service/i, "shops or services"],
    [/senior|retirement|long.term care|nursing/, /senior|retirement|nursing|care/i, "seniors' housing"], [/school/, /school/i, "a school"],
  ];
  const EXACT = /\b(means?|meaning|defin\w*|counts? as|considered|measured?|calculated?)\b/, MEANING = /\b(means?|meaning|defin\w*|counts? as|considered|measured?|calculated?)\b|what('s| is| are) (an? |the )?(?!max|min|allow|permit|zon)/;
  const MANY = /how many .{0,25}(homes?|houses?|units?|apartments?|dwellings?|townhouses?|condos?|people)|what (can|could) (i|we|be) (build|built)|(max\w*|most) (number of )?(homes|units)|how much can (i|we) build/;
  const MORE = /fit more|more (homes|units)|over the limit|over by|increase the|need to change|what are my options|get around/, EXTRA = /additional|basement|granny|in-law|suite|laneway|coach|second(ary)? unit/;

  function sizes(t) {
    const FT = .3048, n = s => +s.replace(/,/g, ""), ft = u => /^(f|')/.test(u || ""), out = {};
    let m = t.match(/(\d[\d.,]*)\s*(m|metres?|meters?|ft|feet|foot|')?\s*(?:by|x|×)\s*(\d[\d.,]*)\s*(m|metres?|meters?|ft|feet|foot|')?/);
    if (m) {const k = ft(m[4] || m[2]) ? FT : 1; out.frontage_m = n(m[1]) * k; out.depth_m = n(m[3]) * k; out.lot_area_m2 = out.frontage_m * out.depth_m}
    m = t.match(/(\d[\d.,]*)\s*(m2|m²|sq\.? ?m\b|square met\w*|sq\.? ?f\w*|square f\w*|ft2|ft²|acres?|hectares?|ha\b)/);
    if (m) {out.lot_area_m2 = n(m[1]) * (/^(sq\.? ?f|square f|ft)/.test(m[2]) ? FT * FT : /^ac/.test(m[2]) ? 4046.86 : /^h/.test(m[2]) ? 1e4 : 1); if (out.frontage_m) out.depth_m = out.lot_area_m2 / out.frontage_m}
    m = !out.frontage_m && t.match(/(\d[\d.,]*)[\s-]*(m|metres?|meters?|ft|feet|foot|')[\s-]*(?:wide|frontage|of frontage|lot width)/);
    if (m) {out.frontage_m = n(m[1]) * (ft(m[2]) ? FT : 1); if (out.lot_area_m2) out.depth_m = out.lot_area_m2 / out.frontage_m}
    return out;
  }

  // The zone codes a question names, longest first so that RM2-TH isn't also read as RM2.
  function named(B, q) {
    const out = []; let t = q.toUpperCase();
    for (const c of unique(B.zones.flatMap(z => [z.code, z.base])).sort((a, b) => b.length - a.length)) {
      const r = RegExp(`(^|[^A-Z0-9-])${esc(c.toUpperCase())}(?![A-Z0-9]|-[A-Z0-9])`, "g");
      if (r.test(t)) {out.push([t.search(r), c]); t = t.replace(r, m => m[0] === c[0] ? " ".repeat(m.length) : m[0] + " ".repeat(m.length - 1))}
    }
    return out.sort((a, b) => a[0] - b[0]).map(x => x[1]);
  }
  const options = (B, code) => {const one = B.zones.filter(z => z.code === code); return one.length ? one : B.zones.filter(z => z.base === code)};

  // Zones a question names in words: a nickname from meta.json, or a kind of building that only some zones are for.
  // An empty list means it is about a zone or place with no numbers on file, so the current zone shouldn't be assumed.
  const BUILDING = [[/walk-?up/, /walk-up/i], [/town ?(house|home)|row ?house/, /townhouse/i], [/apartments?|condos?/, /apartment/i]];
  function nicknamed(B, t, zone) {
    const hit = Object.entries(B.also_called || {}).find(([n]) => t.includes(n)); if (hit) return [].concat(hit[1] || []);
    const kind = BUILDING.find(([r]) => r.test(t)); if (!kind) return null;
    const list = B.zones.filter(z => kind[1].test(z.form || z.name)); if (!list.length || zone && kind[1].test(zone.form || zone.name)) return null;
    return unique(list.map(z => z.base));
  }

  const SAY = {parking_per_unit: v => `each home needs ${some(v, "parking space")}`, max_front_paving: v => `driveways and parking can cover up to ${num(v * 100)}% of the front yard`, max_parking_coverage: v => `ground-level parking can cover up to ${num(v * 100)}% of the lot`, max_units_per_lot: v => `a lot can have up to ${some(v, "home")}`, max_storeys: v => `buildings can have up to ${some(v, "storey")}`};
  const PARTS = new Set(["max_lot_coverage", "min_landscaped", "max_parking_coverage", "max_front_paving", "min_shops_ground", "min_shops_lot"]);
  function rule(B, code, key) {
    const all = options(B, code), has = all.filter(z => z.standards[key]); if (!has.length) return null;
    const label = B.standards[key], unit = label.match(/ \(([^)]*)\)$/)?.[1], name = lower(label.replace(/ \([^)]*\)$/, "")), say = v => PARTS.has(key) ? `${num(v * 100)}%` : `${num(v)}${unit ? unit.includes("/") ? ` ${unit}` : " " + unit : ""}`;
    const groups = new Map(); for (const z of has) {const v = z.standards[key].value; groups.set(v, [...(groups.get(v) || []), z])}
    const from = unique(has.map(z => z.standards[key].section)).map(cite).join(" ");
    if (groups.size === 1 && (has.length === all.length || all.length === 1)) {const v = [...groups.keys()][0]; return `${SAY[key] ? SAY[key](v) : `the ${name} is ${say(v)}`} ${from}`}
    return `the ${name} is ${and([...groups].map(([v, l]) => `${say(v)} for ${l.length > 3 ? "the other types" : l.map(z => lower(z.form || z.code)).join(" or ")}`))} ${from}`;
  }

  // The piece of a section that best matches the question.
  function snippet(Z, text, q, most = 260) {
    const w = Z.queryWords(q), bits = text.split("\n").filter(l => !l.startsWith("   ")).flatMap(l => l.split(/(?<=[.;:])\s+(?=[A-Z(a-z0-9])/)).filter(x => x.length > 2);
    if (!bits.length) return {text: ""};
    const score = b => unique(Z.words(b)).reduce((t, x) => t + (w.get(x) || 0), 0) / (1 + b.length / 900); let at = 0;
    bits.forEach((b, i) => {if (score(b) > score(bits[at])) at = i});
    let out = bits[at], next = at + 1; while (next < bits.length && out.length + bits[next].length < most && (out.length < 90 || /[:;]$/.test(out))) out += " " + bits[next++];
    return {text: out.length > most + 60 ? out.slice(0, most).replace(/\s\S*$/, "") + "…" : out};
  }
  // How much of what was typed a section really contains, so that weak matches in a person's file are left out.
  const share = (Z, s, q) => {const have = new Set(Z.words(`${s.title} ${s.text}`)), typed = [...Z.queryWords(q)].filter(x => x[1] === 1).map(x => x[0]); return typed.length ? typed.filter(x => have.has(x)).length / typed.length : 0};

  function reply(q, {Z, B, zone, site, assume, here = null, label = "", place = null, docs = []}) {
    const t = q.toLowerCase().replace(/[“”]/g, '"').replace(/’/g, "'"), out = [], codes = named(B, q), given = sizes(t), words = codes.length || place ? null : nicknamed(B, t, zone), used = new Set();
    const cited = s => {for (const m of s.matchAll(/\[s\. ([^\]]+)\]/g)) used.add(m[1]); out.push(s)};
    const known = list => {const o = list?.map(z => z[0].replace(/-WS$/i, "")).find(c => options(B, c).length); return o || null};
    const zones = codes.length ? codes : words ? words : place ? [known(place.zones)].filter(Boolean) : here && !known(here) ? [] : zone ? [here && known(here) && options(B, known(here)).includes(zone) ? known(here) : zone.code] : [];
    const mine = /\b(your|my|this|the) (file|document|report|pdf|upload)|\bupload/.test(t) || docs.some(d => t.includes(d.name.toLowerCase().replace(/\.\w+$/, "")));
    const spotZones = codes.length || words ? null : place ? place.zones : here, where = place?.label || label;
    const topics = unique(TOPICS.filter(([r]) => r.test(t)).flatMap(([, k]) => k)), use = USES.find(([r]) => r.test(t)), extra = EXTRA.test(t);

    if (!mine) {
      if (!codes.length && spotZones?.length && (place || /what zon|which zon|zoned|zoning (is|of|for)/.test(t))) out.push(`${where ? cap(where) : "This spot"} is zoned ${and(spotZones.map(z => `${z[0]} (${z[1]})`))}.`);
      // A word the bylaw defines.
      const bare = t.match(/^\s*what(?:'s| is| are) (?:an? |the )?(.+?)\s*\??\s*$/)?.[1];
      const term = (EXACT.test(t) || MEANING.test(t) && !topics.length || bare) && B.sections.filter(s => / /.test(s.section)).map(s => [s, s.section.slice(s.section.indexOf(" ") + 1).toLowerCase().split(/,\s*/).reverse().join(" ")]).filter(([, w]) => RegExp(`\\b${esc(w)}s?\\b`).test(t) || w.split(" ").length > 2 && t.includes(w.replace(/ dwelling$/, ""))).filter(([, w]) => EXACT.test(t) || !topics.length || w === bare).sort((a, b) => b[1].length - a[1].length)[0]?.[0];
      if (term) cited(`${cap(term.section.slice(term.section.indexOf(" ") + 1).toLowerCase())}: “${term.text.replace(/\s+/g, " ").slice(0, 420).trim()}${term.text.length > 420 ? "…" : ""}” ${cite(term.section)}`);

      if (MORE.test(t) && zones.length) {
        const o = options(B, zones[0]), s = {...site, ...given}, z = o.includes(zone) ? zone : Z.best(o, s, assume).zone, r = Z.feasibility(z, s, assume), left = r.limits.filter(l => l.max_units > r.max_units).sort((a, b) => a.max_units - b.max_units)[0];
        if (r.max_units !== null) {
          const hit = r.limits.filter(l => l.max_units === r.max_units); cited(`On this ${num(s.lot_area_m2)} m² lot, ${z.label} allows ${some(r.max_units, "home")}. The limit is ${and(hit.map(l => l.rule.toLowerCase()))}: ${hit[0].working} ${hit[0].sections.map(cite).join(" ")}.`);
          if (left) cited(`Without that rule the next limit is ${left.rule.toLowerCase()}, at ${some(left.max_units, "home")} ${left.sections.map(cite).join(" ")}.`);
          const tries = [["parking below ground or in a structure", {...assume, surface_parking: false}], ["homes of 50 m²", {...assume, avg_unit_m2: Math.min(50, assume.avg_unit_m2)}]].map(([n, a]) => [n, Z.feasibility(z, s, a).max_units]).filter(x => x[1] > r.max_units);
          if (tries.length) out.push(`Within the rules: ${and(tries.map(([n, u]) => `${n} would allow ${u}`))}.`);
          const up = unique(B.zones.map(x => x.base)).map(b => [b, Z.best(options(B, b), s, assume).r.max_units]).filter(x => x[1] > r.max_units).sort((a, b) => b[1] - a[1]).slice(0, 3);
          if (up.length) out.push(`In another zone the same lot could hold more: ${and(up.map(([b, u]) => `${u} in ${b}`))}.`);
          out.push("Going past a rule needs the municipality's approval, through a minor variance for a small change or a rezoning for a larger one.");
        }
      } else if (zones.length && !term) {
        if (MANY.test(t) && !extra) for (const c of zones.slice(0, 3)) {
          const s = {...site, ...(place?.w ? {frontage_m: place.w, depth_m: place.d, lot_area_m2: place.w * place.d} : {}), ...given}, best = Z.best(options(B, c), s, assume), r = best.r;
          if (given.lot_area_m2 && !given.frontage_m) {s.frontage_m = null; s.depth_m = null; best.r = Z.feasibility(best.zone, s, assume)}
          const f = best.r; if (f.max_units === null) continue; const hit = f.limits.filter(l => l.max_units === f.max_units);
          cited(`${c}: up to ${some(f.max_units, "home")} on ${given.lot_area_m2 || place?.w ? "a" : "this"} ${num(Math.round(s.lot_area_m2))} m² lot${best.zone.form ? ` as ${lower(best.zone.form)}` : ""}. The limit is ${and(hit.map(l => l.rule.toLowerCase()))} ${unique(hit.flatMap(l => l.sections)).map(cite).join(" ")}.`);
          if (f.lot_conformity.some(x => x.status === "fail")) out.push(`The lot itself is smaller than ${c} asks for: ${and(f.lot_conformity.filter(x => x.status === "fail").map(x => `${x.rule.toLowerCase()} should be at least ${num(x.required)} ${/area/i.test(x.rule) ? "m²" : "m"}`))}.`);
        }
        for (const c of zones.slice(0, 4)) {
          const l = topics.filter(k => !(k === "parking_per_unit" && use?.[2] === "shops or services")).map(k => rule(B, c, k)).filter(Boolean); if (l.length) cited(`In ${c}, ${l.slice(0, 5).join("; ")}.`);
        }
        if (use && !topics.length && !words || use && codes.length || /\buses?\b|permitted|allowed in|what('s| is) allowed/.test(t) && !topics.length) for (const c of zones.slice(0, 3)) {
          const z = options(B, c), uses = unique(z.flatMap(x => x.permitted_uses)), hit = use && uses.filter(u => use[1].test(u)), from = z[0].uses_section ? " " + cite(z[0].uses_section) : "";
          if (use && hit.length) cited(`${c} permits ${use[2]}. The bylaw's words: ${and(hit.slice(0, 3).map(lower))}${from}.`);
          else if (use && !topics.length) cited(`${cap(use[2])} ${/s$/.test(use[2]) && !/^an? /.test(use[2]) ? "aren't" : "isn't"} among the uses on file for ${c}. It permits ${uses.map(lower).join(", ")}${from}.`);
          else if (!use) cited(`${c} permits ${uses.map(lower).join(", ")}${from}.`);
        }
        // The plain-English notes kept with the zone, when they are about the same thing.
        const w = [...Z.queryWords(q)].filter(x => x[1] >= .6).map(x => x[0]), notes = unique(zones.slice(0, 2).flatMap(c => options(B, c).flatMap(z => z.notes || []))).map(n => [n, w.filter(x => new Set(Z.words(n)).has(x)).length]).filter(x => x[1] >= 2).sort((a, b) => b[1] - a[1]).slice(0, 2);
        for (const [n] of notes) cited(n.replace(/\((s\. [^)]+)\)/g, (m, r) => r.slice(3).split(/,\s*(?:s\.\s*)?/).map(cite).join(" ")));
      }
      if (out.length && spotZones) for (const z of spotZones) for (const [kind, list] of [["SP", z[2]], ["H", z[3]]]) for (const n of list) {
        const s = B.sections.find(s => RegExp(`\\(?${kind}\\s?-?\\s*${n}\\b`).test(s.title))?.section; out.push(kind === "SP" ? `Special provision ${n} applies to this property and can change these rules${s ? " " + cite(s) : ""}.` : `Hold H-${n} means nothing can be built here until the City lifts it${s ? " " + cite(s) : ""}.`);
      }
      // The current zone narrows a search that names none, such as "how big can my shed be".
      const about = codes.length || words ? "" : place || here ? (place?.zones || here).map(z => z[0]).join(" ") : "", found = Z.search(B.sections, q, 5, B), near = unique([...found, ...(about && found.length ? Z.search(B.sections, `${q} ${about}`, 3, B) : [])]), direct = out.length > 0, sure = codes.length || place;
      if (direct && !MORE.test(t) && !(codes.length && topics.length)) {const more = near.filter(s => !used.has(s.section) && !(B.exceptions && s.section.startsWith(B.exceptions)) && share(Z, s, q) >= (sure ? .5 : .34)).slice(0, sure ? 2 : 3); for (const s of more) {const b = snippet(Z, s.text, q, 200); out.push(b.text ? `Also see ${cite(s.section)}: “${b.text}”` : `Also see the table in ${cite(s.section)}.`)}}
      else if (!direct) for (const s of near.slice(0, 4)) {const b = snippet(Z, s.text, q); out.push(`${s.title && s.title !== "Definition" ? s.title.replace(/…$/, "") : cap(s.section.replace(/^[\d.]+ /, ""))}${b.text ? `: “${b.text}”` : ", in the table"} ${cite(s.section)}`)}
    }
    // The person's own files. Each passage names its file.
    const bare = q.replace(/\b(files?|documents?|reports?|pdfs?|upload(ed)?|says?|said|about|mentions?|according|tell|find|show)\b/gi, " "), ask = Z.words(bare).length ? bare : q;
    const files = docs.flatMap(d => Z.search(d.sections, ask, 4).map((s, rank) => ({d, s, n: share(Z, s, ask), rank}))).filter(x => x.n >= (mine ? .25 : .5)).sort((a, b) => a.rank - b.rank || b.n - a.n).slice(0, mine ? 4 : 3);
    for (const {d, s} of files) {const b = snippet(Z, s.text, ask); if (b.text && out.some(o => o.includes(b.text.slice(0, 80)))) continue; out.push(`In ${d.name}: ${b.text ? `“${b.text}”` : `the table in “${s.title}”`} [${d.key} ${s.section}]`)}
    return {text: out.join("\n\n"), found: out.length > 0};
  }

  const api = {reply, named, sizes};
  if (typeof module !== "undefined") module.exports = api; else root.Answers = api;
})(this);

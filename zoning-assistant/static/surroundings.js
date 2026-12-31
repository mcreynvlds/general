// Real buildings and streets for the 3D view, from a city's own tiles (see app/fetch_map.py) or a GeoJSON file.
// Reads OpenStreetMap-style tags and most city open data exports: any outline with a height or storeys field will do.
// Positions are metres east and north of the middle of the map. Nothing here touches the zoning maths.
(function (root) {
  const ROAD = {motorway: 22, trunk: 16, primary: 15, secondary: 13, tertiary: 10, residential: 8, unclassified: 8, living_street: 7, service: 5, unknown: 5, road: 8};
  const MINOR = new Set(["service", "unknown"]), SKIP = /^(footway|path|cycleway|steps|track|pedestrian|corridor|proposed|construction|bridleway|platform|raceway)$/;
  const HEIGHT = /^(building[:_ ]?|bldg[_ ]?|est[_ ]?|avg[_ ]?|max[_ ]?|roof[_ ]?)*(height|hgt|ht)([_ ]?m)?$/i, LEVELS = /^(building[:_ ]?|bldg[_ ]?|no[_ ]?|num(ber)?[_ ]?(of[_ ]?)?)*(levels|floors|storeys|stories)$/i;
  const GUESS = 6, REACH = 1200, MOST = 6000;
  const read = (p, re) => {for (const k in p) if (re.test(k)) {const v = parseFloat(p[k]); if (v > 0) return /'|ft|feet/i.test(p[k]) ? v * .3048 : v} return 0};
  const area = r => {let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return a / 2};
  const mid = r => {let x = 0, y = 0; for (const p of r) {x += p[0]; y += p[1]} return [x / r.length, y / r.length]};

  function parse(data, fallback = "Your map") {
    const list = Array.isArray(data?.features) ? data.features : data?.type === "Feature" ? [data] : null;
    if (!list?.length) throw Error("This isn't a GeoJSON file with map features in it.");
    const first = c => typeof c?.[0] === "number" ? c : c?.length ? first(c[0]) : null, at = list.map(f => first(f.geometry?.coordinates)).filter(Boolean);
    if (!at.length) throw Error("This file has no shapes in it.");
    if (at.some(([x, y]) => Math.abs(x) > 180 || Math.abs(y) > 90)) throw Error("This file uses map-grid coordinates. Export it again with longitude and latitude (WGS 84).");
    const med = i => at.map(p => p[i]).sort((a, b) => a - b)[at.length >> 1], c = data.center || [med(0), med(1)], kx = 111320 * Math.cos(c[1] * Math.PI / 180), ky = 110540;
    const m = p => [(p[0] - c[0]) * kx, (p[1] - c[1]) * ky], ring = r => {r = r.map(m); const [a, b] = [r[0], r.at(-1)]; if (r.length > 3 && a[0] === b[0] && a[1] === b[1]) r.pop(); return r};
    const out = {name: String(data.name || fallback), credit: String(data.credit || ""), lat: c[1], buildings: [], streets: [], water: [], parks: [], beach: [], creeks: [], rails: [], trees: [], guessed: 0, dropped: 0};
    for (const f of list) {
      const p = {...f.properties?.tags, ...f.properties}, g = f.geometry; if (!g?.coordinates) continue;
      const many = g.type.startsWith("Multi"), parts = many ? g.coordinates : [g.coordinates], kind = g.type.replace("Multi", "");
      for (const co of parts) {
        if (kind === "Point") {if (p.natural === "tree") out.trees.push(m(co)); continue}
        if (kind === "LineString") {
          const pts = co.map(m);
          if (p.railway) out.rails.push(pts); else if (p.waterway || p.natural === "water") out.creeks.push(pts);
          else if (!SKIP.test(p.highway || "") && !p.barrier && !p.boundary && !p.power) {const cls = String(p.highway || "road").replace(/_link$/, ""); out.streets.push({name: p.name || p.street || p.STREET || p.STREET_NAME || p.FULL_NAME || "", w: ROAD[cls] || 8, minor: MINOR.has(cls), pts})}
          continue;
        }
        if (kind !== "Polygon" || co[0]?.length < 4) continue;
        const rings = co.map(ring); if (Math.abs(area(rings[0])) < 4) continue;
        if (!p.building && !p["building:part"]) {
          if (p.natural === "water" || p.natural === "bay" || p.water || p.waterway) {out.water.push(rings); continue}
          if (p.natural === "beach" || p.natural === "sand") {out.beach.push(rings); continue}
          if (/^(park|garden|pitch|playground|golf_course|nature_reserve)$/.test(p.leisure) || /^(grass|forest|recreation_ground|cemetery|meadow)$/.test(p.landuse) || p.natural === "wood") {out.parks.push(rings); continue}
          if (p.natural || p.leisure || p.landuse || p.amenity || p.boundary || p.place || p.highway) continue;
        }
        const h = Math.max(read(p, HEIGHT), read(p, LEVELS) * 3), o = mid(rings[0]); if (!h) out.guessed++;
        out.buildings.push({rings, at: o, h: Math.min(h || GUESS, 500), known: h > 0});
      }
    }
    if (!out.buildings.length) throw Error("This file has no building outlines in it.");
    if (!trim(out)) throw Error("The buildings in this file are too far apart to show around one lot.");
    return out;
  }
  // Keep what is near the middle, so one huge file can't stall the page.
  function trim(out, reach = REACH) {
    const near = out.buildings.map(b => [Math.hypot(...b.at), b]).sort((a, b) => a[0] - b[0]), keep = near.filter(x => x[0] <= reach).slice(0, MOST);
    out.dropped = near.length - keep.length; out.buildings = keep.map(x => x[1]); out.guessed = out.buildings.filter(b => !b.known).length;
    out.streets = out.streets.filter(s => s.pts.some(p => Math.hypot(...p) < reach + 200));
    const far = keep.length ? Math.min(650, keep.at(-1)[0] * .75) : 650;
    out.names = [...new Set(out.streets.filter(s => !s.minor && s.name && s.pts.some(p => Math.hypot(...p) < far)).map(s => s.name))].sort();
    return keep.length;
  }

  // The names of a city's tiles within reach of a point. Positions in a city are metres from its own centre.
  const around = (city, [x, y], reach = REACH) => city.tiles.filter(n => {const [i, j] = n.split("_").map(v => v * city.tile), c = city.tile; return Math.hypot(Math.max(i - x, 0, x - i - c), Math.max(j - y, 0, y - j - c)) < reach});
  // One map around a point, from [name, tile] pairs. Steps in a line are decimetres from the point before.
  function join(city, tiles, at) {
    const out = {name: city.name, credit: city.credit, lat: city.center[1] + at[1] / 110540, at, buildings: [], streets: [], water: [], parks: [], beach: [], creeks: [], rails: [], trees: [], zones: []}, seen = new Set();
    for (const [name, t] of tiles) {
      const [i, j] = name.split("_").map(v => v * city.tile), ox = i - at[0], oy = j - at[1];
      const line = l => {const r = []; let x = 0, y = 0; for (let k = 0; k < l.length; k += 2) {x += l[k]; y += l[k + 1]; r.push([ox + x / 10, oy + y / 10])} return r}, once = k => !seen.has(k) && seen.add(k);
      for (const [h, ...r] of t.b || []) {const rings = r.map(line); out.buildings.push({rings, at: mid(rings[0]), h: Math.min(h / 10 || GUESS, 500), known: h > 0})}
      for (const [k, cls, n, l] of t.r || []) if (once(k)) out.streets.push({name: t.names[n], w: ROAD[cls] || 8, minor: MINOR.has(cls), pts: line(l)});
      for (const [k, l] of t.l || []) if (once(k)) out.rails.push(line(l));
      for (const [k, to] of [["w", "water"], ["p", "parks"], ["s", "beach"]]) for (const r of t[k] || []) out[to].push(r.map(line));
      for (const [k, ...r] of t.z || []) out.zones.push([t.zones[k], r.map(line)]);
      for (const l of t.c || []) out.creeks.push(line(l)); for (const l of t.t || []) out.trees.push(line(l)[0]);
    }
    trim(out, 1000); return out;
  }
  // The city's zones at a point on the map, each [code, name, [special provisions], [holds], bylaw].
  const zonesAt = (map, [x, y]) => {const out = new Map(); for (const [z, r] of map.zones || []) if (inside(r[0], x, y) && !r.slice(1).some(h => inside(h, x, y))) out.set(z.join("|"), z); return [...out.values()]};
  // A spot on the lot as a point on the map: x along the street from its middle, z back from the front line as a negative.
  const onMap = ({o, dir}, x, z) => [o[0] - dir[1] * x + dir[0] * z, o[1] + dir[0] * x + dir[1] * z];
  const within = (city, p) => city.limits.some(r => inside(unstep(r[0]), ...p) && !r.slice(1).some(h => inside(unstep(h), ...p)));
  const unstep = l => {const r = []; let x = 0, y = 0; for (let k = 0; k < l.length; k += 2) {x += l[k]; y += l[k + 1]; r.push([x / 10, y / 10])} return r};

  // Address search. Every way of writing a street, "St Vincent St." or "saint vincent street", comes down to one form.
  const SHORT = {street: "st", saint: "st", avenue: "ave", av: "ave", road: "rd", drive: "dr", crescent: "cres", cr: "cres", court: "crt", ct: "crt", boulevard: "blvd", place: "pl", terrace: "terr", ter: "terr", square: "sq", circle: "cir", circ: "cir", parkway: "pkwy", pky: "pkwy", heights: "hts", gardens: "gdns", highway: "hwy", trail: "trl", tr: "trl", ln: "lane", north: "n", south: "s", east: "e", west: "w"};
  const short = w => SHORT[w] || w, words = t => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f.']/g, "").split(/[^a-z0-9/]+/).filter(Boolean);
  // book is {street: [[number, x, y, [zones], width, depth], ...]}. Returns the best few places, each with exact: true when
  // the number is on file.
  function find(book, text, most = 6) {
    let t = text.trim().replace(/^(unit|suite|apt|apartment|#)\s*[\w-]+[\s,-]+(?=\d)/i, "").replace(/^[a-z]?\d+[a-z]?\s*-\s*(?=\d)/i, "").split(",")[0].replace(/(\S\s+\S.*?)\s+barrie\b.*$/i, "$1");
    const [, no, tail = "", rest] = t.match(/^(\d+)\s?([a-z]?|\d\/\d)\s+(.*)$/i) || [, "", "", t], q = words(rest), out = [];
    if (!q.length) return out;
    const hits = [];
    for (const s in book) {
      const w = words(s); let i = 0, first = 0, full = 0;
      // Words must come in order. Each may be cut short, so results show while someone is still typing.
      const ok = q.every((x, k) => {while (i < w.length && !(short(w[i]) === short(x) || w[i].startsWith(x))) i++; if (!k) first = i; if (short(w[i] || "") === short(x)) full++; return i++ < w.length});
      if (ok) hits.push([first * 4 + (w.length - full), s]);
    }
    hits.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
    const n = no + (/\//.test(tail) ? " " + tail : tail.toUpperCase()), add = (s, [k, x, y, zones, w, d], exact) => out.length < most && out.push({label: `${k} ${s}`, street: s, number: k, at: [x, y], zones, w, d, exact});
    if (!no) {for (const [, s] of hits.slice(0, most)) out.push({label: s, street: s, number: "", at: book[s][book[s].length >> 1].slice(1, 3), exact: true}); return out}
    for (const [, s] of hits) {const a = book[s].find(a => a[0] === n); if (a) add(s, a, true)}
    const exact = out.length;
    for (const [, s] of hits.slice(0, 4)) for (const a of book[s]) if (a[0] !== n && a[0].startsWith(no)) add(s, a, false);
    // Nothing starts with that number: offer the closest ones on the same side of the street.
    if (!exact && !out.length) for (const [, s] of hits.slice(0, 3)) for (const a of book[s].map(a => [Math.abs(parseInt(a[0]) - no) + (parseInt(a[0]) - no & 1 ? 9 : 0), a]).sort((a, b) => a[0] - b[0]).slice(0, 3)) add(s, a[1], false);
    return out;
  }
  // The address nearest a point, on that street if it has any close by.
  function closest(book, at, street) {
    let best = null, low = 60;
    for (const s of book[street] ? [street] : []) for (const [n, x, y] of book[s]) {const d = Math.hypot(x - at[0], y - at[1]); if (d < low) {low = d; best = {label: `${n} ${s}`, number: n, street: s, away: d}}}
    return best;
  }

  // The lot's own axes: x along the street, z out towards it, 0 at the middle of the front lot line.
  const toLot = ({o, dir}) => ([e, n]) => {e -= o[0]; n -= o[1]; return [-dir[1] * e + dir[0] * n, dir[0] * e + dir[1] * n]};
  const inside = (r, x, y) => {let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c};
  // Does a line segment touch the box [x0, z0, x1, z1]?
  function cuts(a, b, [x0, z0, x1, z1]) {
    let t0 = 0, t1 = 1; const dx = b[0] - a[0], dz = b[1] - a[1];
    for (const [p, q] of [[-dx, a[0] - x0], [dx, x1 - a[0]], [-dz, a[1] - z0], [dz, z1 - a[1]]]) {
      if (!p) {if (q < 0) return false; continue}
      const t = q / p; if (p < 0) {if (t > t1) return false; if (t > t0) t0 = t} else {if (t < t0) return false; if (t < t1) t1 = t}
    }
    return true;
  }
  const touches = (r, box) => r.some((p, i) => cuts(p, r[(i + 1) % r.length], box)) || inside(r, (box[0] + box[2]) / 2, (box[1] + box[3]) / 2);
  // Indexes of the real buildings standing on the lot. The model leaves them out.
  function onLot(map, place, w, d) {
    const f = toLot(place), box = [-w / 2 + .5, -d + .5, w / 2 - .5, -.5], far = Math.hypot(w, d) + 200, out = [];
    map.buildings.forEach((b, i) => {if (Math.abs(b.at[0] - place.o[0]) < far && Math.abs(b.at[1] - place.o[1]) < far && touches(b.rings[0].map(f), box)) out.push(i)});
    return out;
  }
  // A lot facing the street at one point on it. side is 1 or -1.
  function facing(s, i, t, side) {
    const [a, b] = [s.pts[i], s.pts[i + 1]], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], dir = [u[1] * side, -u[0] * side], off = Math.max(10, s.w / 2 + 5);
    return {o: [a[0] + (b[0] - a[0]) * t - dir[0] * off, a[1] + (b[1] - a[1]) * t - dir[1] * off], dir, off, curb: off - s.w / 2, street: s.name};
  }
  function cost(map, place, w, d) {
    const f = toLot(place), box = [-w / 2 - 2, -d - 2, w / 2 + 2, -1]; let c = Math.hypot(...place.o) / 90 + onLot(map, place, w, d).length * 4;
    for (const s of map.streets) if (Math.abs(s.pts[0][0] - place.o[0]) < 900 && Math.abs(s.pts[0][1] - place.o[1]) < 900) {const q = s.pts.map(f), r = s.w / 2 + 1.5, wide = [-w / 2 - r, -d - r, w / 2 + r, s.minor ? -1 : r]; if (q.some((p, i) => i && cuts(q[i - 1], p, wide))) c += s.minor ? 1.5 : 40}
    for (const r of map.water) if (touches(r[0].map(f), box)) c += 200;
    for (const r of map.parks) if (touches(r[0].map(f), box)) c += 12;
    // Between neighbours beats the middle of a car park.
    return c - Math.min(8, map.buildings.filter(b => Math.hypot(b.at[0] - place.o[0], b.at[1] - place.o[1]) < 55).length) * .9;
  }
  // The clearest spot along a named street, close to the middle of the map.
  function along(map, name, w, d) {
    let best = null, low = Infinity;
    for (const s of map.streets) if (s.name === name && !s.minor) for (let i = 0; i + 1 < s.pts.length; i++) {
      const L = Math.hypot(s.pts[i + 1][0] - s.pts[i][0], s.pts[i + 1][1] - s.pts[i][1]);
      for (let k = 0, n = Math.max(1, Math.round(L / 12)); k < n; k++) for (const side of [1, -1]) {const p = facing(s, i, (k + .5) / n, side), c = cost(map, p, w, d); if (c < low) {low = c; best = p}}
    }
    return best;
  }
  // The lot on the side of the nearest street that a point is on. With a street name, that street comes first.
  function nearest(map, at, name) {
    let best = null, low = Infinity; const key = name && words(name).map(short).join(" ");
    for (const s of map.streets) if (key ? words(s.name).map(short).join(" ") === key : !s.minor) for (let i = 0; i + 1 < s.pts.length; i++) {
      const [a, b] = [s.pts[i], s.pts[i + 1]], dx = b[0] - a[0], dy = b[1] - a[1], q = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / q)), e = at[0] - a[0] - dx * t, n = at[1] - a[1] - dy * t, r = Math.hypot(e, n);
      if (r < low) {low = r; best = facing(s, i, t, dx * n - dy * e > 0 ? 1 : -1)}
    }
    return low < 120 ? best : name ? nearest(map, at) : null;
  }
  root.Surroundings = {parse, around, join, zonesAt, onMap, within, find, closest, along, nearest, onLot, toLot, touches, area};
  if (typeof module !== "undefined") module.exports = root.Surroundings;
})(typeof self !== "undefined" ? self : globalThis);

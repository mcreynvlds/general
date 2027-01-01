// The 3D massing model. It draws only numbers handed to it by app.js.
// Axes in metres: x runs along the street, y is up, z points south to the street.
// The lot sits at x = -w/2..w/2, z = -d..0, or fills its real outline where the city publishes one. Neighbours are generic, or real ones from surroundings.js.
window.Model = (() => {
  const T = window.THREE, V = (x, y, z) => new T.Vector3(x, y, z);
  // A plain white or charcoal city, so the orange building is the one thing with colour.
  const LIGHT = {bg: "#eeedeb", ground: "#f3f2f0", block: "#ffffff", roof: "#fbfaf9", road: "#e2e0dc", walk: "#f7f6f4", mark: "#fbfbfa", lawn: "#dfe6d3", park: "#e3ead9", sand: "#efe8da", water: "#cfe0ea", pave: "#e6e4e0", line: "#a5a29c", edge: "#b9b6b0", clad: "#ff7434", clad2: "#ec5c1c", slab: "#fff0e6", glass: "#6b2a10", slate: "#c94a12", tree: "#b9cba2", tree2: "#cbd9b8", trunk: "#a39a8d", ink: "#141414", accent: "#ff5a14", bad: "#d13a22", car: "#ffffff", sun: 2.45, sky: 1.95, low: "#c9c6c0"};
  const DARK = {bg: "#0e0e10", ground: "#19191c", block: "#36363b", roof: "#3e3e44", road: "#101012", walk: "#222226", mark: "#3a3a40", lawn: "#28321f", park: "#20281a", sand: "#2f2b22", water: "#152a38", pave: "#2a2a2e", line: "#66646a", edge: "#1a1a1d", clad: "#ff7434", clad2: "#ec5c1c", slab: "#ffe4d4", glass: "#4a1c0a", slate: "#c94a12", tree: "#56664c", tree2: "#495741", trunk: "#5c554c", ink: "#f5f4f2", accent: "#ff8b57", bad: "#ff7a63", car: "#7d7b80", sun: 2.6, sky: 1.25, low: "#3a3a3d"};
  let P = LIGHT, renderer, scene, cam, sun, hemi, host, layer, hooks, root, south, mine = null, body = null, mark = null, carry = null, handle, raf = 0, last = 0, data = null;
  let safe = [0, 0], pan = [0, 0], floats = [], frozen = false, zoom = 1, frame = {r: 40, t: null, box: [-15, 0, -40, 15, 12, 0]}, view = "3d", light = {day: "sep", hour: 14.5}, show = {envelope: true, context: true};
  const VIEWS = {"3d": {az: 34, el: 29, fov: 26}, plan: {az: 0, el: 89.9, fov: 6}, street: {az: 0, el: 5, fov: 22}};
  const cur = {az: 48, el: 40, fov: 26, r: 60, x: 0, y: 4, z: -20}, goal = {...cur};
  const still = matchMedia("(prefers-reduced-motion:reduce)");
  const rng = s => () => {s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296};
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // Downtown has towers. One that stands between the camera and the lot is drawn as a low footprint, so zooming in
  // never ends up inside it. Each building carries [x, z, radius, height]; the same sum runs here and on the graphics card.
  const eye = V(0, 100, 0), at = V(0, 0, -20), span = {value: 30}, lot = {value: new T.Vector4()}, size = {value: new T.Vector2()}, LOW = `
uniform vec3 uEye; uniform vec3 uAt; uniform float uSpan; uniform vec4 uLot; uniform vec2 uSize; attribute vec4 plot;
float lowered(vec4 b) {
  // Where the building is being dragged to, whatever stands there makes room.
  vec2 o = b.xy - uLot.xy; if (abs(dot(o, uLot.zw)) < uSize.x && abs(dot(o, vec2(-uLot.w, uLot.z))) < uSize.y) return 1.;
  vec2 d = uAt.xz - uEye.xz; float L = max(length(d), 1.); vec2 u = d / L, q = b.xy - uEye.xz;
  float along = dot(q, u), t = clamp(along / L, 0., 1.), wide = mix(.08 * L + 4., uSpan, t);
  float across = 1. - smoothstep(wide + b.z * .5, wide + b.z + 3., abs(dot(q, vec2(-u.y, u.x))));
  float before = 1. - smoothstep(L - uSpan - b.z * .6 - 6., L - uSpan * .7, along);
  float sight = uEye.y * (1. - clamp(along / max(L - uSpan * .5, 1.), 0., 1.));
  return across * before * smoothstep(-2., 3., b.w - sight);
}
`;
  function lowers(m) {
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, {uEye: {value: eye}, uAt: {value: at}, uSpan: span, uLot: lot, uSize: size});
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>" + LOW).replace("#include <project_vertex>",
        "float keep = mix(1., .5 / max(plot.w, .5), lowered(plot)); vec4 mvPosition = modelViewMatrix * vec4(transformed.x, transformed.y * keep, transformed.z, 1.); gl_Position = projectionMatrix * mvPosition;");
    };
    m.customProgramCacheKey = () => "lowers"; return m;
  }

  // Collects flat-shaded faces and the edge lines architects draw over them.
  class Mesher {
    constructor() {this.p = []; this.n = []; this.c = []; this.l = []; this.cache = {}; this.plot = null; this.pp = []; this.lp = []}
    col(hex) {return this.cache[hex] ??= new T.Color(hex)}
    face(pts, hex, shade) {
      const [a, b, c] = pts, u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], m = Math.hypot(...n) || 1, k = this.col(hex);
      for (const i of pts.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2]) {const s = shade ? shade[i] : 1; this.p.push(...pts[i]); this.n.push(n[0] / m, n[1] / m, n[2] / m); this.c.push(k.r * s, k.g * s, k.b * s); if (this.plot) this.pp.push(...this.plot)}
    }
    line(...pts) {for (let i = 1; i < pts.length; i++) {this.l.push(...pts[i - 1], ...pts[i]); if (this.plot) this.lp.push(...this.plot, ...this.plot)}}
    // Walls darken slightly towards the ground, which reads as soft contact shadow.
    box(x0, y0, z0, x1, y1, z1, hex, {edges = true, ao = 1, top = hex} = {}) {
      const s = [ao, ao, 1, 1];
      this.face([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], top);
      this.face([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], hex, s); this.face([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], hex, s);
      this.face([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], hex, s); this.face([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], hex, s);
      if (edges) {this.line([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [x0, y1, z0]); for (const [x, z] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]) this.line([x, y0, z], [x, y1, z])}
    }
    flat(x0, z0, x1, z1, y, hex) {this.face([[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]], hex)}
    gable(x0, z0, x1, z1, y, rise, alongX, roof, wall, o = .35) {
      const r = y + rise, xm = (x0 + x1) / 2, zm = (z0 + z1) / 2, dy = alongX ? rise * o / ((z1 - z0) / 2) : rise * o / ((x1 - x0) / 2), e = y - dy, a = x0 - o, b = x1 + o, c = z0 - o, d = z1 + o;
      if (alongX) {
        this.face([[a, e, d], [b, e, d], [b, r, zm], [a, r, zm]], roof); this.face([[b, e, c], [a, e, c], [a, r, zm], [b, r, zm]], roof);
        this.face([[x1, y, z1], [x1, y, z0], [x1, r, zm]], wall); this.face([[x0, y, z0], [x0, y, z1], [x0, r, zm]], wall);
        this.line([a, e, d], [b, e, d], [b, r, zm], [a, r, zm], [a, e, d]); this.line([b, r, zm], [b, e, c], [a, e, c], [a, r, zm]);
      } else {
        this.face([[a, e, c], [a, e, d], [xm, r, d], [xm, r, c]], roof); this.face([[b, e, d], [b, e, c], [xm, r, c], [xm, r, d]], roof);
        this.face([[x0, y, z1], [x1, y, z1], [xm, r, z1]], wall); this.face([[x1, y, z0], [x0, y, z0], [xm, r, z0]], wall);
        this.line([a, e, c], [a, e, d], [xm, r, d], [xm, r, c], [a, e, c]); this.line([xm, r, d], [b, e, d], [b, e, c], [xm, r, c]);
      }
    }
    // Outlines are lists of [x, z]. Turned so faces point up and out.
    turned(rings) {return rings.map((r, i) => {let a = 0; r.forEach((p, k) => {const q = r.at(k - 1); a += (p[0] - q[0]) * (p[1] + q[1])}); return a > 0 === !i ? r : [...r].reverse()})}
    sheet(rings, y, hex) {
      const v = rings.map(r => r.map(p => new T.Vector2(p[0], -p[1]))), all = rings.flat();
      for (const t of T.ShapeUtils.triangulateShape(v[0], v.slice(1))) this.face(t.map(i => [all[i][0], y, all[i][1]]), hex);
    }
    block(rings, h, hex, top) {
      rings = this.turned(rings); this.sheet(rings, h, top);
      for (const r of rings) r.forEach((b, i) => {
        const a = r.at(i - 1), c = r[(i + 1) % r.length];
        this.face([[a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], h, b[1]], [a[0], h, a[1]]], hex, [.84, .84, 1, 1]); this.line([a[0], h, a[1]], [b[0], h, b[1]]);
        const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]]; if (Math.abs(u[0] * v[1] - u[1] * v[0]) > .3 * Math.hypot(...u) * Math.hypot(...v)) this.line([b[0], 0, b[1]], [b[0], h, b[1]]);
      });
    }
    ribbon(pts, w, y, hex) {
      const r = w / 2;
      pts.forEach((b, i) => {
        if (i) {const a = pts[i - 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L > .01) {const x = (b[1] - a[1]) / L * r, z = -(b[0] - a[0]) / L * r; this.face([[a[0] + x, y, a[1] + z], [a[0] - x, y, a[1] - z], [b[0] - x, y, b[1] - z], [b[0] + x, y, b[1] + z]], hex)}}
        for (let k = 0; k < 8; k++) {const s = k * Math.PI / 4, t = s + Math.PI / 4; this.face([[b[0], y, b[1]], [b[0] + Math.sin(s) * r, y, b[1] + Math.cos(s) * r], [b[0] + Math.sin(t) * r, y, b[1] + Math.cos(t) * r]], hex)}
      });
    }
    // Flat ground is painted in the order it was added, first of all, without a depth test: layers a few centimetres
    // apart would otherwise flicker through each other. "under" is that paint order.
    into(group, {cast = true, receive = true, edge = P.edge, opacity = .75, mat, under = 0} = {}) {
      if (this.p.length) {
        const g = new T.BufferGeometry();
        for (const [k, a] of [["position", this.p], ["normal", this.n], ["color", this.c]]) g.setAttribute(k, new T.Float32BufferAttribute(a, 3));
        const m = new T.Mesh(g, mat || new T.MeshLambertMaterial({vertexColors: true, side: T.DoubleSide, shadowSide: T.FrontSide, polygonOffset: !under, polygonOffsetFactor: 1, polygonOffsetUnits: 1, depthTest: !under, depthWrite: !under}));
        if (under) m.renderOrder = under - 100;
        if (this.pp.length) {g.setAttribute("plot", new T.Float32BufferAttribute(this.pp, 4)); lowers(m.material)}
        m.castShadow = cast; m.receiveShadow = receive; group.add(m);
      }
      if (this.l.length) {const l = lines(this.l, edge, {opacity}); if (this.lp.length) {l.geometry.setAttribute("plot", new T.Float32BufferAttribute(this.lp, 4)); lowers(l.material)} group.add(l)}
      return this;
    }
  }
  function lines(a, color, {opacity = 1, over = false, dash = 0} = {}) {
    const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(a, 3));
    const o = {color, transparent: true, opacity, depthTest: !over, fog: !over}, l = new T.LineSegments(g, dash ? new T.LineDashedMaterial({...o, dashSize: dash, gapSize: dash * .7}) : new T.LineBasicMaterial(o));
    if (dash) l.computeLineDistances(); if (over) l.renderOrder = 5; return l;
  }
  const ringed = (r, y) => r.flatMap((p, i) => {const q = r[(i + 1) % r.length]; return [p[0], y, p[1], q[0], y, q[1]]});
  const loop = (x0, z0, x1, z1, y) => [x0, y, z0, x1, y, z0, x1, y, z0, x1, y, z1, x1, y, z1, x0, y, z1, x0, y, z1, x0, y, z0];

  function planted(group, trees) {
    if (!trees.length) return;
    const crown = new T.InstancedMesh(new T.IcosahedronGeometry(1, 3), new T.MeshLambertMaterial(), trees.length), trunk = new T.InstancedMesh(new T.CylinderGeometry(.1, .15, 1, 6), new T.MeshLambertMaterial({color: P.trunk}), trees.length), m = new T.Matrix4(), q = new T.Quaternion();
    trees.forEach(([x, z, r], i) => {const h = r * 2.35; crown.setMatrixAt(i, m.compose(V(x, h, z), q, V(r, r * 1.16, r))); crown.setColorAt(i, new T.Color(i % 3 ? P.tree : P.tree2)); trunk.setMatrixAt(i, m.compose(V(x, h * .32, z), q, V(1, h * .64, 1)))});
    for (const o of [crown, trunk]) {o.castShadow = o.receiveShadow = true; group.add(o)}
  }
  function people(group, at) {
    const b = new T.InstancedMesh(new T.CapsuleGeometry(.17, 1.1, 3, 8), new T.MeshLambertMaterial({color: P.ink}), at.length), h = new T.InstancedMesh(new T.SphereGeometry(.13, 8, 6), new T.MeshLambertMaterial({color: P.ink}), at.length), m = new T.Matrix4();
    at.forEach(([x, z], i) => {b.setMatrixAt(i, m.makeTranslation(x, .78, z)); h.setMatrixAt(i, m.makeTranslation(x, 1.62, z))});
    b.castShadow = true; group.add(b, h);
  }
  function car(M, x, z, along, hex = P.car) {
    const [a, b] = along ? [2.15, .88] : [.88, 2.15], [c, d] = along ? [1.15, .78] : [.78, 1.15];
    M.box(x - a, .3, z - b, x + a, .92, z + b, hex); M.box(x - c, .92, z - d, x + c, 1.45, z + d, P.glass, {top: hex});
  }

  // A row of generic neighbours along a street frontage at z, built away from the street.
  function row(M, trees, {z, dir, x, to, sign = 1, seed, skip = [], big = .2, depth = 34}) {
    const r = rng(seed);
    for (let at = x, n = 0; n < 40 && sign * (to - at) > 8; n++) {
      const flat = r() < big, lw = flat ? 19 + r() * 7 : 12 + r() * 5.5, a = Math.min(at, at + sign * lw), b = a + lw, hit = skip.find(s => b > s[0] && a < s[1]);
      const r1 = r(), r2 = r(), r3 = r();
      if (hit) {at = sign > 0 ? hit[1] : hit[0]; continue}
      M.line([a, .1, z], [a, .1, z + dir * depth]);
      const bd = flat ? 14 : 9 + r1 * 3.5, f = z + dir * (flat ? 4 : 5.5 + r2 * 2), g = f + dir * bd, z0 = Math.min(f, g), z1 = Math.max(f, g), x0 = a + 1.4, x1 = b - (flat ? 1.4 : 1.4 + r3 * 1.6);
      if (flat) {const h = r1 < .5 ? 9.4 : 12.6; M.box(x0, 0, z0, x1, h, z1, P.block, {ao: .84, top: P.roof}); for (let y = 3.2; y < h - 1; y += 3.1) M.line([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], [x0, y, z0]); M.box(x0 + 5, h, z0 + 4, x0 + 9, h + 1.7, z1 - 5, P.block)}
      else {const h = r2 < .3 ? 3.4 : 5.7; M.box(x0, 0, z0, x1, h, z1, P.block, {ao: .84}); M.gable(x0, z0, x1, z1, h, 2 + r1 * 1.1, r3 < .55, P.roof, P.block); if (r3 > .6) M.box(x0 + 1.2, h, z0 + 2, x0 + 2, h + 3.6, z0 + 2.8, P.block)}
      if (r2 > .35) trees.push([(a + b) / 2 + (r1 - .5) * 6, z + dir * (depth - 7 - r3 * 6), 1.9 + r1 * 1.3]);
      if (r3 > .5) trees.push([a + 2.4, z + dir * 2.6, 1.3 + r2 * .7]);
      at += sign * lw;
    }
  }
  // Streets, blocks and neighbours around a central block of the given half-width and depth.
  function district(g, s, half, D, D2 = 34, main = true) {
    const M = new Mesher(), S = new Mesher(), G = new Mesher(), t = [], ts = [], xr = [half + 58, half + 69], xl = [-half - 74, -half - 63], skip = [xr, xl], E = 320, zb = -(D + 34), zs = 13 + D2 + 34;
    const road = (z0, z1) => {G.flat(-E, z0, E, z1, .03, P.road)}, walk = (x0, z0, x1, z1) => G.flat(x0, z0, x1, z1, .07, P.walk);
    G.flat(-E, -E, E, E, 0, P.ground);
    road(2.6, 10.4); road(zb - 10.4, zb - 2.6); road(zs + 2.6, zs + 10.4);
    for (const [a, b] of skip) G.flat(a + 1.6, -E, b - 1.6, E, .035, P.road);
    for (const [a, b] of [[-E, xl[0]], [xl[1], xr[0]], [xr[1], E]]) for (const z of [0, 10.4, zb - 2.6, zb - 13, zs, zs + 10.4]) walk(a, z, b, z + 2.6);
    for (let x = -E; x < E; x += 6) if (!skip.some(([a, b]) => x + 3 > a - 1 && x < b + 1)) for (const z of [6.5, zb - 6.5, zs + 6.5]) G.flat(x, z - .07, x + 3, z + .07, .05, P.mark);
    for (const [a, b] of skip) for (const z of [.6, 10.6]) for (let x = a + 2.1; x < b - 2; x += 1.1) G.flat(x, z, x + .55, z + 1.9, .05, P.mark);
    if (show.context) {
      if (main) {row(M, t, {z: 0, dir: -1, x: half, to: 210, seed: 11, skip}); row(M, t, {z: 0, dir: -1, x: -half, to: -210, sign: -1, seed: 29, skip})}
      row(M, t, {z: zb, dir: 1, x: -210, to: 210, seed: 5, skip}); row(M, t, {z: zb - 13, dir: -1, x: -210, to: 210, seed: 17, skip, big: .34});
      if (main) row(S, ts, {z: 13, dir: 1, x: -210, to: 210, seed: 41, skip, big: 0});
      row(S, ts, {z: zs, dir: -1, x: -210, to: 210, seed: 53, skip, big: 0}); row(S, ts, {z: zs + 13, dir: 1, x: -210, to: 210, seed: 61, skip, big: .1});
      for (let x = -200, i = 0; x < 200; x += 10.5, i++) {const j = (i * 37 % 10) / 10; if (skip.some(([a, b]) => x > a - 3 && x < b + 3)) continue; if (Math.abs(x) > half + 1.5) t.push([x, 1.5, 1.55 + j * .5]); ts.push([x + 4, 11.8, 1.5 + j * .5]); t.push([x + 2, zb - 1.3, 1.6 + j * .4])}
      for (const [x, z] of [[-half - 21, 3.7], [-half - 33, 3.7], [half + 17, 3.7], [half + 38, 9.3], [-half - 9, 9.3], [half * .3 + 2, 9.3]]) car(z > 6 ? S : M, x, z, true, P.car);
    }
    G.into(g, {cast: false, under: 1}); M.into(g); S.into(s); planted(g, t); planted(s, ts);
  }

  // Real streets, water and buildings, turned so the lot faces its street. Kept until something in it changes.
  let kept = null;
  const drop = g => g.traverse(c => {c.geometry?.dispose(); c.material?.dispose(); c.isInstancedMesh && c.dispose()});
  function real({map, place, gone}) {
    const key = [map, place, P, show.context, gone.join()];
    if (!kept || key.some((k, i) => k !== kept.key[i])) {
      if (kept) {drop(kept.g); drop(kept.s)}
      const g = new T.Group(), s = new T.Group(), G = new Mesher(), M = new Mesher(), S = new Mesher(), f = Surroundings.toLot(place), at = r => r.map(f), all = l => l.map(at), E = 2600, off = new Set(gone);
      G.flat(-E, -E, E, E, 0, P.ground);
      for (const [list, y, hex] of [[map.parks, .015, P.park], [map.beach, .02, P.sand], [map.water, .03, P.water]]) for (const r of list) G.sheet(G.turned(all(r)), y, hex);
      for (const l of map.creeks) G.ribbon(at(l), 3, .035, P.water); for (const l of map.rails) G.ribbon(at(l), 2.4, .06, P.mark);
      for (const x of map.streets) if (!x.minor) G.ribbon(at(x.pts), x.w + 5, .045, P.walk);
      for (const x of map.streets) G.ribbon(at(x.pts), x.w, x.minor ? .055 : .075, x.minor ? P.pave : P.road);
      if (show.context) {
        map.buildings.forEach((b, i) => {
          if (off.has(i)) return; const c = f(b.at), X = c[1] > place.off ? S : M, rings = all(b.rings);
          X.plot = [...c, Math.max(...rings[0].map(p => Math.hypot(p[0] - c[0], p[1] - c[1]))), b.h]; X.block(rings, b.h, P.block, P.roof);
        });
        const near = (map.lots || []).filter(l => Math.hypot(l.o[0] - place.o[0], l.o[1] - place.o[1]) < 500).flatMap(l => l.rings.flatMap(r => ringed(at(r), .13)));
        if (near.length) g.add(lines(near, P.line, {opacity: .5}));
        planted(g, map.trees.map((p, i) => [...f(p), 2.2 + i % 3 * .4]).filter(([x, z]) => Math.abs(x) > 45 || z > 2 || z < -105));
      }
      G.into(g, {cast: false, under: 1}); M.into(g); S.into(s); kept = {key, g, s};
    }
    root.add(kept.g); south.add(kept.s);
  }

  // The subject building: slabs, cladding, windows, balconies and roof, sized from the calculation.
  // One block per run of floors of the same size; where upper floors step back, the blocks get smaller.
  function building(g, b, s) {
    const M = new Mesher(), W = new Mesher(), fins = [], up = i => i ? b.g0 + (i - 1) * b.fh : 0;
    for (let i = 0; i < b.st;) {
      const f = b.floors[i]; let j = i + 1; while (j < b.st && Math.abs(b.floors[j].z0 - f.z0) + Math.abs(b.floors[j].z1 - f.z1) + Math.abs(b.floors[j].x0 - f.x0) + Math.abs(b.floors[j].x1 - f.x1) < .05) j++;
      if (f.x1 - f.x0 > .5 && f.z1 - f.z0 > .5) storeys(M, W, fins, b, f, i, j, up, s); i = j;
    }
    M.into(g, {edge: P.ink, opacity: .34}); g.add(lines(fins, P.ink, {opacity: .1}));
    W.into(g, {mat: new T.MeshPhongMaterial({vertexColors: true, side: T.DoubleSide, shininess: 90, specular: "#8fa3b5"}), cast: true});
  }
  function storeys(M, W, fins, b, {x0, x1, z0, z1}, from, to, up, s) {
    const st = b.st, fh = b.fh, H = up(to), low = up(from), last = to === st, bw = x1 - x0, bd = z1 - z0;
    const put = (side, u0, u1, y0, y1, o0, o1, hex) => side === "s" ? M.box(u0, y0, z1 + o0, u1, y1, z1 + o1, hex) : side === "n" ? M.box(u0, y0, z0 - o1, u1, y1, z0 - o0, hex) : side === "e" ? M.box(x1 + o0, y0, u0, x1 + o1, y1, u1, hex) : M.box(x0 - o1, y0, u0, x0 - o0, y1, u1, hex);
    const pane = (side, a, c, y0, y1, o) => W.face(side === "s" ? [[a, y0, z1 + o], [c, y0, z1 + o], [c, y1, z1 + o], [a, y1, z1 + o]] : side === "n" ? [[c, y0, z0 - o], [a, y0, z0 - o], [a, y1, z0 - o], [c, y1, z0 - o]] : side === "e" ? [[x1 + o, y0, c], [x1 + o, y0, a], [x1 + o, y1, a], [x1 + o, y1, c]] : [[x0 - o, y0, a], [x0 - o, y0, c], [x0 - o, y1, c], [x0 - o, y1, a]], P.glass);
    M.box(x0, low, z0, x1, H, z1, P.clad, {ao: from ? 1 : .86, top: P.slab});
    const step = Math.max(.55, (bw + bd) / 110);
    for (let x = x0 + step; x < x1; x += step) for (const z of [z0 - .01, z1 + .01]) fins.push(x, low, z, x, H, z);
    for (let z = z0 + step; z < z1; z += step) for (const x of [x0 - .01, x1 + .01]) fins.push(x, low, z, x, H, z);
    for (let i = from; i < to; i++) {
      const y = up(i), tall = up(i + 1) - y;
      if (i || !b.house) M.box(x0 - .14, y + (i ? -.16 : 0), z0 - .14, x1 + .14, y + (i ? .14 : .22), z1 + .14, P.slab);
      for (const [side, a, c] of [["s", x0, x1], ["n", x0, x1], ["e", z0, z1], ["w", z0, z1]]) {
        const long = side === "s" || side === "n", bays = Math.max(1, Math.round((c - a) / (long ? 3.3 : 4.2))), bay = (c - a) / bays;
        for (let k = 0; k < bays; k++) {
          const m = a + (k + .5) * bay, door = i === 0 && side === "s" && k % 2 === 0, ww = Math.min(long ? 1.9 : 1.15, bay * .62), sill = y + (door ? .24 : long && !b.house ? .5 : .95), head = y + Math.min(tall - .42, i ? 2.55 : Math.max(2.55, tall - .9));
          if (head - sill < .5) continue;
          put(side, m - ww / 2 - .09, m + ww / 2 + .09, sill - .09, head + .09, 0, .12, P.slab); pane(side, m - ww / 2, m + ww / 2, sill, head, .135);
          if (ww > 1.3) put(side, m - .035, m + .035, sill, head, .13, .17, P.slab);
          if (side === "s" && i > 0 && !b.house && k % 2 === 0 && s.fs > 2.2) {
            const w = bay * .88; put(side, m - w / 2, m + w / 2, y - .08, y + .12, .12, 1.55, P.slab);
            for (const o of [.6, 1.1]) M.line([m - w / 2, y + o, z1 + .14], [m - w / 2, y + o, z1 + 1.52], [m + w / 2, y + o, z1 + 1.52], [m + w / 2, y + o, z1 + .14]);
            for (let j = 0; j <= 8; j++) M.line([m - w / 2 + w * j / 8, y + .12, z1 + 1.52], [m - w / 2 + w * j / 8, y + 1.1, z1 + 1.52]);
          }
        }
      }
    }
    if (b.house && last) {
      const wide = bw > 13 && bw > bd * 1.25, n = wide ? 2 : 1;
      if (n === 1) M.gable(x0, z0, x1, z1, H, b.rise, bw >= bd, P.slate, P.clad, .45);
      else {const m = (x0 + x1) / 2; M.gable(x0, z0, m, z1, H, b.rise, false, P.slate, P.clad, .3); M.gable(m, z0, x1, z1, H, b.rise, false, P.slate, P.clad, .3)}
      M.box(x0 + .9, H, z0 + 1.6, x0 + 1.7, H + b.rise + .7, z0 + 2.4, P.slab);
      if (s.fs > 2.2) {const m = x0 + bw / Math.max(1, Math.round(bw / 3.3)) / 2; M.box(m - 1.5, 2.72, z1, m + 1.5, 2.9, z1 + 1.7, P.slab); for (const x of [m - 1.4, m + 1.3]) M.box(x, 0, z1 + 1.5, x + .1, 2.72, z1 + 1.6, P.slab); M.box(m - 1.5, 0, z1, m + 1.5, .2, z1 + 1.7, P.slab)}
    } else {
      for (const a of [[x0 - .14, z0 - .14, x1 + .14, z0 + .12], [x0 - .14, z1 - .12, x1 + .14, z1 + .14], [x0 - .14, z0, x0 + .12, z1], [x1 - .12, z0, x1 + .14, z1]]) M.box(a[0], H - .1, a[1], a[2], H + .5, a[3], P.slab);
      if (!last) return;
      if (st > 2 && bw > 9) M.box(x1 - 6, H, z0 + 2, x1 - 2.4, H + 1.9, z0 + 2 + Math.min(4.5, bd * .4), P.slab);
      for (let x = x0 + 1.4; x + 1.9 < x1 - (st > 2 ? 7 : 1); x += 2.2) for (let z = z0 + 1.6; z + 1.4 < z1 - .8; z += 2.6) {W.face([[x, H + .22, z + 1.3], [x + 1.9, H + .22, z + 1.3], [x + 1.9, H + .75, z], [x, H + .75, z]], P.glass); M.line([x, H + .22, z + 1.3], [x + 1.9, H + .22, z + 1.3], [x + 1.9, H + .75, z], [x, H + .75, z], [x, H + .22, z + 1.3])}
    }
  }
  function acrylic(g, x0, y0, z0, x1, y1, z1, color, op, edge = .9) {
    const m = new T.Mesh(new T.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), new T.MeshBasicMaterial({color, transparent: true, opacity: op, depthWrite: false, side: T.DoubleSide, fog: false}));
    m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); m.renderOrder = 3; g.add(m);
    const l = [...loop(x0, z0, x1, z1, y1), ...loop(x0, z0, x1, z1, y0)]; for (const [x, z] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]) l.push(x, y0, z, x, y1, z);
    const e = lines(l, color, {opacity: edge}); e.renderOrder = 4; g.add(e);
  }

  // The same block over any outline.
  function prism(g, r, y0, y1, color, op) {
    const v = [], n = r.length; for (let i = 0; i < n; i++) {const [a, b] = [r[i], r[(i + 1) % n]]; v.push(a[0], y0, a[1], b[0], y0, b[1], b[0], y1, b[1], a[0], y0, a[1], b[0], y1, b[1], a[0], y1, a[1])}
    for (const t of T.ShapeUtils.triangulateShape(r.map(p => new T.Vector2(...p)), [])) for (const i of t) v.push(r[i][0], y1, r[i][1]);
    const m = new T.Mesh(new T.BufferGeometry().setAttribute("position", new T.Float32BufferAttribute(v, 3)), new T.MeshBasicMaterial({color, transparent: true, opacity: op, depthWrite: false, side: T.DoubleSide, fog: false})); m.renderOrder = 3; g.add(m);
    // Posts only at real corners, not along a curve.
    const l = [...ringed(r, y0), ...ringed(r, y1)]; r.forEach((p, i) => {const a = r.at(i - 1), b = r[(i + 1) % n], t = Math.abs(Math.atan2((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]), (p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1]))); if (t > .5) l.push(p[0], y0, p[1], p[0], y1, p[1])});
    const e = lines(l, color, {opacity: .9}); e.renderOrder = 4; g.add(e);
  }

  let tags = [];
  function label(x, y, z, text, cls = "") {const e = document.createElement("span"); e.className = "tag3 off " + cls; e.textContent = text; layer.append(e); tags.push({e, p: V(x, y, z)})}
  function clear() {
    tags.forEach(t => t.e.remove()); tags = []; if (kept) {kept.g.removeFromParent(); kept.s.removeFromParent()}
    for (const o of [root, south]) if (o) {scene.remove(o); drop(o)}
    mine = null; body = null; mark = null; carry = null; size.value.set(0, 0); root = new T.Group(); south = new T.Group(); scene.add(root, south);
  }

  function site(s) {
    const g = mine = new T.Group(), {fs, rs, ss, ss2} = s, R = s.rings, xs = R?.[0].map(p => p[0]), zs = R?.[0].map(p => p[1]), L = new Mesher(), F = new Mesher(), b = s.b; let t = [];
    // The box around the lot. A real lot seldom fills it, so what is drawn on the ground is kept to its outline.
    const lx = R ? Math.min(...xs) : -s.w / 2, right = R ? Math.max(...xs) : s.w / 2, w = R ? right - lx : s.w, d = R ? -Math.min(...zs) : s.d, on = (x, z) => !R || Surroundings.inside(R[0], x, z);
    const curb = s.real ? s.real.place.curb : 2.6; root.add(g);
    if (s.real) real(s.real); else if (s.wait) {const G = new Mesher(); G.flat(-320, -320, 320, 320, 0, P.ground); G.into(g, {cast: false, under: 1})} else district(root, south, w / 2, Math.max(d, 34));
    if (R) F.sheet(F.turned(R), .1, P.lawn); else F.flat(lx, -d, right, 0, .1, P.lawn);
    // Landscaped strips come off first: parking and its lane stay inside them.
    const E = s.edge || {left: 0, right: 0, rear: 0}, ml = Math.max(.8, E.left), mr = Math.max(.8, E.right), mb = Math.max(.8, E.rear);
    let drawn = 0, back = -d + mb, end = -d;
    const park = R && Surroundings.yards(R[0], {front: 0, rear: mb, left: ml, right: mr}, s.w, s.d), fits = (x0, z0, x1, z1) => !R || park.length > 2 && [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].every(p => Surroundings.inside(park, ...p));
    const lane = Math.max(3, s.road || 0), stop = b ? b.z0 - 1 : -fs, drive = b ? [right - b.x1 >= 2.6 && on(b.x1 + 1.4, (b.z0 + b.z1) / 2) ? b.x1 + .2 : null, b.z0] : null;
    if (s.cars) {
      const cols = Math.floor((w - ml - mr) / 2.7), pads = []; let rows = 0;
      while (cols > 0 && drawn < s.cars && back + 5.5 <= stop) {let any = 0; for (let i = 0; i < cols && drawn < s.cars; i++) {const x = lx + ml + i * 2.7; if (fits(x, back, x + 2.7, back + 5.4)) {pads.push([x, back]); drawn++; any++}} if (any) rows++; back += any ? rows % 2 ? 11.5 : 5.5 : 1}
      if (pads.length) {
        end = Math.min(stop + .4, pads.at(-1)[1] + (rows % 2 ? 11.2 : 5.7));
        if (R) {const p = Surroundings.cut(park, [lx, -d, right, end]); if (p.length > 2) F.sheet(F.turned([p]), .14, P.pave)} else F.flat(lx + ml - .3, -d + mb - .3, right - mr + .3, end, .14, P.pave);
      }
      // What doesn't fit behind a house can stand one behind the other on its drive.
      if (b?.house && drive[0] !== null) for (let z = Math.min(-5.6, b.z1); drawn < s.cars && z >= Math.max(b.z0 - 5, end); z -= .4) if ([[.1, 0], [2.7, 0], [2.7, 5.4], [.1, 5.4]].every(([x, y]) => on(drive[0] + x, z + y))) {pads.push([drive[0] + .05, z]); drawn++; z -= 5.2}
      if (pads.length) {
        const far = drive && drive[0] !== null ? drive[0] : null, from = Math.min(end > -d ? end - .05 : 0, ...pads.filter(p => p[0] === far + .05).map(p => p[1]));
        if (b && far !== null && R) {
          // Where the lot narrows towards the street, the drive bends to stay on it.
          const wide = Math.min(lane, 3), x = Math.min(far, Surroundings.span(R[0], -1)[1] - wide - .1), y = Math.max(-3, Math.min(-1, b.z1));
          F.sheet(F.turned([[[far, from], [far + wide, from], [far + wide, Math.min(b.z1, y)], [x + wide, y], [x + wide, curb], [x, curb], [x, y], [far, Math.min(b.z1, y)]].filter((p, i, a) => i === 0 || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > .01)]), .135, P.pave);
        } else if (b && far !== null) F.flat(far, from, Math.min(far + lane, right - .25), curb, .135, P.pave); else if (!b) F.flat(right - 4, end, right - .5, curb, .135, P.pave);
        for (const [x, z] of pads) L.line([x, .17, z + 5.4], [x, .17, z], [x + 2.7, .17, z], [x + 2.7, .17, z + 5.4]);
        pads.forEach(([x, z], i) => i * 7 % 5 < 3 && car(L, x + 1.35, z + 2.75, false));
      }
    }
    // Shrubs fill the strips: along the whole line where the bylaw asks for it, else only beside the parking.
    const hedge = (x0, z0, x1, z1, wide) => {const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 1.9)); for (let i = 0; i <= n; i++) for (let k = 0; k < (wide > 2 ? 2 : 1); k++) {const o = (k - .5) * 1.1 * (wide > 2), a = (i + k * .5) / (n + .5); t.push([x0 + (x1 - x0) * a + (z1 !== z0 ? o : 0), z0 + (z1 - z0) * a + (x1 !== x0 ? o : 0), .52 + (i * 7 + k * 3) % 5 * .05])}};
    if (s.edge) {
      const to = drawn ? end : -d + mb;
      if (R) {
        const turn = Surroundings.area(R[0]) > 0 ? 1 : -1;
        R[0].forEach((p, i) => {const q = R[0][(i + 1) % R[0].length], l = Math.hypot(q[0] - p[0], q[1] - p[1]), nx = (q[1] - p[1]) / l * turn, nz = (p[0] - q[0]) / l * turn, e = nz < -.7 ? E.rear : nz > .7 ? 0 : nx > 0 ? E.right : E.left; if (l < 3 || !e) return;
          const n = Math.round(l / 1.9); for (let k = 0; k <= n; k++) {const x = p[0] + (q[0] - p[0]) * k / n - nx * e / 2, z = p[1] + (q[1] - p[1]) * k / n - nz * e / 2; if (nz < -.7 || z < to) t.push([x, z, .52 + (k * 7) % 5 * .05])}});
      } else {if (E.rear) hedge(lx + 1, -d + E.rear / 2, right - 1, -d + E.rear / 2, E.rear); if (E.left && to > -d + mb) hedge(lx + E.left / 2, -d + mb, lx + E.left / 2, to, E.left); if (E.right && to > -d + mb) hedge(right - E.right / 2, -d + mb, right - E.right / 2, to, E.right)}
    }
    F.into(g, {cast: false, under: 2}); L.into(g, {edge: P.line, opacity: .9});
    if (!drawn && d - (b ? fs + b.z1 - b.z0 : 0) > 8) t.push([lx + w * .2, -d + 3.4, 2.3], [lx + w * .78, -d + 4.2, 2.7], [lx + w / 2, -d + 2.8, 1.8]);
    if (fs >= 3.5) {t.push([-s.w / 2 + 1.9, -1.9, 1.35]); if (s.w > 20 && !drawn) t.push([s.w / 2 - 2, -1.9, 1.45])}
    if (b) t = t.filter(([x, z, r]) => x < b.x0 - r || x > b.x1 + r || z < b.z0 - r || z > b.z1 + r);
    planted(g, t.filter(([x, z]) => on(x, z))); people(g, [[-s.w * .22, 1.2], [-s.w * .22 + .7, 1.35], [s.w / 2 + 7, 1.1], [-s.w / 2 - 12, 1.4], ...s.real ? [] : [[w * .2, 11.6]]]);
    body = new T.Group(); g.add(body); if (b) building(body, b, s);
    g.add(lines(R ? R.flatMap(r => ringed(r, .2)) : loop(lx, -d, right, 0, .2), P.ink, {opacity: 1}));
    const ex0 = -s.w / 2 + ss, ex1 = s.w / 2 - ss2, ez0 = -s.d + rs, ez1 = -fs;
    if (R) {
      const E = s.env.filter(e => e.out.length > 2);
      if (E.length && !s.bare) {
        g.add(lines(ringed(E[0].out, .24), P.accent, {dash: .9, over: true, opacity: .9}));
        if (s.maxH && show.envelope) {E.forEach((e, i) => prism(g, e.out, i ? e.y0 : .24, e.y1, P.accent, .055)); const e = E.at(-1), p = e.out.reduce((a, p) => p[1] - p[0] > a[1] - a[0] ? p : a); label(p[0], e.y1, p[1], s.maxHText, "acc")}
      }
    } else if (ex1 > ex0 && ez1 > ez0 && !s.bare) {
      g.add(lines(loop(ex0, ez0, ex1, ez1, .24), P.accent, {dash: .9, over: true, opacity: .9}));
      if (s.maxH && show.envelope) {s.env.forEach((e, i) => e.x1 > e.x0 && e.z1 > e.z0 && acrylic(g, e.x0, i ? e.y0 : .24, e.z0, e.x1, e.y1, e.z1, P.accent, .055)); const e = s.env.filter(e => e.x1 > e.x0 && e.z1 > e.z0).at(-1) || s.env[0]; label(e.x0, e.y1, e.z1, s.maxHText, "acc")}
    }
    if (b && s.maxH && b.top > s.maxH + .01) acrylic(body, b.x0 - .3, s.maxH, b.z0 - .3, b.x1 + .3, b.top, b.z1 + .3, P.bad, .4);
    // Dimension lines, drawn over everything like a marked-up drawing.
    const y = .3, zf = 1.4, xr = right + 1.6, h = s.w / 2;
    g.add(lines([-h, y, zf, h, y, zf, -h, y, zf - .8, -h, y, zf + .8, h, y, zf - .8, h, y, zf + .8, xr, y, -d, xr, y, 0, xr - .8, y, -d, xr + .8, y, -d, xr - .8, y, 0, xr + .8, y, 0], P.ink, {over: true, opacity: .85}));
    label(0, y, zf, s.wText, "dim"); label(xr, y, -d / 2, R ? `${Math.round(d * 2) / 2} m` : s.dText, "dim"); if (b) label((b.x0 + b.x1) / 2, b.top + 1.2, (b.z0 + b.z1) / 2, s.text, "sub");
    if (s.where || s.real?.place.street) {label(0, .1, s.real?.place.off ?? 7, s.where || s.real.place.street, "dim at"); tags.at(-1).street = true}
    tags.sort((p, q) => q.e.matches(".sub") - p.e.matches(".sub"));
    const top = Math.max(b?.top ?? 0, show.envelope ? s.maxH || 0 : 0, 5);
    return {r: Math.max(20, Math.hypot(w + 6, d + 8) * .53, top * 1.15), t: [0, top * .34, -d / 2 + 1], box: [Math.min(lx, b?.x0 ?? 0) - 1, 0, Math.min(-d, b?.z0 ?? 0) - 1, Math.max(right + 2, b?.x1 ?? 0) + 1, top, Math.max(3, b?.z1 ?? 0)], drawn};
  }

  // Many lots along both sides of one street. Added capacity is the coloured part.
  function block(s) {
    const g = root, M = new Mesher(), A = new Mesher(), F = new Mesher(), wide = [0, 0], sides = [[], []];
    for (const l of s.lots) {const i = wide[0] <= wide[1] ? 0 : 1; sides[i].push([l, wide[i]]); wide[i] += l.w}
    const half = Math.max(...wide) / 2, deep = i => Math.max(34, ...sides[i].map(([l]) => l.d));
    district(root, south, half, deep(0), deep(1), false);
    sides.forEach((list, i) => list.forEach(([l, off]) => {
      const x = off - wide[i] / 2, y = z => i ? 13 - z : z, zz = (a, b) => [Math.min(y(a), y(b)), Math.max(y(a), y(b))], [a, b] = zz(-l.d, 0);
      F.flat(x, a, x + l.w, b, .1, l.color); F.line([x, .14, a], [x + l.w, .14, a], [x + l.w, .14, b], [x, .14, b], [x, .14, a]);
      if (!l.bw) return;
      const bx = x + (l.w - l.bw) / 2, [c, e] = zz(-l.fs - l.bd, -l.fs), h0 = Math.min(l.h0, l.h1), h1 = Math.max(l.h0, l.h1);
      if (h0 > 0) {M.box(bx, 0, c, bx + l.bw, h0, e, P.block, {ao: .84, top: P.roof}); for (let k = 3; k < h0 - .4; k += 3) M.line([bx, k, c], [bx + l.bw, k, c], [bx + l.bw, k, e], [bx, k, e], [bx, k, c])}
      if (h1 - h0 > .05) {A.box(bx, h0, c, bx + l.bw, h1, e, l.h1 > l.h0 ? P.accent : P.bad); label(bx + l.bw / 2, h1 + 2, (c + e) / 2, l.delta, l.h1 > l.h0 ? "add" : "cut")}
    }));
    F.into(g, {cast: false, edge: P.line, opacity: .9, under: 2}); M.into(g); A.into(g, {edge: P.ink, opacity: .5});
    const top = Math.max(6, ...s.lots.map(l => Math.max(l.h0, l.h1))), ds = i => Math.max(0, ...sides[i].map(([l]) => l.d));
    return {r: Math.max(46, half * .8 + 14), t: [0, 5, 4], box: [-half, 0, -ds(0), half, top, 13 + ds(1)]};
  }

  // Full sharpness up to about 4.5 million pixels, then a little less, so very large windows stay smooth.
  const sharp = () => renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1, Math.max(1, Math.sqrt(4.5e6 / Math.max(1, host.clientWidth * host.clientHeight)))));
  // Where the overlaid controls sit, so framing and labels can avoid them.
  // Which labels show depends on the view, so their widths are measured again.
  function look(v) {view = v; host.dataset.view = v; for (const t of tags) t.w = null}
  function measure() {
    const s = host.getBoundingClientRect(), rs = hooks.floats().map(e => e.getBoundingClientRect()).filter(r => r.width), mid = s.top + s.height / 2;
    floats = rs.map(r => [(r.left + r.right) / 2 - s.left, (r.top + r.bottom) / 2 - s.top, r.width / 2 + 2, r.height / 2 + 2]);
    // Large screens frame the lot below the toolbar; on phones only its corners reach up beside it.
    const small = s.width < 560 || s.height < 340; safe = [small ? 46 : 26 + Math.max(0, ...rs.filter(r => r.bottom < mid).map(r => Math.min(r.bottom - s.top, 78))), (small ? 4 : 12) + Math.max(0, ...rs.filter(r => r.top > mid).map(r => s.bottom - r.top))];
  }
  function draw() {
    if (!renderer || !data) return;
    measure(); clear(); const f = data.kind === "site" ? site(data) : block(data);
    if (!frozen) {frame = f; aim()}
    handle.hidden = data.kind !== "site" || !data.b || !data.grip; renderer.shadowMap.needsUpdate = true; wake(); return f.drawn;
  }
  function aim() {
    const v = VIEWS[view]; const [x0, y0, z0, x1, y1, z1] = frame.box, t = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], half = Math.tan(v.fov * Math.PI / 360);
    Object.assign(goal, {fov: v.fov, x: t[0] + pan[0], y: t[1], z: t[2] + pan[1]});
    const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return;
    // Nearest distance at which every corner of the box lands clear of the controls.
    const a = goal.az * Math.PI / 180, e = goal.el * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), ce = Math.cos(e), se = Math.sin(e), tv = half * (h - safe[0] - safe[1]) / h, th = half * (w - (w < 560 ? 28 : 56)) / h;
    let D = 0;
    for (const x of [x0 - t[0], x1 - t[0]]) for (const y of [y0 - t[1], y1 - t[1]]) for (const z of [z0 - t[2], z1 - t[2]]) {
      const near = x * sa * ce + y * se + z * ca * ce, right = x * ca - z * sa, up = -x * sa * se + y * ce - z * ca * se;
      D = Math.max(D, near + Math.abs(right) / th, near + Math.abs(up) / tv);
    }
    goal.r = D * half * zoom;
  }
  // Returns whether any label is still sliding into position.
  function place(k = 1, moving = false) {
    const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return;
    const a = cur.az * Math.PI / 180, e = cur.el * Math.PI / 180, half = Math.tan(cur.fov * Math.PI / 360), D = cur.r / half, t = V(cur.x, cur.y, cur.z);
    cam.aspect = w / h; cam.fov = cur.fov; const wide = !!data?.real; cam.near = Math.max(1, D * .15, D - (wide ? 900 : 420)); cam.far = D + (wide ? 1700 : 700);
    cam.position.set(t.x + Math.sin(a) * Math.cos(e) * D, t.y + Math.sin(e) * D, t.z + Math.cos(a) * Math.cos(e) * D);
    cam.up.set(e > 1.5 ? -Math.sin(a) : 0, e > 1.5 ? 0 : 1, e > 1.5 ? -Math.cos(a) : 0); cam.lookAt(t); cam.setViewOffset(w, h, 0, (safe[1] - safe[0]) / 2, w, h); cam.updateProjectionMatrix(); cam.updateMatrixWorld(); eye.copy(cam.position); at.set(cur.x, 0, cur.z); span.value = Math.max(12, Math.hypot(frame.box[3] - frame.box[0], frame.box[5] - frame.box[2]) / 2);
    scene.fog.near = D + cur.r * (wide ? 2 : .7); scene.fog.far = D + Math.max(wide ? 650 : 150, cur.r * (wide ? 6 : 3.1));
    if (south) {const see = !(cur.el < 17 && Math.cos(a) > .2); if (south.visible !== see) {south.visible = see; renderer.shadowMap.needsUpdate = true}}
    mine?.updateMatrixWorld(); const on = p => {const q = p.clone(); if (mine) q.applyMatrix4(mine.matrixWorld); q.project(cam); return [(q.x + 1) / 2 * w, (1 - q.y) / 2 * h, q.z < 1]};
    // Labels keep clear of the controls and each other; one with no free spot nearby is left out. While the camera
    // moves, a label holds the spot it has and fades out if something gets in the way, so nothing hops about. Once the
    // camera stops, every label slides to its best spot.
    const used = [...floats]; let sliding = false;
    if (data?.kind === "site" && data.b) {const [x, y] = on(V(data.b.x1, .2, data.b.z0)); handle.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)`; if (!handle.hidden) used.push([x, y, 14, 14])}
    for (const g of tags) {
      const {e: el, p} = g, [px, py, ok] = on(p), off = v => {if (g.off !== v) {g.off = v; el.classList.toggle("off", v)}};
      if (!ok || px < -40 || px > w + 40 || py < -40 || py > h + 40) {off(true); g.s = null; continue}
      g.w ??= el.offsetWidth; if (!g.w) {g.w = null; continue} g.h ??= el.offsetHeight; const bw = g.w / 2 + 3, bh = g.h / 2 + 2, x = clamp(px, bw + 5, w - bw - 5);
      const free = s => {const v = py + s * 12; return v > bh + 4 && v < h - bh - 4 && !used.some(u => Math.abs(u[0] - x) < u[2] + bw && Math.abs(u[1] - v) < u[3] + bh)};
      const spots = moving && g.dy !== undefined ? g.s == null ? [0] : [g.s] : [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5, -6, 6], s = spots.find(free);
      if (s === undefined) {off(true); g.s = null; continue}
      if (g.s == null || g.dy === undefined) g.dy = s * 12; g.s = s; off(false);
      const left = s * 12 - g.dy; if (Math.abs(left) > .4) {g.dy += left * k; sliding = true} else g.dy = s * 12;
      used.push([x, py + s * 12, bw, bh]); el.style.transform = `translate(${x.toFixed(1)}px,${(py + g.dy).toFixed(1)}px) translate(-50%,-50%)`;
    }
    const [nx, nz] = data?.real?.place.dir || [0, -1]; hooks.turn?.(Math.atan2(nx * Math.cos(a) - nz * Math.sin(a), -nx * Math.sin(a) - nz * Math.cos(a)) * 180 / Math.PI);
    return sliding;
  }
  function tick(now) {
    raf = 0; const dt = Math.min(.05, (now - last) / 1000 || .016); last = now; let moving = false;
    const k = still.matches ? 1 : 1 - Math.exp(-dt * 8);
    for (const q in goal) {const v = goal[q] - cur[q]; if (Math.abs(v) > .004) {cur[q] += v * k; moving = true} else cur[q] = goal[q]}
    const sliding = place(k, moving); renderer.render(scene, cam); if (moving || sliding) wake();
  }
  // Slides the view over the ground by a distance on screen. The lot stays where it is.
  function slide(dx, dy) {
    const a = cur.az * Math.PI / 180, k = 2 * cur.r / Math.max(1, host.clientHeight), x = -dx * k, y = -dy * k / Math.max(.35, Math.sin(cur.el * Math.PI / 180)), was = pan, far = data?.real ? 900 : 260;
    pan = [pan[0] + x * Math.cos(a) + y * Math.sin(a), pan[1] - x * Math.sin(a) + y * Math.cos(a)]; const r = Math.hypot(...pan); if (r > far) pan = pan.map(v => v * far / r);
    for (const [i, q] of ["x", "z"].entries()) {goal[q] += pan[i] - was[i]; cur[q] += pan[i] - was[i]} hooks.away?.(true); wake();
  }
  function centre() {pan = [0, 0]; hooks.away?.(false); if (data) aim(); sunlight()}
  function wake() {if (!raf && renderer) raf = requestAnimationFrame(tick)}

  function sunlight() {
    const q = Math.PI / 180, lat = (light.lat ?? 44) * q, dec = {mar: 0, jun: 23.44, sep: 0, dec: -23.44}[light.day] * q, H = (light.hour - 12) * 15 * q;
    const alt = Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H)), az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat)), up = alt > .02;
    sun.visible = up; hemi.intensity = up ? P.sky : P.sky * .8; sun.intensity = P.sun * clamp(alt / .22, .35, 1);
    const f = [...frame.t || [0, 0, -20]], R = Math.max(data?.real ? 140 : 95, frame.r * 1.7); f[0] += pan[0]; f[2] += pan[1]; const c = Object.assign(sun.shadow.camera, {left: -R, right: R, top: R, bottom: -R, near: 1, far: 900}); c.updateProjectionMatrix();
    const e = -Math.sin(az) * Math.cos(alt) * 400, n = -Math.cos(az) * Math.cos(alt) * 400, [de, dn] = data?.real?.place.dir || [0, -1];
    renderer.shadowMap.needsUpdate = true; sun.target.position.set(...f); sun.position.set(f[0] - dn * e + de * n, Math.sin(alt) * 400, f[2] + de * e + dn * n); sun.target.updateMatrixWorld(); wake();
    return alt / q;
  }
  function theme() {
    const dark = window.Theme.now() === "dark"; P = dark ? DARK : LIGHT;
    if (!renderer) return; scene.background = new T.Color(P.bg); scene.fog.color.set(P.bg); hemi.color.set(dark ? "#cfd8e6" : "#ffffff"); hemi.groundColor.set(P.low); draw(); sunlight();
  }

  function init(el, h) {
    host = el; hooks = h; layer = el.querySelector(".labels"); handle = el.querySelector(".grip"); host.dataset.view = view;
    try {renderer = new T.WebGLRenderer({antialias: true, powerPreference: "high-performance"})} catch {renderer = null; return false}
     renderer.shadowMap.enabled = true; renderer.shadowMap.autoUpdate = false; renderer.shadowMap.type = T.PCFSoftShadowMap;
    const c = renderer.domElement; c.setAttribute("aria-hidden", "true"); el.prepend(c);
    scene = new T.Scene(); scene.fog = new T.Fog(P.bg, 100, 300); cam = new T.PerspectiveCamera(26, 1, 1, 1000); hemi = new T.HemisphereLight(); sun = new T.DirectionalLight("#ffffff", 2);
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0004; sun.shadow.normalBias = .06; sun.shadow.radius = 3; scene.add(hemi, sun, sun.target);
    new ResizeObserver(() => {if (host.clientWidth && host.clientHeight) {sharp(); renderer.setSize(host.clientWidth, host.clientHeight, false); measure(); if (data && !frozen) {aim(); Object.assign(cur, goal)} place(); renderer.render(scene, cam)}}).observe(host);
    window.Theme.watch(theme);
    // Drag the building to move it, drag anywhere else to orbit. Pinch, wheel or buttons to zoom.
    const fingers = new Map(), ray = new T.Raycaster(), floor = new T.Plane(V(0, 1, 0), 0), hit = V(0, 0, 0);
    const aimAt = e => {const b = host.getBoundingClientRect(); ray.setFromCamera(new T.Vector2((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2), cam)};
    // The height at which the pointer holds the building, or null if it isn't on it. From far out the building is
    // small, so its label and a fingertip's width around it count too.
    function held(e) {
      if (data?.kind !== "site" || !data.real || !hooks.place || view === "street" || cur.el < 14) return null;
      const b = data.b, box = b ? new T.Box3(V(b.x0, 0, b.z0), V(b.x1, b.top, b.z1)) : new T.Box3(V(-data.w / 2, 0, -data.d), V(data.w / 2, 1, 0)); aimAt(e);
      if (ray.ray.intersectBox(box, hit)) return hit.y;
      const s = host.getBoundingClientRect(), x = e.clientX, y = e.clientY, mid = box.getCenter(V(0, 0, 0)).project(cam), t = tags.find(t => t.e.matches(".sub") && !t.off)?.e.getBoundingClientRect();
      return Math.hypot((mid.x + 1) / 2 * s.width + s.left - x, (1 - mid.y) / 2 * s.height + s.top - y) < 24 || t && x > t.left && x < t.right && y > t.top && y < t.bottom ? box.max.y / 2 : null;
    }
    const over = (e, y) => {floor.constant = -y; aimAt(e); return ray.ray.intersectPlane(floor, hit) && Math.hypot(hit.x, hit.z) < 1500 ? [hit.x, hit.z] : null};
    function haul(e) {
      const p = over(e, carry.y); if (!p) return; if (!carry.on && Math.hypot(e.clientX - carry.x0, e.clientY - carry.y0) < 5) return;
      if (data.rings) return shift(p);
      // The lot goes to whichever side of whichever street its front line is nearest.
      const {o, dir} = data.real.place, x = p[0] - carry.from[0], z = p[1] - carry.from[1] - 3, to = hooks.place([o[0] - dir[1] * x + dir[0] * z, o[1] + dir[0] * x + dir[1] * z]); carry.on = true; host.classList.add("moving");
      if (!to) return; const [cx, cz] = Surroundings.toLot(data.real.place)(to.o), c = dir[0] * to.dir[0] + dir[1] * to.dir[1], s = dir[1] * to.dir[0] - dir[0] * to.dir[1];
      Object.assign(carry, {to, turn: Math.atan2(-s, c)}); mine.position.set(cx, 0, cz); mine.rotation.y = carry.turn; size.value.set(data.w / 2 + 2, data.d / 2 + 2); lot.value.set(cx + s * data.d / 2, cz - c * data.d / 2, c, s);
      const t = tags.find(t => t.street); if (t && t.e.textContent !== to.street) {t.e.textContent = to.street; t.w = null} if (t) t.p.z = to.off; renderer.shadowMap.needsUpdate = true; wake();
    }
    // On a map with property lines only the building moves, and the property under it lights up with its address.
    function shift(p) {
      const b = data.b, c = b ? [(b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2] : carry.from, x = c[0] + p[0] - carry.from[0], z = c[1] + p[1] - carry.from[1], l = hooks.over(x, z); carry.on = true; host.classList.add("moving"); handle.hidden = true;
      if (l?.id !== carry.lot) {
        carry.lot = l?.id; if (mark) {mark.removeFromParent(); drop(mark); mark = null}
        if (l) {const {dir} = data.real.place, cos = dir[0] * l.dir[0] + dir[1] * l.dir[1], sin = dir[1] * l.dir[0] - dir[0] * l.dir[1]; carry.turn = Math.atan2(-sin, cos); mark = new T.Group(); const G = new Mesher(); G.sheet(G.turned(l.rings), .16, P.accent); G.into(mark, {cast: false, under: 3}); mark.children.forEach(m => {m.material.transparent = true; m.material.opacity = .28}); mark.add(lines(l.rings.flatMap(r => ringed(r, .26)), P.accent, {over: true})); root.add(mark)}
        const t = tags.find(t => t.street); if (t) {t.e.textContent = l?.text || "No property here"; t.w = null}
      }
      const cos = Math.cos(carry.turn || 0), sin = Math.sin(carry.turn || 0), t = tags.find(t => t.street); carry.to = {x, z}; if (t) t.p.set(x, .1, z + (b ? Math.hypot(b.x1 - b.x0, b.z1 - b.z0) / 2 + 4 : 6));
      body.rotation.y = carry.turn || 0; body.position.set(x - c[0] * cos - c[1] * sin, 0, z + c[0] * sin - c[1] * cos); if (b) {size.value.set((b.x1 - b.x0) / 2 + 1, (b.z1 - b.z0) / 2 + 1); lot.value.set(x, z, cos, -sin)}
      const n = tags.find(t => t.e.matches(".sub")); if (n) {n.p.x = x; n.p.z = z} renderer.shadowMap.needsUpdate = true; wake();
    }
    // Letting go makes this the lot. The camera keeps looking the same way and glides over to it.
    function letGo(keep) {
      const {to, turn} = carry; host.classList.remove("moving"); carry = null; if (!to) return;
      if (data.rings) {
        size.value.set(0, 0); if (!keep) return draw(); const old = data.real.place; hooks.move(to); const now = data.real?.place; if (!now || now === old) return;
        // The view stays put: the camera's place and heading are worked out again on the new lot's axes.
        const f = Surroundings.toLot(now), p = f(Surroundings.onMap(old, cur.x, cur.z)), spin = Math.atan2(old.dir[0] * now.dir[1] - old.dir[1] * now.dir[0], old.dir[0] * now.dir[0] + old.dir[1] * now.dir[1]) * 180 / Math.PI;
        goal.az -= spin; cur.az -= spin; aim(); if (still.matches) Object.assign(cur, goal); else {cur.x = p[0]; cur.z = p[1]} return wake();
      } const from = mine.worldToLocal(V(cur.x, 0, cur.z)), spin = turn * 180 / Math.PI;
      if (!keep) {mine.position.set(0, 0, 0); mine.rotation.y = 0; size.value.set(0, 0); renderer.shadowMap.needsUpdate = true; return draw()}
      goal.az -= spin; cur.az -= spin; centre(); hooks.move(to); if (!still.matches) {cur.x = from.x; cur.z = from.z} wake();
    }
    // Ctrl, Shift or Cmd with a drag slides the map, and so does the right button. The middle button always turns the view, even over the building.
    let sliding = false; c.addEventListener("contextmenu", e => e.preventDefault());
    c.addEventListener("pointerdown", e => {
      fingers.set(e.pointerId, [e.clientX, e.clientY]); c.setPointerCapture(e.pointerId); if (fingers.size > 1) {if (carry) letGo(false); return}
      const roll = e.pointerType === "mouse" && e.button === 1; sliding = !roll && e.pointerType !== "touch" && (e.button > 0 || e.ctrlKey || e.metaKey || e.shiftKey); if (sliding || roll) {host.classList.add("moving"); if (e.button) e.preventDefault()}
      const y = sliding || roll ? null : held(e), from = y !== null && over(e, y); if (from) carry = {id: e.pointerId, y, from, x0: e.clientX, y0: e.clientY};
    });
    c.addEventListener("pointermove", e => {
      const p = fingers.get(e.pointerId); if (!p) {if (e.pointerType === "mouse") host.classList.toggle("grab", held(e) !== null); return} if (fingers.size > 1 || gap) return; if (carry) return haul(e);
      const dx = e.clientX - p[0], dy = e.clientY - p[1]; fingers.set(e.pointerId, [e.clientX, e.clientY]); if (sliding) return slide(dx, dy);
      if (view !== "3d") {look("3d"); if (goal.el > 80) goal.el = 60; aim(); hooks.view?.("3d")}
      goal.az -= dx * .32; goal.el = clamp(goal.el + (e.pointerType === "touch" ? 0 : dy * .25), 10, 80); cur.az = goal.az; cur.el = still.matches ? goal.el : cur.el; wake();
    });
    for (const t of ["pointerup", "pointercancel"]) c.addEventListener(t, e => {fingers.delete(e.pointerId); if (!carry) host.classList.remove("moving"); if (sliding && !fingers.size) {sliding = false; sunlight()} if (carry?.id === e.pointerId) letGo(t === "pointerup")});
    // Stops the browser's own middle-button scrolling.
    c.addEventListener("mousedown", e => {if (e.button === 1) e.preventDefault()});
    addEventListener("keydown", e => {if (e.key !== "Escape") return; if (carry) letGo(false); else if (id !== null) {id = null; frozen = false; hooks.undo(); sunlight()}});
    // Two fingers zoom, turn and slide, and belong to the model alone. Without this the page scrolls under a pinch and cuts it short.
    let gap = 0, mid = null, slant = 0; const between = e => [(e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2], lean = e => Math.atan2(e.touches[1].clientY - e.touches[0].clientY, e.touches[1].clientX - e.touches[0].clientX) * 180 / Math.PI, apart = e => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    // A finger on the building moves it, so the page must not scroll under that either.
    c.addEventListener("touchstart", e => {if (e.touches.length === 2) {gap = apart(e); mid = between(e); slant = lean(e)} if ((e.touches.length === 2 || carry) && e.cancelable) e.preventDefault()}, {passive: false});
    c.addEventListener("touchmove", e => {if (e.touches.length !== 2 || !gap) return; if (e.cancelable) e.preventDefault(); const n = apart(e), m = between(e); if (n > 10) {api.zoom(gap / n); gap = n} slide(m[0] - mid[0], m[1] - mid[1]); mid = m; const l = lean(e), by = ((l - slant + 540) % 360) - 180; slant = l; goal.az -= by; cur.az -= by; wake()}, {passive: false});
    for (const t of ["touchend", "touchcancel"]) c.addEventListener(t, e => {if (!e.touches.length) {if (gap) sunlight(); gap = 0} else if (e.touches.length === 1 && gap) gap = -1});
    // Safari reports a trackpad pinch as its own gesture, and would zoom the whole page.
    let scale = 1; c.addEventListener("gesturestart", e => {e.preventDefault(); scale = e.scale});
    c.addEventListener("gesturechange", e => {e.preventDefault(); if (!gap && e.scale > 0) {api.zoom(scale / e.scale); scale = e.scale}});
    c.addEventListener("wheel", e => {if (!e.ctrlKey && !hooks.wheel()) return; e.preventDefault();
      // Browsers report lines or pixels, and a trackpad pinch as a wheel with Ctrl held and small steps.
      const by = clamp(e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1), -160, 160); api.zoom(Math.exp(by * (e.ctrlKey && Math.abs(by) < 50 ? .01 : .0014)))}, {passive: false});
    // The dot on the rear corner of the building resizes it.
    let id = null, slip = [0, 0];
    handle.addEventListener("pointerdown", e => {id = e.pointerId; frozen = true; hooks.hold(); handle.setPointerCapture(id); const p = over(e, 0); slip = p ? [data.b.x1 - p[0], data.b.z0 - p[1]] : [0, 0]; e.preventDefault()});
    handle.addEventListener("pointermove", e => {const p = e.pointerId === id && over(e, 0); if (p) hooks.resize(p[0] + slip[0], p[1] + slip[1])});
    for (const t of ["pointerup", "pointercancel"]) handle.addEventListener(t, e => {if (e.pointerId === id) {id = null; frozen = false; draw(); sunlight()}});
    handle.addEventListener("keydown", e => {const k = {ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1]}[e.key]; if (k && data?.b) {e.preventDefault(); hooks.resize(data.b.x1 + k[0], data.b.z0 - k[1])}});
    return true;
  }
  // Real surroundings are worth seeing, so the camera starts further back.
  const base = () => data?.real && view !== "street" ? 1.5 : 1;
  const api = {
    init, centre, turn(d) {goal.az += d; if (data) aim(); wake()}, sun: o => {Object.assign(light, o); return renderer ? sunlight() : 0},
    set(d) {const first = !data || data.kind !== d.kind || !data.real !== !d.real; if (first || data.real?.place !== d.real?.place) {pan = [0, 0]; hooks.away?.(false)} data = d; if (first) zoom = base(); const n = draw(); if (renderer && !frozen) sunlight(); return n},
    view(v) {look(v); zoom = base(); pan = [0, 0]; hooks.away?.(false); const a = VIEWS[v]; goal.az = a.az + Math.round((cur.az - a.az) / 360) * 360; goal.el = a.el; if (data) aim(); wake()},
    zoom(f) {zoom = clamp(zoom * f, .45, data?.real ? 7 : 2); aim(); wake()}, show(o) {Object.assign(show, o); draw()},
    get state() {return {raf, tris: renderer?.info.render.triangles, calls: renderer?.info.render.calls}},
  };
  return api;
})();

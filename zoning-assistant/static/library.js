// The person's own files: reads PDF and text into sections that can be searched, and keeps them in this browser.
// Nothing here talks to a server. The section rules are the ones in app/ingest.py.
(root => {
  const HEADING = /^\s{0,22}(\d{1,2}(?:\.\d{1,3}){1,5})\.?\s+(\S.*)$/, CONTENTS = /[.…]{3,}|\s{2,}\d+\s*$|\s\d+-\d+\s*$/;
  const ITEM = /^\s*(\(?[a-z]{1,2}\)|\(?[ivx]+\)|\(?\d{1,2}\)|[•·\uf0b7-])\s/, COLUMNS = /\S {3,}\S|^ {34,}\S/, DEFINED = /^\s*(shall mean|means)\b/i, ROW = "   ";
  const flat = t => t.replace(/\s+/g, " ").trim(), indent = l => l.length - l.trimStart().length;

  // One page's text as lines, with gaps kept so that columns still line up.
  function lay(items) {
    const bits = items.filter(i => i.str.trim()).map(i => ({s: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: Math.hypot(i.transform[2], i.transform[3]) || i.height || 10}));
    if (!bits.length) return [];
    const letters = bits.reduce((t, b) => t + b.s.length, 0), wide = Math.max(1, bits.reduce((t, b) => t + b.w, 0) / letters), left = Math.min(...bits.map(b => b.x)), rows = [];
    for (const b of bits.sort((a, b) => b.y - a.y || a.x - b.x)) {const r = rows.at(-1); if (r && Math.abs(r.y - b.y) < .45 * Math.min(r.h, b.h)) r.bits.push(b); else rows.push({y: b.y, h: b.h, bits: [b]})}
    const out = [];
    rows.forEach((r, i) => {
      if (i && rows[i - 1].y - r.y > 1.75 * r.h) out.push("");
      let line = "", end = left;
      for (const b of r.bits.sort((a, b) => a.x - b.x)) {
        const gap = b.x - end, at = Math.round((b.x - left) / wide);
        if (!line) line = " ".repeat(at); else if (gap > 2.2 * wide) line += " ".repeat(Math.max(3, at - line.length)); else if (gap > .18 * b.h && !line.endsWith(" ") && !b.s.startsWith(" ")) line += " ";
        line += b.s; end = b.x + b.w;
      }
      out.push(line.trimEnd());
    });
    return out;
  }

  // Page headers and footers: edge lines that recur, or that end in a page number like 5-11.
  function strip(pages) {
    const edges = L => {const f = L.flatMap((l, i) => l.trim() ? [i] : []); return new Set([f[0], f.at(-1)])}, shape = l => l.replace(/[\d\s-]+/g, " ").trim(), seen = new Map();
    for (const L of pages) for (const i of edges(L)) if (i !== undefined) seen.set(shape(L[i]), (seen.get(shape(L[i])) || 0) + 1);
    return pages.map(L => {const e = edges(L); return L.filter((l, i) => !(e.has(i) && (shape(l) && seen.get(shape(l)) > 3 || /\s{3,}\d+-\d+\s*$/.test(l))))});
  }
  const titled = l => {const w = l.match(/\p{L}{4,}/gu) || []; return !w.length || w.filter(x => x[0] !== x[0].toLowerCase()).length >= .6 * w.length};

  // Rejoins wrapped prose. Table rows keep their columns and start with ROW.
  function tidy(lines) {
    const L = lines.map(x => ITEM.test(x) ? x.replace(/^(\s*\S{1,5}) +/, "$1 ") : x), table = L.map(x => COLUMNS.test(x)), rows = table.flatMap((t, i) => t ? [i] : []);
    rows.slice(1).forEach((b, n) => {const a = rows[n]; if (b - a <= 6 && !L.slice(a + 1, b).some(x => ITEM.test(x))) table.fill(true, a, b)});
    const out = []; let para = "", gap = false; const flush = () => {if (para) out.push(para); para = ""};
    for (let i = 0; i < L.length; i++) {
      if (table[i]) {
        flush(); let j = i; while (j < L.length && table[j]) j++;
        const block = L.slice(i, j).filter(x => x.trim()), margin = Math.min(...block.map(indent));
        out.push(...block.map(x => ROW + x.slice(margin).trimEnd())); i = j - 1; continue;
      }
      const line = flat(L[i]); if (!line) {gap = true; continue}
      if (ITEM.test(line + " ") || gap && (!para || ".:;".includes(para.at(-1)) || /\p{Lu}/u.test(line[0]))) flush();
      para = para.endsWith("-") && !para.endsWith(" -") ? para + line : `${para} ${line}`.trim(); gap = false;
    }
    flush(); return out.join("\n");
  }

  // A long list of defined terms becomes one entry per term, numbered "3.2 Lot Coverage".
  function terms(s) {
    const starts = [];
    s.lines.forEach(([, l], i) => {if (!DEFINED.test(l)) return; let j = i - 1; while (j >= 0 && !s.lines[j][1].trim()) j--; if (j >= 0 && s.lines[j][1].trim().length < 90) starts.push([j, i])});
    if (starts.length < 10) return [s];
    return [{...s, lines: s.lines.slice(0, starts[0][0])}, ...starts.map(([at, body], n) => ({section: `${s.section} ${flat(s.lines[at][1])}`, title: "Definition", page: s.lines[at][0], lines: s.lines.slice(body, starts[n + 1]?.[0] ?? s.lines.length)}))];
  }

  // Splits at numbered headings such as "5.3.1 Lot Coverage". Empty when the file isn't numbered that way.
  function numbered(pages) {
    const found = [];
    strip(pages).forEach((lines, p) => {
      for (let i = 0; i < lines.length; i++) {
        const m = lines[i].match(HEADING);
        if (m && !CONTENTS.test(lines[i]) && (/\p{Lu}/u.test(m[2][0]) || "(\"“‘".includes(m[2][0]))) {
          let title = m[2].trim(), body = [];
          if (titled(title)) for (let k = 0; k < 3; k++) {const more = (lines[i + 1] || "").trim(); if (!more || !titled(more) || HEADING.test(more) || COLUMNS.test(more) || ITEM.test(more + " ") || ".:;".includes(more.at(-1))) break; title += " " + more; i++}
          else {body = [[p + 1, " ".repeat(indent(lines[i]) + m[1].length + 1) + m[2]]]; title = ""}
          found.push({section: m[1], title: flat(title), page: p + 1, lines: body});
        } else found.at(-1)?.lines.push([p + 1, lines[i]]);
      }
      found.at(-1)?.lines.push([p + 1, ""]);
    });
    const merged = new Map();
    for (const s of found.flatMap(terms)) {const m = merged.get(s.section); if (m) m.lines.push([s.page, s.title], ...s.lines); else merged.set(s.section, s)}
    return [...merged.values()].map(s => {
      const text = tidy(s.lines.map(l => l[1])), end = Math.max(s.page, ...s.lines.filter(l => l[1].trim()).map(l => l[0])); let title = s.title;
      if (!title) {title = flat(text); if (title.length > 72) title = title.slice(0, 72).replace(/\s\S*$/, "").replace(/[,;]+$/, "") + "…"}
      return {section: s.section, title, text, page: s.page, ...(end > s.page ? {to: end} : {})};
    });
  }

  // Everything else is kept page by page. Plain text has no pages, so it is cut into parts of about a page.
  function paged(pages, word) {
    return strip(pages).map((lines, i) => {const text = tidy(lines), first = flat(text).slice(0, 72); return {section: `${word} ${i + 1}`, title: first.length < 72 ? first : first.replace(/\s\S*$/, "") + "…", text, page: word === "page" ? i + 1 : undefined}}).filter(s => s.text);
  }
  function sections(pages, word = "page") {
    const all = numbered(pages), long = t => t.reduce((n, s) => n + s.text.length, 0), whole = paged(pages, word);
    // Numbered sections are only trusted when they hold most of the text.
    return all.length >= 8 && long(all) > .7 * long(whole) ? all.filter(s => s.text || s.title) : whole;
  }

  let engine;
  async function pdf(data, tell) {
    // Loaded the first time a PDF is added. The worker script runs in the page, because some hosts don't allow workers.
    engine ??= (async () => {const at = new URL("vendor/", document.baseURI).href; globalThis.pdfjsWorker = await import(at + "pdf.worker.min.js"); return import(at + "pdf.min.js")})().catch(e => {engine = null; throw Error("The PDF reader didn't load. Check the connection and try again.")});
    const lib = await engine; let doc;
    try {doc = await lib.getDocument({data, isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0}).promise}
    catch (e) {throw Error(e?.name === "PasswordException" ? "This PDF needs a password. Save a copy without one and add that." : "This file couldn't be read as a PDF.")}
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n); pages.push(lay((await page.getTextContent()).items)); page.cleanup();
      if (n % 10 === 0) {tell?.(n, doc.numPages); await new Promise(r => setTimeout(r))}
    }
    (doc.loadingTask || doc).destroy?.();
    return pages;
  }

  const MAX = 60e6;
  async function read(file, tell) {
    if (file.size > MAX) throw Error(`${file.name} is over 60 MB. Split it and add the parts.`);
    const isPdf = /\.pdf$/i.test(file.name) || file.type === "application/pdf";
    if (!isPdf && !/\.(txt|md|text)$/i.test(file.name)) throw Error(`${file.name} isn't a PDF or text file. Save it as a PDF and add that.`);
    let list;
    if (isPdf) {
      const pages = await pdf(new Uint8Array(await file.arrayBuffer()), tell), blank = pages.filter(p => !p.length).length;
      if (blank === pages.length) throw Error(`${file.name} has no text to read. It looks like a scan, so run it through text recognition (OCR) first.`);
      list = sections(pages); return {id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: file.name, pages: pages.length, blank, added: new Date().toISOString().slice(0, 10), sections: list};
    }
    const lines = (await file.text()).replace(/\r/g, "").split("\n"), pages = [[]]; let n = 0;
    for (const l of lines) {if (n > 2500 && !l.trim()) {pages.push([]); n = 0} pages.at(-1).push(l); n += l.length}
    list = sections(pages, "part"); if (!list.length) throw Error(`${file.name} is empty.`);
    return {id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: file.name, pages: 0, blank: 0, added: new Date().toISOString().slice(0, 10), sections: list};
  }

  // Storage. Where the browser refuses it (private windows, some embedded pages), files last until the page closes.
  const open = () => new Promise((ok, no) => {const r = indexedDB.open("homebase", 1); r.onupgradeneeded = () => r.result.createObjectStore("files", {keyPath: "id"}); r.onsuccess = () => ok(r.result); r.onerror = r.onblocked = () => no(r.error)});
  const run = async (mode, f) => {const db = await open(); try {return await new Promise((ok, no) => {const t = db.transaction("files", mode), r = f(t.objectStore("files")); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error)})} finally {db.close()}};
  const all = () => run("readonly", s => s.getAll()).catch(() => []);
  const keep = file => run("readwrite", s => s.put(file)).then(() => true, () => false);
  const forget = id => run("readwrite", s => s.delete(id)).then(() => true, () => false);

  const api = {lay, sections, numbered, read, all, keep, forget};
  if (typeof module !== "undefined") module.exports = api; else root.Library = api;
})(this);

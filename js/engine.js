// Scope Plan Puller engine.
// Reads the text on each drawing sheet and decides which sheets belong to each scope.
// No screen code in this file, so the same engine runs in the browser and on a server (Node).

export const ENGINE_VERSION = '1.0';

const SHEET_RE = /^[A-Z]{1,4}[-. ]?\d{1,4}(?:[.\-]\d{1,3})?[A-Za-z]?$/;
const KEYNOTE_RE = /^(\d\d \d\d \d\d(?:\.\d\d)?\.[A-Z]\d*)\s*(.*)$/;
const INT_RE = /^\d{1,2}[A-Z]?$/;
const ROOM_ID_RE = /^[A-Z]{0,2}-?\d{3,4}[A-Z]?$/;
const AREA_RE = /\b(?:UNIT|AREA|SECTOR|WING|ZONE|POD|PART|QUADRANT|QUAD|BLDG|BUILDING|SEGMENT)\s+([A-Z0-9]{1,3})\b/;
const TAG_RE_DEFAULT = '^(?:SFE?|CW|W|WT|HM|AL|WIN)-?\\d{1,3}[A-Z]?$';
const NUM_LABEL_RE = /(?:SHEET|DWG|DRAWING)\.?\s*(?:NO|NUM|NUMBER|#)/i;

const rx = (s, flags = '') => (s instanceof RegExp ? s : new RegExp(s, flags));
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- reading one page ----------

// Turn pdf.js text items into spans with screen coordinates (x right, y down, page as you read it)
// and keep each span's box in the PDF's own coordinates so hits can be highlighted in the output file.
export function spansFromTextContent(textContent, viewport, Util) {
  const out = [];
  for (const it of textContent.items) {
    const t = (it.str || '').trim();
    if (!t) continue;
    const m = Util.transform(viewport.transform, it.transform);
    const size = Math.hypot(m[2], m[3]) || Math.hypot(m[0], m[1]);
    const ul = Math.hypot(m[0], m[1]) || 1, vl = Math.hypot(m[2], m[3]) || 1;
    const u = [m[0] / ul, m[1] / ul], v = [m[2] / vl, m[3] / vl];
    const w = it.width * viewport.scale;
    const pts = [[-0.25, 0], [-0.25, 1], [0.9, 0], [0.9, 1]].map(([k, a]) => [m[4] + a * w * u[0] + k * size * v[0], m[5] + a * w * u[1] + k * size * v[1]]);
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    // same box in PDF user space
    const a = it.transform, al = Math.hypot(a[0], a[1]) || 1, bl = Math.hypot(a[2], a[3]) || 1;
    const pu = [a[0] / al, a[1] / al], pv = [a[2] / bl, a[3] / bl], ph = bl;
    const pp = [[-0.25, 0], [-0.25, 1], [0.95, 0], [0.95, 1]].map(([k, q]) => [a[4] + q * it.width * pu[0] + k * ph * pv[0], a[5] + q * it.width * pu[1] + k * ph * pv[1]]);
    const px = pp.map(p => p[0]), py = pp.map(p => p[1]);
    const s = {
      x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys),
      size, font: it.fontName, t, horiz: Math.abs(u[0]) > 0.9,
      pdf: [Math.min(...px), Math.min(...py), Math.max(...px), Math.max(...py)].map(n => Math.round(n * 10) / 10),
    };
    s.cx = (s.x0 + s.x1) / 2; s.cy = (s.y0 + s.y1) / 2;
    out.push(s);
  }
  return out;
}

function near(spans, s, dx, dy) {
  return spans.filter(o => o !== s && Math.abs(o.cx - s.cx) <= dx && Math.abs(o.cy - s.cy) <= dy);
}

function median(a) { const b = [...a].sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0; }

// Find the sheet number and sheet title in the title block.
export function readTitleBlock(spans, W, H) {
  const sheetLike = s => SHEET_RE.test(s.t) && /\d/.test(s.t) && /[A-Z]/.test(s.t);
  let pool = spans.filter(s => s.x0 > W * 0.86 && s.y0 > H * 0.78);
  let cands = pool.filter(sheetLike), how = 'title block';
  if (!cands.length) {
    // look next to a "SHEET NUMBER" style label
    const labels = spans.filter(s => NUM_LABEL_RE.test(s.t));
    for (const lb of labels) {
      const c = spans.filter(s => sheetLike(s) && Math.abs(s.cx - lb.cx) < 260 && Math.abs(s.cy - lb.cy) < 160);
      if (c.length) { cands = c; pool = spans.filter(s => Math.abs(s.cx - lb.cx) < 400 && Math.abs(s.cy - lb.cy) < 400); how = 'sheet number label'; break; }
    }
  }
  if (!cands.length) {
    // any large sheet-number-shaped text along the right or bottom edge
    const med = median(spans.map(s => s.size));
    pool = spans.filter(s => s.x0 > W * 0.8 || s.y0 > H * 0.86);
    cands = pool.filter(s => sheetLike(s) && s.size > med * 1.8);
    how = 'edge of sheet';
  }
  if (!cands.length) return { num: null, title: '', how: 'not found' };
  const num = cands.reduce((a, b) => (b.size > a.size ? b : a));
  let tl = pool.filter(s => s.y1 <= num.y0 + num.size * 0.5 && s.y0 > num.y0 - 240 && s.font === num.font &&
    s.size > 12 && s.size < num.size * 0.8 && !/^[\d.]+$/.test(s.t) && s !== num && Math.abs(s.cx - num.cx) < 260);
  if (tl.length) {
    const sizes = tl.filter(s => s.t.length > 3).map(s => Math.round(s.size));
    if (sizes.length) {
      const counts = {}; sizes.forEach(z => { counts[z] = (counts[z] || 0) + 1; });
      const dom = +Object.keys(counts).reduce((a, b) => (counts[b] > counts[a] ? b : a));
      tl = tl.filter(s => Math.abs(s.size - dom) < 1.2);
    }
  }
  tl.sort((a, b) => (Math.round(a.y0 / 6) - Math.round(b.y0 / 6)) || (a.x0 - b.x0));
  const title = tl.map(s => s.t).join(' ').replace(/\s+/g, ' ').replace(/^(SHEET TITLE:?)\s*/i, '').trim();
  return { num: num.t.replace(/\s+/g, ''), title, how };
}

// Build the record for one sheet from its spans.
export function indexSpans(spans, W, H) {
  const tb = readTitleBlock(spans, W, H);
  const num = tb.num;
  const text = spans.map(s => s.t).join('\n').toUpperCase();
  const rec = {
    num, title: tb.title, numFrom: tb.how, W, H, text, spanCount: spans.length,
    legend: {}, keynotes: [], views: [], callouts: [], tags: {}, rooms: {}, spans,
  };
  // keynote codes ("12 36 00.A7") with the description beside them
  for (const s of spans) {
    const m = s.t.match(KEYNOTE_RE);
    if (!m) continue;
    const code = m[1]; let desc = m[2].trim();
    if (!desc) {
      const row = spans.filter(o => o !== s && Math.abs(o.cy - s.cy) < 6 && o.x0 - s.x1 > -2 && o.x0 - s.x1 < 70);
      if (row.length) desc = row.reduce((a, b) => (b.x0 < a.x0 ? b : a)).t;
    }
    if (desc && desc.length > 6 && !KEYNOTE_RE.test(desc)) rec.legend[code] = desc.toUpperCase();
    rec.keynotes.push({ code, s });
  }
  // view titles: a small copy of this sheet's number with the detail number and view name beside it
  if (num) {
    for (const s of spans) {
      if (s.t !== num || s.size >= 16) continue;
      const nb = near(spans, s, 460, 30);
      const dn = nb.filter(o => INT_RE.test(o.t) && Math.abs(o.cx - s.cx) < 40);
      if (!dn.length) continue;
      const d = dn.reduce((a, b) => (Math.abs(b.cx - s.cx) + Math.abs(b.cy - s.cy) < Math.abs(a.cx - s.cx) + Math.abs(a.cy - s.cy) ? b : a));
      const nm = nb.filter(o => o.x0 > s.x1 && !INT_RE.test(o.t) && !o.t.includes('=') && o.t.length > 3 && o.y0 - s.y0 > -30 && o.y0 - s.y0 < 4);
      const name = nm.length ? nm.reduce((a, b) => (Math.abs(b.y0 - d.y0) * 3 + Math.abs(b.x0 - d.x1) < Math.abs(a.y0 - d.y0) * 3 + Math.abs(a.x0 - d.x1) ? b : a)).t : '';
      if (rec.views.some(v => v.n === d.t && Math.abs(v.x - s.x0) < 3 && Math.abs(v.y - s.y0) < 3)) continue;
      rec.views.push({ n: d.t, name: name.toUpperCase(), x: s.x0, y: s.y0 });
    }
  }
  // detail callouts: another sheet's number with a detail number stacked on it, or inline "5/A6.9"
  for (const s of spans) {
    const re = /\b(\d{1,2}[A-Z]?)\s*\/\s*([A-Z]{1,4}[-.]?\d{1,4}(?:[.\-]\d{1,3})?[A-Za-z]?)\b/g; let m;
    while ((m = re.exec(s.t))) rec.callouts.push({ n: m[1], sheet: m[2], x: s.cx, y: s.cy, spans: [s] });
    if (SHEET_RE.test(s.t) && s.t !== num && s.size < 16) {
      const dn = near(spans, s, 24, 24).filter(o => INT_RE.test(o.t));
      if (dn.length) {
        const d = dn.reduce((a, b) => (Math.abs(b.cx - s.cx) + Math.abs(b.cy - s.cy) < Math.abs(a.cx - s.cx) + Math.abs(a.cy - s.cy) ? b : a));
        rec.callouts.push({ n: d.t, sheet: s.t, x: s.cx, y: s.cy, spans: [s, d] });
      }
    }
  }
  // room index rows ("D117  GYMNASIUM") and room tags (name with the number under it)
  for (const s of spans) {
    if (!ROOM_ID_RE.test(s.t)) continue;
    const row = spans.filter(o => o !== s && Math.abs(o.cy - s.cy) < 6 && o.x0 - s.x1 > 0 && o.x0 - s.x1 < 100);
    let nm = row.length ? row.reduce((a, b) => (b.x0 < a.x0 ? b : a)).t : '';
    if (!/[A-Za-z]{3}/.test(nm) || ROOM_ID_RE.test(nm)) {
      const above = spans.filter(o => o !== s && Math.abs(o.cx - s.cx) < 45 && s.y0 - o.y1 > -3 && s.y0 - o.y1 < 14 && /[A-Za-z]{3}/.test(o.t) && !ROOM_ID_RE.test(o.t));
      nm = above.length ? above[0].t : '';
    }
    if (nm) rec.rooms[s.t] = nm.toUpperCase();
  }
  const a = tb.title.toUpperCase().match(AREA_RE);
  rec.area = a ? a[1] : null;
  rec.disc = num ? (num.match(/^[A-Z]+/) || ['?'])[0] : '?';
  return rec;
}

// ---------- reading a whole set ----------

// Read every page of one pdf.js document. Returns one record per page.
// moreDocs: extra pdf.js handles on the same file (each with its own worker) so pages are read in parallel.
export async function indexDocument(doc, name, fileIndex, Util, onProgress = null, moreDocs = []) {
  const pages = [];
  let labels = null, outline = null;
  try { labels = await doc.getPageLabels(); } catch (e) { /* none */ }
  try { outline = await outlineByPage(doc); } catch (e) { /* none */ }
  const readOne = async (d, p) => {
    const page = await d.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const spans = spansFromTextContent(tc, vp, Util);
    const rec = indexSpans(spans, vp.width, vp.height);
    rec.file = fileIndex; rec.fileName = name; rec.page = p; rec.rotate = page.rotate;
    rec.hasText = spans.length >= 15;
    if (!rec.num) {
      const guess = guessFromLabel(labels && labels[p - 1]) || guessFromLabel(outline && outline[p]) || (doc.numPages === 1 ? guessFromLabel(name.replace(/\.pdf$/i, '')) : null);
      if (guess) setSheetNumber(rec, guess.num, rec.title || guess.title, 'bookmark or file name');
    }
    page.cleanup();
    return rec;
  };
  // every handle takes the next unread page until none are left
  let next = 1, done = 0; const out = new Array(doc.numPages);
  const lane = async d => {
    while (next <= doc.numPages) {
      const p = next++;
      out[p - 1] = await readOne(d, p);
      done++; if (onProgress) onProgress(done, doc.numPages, out[p - 1]);
    }
  };
  await Promise.all([doc, ...moreDocs].map(lane));
  pages.push(...out);
  return pages;
}

export function setSheetNumber(rec, num, title, how = 'typed in') {
  rec.num = String(num).trim().toUpperCase().replace(/\s+/g, '');
  if (title !== undefined) rec.title = String(title || '').trim().toUpperCase();
  rec.numFrom = how; rec.unread = false;
  rec.disc = (rec.num.match(/^[A-Z]+/) || ['?'])[0];
  const a = (rec.title || '').match(AREA_RE); rec.area = a ? a[1] : null;
}

// Turn page records into the sheet list. One sheet per sheet number.
// duplicates: 'last' keeps the later copy (addenda replace originals), 'first' keeps the earlier one.
export function buildSheets(pages, { duplicates = 'last' } = {}) {
  const problems = []; const byNum = new Map(); const sheets = [];
  pages.forEach((rec, i) => {
    rec.order = i; rec.replaced = 0;
    if (!rec.num || rec.unread) {
      rec.num = rec.num && rec.unread ? rec.num : `PAGE-${String(i + 1).padStart(3, '0')}`; rec.unread = true;
      problems.push({ kind: rec.hasText ? 'no-number' : 'no-text', rec }); sheets.push(rec); return;
    }
    if (!rec.hasText) problems.push({ kind: 'no-text', rec });
    if (byNum.has(rec.num)) {
      const prev = byNum.get(rec.num);
      problems.push({ kind: 'duplicate', rec, prev });
      if (duplicates === 'last') { sheets[sheets.indexOf(prev)] = rec; byNum.set(rec.num, rec); rec.replaced = (prev.replaced || 0) + 1; rec.order = prev.order; }
      else prev.replaced = (prev.replaced || 0) + 1;
      return;
    }
    byNum.set(rec.num, rec); sheets.push(rec);
  });
  return { sheets, problems };
}

// sources: [{ name, doc }] where doc is a pdf.js document. Returns { sheets, pages, problems }.
export async function indexSet(sources, Util, { duplicates = 'last', onProgress = null } = {}) {
  const pages = []; let done = 0;
  const total = sources.reduce((n, s) => n + s.doc.numPages, 0);
  for (let f = 0; f < sources.length; f++) {
    pages.push(...await indexDocument(sources[f].doc, sources[f].name, f, Util, (p, n, rec) => { done++; if (onProgress) onProgress(done, total, rec); }));
  }
  return { pages, ...buildSheets(pages, { duplicates }) };
}

async function outlineByPage(doc) {
  const ol = await doc.getOutline(); if (!ol) return null;
  const map = {};
  const walk = async items => {
    for (const it of items) {
      try {
        let dest = it.dest; if (typeof dest === 'string') dest = await doc.getDestination(dest);
        if (Array.isArray(dest) && dest[0]) { const idx = await doc.getPageIndex(dest[0]); if (!map[idx + 1]) map[idx + 1] = it.title; }
      } catch (e) { /* skip */ }
      if (it.items && it.items.length) await walk(it.items);
    }
  };
  await walk(ol); return map;
}

function guessFromLabel(label) {
  if (!label) return null;
  const m = String(label).trim().match(/^([A-Z]{1,4}[-. ]?\d{1,4}(?:[.\-]\d{1,3})?[A-Za-z]?)\b[\s\-_:]*(.*)$/);
  return m && /[A-Z]/.test(m[1]) ? { num: m[1].replace(/\s+/g, ''), title: m[2].trim().toUpperCase() } : null;
}

export function sheetSortKey(num) {
  const m = (num || 'ZZ999').match(/^([A-Z]+)[-. ]?(\d+)(?:[.\-](\d+))?([A-Za-z]?)/) || [null, 'ZZ', '999', '', ''];
  const order = ['G', 'C', 'L', 'A', 'AD', 'ID', 'I', 'Q', 'F', 'FS', 'K', 'S', 'FP', 'P', 'M', 'E', 'T'];
  const d = order.indexOf(m[1]);
  return [d < 0 ? 50 : d, m[1], +m[2], m[3] === undefined || m[3] === '' ? -1 : +m[3], m[4] || ''];
}
export function compareSheets(a, b) {
  const x = sheetSortKey(a), y = sheetSortKey(b);
  for (let i = 0; i < x.length; i++) { if (x[i] < y[i]) return -1; if (x[i] > y[i]) return 1; }
  return 0;
}

// ---------- deciding what belongs to a scope ----------

function viewAt(sheet, x, y) {
  const vs = sheet.views.filter(v => v.name && v.y >= y - 6 && v.x <= x + 25);
  if (!vs.length) return null;
  return vs.reduce((a, b) => {
    const ka = [Math.round((a.y - y) / 40), x - a.x], kb = [Math.round((b.y - y) / 40), x - b.x];
    return (kb[0] < ka[0] || (kb[0] === ka[0] && kb[1] < ka[1])) ? b : a;
  });
}

function showsId(text, id) { return new RegExp(`(^|[^A-Z0-9])${esc(id)}([^A-Z0-9]|$)`).test(text); }

// Returns Map(sheet number -> { reasons: [text], hits: [{ span, label }], level: 'pull' | 'maybe' }) plus what was learned.
export function pullScope(sheets, cfg) {
  const by = new Map(sheets.map(s => [s.num, s]));
  const res = new Map();
  const add = (num, reason, level = 'pull') => {
    let r = res.get(num); if (!r) { r = { reasons: [], hits: [], level }; res.set(num, r); }
    if (level === 'pull') r.level = 'pull';
    if (reason && !r.reasons.includes(reason)) r.reasons.push(reason);
    return r;
  };
  const hit = (num, span, label) => { const r = res.get(num); if (r && span && !r.hits.some(h => h.span === span)) r.hits.push({ span, label }); };
  const directRx = (cfg.direct || []).map(p => rx(p, 'g'));
  const isArch = s => /^(A|AD|ID|I)$/.test(s.disc);

  // 1. direct hits: the sheet names the scope outright
  const direct = new Map();
  for (const s of sheets) {
    const found = [];
    for (const r of directRx) { r.lastIndex = 0; const m = s.text.match(r); if (m) found.push([m.length, m[0].replace(/\s+/g, ' ')]); }
    const n = found.reduce((a, b) => a + b[0], 0);
    if (n >= (cfg.directMin || 1)) {
      found.sort((a, b) => b[0] - a[0]);
      direct.set(s.num, { n, label: found.slice(0, 3).map(f => `${f[1]} x${f[0]}`).join(', '), spans: s.spans.filter(sp => directRx.some(r => { r.lastIndex = 0; return r.test(sp.t.toUpperCase()); })) });
    }
  }

  // nothing in the set names this scope: it is not part of this job
  if (!direct.size) return { result: res, rooms: [], areas: [], marks: [], absent: true };

  // 2. the rooms and areas the scope lives in
  const rooms = new Set();
  if (cfg.roomsFrom) for (const s of sheets) { const r = rx(cfg.roomsFrom, 'g'); let m; while ((m = r.exec(s.text))) if (m[1]) rooms.add(m[1]); }
  const nameRx = cfg.roomNames ? rx(cfg.roomNames) : null;
  if (!rooms.size && nameRx) for (const s of sheets) if (direct.has(s.num)) for (const [id, nm] of Object.entries(s.rooms)) if (nameRx.test(nm)) rooms.add(id);
  const showsRoom = s => (rooms.size ? [...rooms].filter(id => showsId(s.text, id)) : (nameRx && nameRx.test(s.text) ? ['(by room name)'] : []));
  const setHasAreas = sheets.some(s => s.area);
  // an area holds the room when the room is listed or tagged on that area's architectural sheets
  let areas = new Set(sheets.filter(s => s.area && isArch(s) && [...rooms].some(id => id in s.rooms)).map(s => s.area));
  if (!areas.size) areas = new Set(sheets.filter(s => s.area && isArch(s) && /FLOOR PLAN/.test((s.title || '').toUpperCase()) && [...rooms].some(id => showsId(s.text, id))).map(s => s.area));

  // 3. schedule marks (AE14 and so on) whose description belongs to the scope
  const marks = new Set();
  if (cfg.marks) {
    const descRx = rx(cfg.marks.desc || (cfg.direct || []).join('|'));
    const prefixes = new Set();
    const rows = [];
    for (const s of sheets) for (const sp of s.spans) {
      if (!/^[A-Z]{1,3}-?\d{1,2}$/.test(sp.t)) continue;
      const row = s.spans.filter(o => o !== sp && Math.abs(o.cy - sp.cy) < 6 && o.x0 - sp.x1 > 0 && o.x0 - sp.x1 < 60);
      if (!row.length) continue;
      const desc = row.reduce((a, b) => (b.x0 < a.x0 ? b : a)).t.toUpperCase();
      if (desc.length < 6) continue;
      rows.push([sp.t, s]);
      if (descRx.test(desc)) { marks.add(sp.t); if (cfg.marks.wholeSchedule) prefixes.add(sp.t.replace(/-?\d+$/, '')); }
    }
    if (cfg.marks.wholeSchedule) { const sched = rx(cfg.marks.wholeSchedule); for (const [m, s] of rows) if (prefixes.has(m.replace(/-?\d+$/, '')) && sched.test(s.text)) marks.add(m); }
  }
  const marksOn = s => [...marks].filter(m => showsId(s.text, m));

  // 4. support sheets, chosen by sheet title
  for (const s of sheets) {
    const t = (s.title || '').toUpperCase();
    if ((cfg.exclude || []).some(p => rx(p).test(t))) continue;
    for (const rule of cfg.support || []) {
      if (!rule.title || !rx(rule.title).test(t)) continue;
      if (rule.disc && !rx(rule.disc).test(s.disc)) continue;
      const here = showsRoom(s);
      if (rule.when === 'always') add(s.num, 'Always pulled for this scope');
      else if (rule.when === 'area') {
        if ((s.area ? areas.has(s.area) : !setHasAreas) && (here.length || s.disc === 'S')) add(s.num, s.area ? `${areaWord(s.title)} ${s.area} holds ${here.length ? 'room ' + here.join(', ') : 'the room for this scope'}` : `Shows room ${here.join(', ')}`);
      } else if (rule.when === 'room') { if (here.length) add(s.num, `Shows room ${here.join(', ')}`); }
      else if (rule.when === 'view') {
        const v = s.views.filter(x => [...rooms].some(id => showsId(x.name, id)) || (nameRx && nameRx.test(x.name) && (() => { const a = x.name.match(AREA_RE); return a ? areas.has(a[1]) : here.length > 0; })()));
        if (v.length) add(s.num, `View: ${titleCase(v[0].name)}`);
      } else if (rule.when === 'direct') { if (direct.has(s.num)) add(s.num, `Names it: ${direct.get(s.num).label}`); }
      else if (rule.when === 'mark') { const m = marksOn(s); if (m.length) add(s.num, `Carries schedule mark ${m.join(', ')}`); }
    }
  }
  // a sheet whose own title names the scope
  for (const [num, d] of direct) {
    const t = (by.get(num).title || '').toUpperCase();
    if (!res.has(num) && directRx.some(r => { r.lastIndex = 0; return r.test(t); })) add(num, `Sheet title names it. ${d.label}`);
  }

  // 5. reference chase: from the detail that draws the item to every sheet that points at it
  if (cfg.chase && cfg.chase.length) {
    const chaseRx = cfg.chase.map(p => rx(p));
    const fromRx = rx(cfg.chaseFrom || 'DETAILS|WALL SECTIONS');
    const tagRx = rx(cfg.chaseTags || TAG_RE_DEFAULT);
    const tagsOf = s => { if (!s._tags || s._tagSrc !== tagRx.source) { s._tags = {}; s._tagSrc = tagRx.source; for (const sp of s.spans) if (tagRx.test(sp.t)) (s._tags[sp.t] = s._tags[sp.t] || []).push(sp); } return s._tags; };
    let targets = new Map();
    for (const s of sheets) {
      if (!fromRx.test((s.title || '').toUpperCase())) continue;
      const pos = [];
      for (const k of s.keynotes) { const full = `${k.code} ${s.legend[k.code] || ''}`; if (chaseRx.some(r => r.test(full))) pos.push(k.s); }
      for (const sp of s.spans) if (sp.t.length > 5 && sp.size < 16 && chaseRx.some(r => r.test(sp.t.toUpperCase()))) pos.push(sp);
      for (const sp of pos) {
        const v = viewAt(s, sp.cx, sp.cy); if (!v) continue;
        targets.set(`${s.num}|${v.n}`, v.name);
        add(s.num, `Detail ${v.n} (${titleCase(v.name)}) draws the item`); hit(s.num, sp, 'item');
      }
    }
    for (let hop = 0; hop < 2 && targets.size; hop++) {
      const next = new Map();
      for (const s of sheets) for (const c of s.callouts) {
        if (!targets.has(`${c.sheet}|${c.n}`) || !by.has(c.sheet) || s.num === c.sheet) continue;
        add(s.num, `Points to ${c.n}/${c.sheet}`); c.spans.forEach(sp => hit(s.num, sp, `${c.n}/${c.sheet}`));
        const v = viewAt(s, c.x, c.y);
        if (v && /SECTION/.test((s.title || '').toUpperCase())) next.set(`${s.num}|${v.n}`, v.name);
        let best = null;
        for (const [tag, list] of Object.entries(tagsOf(s))) for (const sp of list) {
          const dx = Math.abs(sp.cx - c.x), dy = Math.abs(sp.cy - c.y);
          if (dx < 110 && dy < 60 && (!best || dx + dy < best.d)) best = { d: dx + dy, tag, sp };
        }
        if (best) {
          hit(s.num, best.sp, best.tag);
          for (const o of sheets) {
            if (o.num === s.num) continue;
            const list = tagsOf(o)[best.tag]; if (!list) continue;
            if (res.has(o.num) && res.get(o.num).reasons.some(r => r.startsWith('Points to'))) continue;
            add(o.num, `Shows ${best.tag}, which uses ${c.n}/${c.sheet}`); list.forEach(sp => hit(o.num, sp, best.tag));
          }
        }
      }
      targets = next;
    }
  }

  // highlights for everything pulled, and a "maybe" list for sheets that mention the scope but matched no rule
  for (const [num, r] of res) {
    const s = by.get(num); const d = direct.get(num);
    if (d) d.spans.slice(0, 60).forEach(sp => hit(num, sp, sp.t.slice(0, 60)));
    for (const m of marks) s.spans.filter(sp => sp.t === m).forEach(sp => hit(num, sp, m));
    if (r.reasons.some(x => x.startsWith('Points to'))) r.reasons = r.reasons.filter(x => !/^Shows .+, which uses/.test(x));
    if (r.reasons.some(x => x.startsWith('View:') || x.startsWith('Shows room') || x.includes(' holds '))) for (const id of rooms) s.spans.filter(sp => showsId(sp.t.toUpperCase(), id)).slice(0, 12).forEach(sp => hit(num, sp, id));
  }
  for (const [num, d] of direct) if (!res.has(num)) { add(num, `Mentions it: ${d.label}`, 'maybe'); d.spans.slice(0, 60).forEach(sp => hit(num, sp, sp.t.slice(0, 60))); }
  return { result: res, rooms: [...rooms], areas: [...areas], marks: [...marks] };
}

function areaWord(title) { const m = (title || '').toUpperCase().match(/\b(UNIT|AREA|SECTOR|WING|ZONE|POD|PART|QUADRANT|QUAD|BLDG|BUILDING|SEGMENT)\b/); return m ? titleCase(m[1]) : 'Area'; }
export function titleCase(s) { return (s || '').toLowerCase().replace(/(^|[\s\-/(])([a-z])/g, (m, a, b) => a + b.toUpperCase()); }

// Plain data for other programs (the sheet index export).
export function exportIndex(sheets, scopeResults) {
  return {
    engine: ENGINE_VERSION, made: new Date().toISOString(),
    sheets: sheets.map(s => ({
      number: s.num, title: s.title, discipline: s.disc, area: s.area, file: s.fileName, page: s.page, hasText: s.hasText,
      rooms: s.rooms, views: s.views.map(v => `${v.n} ${v.name}`), keynotes: s.legend,
      pointsTo: [...new Set(s.callouts.map(c => `${c.n}/${c.sheet}`))],
      scopes: Object.fromEntries(scopeResults.filter(r => r.result.has(s.num)).map(r => [r.name, { level: r.result.get(s.num).level, reasons: r.result.get(s.num).reasons }])),
      text: s.text,
    })),
  };
}

// Writes the output files: one PDF per sheet, one combined scope plan per scope, with optional highlights.
// PDFLib is passed in so this file runs in the browser and on a server.

export function safeName(s) {
  return String(s || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').replace(/[. ]+$/, '').trim().slice(0, 150) || 'untitled';
}

export function singleFileName(sheet, style) {
  const t = style === 'number-title' && sheet.title ? `${sheet.num} - ${toTitle(sheet.title)}` : sheet.num;
  return `${safeName(t)}.pdf`;
}

export function combinedFileName(template, scope, project) {
  const name = (template || '{vendor} Scope Plans {project}')
    .replace(/\{vendor\}/gi, scope.vendor || scope.name).replace(/\{scope\}/gi, scope.name).replace(/\{project\}/gi, project || '');
  return `${safeName(name)}.pdf`;
}

function toTitle(s) { return s.toLowerCase().replace(/(^|[\s\-/(])([a-z])/g, (m, a, b) => a + b.toUpperCase()); }

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '') || [0, 'ff', 'e1', '4a'];
  return [1, 2, 3].map(i => parseInt(m[i], 16) / 255);
}

// One markup per hit: a see-through fill over the text plus an outline, so it shows up when zoomed out.
// It is a normal PDF annotation, so Bluebeam and Acrobat list it and let you move or delete it.
function addHit(PDFLib, doc, page, rect, rgb, label, scopeName) {
  const { PDFName, PDFHexString, PDFNumber } = PDFLib;
  const ctx = doc.context;
  const pad = 3;
  const [x0, y0, x1, y1] = [rect[0] - pad, rect[1] - pad, rect[2] + pad, rect[3] + pad];
  const dark = rgb.map(c => +(c * 0.55).toFixed(3));
  const f = n => (Math.round(n * 100) / 100).toString();
  const ops = [
    'q /GSm gs', `${rgb.map(f).join(' ')} rg`, `${f(rect[0] - 2)} ${f(rect[1] - 2)} ${f(rect[2] - rect[0] + 4)} ${f(rect[3] - rect[1] + 4)} re f`, 'Q',
    'q', `${dark.map(f).join(' ')} RG 0.9 w`, `${f(x0 + 0.5)} ${f(y0 + 0.5)} ${f(x1 - x0 - 1)} ${f(y1 - y0 - 1)} re S`, 'Q',
  ].join('\n');
  const ap = ctx.register(ctx.stream(ops, {
    Type: 'XObject', Subtype: 'Form', FormType: 1, BBox: [x0, y0, x1, y1],
    Resources: { ExtGState: { GSm: { Type: 'ExtGState', BM: 'Multiply', AIS: false } } },
  }));
  const annot = ctx.obj({
    Type: 'Annot', Subtype: 'Square', Rect: [x0, y0, x1, y1], F: 4,
    C: dark, IC: rgb, CA: 0.4, BS: { W: 1.5 }, AP: { N: ap },
  });
  annot.set(PDFName.of('T'), PDFHexString.fromText('Scope Plan Puller'));
  annot.set(PDFName.of('Subj'), PDFHexString.fromText(scopeName));
  annot.set(PDFName.of('Contents'), PDFHexString.fromText(label || scopeName));
  const ref = ctx.register(annot);
  let annots = page.node.Annots();
  if (!annots) { annots = ctx.obj([]); page.node.set(PDFName.of('Annots'), annots); }
  annots.push(ref);
  return PDFNumber;
}

function markPage(PDFLib, doc, page, sheet, scope, maxHits = 200) {
  const rgb = hexToRgb(scope.color);
  let n = 0;
  for (const h of sheet.hits || []) { if (n++ >= maxHits) break; addHit(PDFLib, doc, page, h.pdf, rgb, h.label, scope.name); }
  return n;
}

// Bookmarks and page labels so each page shows its sheet number in the viewer.
function addBookmarksAndLabels(PDFLib, doc, entries) {
  const { PDFName, PDFHexString } = PDFLib;
  const ctx = doc.context;
  if (!entries.length) return;
  const outlineRef = ctx.nextRef();
  const refs = entries.map(() => ctx.nextRef());
  entries.forEach((e, i) => {
    const d = ctx.obj({ Parent: outlineRef, Dest: [e.pageRef, 'Fit'] });
    d.set(PDFName.of('Title'), PDFHexString.fromText(e.title));
    if (i > 0) d.set(PDFName.of('Prev'), refs[i - 1]);
    if (i < entries.length - 1) d.set(PDFName.of('Next'), refs[i + 1]);
    ctx.assign(refs[i], d);
  });
  ctx.assign(outlineRef, ctx.obj({ Type: 'Outlines', First: refs[0], Last: refs[refs.length - 1], Count: entries.length }));
  doc.catalog.set(PDFName.of('Outlines'), outlineRef);
  doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  const nums = ctx.obj([]);
  entries.forEach((e, i) => { nums.push(ctx.obj(i)); const lab = ctx.obj({}); lab.set(PDFName.of('P'), PDFHexString.fromText(e.label)); nums.push(lab); });
  const labels = ctx.obj({}); labels.set(PDFName.of('Nums'), nums);
  doc.catalog.set(PDFName.of('PageLabels'), labels);
}

// jobs: [{ scope: { name, vendor, color }, sheets: [{ num, title, file, page, hits: [{ pdf: [x0,y0,x1,y1], label }] }] }]
// getBytes(fileIndex) returns the source PDF's bytes. emit(path, Uint8Array) receives each finished file.
export async function writeOutputs({ PDFLib, getBytes, fileNames = [], jobs, options = {}, emit, onProgress = () => {} }) {
  const { PDFDocument } = PDFLib;
  const opt = { project: '', singleStyle: 'number', combinedTemplate: '{vendor} Scope Plans {project}', highlights: true, singles: true, combined: true, bookmarks: true, ...options };
  const fileIdx = [...new Set(jobs.flatMap(j => j.sheets.map(s => s.file)))].sort((a, b) => a - b);
  const total = jobs.reduce((n, j) => n + j.sheets.length * ((opt.singles ? 1 : 0) + (opt.combined ? 1 : 0)), 0) || 1;
  let done = 0; const written = [];
  const tick = msg => onProgress(msg, Math.min(done, total), total);
  const combos = new Map();
  if (opt.combined) for (const j of jobs) if (j.sheets.length) combos.set(j, { doc: await PDFDocument.create(), pages: new Map() });

  for (const f of fileIdx) {
    tick(`Opening ${fileNames[f] || 'file ' + (f + 1)}`);
    const bytes = await getBytes(f);
    let src;
    try { src = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false }); }
    catch (e) { throw new Error(`Could not open ${fileNames[f] || 'file ' + (f + 1)} for writing: ${e.message}`); }
    if (src.isEncrypted) throw new Error(`${fileNames[f] || 'File ' + (f + 1)} is locked with PDF security, so pages cannot be copied out of it. Open it and use Print to PDF (or remove security) to make an unlocked copy, then drop that copy in.`);
    for (const j of jobs) {
      const mine = j.sheets.filter(s => s.file === f);
      if (!mine.length) continue;
      if (opt.combined) {
        const c = combos.get(j);
        const copied = await c.doc.copyPages(src, mine.map(s => s.page - 1));
        mine.forEach((s, i) => c.pages.set(s.num, copied[i]));
        done += mine.length; tick(`${j.scope.name}: gathering sheets`);
      }
      if (opt.singles) {
        const folder = safeName(`${j.scope.vendor || j.scope.name} sheets`);
        for (const s of mine) {
          const one = await PDFDocument.create();
          const [pg] = await one.copyPages(src, [s.page - 1]);
          one.addPage(pg);
          if (opt.highlights) markPage(PDFLib, one, pg, s, j.scope);
          one.setTitle(`${s.num}${s.title ? ' - ' + s.title : ''}`); one.setProducer('Scope Plan Puller'); one.setCreator('Scope Plan Puller');
          const out = await one.save({ useObjectStreams: true });
          const path = `${folder}/${singleFileName(s, opt.singleStyle)}`;
          await emit(path, out); written.push({ path, bytes: out.length, scope: j.scope.name });
          done++; tick(`${j.scope.name}: ${s.num}`);
        }
      }
    }
    src = null;
  }

  for (const [j, c] of combos) {
    const entries = [];
    for (const s of j.sheets) {
      const pg = c.pages.get(s.num); if (!pg) continue;
      c.doc.addPage(pg);
      if (opt.highlights) markPage(PDFLib, c.doc, pg, s, j.scope);
      entries.push({ title: `${s.num}${s.title ? ' - ' + s.title : ''}`, label: s.num, pageRef: pg.ref });
    }
    if (opt.bookmarks) addBookmarksAndLabels(PDFLib, c.doc, entries);
    const name = combinedFileName(opt.combinedTemplate, j.scope, opt.project);
    c.doc.setTitle(name.replace(/\.pdf$/, '')); c.doc.setProducer('Scope Plan Puller'); c.doc.setCreator('Scope Plan Puller');
    tick(`${j.scope.name}: saving combined scope plan`);
    const out = await c.doc.save({ useObjectStreams: true });
    await emit(name, out); written.push({ path: name, bytes: out.length, scope: j.scope.name, combined: true, pages: entries.length });
    c.doc = null; c.pages.clear();
  }
  done = total; tick('Done');
  return written;
}

export function buildReportCsv(jobs, maybes = []) {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Scope', 'Vendor', 'Status', 'Sheet', 'Sheet title', 'Why', 'Marks on sheet', 'Source file', 'Page']];
  for (const j of jobs) for (const s of j.sheets) rows.push([j.scope.name, j.scope.vendor, s.manual ? 'Added by hand' : 'Pulled', s.num, s.title, (s.reasons || []).join('; '), (s.hits || []).length, s.fileName, s.page]);
  for (const m of maybes) rows.push([m.scope.name, m.scope.vendor, m.status, m.num, m.title, (m.reasons || []).join('; '), '', m.fileName, m.page]);
  return '\ufeff' + rows.map(r => r.map(q).join(',')).join('\r\n') + '\r\n';
}

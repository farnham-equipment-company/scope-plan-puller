// Scope Plan Puller: the screen. Reading and rules live in engine.js, file writing in output.js.
import * as pdfjs from '../vendor/pdf.min.mjs';
import * as PDFLib from '../vendor/pdf-lib.esm.min.js';
import { indexDocument, buildSheets, setSheetNumber, pullScope, compareSheets, exportIndex, titleCase } from './engine.js';
import { writeOutputs, buildReportCsv, safeName, combinedFileName } from './output.js';
import { DEFAULT_RULES, blankScope } from './rules.js';

const asset = p => new URL(`../vendor/${p}`, import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = asset('pdf.worker.min.mjs');
const PDF_ASSETS = { wasmUrl: asset('wasm/'), standardFontDataUrl: asset('standard_fonts/'), verbosity: 0 };

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage off: carry on */ } },
};

const S = {
  files: [], pages: [], sheets: [], problems: [], results: [], overrides: new Map(),
  sel: null, filter: 'all', order: 'set', query: '', duplicates: 'last',
  rules: store.get('spp.rules', null) || structuredClone(DEFAULT_RULES),
  settings: { combined: '{vendor} Scope Plans {project}', single: 'number', doCombined: true, doSingles: true, highlights: true, report: true, ...store.get('spp.settings', {}) },
};
window.SPP = S; // handy when checking things from the browser console

// ---------- opening drawings ----------

async function openPdf(file, worker) {
  // Read the file in slices as pdf.js asks for them, so a large set never sits in memory whole.
  const extra = worker ? { worker } : {};
  try {
    const transport = new pdfjs.PDFDataRangeTransport(file.size, null);
    transport.requestDataRange = (begin, end) => { file.slice(begin, end).arrayBuffer().then(b => transport.onDataRange(begin, new Uint8Array(b))); };
    const doc = await pdfjs.getDocument({ range: transport, length: file.size, rangeChunkSize: 1 << 21, disableAutoFetch: true, disableStream: true, ...PDF_ASSETS, ...extra }).promise;
    doc.sppMode = 'slices'; return doc;
  } catch (e) {
    if (e && e.name === 'PasswordException') throw e;
    const doc = await pdfjs.getDocument({ data: await file.arrayBuffer(), ...PDF_ASSETS, ...extra }).promise;
    doc.sppMode = 'whole file'; return doc;
  }
}

// Extra readers on the same file, each on its own processor core, to read a big set faster.
async function openHelpers(file, pageCount) {
  const asked = +new URLSearchParams(location.search).get('readers'); // ?readers=1 turns the extra readers off
  const want = asked ? Math.min(7, asked - 1) : Math.max(0, Math.min(3, (navigator.hardwareConcurrency || 2) - 2, Math.floor(pageCount / 6)));
  const helpers = [];
  for (let i = 0; i < want; i++) {
    try { const worker = new pdfjs.PDFWorker(); helpers.push({ worker, doc: await openPdf(file, worker) }); } catch (e) { break; }
  }
  return helpers;
}

function guessProject(name) {
  return name.replace(/\.pdf$/i, '').replace(/^[0-9a-f]{8}-/i, '').replace(/[_]+/g, ' ').replace(/\(\d+\)|\s\d+\s*$/g, ' ')
    .replace(/^.*?\bscope plans?\b/i, '').replace(/\b(bid set|drawings?|construction documents?|plans?|volume \d+|vol \d+|addendum \d+)\b/gi, ' ')
    .replace(/\s+/g, ' ').trim();
}

async function addFiles(fileList) {
  const picked = [...fileList].filter(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf')
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (!picked.length) return;
  show('loading');
  const total = picked.reduce((n, f) => n + f.size, 0);
  $('#loading-title').textContent = `Reading ${picked.length === 1 ? picked[0].name : picked.length + ' files'}`;
  $('#loading-files').innerHTML = '';
  const failed = [];
  let fi = 0;
  for (const file of picked) {
    fi++;
    const line = document.createElement('li'); line.textContent = `${file.name}: opening`; $('#loading-files').append(line);
    try {
      const doc = await openPdf(file);
      const index = S.files.length;
      let locked = false; try { locked = !!(await doc.getPermissions()); } catch (e) { /* not locked */ }
      S.files.push({ file, name: file.name, doc, locked });
      const helpers = await openHelpers(file, doc.numPages);
      const pages = await indexDocument(doc, file.name, index, pdfjs.Util, (p, n, rec) => {
        $('#loading-bar').style.width = `${Math.round(((fi - 1) + p / n) / picked.length * 100)}%`;
        $('#loading-status').textContent = `${file.name}: ${p} of ${n} sheets read${rec.num ? ', last was ' + rec.num : ''}`;
        line.textContent = `${file.name}: ${p} of ${n} sheets read`;
      }, helpers.map(x => x.doc));
      for (const x of helpers) { try { await x.doc.destroy(); x.worker.destroy(); } catch (e) { /* already gone */ } }
      S.files[index].readers = helpers.length + 1;
      S.pages.push(...pages);
      line.textContent = `${file.name}: ${pages.length} sheets read`;
    } catch (e) {
      failed.push(`${file.name}: ${e && e.name === 'PasswordException' ? 'needs a password to open' : (e && e.message) || 'could not be read'}`);
      line.textContent = failed[failed.length - 1];
    }
  }
  if (!$('#project').value && S.files.length) { $('#project').value = guessProject(S.files[0].name); }
  S.loadErrors = failed;
  if (!S.orderPicked) setOrder(S.files.length > 1 ? 'number' : 'set');
  rebuild();
  show(S.pages.length ? 'work' : 'empty');
  if (!S.pages.length && failed.length) alertLine(failed.join(' '));
}

function setOrder(o) { S.order = o; $$('#order button').forEach(x => x.setAttribute('aria-pressed', x.dataset.o === o ? 'true' : 'false')); }

function alertLine(msg) { const p = $('.drop-main p'); if (p) { p.textContent = msg; p.style.color = 'var(--redline-dark)'; } }

function show(which) {
  $('#empty').hidden = which !== 'empty'; $('#loading').hidden = which !== 'loading'; $('#work').hidden = which !== 'work';
  $('#save-btn').disabled = !S.sheets.length;
}

// ---------- rules ----------

function rebuild() {
  const b = buildSheets(S.pages, { duplicates: S.duplicates });
  S.sheets = b.sheets; S.problems = b.problems;
  runRules();
}

function runRules() {
  S.results = S.rules.scopes.filter(c => c.enabled).map(cfg => {
    try { return { cfg, ...pullScope(S.sheets, cfg) }; }
    catch (e) { return { cfg, result: new Map(), rooms: [], areas: [], marks: [], error: e.message }; }
  });
  if (S.sel && !S.sheets.includes(S.sel)) S.sel = S.sheets.find(s => s.num === S.sel.num) || null;
  renderAll();
}

const key = (cfg, sheet) => `${cfg.id}|${sheet.num}`;
function cellState(r, sheet) {
  const auto = r.result.get(sheet.num)?.level || null;
  const ov = S.overrides.get(key(r.cfg, sheet));
  const included = ov === undefined ? auto === 'pull' : ov;
  let cls = 'none';
  if (included) cls = auto === 'pull' ? 'pull' : 'pull manual';
  else if (auto === 'pull') cls = 'off';
  else if (auto === 'maybe') cls = 'maybe';
  return { auto, included, cls, manual: ov !== undefined };
}
function toggle(r, sheet) {
  const st = cellState(r, sheet); const want = !st.included; const k = key(r.cfg, sheet);
  if (want === (st.auto === 'pull')) S.overrides.delete(k); else S.overrides.set(k, want);
}

function orderedSheets() {
  const list = [...S.sheets];
  if (S.order === 'number') list.sort((a, b) => compareSheets(a.num, b.num)); else list.sort((a, b) => a.order - b.order);
  return list;
}
function needsLook(s) { return s.unread || !s.hasText || s.replaced > 0; }

// ---------- sheet list ----------

function renderAll() { renderNotices(); renderTable(); renderSide(); if (!$('#view-rules').hidden) renderRules(); }

function renderNotices() {
  const out = [];
  const dup = S.problems.filter(p => p.kind === 'duplicate').length;
  const noNum = S.problems.filter(p => p.kind === 'no-number').length;
  const noText = S.problems.filter(p => p.kind === 'no-text').length;
  if (dup) out.push(`<div class="notice">${dup} page${dup > 1 ? 's repeat' : ' repeats'} a sheet number that is already in the set. Keeping the ${S.duplicates === 'last' ? 'later copy (how addenda work)' : 'first copy'}. <button class="btn small quiet" data-act="dups" type="button">Keep the ${S.duplicates === 'last' ? 'first' : 'later'} copy instead</button></div>`);
  if (noNum) out.push(`<div class="notice">${noNum} page${noNum > 1 ? 's have' : ' has'} no sheet number this page could read. They are listed as PAGE-001 and so on. Open one and type its number. <button class="btn small quiet" data-act="look" type="button">Show them</button></div>`);
  if (noText) out.push(`<div class="notice">${noText} page${noText > 1 ? 's have' : ' has'} no real text (scanned or drawn as outlines), so ${noText > 1 ? 'they' : 'it'} cannot be searched. Add ${noText > 1 ? 'them' : 'it'} to a scope by hand if needed. <button class="btn small quiet" data-act="look" type="button">Show them</button></div>`);
  for (const f of S.files) if (f.locked) out.push(`<div class="notice">${h(f.name)} is locked with PDF security. It can be read and reviewed here, but pages cannot be saved out of it. Make an unlocked copy with Print to PDF and add that copy instead.</div>`);
  for (const e of S.loadErrors || []) out.push(`<div class="notice">${h(e)}</div>`);
  for (const r of S.results) if (r.error) out.push(`<div class="notice">The rules for ${h(r.cfg.name)} have a mistake: ${h(r.error)}</div>`);
  $('#notices').innerHTML = out.join('');
}

function renderTable() {
  const q = S.query.trim().toUpperCase();
  const rows = orderedSheets().filter(s => {
    const states = S.results.map(r => cellState(r, s));
    if (S.filter === 'pulled' && !states.some(x => x.included)) return false;
    if (S.filter === 'maybe' && !states.some(x => x.cls === 'maybe')) return false;
    if (S.filter === 'attention' && !needsLook(s)) return false;
    if (q && !(s.num.toUpperCase().includes(q) || (s.title || '').toUpperCase().includes(q) || (q.length >= 3 && s.text.includes(q)))) return false;
    return true;
  });
  const counts = S.results.map(r => S.sheets.filter(s => cellState(r, s).included).length);
  $('#index thead').innerHTML = `<tr><th>No.</th><th>Sheet title</th>${S.results.map((r, i) => `<th class="scope" title="${h(r.cfg.name)}${r.absent ? ': nothing in this set names it' : ''}"><span class="sw" style="background:${h(r.cfg.color)}"></span>${h(r.cfg.vendor || r.cfg.name)}<small>${r.absent ? 'not in set' : counts[i]}</small></th>`).join('')}<th></th></tr>`;
  let last = null;
  $('#index tbody').innerHTML = rows.map(s => {
    const grp = S.order === 'number' && last !== null && last !== s.disc; last = s.disc;
    const flags = [s.unread ? 'no sheet number' : '', !s.hasText ? 'no text' : '', s.replaced ? 'repeated' : ''].filter(Boolean).join(', ');
    return `<tr data-num="${h(s.num)}" class="${grp ? 'grp ' : ''}${S.sel === s ? 'sel' : ''}"><td class="num">${h(s.num)}</td><td class="ttl">${h(titleCase(s.title)) || '<small>no title read</small>'}</td>${S.results.map((r, i) => { const st = cellState(r, s); return `<td class="cell"><button type="button" class="dot ${st.cls}" style="--c:${h(r.cfg.color)}" data-scope="${i}" aria-label="${h(r.cfg.name)}: ${st.included ? 'pulled' : st.cls === 'maybe' ? 'maybe' : 'not pulled'}. Click to ${st.included ? 'remove' : 'add'}"></button></td>`; }).join('')}<td class="flag">${h(flags)}</td></tr>`;
  }).join('') || `<tr><td colspan="${S.results.length + 3}" style="padding:18px;color:var(--ink-2)">No sheets match. Clear the search box or pick "All".</td></tr>`;
  $('#counts').textContent = `${rows.length} of ${S.sheets.length} sheets`;
}

// ---------- side panel: preview and reasons ----------

let drawSeq = 0, drawTask = null, zoomTask = null;

function renderSide() {
  const side = $('#side'); const s = S.sel;
  if (!s) { side.innerHTML = `<div class="empty-side"><p><strong>${S.sheets.length} sheets read from ${S.files.length} file${S.files.length === 1 ? '' : 's'}.</strong></p><p>Pick a sheet to see it, with the reason it was pulled and the hits marked on it.</p></div>`; return; }
  const blocks = S.results.map((r, i) => {
    const st = cellState(r, s); const res = r.result.get(s.num);
    if (!res && !st.included) return '';
    const status = st.included ? (st.auto === 'pull' ? 'pulled' : 'added by hand') : (st.auto === 'pull' ? 'taken out by hand' : 'maybe');
    return `<section><h3><span class="sw" style="background:${h(r.cfg.color)}"></span>${h(r.cfg.name)} <span class="st">${status}</span></h3>
      ${res ? `<ul>${res.reasons.map(x => `<li>${h(x)}</li>`).join('')}</ul>` : ''}
      ${res && res.hits.length ? `<div class="chips">${res.hits.slice(0, 40).map((x, j) => `<button type="button" class="chip" data-zoom="${i}:${j}" title="Zoom to this hit">${h(x.label)}</button>`).join('')}${res.hits.length > 40 ? `<span class="status">and ${res.hits.length - 40} more</span>` : ''}</div>` : ''}
      <button type="button" class="btn small" data-toggle="${i}">${st.included ? 'Remove from' : 'Add to'} ${h(r.cfg.name)}</button></section>`;
  }).join('');
  const others = S.results.map((r, i) => (!r.result.get(s.num) && !cellState(r, s).included ? `<button type="button" class="btn small quiet" data-toggle="${i}">Add to ${h(r.cfg.name)}</button>` : '')).join(' ');
  side.innerHTML = `
    <div class="side-head"><h2>${h(s.num)}</h2><p>${h(titleCase(s.title)) || 'No title read'}</p>
      <p class="status">${h(s.fileName)}, page ${s.page}. Number read from: ${h(s.numFrom || 'not found')}.</p>
      <form class="fix" id="fix"><input name="num" value="${h(s.unread ? '' : s.num)}" placeholder="Sheet number" aria-label="Sheet number"><input name="title" value="${h(s.title)}" placeholder="Sheet title" aria-label="Sheet title"><button class="btn small" type="submit">Fix</button></form>
    </div>
    <div class="preview" id="preview"><canvas id="pv"></canvas><div class="busy" id="pv-busy">Drawing the sheet</div></div>
    <div class="zoom" id="zoom" hidden><canvas id="zm"></canvas><span class="cap" id="zm-cap"></span></div>
    <div class="why">${blocks || '<section><p>No scope pulled this sheet.</p></section>'}${others ? `<section>${others}</section>` : ''}</div>`;
  drawPreview(s);
}

async function drawPreview(s) {
  const seq = ++drawSeq;
  if (drawTask) { try { drawTask.cancel(); } catch (e) { /* done already */ } }
  try {
    const page = await S.files[s.file].doc.getPage(s.page);
    if (seq !== drawSeq) return;
    const wrap = $('#preview'); const canvas = $('#pv'); if (!wrap || !canvas) return;
    const base = page.getViewport({ scale: 1 });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const vp = page.getViewport({ scale: ((wrap.clientWidth || 560) / base.width) * dpr });
    canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
    drawTask = page.render({ canvasContext: canvas.getContext('2d'), canvas, viewport: vp });
    await drawTask.promise;
    if (seq !== drawSeq) return;
    $('#pv-busy')?.remove();
    // mark the hits
    S.results.forEach((r, i) => {
      const res = r.result.get(s.num); if (!res) return;
      res.hits.slice(0, 150).forEach((x, j) => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'mk'; b.title = `${r.cfg.name}: ${x.label}`; b.dataset.zoom = `${i}:${j}`;
        b.style.cssText = `--c:${r.cfg.color};left:${x.span.x0 / s.W * 100}%;top:${x.span.y0 / s.H * 100}%;width:${(x.span.x1 - x.span.x0) / s.W * 100}%;height:${(x.span.y1 - x.span.y0) / s.H * 100}%`;
        wrap.append(b);
      });
    });
  } catch (e) {
    if (e && e.name === 'RenderingCancelledException') return;
    const b = $('#pv-busy'); if (b && seq === drawSeq) b.textContent = 'This sheet could not be drawn here. It can still be pulled.';
  }
}

async function drawZoom(s, r, x) {
  if (zoomTask) { try { zoomTask.cancel(); } catch (e) { /* done */ } }
  const box = $('#zoom'); const canvas = $('#zm'); if (!box || !canvas) return;
  box.hidden = false; $('#zm-cap').textContent = `${r.cfg.name}: ${x.label}`;
  const page = await S.files[s.file].doc.getPage(s.page);
  const cssW = box.clientWidth || 560; const regionW = 560, regionH = 300;
  const z = cssW / regionW; const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cx = (x.span.x0 + x.span.x1) / 2, cy = (x.span.y0 + x.span.y1) / 2;
  const ox = Math.max(0, Math.min(s.W - regionW, cx - regionW / 2)), oy = Math.max(0, Math.min(s.H - regionH, cy - regionH / 2));
  const vp = page.getViewport({ scale: z * dpr, offsetX: -ox * z * dpr, offsetY: -oy * z * dpr });
  canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(regionH * z * dpr);
  const ctx = canvas.getContext('2d');
  try {
    zoomTask = page.render({ canvasContext: ctx, canvas, viewport: vp });
    await zoomTask.promise;
    ctx.save(); ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = r.cfg.color;
    const k = z * dpr; ctx.fillRect((x.span.x0 - ox - 3) * k, (x.span.y0 - oy - 3) * k, (x.span.x1 - x.span.x0 + 6) * k, (x.span.y1 - x.span.y0 + 6) * k);
    ctx.restore();
    box.scrollIntoView({ block: 'nearest' });
  } catch (e) { /* cancelled */ }
}

// ---------- rules editor ----------

const WHEN = [['always', 'always'], ['area', 'that area only'], ['room', 'shows the room'], ['view', 'has a view of the room'], ['direct', 'names the scope'], ['mark', 'carries a schedule mark']];
const lines = v => String(v || '').split('\n').map(x => x.trim()).filter(Boolean);

function renderRules() {
  const root = $('#rules-root');
  const open = new Set($$('details.scope[open]', root).map(d => d.dataset.i));
  root.innerHTML = `
    <h1>Rules</h1>
    <p>Each scope has its own rules. Plain words work as patterns. Use <code>|</code> for "or". Changes apply as soon as you leave a box and are remembered in this browser. To share rules with the team, use Export and send the file, or put it in the repo as the new default.</p>
    <div class="rule-actions">
      <button class="btn" type="button" data-rule="add">Add a scope</button>
      <button class="btn quiet" type="button" data-rule="export">Export rules</button>
      <button class="btn quiet" type="button" data-rule="import">Import rules</button>
      <button class="btn quiet" type="button" data-rule="reset">Back to the built-in rules</button>
      <input type="file" id="rules-file" accept="application/json,.json" hidden>
    </div>
    ${S.rules.scopes.map((c, i) => {
      const r = S.results.find(x => x.cfg === c);
      const n = r ? S.sheets.filter(s => cellState(r, s).included).length : 0;
      return `<details class="scope" data-i="${i}" style="--c:${h(c.color)}" ${open.has(String(i)) ? 'open' : ''}>
      <summary>${h(c.name)} <small>${c.enabled ? (S.sheets.length ? (r && r.absent ? 'not found in this set' : `${n} sheets pulled`) : 'on') : 'off'}${c.tested ? `, checked against ${h(c.tested)}` : ', not yet checked against a real job'}</small></summary>
      <div class="scope-body" data-i="${i}">
        <div class="row3 wide"><div><label>Scope name</label><input type="text" data-f="name" value="${h(c.name)}"></div><div><label>Vendor, for file names</label><input type="text" data-f="vendor" value="${h(c.vendor)}"></div><div><label>Colour</label><input type="color" data-f="color" value="${h(c.color)}" style="width:100%;height:30px;padding:0"></div></div>
        <div class="wide"><label><input type="checkbox" data-f="enabled" ${c.enabled ? 'checked' : ''}> Pull this scope</label></div>
        <div><label>Words and spec sections that name it</label><p class="hint">One per line. A sheet with enough of these is a direct hit.</p><textarea data-f="direct">${h((c.direct || []).join('\n'))}</textarea>
          <label style="margin-top:6px">Hits a sheet needs to count</label><input type="number" min="1" max="20" data-f="directMin" value="${c.directMin || 1}"></div>
        <div><label>Room names it lives in</label><p class="hint">Used to find the room number and to match view names.</p><input type="text" data-f="roomNames" value="${h(c.roomNames || '')}">
          <label style="margin-top:6px">Schedule title that states the room</label><p class="hint">Put ( ) around the room number part. Optional.</p><input type="text" data-f="roomsFrom" value="${h(c.roomsFrom || '')}">
          <label style="margin-top:6px">Schedule marks to follow, by description</label><input type="text" data-f="marks.desc" value="${h(c.marks?.desc || '')}">
          <label style="margin-top:6px">Take every mark from the schedule titled</label><input type="text" data-f="marks.wholeSchedule" value="${h(c.marks?.wholeSchedule || '')}"></div>
        <div class="wide"><label>Supporting sheets, by sheet title</label><p class="hint">Title pattern, when to take it, and an optional discipline pattern (for example ^A$ for architectural only).</p>
          <table class="support"><tbody>${(c.support || []).map((u, j) => `<tr data-j="${j}"><td><input type="text" data-s="title" value="${h(u.title)}" aria-label="Sheet title pattern"></td><td><select data-s="when" aria-label="When to take it">${WHEN.map(([v, t]) => `<option value="${v}" ${u.when === v ? 'selected' : ''}>${t}</option>`).join('')}</select></td><td><input type="text" data-s="disc" value="${h(u.disc || '')}" placeholder="any" aria-label="Discipline pattern"></td><td><button class="btn small quiet" type="button" data-rule="delrow" aria-label="Remove this line">x</button></td></tr>`).join('')}</tbody></table>
          <button class="btn small" type="button" data-rule="addrow">Add a line</button></div>
        <div><label>Items to follow through detail callouts</label><p class="hint">One per line. For things drawn in details, like window stools.</p><textarea data-f="chase">${h((c.chase || []).join('\n'))}</textarea></div>
        <div><label>Titles of the sheets those details are on</label><input type="text" data-f="chaseFrom" value="${h(c.chaseFrom || '')}" placeholder="DETAILS|WALL SECTIONS">
          <label style="margin-top:6px">Sheet titles never pulled for this scope</label><p class="hint">One per line.</p><textarea data-f="exclude" style="min-height:60px">${h((c.exclude || []).join('\n'))}</textarea></div>
        <div class="wide"><span class="err" data-err></span> <button class="btn small quiet" type="button" data-rule="delscope">Delete this scope</button></div>
      </div></details>`;
    }).join('')}`;
}

function checkPattern(p) { try { new RegExp(p); return null; } catch (e) { return `"${p}" is not a valid pattern: ${e.message}`; } }

function onRuleChange(el) {
  const body = el.closest('.scope-body'); if (!body) return;
  const c = S.rules.scopes[+body.dataset.i]; const err = $('[data-err]', body); err.textContent = '';
  const bad = [];
  if (el.dataset.f) {
    const f = el.dataset.f;
    if (f === 'enabled') c.enabled = el.checked;
    else if (f === 'directMin') c.directMin = Math.max(1, +el.value || 1);
    else if (['direct', 'chase', 'exclude'].includes(f)) { const v = lines(el.value); v.forEach(p => { const m = checkPattern(p); if (m) bad.push(m); }); if (!bad.length) c[f] = v; }
    else if (f.startsWith('marks.')) { const m = checkPattern(el.value); if (m) bad.push(m); else { c.marks = c.marks || {}; c.marks[f.slice(6)] = el.value.trim(); if (!c.marks.desc && !c.marks.wholeSchedule) delete c.marks; else if (!c.marks.desc) c.marks.desc = (c.direct || []).join('|'); } }
    else if (['roomNames', 'roomsFrom', 'chaseFrom'].includes(f)) { const m = checkPattern(el.value); if (m) bad.push(m); else c[f] = el.value.trim(); }
    else c[f] = el.value;
  } else if (el.dataset.s) {
    const row = c.support[+el.closest('tr').dataset.j]; const f = el.dataset.s;
    if (f === 'when') row.when = el.value;
    else { const m = el.value ? checkPattern(el.value) : null; if (m) bad.push(m); else if (f === 'disc') { if (el.value.trim()) row.disc = el.value.trim(); else delete row.disc; } else row.title = el.value.trim(); }
  }
  if (bad.length) { err.textContent = bad[0]; return; }
  c.tested = c.tested && sameAsDefault(c) ? c.tested : '';
  store.set('spp.rules', S.rules); runRules();
}
function sameAsDefault(c) { const d = DEFAULT_RULES.scopes.find(x => x.id === c.id); return !!d && JSON.stringify({ ...d, enabled: 0, color: 0 }) === JSON.stringify({ ...c, enabled: 0, color: 0 }); }

function download(name, blob) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

function onRuleAction(btn) {
  const act = btn.dataset.rule; const body = btn.closest('.scope-body'); const i = body ? +body.dataset.i : -1;
  if ((act === 'reset' || act === 'delscope') && !btn.dataset.sure) { // ask once more before throwing work away
    btn.dataset.sure = '1'; btn.dataset.label = btn.textContent;
    btn.textContent = act === 'reset' ? 'Click again to drop your rule changes' : 'Click again to delete';
    setTimeout(() => { if (btn.isConnected) { delete btn.dataset.sure; btn.textContent = btn.dataset.label; } }, 4000);
    return;
  }
  if (act === 'add') { S.rules.scopes.push(blankScope(S.rules.scopes.length + 1)); }
  else if (act === 'reset') { S.rules = structuredClone(DEFAULT_RULES); }
  else if (act === 'export') { download('scope-plan-puller-rules.json', new Blob([JSON.stringify(S.rules, null, 2)], { type: 'application/json' })); return; }
  else if (act === 'import') { $('#rules-file').click(); return; }
  else if (act === 'addrow') S.rules.scopes[i].support.push({ title: '', when: 'always' });
  else if (act === 'delrow') S.rules.scopes[i].support.splice(+btn.closest('tr').dataset.j, 1);
  else if (act === 'delscope') S.rules.scopes.splice(i, 1);
  S.rules.scopes.forEach(c => { c.support = c.support || []; });
  store.set('spp.rules', S.rules);
  runRules(); renderRules();
}

async function importRules(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!data || !Array.isArray(data.scopes)) throw new Error('no scopes in that file');
    for (const c of data.scopes) { if (!c.id || !c.name) throw new Error('a scope is missing its name'); c.support = c.support || []; c.direct = c.direct || []; for (const p of [...c.direct, ...(c.chase || []), ...c.support.map(u => u.title)]) { const m = checkPattern(p); if (m) throw new Error(m); } }
    S.rules = data; store.set('spp.rules', S.rules); runRules(); renderRules();
  } catch (e) { const p = $('#rules-root p'); p.textContent = `That rules file could not be used: ${e.message}`; p.style.color = 'var(--redline-dark)'; }
}

// ---------- saving ----------

function buildJobs() {
  const list = orderedSheets();
  const jobs = [], extras = [];
  for (const r of S.results) {
    const sheets = [];
    for (const s of list) {
      const st = cellState(r, s); const res = r.result.get(s.num);
      const row = { num: s.num, title: s.title, file: s.file, page: s.page, fileName: s.fileName, reasons: res ? res.reasons : [], hits: res ? res.hits.map(x => ({ pdf: x.span.pdf, label: x.label })) : [], manual: st.manual };
      if (st.included) { if (st.manual && !row.reasons.length) row.reasons = ['Added by hand']; sheets.push(row); }
      else if (st.auto) extras.push({ scope: r.cfg, status: st.auto === 'pull' ? 'Taken out by hand' : 'Maybe, not pulled', ...row });
    }
    if (sheets.length) jobs.push({ scope: r.cfg, sheets });
  }
  return { jobs, extras };
}

function openSave() {
  const { jobs } = buildJobs(); const project = $('#project').value.trim();
  $('#opt-combined').value = S.settings.combined; $('#opt-single').value = S.settings.single;
  $('#opt-do-combined').checked = S.settings.doCombined; $('#opt-do-singles').checked = S.settings.doSingles; $('#opt-highlights').checked = S.settings.highlights; $('#opt-report').checked = S.settings.report;
  $('#save-summary').innerHTML = jobs.length ? jobs.map(j => `<tr><td><span class="sw" style="display:inline-block;width:14px;height:14px;border:1px solid var(--ink);background:${h(j.scope.color)}"></span></td><td><strong>${h(j.scope.name)}</strong></td><td>${j.sheets.length} sheets</td><td>${h(combinedFileName($('#opt-combined').value, j.scope, project))}</td></tr>`).join('') : '<tr><td colspan="4">No sheets are pulled yet. Click a circle in the list to add a sheet to a scope.</td></tr>';
  $('#save-setup').hidden = false; $('#save-run').hidden = true; $('#save-files').innerHTML = ''; $('#save-status').textContent = ''; $('#save-status').style.color = '';
  $('#save-folder').hidden = !('showDirectoryPicker' in window); $('#save-folder').disabled = $('#save-zip').disabled = !jobs.length;
  if (!('showDirectoryPicker' in window)) $('#save-zip').classList.add('primary');
  $('#save-dialog').showModal();
}

function readOptions() {
  S.settings = { combined: $('#opt-combined').value.trim() || '{vendor} Scope Plans {project}', single: $('#opt-single').value, doCombined: $('#opt-do-combined').checked, doSingles: $('#opt-do-singles').checked, highlights: $('#opt-highlights').checked, report: $('#opt-report').checked };
  store.set('spp.settings', S.settings);
  return { project: $('#project').value.trim(), singleStyle: S.settings.single, combinedTemplate: S.settings.combined, highlights: S.settings.highlights, singles: S.settings.doSingles, combined: S.settings.doCombined, bookmarks: true };
}

async function writeToDir(dir, path, data) {
  const parts = path.split('/'); let d = dir;
  for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
  const fh = await d.getFileHandle(parts[parts.length - 1], { create: true });
  const w = await fh.createWritable(); await w.write(data); await w.close();
}

async function save(mode) {
  const { jobs, extras } = buildJobs(); if (!jobs.length) return;
  const options = readOptions();
  if (!options.singles && !options.combined) { $('#save-status').textContent = 'Tick at least one of: combined scope plan, one file per sheet.'; $('#save-run').hidden = false; return; }
  const base = safeName(`${options.project || 'Project'} Scope Plans`);
  let dir = null;
  if (mode === 'folder') {
    try { const root = await window.showDirectoryPicker({ mode: 'readwrite' }); dir = await root.getDirectoryHandle(base, { create: true }); }
    catch (e) { return; } // picker closed
  }
  $('#save-setup').hidden = true; $('#save-run').hidden = false; $('#save-folder').disabled = $('#save-zip').disabled = true;
  const bar = $('#save-bar'), status = $('#save-status'), filesUl = $('#save-files'); filesUl.innerHTML = ''; bar.style.width = '0'; status.style.color = ''; status.textContent = 'Starting';
  const note = t => { const li = document.createElement('li'); li.textContent = t; filesUl.append(li); };
  const getBytes = f => S.files[f].file.arrayBuffer();
  const fileNames = S.files.map(f => f.name);
  const reportFor = js => buildReportCsv(js, extras.filter(x => js.some(j => j.scope === x.scope)));
  const indexJson = () => JSON.stringify(exportIndex(S.sheets, S.results.map(r => ({ name: r.cfg.name, result: r.result }))));
  try {
    if (dir) {
      const written = await writeOutputs({ PDFLib, getBytes, fileNames, jobs, options, emit: (p, b) => writeToDir(dir, p, b), onProgress: (m, d, t) => { bar.style.width = `${Math.round(d / t * 100)}%`; status.textContent = m; } });
      if (S.settings.report) { await writeToDir(dir, 'Pull report.csv', reportFor(jobs)); await writeToDir(dir, 'Sheet index.json', indexJson()); }
      written.filter(w => w.combined).forEach(w => note(`${w.path}: ${w.pages} sheets, ${(w.bytes / 1e6).toFixed(1)} MB`));
      note(`${written.filter(w => !w.combined).length} single sheet files`);
      status.textContent = `Saved to the folder "${base}".`;
    } else {
      let n = 0;
      for (const job of jobs) {
        n++; const zip = new window.JSZip();
        const written = await writeOutputs({ PDFLib, getBytes, fileNames, jobs: [job], options, emit: (p, b) => { zip.file(p, b, { compression: 'STORE' }); }, onProgress: (m, d, t) => { bar.style.width = `${Math.round(((n - 1) + d / t) / jobs.length * 100)}%`; status.textContent = m; } });
        if (S.settings.report) { zip.file('Pull report.csv', reportFor([job])); if (n === 1) zip.file('Sheet index.json', indexJson()); }
        status.textContent = `${job.scope.name}: packing the zip file`;
        const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE', streamFiles: true });
        const zname = `${safeName(combinedFileName(options.combinedTemplate, job.scope, options.project).replace(/\.pdf$/, ''))}.zip`;
        download(zname, blob);
        note(`${zname}: ${written.length} files, ${(blob.size / 1e6).toFixed(1)} MB`);
      }
      bar.style.width = '100%'; status.textContent = 'Done. The zip files are in your Downloads folder.';
    }
  } catch (e) {
    status.textContent = `Stopped: ${e.message}`; status.style.color = 'var(--redline-dark)';
  }
  $('#save-folder').disabled = $('#save-zip').disabled = false;
}

// ---------- wiring ----------

function init() {
  const input = $('#file-input'); const drop = $('#dropsheet');
  const choose = () => input.click();
  drop.addEventListener('click', choose);
  drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } });
  $('#add-btn').addEventListener('click', choose);
  input.addEventListener('change', () => { addFiles(input.files); input.value = ''; });
  ['dragenter', 'dragover'].forEach(t => document.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => document.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
  document.addEventListener('drop', e => { if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files); });

  $$('.views button').forEach(b => b.addEventListener('click', () => {
    $$('.views button').forEach(x => x.setAttribute('aria-selected', x === b ? 'true' : 'false'));
    ['sheets', 'rules', 'help'].forEach(v => { $(`#view-${v}`).hidden = v !== b.dataset.view; });
    if (b.dataset.view === 'rules') renderRules();
  }));

  $('#search').addEventListener('input', e => { S.query = e.target.value; renderTable(); });
  $('#filter').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S.filter = b.dataset.f; $$('#filter button').forEach(x => x.setAttribute('aria-pressed', x === b ? 'true' : 'false')); renderTable(); });
  $('#order').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S.orderPicked = true; setOrder(b.dataset.o); renderTable(); });
  $('#notices').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.act === 'dups') { S.duplicates = S.duplicates === 'last' ? 'first' : 'last'; rebuild(); }
    if (b.dataset.act === 'look') { S.filter = 'attention'; $$('#filter button').forEach(x => x.setAttribute('aria-pressed', x.dataset.f === 'attention' ? 'true' : 'false')); renderTable(); }
  });
  $('#index tbody').addEventListener('click', e => {
    const tr = e.target.closest('tr[data-num]'); if (!tr) return;
    const sheet = S.sheets.find(s => s.num === tr.dataset.num); if (!sheet) return;
    const dot = e.target.closest('.dot');
    if (dot) { toggle(S.results[+dot.dataset.scope], sheet); renderTable(); if (S.sel === sheet) renderSide(); return; }
    S.sel = sheet; renderTable(); renderSide();
  });
  $('#side').addEventListener('click', e => {
    const t = e.target.closest('[data-toggle]'); const z = e.target.closest('[data-zoom]');
    if (t && S.sel) { toggle(S.results[+t.dataset.toggle], S.sel); renderTable(); renderSide(); }
    else if (z && S.sel) { const [i, j] = z.dataset.zoom.split(':').map(Number); const r = S.results[i]; const x = r.result.get(S.sel.num)?.hits[j]; if (x) drawZoom(S.sel, r, x); }
  });
  $('#side').addEventListener('submit', e => {
    if (e.target.id !== 'fix') return; e.preventDefault();
    const num = e.target.num.value.trim(); if (!num || !S.sel) return;
    setSheetNumber(S.sel, num, e.target.title.value); const keep = S.sel; rebuild(); S.sel = S.sheets.includes(keep) ? keep : null; renderAll();
  });

  $('#rules-root').addEventListener('change', e => { if (e.target.id === 'rules-file') { if (e.target.files[0]) importRules(e.target.files[0]); return; } onRuleChange(e.target); });
  $('#rules-root').addEventListener('click', e => { const b = e.target.closest('[data-rule]'); if (b) onRuleAction(b); });

  $('#save-btn').addEventListener('click', openSave);
  $('#save-close').addEventListener('click', () => $('#save-dialog').close());
  $('#save-folder').addEventListener('click', () => save('folder'));
  $('#save-zip').addEventListener('click', () => save('zip'));
  $('#opt-combined').addEventListener('input', () => { if (!$('#save-setup').hidden) { const { jobs } = buildJobs(); $$('#save-summary tr').forEach((tr, i) => { if (jobs[i] && tr.cells[3]) tr.cells[3].textContent = combinedFileName($('#opt-combined').value, jobs[i].scope, $('#project').value.trim()); }); } });
  show('empty');
}
init();

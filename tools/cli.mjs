#!/usr/bin/env node
// Run the Scope Plan Puller without a browser. Same engine and rules as the site.
// This is the door for other programs (a scheduled job, or a local AI that wants the sheet index).
//
//   node tools/cli.mjs --out "C:\Jobs\Norwalk" --project "Norwalk PK-8 School" set.pdf addendum1.pdf
//
// Options: --rules rules.json   use exported rules instead of the built-in ones
//          --index-only         write only "Sheet index.json" and "Pull report.csv", no PDFs
//          --no-highlights      leave the hit marks off
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as PDFLib from '../vendor/pdf-lib.esm.min.js';
import { indexSet, pullScope, compareSheets, exportIndex } from '../js/engine.js';
import { writeOutputs, buildReportCsv } from '../js/output.js';
import { DEFAULT_RULES } from '../js/rules.js';

// pdf.js expects two browser drawing classes to exist. Reading text never uses them, so empty stand-ins are enough.
globalThis.DOMMatrix ??= class DOMMatrix { constructor(m) { [this.a, this.b, this.c, this.d, this.e, this.f] = Array.isArray(m) ? m : [1, 0, 0, 1, 0, 0]; } multiplySelf() { return this; } preMultiplySelf() { return this; } translateSelf() { return this; } scaleSelf() { return this; } invertSelf() { return this; } translate() { return this; } scale() { return this; } };
globalThis.Path2D ??= class Path2D { addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} closePath() {} rect() {} };
const warn = console.log; console.log = (...a) => { if (!String(a[0]).startsWith('Warning: Cannot')) warn(...a); };
const pdfjs = await import('../vendor/pdf.min.mjs');
console.log = warn;

const here = path.dirname(fileURLToPath(import.meta.url));
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(here, '../vendor/pdf.worker.min.mjs')).href;

const args = process.argv.slice(2); const opt = { out: 'scope-plans', project: '', files: [] };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--out') opt.out = args[++i]; else if (a === '--project') opt.project = args[++i]; else if (a === '--rules') opt.rules = args[++i];
  else if (a === '--index-only') opt.indexOnly = true; else if (a === '--no-highlights') opt.noHighlights = true; else opt.files.push(a);
}
if (!opt.files.length) { console.error('Give at least one PDF. See the top of this file for usage.'); process.exit(1); }
const rules = opt.rules ? JSON.parse(fs.readFileSync(opt.rules, 'utf8')) : DEFAULT_RULES;

const sources = [];
for (const f of opt.files) sources.push({ name: path.basename(f), doc: await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(f)), verbosity: 0 }).promise });
const { sheets, problems } = await indexSet(sources, pdfjs.Util, { duplicates: 'last' });
if (sources.length > 1) sheets.sort((a, b) => compareSheets(a.num, b.num));

const results = [], jobs = [];
for (const cfg of rules.scopes.filter(c => c.enabled)) {
  const r = pullScope(sheets, cfg); results.push({ name: cfg.name, ...r });
  const list = sheets.filter(s => r.result.get(s.num)?.level === 'pull').map(s => ({ num: s.num, title: s.title, file: s.file, page: s.page, fileName: s.fileName, reasons: r.result.get(s.num).reasons, hits: r.result.get(s.num).hits.map(h => ({ pdf: h.span.pdf, label: h.label })) }));
  if (list.length) jobs.push({ scope: cfg, sheets: list });
}
fs.mkdirSync(opt.out, { recursive: true });
const put = (p, data) => { const full = path.join(opt.out, p); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, data); };
if (!opt.indexOnly) await writeOutputs({ PDFLib, fileNames: sources.map(s => s.name), jobs, options: { project: opt.project, highlights: !opt.noHighlights }, getBytes: async f => fs.readFileSync(opt.files[f]), emit: async (p, b) => put(p, b) });
put('Pull report.csv', buildReportCsv(jobs));
put('Sheet index.json', JSON.stringify(exportIndex(sheets, results)));
console.log(JSON.stringify({ sheets: sheets.length, unread: problems.filter(p => p.kind !== 'duplicate').length, scopes: Object.fromEntries(jobs.map(j => [j.scope.name, j.sheets.map(s => s.num)])), out: path.resolve(opt.out) }, null, 1));
process.exit(0);

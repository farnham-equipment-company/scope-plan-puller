# Scope Plan Puller

Pulls scope plans out of a bid drawing set. Drop the drawings on the page, and it finds the sheets that belong to each scope (bleachers, athletic equipment, scoreboards, casework), names each sheet by its sheet number, and builds a combined scope plan per vendor.

The drawings never leave the computer. The page reads the PDF inside the browser. Nothing is uploaded, and nothing is stored in this repo except the page itself and the rules.

## Put it on GitHub Pages

1. Create a new repository and upload everything in this folder (keep the folders as they are).
2. In the repository go to **Settings > Pages**.
3. Under **Build and deployment**, set **Source** to "Deploy from a branch", pick the `main` branch and the `/ (root)` folder, and save.
4. After a minute the site is at `https://YOUR-NAME.github.io/REPO-NAME/`.

The page has to be opened from a web address like that. Double-clicking `index.html` on your PC will not work, because browsers block the PDF reader from loading off the hard drive. To try it on your own PC first, open a terminal in this folder, run `python -m http.server 8000`, and go to `http://localhost:8000`.

Use Edge or Chrome. They can save straight into a folder you pick. Other browsers get zip files instead.

## Using it

1. **Add drawings.** One big PDF, several volumes, or a folder of single sheets. Addenda can go in at the same time: when a sheet number shows up twice, the later copy is kept.
2. **Check the list.** Every sheet is listed with a circle under each scope.
   - Filled circle: pulled.
   - Hatched circle: maybe. The sheet mentions the scope but no rule matched.
   - Click any circle to add or remove that sheet.
   - Click a sheet to see it, with the reason it was pulled and every hit marked. Click a hit to zoom in on it.
3. **Save scope plans.** You get, per vendor: one combined PDF with bookmarks, a folder of single sheet PDFs named by sheet number, and a pull report that lists the reason for every sheet.

## How it decides

There is no AI in this. CAD drawings hold their text as real text with a position on the sheet. The page reads that text and follows fixed rules, so the same set gives the same answer every time.

1. Reads the sheet number and title from each title block.
2. Looks for words and spec sections that name a scope (BLEACHER, 12 66 13, BASKETBALL, SCOREBOARD, SOLID SURFACING).
3. Finds the room the scope lives in and the unit or area that holds that room.
4. Adds the supporting sheets listed for that scope (floor plan, sections, power plan), only where they show that room or area.
5. Follows detail callouts. For a solid surface sill it finds the detail that draws it, every sheet that points to that detail, the storefront types beside those callouts, and every sheet that shows those types.

## Changing the rules

- **On the page:** the Rules tab edits every scope. Changes are remembered in that browser only. Export gives you a file to share.
- **For everyone:** edit `js/rules.js` in the repo. That file is the built-in default each person starts with.

## Files

| File | What it is |
|---|---|
| `index.html`, `css/app.css`, `js/app.js` | The page |
| `js/engine.js` | Reads sheets and applies the rules. No screen code, so it also runs outside the browser |
| `js/rules.js` | The rules for each scope |
| `js/output.js` | Writes the PDFs and the report |
| `tools/cli.mjs` | Runs the same engine from the command line (needs Node 20 or newer) |
| `vendor/` | pdf.js, pdf-lib and JSZip, the open source libraries that read and write PDFs. Kept in the repo so the site does not depend on anyone else's servers |

## Running it without the browser

```
node tools/cli.mjs --out "C:\Jobs\Norwalk" --project "Norwalk PK-8 School" set.pdf
```

This writes the same files as the page, plus `Sheet index.json`: every sheet's number, title, rooms, views, callouts, full text, and which scopes pulled it and why. That file is what another program, such as a local AI, would read. Add `--index-only` to skip the PDFs.

## What it was checked against

Four hand-pulled scope plans from Norwalk PK-8 (Garmann/Miller, Dec 2026): 125 pages, 88 different sheets.

| Scope | Hand pull | This tool | Same |
|---|---|---|---|
| Bleachers | 14 | 13 | 12 |
| Athletic equipment | 27 | 27 | 27 |
| Scoreboards | 9 | 10 | 9 |
| Casework | 74 | 73 | 73 |

Not yet checked: a complete drawing set (so the number of wrong pulls on a full set is unknown), any other architect's title block, and the auditorium seating rules, which are a starting point only and are switched off.

## Known limits

- **Scanned sheets** have no real text and cannot be searched. They are flagged. Type the sheet number and add them by hand.
- **Locked PDFs** (security turned on) can be read but pages cannot be copied out. Make an unlocked copy with Print to PDF.
- **Very large single files.** Reading works in slices, but saving needs the whole source file in memory. If a set of many hundred MB fails to save, split it into volumes.
- **Other architects.** Sheet titles and title blocks vary. Expect to adjust the rules the first time you see a new firm's set.

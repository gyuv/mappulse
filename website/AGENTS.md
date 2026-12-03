# AGENTS.md: MapPulse product page

One file, `website/index.html`, with inline CSS and scripts, no libraries and no build step. It is an adaptation of the
[8B IT support website template](https://github.com/8bsite/it-support-website-template) (MIT, kept in `TEMPLATE-LICENSE`);
the template's own notes still apply wherever this file is silent. `CREDITS.md` lists what is borrowed and cites where
every number on the page came from.

The page describes a real desktop app in this repository. **Nothing on it may be invented.** No metric, count, price,
client, screenshot or promise that is not readable out of the app, its databases, or this repo. If a fact is missing,
the section loses the line, not the argument.

## Files

- `website/index.html` — the page. GitHub Pages publishes this folder only (`.github/workflows/deploy.yml`, `path: website`).
- `assets/screen-*.jpg` — the four app screenshots, **outside** `website/` on purpose: the site references them through
  `https://raw.githubusercontent.com/gyuv/mappulse/main/assets/...` so one copy serves both the
  README and the site. Move them and the page goes grey.
- `website/icon.png` — the favicon, referenced as `./icon.png`.

## Keep

The template's contract, unchanged: every `id`, `data-8b-section`, `data-8b-motion`, `data-8b-part`, `data-8b-items`
and `data-8b-fixed`; `motion-gate`, `motion-kit` and `motion`; the header comment and `<meta name="generator">`; the
"Design: 8B" footer link (`data-8b-credit`).

Selectors the four live scripts use — rename in both the markup and the script:

- `section-script:nav` — `.nav__menu` `.nav__overlay` `.nav__close`
- `section-script:plans` — `#plans-radius` `#plans-lat` `#plans-keywords` `.plans-count` `.plans-lat-out`
  `.plans-keywords` `.plans-cell` `.plans-searches` `.plans-sum`
- `section-script:team` — `#team [data-asset]` (`mac-arm64` `mac-x64` `win` `linux`) `.person-size`
- `section-script:contact` — `#contact .ct-panel .ct-code` `.m-icon-btn` `pre` `.ct-status`

The estimator in `section-script:plans` is a transcription of `app/src/main/scraper/grid.ts`. If the app's tile maths
changes, change both, then re-check it against finished jobs (`~/.mappulse/jobs.db`: `zoom`, `radius`, `lat` per
job, and the tile count the job recorded). Known-good pairs: 2.5 km at 25.2048 N → 36 tiles; 12 km at 26.304 N → 812;
10 km at 25.2 N → 569. The 2–10 leads-per-search range and the `searches = tiles × keywords` product come from the cost
plate in `app/src/renderer/components/scrape-config-panel.tsx`; the app's estimate is what the page quotes, not a nicer one.

`--color-1` is `#FAF8F3` (warm ivory canvas), `--color-2` is `#08090B` (obsidian ink and dark bands), `--color-3` is `#F1EEE6` (warm alabaster cards/alternating bands), and `--color-5` is `#CDF22B` (acid-lime accent for orbiting button dots, dark-band marks, and pill badges behind `#08090B` plus glyphs on light surfaces so contrast remains high).
`--font-2` is the mono stack used for filenames, commands and counts.

With reduced motion, and with JavaScript off, the page must read in full. It does: the gate leaves `data-8b-live` unset,
every section shows its finished layout, and the static text in the estimator and download rows is already correct.

## Changed from the template

- `#plans` is a **scan-cost estimator**, not a price calculator: radius, latitude and keyword count in, tile size, search
  count and lead range out. There is no currency anywhere on the page and there never will be — the app is free.
- `#team` is the **download table** (five rows, `data-8b-fixed="5"` retained): four artifacts plus the repository. Names
  and sizes refresh from the releases API; the HTML holds the real v2.3.0 values so nothing depends on the call.
- `#contact` is the **unsigned-build panel**: the macOS and Linux commands and the Windows SmartScreen steps, each copied
  from `README.md`. The audit form, its fields and `.ct-pair` are gone; the ring and hand behind the heading stayed.
- `#offices` is **four screenshots** in a 3-column grid (the last cell spans two) instead of five stock photographs.
- `#watch` (new, after `#line`) is the scan recording: `assets/scan-tiles.gif` from raw.githubusercontent, a link to
  `scan-tiles.mp4`, and four counts from that run (52 searches, 5,200 results, 224 places, 106 s — README's table).
- `#spec` (new, after `#security`) is the four strategy presets from `app/src/main/scraper/strategy.ts` and the 42 CSV
  columns from `CSV_HEADERS` in `app/src/main/scraper/entry.ts`, grouped. Cell widths use `planBaseTiles`'s
  `gridZoom = max(zoom + 1, 16)` and `cellSizeKmForZoom`'s 0.2 km floor at 25°N. Change a preset or a column there,
  change it here.
- `#inventory`, `#line`, `#security`, `#cases`, `#faq` and `#footer` hold the app's real pipeline, its blocking behaviour
  and three jobs actually run on the developer's machine.
- Pruned as genuinely unused: 92 of 93 font subsets (English page), `scene:team` and its script, the portrait frames,
  the `.m-btn-2`, `.m-card-2` and `.m-field` atoms, and every `data-8b-placeholder`.

## Ask the owner for

The template asked for a founding year, prices, staff, client names and an address. None apply. What would still need a
human decision:

- Code signing. The page explains, in the owner's own words, that the builds are unsigned because nobody pays for an
  Apple certificate; the day that changes, `#contact` and the download rows' warnings change with it.
- A license. The repository has none, so the page says "free" and "source on GitHub" and never says "open source" or "MIT".
- Artifact names. `electron-builder.yml` produces `MapPulse-*`. The
  download rows read whatever the release actually contains, so this only matters for the README's hand-written commands.

## Known limits

- The screenshots 404 until `assets/screen-*.jpg` are pushed to `main`, and the page is checked over `http(s)`; opening
  `website/index.html` from disk shows grey frames and no live release sizes.
- The releases call is unauthenticated: 60 requests per hour per visitor IP. Failure is silent and leaves the static
  v2.3.0 text standing.
- The estimator assumes the Standard strategy's zoom (grid zoom 16). Quick, Detailed and Deep shift the tile size, and a
  saturated centre tile re-plans one zoom finer — the note under the sliders says the range is the app's estimate and that
  resplitting adds searches.
- The nav hide-on-scroll and hover effects keep running with reduced motion (template behaviour).

## Check

375 and 1440 px, reduced motion on, JavaScript off, console clean, no horizontal overflow beyond a clipping ancestor,
and no `data-8b-placeholder`, "Quiet Systems" or currency symbol left in the file.

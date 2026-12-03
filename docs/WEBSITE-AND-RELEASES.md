# Website and releases

Back to the [README](../README.md).

## 🌐 Website

**[gyuv.github.io/mappulse](https://gyuv.github.io/mappulse/)** — the download page, published from `website/` to GitHub Pages by `.github/workflows/deploy.yml` on every push to `main` that touches it.

The page is one file, `website/index.html`, with inline CSS and scripts and no build step or library — a port of the [8B "IT support" template](https://github.com/8bsite/it-support-website-template) (MIT, `website/TEMPLATE-LICENSE`), recoloured to the app's blue and rewritten around this product. `website/AGENTS.md` records what may and may not be changed; `website/CREDITS.md` lists the font and image licences and where every number on the page came from.

Two parts of it are live rather than written down:

- The download rows ask the GitHub releases API for the current artifacts, so publishing a release updates the filenames and sizes without a deploy.
- The cost estimator is `app/src/main/scraper/grid.ts` transcribed into the page, so the tile count it prints is the count the app would plan. 2.5 km at 25.2°N gives 36 tiles, 12 km at 26.3°N gives 812 — the same numbers as the finished jobs in the table above.

Preview it with `python3 -m http.server` in `website/` and open `http://localhost:8000`. The four screenshots are fetched from `raw.githubusercontent.com` on `main`, so they only appear once `assets/screen-*.jpg` are pushed; locally they render as empty frames.

---

## 📦 Releases

Binaries are published as [GitHub Releases](https://github.com/gyuv/mappulse/releases).

Current builds are named:

| Platform | Asset |
|----------|-------|
| **Windows x64** | `MapPulse-Setup-<version>.exe` |
| **macOS Apple Silicon** | `MapPulse-<version>-arm64.dmg` |
| **macOS Intel** | `MapPulse-<version>-x64.dmg` |
| **Linux x64** | `MapPulse-<version>.AppImage` |

Jobs and databases live in `~/.mappulse/` (or `MAPPULSE_DATA_DIR` / `GMAPS_DATA_DIR`).

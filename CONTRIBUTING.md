# 🤝 Contributing to Google Maps Leads Scraper

Thanks for wanting to contribute! This project helps people extract structured business leads from Google Maps entirely locally — no APIs, no AI, no payments. Your contributions help keep it free and accessible.

---

## 💡 Quick ways to contribute

### ✅ Report a bug
- Open a [new issue](https://github.com/userisaziz/google-maps-leads-scraper/issues) with "Bug:" prefix
- Include: Google Maps keyword, radius, strategy, OS, Chrome version, and step-by-step reproduction
- Attach scan.db or jobs.db if possible (strip sensitive data first)

### ✅ Suggest a feature
- Open a [new issue](https://github.com/userisaziz/google-maps-leads-scraper/issues) with "Feature:" prefix
- Describe: the problem, why it matters, how it would work
- Mention if it's related to the "no AI, no API" philosophy

### ✅ Improve documentation
- Fix typos, clarify steps, add missing tables
- Add screenshots for unclear sections
- Translate to another language (note in the PR)

### ✅ Submit a pull request
1. Fork the repo
2. Create a branch: `git checkout -b feature/amazing-feature`
3. Make your changes
4. Run `npm run lint` and `npm run format:check` — fix any issues
5. Commit: `git commit -m 'feat: add amazing feature'`
6. Push: `git push origin feature/amazing-feature`
7. Open a PR against `main` — fill the template

---

## 🛠️ Development Setup

```bash
# 1. Clone your fork
git clone https://github.com/your-username/google-maps-leads-scraper.git
cd google-maps-leads-scraper

# 2. Install dependencies
cd app
npm ci

# 3. Run development mode
npm run dev

# 4. Scraping uses your installed Google Chrome if present
#    (recommended); otherwise install from Settings → Browser

# 5. Run tests
npm test              # all tests
npm run typecheck     # renderer, main and preload
npm run lint          # ESLint
npm run format:check  # Prettier
```

### Adding a new strategy
1. Edit `app/src/main/scraper/strategy.ts` — add preset config
2. Update `app/src/renderer/components/scrape-config-panel.tsx` — add UI
3. Update `website/index.html` — transcribe the estimator
4. Add docs in `README.md` and `docs/PLUGINS_PLAN.md`

### Adding a new plugin
1. Create plugin in `app/src/main/plugins/` following existing patterns
2. Register in `electron-builder.yml` if needed
3. Add docs in `docs/PLUGINS_PLAN.md`
4. Update Settings → Plugins UI

---

## 📋 Pull Request Checklist

- [ ] **Lint & format**: `npm run lint && npm run format:check`
- [ ] **Typecheck**: `npm run typecheck`
- [ ] **Tests pass**: `npm test`
- [ ] **CHANGELOG**: Add entry to `CHANGELOG.md` (or first line of commit message)
- [ ] **Documentation**: Update README if UI/API changes
- [ ] **Semantic commit**: Use `feat`, `fix`, `docs`, `style`, `refactor`, `test`, `chore`
- [ ] **One feature per PR**: Keep changes focused and reviewable
- [ ] **No AI/API dependencies**: This project stays 100% local — no new API keys, services, or paid dependencies

---

## 🐛 Bug Report Template

<details>
<summary>Bug report template</summary>

**Google Maps search:**
- Keyword: `...`
- Radius: `...` km
- Strategy: `Quick` / `Standard` / `Detailed` / `Deep`
- Location (lat, lon): `...`

**Environment:**
- OS: `...` (e.g., macOS 14, Windows 11, Ubuntu 22.04)
- Chrome version: `...` (or: using built-in browser)
- Electron app version: `...` (check `About` menu)

**What happened:**
- Description of the issue

**What you expected:**
- What should have happened

**Additional context:**
- Screenshots, scan.db excerpts, error logs, etc.

</details>

---

## 💭 Feature Request Template

<details>
<summary>Feature request template</summary>

**Problem being solved:**
- Description of the pain point

**Proposed solution:**
- How would you like this to work?

**Why this matters:**
- Impact on users / why it's needed

**Optional: sketched approach**
- Any ideas on implementation

</details>

---

## 🌟 Spread the word

If you benefit from this project, consider:

1. **Star the repo** — Helps others discover it
2. **Tweet about it** — "100% local Google Maps lead scraper, no APIs, no AI, no monthly fees 🧵👇"
3. **Share on Reddit** — r/webscraping, r/selfhosted, r/Entrepreneur
4. **Write a blog post** — "How I built a local lead extraction tool"
5. **Sponsor on GitHub** — `github.com/sponsors/userisaziz`

---

<div align="center">

<small>Questions? Open an issue or say hello on [Twitter](https://x.com/intent/user?screen_name=userisaziz).</small>

</div>
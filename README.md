# Stow

**Stow** is a free, open-source (MIT-licensed), mobile-first Progressive Web App (PWA) for meal planning, pantry tracking, receipt spend tracking, and smart grocery shopping—inspired by Whipp.

---

## Core Features (v0.1)

- **Portable Community Store Templates (`/stores/`):** Stores are versioned JSON files validated with JSON Schema + Zod (inaugural seed: **Woodman's Food Market — Altoona, WI**). Import, customize aisles/prices inline, and export PR-ready JSON.
- **Minimum-Purchase Pricing Engine:** Calculates real out-of-pocket register totals based on minimum purchasable store packages, pools identical ingredients across weekly meals before rounding, and displays both **Estimated Checkout Cost** and **Per-Serving Amortized Cost**.
- **Three-Tier Pantry Tracking:** `In Stock` (`$0.00` & excluded), `Running Low` (warning badge + 1-tap *Add to List*), and `Out of Stock` (priced at 1 minimum package). Unlisted recipe ingredients show an explicit `+ N unpriced` badge with inline quick-pricing.
- **Pluggable AI Workflows (Gemini BYOK + Mock Mode):**
  1. Spice Cupboard & Pantry Photo Scanner
  2. Receipt Scanner (updates catalog prices, logs spend history, and **learns receipt aliases** automatically)
  3. Photo-to-Recipe Importer (handwritten cards & front/back meal-kit cards)
  4. URL (Schema.org JSON-LD) & Social Text Recipe Importer
- **Household Profiles & In-Store Mode:** Lightweight member switcher for per-person ratings/notes, walking-path aisle sorting, thumb-friendly checkoffs, offline `localStorage` + Service Worker cache, and History dashboard.

---

## 1-Command Docker Quickstart

```bash
cp .env.example .env
# Optional: set GEMINI_API_KEY in .env (leave blank to run deterministic Mock AI Mode)
docker compose up -d --build
```

Open `http://localhost:3000`. All SQLite data (`stow.db`) and uploaded photos live inside the persistent `/data` volume.

### Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `DATA_DIR` | `./data` (`/data` in Docker) | Directory for SQLite DB and uploads |
| `SEED_DEMO_DATA` | `true` | Set `false` to start without demo recipes/profiles (or use **Clear Demo Data** in Settings) |
| `GEMINI_API_KEY` | *(empty)* | Optional Google Gemini API key; if omitted, Mock AI Mode is active |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model used for multimodal workflows |

---

## Local Development

```bash
npm install
npm run dev
```

### Tests & Build

```bash
npm test
npm run build
```

---

## Contributing Stores & Roadmap

- Want to add your local grocery store? See [CONTRIBUTING.md](./CONTRIBUTING.md).
- Curious about v0.2+ (Hy-Vee split shopping, Pocket ID OIDC, real-time co-shopping, OpenAI/Ollama adapters)? See [ROADMAP.md](./ROADMAP.md).

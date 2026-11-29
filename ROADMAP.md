# Stow Roadmap (v0.2+)

Stow is a free, open-source (MIT-licensed), mobile-first PWA for meal planning, pantry tracking, receipt spend tracking, and smart grocery shopping.

The **v0.1** release establishes the zero-config single-household foundation: portable community store JSON templates (starting with Woodman's Food Market in Altoona, WI), minimum-purchase pricing with cross-meal ingredient pooling, three-tier pantry tracking, BYOK Gemini + Mock AI workflows with review screens, walking-path in-store shopping, per-person recipe ratings, and spend/meal history.

This roadmap documents planned **v0.2+** enhancements so future contributors and development sessions share full architectural context.

---

## v0.2 — Multi-Store Split Shopping

Enable households to shop across multiple local grocery stores during the same week while preserving walking-path sorting and minimum-purchase pricing per store.

- **New Bundled Store Seed:** Add `/stores/hy-vee-eau-claire-wi.json` (**Hy-Vee, Eau Claire, WI**) alongside `/stores/woodmans-altoona-wi.json`.
- **Per-Item Store Preferences:** Assign preferred stores per canonical ingredient (e.g., produce/dry goods at Woodman's, specialty/bakery items at Hy-Vee).
- **Basket Price Comparison:** Compare estimated checkout cost across active stores using `canonical_ingredients` as the cross-store bridge.
- **Multi-Store Shopping Mode:** Store selector pills inside the **Shop** tab and quick inline store-swapping when an item is out of stock at the current store.

## v0.2 — OIDC Authentication & Family Management

Support optional, standards-based authentication for self-hosters exposing Stow beyond a local LAN—specifically targeting **Pocket ID** compatibility (as well as Authentik, Keycloak, and Authelia).

- **Opt-In Auth Mode:** `AUTH_MODE=none` (default single-household mode) vs. `AUTH_MODE=oidc` via standard `OIDC_ISSUER`, `OIDC_CLIENT_ID`, and `OIDC_CLIENT_SECRET` environment variables.
- **Family Leader Role:** Leverage `users.role` (`'leader' | 'member'`) so the Family Leader can invite household members, link OIDC subjects (`users.oidc_subject`, `users.oidc_issuer`), and manage member permissions.
- **Seamless Upgrade Path:** Existing v0.1 local profiles can be claimed by OIDC users on first sign-in without losing ratings, pantry edits, or trip history.

## v0.3 — Real-Time Co-Shopping & Offline Mutation Queue

Upgrade multi-device collaboration inside large warehouse stores where cellular reception frequently drops.

- **Instant Cart Syncing:** Upgrade the **Shop** tab from background polling to Server-Sent Events (SSE) or WebSockets so two household members shopping different aisles see checkoffs instantaneously.
- **IndexedDB Offline Mutation Queue:** Queue item checkoffs, inline price edits, and quantity adjustments in IndexedDB when offline, with deterministic timestamped conflict merging as soon as connectivity returns.

## v0.3 — Additional BYOK AI Providers

Expand the `AIProvider` adapter beyond Google Gemini and Mock Mode to support user choice and fully local inference.

- **OpenAI Adapter:** Vision + structured outputs (e.g., `gpt-4o` / `gpt-4.1-mini`).
- **Anthropic Adapter:** Claude vision + tool/JSON extraction for receipts and handwritten recipe cards.
- **Local Ollama Adapter:** Privacy-first local vision models (e.g., `llama3.2-vision`, `qwen2.5vl`) for completely air-gapped self-hosting.
- **Per-Workflow Routing:** Optional configuration to use a lightweight model for text parsing and a higher-accuracy vision model for handwritten recipe cards.

## v0.4 — Recipe Ecosystem Interop

Make migrating to and from Stow effortless across the self-hosted recipe ecosystem.

- **Bulk Import & Export:** Native importers/exporters for **Mealie**, **Tandoor Recipes**, **Paprika** (`.paprikarecipes`), and **Allrecipes** exports.
- **Batch Canonical Mapping:** Interactive bulk mapper to align imported ingredient strings with `canonical_ingredients` and active store items.

## v0.4 — Optional Static Demo Mode

Allow prospective FOSS users to try Stow immediately in their browser with zero server setup.

- **Client-Only Build:** Compile a static demo mode backed by `localStorage` / IndexedDB and the `MockAIProvider`, deployable directly to **GitHub Pages**.
- **Preloaded Showcase Data:** Ships with Woodman's Altoona, sample recipes, pantry items, and simulated receipt/cupboard scans.

## Community & Future Ideas

- **GitHub Actions Store Validator:** Automated CI check running `StoreTemplateSchema` validation on every community PR touching `/stores/*.json`.
- **Barcode Lookup (Open Food Facts):** Optional camera barcode scanning in **Pantry** and **Shop** to map UPCs to `store_items` and `canonical_ingredients`.
- **Receipt OCR Pre-Crop & Enhancement:** Client-side contrast/perspective cleanup before sending long grocery receipts to vision models.

---

## v0.1 Architectural Readiness Matrix

| Planned v0.2+ Feature | Already Prepared in v0.1 |
| --- | --- |
| **Multi-Store Split Shopping** | `stores`, `aisles`, and `store_items` already isolate store catalogs; `canonical_ingredients` bridges items across stores; `shopping_lists.store_id` and `grocery_trips.store_id` are already foreign-keyed. |
| **OIDC & Family Leader Role** | `users` table already includes `role` (`'leader' \| 'member'`), nullable `oidc_subject`, `oidc_issuer`, and `email` columns. |
| **Additional AI Providers** | All 4 AI workflows already call the abstract `AIProvider` interface in `src/lib/ai/types.ts` with Zod-validated output contracts. |
| **Real-Time & Offline Sync** | `shopping_list_items` already stores `updated_at`, `checked_at`, and `checked_by_user_id`; v0.1 already caches the active list in `localStorage` + `sw.js`. |
| **Static Demo Mode** | Minimum-purchase pricing (`src/lib/pricing/`) and `MockAIProvider` (`src/lib/ai/mock.ts`) are pure TypeScript modules with zero SQLite dependencies. |

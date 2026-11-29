# Contributing to Stow

Thank you for helping make Stow better for self-hosters and local grocery shoppers!

## Contributing a Local Store Template (`/stores/`)

Stow never hardcodes grocery stores in React or backend logic. Every store lives as a portable JSON file under `/stores/` validated against `/stores/store.schema.json` and `StoreTemplateSchema` (`src/lib/stores/schema.ts`).

### Option A: Customize In-App & Export
1. Open Stow → **Settings** → **Store Layout & Catalog**.
2. Import an existing store or customize aisles/item prices inline.
3. Click **Export JSON** to download a schema-compliant `<store-slug>.json` file.

### Option B: Author JSON Directly
1. Copy `/stores/woodmans-altoona-wi.json` to `/stores/<chain>-<city>-<state>.json` (lowercase kebab-case).
2. Update `metadata.slug`, `metadata.name`, `metadata.location`, `metadata.address`, and `metadata.currency`.
3. Define `aisles` in walking-path order (`sortOrder: 10, 20, 30...`), using unique kebab-case `code` identifiers.
4. Add `items` with:
   - `canonicalName`: lowercase generic ingredient name (e.g. `"heavy cream"`, `"smoked paprika"`) so recipes pool ingredients across stores.
   - `aisleCode`: must match one of your `aisles[].code` values.
   - `packageQty` (`> 0`), `packageUnit` (one of the supported units in `store.schema.json`), `packageLabel`, and `priceCents` (integer cents).
   - Optional `gramsPerCup`, `gramsPerEach`, `aliases`, and `receiptAliases`.

### Validate & Open a PR
```bash
npm test
```
Every store template in `/stores/` is automatically discovered and validated by `tests/store-schema.test.ts`!

import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { describe, expect, it } from "vitest";
import { runMigrations } from "@/db/migrate";
import * as schema from "@/db/schema";
import { seedDatabaseIfEmpty } from "@/db/seed";
import { ReceiptLineItemSchema } from "@/lib/ai/types";
import {
  convertPerLbToCatalogPackageCents,
  getCatalogPricePerLbCents,
  normalizeReceiptPriceForCatalog,
} from "@/lib/receipts/pricing";
import { recordGroceryTrip } from "@/lib/receipts/trips";

function createSeededTestDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  runMigrations(sqlite);
  const db = drizzle(sqlite, { schema });
  seedDatabaseIfEmpty(db);
  return { sqlite, db };
}

describe("ReceiptLineItemSchema", () => {
  it("parses per_lb, per_oz, unit, aliases, and omitted optional fields", () => {
    const perLb = ReceiptLineItemSchema.parse({
      rawLabel: "CHKN BRST BNLS LB",
      quantity: 1,
      priceCents: 770,
      pricingBasis: "per_lb",
      unitPriceCents: 329,
      weight: 2.34,
      suggestedCanonicalName: "chicken breast",
    });
    expect(perLb.pricingBasis).toBe("per_lb");
    expect(perLb.unitPriceCents).toBe(329);
    expect(perLb.weight).toBe(2.34);

    const perOz = ReceiptLineItemSchema.parse({
      rawLabel: "DELI TURKEY OZ",
      quantity: 1,
      priceCents: 520,
      pricingBasis: "oz",
      unitPriceCents: 65,
      weight: 8,
    });
    expect(perOz.pricingBasis).toBe("per_oz");
    expect(perOz.unitPriceCents).toBe(65);
    expect(perOz.weight).toBe(8);

    const normalizedAlias = ReceiptLineItemSchema.parse({
      rawLabel: "GROUND BEEF",
      priceCents: 499,
      pricingBasis: "$/lb",
    });
    expect(normalizedAlias.pricingBasis).toBe("per_lb");
    expect(normalizedAlias.quantity).toBe(1);

    const plainUnit = ReceiptLineItemSchema.parse({
      rawLabel: "KMPS HVY WHP 16Z",
      priceCents: 369,
    });
    expect(plainUnit.pricingBasis).toBe("unit");
    expect(plainUnit.unitPriceCents).toBeUndefined();
    expect(plainUnit.weight).toBeUndefined();
  });
});

describe("normalizeReceiptPriceForCatalog", () => {
  it("normalizes 2.34 lb @ $3.29/lb = $7.70 to a 1.5 lb pack ($4.94)", () => {
    const res = normalizeReceiptPriceForCatalog(
      {
        pricingBasis: "per_lb",
        quantity: 1,
        priceCents: 770,
        unitPriceCents: 329,
        weight: 2.34,
      },
      { packageQty: 1.5, packageUnit: "lb" }
    );
    expect(res.warning).toBeNull();
    expect(res.wasConverted).toBe(true);
    expect(res.effectiveWeight).toBe(2.34);
    expect(res.effectiveUnitPriceCents).toBe(329);
    expect(res.catalogPriceCents).toBe(494);
  });

  it("derives rate from total + weight without unitPriceCents without double-rounding", () => {
    const res = normalizeReceiptPriceForCatalog(
      {
        pricingBasis: "per_lb",
        priceCents: 770,
        weight: 2.34,
      },
      { packageQty: 1.5, packageUnit: "lb" }
    );
    expect(res.warning).toBeNull();
    expect(res.wasConverted).toBe(true);
    expect(res.effectiveUnitPriceCents).toBe(329);
    expect(res.catalogPriceCents).toBe(494);
  });

  it("derives weight from rate + total when weight is omitted", () => {
    const res = normalizeReceiptPriceForCatalog(
      {
        pricingBasis: "per_lb",
        priceCents: 770,
        unitPriceCents: 329,
      },
      { packageQty: 1.5, packageUnit: "lb" }
    );
    expect(res.warning).toBeNull();
    expect(res.wasConverted).toBe(true);
    expect(res.effectiveWeight).toBeCloseTo(2.34, 2);
    expect(res.catalogPriceCents).toBe(494);
  });

  it("does not double-scale fixed-weight bagged goods marked as unit", () => {
    const res = normalizeReceiptPriceForCatalog(
      {
        pricingBasis: "unit",
        quantity: 1,
        priceCents: 249,
      },
      { packageQty: 3, packageUnit: "lb" }
    );
    expect(res.warning).toBeNull();
    expect(res.wasConverted).toBe(false);
    expect(res.catalogPriceCents).toBe(249);
  });

  it("computes per-item price for multi-quantity unit lines", () => {
    const inferred = normalizeReceiptPriceForCatalog(
      {
        pricingBasis: "unit",
        quantity: 2,
        priceCents: 378,
      },
      { packageQty: 16, packageUnit: "oz" }
    );
    expect(inferred.effectiveUnitPriceCents).toBe(189);
    expect(inferred.catalogPriceCents).toBe(189);

    const explicit = normalizeReceiptPriceForCatalog(
      {
        pricingBasis: "unit",
        quantity: 2,
        priceCents: 378,
        unitPriceCents: 189,
      },
      { packageQty: 16, packageUnit: "oz" }
    );
    expect(explicit.catalogPriceCents).toBe(189);
  });

  it("converts across mass units (per_lb -> oz, per_oz -> lb, per_lb -> g)", () => {
    const lbToOz = normalizeReceiptPriceForCatalog(
      {
        pricingBasis: "per_lb",
        priceCents: 499,
        unitPriceCents: 499,
        weight: 1,
      },
      { packageQty: 4, packageUnit: "oz" }
    );
    expect(lbToOz.catalogPriceCents).toBe(125);

    const ozToLb = normalizeReceiptPriceForCatalog(
      {
        pricingBasis: "per_oz",
        priceCents: 520,
        unitPriceCents: 65,
        weight: 8,
      },
      { packageQty: 1, packageUnit: "lb" }
    );
    expect(ozToLb.catalogPriceCents).toBe(1040);

    const lbToGrams = normalizeReceiptPriceForCatalog(
      {
        pricingBasis: "per_lb",
        priceCents: 400,
        unitPriceCents: 400,
        weight: 1,
      },
      { packageQty: 500, packageUnit: "g" }
    );
    expect(lbToGrams.catalogPriceCents).toBe(441);
  });

  it("returns a warning and avoids conversion for incompatible non-mass catalog units", () => {
    const res = normalizeReceiptPriceForCatalog(
      {
        pricingBasis: "per_lb",
        priceCents: 770,
        unitPriceCents: 329,
        weight: 2.34,
      },
      { packageQty: 1, packageUnit: "each" }
    );
    expect(res.wasConverted).toBe(false);
    expect(res.warning).toMatch(/not weight/i);
  });

  it("returns a warning when both rate and weight are missing in per_lb mode", () => {
    const res = normalizeReceiptPriceForCatalog(
      {
        pricingBasis: "per_lb",
        priceCents: 770,
      },
      { packageQty: 1.5, packageUnit: "lb" }
    );
    expect(res.wasConverted).toBe(false);
    expect(res.warning).toMatch(/enter weight or per-lb rate/i);
  });
});

describe("Catalog per-lb helpers", () => {
  it("computes and converts per-lb prices for mass packages and rejects non-mass", () => {
    expect(getCatalogPricePerLbCents(499, 1.5, "lb")).toBe(333);
    expect(convertPerLbToCatalogPackageCents(329, 1.5, "lb")).toBe(494);
    expect(getCatalogPricePerLbCents(349, 1, "each")).toBeNull();
    expect(convertPerLbToCatalogPackageCents(329, 1, "each")).toBeNull();
  });
});

describe("recordGroceryTrip integration & legacy migration", () => {
  it("updates weighted meat pack prices accurately without corrupting fixed-weight bags or non-mass items", () => {
    const { db } = createSeededTestDb();
    const store = db.select().from(schema.stores).limit(1).get()!;
    const items = db.select().from(schema.storeItems).all();

    const chicken = items.find((i) => i.productName === "Boneless Skinless Chicken Breasts")!;
    const onions = items.find((i) => i.productName === "Yellow Onions 3 lb Bag")!;
    const rotisserie = items.find((i) => i.productName === "Woodman's Hot Rotisserie Chicken")!;

    const result = recordGroceryTrip(db, {
      storeId: store.id,
      tripDate: "2026-12-03",
      actualTotalCents: 1718,
      entryMethod: "receipt_scan",
      lineItems: [
        {
          storeItemId: chicken.id,
          rawReceiptLabel: "CHKN BRST BNLS LB",
          quantity: 1,
          priceCents: 770,
          pricingBasis: "per_lb",
          unitPriceCents: 329,
          weight: 2.34,
          updateCatalogPrice: true,
          learnAlias: true,
        },
        {
          storeItemId: onions.id,
          rawReceiptLabel: "ONION YELLOW 3LB",
          quantity: 1,
          priceCents: 249,
          pricingBasis: "unit",
          unitPriceCents: 249,
          updateCatalogPrice: true,
          learnAlias: true,
        },
        {
          storeItemId: rotisserie.id,
          rawReceiptLabel: "ROTISS CHKN TEST",
          quantity: 1,
          priceCents: 699,
          pricingBasis: "per_lb",
          unitPriceCents: 399,
          weight: 1.75,
          updateCatalogPrice: true,
          learnAlias: true,
        },
      ],
    });

    expect(result.updatedPricesCount).toBe(2);

    const updatedChicken = db
      .select()
      .from(schema.storeItems)
      .where(eq(schema.storeItems.id, chicken.id))
      .get()!;
    expect(updatedChicken.priceCents).toBe(494);

    const updatedOnions = db
      .select()
      .from(schema.storeItems)
      .where(eq(schema.storeItems.id, onions.id))
      .get()!;
    expect(updatedOnions.priceCents).toBe(249);

    const untouchedRotisserie = db
      .select()
      .from(schema.storeItems)
      .where(eq(schema.storeItems.id, rotisserie.id))
      .get()!;
    expect(untouchedRotisserie.priceCents).toBe(rotisserie.priceCents);
    expect(JSON.parse(untouchedRotisserie.receiptAliasesJson)).toContain("ROTISS CHKN TEST");

    const tripItems = db
      .select()
      .from(schema.groceryTripItems)
      .where(eq(schema.groceryTripItems.tripId, result.tripId))
      .all();
    const chickenTripLine = tripItems.find((i) => i.storeItemId === chicken.id)!;
    expect(chickenTripLine.pricingBasis).toBe("per_lb");
    expect(chickenTripLine.unitPriceCents).toBe(329);
    expect(chickenTripLine.weight).toBe(2.34);
    expect(chickenTripLine.priceUpdatedCatalog).toBe(1);

    const rotisserieTripLine = tripItems.find((i) => i.storeItemId === rotisserie.id)!;
    expect(rotisserieTripLine.priceUpdatedCatalog).toBe(0);
  });

  it("upgrades legacy grocery_trip_items table missing per-lb columns safely", () => {
    const sqlite = new Database(":memory:");
    sqlite.exec(`
      CREATE TABLE stores (
        id TEXT PRIMARY KEY NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        location TEXT NOT NULL,
        address TEXT,
        currency TEXT NOT NULL DEFAULT 'USD',
        schema_version TEXT NOT NULL DEFAULT '1.0.0',
        source_template TEXT,
        is_primary INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE grocery_trips (
        id TEXT PRIMARY KEY NOT NULL,
        store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
        shopping_list_id TEXT,
        trip_date TEXT NOT NULL,
        estimated_total_cents INTEGER,
        actual_total_cents INTEGER NOT NULL,
        receipt_image_path TEXT,
        entry_method TEXT NOT NULL DEFAULT 'manual',
        notes TEXT,
        created_by_user_id TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE grocery_trip_items (
        id TEXT PRIMARY KEY NOT NULL,
        trip_id TEXT NOT NULL REFERENCES grocery_trips(id) ON DELETE CASCADE,
        store_item_id TEXT,
        raw_receipt_label TEXT NOT NULL,
        quantity REAL NOT NULL DEFAULT 1,
        price_cents INTEGER NOT NULL,
        price_updated_catalog INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO stores (id, slug, name, location, created_at, updated_at)
      VALUES ('s1', 'store-1', 'Store 1', 'Local', '2026-01-01', '2026-01-01');
      INSERT INTO grocery_trips (id, store_id, trip_date, actual_total_cents, created_at)
      VALUES ('t1', 's1', '2026-01-01', 349, '2026-01-01');
      INSERT INTO grocery_trip_items (id, trip_id, raw_receipt_label, quantity, price_cents, price_updated_catalog)
      VALUES ('gti1', 't1', 'LEGACY ITEM', 1, 349, 0);
    `);

    runMigrations(sqlite);

    const cols = sqlite
      .prepare("PRAGMA table_info(grocery_trip_items)")
      .all() as Array<{ name: string }>;
    expect(cols.some((c) => c.name === "pricing_basis")).toBe(true);
    expect(cols.some((c) => c.name === "unit_price_cents")).toBe(true);
    expect(cols.some((c) => c.name === "weight")).toBe(true);

    const legacyRow = sqlite
      .prepare("SELECT pricing_basis, unit_price_cents, weight FROM grocery_trip_items WHERE id = 'gti1'")
      .get() as {
      pricing_basis: string;
      unit_price_cents: number | null;
      weight: number | null;
    };
    expect(legacyRow.pricing_basis).toBe("unit");
    expect(legacyRow.unit_price_cents).toBeNull();
    expect(legacyRow.weight).toBeNull();
  });
});

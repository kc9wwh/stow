import { expect, test } from "@playwright/test";

test.describe.serial("Stow v0.1 End-to-End Verification", () => {
  test("1. Plan tab shows Woodman's Altoona pricing, cross-meal pooling, and Running Low badge", async ({
    page,
  }) => {
    await page.goto("/plan");

    await expect(page.getByText("Woodman's Food Market")).toBeVisible();
    await expect(page.getByTestId("plan-checkout-cost")).toHaveText("$42.15");
    await expect(page.getByTestId("plan-amortized-cost")).toHaveText("$2.46");
    await expect(page.getByText(/1\.5 cup across 2 meals/i)).toBeVisible();
    await expect(page.getByText("Running Low", { exact: true })).toBeVisible();
  });

  test("2. Pantry Spice Rack Mock scan and status toggles recalculate Plan checkout cost live", async ({
    page,
  }) => {
    await page.goto("/pantry");

    await page.getByTestId("open-pantry-scanner").click();
    await page.getByTestId("mock-scan-pantry-btn").click();
    await page.getByTestId("confirm-pantry-scan").click();
    await expect(page.getByTestId("confirm-pantry-scan")).toBeHidden();

    // Smoked Paprika + Ground Cumin (-$3.29) now In Stock
    await page.goto("/plan");
    await expect(page.getByTestId("plan-checkout-cost")).toHaveText("$38.86");

    // Add Heavy Cream as In Stock in Fridge -> drops by $3.49
    await page.goto("/pantry");
    await page
      .getByPlaceholder("Search or add pantry item (e.g., Heavy Cream)...")
      .fill("Heavy Cream");
    await page.getByLabel("Location").selectOption("fridge");
    await page.getByLabel("Add pantry item").click();
    await expect(page.getByTestId("pantry-row-heavy cream")).toBeVisible();

    await page.goto("/plan");
    await expect(page.getByTestId("plan-checkout-cost")).toHaveText("$35.37");

    // Toggle Heavy Cream to Out -> increases back by $3.49
    await page.goto("/pantry");
    await page
      .getByTestId("pantry-row-heavy cream")
      .getByRole("button", { name: "Out", exact: true })
      .click();

    await page.goto("/plan");
    await expect(page.getByTestId("plan-checkout-cost")).toHaveText("$38.86");
  });

  test("3. Photo Recipe Importer (Mock AI) and inline Unpriced Ingredient quick-pricing", async ({
    page,
  }) => {
    await page.goto("/recipes");

    await page.getByTestId("open-recipe-import").click();
    await page.getByTestId("mock-extract-recipe-btn").click();
    await expect(page.getByText("Review & Confirm Recipe")).toBeVisible();
    await page.getByTestId("confirm-save-recipe").click();
    await expect(page.getByTestId("confirm-save-recipe")).toBeHidden();

    await page.getByRole("link", { name: /Honey Garlic Glazed Salmon Bowls/i }).click();
    const sectionHeadings = page.getByTestId("ingredient-section-heading");
    await expect(sectionHeadings).toHaveCount(3);
    await expect(sectionHeadings.nth(0)).toHaveText("Salmon & Bowls");
    await expect(sectionHeadings.nth(1)).toHaveText("Honey Garlic Glaze");
    await expect(sectionHeadings.nth(2)).toHaveText("Garnish");
    await expect(page.getByText("+ 1 unpriced ingredient")).toBeVisible();
    await expect(page.getByText("$22.15")).toBeVisible();

    await page.getByRole("button", { name: "+ Price toasted sesame seeds" }).click();
    const modal = page.locator("form").filter({ hasText: "Save & Recalculate" });
    await modal.getByLabel("Price (USD)").fill("2.49");
    await modal.getByLabel("Pkg Qty").fill("1");
    await modal.locator("select").nth(1).selectOption("oz");
    await modal.getByPlaceholder("2 oz jar").fill("2 oz jar");
    await modal.getByRole("button", { name: "Save & Recalculate" }).click();

    await expect(page.getByText("+ 1 unpriced ingredient")).toBeHidden();
    await expect(page.getByText("$24.64")).toBeVisible();
  });

  test("4. In-store Shop sync, cart checkoff, Receipt Scanner, and learned alias matching", async ({
    page,
  }) => {
    await page.goto("/plan");
    await page.getByRole("button", { name: /Sync Shop List/i }).click();
    await expect(page).toHaveURL(/\/shop$/);

    await expect(
      page.locator("section span").filter({ hasText: /^Produce$/ })
    ).toBeVisible();
    await page.getByRole("button", { name: "Check Baby Spinach" }).click();
    await expect(page.getByRole("button", { name: /In Cart \(1\)/ })).toBeVisible();

    // Scan sample receipt -> logs trip, updates prices, learns receipt aliases
    await page.getByRole("button", { name: /Scan Receipt/i }).click();
    await page.getByTestId("mock-scan-receipt-btn").click();
    await expect(page.locator("span").filter({ hasText: /^Per lb$/ })).toBeVisible();
    await expect(page.getByText(/Update 1\.5 lb pack/)).toBeVisible();
    await expect(page.getByText("$4.94")).toBeVisible();
    await page.getByTestId("confirm-receipt-save").click();
    await expect(page.getByTestId("confirm-receipt-save")).toBeHidden();

    // Second scan confirms learned alias match badge
    await page.getByRole("button", { name: /Scan Receipt/i }).click();
    await page.getByTestId("mock-scan-receipt-btn").click();
    await expect(page.getByText("Learned Alias Match").first()).toBeVisible();
  });

  test("5. Household Member Switcher, per-person ratings, and History dashboard", async ({
    page,
  }) => {
    await page.goto("/recipes");
    await page.getByRole("link", { name: /Smoky Paprika Chicken Fajitas/i }).click();

    // Rate as Alex (5 stars)
    await page.getByRole("button", { name: "Rate 5 stars" }).click();
    await page
      .getByPlaceholder(/Cooking notes or tweaks/i)
      .fill("Alex loved the smoky flavor");
    await page.getByTestId("save-rating-btn").click();
    await expect(page.getByTestId("household-rating-badge")).toContainText("Household 5 (1)");

    // Switch to Sam and rate 3 stars, toggle Would Make Again off
    await page.getByTestId("member-switcher").click();
    await page.getByRole("button", { name: /🥗\s*Sam/i }).click();
    await page.getByRole("button", { name: "Rate 3 stars" }).click();
    await page.getByRole("button", { name: "Would Make Again" }).click();
    await page
      .getByPlaceholder(/Cooking notes or tweaks/i)
      .fill("Sam prefers milder spice");
    await page.getByTestId("save-rating-btn").click();

    await expect(page.getByTestId("household-rating-badge")).toContainText("Household 4 (2)");
    await expect(page.getByText("Alex loved the smoky flavor")).toBeVisible();
    await expect(
      page.locator("p").filter({ hasText: "Sam prefers milder spice" })
    ).toBeVisible();

    // Verify History tabs
    await page.goto("/history");
    await expect(page.getByRole("button", { name: "Copy Week" }).first()).toBeVisible();

    await page.getByRole("button", { name: "Spend & Trips" }).click();
    await expect(page.getByText("$18.96")).toBeVisible();

    await page.getByRole("button", { name: "Recipe Insights" }).click();
    await expect(page.getByText("Smoky Paprika Chicken Fajitas")).toBeVisible();
    await expect(page.getByText("4 (2)")).toBeVisible();
  });

  test("6. Settings Backup & Restore UI and backup export API", async ({
    page,
    request,
  }) => {
    await page.goto("/settings");
    await expect(page.getByText(/Backup & Restore/i)).toBeVisible();
    await expect(page.getByTestId("download-backup-btn")).toBeVisible();

    const res = await request.get("/api/backup/export");
    expect(res.status()).toBe(200);
    const json = await res.json();
    expect(json.backupVersion).toBe("1.0.0");
    expect(json.includesApiKey).toBe(false);
    expect(json.data.stores).toHaveLength(1);
  });

  test("7. Manual recipe instructions allow typing spaces and newlines freely", async ({
    page,
  }) => {
    await page.goto("/recipes");
    await page.getByTestId("open-recipe-import").click();
    await page.getByRole("button", { name: "Manual" }).click();
    await page.getByRole("button", { name: "Open Blank Recipe Editor" }).click();

    await page
      .locator("form")
      .locator("input")
      .first()
      .fill("Weeknight Skillet Chicken");

    const instructionsBox = page.locator("form textarea");
    await instructionsBox.fill("");
    await instructionsBox.pressSequentially("Season chicken with salt.\nSear until golden brown.");
    await expect(instructionsBox).toHaveValue(
      "Season chicken with salt.\nSear until golden brown."
    );

    await page.getByTestId("confirm-save-recipe").click();
    await expect(page.getByTestId("confirm-save-recipe")).toBeHidden();
    await expect(
      page.getByRole("link", { name: /Weeknight Skillet Chicken/i })
    ).toBeVisible();
  });

  test("8. Numeric inputs allow clearing default 1, support quantity steppers, and prevent Settings $0.00 overwrite", async ({
    page,
  }) => {
    // 1. Shop Edit Modal: clear default 1, type 2 (not 12), step 2 -> 3 -> 2, save
    await page.goto("/shop");
    await page
      .getByPlaceholder("Quick add item (e.g., Paper towels)...")
      .fill("Paper towels");
    await page.getByLabel("Add manual item").click();
    await page.getByRole("button", { name: "Edit Paper towels" }).click();

    const packagesInput = page.getByRole("textbox", { name: "Packages", exact: true });
    await packagesInput.click();
    await packagesInput.press("Backspace");
    await expect(packagesInput).toHaveValue("");
    await expect(page.getByRole("button", { name: "Save Update" })).toBeDisabled();

    await packagesInput.fill("2");
    await expect(packagesInput).toHaveValue("2");
    await page.getByRole("button", { name: "Increase packages" }).click();
    await expect(packagesInput).toHaveValue("3");
    await page.getByRole("button", { name: "Decrease packages" }).click();
    await expect(packagesInput).toHaveValue("2");

    await page.getByRole("button", { name: "Save Update" }).click();
    await expect(page.getByText("Edit In-Aisle Details")).toBeHidden();
    await expect(page.getByText(/2 × 1 item/)).toBeVisible();

    // 2. Recipe Import Modal: clear Servings, verify save disabled, type 2, step up to 3
    await page.goto("/recipes");
    await page.getByTestId("open-recipe-import").click();
    await page.getByRole("button", { name: "Manual" }).click();
    await page.getByRole("button", { name: "Open Blank Recipe Editor" }).click();

    const servingsInput = page.getByRole("textbox", { name: "Servings", exact: true });
    await servingsInput.fill("");
    await expect(servingsInput).toHaveValue("");
    await expect(page.getByTestId("confirm-save-recipe")).toBeDisabled();

    await servingsInput.fill("2");
    await expect(servingsInput).toHaveValue("2");
    await page.getByRole("button", { name: "Increase servings" }).click();
    await expect(servingsInput).toHaveValue("3");

    // 3. Settings Catalog Price: clearing and blurring must revert rather than overwrite to $0.00
    await page.goto("/settings");
    const firstPriceInput = page.locator('input[aria-label^="Price for "]').first();
    await expect(firstPriceInput).toBeVisible();
    const originalValue = await firstPriceInput.inputValue();
    expect(Number(originalValue)).toBeGreaterThan(0);

    await firstPriceInput.fill("");
    await expect(firstPriceInput).toHaveValue("");
    await firstPriceInput.blur();
    await expect(firstPriceInput).toHaveValue(originalValue);

    await page.reload();
    await expect(page.locator('input[aria-label^="Price for "]').first()).toHaveValue(
      originalValue
    );
  });

  test("9. ReciMe-style Social Text import preserves ingredient sections and post-import editor reorganizes them", async ({
    page,
  }) => {
    await page.goto("/recipes");
    await page.getByTestId("open-recipe-import").click();
    await page.getByRole("button", { name: "Social Text" }).click();

    await page.locator("textarea").fill(`Crispy Chicken Sandwich
Ingredients:
For the Chicken:
1 lb chicken breast
1 tsp smoked paprika

Spicy Mayo:
1/2 cup mayonnaise
0.5 tsp smoked paprika

Instructions:
1. Season and sear chicken until golden.
2. Stir spicy mayo and assemble sandwiches.`);

    await page.getByRole("button", { name: "Parse into Structured Recipe" }).click();
    await expect(page.getByText("Review & Confirm Recipe")).toBeVisible();
    await expect(
      page.locator('input[aria-label="Section name For the Chicken"]')
    ).toBeVisible();
    await expect(
      page.locator('input[aria-label="Section name Spicy Mayo"]')
    ).toBeVisible();

    await page.getByTestId("confirm-save-recipe").click();
    await expect(page.getByTestId("confirm-save-recipe")).toBeHidden();

    await page.getByRole("link", { name: /Crispy Chicken Sandwich/i }).click();
    const headings = page.getByTestId("ingredient-section-heading");
    await expect(headings).toHaveCount(2);
    await expect(headings.nth(0)).toHaveText("For the Chicken");
    await expect(headings.nth(1)).toHaveText("Spicy Mayo");

    await page.getByTestId("edit-ingredients-btn").click();
    await page.getByTestId("add-section-input").fill("Assembly");
    await page.getByTestId("add-section-btn").click();
    await page.getByTestId("ingredient-section-select-2").selectOption("Assembly");
    await page.getByTestId("save-ingredients-btn").click();
    await expect(page.getByTestId("save-ingredients-btn")).toBeHidden();

    await page.reload();
    await expect(
      page.getByTestId("ingredient-section-heading").filter({ hasText: "Assembly" })
    ).toBeVisible();
  });

  test("10. Pantry quick-add (+) sends In Stock items to Grocery List as Manual and deduplicates repeat clicks", async ({
    page,
  }) => {
    await page.goto("/pantry");

    const butterRow = page.getByTestId("pantry-row-unsalted butter");
    await expect(butterRow).toBeVisible();

    const quickAddBtn = page.getByRole("button", {
      name: "Add Unsalted Butter to grocery list",
    });
    await expect(quickAddBtn).toBeVisible();
    await quickAddBtn.click();

    await expect(page.getByText("Added Unsalted Butter to grocery list")).toBeVisible();
    await expect(
      butterRow.getByRole("button", { name: "In Stock", exact: true })
    ).toHaveClass(/bg-emerald-600/);

    // Repeat click deduplicates cleanly
    await quickAddBtn.click();
    await expect(
      page.getByText("Unsalted Butter is already on your grocery list")
    ).toBeVisible();

    // Verify item appears on /shop with store pricing/aisle resolved and Manual badge
    await page.goto("/shop");
    const checkButterBtns = page.getByRole("button", {
      name: "Check Unsalted Butter",
    });
    await expect(checkButterBtns).toHaveCount(1);
    const butterShopRow = checkButterBtns.locator("..");
    await expect(butterShopRow).toContainText("Unsalted Butter");
    await expect(butterShopRow).toContainText("Manual");
    await expect(butterShopRow).not.toContainText("Low");
    await expect(butterShopRow).toContainText("1 × 1 lb pack · Added from pantry");
    await expect(butterShopRow).toContainText("$4.49");
  });

  test("11. Unified Pantry Search & Add bar filters existing items and adds missing items in one tap", async ({
    page,
  }) => {
    await page.goto("/pantry");

    const searchAddInput = page.getByTestId("pantry-search-add-input");
    const addBtn = page.getByTestId("pantry-add-btn");

    // Empty input disables Add
    await expect(addBtn).toBeDisabled();

    // Searching an existing item filters live and disables duplicate exact-match Add
    await searchAddInput.fill("Smoked Paprika");
    await expect(page.getByTestId("pantry-row-smoked paprika")).toBeVisible();
    await expect(page.getByTestId("pantry-row-kosher salt")).toBeHidden();
    await expect(addBtn).toBeDisabled();

    // Searching a missing item shows contextual empty-state CTA and enables Add
    await page.getByLabel("Location").selectOption("spice_rack");
    await searchAddInput.fill("Garam Masala");
    await expect(addBtn).toBeEnabled();

    const emptyAddBtn = page.getByTestId("pantry-empty-add-btn");
    await expect(emptyAddBtn).toContainText(/Add [“"]Garam Masala[”"] to Spice Rack/);
    await emptyAddBtn.click();

    // Input clears and newly added item appears as In Stock in Spice Rack
    await expect(searchAddInput).toHaveValue("");
    const garamRow = page.getByTestId("pantry-row-garam masala");
    await expect(garamRow).toBeVisible();
    await expect(garamRow).toContainText("spice rack");
    await expect(
      garamRow.getByRole("button", { name: "In Stock", exact: true })
    ).toHaveClass(/bg-emerald-600/);
  });
});

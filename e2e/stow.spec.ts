import { expect, test } from "@playwright/test";

test.describe.serial("Stow v0.1 End-to-End Verification", () => {
  test("1. Plan tab shows Woodman's Altoona pricing, cross-meal pooling, and Running Low badge", async ({
    page,
  }) => {
    await page.goto("/plan");

    await expect(page.getByText("Woodman's Food Market")).toBeVisible();
    await expect(page.getByTestId("plan-checkout-cost")).toHaveText("$46.11");
    await expect(page.getByTestId("plan-amortized-cost")).toHaveText("$2.70");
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

    // Smoked Paprika + Ground Cumin (-$2.49) now In Stock
    await page.goto("/plan");
    await expect(page.getByTestId("plan-checkout-cost")).toHaveText("$43.62");

    // Add Heavy Cream as In Stock in Fridge -> drops by $4.99
    await page.goto("/pantry");
    await page
      .getByPlaceholder("Search or add pantry item (e.g., Heavy Cream)...")
      .fill("Heavy Cream");
    await page.getByLabel("Location").selectOption("fridge");
    await page.getByLabel("Add pantry item").click();
    await expect(page.getByTestId("pantry-row-heavy cream")).toBeVisible();

    await page.goto("/plan");
    await expect(page.getByTestId("plan-checkout-cost")).toHaveText("$38.63");

    // Toggle Heavy Cream to Out -> increases back by $4.99
    await page.goto("/pantry");
    await page
      .getByTestId("pantry-row-heavy cream")
      .getByRole("button", { name: "Out", exact: true })
      .click();

    await page.goto("/plan");
    await expect(page.getByTestId("plan-checkout-cost")).toHaveText("$43.62");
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
    await expect(page.getByText("$20.15")).toBeVisible();

    await page.getByRole("button", { name: "+ Price toasted sesame seeds" }).click();
    const modal = page.locator("form").filter({ hasText: "Save & Recalculate" });
    await modal.getByLabel("Price (USD)").fill("2.49");
    await modal.getByLabel("Pkg Qty").fill("1");
    await modal.locator("select").nth(1).selectOption("oz");
    await modal.getByPlaceholder("2 oz jar").fill("2 oz jar");
    await modal.getByRole("button", { name: "Save & Recalculate" }).click();

    await expect(page.getByText("+ 1 unpriced ingredient")).toBeHidden();
    await expect(page.getByText("$22.64")).toBeVisible();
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
    await expect(page.getByText(/2 × 6 roll pack/)).toBeVisible();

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

  test("12. Recipe serving-size scaling across Import modal, Meal Plan, and Recipe cooking view", async ({
    page,
  }) => {
    // 1. Import Modal: Scale ingredients (4 -> 2 halves) vs Fix label only (keeps original)
    await page.goto("/recipes");
    await page.getByTestId("open-recipe-import").click();
    await page.getByRole("button", { name: "Social Text" }).click();

    await page.locator("textarea").fill(`Teriyaki Beef Bowls
Ingredients:
1 lb flank steak
2 tbsp soy sauce
1 (15 oz) can baby corn

Instructions:
1. Sear flank steak and toss with soy sauce and baby corn.`);

    await page.getByRole("button", { name: "Parse into Structured Recipe" }).click();
    await expect(page.getByText("Review & Confirm Recipe")).toBeVisible();

    const importServings = page.getByRole("textbox", { name: "Servings", exact: true });
    await importServings.fill("2");

    const ingInputs = page.locator('input[aria-label="Ingredient line"]');
    await expect(ingInputs.nth(0)).toHaveValue("1/2 lb flank steak");
    await expect(ingInputs.nth(1)).toHaveValue("1 tbsp soy sauce");
    await expect(ingInputs.nth(2)).toHaveValue("1/2 (15 oz) can baby corn");

    // Switching to "Fix label only" restores original unscaled quantities while changing servings
    await page.getByTestId("import-servings-mode-relabel").click();
    await expect(ingInputs.nth(0)).toHaveValue("1 lb flank steak");
    await expect(ingInputs.nth(1)).toHaveValue("2 tbsp soy sauce");
    await importServings.fill("6");
    await expect(ingInputs.nth(0)).toHaveValue("1 lb flank steak");

    // Switch back to "Scale ingredients" and save as 2 servings
    await page.getByTestId("import-servings-mode-scale").click();
    await importServings.fill("2");
    await expect(ingInputs.nth(0)).toHaveValue("1/2 lb flank steak");
    await page.getByTestId("confirm-save-recipe").click();
    await expect(page.getByTestId("confirm-save-recipe")).toBeHidden();

    // 2. Open saved 2-serving recipe, scale ephemerally to 4, then persist scaled amounts
    await page.getByRole("link", { name: /Teriyaki Beef Bowls/i }).click();
    await expect(page.getByTestId("recipe-ingredients-list")).toContainText(
      "1/2 lb flank steak"
    );

    const detailServings = page
      .getByTestId("recipe-detail-servings-stepper")
      .getByRole("textbox");
    await detailServings.fill("4");
    await expect(page.getByTestId("scaled-servings-indicator")).toContainText("Scaled 2 → 4");
    await expect(page.getByTestId("recipe-ingredients-list")).toContainText(
      "1 lb flank steak"
    );
    await expect(page.getByTestId("recipe-ingredients-list")).toContainText(
      "2 tbsp soy sauce"
    );
    await expect(page.getByTestId("recipe-ingredients-list")).toContainText(
      "1 (15 oz) can baby corn"
    );

    await page.getByTestId("save-scaled-recipe-btn").click();
    await expect(page.getByTestId("save-scaled-recipe-btn")).toBeHidden();
    await page.reload();
    await expect(page.getByText("4 servings (base)")).toBeVisible();
    await expect(page.getByTestId("recipe-ingredients-list")).toContainText(
      "1 lb flank steak"
    );

    // 3. Plan page Add Meal modal includes Servings stepper and links ?servings= into Recipe view
    await page.goto("/plan");
    await page.getByRole("button", { name: /^Add Meal$/i }).click();

    const recipeSelect = page.locator("form select").first();
    const rigatoniOption = await recipeSelect
      .locator("option", { hasText: "One-Pot Italian Sausage Rigatoni" })
      .getAttribute("value");
    expect(rigatoniOption).toBeTruthy();
    await recipeSelect.selectOption(rigatoniOption!);

    const modalServings = page
      .getByTestId("add-meal-servings-stepper")
      .getByRole("textbox");
    await expect(modalServings).toHaveValue("6");
    await modalServings.fill("3");
    await page.getByTestId("confirm-add-meal-btn").click();
    await expect(page.getByTestId("confirm-add-meal-btn")).toBeHidden();

    const rigatoniLink = page.getByRole("link", {
      name: /One-Pot Italian Sausage Rigatoni/i,
    });
    await expect(rigatoniLink).toHaveAttribute("href", /servings=3$/);
    await rigatoniLink.click();

    await expect(page).toHaveURL(/\/recipes\/.+\?servings=3$/);
    await expect(page.getByTestId("scaled-servings-indicator")).toContainText("Scaled 6 → 3");
    await expect(page.getByTestId("recipe-ingredients-list")).toContainText(
      "1/2 lb italian sausage"
    );
    await expect(page.getByTestId("recipe-ingredients-list")).toContainText(
      "8 oz rigatoni"
    );
  });

  test("13. Configurable weekly meal plan start day (Sunday vs. Monday) across Settings, Plan, History, and Recipes", async ({
    page,
  }) => {
    // 1. Default Monday start on /plan shows Mon first and preserves seeded Tue/Thu meals
    await page.goto("/plan");
    await page.getByRole("button", { name: /^Add Meal$/i }).click();
    const daySelect = page.getByTestId("add-meal-day-select");
    await expect(daySelect.locator("option").first()).toHaveText("Mon");
    await page.getByRole("button", { name: "Cancel" }).click();

    // 2. Switch Week Start Day to Sunday in Settings and verify persistence
    await page.goto("/settings");
    const weekStartSelect = page.getByTestId("week-start-day-select");
    await expect(weekStartSelect).toHaveValue("1");
    await weekStartSelect.selectOption("0");
    await expect(page.getByText("Meal plan week now starts on Sunday")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("week-start-day-select")).toHaveValue("0");

    // 3. /plan now opens on a Sunday-anchored week with Sun as day 0
    await page.goto("/plan");
    const weekTitleText = await page.getByTestId("plan-week-title").textContent();
    expect(weekTitleText).toContain("Week of");

    await page.getByRole("button", { name: /^Add Meal$/i }).click();
    await expect(
      page.getByTestId("add-meal-day-select").locator("option").first()
    ).toHaveText("Sun");
    await page.getByTestId("add-meal-day-select").selectOption("0");
    await page.getByTestId("confirm-add-meal-btn").click();
    await expect(page.getByTestId("confirm-add-meal-btn")).toBeHidden();
    await expect(page.locator("span", { hasText: /^Sun$/i }).first()).toBeVisible();

    // 4. /history preserves older Monday-anchored week labels (Tue, Thu) and translates Copy Week
    await page.goto("/history");
    const mondayPlanCard = page
      .locator("section")
      .filter({ hasText: "Smoky Paprika Chicken Fajitas" })
      .first();
    await expect(mondayPlanCard).toContainText(/Tue/i);
    await expect(mondayPlanCard).toContainText(/Thu/i);

    // Copy previous archived Monday-anchored 2-meal week (Wed & Fri entries) into Sunday-anchored week
    const archivedCard = page
      .locator("section")
      .filter({ hasText: "2 meals" })
      .filter({ hasText: "One-Pot Italian Sausage Rigatoni" })
      .first();
    await expect(archivedCard).toContainText(/Wed/i);
    await expect(archivedCard).toContainText(/Fri/i);
    await archivedCard.getByRole("button", { name: "Copy Week" }).click();
    await expect(page).toHaveURL(/\/plan$/);

    // Copied Wed & Fri entries keep their true calendar weekdays on the Sunday-anchored week
    await expect(page.locator("span", { hasText: /^Wed$/i }).first()).toBeVisible();
    await expect(page.locator("span", { hasText: /^Fri$/i }).first()).toBeVisible();

    // 5. Restore default Monday start in Settings cleanly
    await page.goto("/settings");
    await page.getByTestId("week-start-day-select").selectOption("1");
    await expect(page.getByText("Meal plan week now starts on Monday")).toBeVisible();
  });

  test("14. Whipp-style Budget Meal Planner generates, previews, and applies meals within target budget", async ({
    page,
  }) => {
    await page.goto("/plan");
    await page.getByTestId("open-budget-planner-btn").click();
    await expect(
      page.getByRole("dialog", { name: "Generate Within Budget" })
    ).toBeVisible();

    const budgetInput = page.getByTestId("budget-target-input");
    await budgetInput.fill("30.00");

    const mealCountInput = page
      .getByTestId("budget-meal-count-stepper")
      .getByRole("textbox");
    await mealCountInput.fill("2");

    const servingsInput = page
      .getByTestId("budget-servings-stepper")
      .getByRole("textbox");
    await servingsInput.fill("2");

    await page.getByTestId("generate-budget-plan-btn").click();
    const preview = page.getByTestId("budget-plan-preview");
    await expect(preview).toBeVisible();
    await expect(preview).toContainText("within your $30.00 checkout spend budget");

    const projectedText = await page
      .getByTestId("budget-projected-checkout")
      .textContent();
    const projectedDollars = Number((projectedText ?? "").replace(/[^0-9.]/g, ""));
    expect(projectedDollars).toBeGreaterThan(0);
    expect(projectedDollars).toBeLessThanOrEqual(30);

    await page.getByTestId("apply-budget-plan-btn").click();
    await expect(
      page.getByRole("dialog", { name: "Generate Within Budget" })
    ).toBeHidden();

    const targetBanner = page.getByTestId("plan-target-budget-banner");
    await expect(targetBanner).toBeVisible();
    await expect(targetBanner).toContainText("Target Budget $30.00");
    await expect(targetBanner).toContainText("under budget");

    // Clear target budget cleanly
    await page.getByRole("button", { name: "Clear target budget" }).click();
    await expect(targetBanner).toBeHidden();
  });

  test("15. Manual shop items retain receipt/catalog prices, persist in-aisle prices, and sync catalog edits", async ({
    page,
  }) => {
    await page.goto("/shop");

    const quickAddInput = page.getByPlaceholder(
      "Quick add item (e.g., Paper towels)..."
    );

    // 1. Typing "Heavy Cream" offers catalog autocomplete with receipt-synced $3.69 price from Test 4
    await quickAddInput.fill("Heavy Cream");
    const creamSuggestion = page
      .getByTestId("shop-catalog-suggestion")
      .filter({ hasText: "Heavy Whipping Cream" })
      .first();
    await expect(creamSuggestion).toBeVisible();
    await expect(creamSuggestion).toContainText("$3.69");
    await creamSuggestion.click();

    const creamRow = page
      .getByRole("button", { name: "Check Heavy Whipping Cream" })
      .locator("..");
    await expect(creamRow).toBeVisible();
    await expect(creamRow).toContainText("$3.69");
    await expect(creamRow).not.toContainText("$0.00");

    // 2. Adding an unknown item shows "Unpriced" instead of $0.00
    await quickAddInput.fill("Birthday Candles");
    await page.getByLabel("Add manual item").click();

    const candlesRow = page
      .getByRole("button", { name: "Check Birthday Candles" })
      .locator("..");
    await expect(candlesRow).toBeVisible();
    await expect(candlesRow.getByRole("button", { name: "Unpriced" })).toBeVisible();
    await expect(candlesRow).not.toContainText("$0.00");

    // 3. Tapping Unpriced and setting $3.49 persists to the store catalog
    await candlesRow.getByRole("button", { name: "Unpriced" }).click();
    await page.getByLabel("Unit Price ($)").fill("3.49");
    await page.getByRole("button", { name: "Save Update" }).click();
    await expect(page.getByText("Edit In-Aisle Details")).toBeHidden();
    await expect(candlesRow).toContainText("$3.49");

    // 4. Deleting and re-adding "Birthday Candles" restores $3.49 automatically
    await page.getByRole("button", { name: "Delete Birthday Candles" }).click();
    await expect(
      page.getByRole("button", { name: "Check Birthday Candles" })
    ).toBeHidden();

    await page.reload();
    await quickAddInput.fill("Birthday Candles");
    await quickAddInput.press("Escape");
    await page.getByLabel("Add manual item").click();

    const readdedCandlesRow = page
      .getByRole("button", { name: "Check Birthday Candles" })
      .locator("..");
    await expect(readdedCandlesRow).toBeVisible();
    await expect(readdedCandlesRow).toContainText("$3.49");

    // 5. Updating Birthday Candles price in Settings propagates to active Shop list
    await page.goto("/settings");
    await page.getByPlaceholder("Filter catalog...").fill("Birthday Candles");
    const candlesPriceInput = page.getByLabel("Price for Birthday Candles");
    await expect(candlesPriceInput).toHaveValue("3.49");
    await candlesPriceInput.fill("4.25");
    await candlesPriceInput.blur();
    await expect(page.getByText("Updated store item price")).toBeVisible();

    await page.goto("/shop");
    await expect(
      page.getByRole("button", { name: "Check Birthday Candles" }).locator("..")
    ).toContainText("$4.25");
  });
});

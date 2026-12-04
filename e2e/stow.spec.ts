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
      .getByPlaceholder("Add staple or spice (e.g., Heavy Cream)...")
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
    await expect(page.getByText("+ 1 unpriced ingredient")).toBeVisible();
    await expect(page.getByText("$22.15")).toBeVisible();

    await page.getByRole("button", { name: "+ Price toasted sesame seeds" }).click();
    const modal = page.locator("form").filter({ hasText: "Save & Recalculate" });
    await modal.locator('input[type="number"]').nth(0).fill("2.49");
    await modal.locator('input[type="number"]').nth(1).fill("1");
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
});

import { test, expect } from "@playwright/test";

test.describe("LifeAdmin smoke tests", () => {
  test("app loads and shows dashboard", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/LifeAdmin/i);
    await expect(page.locator("body")).toBeVisible();
  });

  test("navigation sidebar works", async ({ page }) => {
    await page.goto("/");
    // Skip onboarding if present.
    const skipBtn = page.getByRole("button", { name: "Skip setup" });
    try {
      await skipBtn.waitFor({ state: "visible", timeout: 5000 });
      await skipBtn.click();
    } catch {
      // Onboarding not present (already onboarded).
    }
    const link = page.getByRole("link", { name: "Documents" });
    await link.waitFor({ state: "visible", timeout: 10000 });
    await link.click();
    await expect(page).toHaveURL(/documents/, { timeout: 10000 });
  });

  test("search palette opens with Ctrl+K", async ({ page }) => {
    await page.goto("/");
    const skipBtn = page.getByRole("button", { name: "Skip setup" });
    try {
      await skipBtn.waitFor({ state: "visible", timeout: 5000 });
      await skipBtn.click();
    } catch {
      // Onboarding not present.
    }
    await page.keyboard.press("Control+k");
    await expect(page.getByPlaceholder(/e.g. when does my insurance expire/i)).toBeVisible();
  });

  test("settings page renders", async ({ page }) => {
    await page.goto("/settings");
    await expect(page.getByText("Settings")).toBeVisible();
  });

  test("vault page renders", async ({ page }) => {
    await page.goto("/vault");
    await expect(page.getByText(/Personal Vault/i)).toBeVisible();
  });
});
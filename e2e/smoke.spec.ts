import { expect, test } from "@playwright/test";

const ADMIN_EMAIL = "e2e@example.com";
const ADMIN_PASSWORD = "e2e-password-123";

async function signIn(page: import("@playwright/test").Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Вход администратора" })).toBeVisible();
  await page.getByLabel("Email").fill(ADMIN_EMAIL);
  await page.getByLabel("Пароль").fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Войти" }).click();
}

test("rejects a wrong administrator password", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Вход администратора" })).toBeVisible();

  await page.getByLabel("Email").fill(ADMIN_EMAIL);
  await page.getByLabel("Пароль").fill("definitely-wrong");
  await page.getByRole("button", { name: "Войти" }).click();

  await expect(page.getByRole("alert")).toHaveText("Неверный email или пароль.");
});

test("signs the administrator in and renders the dashboard", async ({ page }) => {
  await signIn(page);

  await expect(page.getByRole("navigation")).toContainText("Рабочий стол");
  await expect(page.getByText("Демо-баланс").first()).toBeVisible();
  await expect(page.getByText("Машина времени").first()).toBeVisible();
});

test("navigates to the demo journal section", async ({ page }) => {
  await signIn(page);

  const navigation = page.getByRole("navigation");
  await navigation.getByRole("button", { name: /Журнал/u }).click();

  await expect(page.locator("#demo-journal")).toBeVisible();
  await expect(page.locator("#demo-journal")).toContainText("Журнал");
});

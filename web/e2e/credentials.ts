// Public test-only credentials. The Playwright server receives generated hashes.
import { expect, type Page } from "@playwright/test";
import type { Role } from "../src/shared/api-contract";

export const browserPasswords = {
  child: "mochaa-test-child-credentials",
  parent: "mochaa-test-parent-credentials",
} satisfies Record<Role, string>;

export async function submitLogin(page: Page, role: Role, password = browserPasswords[role]) {
  await page.getByRole("radio", { name: role === "child" ? "子ども" : "保護者" }).check();
  await page.getByLabel("パスワード").fill(password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
}

export async function loginAs(page: Page, role: Role) {
  await page.goto("/login");
  await submitLogin(page, role);
  await expect(page).toHaveURL(role === "child" ? /\/room$/ : /\/parent\/history$/);
}

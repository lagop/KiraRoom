/**
 * The updated terms (terms-acceptance-modal.tsx) keep the panel out of
 * reach until they are accepted: also with the keyboard. As a layer on top
 * of the page, Tab went on to the menu behind it and Enter used it.
 *
 * Same servers and variables as booking-flow.spec.ts. The new salon has
 * accepted the terms at signup, so the panel's question is answered here.
 */
import { expect, request, test } from "@playwright/test";

const API_URL = (process.env.API_URL ?? "http://localhost:3001/api/v1").replace(/\/+$/, "");

test("the panel cannot be used with the keyboard until the new terms are accepted", async ({ page }) => {
  const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  // Made up for this run; the salon exists only in the test database.
  const owner = { email: `e2e-terms-${runId}@example.com`, password: `E2e-${runId}-pass` };
  const api = await request.newContext();
  const signup = await api.post(`${API_URL}/auth/register`, {
    data: {
      ...owner,
      salonName: `E2E Terms ${runId}`,
      phone: "+34600000000",
      ownerName: "Olga Propietaria",
      acceptTerms: true,
      language: "es",
      timezone: "Europe/Madrid",
    },
  });
  expect(signup.ok(), await signup.text()).toBeTruthy();

  await page.route("**/auth/terms", (route) =>
    route.fulfill({ json: { required: true, version: "e2e", lastUpdated: "1 de enero de 2027" } }),
  );
  let accepted = 0;
  await page.route("**/auth/terms/accept", (route) => {
    if (route.request().method() === "POST") accepted++;
    return route.fulfill({ json: { accepted: true, version: "e2e" } });
  });

  await page.goto("/login");
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Contraseña").fill(owner.password);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await page.waitForURL(/\/dashboard/);

  const dialog = page.getByRole("dialog", { name: "Hemos actualizado los términos" });
  await expect(dialog).toBeVisible();
  const accept = dialog.getByRole("button", { name: "Aceptar" });

  await test.step("Tab never reaches the page behind", async () => {
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press("Tab");
      const where = await page.evaluate(() => {
        const at = document.activeElement;
        // On the body, the focus is at the browser's own controls.
        return !at || at === document.body || !!at.closest("dialog") ? "" : at.outerHTML.slice(0, 200);
      });
      expect(where, `Tab ${i + 1}`).toBe("");
    }
  });

  await test.step("Escape does not close it", async () => {
    for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    expect(accepted).toBe(0);
  });

  await test.step("ticked and accepted, the panel is back", async () => {
    await expect(accept).toBeDisabled();
    await dialog.getByRole("checkbox").check();
    await accept.click();
    await expect(dialog).toHaveCount(0);
    expect(accepted).toBe(1);
  });
});

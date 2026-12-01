import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { fakeApi } from "./fake-api.ts";

async function prepared(page: Page) {
  const api = await fakeApi(page);
  await page.goto("/patients/p1");
  await page.getByRole("tab", { name: "Brief" }).click();
  await page.getByRole("button", { name: "Prepare brief" }).click();
  await expect(page.getByText("Latest blood pressure is above goal.")).toBeVisible();
  return api;
}
const runs = (api: { requests: string[] }) => api.requests.filter((r) => r.startsWith("POST") && r.endsWith("/brief")).length;
const violations = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`);

test.describe("pre-visit brief", () => {
  test("each Open in chart destination, and Back returns without preparing again", async ({ page }) => {
    const api = await prepared(page);
    const destinations = [
      { source: "Source 2: blood pressure, 2 Nov 2026", url: /tab=trends&vital=bp/ },
      { source: "Source 3: Lisinopril, 10 mg daily (prescribed)", url: /tab=summary/ },
      { source: "Source 4: Influenza vaccine, 5 Oct 2026", url: /tab=history&.*section=immunizations/ },
    ];
    for (const { source, url } of destinations) {
      await page.getByRole("button", { name: source }).first().click();
      await page.getByRole("dialog").getByRole("button", { name: "Open in chart" }).click();
      await expect(page).toHaveURL(url);
      await page.goBack();
      await expect(page.getByText("Latest blood pressure is above goal.")).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
    expect(runs(api)).toBe(1);
  });

  test("keyboard only: Enter opens a source, Esc closes it and returns focus to the chip", async ({ page }) => {
    await prepared(page);
    const chip = page.getByRole("button", { name: "Source 1: blood pressure, 3 Mar 2026" });
    await chip.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("button", { name: "Open in chart" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(chip).toBeFocused();
  });

  test("on a phone there is no sideways scrolling and a source comes up from the bottom", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await prepared(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Source 1: blood pressure, 3 Mar 2026" }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("button", { name: "Open in chart" })).toBeVisible();
    // Anchored to the bottom edge once its transition has finished.
    await expect.poll(async () => Math.round(await sheet.evaluate((el) => window.innerHeight - el.getBoundingClientRect().bottom))).toBe(0);
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`no accessibility violations in ${scheme} mode (before, ready and with a source open)`, async ({ page }) => {
      await fakeApi(page);
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await page.goto("/patients/p1?tab=brief");
      await expect(page.getByRole("button", { name: "Prepare brief" })).toBeVisible();
      expect(await violations(page)).toEqual([]);
      await page.getByRole("button", { name: "Prepare brief" }).click();
      await expect(page.getByText("Latest blood pressure is above goal.")).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(await violations(page)).toEqual([]);
      await page.getByRole("button", { name: "Source 1: blood pressure, 3 Mar 2026" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      expect(await violations(page)).toEqual([]);
    });
  }
});

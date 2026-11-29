// The chart screen shows what expected.json says, for each phase 7 case.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import type { Case } from "../../../scripts/seed/cases.ts";

const file = fileURLToPath(new URL("../../../scripts/seed/out/expected.json", import.meta.url));
if (!existsSync(file)) throw new Error("Run `bun run seed:manifest` first");
const { cases } = JSON.parse(readFileSync(file, "utf8")) as { cases: Pick<Case, "name" | "phase" | "patientId" | "expect">[] };

const VITAL_LABELS = { bp: "Blood pressure", heartRate: "Heart rate", temperature: "Temperature", respiration: "Respiration", spo2: "SpO₂" };

for (const c of cases.filter((x) => x.phase === 7 && (!process.env.BASELINE_ONLY || x.name.startsWith("baseline-")))) {
  test(c.name, async ({ page }) => {
    const e = c.expect;
    await page.goto(`/patients/${c.patientId}`);
    const heading = page.getByRole("heading", { level: 2 });
    await expect(heading).toBeVisible();
    if (e.displayName) await expect(heading).toHaveText(e.displayName);

    for (const [kind, want] of Object.entries(e.vitals ?? {})) {
      const card = page.getByRole("button", { name: `${VITAL_LABELS[kind as keyof typeof VITAL_LABELS]} trend` });
      if (want) {
        await expect(card.getByText(want.text, { exact: true })).toBeVisible();
        await expect(card.getByText(want.unit, { exact: true })).toBeVisible();
      } else {
        await expect(card.getByText("No reading")).toBeVisible();
      }
    }
    if (e.conditions) {
      await expect(page.getByRole("heading", { name: `Active conditions (${e.conditions.length})` })).toBeVisible();
      for (const name of e.conditions) await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
    }
    if (e.medications) {
      await expect(page.getByRole("heading", { name: `Active medications (${e.medications.length})` })).toBeVisible();
      for (const m of e.medications) await expect(page.getByRole("listitem").filter({ hasText: m.name }).filter({ hasText: m.source })).not.toHaveCount(0);
    }
    if (e.pastConditions) {
      await page.getByRole("tab", { name: "Full history" }).click();
      for (const name of e.pastConditions) await expect(page.getByText(name, { exact: true })).toBeVisible();
    }
  });
}

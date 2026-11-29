// A captioned walkthrough of the synthetic test patients, for clinical and product
// viewers. Writes demo/out/: the video, a voiceover script timed to it, and one
// still per scene for checking. Read-only: any request that isn't a GET is blocked.
// Each caption appears only after what it describes is on screen.
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";

const OUT = fileURLToPath(new URL("./out/", import.meta.url));
const SIZE = { width: 1280, height: 720 };

test("record the demo", async ({ browser, baseURL }) => {
  mkdirSync(`${OUT}stills`, { recursive: true });
  const context = await browser.newContext({
    baseURL,
    viewport: SIZE,
    colorScheme: "light",
    recordVideo: { dir: `${OUT}raw`, size: SIZE },
  });
  await context.route("**/api/**", (route) => (route.request().method() === "GET" ? route.continue() : route.abort()));
  context.setDefaultTimeout(20_000);
  const page = await context.newPage();
  const started = Date.now();
  const script: { at: number; title: string; say: string }[] = [];

  /** Shows the caption and holds long enough to read the voiceover line aloud. */
  async function scene(title: string, caption: string, say: string, ...highlight: Locator[]) {
    for (const target of highlight) {
      await expect(target).toBeVisible();
      await target.evaluate((el) => {
        el.setAttribute("data-demo-mark", "");
        (el as HTMLElement).style.outline = "3px solid #f59f00";
        (el as HTMLElement).style.outlineOffset = "3px";
      });
    }
    await overlay(page, title, caption);
    script.push({ at: (Date.now() - started) / 1000, title, say });
    // About 2.6 spoken words a second, plus a breath.
    await page.waitForTimeout(Math.max(4500, (say.split(/\s+/).length / 2.6) * 1000 + 600));
    await page.screenshot({ path: `${OUT}stills/${String(script.length).padStart(2, "0")}.png` });
    await page.evaluate(() => {
      for (const el of document.querySelectorAll<HTMLElement>("[data-demo-mark]")) {
        el.style.outline = "";
        el.removeAttribute("data-demo-mark");
      }
    });
  }

  /** Moves within the app without a reload, so the video doesn't flash white. */
  async function go(path: string) {
    await page.evaluate(() => document.getElementById("demo-caption")?.remove());
    await page.evaluate((to) => {
      history.pushState({}, "", to);
      dispatchEvent(new PopStateEvent("popstate"));
    }, path);
  }
  async function chart(id: string, name: string) {
    await go(`/patients/pas-${id}`);
    await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Active medications/ })).toBeVisible();
  }
  const card = (label: string) => page.getByRole("button", { name: `${label} trend` });
  const heading = () => page.getByRole("heading", { level: 2 });
  const list = () => page.getByRole("region", { name: "Patient list" });
  async function search(text: string) {
    const box = page.getByRole("textbox", { name: "Search patients by name" });
    await box.click();
    await box.fill("");
    await box.pressSequentially(text, { delay: 70 });
    // A focused box keeps its text on later screens.
    await box.blur();
  }

  await page.goto("/patients");
  await expect(list()).toBeVisible();
  await scene(
    "Patient app",
    "How the app handles messy, incomplete and conflicting records. All patients shown are synthetic.",
    "This is a patient app for clinicians, built on a FHIR server. Real records are messy, so here is how it handles that. Every patient you will see is synthetic.",
  );

  await search("Zzcase Birth");
  await expect(list().getByText("Zzcase, Birth Missing")).toBeVisible();
  await expect(list().getByText("Zzcase, Birth Year")).toBeVisible();
  await scene(
    "Incomplete birth dates",
    "A year only, a year and month, or nothing: each is shown as recorded, never filled in.",
    "Search works as you type. Test patients are named Z Z case. These have incomplete birth dates: only a year, only a month, or none at all. The app shows what was recorded and does not invent the rest.",
    list().getByRole("table"),
  );

  await search("O'Zzcase");
  await expect(list().getByText("O'Zzcase-Núñez, Zoë")).toBeVisible();
  await scene(
    "Names",
    "Apostrophes, hyphens and accented letters display and search correctly.",
    "Names with apostrophes, hyphens and accents display correctly, and can be found by searching.",
    list().getByText("O'Zzcase-Núñez, Zoë"),
  );

  await chart("name-missing", "Unnamed patient");
  await scene("Missing name", "A record with no name is labelled clearly and its chart still opens.", "Even a record with no name at all is labelled clearly, and its chart still opens.", heading());

  await chart("vitals-all", "Zzcase, All Vitals");
  await scene(
    "The chart at a glance",
    "Latest vital signs, each with its date and age, then active conditions and medications.",
    "The chart opens on a summary. The latest of each vital sign, with its date and how old it is, then active conditions and medications.",
    page.getByRole("region", { name: "Latest vital signs" }),
  );

  await chart("brief-sparse", "Zzcase, Brief Sparse");
  await expect(card("Blood pressure").getByText("old reading")).toBeVisible();
  await scene("Old readings", "Old readings are flagged. Missing ones say “No reading”, never a blank.", "This blood pressure is more than two years old. It is flagged as old, and anything missing says no reading.", card("Blood pressure"));

  await chart("bp-180-120", "Zzcase, Bp 180 120");
  await expect(card("Blood pressure").getByText("Review now")).toBeVisible();
  await scene("Blood pressure flags", "180/120 or higher is marked “Review now”, with an icon and words as well as color.", "Blood pressure of one eighty over one twenty or higher is marked review now.", card("Blood pressure"));
  await chart("bp-140-90", "Zzcase, Bp 140 90");
  await expect(card("Blood pressure").getByText("Above goal")).toBeVisible();
  await scene("Blood pressure flags", "140/90 or higher is marked “Above goal”.", "From one forty over ninety, it is marked above goal. These flags support clinical judgment, they do not replace it.", card("Blood pressure"));

  await chart("temp-fahrenheit", "Zzcase, Fahrenheit");
  await expect(card("Temperature").getByText("38", { exact: true })).toBeVisible();
  await scene("Units", "Recorded as 100.4 °F, shown as 38 °C.", "This temperature was recorded as one hundred point four Fahrenheit. It is shown as thirty eight Celsius, consistent with everyone else.", card("Temperature"));

  await chart("vitals-retracted", "Zzcase, Retracted");
  await expect(card("Blood pressure").getByText("120/80", { exact: true })).toBeVisible();
  await scene(
    "Retracted readings",
    "A newer 200/130 marked “entered in error” is ignored. The last valid reading is shown.",
    "This record has a newer blood pressure of two hundred over one thirty, marked as entered in error. The app ignores it and shows the last valid reading.",
    card("Blood pressure"),
  );

  await chart("vital-beyond-page", "Zzcase, Beyond Page");
  await expect(card("Temperature").getByText("36.6", { exact: true })).toBeVisible();
  await scene("Busy records", "55 newer heart rates don't hide the one older temperature.", "Here, fifty five heart rate readings are newer than the only temperature. The temperature is still found.", card("Temperature"));
  await card("Heart rate").click();
  await expect(page.getByRole("table", { name: "Heart rate readings" })).toBeVisible();
  await scene("Trends", "One click on a vital sign opens its trend and every reading behind it.", "One click on a vital sign opens its trend over time, with a table of the readings, and earlier ones load on request.");

  await chart("condition-statuses", "Zzcase, Condition Statuses");
  await expect(page.getByRole("heading", { name: "Active conditions (3)" })).toBeVisible();
  await scene(
    "Condition status",
    "Only current problems are listed as active, including recurrences and relapses.",
    "Active conditions include recurrences and relapses. Conditions that were refuted or entered in error are left out.",
    page.getByRole("heading", { name: "Active conditions (3)" }),
  );
  await chart("brief-dose-conflict", "Zzcase, Brief Dose");
  await expect(page.getByRole("heading", { name: "Active medications (2)" })).toBeVisible();
  await scene(
    "Conflicting medication records",
    "Prescribed 10 mg, reported 20 mg. Both are shown, labelled by source, never merged.",
    "The prescription says lisinopril ten milligrams. The reported medication says twenty. The app shows both, labelled prescribed and reported, so the clinician can ask.",
    page.getByRole("listitem").filter({ hasText: "10 mg once daily" }),
    page.getByRole("listitem").filter({ hasText: "20 mg once daily" }),
  );

  await chart("brief-long-history", "Zzcase, Brief Long");
  await go("/patients/pas-brief-long-history?tab=history&section=immunizations");
  // Room to scroll the end of the list clear of the caption.
  await page.addStyleTag({ content: "main { padding-bottom: 200px !important }" });
  const centre = (target: Locator) => target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const more = page.getByRole("button", { name: "Load more" });
  await expect(more).toBeVisible();
  await centre(more);
  await scene("Long histories", "Long lists load in pages, and say when there is more.", "Long histories load a page at a time, and the app makes it clear when there is more to see.", more);
  await more.click();
  const all = page.getByText("25 records · all loaded");
  await centre(all);
  await scene("Long histories", "All 25 records loaded.", "Now all twenty five are loaded, and it says so.", all);

  await go("/patients");
  await page.evaluate(() => scrollTo(0, 0));
  await page.getByRole("button", { name: "New patient" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog").locator("[aria-invalid='true']").first()).toBeVisible();
  await scene("Safer data entry", "Missing required details are caught before anything is saved.", "When adding a patient, missing details are caught before anything is saved.");
  await page.getByRole("button", { name: "Cancel" }).click();

  await expect(list()).toBeVisible();
  await scene(
    "Patient app",
    "Shows what was recorded, says what is missing, and keeps sources distinct.",
    "In short: it shows what was recorded, says what is missing, and keeps sources distinct. Thanks for watching.",
  );

  const video = page.video()!;
  await context.close();
  await video.saveAs(`${OUT}patient-app-demo.webm`);

  const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  writeFileSync(
    `${OUT}voiceover.md`,
    `# Patient app demo: voiceover script\n\nStart each line at its time. The video already has captions.\n\n${script.map((l) => `**${clock(l.at)} ${l.title}**\n${l.say}\n`).join("\n")}`,
  );
});

/** A caption bar along the bottom. It sits outside the app's root and ignores the mouse. */
async function overlay(page: Page, title: string, caption: string) {
  await page.evaluate(
    ([t, c]) => {
      document.getElementById("demo-caption")?.remove();
      const bar = document.createElement("div");
      bar.id = "demo-caption";
      bar.setAttribute("aria-hidden", "true");
      bar.style.cssText =
        "position:fixed;left:50%;bottom:20px;transform:translateX(-50%);width:max-content;max-width:900px;z-index:10000;pointer-events:none;" +
        "background:rgba(16,24,32,.94);color:#fff;border-radius:10px;padding:12px 22px;text-align:center;font-family:system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.25)";
      const head = document.createElement("div");
      head.style.cssText = "font-size:13px;font-weight:600;color:#63e6be;text-transform:uppercase;letter-spacing:.06em";
      head.textContent = t!;
      const body = document.createElement("div");
      body.style.cssText = "font-size:20px;line-height:1.4;margin-top:2px";
      body.textContent = c!;
      bar.append(head, body);
      document.body.append(bar);
    },
    [title, caption],
  );
}

// A five-minute captioned walkthrough of what the app does, for product and clinical
// viewers: list, search, the chart, trends, full history, the brief, then creating and
// editing a patient. Uses the Synthea demo patients (scripts/seed/demo.ts) and writes one
// patient through the app, which it deletes from the FHIR server when it finishes.
// The narration is in capabilities.voiceover.md, one line per scene. With a voiced cut,
// each scene is held for exactly as long as its audio clip:
//   bun demo/voice.ts                                            synthesize the lines (Polly)
//   bunx playwright test -c playwright.demo.config.ts capabilities  record, timed to the audio
//   bun demo/mux.ts                                              add the narration, write the MP4
// Without demo/out/voice/lines.json, scenes are held long enough to read the caption.
// Writes demo/out/capabilities/: the video, timeline.json, voiceover.md and stills.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { readNarration } from "./narration.ts";

const OUT = fileURLToPath(new URL("./out/capabilities/", import.meta.url));
const NARRATION = readNarration(fileURLToPath(new URL("./capabilities.voiceover.md", import.meta.url)));
/** Clip lengths from voice.ts, when the lines have been synthesized and still match the script. */
const VOICE = readVoice(fileURLToPath(new URL("./out/voice/lines.json", import.meta.url)));
const SIZE = { width: 1280, height: 720 };
const NEW = { given: "Elena", family: "Ruiz", edited: "Ruiz Morales" };

/** The only writes the walkthrough makes: create, edit, and preparing a brief. */
const ALLOWED_WRITE = /\/api\/patients(\/[^/]+(\/brief)?)?$/;

test("record the capabilities walkthrough", async ({ browser, baseURL, request }) => {
  // A patient left by an earlier, interrupted run would show up twice in the search.
  const leftover = await request.get(`${baseURL}/api/patients?name=${NEW.family}`).then((r) => r.json());
  expect(leftover.items.filter((p: { displayName: string }) => p.displayName.includes(NEW.given)), "an earlier run left a patient to delete").toEqual([]);

  mkdirSync(`${OUT}stills`, { recursive: true });
  const context = await browser.newContext({ baseURL, viewport: SIZE, colorScheme: "light", recordVideo: { dir: `${OUT}raw`, size: SIZE } });
  await context.route("**/api/**", (route) => {
    const r = route.request();
    return r.method() === "GET" || ALLOWED_WRITE.test(new URL(r.url()).pathname) ? route.continue() : route.abort();
  });
  await context.addInitScript(cursorScript);
  context.setDefaultTimeout(30_000);
  const page = await context.newPage();

  let createdId: string | undefined;
  page.on("response", async (res) => {
    if (res.request().method() === "POST" && new URL(res.url()).pathname === "/api/patients" && res.ok()) createdId = (await res.json()).id;
  });

  const started = Date.now();
  const script: { at: number; title: string; say: string }[] = [];

  /** Shows the caption and holds it for the narration line, or long enough to read the caption. */
  async function scene(title: string, caption: string, ...highlight: Locator[]) {
    const line = NARRATION[script.length];
    expect(line?.title, `scene ${script.length + 1} in capabilities.voiceover.md`).toBe(title);
    const say = line!.say;
    let low = false;
    for (const target of highlight) {
      await expect(target).toBeVisible();
      const box = (await target.boundingBox())!;
      // Only the lower edge of a tall element matters if it fits above the caption.
      if (box.y + box.height > SIZE.height - 130 && box.y > 250) low = true;
      await target.evaluate((el) => {
        el.setAttribute("data-demo-mark", "");
        (el as HTMLElement).style.outline = "3px solid #f59f00";
        (el as HTMLElement).style.outlineOffset = "3px";
      });
    }
    // A caption over the highlighted element moves to the top of the screen.
    await overlay(page, title, caption, low ? "top" : "bottom");
    script.push({ at: (Date.now() - started) / 1000, title, say });
    const clip = VOICE?.[script.length - 1];
    await page.waitForTimeout(clip ? Math.max(2500, clip * 1000 + 300) : Math.max(3200, (caption.split(/\s+/).length / 3.4) * 1000 + 700));
    await page.screenshot({ path: `${OUT}stills/${String(script.length).padStart(2, "0")}.png` });
    await page.evaluate(() => {
      for (const el of document.querySelectorAll<HTMLElement>("[data-demo-mark]")) {
        el.style.outline = "";
        el.removeAttribute("data-demo-mark");
      }
    });
  }

  const hideCaption = () => page.evaluate(() => document.getElementById("demo-caption")?.remove());
  const beat = (ms = 700) => page.waitForTimeout(ms);

  /** Glides the visible cursor to the element, so viewers can follow each click. */
  async function point(target: Locator) {
    await hideCaption();
    await target.scrollIntoViewIfNeeded();
    const box = (await target.boundingBox())!;
    await page.mouse.move(box.x + Math.min(box.width / 2, 60), box.y + box.height / 2, { steps: 12 });
    await beat(250);
  }
  async function click(target: Locator) {
    await point(target);
    await page.mouse.down();
    await page.mouse.up();
    await beat(350);
  }
  async function type(target: Locator, text: string) {
    await click(target);
    await target.press("Control+A");
    await target.pressSequentially(text, { delay: 85 });
    await beat(400);
  }

  const searchBox = () => page.getByRole("textbox", { name: "Search patients by name" });
  const list = () => page.getByRole("region", { name: "Patient list" });
  const heading = () => page.locator("main").getByRole("heading", { level: 2 });
  const card = (label: string) => page.getByRole("button", { name: `${label} trend` });
  const tab = (name: string) => page.getByRole("tab", { name });
  async function search(text: string) {
    await type(searchBox(), text);
    await searchBox().blur();
  }
  async function openFromSearch(text: string, name: string) {
    await search(text);
    const link = list().getByRole("link", { name });
    await expect(link).toBeVisible();
    await click(link);
    await expect(heading()).toHaveText(name);
    await expect(page.getByRole("region", { name: "Latest vital signs" }).or(page.getByText("Couldn't load vital signs"))).toBeVisible();
  }

  try {
    // ── The patient list ──────────────────────────────────────────────
    await page.goto("/patients");
    await expect(list().getByRole("link").first()).toBeVisible();
    await page.mouse.move(640, 400);
    await scene(
      "Patient app",
      "A practitioner's view of patients on a FHIR R4 server. Every patient shown is synthetic, generated with Synthea.",
    );
    await scene(
      "All patients",
      "Every patient on the server, with name, gender and date of birth. Age is worked out for you.",
      list().locator("thead"),
    );

    await point(list());
    // Scrolls until the last page has loaded; how many turns that takes depends on the server.
    const end = list().getByText(/patients · end of list/);
    for (let i = 0; i < 80 && !(await end.isVisible()); i++) {
      await page.mouse.wheel(0, 700);
      await beat(180);
    }
    await expect(end).toBeVisible();
    await scene("All patients", "One scrolling list: more patients load as you scroll. No page buttons to click.", end);
    await list().evaluate((el) => el.scrollTo({ top: 0, behavior: "smooth" }));
    await beat(900);

    // ── Search ────────────────────────────────────────────────────────
    await hideCaption();
    await page.keyboard.press("/");
    await expect(searchBox()).toBeFocused();
    await searchBox().pressSequentially("dick", { delay: 110 });
    await expect(list().getByRole("link", { name: "Dicki, Keshia Cherly" })).toBeVisible();
    await searchBox().blur();
    await scene(
      "Search by name",
      "Press / from any screen and type. Results update as you type, matching any part of a name.",
      list().locator("tbody"),
    );

    // ── The chart ─────────────────────────────────────────────────────
    const keshia = list().getByRole("link", { name: "Dicki, Keshia Cherly" });
    await point(keshia);
    await beat(700); // hovering starts loading the chart
    await page.mouse.down();
    await page.mouse.up();
    await expect(heading()).toHaveText("Dicki, Keshia Cherly");
    await expect(page.getByRole("heading", { name: /^Active medications/ })).toBeVisible();
    await scene(
      "One click to the chart",
      "Hovering a name starts loading the chart, so it opens as soon as you click.",
      page.locator("main h2").locator(".."),
    );
    await scene(
      "Latest vital signs",
      "All five vital signs, each with when it was taken and how long ago.",
      page.getByRole("region", { name: "Latest vital signs" }),
    );
    await scene(
      "Flags that don't rely on color",
      "152/94 is marked “Above goal” with an icon and words, not color alone.",
      card("Blood pressure"),
    );
    await scene(
      "Old readings",
      "This oxygen saturation is from 2020. It's marked as an old reading so it isn't taken for today's.",
      card("SpO₂"),
    );
    await scene(
      "Conditions and medications",
      "Active conditions with onset dates, and active medications with their dose.",
      page.getByRole("heading", { name: /^Active conditions/ }).locator(".."),
      page.getByRole("heading", { name: /^Active medications/ }).locator(".."),
    );
    const meds = page.getByRole("heading", { name: /^Active medications/ }).locator("..");
    await meds.getByText("1 tablet once daily").scrollIntoViewIfNeeded();
    await scene(
      "Records that disagree",
      "Prescribed: one tablet. Reported by the patient: two. Both are shown and labelled by source, never merged.",
      meds.getByRole("listitem").filter({ hasText: "1 tablet once daily" }),
      meds.getByRole("listitem").filter({ hasText: "2 tablets once daily" }),
    );

    // ── Trends ────────────────────────────────────────────────────────
    await page.evaluate(() => scrollTo({ top: 0, behavior: "smooth" }));
    await beat(600);
    await click(card("Blood pressure"));
    await expect(page.getByRole("table", { name: "Blood pressure readings" })).toBeVisible();
    await beat(1200); // the chart is loaded on demand
    await scene("Trends", "One click on a vital sign opens its trend, with every reading in a table below.");
    await click(page.getByRole("radiogroup", { name: "Vital sign" }).getByText("Heart rate"));
    await expect(page.getByRole("table", { name: "Heart rate readings" })).toBeVisible();
    await beat(1000);

    // ── Full history ──────────────────────────────────────────────────
    await click(tab("Full history"));
    await expect(page.getByRole("list", { name: "Resolved conditions" })).toBeVisible();
    await scene(
      "Full medical history",
      "Resolved conditions, past medications, allergies, encounters, procedures and immunizations, each with status and date.",
    );
    await click(page.getByRole("combobox", { name: "Show" }));
    await beat(900);
    await click(page.getByRole("option", { name: "Allergies" }));
    await expect(page.getByRole("list", { name: "Allergies" })).toBeVisible();

    // ── The pre-visit brief ───────────────────────────────────────────
    const briefPart = (name: RegExp) => page.locator("section").filter({ has: page.getByRole("heading", { name }) });
    const briefLine = (text: string) => page.getByRole("listitem").filter({ hasText: text });
    const centre = async (target: Locator) => {
      await target.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
      await beat(700);
    };
    const top = async () => {
      await page.evaluate(() => scrollTo({ top: 0, behavior: "smooth" }));
      await beat(600);
    };

    await click(tab("Brief"));
    await expect(page.getByRole("button", { name: "Prepare brief" })).toBeVisible();
    await scene(
      "Pre-visit brief",
      "Before a visit, the brief reads the whole record and sums up what matters. It runs only when asked.",
      page.getByRole("button", { name: "Prepare brief" }).locator("xpath=ancestor::div[contains(@class,'mantine-Stack-root')][1]"),
    );
    await click(page.getByRole("button", { name: "Prepare brief" }));
    await expect(page.getByRole("heading", { name: /^Changed since/ })).toBeVisible();
    await beat(600);
    await scene(
      "Pre-visit brief",
      "Ready in a moment, stamped with when it was prepared. Written by fixed rules, not AI, so every line can be checked.",
      page.getByRole("heading", { name: "Pre-visit brief" }).locator(".."),
      page.getByText("Check sources. Supports, doesn't replace, clinical judgment."),
    );
    await scene(
      "What changed",
      "“Changed since” starts at her last visit, 25 Aug 2026: a higher blood pressure, a new condition, a new medicine, a new allergy.",
      briefPart(/^Changed since/),
    );
    await scene(
      "What changed",
      "Each change shows the old value next to the new one, so the trend is clear at a glance.",
      briefLine("Blood pressure is now 152/94"),
    );
    await centre(briefPart(/^Open items/));
    await scene(
      "Open items",
      "Open items: what needs attention today, whenever it was recorded.",
      briefPart(/^Open items/),
    );
    await scene(
      "Open items",
      "Her blood pressure is above goal, and lisinopril is recorded two ways: prescribed one tablet, reported two.",
      briefLine("is above goal"),
      briefLine("is recorded two ways"),
    );
    await scene(
      "Open items",
      "Every active allergy, with reactions. Shellfish, with anaphylaxis, is listed first.",
      briefPart(/^Open items/).getByRole("listitem").filter({ hasText: "Allergies: Shellfish" }),
    );
    await centre(briefPart(/^Consider asking/));
    await scene(
      "Consider asking",
      "Questions to ask, drawn from the gaps: which dose she takes, whether she takes her medicines, and the ibuprofen.",
      briefPart(/^Consider asking/),
    );

    await top();
    const chip = page.getByRole("button", { name: /^Source 1:/ });
    await click(chip);
    await expect(page.getByRole("button", { name: "Open in chart" })).toBeVisible();
    await scene(
      "Every line has a source",
      "Each number is a record behind the line. Click it to see the record and its date.",
      page.getByRole("dialog"),
    );
    await click(page.getByRole("button", { name: "Open in chart" }));
    await expect(page).not.toHaveURL(/tab=brief/);
    await expect(page.getByRole("table", { name: "Blood pressure readings" })).toBeVisible();
    await beat(1200);
    await scene("Every line has a source", "“Open in chart” goes straight to that reading among all the others.");
    await click(tab("Brief"));
    await expect(page.getByRole("button", { name: "Prepare again" })).toBeVisible();
    await scene(
      "Every line has a source",
      "Back on the brief, it's still there. It's kept while you move around the chart, until you prepare it again.",
      page.getByRole("button", { name: "Prepare again" }),
    );

    // ── Other patients, other gaps ────────────────────────────────────
    await openFromSearch("hansen", "Hansen, Adolph Courtney");
    await expect(card("Blood pressure").getByText("Review now")).toBeVisible();
    await scene(
      "Urgent readings",
      "186/122 is marked “Review now”. No oxygen saturation on file reads “No reading”, never a blank.",
      card("Blood pressure"),
      card("SpO₂"),
      card("Temperature"),
    );
    await click(tab("Brief"));
    await click(page.getByRole("button", { name: "Prepare brief" }));
    await expect(briefLine("needs review now")).toBeVisible();
    await scene(
      "Pre-visit brief",
      "His brief leads with the jump to 186/122 and a faster heart rate, flags it for review now, and notes his flu shot.",
      briefPart(/^Changed since/),
      briefLine("needs review now"),
    );

    await openFromSearch("rowe", "Rowe, Noel Belen");
    await scene(
      "Complex patients",
      "Noel Rowe, 85: 24 active conditions and 10 active medications, all on one screen.",
      page.getByRole("heading", { name: /^Active medications/ }).locator(".."),
    );
    await click(tab("Full history"));
    await click(page.getByRole("combobox", { name: "Show" }));
    await click(page.getByRole("option", { name: "Encounters" }));
    const more = page.getByRole("button", { name: "Load more" });
    await expect(more).toBeVisible();
    await page.addStyleTag({ content: "main { padding-bottom: 160px !important }" });
    await more.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
    await beat(900);
    await scene("Long histories", "136 encounters load a page at a time, and the list says when there's more.", more);
    await click(more);
    await expect(more.or(page.getByText(/records · all loaded/))).toBeVisible();
    await beat(1200);
    await page.evaluate(() => scrollTo({ top: 0, behavior: "smooth" }));
    await beat(600);

    await openFromSearch("larkin", "Larkin, Theo Leif");
    await scene(
      "Deceased patients",
      "Theo Larkin died in 2023. It's shown at the top, his age stops at death, and his readings are marked old.",
      page.locator("main h2").locator(".."),
    );
    await click(tab("Brief"));
    await click(page.getByRole("button", { name: "Prepare brief" }));
    await expect(page.getByText(/This record says the patient died/)).toBeVisible();
    await scene(
      "Pre-visit brief",
      "For a deceased patient, the brief warns first, says the record has little recent data, and asks no questions.",
      page.getByText(/This record says the patient died/),
      page.getByText("This record has little recent data."),
    );

    await openFromSearch("hand", "Hand, Latanya");
    await scene(
      "Incomplete records",
      "Transferred with only a birth year: shown as 1983, never filled in with a made-up day.",
      page.locator("main h2").locator(".."),
    );
    await scene(
      "Units",
      "Her temperature was recorded as 101.3 °F. It's shown as 38.5 °C, like everyone else's.",
      card("Temperature"),
    );

    // ── Create a patient ──────────────────────────────────────────────
    await click(page.getByRole("link", { name: "Patients" }).first());
    await searchBox().fill("");
    await expect(list()).toBeVisible();
    await click(page.getByRole("button", { name: "New patient" }));
    const drawer = page.getByRole("dialog");
    await expect(drawer.getByLabel(/Family name/)).toBeFocused();
    await click(drawer.getByRole("button", { name: "Save" }));
    await expect(drawer.locator("[aria-invalid='true']").first()).toBeVisible();
    await scene("New patient", "One form, opened beside the list. Missing details are caught before anything is sent.");

    await type(drawer.getByLabel("Given name"), NEW.given);
    await type(drawer.getByLabel(/Family name/), NEW.family);
    const gender = drawer.getByRole("radiogroup", { name: "Gender" });
    await click(gender.getByText("Female"));
    await scene(
      "Valid gender values",
      "Gender offers only FHIR's four values: male, female, other and unknown. Nothing to mistype.",
      gender,
    );

    const dob = drawer.getByLabel(/Date of birth/);
    await click(dob);
    await expect(page.locator("[data-calendar]")).toBeVisible();
    await scene("No future dates", "The date picker greys out the future, so it can't be picked.", page.locator("[data-calendar]"));
    // Escape would close the drawer as well as the calendar.
    await click(drawer.getByRole("heading", { name: "New patient" }));
    await expect(page.locator("[data-calendar]")).toBeHidden();
    await type(dob, "2027-03-14");
    await page.keyboard.press("Tab");
    await click(drawer.getByRole("button", { name: "Save" }));
    const dobError = drawer.getByText("Date of birth can't be in the future").or(drawer.getByText("Enter a real date as YYYY-MM-DD"));
    await expect(dobError).toBeVisible();
    // A failed save puts focus back in the date field, which reopens the calendar over the message.
    await click(drawer.getByRole("heading", { name: "New patient" }));
    await expect(page.locator("[data-calendar]")).toBeHidden();
    await expect(dob).toHaveValue("2027-03-14");
    await scene("No future dates", "Typing a future date is refused too, with a clear message. The server checks the same rules.", dob.locator("xpath=ancestor::div[contains(@class,'mantine-InputWrapper-root')][1]"));

    await type(dob, "1988-03-14");
    await page.keyboard.press("Tab");
    await click(drawer.getByRole("button", { name: "Save" }));
    await expect(page.getByText("Patient created")).toBeVisible();
    await scene("Saved to the FHIR server", "Saved to the FHIR server in one click, and the list refreshes.");

    await search(NEW.family.toLowerCase());
    const created = list().getByRole("link", { name: `${NEW.family}, ${NEW.given}` });
    await expect(created).toBeVisible();
    await click(created);
    await expect(heading()).toHaveText(`${NEW.family}, ${NEW.given}`);
    await expect(page.getByText("No reading")).toHaveCount(5);
    await scene(
      "Empty charts",
      "A new patient has no records yet. Every vital says “No reading” and every list “None recorded”.",
      page.getByRole("region", { name: "Latest vital signs" }),
    );

    // ── Edit a patient ────────────────────────────────────────────────
    await click(page.getByRole("button", { name: "Edit" }));
    await expect(drawer.getByLabel(/Family name/)).toHaveValue(NEW.family);
    await type(drawer.getByLabel(/Family name/), NEW.edited);
    await type(dob, "1988-04-13");
    await page.keyboard.press("Tab");
    await click(drawer.getByRole("button", { name: "Save" }));
    await expect(page.getByText("Patient saved")).toBeVisible();
    await expect(heading()).toHaveText(`${NEW.edited}, ${NEW.given}`);
    await scene(
      "Edit a patient",
      "Saved back to the FHIR server. If someone else changed the record meanwhile, the app says so instead of overwriting.",
      page.locator("main h2").locator(".."),
    );

    await click(page.getByRole("link", { name: "Patients" }).first());
    await search(NEW.family.toLowerCase());
    const row = list().getByRole("row").filter({ hasText: `${NEW.edited}, ${NEW.given}` });
    await expect(row).toBeVisible();
    await scene("Edit a patient", "The list shows the change too, and the pencil edits from here without opening the chart.", row.getByRole("button", { name: /^Edit / }));

    await searchBox().fill("");
    await expect(list().getByRole("link").first()).toBeVisible();
    await page.mouse.move(640, 400, { steps: 10 });
    await scene(
      "Patient app",
      "List, search, chart, create and edit, each a click or two away. It shows what was recorded and says what is missing.",
    );
  } finally {
    const video = page.video()!;
    await context.close();
    await video.saveAs(`${OUT}patient-app-capabilities.webm`);
    if (createdId) await deletePatient(createdId);
  }

  expect(script.length, "scenes recorded vs lines in capabilities.voiceover.md").toBe(NARRATION.length);
  writeFileSync(`${OUT}timeline.json`, JSON.stringify(script, null, 2));
  const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  writeFileSync(
    `${OUT}voiceover.md`,
    `# Patient app capabilities: voiceover script\n\nStart each line at its time. The video already has captions.\n\n${script.map((l) => `**${clock(l.at)} ${l.title}**\n${l.say}\n`).join("\n")}`,
  );
});

function readVoice(path: string): number[] | undefined {
  try {
    const clips: { say: string; seconds: number }[] = JSON.parse(readFileSync(path, "utf8"));
    // Stale clips (the script changed since voice.ts ran) would mistime the scenes.
    if (clips.length !== NARRATION.length || clips.some((c, i) => c.say !== NARRATION[i]!.say)) throw new Error("demo/out/voice/lines.json is stale: run bun demo/voice.ts");
    return clips.map((c) => c.seconds);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
}

/** Removes the patient the walkthrough created, straight from the FHIR server (the app has no delete). */
async function deletePatient(id: string) {
  const env = Object.fromEntries(
    readFileSync(fileURLToPath(new URL("../../../.env", import.meta.url)), "utf8")
      .split(/\r?\n/)
      .map((line) => line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/))
      .filter((m): m is RegExpMatchArray => !!m)
      .map((m) => [m[1], m[2]!.replace(/^["']|["']$/g, "")]),
  );
  const token = env.FHIR_BEARER_TOKEN && env.FHIR_BEARER_TOKEN !== "none" ? env.FHIR_BEARER_TOKEN : undefined;
  const res = await fetch(`${env.FHIR_BASE_URL!.replace(/\/$/, "")}/Patient/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  // The server address is a secret, so only the status is reported.
  if (!res.ok) throw new Error(`Couldn't delete the patient the walkthrough created (${id}): HTTP ${res.status}`);
}

/** A visible mouse pointer that follows real mouse events, with a ripple on each click. */
function cursorScript() {
  addEventListener("DOMContentLoaded", () => {
    const cursor = document.createElement("div");
    cursor.setAttribute("aria-hidden", "true");
    cursor.style.cssText = "position:fixed;left:0;top:0;z-index:10001;pointer-events:none;transform:translate(-100px,-100px)";
    cursor.innerHTML =
      '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M4 2l16 10-7 1.5L9.5 21z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    document.body.append(cursor);
    let x = -100;
    let y = -100;
    addEventListener("mousemove", (e) => {
      x = e.clientX;
      y = e.clientY;
      cursor.style.transform = `translate(${x - 4}px,${y - 2}px)`;
    }, true);
    addEventListener("mousedown", () => {
      const ring = document.createElement("div");
      ring.setAttribute("aria-hidden", "true");
      ring.style.cssText = `position:fixed;left:${x - 18}px;top:${y - 18}px;width:36px;height:36px;border-radius:50%;border:3px solid #f59f00;z-index:10000;pointer-events:none;transition:transform .45s ease-out,opacity .45s ease-out`;
      document.body.append(ring);
      requestAnimationFrame(() => {
        ring.style.transform = "scale(1.8)";
        ring.style.opacity = "0";
      });
      setTimeout(() => ring.remove(), 500);
    }, true);
  });
}

/** A caption bar along the bottom. It sits outside the app's root and ignores the mouse. */
async function overlay(page: Page, title: string, caption: string, where: "top" | "bottom") {
  await page.evaluate(
    ([t, c, w]) => {
      document.getElementById("demo-caption")?.remove();
      const bar = document.createElement("div");
      bar.id = "demo-caption";
      bar.setAttribute("aria-hidden", "true");
      bar.style.cssText =
        `position:fixed;left:50%;${w === "top" ? "top:70px" : "bottom:20px"};transform:` +
        "translateX(-50%);width:max-content;max-width:960px;z-index:10000;pointer-events:none;" +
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
    [title, caption, where],
  );
}

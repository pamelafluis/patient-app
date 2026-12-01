import { describe, expect, test } from "bun:test";
import type { VitalKind } from "@patient-app/shared";
import { checkReply } from "../src/brief/check.ts";
import type { BriefFact, BriefInput } from "../src/brief/model.ts";
import { rulesBriefModel } from "../src/brief/rules-model.ts";

type Draft = Omit<BriefFact, "id" | "link" | "afterSince"> & { afterSince?: boolean; vital?: VitalKind };

const number = (drafts: Draft[]): BriefFact[] =>
  drafts.map(({ vital, afterSince = false, ...f }, i) => ({ id: `S${i + 1}`, link: vital ? { tab: "trends", vital } : { tab: "summary" }, afterSince, ...f }));

const bp = (value: string, note: string, extra: Partial<Draft> = {}): Draft => ({ kind: "vital", vital: "bp", label: `Blood pressure ${value} mmHg`, note, ...extra });
const condition = (label: string): Draft => ({ kind: "condition", label });
const medication = (name: string, dose: string, source: "Prescribed" | "Reported"): Draft => ({
  kind: "medication",
  label: `${name}, ${dose} (${source.toLowerCase()})`,
  medication: { name, dose, source },
});

/** Runs the rules and then the same checks a model's reply gets. */
async function brief(drafts: Draft[]) {
  const input: BriefInput = { asOf: "2026-11-24", since: "2026-03-03", patient: { age: 70, gender: "female" }, facts: number(drafts), notIncluded: [] };
  const checked = checkReply(await rulesBriefModel.generate(input, new AbortController().signal), input.facts);
  const text = (list: "changes" | "openItems" | "ask") => checked[list].map((l) => l.text);
  return { checked, changes: text("changes"), openItems: text("openItems"), ask: text("ask") };
}

describe("rule-based baseline", () => {
  test("a high blood pressure comes first, with what it was before", async () => {
    const b = await brief([
      condition("Asthma (disorder)"),
      bp("152/94", "latest, above goal", { date: "2026-11-02", afterSince: true }),
      bp("132/84", "earlier, at goal", { date: "2026-03-03" }),
    ]);
    expect(b.changes).toEqual(["Blood pressure is now 152/94 mmHg, was 132/84 mmHg."]);
    expect(b.openItems).toEqual(["Latest blood pressure 152/94 mmHg is above goal.", "Active conditions: Asthma."]);
    expect(b.checked.dropped).toBe(0);
  });

  test("a reading that needs review says so, and an old one says how old", async () => {
    expect((await brief([bp("190/100", "latest, needs review now")])).openItems[0]).toBe("Latest blood pressure 190/100 mmHg needs review now.");
    expect((await brief([bp("126/78", "latest, at goal", { ago: "2 y ago" })])).openItems).toEqual(["Last blood pressure reading was 2 y ago."]);
  });

  test("the same drug recorded with different doses is one open item and one question", async () => {
    const b = await brief([medication("Lisinopril", "10 mg once daily", "Prescribed"), medication("lisinopril", "20 mg once daily", "Reported")]);
    expect(b.openItems).toEqual(["Lisinopril is recorded two ways: Lisinopril, 10 mg once daily (prescribed); lisinopril, 20 mg once daily (reported)."]);
    expect(b.ask).toEqual(["Which dose of Lisinopril are you taking?"]);
    expect(b.checked.dropped).toBe(0);
  });

  test("matching doses are not a conflict", async () => {
    const b = await brief([medication("Aspirin", "81 mg", "Prescribed"), medication("Aspirin", "81 mg", "Reported")]);
    expect(b.openItems.join()).not.toContain("two ways");
  });

  test("social findings are left out, other findings are kept after disorders", async () => {
    const b = await brief([
      condition("Received higher education (finding)"),
      condition("Social isolation (finding)"),
      condition("Prediabetes (finding)"),
      condition("Full-time employment (finding)"),
      condition("Asthma (disorder)"),
    ]);
    expect(b.openItems).toEqual(["Active conditions: Asthma; Prediabetes."]);
  });

  test("every allergy is named, anaphylaxis first", async () => {
    const allergy = (label: string): Draft => ({ kind: "allergy", label, status: "active" });
    const b = await brief([...["Mold", "Dander", "Pollen", "Dust", "Latex", "Aspirin"].map(allergy), allergy("Wheat (Anaphylaxis (disorder))")]);
    expect(b.openItems[0]).toBe("Allergies: Wheat (Anaphylaxis); Mold; Dander; Pollen; Dust; Latex; Aspirin.");
    expect(b.checked.sources).toHaveLength(7);
  });

  test("the newest conditions are named first, undated ones last", async () => {
    const dated = (label: string, date?: string): Draft => ({ ...condition(`${label} (disorder)`), date });
    const b = await brief([dated("A", "1990-01-01"), dated("B", "1991"), dated("Undated"), dated("C", "2001-05-05"), dated("D", "2010-02"), dated("E", "2020-01-01"), dated("F", "1980-01-01")]);
    expect(b.openItems).toEqual(["Active conditions: E; D; C; B; A; and others in the chart."]);
  });

  test("a deceased patient gets no questions to ask", async () => {
    const facts = number([medication("Lisinopril", "10 mg", "Prescribed"), medication("Lisinopril", "20 mg", "Reported")]);
    const input: BriefInput = { asOf: "2026-11-24", since: "2026-03-03", patient: { age: 70, gender: "female", deceased: true }, facts, notIncluded: [] };
    const checked = checkReply(await rulesBriefModel.generate(input, new AbortController().signal), facts);
    expect(checked.ask).toEqual([]);
    expect(checked.openItems).toHaveLength(1);
  });

  test("more records than are named is said, not hidden", async () => {
    const b = await brief(Array.from({ length: 7 }, (_, i) => condition(`Condition ${i + 1}`)));
    expect(b.openItems[0]).toBe("Active conditions: Condition 1; Condition 2; Condition 3; Condition 4; Condition 5; and others in the chart.");
    expect(b.checked.sources).toHaveLength(5);
  });

  test("a record with only social findings still gives a line", async () => {
    expect((await brief([condition("Received higher education (finding)")])).openItems).toEqual(["On record: Received higher education."]);
  });
});

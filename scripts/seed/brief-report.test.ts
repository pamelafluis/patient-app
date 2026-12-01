import { describe, expect, test } from "bun:test";
import { BASELINE, report, type PatientRun, type Result } from "./brief-report.ts";

const reply = (model: string, text: string, extra: Partial<Result> = {}): Result => ({
  model,
  seconds: 3.25,
  cost: 0.00123,
  tokens: { inputTokens: 900, outputTokens: 80 },
  removed: [],
  shown: { changes: [], openItems: [{ text, sources: ["S1"] }], ask: [] },
  ...extra,
});
const run: PatientRun = {
  name: "brief-sparse",
  intro: "- S1 vital: Blood pressure 126/78 mmHg",
  results: [
    reply(BASELINE, "Rules line."),
    reply("Alpha model", "First line."),
    reply("Beta model", "Second line.", { shown: undefined, error: "AccessDeniedException: no access to Beta model" }),
  ],
};

describe("the comparison report", () => {
  test("the report to score names only the baseline, with no times, costs or errors", () => {
    const { toScore } = report([run]);
    expect(toScore).toContain(`### ${BASELINE}`);
    for (const part of ["### Model A", "### Model B", "First line.", "FAILED"]) expect(toScore).toContain(part);
    for (const secret of ["Alpha", "Beta", "AccessDenied", "3.3 s", "900", "$"]) expect(toScore).not.toContain(secret);
  });

  test("the key says which label is which, in the order the report used", () => {
    // 0 swaps the two models; just under 1 leaves them as they were.
    const swapped = report([run], () => 0);
    const kept = report([run], () => 0.99);
    expect(swapped.key).toContain("Model A = Beta model");
    expect(swapped.toScore.indexOf("FAILED")).toBeLessThan(swapped.toScore.indexOf("First line."));
    expect(kept.key).toContain("Model A = Alpha model");
    expect(kept.toScore.indexOf("First line.")).toBeLessThan(kept.toScore.indexOf("FAILED"));
    expect(kept.key).toContain("| Alpha model | 1/1 |");
  });
});

// The report of the model comparison. A live run is scored blind: the report to
// read labels the models A, B, C and so on, in a new order for every patient,
// and a separate key holds the names, times, costs and errors. The rules
// baseline is named openly, since its fixed wording gives it away.
import type { BriefLine } from "../../packages/shared/src/index.ts";

export const LISTS = ["changes", "openItems", "ask"] as const;
export const BASELINE = "Rules baseline";

export interface Result {
  model: string;
  seconds: number;
  tokens?: { inputTokens: number; outputTokens: number };
  cost: number;
  raw?: unknown;
  /** Lines the checks kept, as the clinician would see them. */
  shown?: Record<(typeof LISTS)[number], BriefLine[]>;
  /** Lines the checks removed. */
  removed: string[];
  error?: string;
  /** Set for the cases with a must-include check. */
  mustInclude?: "pass" | "check by hand" | "no reply";
}

export interface PatientRun {
  name: string;
  /** The case as the scorer reads it: its dates, records and what it must include. */
  intro: string;
  results: Result[];
}

/** Fisher-Yates, on a copy. */
function shuffled<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** What was written, without anything that tells the models apart but the writing itself. */
function brief(label: string, r: Result): string {
  const body = r.shown
    ? LISTS.map((list) => `**${list}**\n${r.shown![list].map((l) => `- ${l.text} [${l.sources.join(", ")}]`).join("\n") || "- (empty)"}`).join("\n\n")
    : "FAILED";
  const removed = r.removed.length ? `\n\n**removed by the checks**\n${r.removed.map((t) => `- ${t}`).join("\n")}` : "";
  const must = r.mustInclude ? `\n\n**must include:** ${r.mustInclude}` : "";
  return `### ${label}\n\n${body}${removed}${must}`;
}

const timing = (r: Result) => `${r.seconds.toFixed(1)} s${r.tokens ? `, ${r.tokens.inputTokens} in / ${r.tokens.outputTokens} out, $${r.cost.toFixed(5)}` : ""}${r.error ? `, ${r.error}` : ""}`;

export function summary(runs: PatientRun[]): string {
  const results = runs.flatMap((run) => run.results);
  const rows = [...new Set(results.map((r) => r.model))].map((name) => {
    const mine = results.filter((r) => r.model === name);
    const ok = mine.filter((r) => !r.error);
    const checked = mine.filter((r) => r.mustInclude);
    const times = ok.map((r) => r.seconds).sort((a, b) => a - b);
    return `| ${name} | ${ok.length}/${mine.length} | ${checked.filter((r) => r.mustInclude === "pass").length}/${checked.length} | ${mine.reduce((n, r) => n + r.removed.length, 0)} | ${times[Math.floor(times.length / 2)]?.toFixed(1) ?? "–"} | ${times.at(-1)?.toFixed(1) ?? "–"} | ${(mine.reduce((n, r) => n + r.cost, 0) / mine.length).toFixed(5)} |`;
  });
  return ["| Model | Usable replies | Must include | Lines removed | Median s | Slowest s | Mean $ |", "|---|---|---|---|---|---|---|", ...rows].join("\n");
}

/** The report to score from, and the key to open afterwards. */
export function report(runs: PatientRun[], random: () => number = Math.random): { toScore: string; key: string } {
  const pages: string[] = [];
  const keys: string[] = [];
  for (const run of runs) {
    const baseline = run.results.filter((r) => r.model === BASELINE);
    const hidden = shuffled(run.results.filter((r) => r.model !== BASELINE), random);
    const labelled = [...baseline.map((r) => ({ label: BASELINE, r })), ...hidden.map((r, i) => ({ label: `Model ${String.fromCharCode(65 + i)}`, r }))];
    pages.push(`## ${run.name}\n\n${run.intro}\n\n${labelled.map(({ label, r }) => brief(label, r)).join("\n\n")}`);
    keys.push(`## ${run.name}\n\n${labelled.map(({ label, r }) => `- ${label === r.model ? label : `${label} = ${r.model}`}: ${timing(r)}`).join("\n")}`);
  }
  // Totals per model would give the labels away, so they are only in the key.
  return { toScore: `${pages.join("\n\n")}\n`, key: `${summary(runs)}\n\n${keys.join("\n\n")}\n` };
}

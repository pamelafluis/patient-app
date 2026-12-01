// The brief model comparison of docs/plan.md section 3. Reads synthetic patients
// from the FHIR server (GET requests only), builds each model input through the
// app's own brief route, and writes a report to score by reading.
//   bun run compare:brief            rules baseline only: no model calls, no cost
//   bun run compare:brief --live     also calls the Bedrock models (needs approval: it costs money)
// Output goes to out/brief-compare/. It holds no patient names, IDs or server address.
// A live run is scored blind: read live.md first, and open live-key.md (names, times,
// costs, errors) and live-raw.json only after scoring.
import { mkdirSync } from "node:fs";
import { createApp } from "../../apps/api/src/app.ts";
import { bedrockBriefModel } from "../../apps/api/src/brief/bedrock-model.ts";
import { checkReply } from "../../apps/api/src/brief/check.ts";import type { BriefFact, BriefInput, BriefModel } from "../../apps/api/src/brief/model.ts";
import { rulesBriefModel } from "../../apps/api/src/brief/rules-model.ts";
import { envConfigProvider } from "../../apps/api/src/config.ts";
import { briefReplySchema } from "../../packages/shared/src/index.ts";
import { MUST_INCLUDE } from "./brief-checks.ts";
import { BASELINE, LISTS, report, summary, type PatientRun, type Result } from "./brief-report.ts";
import { OUT_DIR } from "./lib.ts";

const REGION = "us-east-1";
/** Prices per 1M tokens, from the table in docs/plan.md section 3. */
const CANDIDATES = [
  { name: "Mistral Large 3", id: "mistral.mistral-large-3-675b-instruct", input: 0.5, output: 1.5 },
  { name: "Nemotron 3 Super", id: "nvidia.nemotron-super-3-120b", input: 0.15, output: 0.65 },
  { name: "gpt-oss-20b", id: "openai.gpt-oss-20b-1:0", input: 0.07, output: 0.3 },
  // Anthropic's own price: the Bedrock one is not confirmed.
  { name: "Claude Haiku 5.5", id: "us.anthropic.claude-haiku-5-5", input: 0.1, output: 0.5 },];

/** The brief cases, then charts with more to choose from. */
const PATIENTS = [
  "brief-sparse",
  "brief-dose-conflict",
  "brief-long-history",
  "brief-instruction-text",
  "brief-no-encounter",
  "med-both",
  "baseline-history.AllergyIntolerance",
  "baseline-vital.spo2.59408-5",
  "baseline-vital.beyondFirstPage",
];

/** Longer than the app's 20 s, so a slow model is measured rather than cut off. */
const TIMEOUT_MS = 60_000;

const live = process.argv.includes("--live");

/** What the app would send for one patient, or null when there are no records to word. */
async function inputFor(patientId: string): Promise<BriefInput | null> {
  let captured: BriefInput | null = null;
  const capture: BriefModel = {
    generate: (input, signal) => rulesBriefModel.generate((captured = input), signal),
  };
  const config = envConfigProvider({ CURSOR_KEY: "x".repeat(40), ...process.env });
  const app = createApp({ config, briefModel: capture, briefTimeoutMs: TIMEOUT_MS });
  const res = await app.request(`/api/patients/${encodeURIComponent(patientId)}/brief`, { method: "POST" });
  // The route's messages are fixed text, so they are safe to print.
  if (!res.ok) throw new Error(`brief route answered ${res.status}: ${((await res.json()) as { message: string }).message}`);
  return captured;
}

async function run(name: string, price: { input: number; output: number }, make: (onUsage: (u: Result["tokens"]) => void) => BriefModel, input: BriefInput): Promise<Result> {
  const result: Result = { model: name, seconds: 0, cost: 0, removed: [] };
  const model = make((usage) => {
    result.tokens = usage;
    result.cost = (usage!.inputTokens * price.input + usage!.outputTokens * price.output) / 1e6;
  });
  const started = performance.now();
  try {
    result.raw = await model.generate(input, AbortSignal.timeout(TIMEOUT_MS));
    result.seconds = (performance.now() - started) / 1000;
    const { changes, openItems, ask } = checkReply(result.raw, input.facts);
    result.shown = { changes, openItems, ask };
  } catch (e) {
    result.seconds ||= (performance.now() - started) / 1000;
    // AWS errors name the model and account, never the records.
    result.error = e instanceof Error ? `${e.name}: ${e.message}` : "unknown error";
  }
  const reply = briefReplySchema.safeParse(result.raw);
  if (reply.success) {
    const kept = new Set(LISTS.flatMap((list) => result.shown?.[list].map((l) => l.text) ?? []));
    result.removed = LISTS.flatMap((list) => reply.data[list].map((l) => l.text)).filter((text) => !kept.has(text));
  }
  return result;
}

const record = (f: BriefFact) => `- ${f.id} ${f.kind}: ${f.label} | ${f.date?.slice(0, 10) ?? "no date"}${f.status ? ` | ${f.status}` : ""}${f.note ? ` | ${f.note}` : ""}${f.afterSince ? " | since" : ""}`;

const manifest = (await Bun.file(new URL("expected.json", OUT_DIR)).json()) as { cases: { name: string; patientId: string }[] };
const runs: PatientRun[] = [];

for (const name of PATIENTS) {
  const found = manifest.cases.find((c) => c.name === name);
  if (!found) {
    console.log(`${name}: not in expected.json, skipped`);
    continue;
  }
  let input: BriefInput | null;
  try {
    input = await inputFor(found.patientId);
  } catch (e) {
    console.log(`${name}: ${e instanceof Error ? e.message : "failed"}`);
    process.exitCode = 1;
    continue;
  }
  if (!input) {
    console.log(`${name}: no records, no model call`);
    continue;
  }
  const records = input;
  const mine = [await run(BASELINE, { input: 0, output: 0 }, () => rulesBriefModel, records)];
  if (live) {
    // One at a time, so response times don't affect each other.
    for (const c of CANDIDATES) mine.push(await run(c.name, c, (onUsage) => bedrockBriefModel({ modelId: c.id, region: REGION, onUsage }), records));
  }
  const must = MUST_INCLUDE[name];
  if (must) {
    for (const r of mine) r.mustInclude = !r.shown ? "no reply" : must.passes(LISTS.flatMap((list) => r.shown![list]), records.facts) ? "pass" : "check by hand";
  }
  const gaps = records.notIncluded.map((g) => `${g.section} (${g.reason})`).join(", ");
  const intro = `As of ${records.asOf}, since ${records.since}, age ${records.patient.age ?? "unknown"}, ${records.patient.gender}.${gaps ? ` Not included: ${gaps}.` : ""}${must ? ` Must include: ${must.what}.` : ""}\n\n${records.facts.map(record).join("\n")}`;
  runs.push({ name, intro, results: mine });
  // Which model did what stays out of the console during a live run.
  const failed = mine.filter((r) => r.error).length;
  console.log(`${name}: ${records.facts.length} records; ${mine.length} briefs, ${failed} failed`);
}

if (runs.length) {
  const dir = new URL("brief-compare/", OUT_DIR);
  mkdirSync(dir, { recursive: true });
  const write = (file: string, text: string) => Bun.write(new URL(file, dir), text);
  const results = JSON.stringify(runs.map(({ name, results }) => ({ name, results })), null, 2) + "\n";
  const { toScore, key } = report(runs);
  if (live) {
    await write("live.md", `# Brief comparison, to score\n\n${toScore}`);
    await write("live-key.md", `# Brief comparison, key\n\n${key}`);
    await write("live-raw.json", results);
    console.log("\nScore scripts/seed/out/brief-compare/live.md, then open live-key.md for the names, times, costs and errors.");
  } else {
    await write("baseline.md", `# Brief comparison (baseline)\n\n${summary(runs)}\n\n${toScore}`);
    await write("baseline.json", results);
    console.log(`\n${summary(runs)}\n\nReport: scripts/seed/out/brief-compare/baseline.md`);
  }
}

import { Hono } from "hono";
import type { Brief } from "@patient-app/shared";
import { checkReply, type CheckedReply } from "../brief/check.ts";
import { gatherRecords } from "../brief/facts.ts";
import { BriefError, type BriefInput, type BriefModel } from "../brief/model.ts";
import { FhirClient } from "../fhir/client.ts";
import { toDetail } from "../mappers/patient.ts";

export interface BriefDeps {
  fhir: FhirClient;
  today: () => Promise<string>;
  now: () => Date;
  /** Absent means the feature is not configured. */
  model?: BriefModel;
  timeoutMs: number;
}

const NOTHING: CheckedReply = { changes: [], openItems: [], ask: [], sources: [], dropped: 0 };

export function briefRoutes({ fhir, today, now, model, timeoutMs }: BriefDeps) {
  const app = new Hono();

  /** One model call with a deadline. Prompts and replies are never logged. */
  async function ask(m: BriefModel, input: BriefInput, request: AbortSignal): Promise<unknown> {
    const deadline = AbortSignal.timeout(timeoutMs);
    const signal = AbortSignal.any([request, deadline]);
    // Raced as well as passed in, so a model client that ignores the signal still can't hold the request.
    const aborted = new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    try {
      return await Promise.race([m.generate(input, signal), aborted]);
    } catch (e) {
      if (request.aborted) throw e;
      if (deadline.aborted) throw new BriefError("timeout");
      if (e instanceof BriefError) throw e;
      console.error("brief model failed", e instanceof Error ? e.name : "unknown");
      throw new BriefError("unusable");
    }
  }

  app.post("/api/patients/:id/brief", async (c) => {
    if (!model) return c.json({ error: "not-configured", message: "The pre-visit brief isn't set up." }, 503);
    const id = c.req.param("id");
    const signal = c.req.raw.signal;
    const asOf = await today();
    const read = fhir.get(`Patient/${encodeURIComponent(id)}`, signal);
    // The birth date is used here to judge blood pressure; it is not passed on to the model.
    const birthDate = read.then((p) => toDetail(p.body, asOf).birthDate, () => "");
    const [patient, records] = await Promise.all([read, gatherRecords(fhir, id, asOf, signal, birthDate)]);
    if (records.failure) return c.json({ error: "upstream", message: records.failure }, 502);
    const { since, facts, notIncluded, littleData } = records;

    // Age and gender only: no name, identifiers or birth date leave the app.
    const { age, gender, deceased } = toDetail(patient.body, asOf);
    const who = { age, gender, ...(deceased ? { deceased: true as const } : {}) };
    // With no records there is nothing to word, and nothing a line could cite.
    const checked = facts.length ? checkReply(await ask(model, { asOf, since, patient: who, facts, notIncluded }, signal), facts) : NOTHING;

    const brief: Brief = { preparedAt: now().toISOString(), asOf, since, notIncluded, littleData, ...(deceased ? { deceased } : {}), ...checked };
    return c.json(brief);
  });

  return app;
}

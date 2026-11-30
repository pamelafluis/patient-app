import { describe, expect, spyOn, test } from "bun:test";
import { createApp } from "../src/app.ts";
import { checkReply } from "../src/brief/check.ts";
import { yearBefore } from "../src/brief/facts.ts";
import { fakeBriefModel } from "../src/brief/fake-model.ts";
import { BriefError, type BriefFact, type BriefInput, type BriefModel } from "../src/brief/model.ts";
import { envConfigProvider } from "../src/config.ts";

const BASE = "https://fhir.example.org/r4";
const env = { FHIR_BASE_URL: BASE, CURSOR_KEY: "k".repeat(40) };
const NOW = () => new Date("2026-11-24T12:00:00Z");

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/fhir+json" } });
const bundle = (resources: unknown[], next = false) => ({
  resourceType: "Bundle",
  entry: resources.map((resource) => ({ resource })),
  link: next ? [{ relation: "next", url: `${BASE}?page=2` }] : [],
});
const loinc = (code: string) => ({ coding: [{ system: "http://loinc.org", code }] });
const bp = (date: string, sys: number, dia: number) => ({
  resourceType: "Observation",
  id: `bp-${date}`,
  status: "final",
  code: loinc("85354-9"),
  effectiveDateTime: date,
  component: [
    { code: loinc("8480-6"), valueQuantity: { value: sys, unit: "mmHg", code: "mm[Hg]" } },
    { code: loinc("8462-4"), valueQuantity: { value: dia, unit: "mmHg", code: "mm[Hg]" } },
  ],
});
const encounter = (date: string, status = "finished") => ({ resourceType: "Encounter", id: `e-${date}`, status, type: [{ text: "Check-up" }], period: { start: `${date}T09:00:00Z` } });
const patient = {
  resourceType: "Patient",
  id: "patient-secret-id",
  identifier: [{ system: "urn:mrn", value: "MRN-SECRET" }],
  name: [{ family: "Secretfamily", given: ["Secretgiven"] }],
  gender: "female",
  birthDate: "1950-07-19",
};

type Data = Partial<Record<string, unknown>>;

function setup(data: Data = {}, options: { status?: Partial<Record<string, number>>; model?: BriefModel; timeoutMs?: number; patient?: object } = {}) {
  const calls: URL[] = [];
  const inputs: BriefInput[] = [];
  const fetchFn = (async (input: string | URL | Request) => {
    const url = new URL(new Request(input).url);
    calls.push(url);
    const type = url.pathname.replace("/r4/", "").split("/")[0]!;
    const status = options.status?.[type];
    if (status) return json({ issue: [{ diagnostics: "no" }] }, status);
    if (type === "Patient") return json({ ...patient, ...options.patient });
    return json(data[type] ?? bundle([]));
  }) as unknown as typeof fetch;
  const inner = options.model ?? fakeBriefModel;
  const model: BriefModel = {
    generate(input, signal) {
      inputs.push(input);
      return inner.generate(input, signal);
    },
  };
  const app = createApp({ config: envConfigProvider(env), fetch: fetchFn, now: NOW, retryDelayMs: 0, briefModel: model, briefTimeoutMs: options.timeoutMs });
  const prepare = async () => {
    const res = await app.request("/api/patients/p1/brief", { method: "POST" });
    return { status: res.status, body: (await res.json()) as any };
  };
  return { app, calls, inputs, prepare };
}

const replying = (reply: unknown): BriefModel => ({ generate: async () => reply });

const record: Data = {
  Observation: bundle([bp("2026-11-02", 152, 94), bp("2026-03-03", 132, 84)]),
  Condition: bundle([{ resourceType: "Condition", id: "c1", code: { text: "Hypertension" }, onsetDateTime: "2019-02-03" }]),
  MedicationRequest: bundle([{ resourceType: "MedicationRequest", id: "r1", status: "active", medicationCodeableConcept: { text: "Lisinopril" }, dosageInstruction: [{ text: "10 mg once daily" }] }]),
  Encounter: bundle([encounter("2026-03-03")]),
};

describe("POST /api/patients/:id/brief", () => {
  test("under 18, a blood pressure gets no adult goal", async () => {
    const { inputs, prepare } = setup(record, { patient: { birthDate: "2026-01-01" } });
    await prepare();
    expect(inputs[0]!.facts.filter((f) => f.kind === "vital").map((f) => f.note)).toEqual(["latest", "earlier"]);
  });

  test("a deceased patient is reported, with age at death", async () => {
    const { body, inputs } = await (async () => {
      const s = setup(record, { patient: { deceasedDateTime: "2020-08-01T10:00:00Z" } });
      return { ...(await s.prepare()), inputs: s.inputs };
    })();
    expect(body.deceased).toEqual({ date: "2020-08-01" });
    expect(inputs[0]!.patient).toEqual({ age: 70, gender: "female", deceased: true });
  });

  test("returns checked lines with the records they cite", async () => {
    const { status, body } = await setup(record).prepare();
    expect(status).toBe(200);
    expect(body).toMatchObject({ asOf: "2026-11-24", since: "2026-03-03", preparedAt: "2026-11-24T12:00:00.000Z", notIncluded: [], dropped: 0 });
    expect(body.changes[0].text).toBe("Blood pressure 152/94 mmHg, previously Blood pressure 132/84 mmHg.");
    const cited = new Set([...body.changes, ...body.openItems, ...body.ask].flatMap((l: any) => l.sources));
    expect(body.sources.map((s: any) => s.id).sort()).toEqual([...cited].sort());
    expect(body.sources.find((s: any) => s.label === "Blood pressure 152/94 mmHg")).toMatchObject({ kind: "vital", date: "2026-11-02", link: { tab: "trends", vital: "bp" } });
    expect(body.sources.find((s: any) => s.kind === "medication")).toMatchObject({ label: "Lisinopril, 10 mg once daily (prescribed)", link: { tab: "summary" } });
  });

  test("the model gets computed status and age, but no name, identifiers or birth date", async () => {
    const { inputs, prepare } = setup(record);
    await prepare();
    expect(inputs[0]!.patient).toEqual({ age: 76, gender: "female" });
    expect(inputs[0]!.facts.find((f) => f.label === "Blood pressure 152/94 mmHg")).toMatchObject({ note: "latest, above goal", ago: "22 d ago", afterSince: true });
    expect(inputs[0]!.facts.find((f) => f.label === "Blood pressure 132/84 mmHg")).toMatchObject({ note: "earlier, at goal", afterSince: false });
    const sent = JSON.stringify(inputs[0]);
    for (const secret of ["Secretfamily", "Secretgiven", "MRN-SECRET", "1950-07-19", "patient-secret-id", "bp-2026"]) expect(sent).not.toContain(secret);
  });

  test("changed since is the last encounter before the as-of date, ignoring later, planned and cancelled ones", async () => {
    const { body } = await setup({
      ...record,
      Encounter: bundle([encounter("2026-12-01"), encounter("2026-11-20", "planned"), encounter("2026-11-10", "cancelled"), encounter("2026-05-05"), encounter("2026-01-01")]),
    }).prepare();
    expect(body.since).toBe("2026-05-05");
  });

  test("with no encounter, changed since is 12 months back", async () => {
    const { body, status } = await setup({ Observation: bundle([bp("2026-11-04", 152, 94), bp("2025-07-12", 128, 80)]) }).prepare();
    expect(status).toBe(200);
    expect(body.since).toBe("2025-11-24");
    expect(body.changes[0].sources).toHaveLength(2);
    expect(yearBefore("2028-02-29")).toBe("2027-02-28");
  });

  test("the earlier reading is looked up when the newest page doesn't reach back far enough", async () => {
    const { calls, inputs, prepare } = setup({ ...record, Observation: bundle([bp("2026-11-02", 152, 94)], true) });
    await prepare();
    const dated = calls.filter((u) => u.searchParams.get("date") === "le2026-03-03");
    expect(dated).toHaveLength(1);
    expect(dated[0]!.searchParams.get("code")).toContain("85354-9");
    expect(dated[0]!.searchParams.get("_offset")).toBe("0");
    // This mock ignores the date filter, so the newer reading must be rejected in code.
    expect(inputs[0]!.facts.filter((f) => f.kind === "vital")).toHaveLength(1);
  });

  test("unread older encounters are mentioned only when no last visit was found", async () => {
    const found = await setup({ ...record, Encounter: bundle([encounter("2026-03-03")], true) }).prepare();
    expect(found.body).toMatchObject({ since: "2026-03-03", notIncluded: [] });
    const missed = await setup({ ...record, Encounter: bundle([encounter("2026-11-20", "planned")], true) }).prepare();
    expect(missed.body).toMatchObject({ since: "2025-11-24", notIncluded: [{ section: "encounters", reason: "truncated" }] });
  });

  test("failed and truncated sections are named, never passed off as empty", async () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ resourceType: "Immunization", id: `i${i}`, status: "completed", vaccineCode: { text: `Vaccine ${i + 1}` }, occurrenceDateTime: "2026-01-01" }));
    const { body, status } = await setup({ ...record, Immunization: bundle(many, true) }, { status: { AllergyIntolerance: 500, MedicationStatement: 500 } }).prepare();
    expect(status).toBe(200);
    expect(body.notIncluded).toEqual([
      { section: "medications", reason: "failed" },
      { section: "allergies", reason: "failed" },
      { section: "immunizations", reason: "truncated" },
    ]);
  });

  test("when nothing can be loaded it is an error, and the model is not called", async () => {
    const status = Object.fromEntries(["Observation", "Condition", "MedicationRequest", "MedicationStatement", "AllergyIntolerance", "Encounter", "Immunization"].map((t) => [t, 500]));
    const { prepare, inputs } = setup({}, { status });
    expect(await prepare()).toEqual({ status: 502, body: { error: "upstream", message: "The FHIR server returned an error" } });
    expect(inputs).toHaveLength(0);
  });

  test("an empty record gives an empty brief without paying for a model call", async () => {
    const { prepare, inputs } = setup();
    const { status, body } = await prepare();
    expect(status).toBe(200);
    expect(body).toMatchObject({ changes: [], openItems: [], ask: [], sources: [], dropped: 0 });
    expect(inputs).toHaveLength(0);
  });

  test("little recent data is flagged only when everything loaded and nothing is from the last 12 months", async () => {
    const old = { Observation: bundle([bp("2024-09-01", 126, 78)]) };
    expect((await setup(old).prepare()).body.littleData).toBe(true);
    expect((await setup(record).prepare()).body.littleData).toBe(false);
    expect((await setup(old, { status: { Immunization: 500 } }).prepare()).body.littleData).toBe(false);
  });

  test("uncited and mismatched lines are removed and counted", async () => {
    const reply = {
      changes: [{ text: "Blood pressure is now 152/94.", sources: ["S1"] }],
      openItems: [
        { text: "No source at all.", sources: [] },
        { text: "Invented source.", sources: ["S99"] },
        { text: "Blood pressure is 190/94.", sources: ["S1"] },
      ],
      ask: [],
    };
    const { body } = await setup(record, { model: replying(reply) }).prepare();
    expect(body.changes).toEqual([{ text: "Blood pressure is now 152/94.", sources: ["S1"] }]);
    expect(body.openItems).toEqual([]);
    expect(body.dropped).toBe(3);
  });

  test.each([
    ["every line removed", { changes: [{ text: "Invented.", sources: ["S99"] }], openItems: [], ask: [] }],
    ["no lines", { changes: [], openItems: [], ask: [] }],
    ["a refusal in plain text", "I can't help with that."],
    ["a missing list", { changes: [] }],
  ])("%s is an unusable reply", async (_, reply) => {
    const { status, body } = await setup(record, { model: replying(reply) }).prepare();
    expect(status).toBe(502);
    expect(body.error).toBe("brief-unusable");
  });

  test("a slow model is a timeout, even if it ignores the signal", async () => {
    const { status, body } = await setup(record, { model: { generate: () => new Promise(() => {}) }, timeoutMs: 20 }).prepare();
    expect(status).toBe(504);
    expect(body.error).toBe("brief-timeout");
  });

  test("throttling is passed on as 429", async () => {
    const model: BriefModel = {
      generate: async () => {
        throw new BriefError("throttled");
      },
    };
    expect((await setup(record, { model }).prepare()).status).toBe(429);
  });

  test("a model failure is reported and logged without its text", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {});
    const model: BriefModel = {
      generate: async () => {
        throw new Error("prompt: Hypertension SECRET");
      },
    };
    const { status, body } = await setup(record, { model }).prepare();
    expect(status).toBe(502);
    expect(JSON.stringify(body)).not.toContain("SECRET");
    expect(JSON.stringify(log.mock.calls)).not.toContain("SECRET");
    log.mockRestore();
  });

  test("an unknown patient is a 404", async () => {
    expect((await setup({}, { status: { Patient: 404 } }).prepare()).status).toBe(404);
  });

  test("without a model the brief is off: 503, no FHIR calls, and the summary says so", async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return json(patient);
    }) as unknown as typeof fetch;
    const app = createApp({ config: envConfigProvider(env), fetch: fetchFn, now: NOW });
    expect((await app.request("/api/patients/p1/brief", { method: "POST" })).status).toBe(503);
    expect(calls).toBe(0);
  });

  test("the chart summary says whether the brief is available", async () => {
    const on = (await (await setup(record).app.request("/api/patients/p1/summary")).json()) as any;
    expect(on.briefEnabled).toBe(true);
    const off = createApp({ config: envConfigProvider(env), fetch: (async () => json(patient)) as unknown as typeof fetch, now: NOW });
    expect(((await (await off.request("/api/patients/p1/summary")).json()) as any).briefEnabled).toBe(false);
  });
});

describe("number check", () => {
  const fact = (label: string, extra: Partial<BriefFact> = {}): BriefFact => ({ id: "S1", kind: "vital", label, link: { tab: "summary" }, afterSince: true, ...extra });
  const kept = (text: string, f: BriefFact) => {
    try {
      return checkReply({ changes: [{ text, sources: ["S1"] }], openItems: [], ask: [] }, [f]).changes.length === 1;
    } catch {
      return false;
    }
  };

  test("accepts the same values written differently", () => {
    expect(kept("Temperature was 37 on 2 November 2026.", fact("Temperature 37.0 °C", { date: "2026-11-02" }))).toBe(true);
    expect(kept("SpO2 is 97 %.", fact("SpO₂ 97 %"))).toBe(true);
    expect(kept("Seen 3 months ago.", fact("Check-up", { ago: "3 mo ago" }))).toBe(true);
    expect(kept("Takes 1,000 mg.", fact("Metformin, 1000 mg"))).toBe(true);
  });

  test("rejects values that aren't in the cited record", () => {
    expect(kept("Takes 20 mg.", fact("Lisinopril, 10 mg"))).toBe(false);
    expect(kept("Takes .5 mg.", fact("Lisinopril, 5 mg"))).toBe(false);
    expect(kept("Take q6h.", fact("Paracetamol"))).toBe(false);
    expect(kept("Temperature 37.5.", fact("Temperature 37.0 °C"))).toBe(false);
  });
});

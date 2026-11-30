// Writes expected.json: the injected cases plus baseline patients used as
// examples of what Synthea already covers. GET requests only. Run after audit.ts.
// Baseline values are read from the raw resources here, not through the app's
// mappers, so the tests compare two separate readings of the same data.
//   bun scripts/seed/manifest.ts   ->   scripts/seed/out/expected.json
import { buildCases, type Case, type Expect } from "./cases.ts";
import { main, OUT_DIR, writeOut, type Json } from "./lib.ts";

type Example = Pick<Case, "name" | "phase" | "patientId" | "expect">;

const audit = (await Bun.file(new URL("audit.json", OUT_DIR)).json()) as { cases: Record<string, { examples: string[] }> };

const VITALS = [
  ["bp", ["85354-9", "55284-4"]],
  ["heartRate", ["8867-4"]],
  ["temperature", ["8310-5"]],
  ["respiration", ["9279-1"]],
  ["spo2", ["59408-5", "2708-6"]],
] as const;

const codes = (cc: Json | undefined): string[] => (cc?.coding ?? []).map((c: Json) => String(c.code));
const label = (cc: Json | undefined): string => cc?.text ?? cc?.coding?.find((c: Json) => c.display)?.display ?? cc?.coding?.[0]?.code;
const oneDecimal = (n: number) => String(Math.round(n * 10) / 10);

/** Baseline units are only mm[Hg], /min, Cel and % (see the audit), so no conversion is needed. */
const UNITS: Record<string, string> = { "mm[Hg]": "mmHg", "/min": "/min", Cel: "°C", "%": "%" };

function latest(observations: Json[], wanted: readonly string[]) {
  const o = observations
    .filter((x) => !["entered-in-error", "cancelled"].includes(x.status) && codes(x.code).some((c) => wanted.includes(c)))
    .sort((a, b) => Date.parse(b.effectiveDateTime) - Date.parse(a.effectiveDateTime))[0];
  if (!o) return null;
  if (o.component) {
    const part = (code: string) => o.component.find((c: Json) => codes(c.code).includes(code))!.valueQuantity;
    const [sys, dia] = [part("8480-6"), part("8462-4")];
    return { text: `${Math.round(sys.value)}/${Math.round(dia.value)}`, unit: UNITS[sys.code] ?? sys.code };
  }
  const q = o.valueQuantity;
  return { text: oneDecimal(q.value), unit: UNITS[q.code] ?? q.unit };
}

await main(async ({ client, all }) => {
  const read = async (id: string) => (await client.get<Json>(`Patient/${id}`)).body;

  async function chart(id: string): Promise<Expect> {
    const vitalCodes = VITALS.flatMap(([, c]) => c).map((c) => `http://loinc.org|${c}`).join(",");
    const observations = await all(`Observation?patient=${id}&code=${encodeURIComponent(vitalCodes)}&_count=500`);
    const conditions = await all(`Condition?patient=${id}&_count=200`);
    const requests = await all(`MedicationRequest?patient=${id}&status=active&_count=200`);
    const active = conditions.filter(
      (c) => ["active", "recurrence", "relapse"].includes(codes(c.clinicalStatus)[0]!) && !["refuted", "entered-in-error"].includes(codes(c.verificationStatus)[0]!),
    );
    const history: string[] = [];
    for (const [type, section] of [["AllergyIntolerance", "allergies"], ["Encounter", "encounters"], ["Procedure", "procedures"], ["Immunization", "immunizations"]]) {
      if ((await client.get<Json>(`${type}?patient=${id}&_count=1`)).body.entry?.length) history.push(section!);
    }
    return {
      vitals: Object.fromEntries(VITALS.map(([kind, wanted]) => [kind, latest(observations, wanted)])),
      // The summary shows one page of 50; longer lists can't be compared exactly.
      conditions: active.length <= 50 ? active.map((c) => label(c.code)) : undefined,
      medications: requests.length <= 50 ? requests.map((r) => ({ name: label(r.medicationCodeableConcept), source: "Prescribed" as const })) : undefined,
      history,
    };
  }

  const examples: Example[] = [];
  const example = (name: string, patientId: string, expect: Expect) => examples.push({ name: `baseline-${name}`, phase: 7, patientId, expect });
  const first = (auditName: string) => audit.cases[auditName]?.examples[0];

  // One patient per audited vital or history situation, compared across the whole chart.
  for (const key of ["history.AllergyIntolerance", "vital.spo2.59408-5", "bp.none", "bp.only2021OrOlder", "vital.beyondFirstPage", "bp.boundary.139/89"]) {
    const id = first(key);
    if (id) example(key, id, await chart(id));
  }
  // Demographic situations only need the name, gender and birth date.
  for (const key of ["name.multiple", "name.punctuation", "age.over100", "age.newborn", "gender.unknown"]) {
    const id = first(key);
    if (!id) continue;
    const p = await read(id);
    example(key, id, { gender: p.gender, birthDate: p.birthDate ?? "" });
  }

  const cases: Example[] = buildCases().map(({ name, phase, patientId, expect }) => ({ name, phase, patientId, expect }));
  await writeOut("expected.json", { generatedAt: new Date().toISOString(), cases: [...cases, ...examples] });
  console.log(`expected.json: ${cases.length} injected cases, ${examples.length} baseline examples`);
});

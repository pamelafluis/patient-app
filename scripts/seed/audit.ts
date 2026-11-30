// Read-only coverage report of the data already on the server, against the case
// matrix in docs/synthetic-data-plan.md. GET requests only.
//   bun scripts/seed/audit.ts   ->   scripts/seed/out/audit.json
import { BP_DIASTOLIC, BP_SYSTOLIC, LOINC, VITAL_CODES } from "../../packages/shared/src/chart.ts";
import { main, TAG_CODE, TAG_SYSTEM, writeOut, type Json } from "./lib.ts";

const HTN_CODES = ["59621000", "38341003", "I10"];

const codes = (cc: Json | undefined): string[] => (cc?.coding ?? []).map((c: Json) => String(c.code));
const patientOf = (r: Json): string => String((r.subject ?? r.patient)?.reference ?? "").split("/").pop()!;
const dateOf = (o: Json): string => o.effectiveDateTime ?? o.effectivePeriod?.start ?? o.issued ?? "";

await main(async ({ all }) => {
  const tag = `${TAG_SYSTEM}|${TAG_CODE}`;
  // Baseline only: anything we added earlier is left out.
  const baseline = async (search: string) => (await all(search)).filter((r) => !(r.meta?.tag ?? []).some((t: Json) => `${t.system}|${t.code}` === tag));

  const vitalCodes = Object.values(VITAL_CODES).flat().map((c) => `${LOINC}|${c}`).join(",");
  const patients = await baseline("Patient?_count=200");
  const observations = await baseline(`Observation?code=${encodeURIComponent(vitalCodes)}&_count=500`);
  const conditions = await baseline("Condition?_count=500");
  const requests = await baseline("MedicationRequest?_count=500");
  const statements = await baseline("MedicationStatement?_count=500");
  const history: Record<string, Json[]> = {};
  for (const type of ["AllergyIntolerance", "Encounter", "Procedure", "Immunization"]) {
    history[type] = await baseline(`${type}?_count=500&_elements=patient,subject,meta`);
  }

  const cases: Record<string, { count: number; examples: string[] }> = {};
  const record = (name: string, ids: Iterable<string>) => {
    const unique = [...new Set(ids)];
    cases[name] = { count: unique.length, examples: unique.slice(0, 3) };
  };
  const where = (rs: Json[], test: (r: Json) => boolean, id: (r: Json) => string = patientOf) => rs.filter(test).map(id);
  const patientsWhere = (test: (p: Json) => boolean) => where(patients, test, (p) => p.id);

  record("name.missing", patientsWhere((p) => !p.name?.length));
  record("name.multiple", patientsWhere((p) => p.name?.length > 1));
  record("name.givenOnly", patientsWhere((p) => !!p.name?.length && p.name.every((n: Json) => !n.family)));
  record("name.punctuation", patientsWhere((p) => /['’-]|[^\x00-\x7f]/.test(JSON.stringify(p.name ?? []))));
  for (const g of ["male", "female", "other", "unknown"]) record(`gender.${g}`, patientsWhere((p) => p.gender === g));
  record("birthDate.partial", patientsWhere((p) => !!p.birthDate && p.birthDate.length < 10));
  record("birthDate.missing", patientsWhere((p) => !p.birthDate));
  const now = new Date();
  const yearsAgo = (n: number) => new Date(Date.UTC(now.getUTCFullYear() - n, now.getUTCMonth(), now.getUTCDate())).toISOString().slice(0, 10);
  record("age.over100", patientsWhere((p) => !p.deceasedDateTime && !!p.birthDate && p.birthDate <= yearsAgo(100)));
  record("age.newborn", patientsWhere((p) => !!p.birthDate && p.birthDate > yearsAgo(1)));
  const families = new Map<string, number>();
  for (const p of patients) for (const f of new Set<string>((p.name ?? []).map((n: Json) => n.family))) families.set(f, (families.get(f) ?? 0) + 1);
  record("search.sharedFamily", patientsWhere((p) => (families.get(p.name?.[0]?.family) ?? 0) > 1));

  for (const [kind, list] of Object.entries(VITAL_CODES)) {
    for (const code of list) record(`vital.${kind}.${code}`, where(observations, (o) => codes(o.code).includes(code)));
  }
  const quantities = (o: Json): Json[] => [o.valueQuantity, ...(o.component ?? []).map((c: Json) => c.valueQuantity)].filter(Boolean);
  const ucum = new Map<string, number>();
  for (const o of observations) for (const q of quantities(o)) ucum.set(String(q.code), (ucum.get(String(q.code)) ?? 0) + 1);
  record("vital.rawFloat", where(observations, (o) => quantities(o).some((q) => String(q.value).split(".")[1]?.length! > 3)));
  record("vital.retracted", where(observations, (o) => ["entered-in-error", "cancelled"].includes(o.status)));

  const byPatient = new Map<string, Json[]>(patients.map((p) => [p.id, []]));
  for (const o of observations) byPatient.get(patientOf(o))?.push(o);
  const bpOf = (os: Json[]) => os.filter((o) => VITAL_CODES.bp.some((c) => codes(o.code).includes(c)));
  record("bp.none", [...byPatient].filter(([, os]) => !bpOf(os).length).map(([id]) => id));
  record("bp.sameDay", [...byPatient].filter(([, os]) => new Set(bpOf(os).map((o) => dateOf(o).slice(0, 10))).size < bpOf(os).length).map(([id]) => id));
  record("bp.only2021OrOlder", [...byPatient].filter(([, os]) => bpOf(os).length && bpOf(os).every((o) => dateOf(o) < "2022")).map(([id]) => id));
  // A vital with readings, none of them among the newest 50 combined.
  record(
    "vital.beyondFirstPage",
    [...byPatient]
      .filter(([, os]) => {
        const sorted = [...os].sort((a, b) => Date.parse(dateOf(b)) - Date.parse(dateOf(a)));
        const kinds = (rs: Json[]) => new Set(Object.entries(VITAL_CODES).filter(([, l]) => rs.some((o) => l.some((c) => codes(o.code).includes(c)))).map(([k]) => k));
        return kinds(sorted.slice(0, 50)).size < kinds(sorted).size;
      })
      .map(([id]) => id),
  );
  const latestBp = (os: Json[]) => {
    const o = bpOf(os).sort((a, b) => Date.parse(dateOf(b)) - Date.parse(dateOf(a)))[0];
    const value = (code: string) => o?.component?.find((c: Json) => codes(c.code).includes(code))?.valueQuantity?.value;
    return o ? `${Math.round(value(BP_SYSTOLIC))}/${Math.round(value(BP_DIASTOLIC))}` : undefined;
  };
  for (const target of ["139/89", "140/90", "179/119", "180/120"]) {
    record(`bp.boundary.${target}`, [...byPatient].filter(([, os]) => latestBp(os) === target).map(([id]) => id));
  }

  const status = (cc: Json | undefined) => codes(cc)[0];
  for (const s of ["active", "recurrence", "relapse", "resolved", "inactive"]) record(`condition.${s}`, where(conditions, (c) => status(c.clinicalStatus) === s));
  for (const s of ["refuted", "entered-in-error"]) record(`condition.${s}`, where(conditions, (c) => status(c.verificationStatus) === s));
  for (const code of HTN_CODES) record(`hypertension.${code}`, where(conditions, (c) => codes(c.code).includes(code)));

  const active = (rs: Json[]) => new Set(where(rs, (r) => r.status === "active"));
  const [activeRequests, activeStatements] = [active(requests), active(statements)];
  record("medication.request.active", activeRequests);
  record("medication.request.reference", where(requests, (r) => r.status === "active" && !!r.medicationReference));
  record("medication.statementOnly", [...activeStatements].filter((id) => !activeRequests.has(id)));
  record("medication.both", [...activeStatements].filter((id) => activeRequests.has(id)));
  record("medication.stoppedOrCompleted", where(requests, (r) => ["stopped", "completed"].includes(r.status)));

  for (const [type, rs] of Object.entries(history)) record(`history.${type}`, rs.map(patientOf));

  const server = {
    patients: patients.length,
    vitalObservations: observations.length,
    conditions: conditions.length,
    medicationRequests: requests.length,
    medicationStatements: statements.length,
    versionIdOnEveryPatient: patients.every((p) => !!p.meta?.versionId),
    ucumCodes: Object.fromEntries(ucum),
  };
  await writeOut("audit.json", { generatedAt: now.toISOString(), server, cases });

  console.log(server);
  for (const [name, c] of Object.entries(cases)) console.log(`${c.count ? "covered" : "MISSING"}  ${name}  ${c.count}`);
});

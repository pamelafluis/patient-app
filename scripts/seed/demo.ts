// Two Synthea patients with recent events added, for demonstrating the pre-visit brief.
// See docs/synthetic-data-plan.md, "Demo patients". Dry run unless --apply.
//   bun scripts/seed/demo.ts            show what would be written
//   bun scripts/seed/demo.ts --apply    write it (needs product owner approval)
// Reads the two Synthea bundles from scripts/seed/out/synthea-demo/.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BP_DIASTOLIC, BP_SYSTOLIC, LOINC, VITAL_CODES } from "../../packages/shared/src/chart.ts";
import { main, OUT_DIR, RUN_SYSTEM, TAG_CODE, TAG_SYSTEM, type Json } from "./lib.ts";

/** What the app reads. Claims, notes, care plans and the like are left behind. */
const KEPT = ["Patient", "Encounter", "Observation", "Condition", "MedicationRequest", "MedicationStatement", "Medication", "AllergyIntolerance", "Immunization", "Procedure"];
/** References and fields that would point at resources we don't load. */
const DROPPED = [
  "meta", "text", "identifier", "extension", "encounter", "context", "participant", "serviceProvider", "location", "hospitalization",
  "requester", "recorder", "asserter", "performer", "reasonReference", "report", "partOf", "basedOn", "generalPractitioner", "managingOrganization",
];
const VITALS: readonly string[] = Object.values(VITAL_CODES).flat();

const SNOMED = "http://snomed.info/sct";
const CLINICAL = "http://terminology.hl7.org/CodeSystem/condition-clinical";
const concept = (text: string, code?: string, system = SNOMED) => ({ text, ...(code ? { coding: [{ system, code, display: text }] } : {}) });

type Event = (subject: Json) => Json;

const quantity = (value: number, code: string, unit = code) => ({ value, unit, system: "http://unitsofmeasure.org", code });
const observation = (subject: Json, loinc: string, when: string, extra: Json) => ({
  resourceType: "Observation",
  status: "final",
  category: [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "vital-signs" }] }],
  code: { coding: [{ system: LOINC, code: loinc }] },
  subject,
  effectiveDateTime: when,
  ...extra,
});
const bp = (when: string, systolic: number, diastolic: number): Event => (s) =>
  observation(s, "85354-9", when, {
    component: [
      { code: { coding: [{ system: LOINC, code: BP_SYSTOLIC }] }, valueQuantity: quantity(systolic, "mm[Hg]", "mmHg") },
      { code: { coding: [{ system: LOINC, code: BP_DIASTOLIC }] }, valueQuantity: quantity(diastolic, "mm[Hg]", "mmHg") },
    ],
  });
const heartRate = (when: string, value: number): Event => (s) => observation(s, "8867-4", when, { valueQuantity: quantity(value, "/min") });

export interface DemoPatient {
  key: string;
  /** Start of the Synthea file name. Synthea names are made up. */
  file: string;
  /** Records added after the Synthea history. Dated after the last visit unless noted. */
  add: Event[];
  /** Dose text for a Synthea prescription, matched on the drug name; Synthea writes none. */
  doses?: Record<string, string>;
  /** Synthea conditions left out of the demo copy. */
  omit?: RegExp;
  /** Changes to the Patient resource, for demographics Synthea always writes in full. */
  patient?: Json;
}

/** Findings that would distract in a demo. */
const SENSITIVE = /intimate partner abuse|criminal record|violence in the environment/i;

export const DEMO_PATIENTS: DemoPatient[] = [
  // Last Synthea visit 2026-08-25. Fills the brief: four changes, four open items, three questions.
  {
    key: "brief",
    file: "Keshia_Cherly_Dicki_",
    omit: /intimate partner abuse/i,
    doses: { "lisinopril 10 MG Oral Tablet": "1 tablet once daily" },
    add: [
      // Dated on the visit itself, so it isn't counted as a new record.
      (subject) => ({
        resourceType: "MedicationStatement",
        status: "active",
        subject,
        medicationCodeableConcept: { text: "lisinopril 10 MG Oral Tablet" },
        dosage: [{ text: "2 tablets once daily" }],
        dateAsserted: "2026-08-25",
      }),
      (subject) => ({
        resourceType: "Condition",
        clinicalStatus: { coding: [{ system: CLINICAL, code: "active" }] },
        code: concept("Chronic sinusitis (disorder)", "40055000"),
        subject,
        onsetDateTime: "2026-10-14",
      }),
      (patient) => ({
        resourceType: "AllergyIntolerance",
        clinicalStatus: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical", code: "active" }] },
        code: concept("Penicillin V (substance)"),
        patient,
        recordedDate: "2026-10-14",
        reaction: [{ manifestation: [concept("Eruption of skin (disorder)", "271807003")] }],
      }),
      (subject) => ({
        resourceType: "MedicationStatement",
        status: "active",
        subject,
        medicationCodeableConcept: { text: "Ibuprofen 400 MG Oral Tablet" },
        dosage: [{ text: "1 tablet three times daily for joint pain" }],
        dateAsserted: "2026-11-20",
      }),
      bp("2026-11-20T09:00:00Z", 152, 94),
    ],
  },
  // Last Synthea visit 2026-05-05. A severe reading, a second vital change and an immunization.
  {
    key: "urgent",
    file: "Adolph_Hansen_",
    add: [
      (patient) => ({
        resourceType: "Immunization",
        status: "completed",
        vaccineCode: { text: "Influenza, split virus, trivalent, PF" },
        patient,
        occurrenceDateTime: "2026-10-20",
      }),
      bp("2026-11-27T09:00:00Z", 186, 122),
      heartRate("2026-11-27T09:00:00Z", 108),
    ],
  },
  // The walkthrough video's patients (apps/web/demo/capabilities.e2e.ts).
  // Aged 86, last visit 2026-11-28: ten active prescriptions and a long encounter history.
  { key: "long", file: "Noel_Belen_Rowe_", omit: SENSITIVE, add: [] },
  // Died 2023-10-19.
  { key: "deceased", file: "Theo_Larkin_", omit: SENSITIVE, add: [] },
  // A record transferred from another practice: birth year only, and a recent temperature in °F.
  {
    key: "transfer",
    file: "Latanya_Hand_",
    omit: SENSITIVE,
    patient: { birthDate: "1983" },
    add: [(s) => observation(s, "8310-5", "2026-11-24T10:30:00Z", { valueQuantity: quantity(101.3, "[degF]", "°F") })],
  },
];

const wanted = (r: Json) => KEPT.includes(r.resourceType) && (r.resourceType !== "Observation" || r.code?.coding?.some((c: Json) => VITALS.includes(c.code)));

/** The resources to load for one patient: the Synthea history cut down and retagged, then the added events. */
export function buildDemo(spec: DemoPatient, bundle: Json, runId = new Date().toISOString().slice(0, 10)): Json[] {
  const meta = { tag: [{ system: TAG_SYSTEM, code: TAG_CODE }, { system: RUN_SYSTEM, code: runId }] };
  const entries: Json[] = bundle.entry.filter((e: Json) => wanted(e.resource) && !spec.omit?.test(e.resource.code?.text ?? ""));
  // Fixed ids with PUT, so reruns update the same resources. Synthea's own ids repeat for the same seed.
  const ids = new Map(entries.map((e) => [e.fullUrl, { type: e.resource.resourceType, id: `pas-demo-${e.resource.id}` }]));
  const patient = entries.find((e) => e.resource.resourceType === "Patient")!;
  const subject = { reference: `Patient/${ids.get(patient.fullUrl)!.id}` };

  const relink = (value: any): any => {
    if (Array.isArray(value)) return value.map(relink);
    if (!value || typeof value !== "object") return value;
    if (typeof value.reference === "string") {
      const target = ids.get(value.reference);
      if (!target) throw new Error(`${spec.key}: a reference points at a resource that isn't loaded`);
      return { reference: `${target.type}/${target.id}` };
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, relink(v)]));
  };

  const history = entries.map(({ fullUrl, resource }) => {
    const copy = Object.fromEntries(Object.entries(resource as Json).filter(([k]) => !DROPPED.includes(k)));
    const dose = spec.doses?.[resource.medicationCodeableConcept?.text];
    if (dose && resource.status === "active") copy.dosageInstruction = [{ ...copy.dosageInstruction?.[0], text: dose }];
    if (resource.resourceType === "Patient") Object.assign(copy, spec.patient);
    return { ...relink(copy), id: ids.get(fullUrl)!.id, meta };
  });
  const added = spec.add.map((event, i) => ({ id: `pas-demo-${spec.key}-${i + 1}`, ...event(subject), meta }));
  return [...history, ...added];
}

export async function readDemo(): Promise<{ spec: DemoPatient; resources: Json[] }[]> {
  const dir = fileURLToPath(new URL("synthea-demo/", OUT_DIR));
  const files = existsSync(dir) ? readdirSync(dir) : [];
  return Promise.all(
    DEMO_PATIENTS.map(async (spec) => {
      const file = files.find((f) => f.startsWith(spec.file));
      if (!file) throw new Error(`No ${spec.file}*.json in scripts/seed/out/synthea-demo/. See docs/synthetic-data-plan.md.`);
      return { spec, resources: buildDemo(spec, await Bun.file(dir + file).json()) };
    }),
  );
}

if (import.meta.main) {
  const patients = await readDemo();
  for (const { spec, resources } of patients) {
    const counts: Record<string, number> = {};
    for (const r of resources) counts[r.resourceType] = (counts[r.resourceType] ?? 0) + 1;
    console.log(spec.key, resources.find((r) => r.resourceType === "Patient")!.id, counts);
  }
  if (!process.argv.includes("--apply")) {
    console.log("Dry run: nothing was written. Add --apply to load.");
  } else {
    await main(async ({ transaction }) => {
      for (const { spec, resources } of patients) {
        await transaction(resources.map((resource) => ({ resource, request: { method: "PUT", url: `${resource.resourceType}/${resource.id}` } })));
        console.log("loaded", spec.key, resources.length);
      }
    });
  }
}

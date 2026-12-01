/** FHIR queries behind the chart, shared by the chart routes and the pre-visit brief. */
import {
  LOINC,
  VITAL_CODES,
  VITAL_KINDS,
  type HistorySection,
  type Section,
  type VitalKind,
  type VitalReading,
} from "@patient-app/shared";
import { describeFhirError } from "./errors.ts";
import { FhirClient, FhirError } from "./fhir/client.ts";
import { nextLinkOf, OFFSET_PAGING } from "./fhir/paging.ts";
import { includedMedications, toCondition, toMedication } from "./mappers/clinical.ts";
import { readingsOf } from "./mappers/vitals.ts";

type Json = Record<string, any>;
export type Bundle = { entry?: { resource?: Json }[]; link?: { relation?: string; url?: string }[] };

export const resourcesOf = (b: Bundle): Json[] => (b.entry ?? []).map((e) => e.resource).filter((r): r is Json => !!r);
export const codeParam = (kinds: readonly VitalKind[]) =>
  kinds
    .flatMap((k) => VITAL_CODES[k])
    .map((c) => `${LOINC}|${c}`)
    .join(",");
export const nonNull = <T>(x: T | null): x is T => x !== null;
export const isMedicationRecord = (r: Json) => r.resourceType === "MedicationRequest" || r.resourceType === "MedicationStatement";

export const VITALS_PAGE = 50;
const LIST_PAGE = 50;
export const HISTORY_PAGE = 20;
/** The per-vital fallback asks for a few, in case the newest is cancelled or has no value. */
const FALLBACK_COUNT = 5;

/** A failing section reports itself; the rest still loads. */
export async function section<T>(load: () => Promise<{ data: T; notice?: string }>, signal: AbortSignal): Promise<Section<T>> {
  try {
    return { status: "ok", ...(await load()) };
  } catch (e) {
    if (e instanceof FhirError && !signal.aborted) {
      return { status: "error", message: describeFhirError(e).message };
    }
    throw e;
  }
}

/** The newest page of all five vitals together. `truncated` means older observations exist. */
export async function recentVitals(fhir: FhirClient, id: string, signal: AbortSignal) {
  const q = new URLSearchParams({ patient: id, code: codeParam(VITAL_KINDS), _sort: "-date", _count: String(VITALS_PAGE), ...OFFSET_PAGING });
  const { body } = await fhir.get<Bundle>(`Observation?${q}`, signal);
  return { resources: resourcesOf(body), truncated: !!nextLinkOf(body) };
}

/** One vital's newest few readings, optionally only those on or before a date. */
export async function vitalReadings(fhir: FhirClient, id: string, kind: VitalKind, signal: AbortSignal, onOrBefore?: string) {
  const q = new URLSearchParams({
    patient: id,
    code: codeParam([kind]),
    ...(onOrBefore ? { date: `le${onOrBefore}` } : {}),
    _sort: "-date",
    _count: String(FALLBACK_COUNT),
    ...OFFSET_PAGING,
  });
  const { body } = await fhir.get<Bundle>(`Observation?${q}`, signal);
  return readingsOf(resourcesOf(body), kind);
}

/** The latest reading of each vital. Pass `recent` to reuse a page already fetched. */
export async function latestVitals(fhir: FhirClient, id: string, signal: AbortSignal, recent?: Awaited<ReturnType<typeof recentVitals>>) {
  const { resources, truncated } = recent ?? (await recentVitals(fhir, id, signal));
  const out = {} as Record<VitalKind, VitalReading | null>;
  await Promise.all(
    VITAL_KINDS.map(async (kind) => {
      let reading = readingsOf(resources, kind)[0] ?? null;
      // Not in the newest page and there is more: ask for this vital alone before saying "no reading".
      if (!reading && truncated) reading = (await vitalReadings(fhir, id, kind, signal))[0] ?? null;
      out[kind] = reading;
    }),
  );
  return { data: out };
}

export async function activeConditions(fhir: FhirClient, id: string, signal: AbortSignal) {
  const q = new URLSearchParams({ patient: id, "clinical-status": "active,recurrence,relapse", _count: String(LIST_PAGE) });
  const { body } = await fhir.get<Bundle>(`Condition?${q}`, signal);
  const resources = resourcesOf(body).filter((r) => r.resourceType === "Condition");
  return { data: { items: resources.map(toCondition).filter(nonNull), more: !!nextLinkOf(body) }, resources };
}

/** Prescribed (MedicationRequest) and Reported (MedicationStatement) are fetched separately and never merged. */
export async function activeMedications(fhir: FhirClient, id: string, signal: AbortSignal) {
  const requestQ = new URLSearchParams({ patient: id, status: "active", _include: "MedicationRequest:medication", _count: String(LIST_PAGE) });
  const statementQ = new URLSearchParams({ patient: id, status: "active", _count: String(LIST_PAGE) });
  const [req, stmt] = await Promise.allSettled([
    fhir.get<Bundle>(`MedicationRequest?${requestQ}`, signal),
    fhir.get<Bundle>(`MedicationStatement?${statementQ}`, signal),
  ]);
  if (req.status === "rejected" && stmt.status === "rejected") throw req.reason;
  if (signal.aborted) throw signal.reason;
  const bundles = [req, stmt].flatMap((r) => (r.status === "fulfilled" ? [r.value.body] : []));
  const records = bundles.flatMap((b) => {
    const rs = resourcesOf(b);
    const included = includedMedications(rs);
    return rs.filter(isMedicationRecord).map((resource) => ({ resource, included }));
  });
  const items = records.map((r) => toMedication(r.resource, r.included)).filter(nonNull);
  // One source failing must not look like "none recorded": say which half is missing.
  const notice = req.status === "rejected" ? "Prescriptions couldn't be loaded." : stmt.status === "rejected" ? "Reported medications couldn't be loaded." : undefined;
  return { data: { items, more: bundles.some((b) => !!nextLinkOf(b)) }, notice, records };
}

/** First-page search for a history section. Past medications span two resource types, so they are not here. */
export function historySearch(name: Exclude<HistorySection, "medications">, patient: string, extra: Record<string, string> = {}): string {
  const searches: Record<typeof name, [string, Record<string, string>]> = {
    conditions: ["Condition", { "clinical-status": "resolved,inactive,remission" }],
    allergies: ["AllergyIntolerance", {}],
    encounters: ["Encounter", { _sort: "-date" }],
    procedures: ["Procedure", { _sort: "-date" }],
    immunizations: ["Immunization", { _sort: "-date" }],
  };
  const [type, params] = searches[name];
  return `${type}?${new URLSearchParams({ patient, ...params, ...extra, _count: String(HISTORY_PAGE) })}`;
}

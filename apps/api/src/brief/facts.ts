/** Gathers the records a brief may cite and works out everything that code can. */
import {
  ageOn,
  agoLabel,
  BRIEF_SECTIONS,
  bpStatus,
  dateValue,
  VITAL_KINDS,
  VITAL_LABELS,
  type BriefGap,
  type BriefSection,
  type BriefSourceKind,
  type Section,
  type VitalKind,
  type VitalReading,
} from "@patient-app/shared";
import { activeConditions, activeMedications, historySearch, latestVitals, nonNull, recentVitals, resourcesOf, section, vitalReadings, type Bundle } from "../chart-loaders.ts";
import { FhirClient } from "../fhir/client.ts";
import { nextLinkOf } from "../fhir/paging.ts";
import { toCondition, toHistoryItem, toMedication } from "../mappers/clinical.ts";
import { readingsOf } from "../mappers/vitals.ts";
import type { BriefFact } from "./model.ts";

/** A fact before it is numbered and dated against `asOf`. */
type Draft = Pick<BriefFact, "kind" | "label" | "date" | "status" | "note" | "link" | "medication">;
interface Loaded {
  facts: Draft[];
  truncated: boolean;
}

const day = (date: string) => date.slice(0, 10);
const onOrBefore = (date: string | undefined, limit: string) => !!date && dateValue(day(date)) <= dateValue(limit);

/** The same day one year earlier; 29 February becomes 28 February. */
export function yearBefore(date: string): string {
  const [y, m, d] = date.split("-") as [string, string, string];
  return `${Number(y) - 1}-${m}-${m === "02" && d === "29" ? "28" : d}`;
}

const BP_NOTES = { "review-now": "needs review now", "above-goal": "above goal", "at-goal": "at goal" } as const;

function vitalFact(kind: VitalKind, r: VitalReading, which: "latest" | "earlier", birthDate: string): Draft {
  const status =
    kind === "bp" && r.unit === "mmHg" && r.systolic !== undefined && r.diastolic !== undefined
      ? bpStatus(r.systolic, r.diastolic, ageOn(birthDate, day(r.date ?? "")))
      : null;
  const goal = status ? BP_NOTES[status] : undefined;
  return {
    kind: "vital",
    label: `${VITAL_LABELS[kind]} ${r.text}${r.unit ? ` ${r.unit}` : ""}`,
    date: r.date,
    note: goal ? `${which}, ${goal}` : which,
    link: { tab: "trends", vital: kind },
  };
}

/** The latest reading of each vital, plus the one it changed from: the newest on or before `since`. */
async function vitalFacts(fhir: FhirClient, id: string, since: string, signal: AbortSignal, birthDate: string): Promise<Loaded> {
  const recent = await recentVitals(fhir, id, signal);
  const { data: latest } = await latestVitals(fhir, id, signal, recent);
  const perKind = await Promise.all(
    VITAL_KINDS.map(async (kind) => {
      const now = latest[kind];
      if (!now) return [];
      if (onOrBefore(now.date, since)) return [vitalFact(kind, now, "latest", birthDate)];
      let earlier = readingsOf(recent.resources, kind).find((r) => onOrBefore(r.date, since));
      if (!earlier && recent.truncated) earlier = (await vitalReadings(fhir, id, kind, signal, since)).find((r) => onOrBefore(r.date, since));
      return [vitalFact(kind, now, "latest", birthDate), ...(earlier ? [vitalFact(kind, earlier, "earlier", birthDate)] : [])];
    }),
  );
  return { facts: perKind.flat(), truncated: false };
}

async function conditionFacts(fhir: FhirClient, id: string, signal: AbortSignal): Promise<Loaded> {
  const { data, resources } = await activeConditions(fhir, id, signal);
  const facts = resources
    .map(toCondition)
    .filter(nonNull)
    .map((c): Draft => ({ kind: "condition", label: c.name, date: c.since, status: "active", link: { tab: "summary" } }));
  return { facts, truncated: data.more };
}

async function medicationFacts(fhir: FhirClient, id: string, signal: AbortSignal) {
  const { data, notice, records } = await activeMedications(fhir, id, signal);
  const facts = records
    .map(({ resource, included }): Draft | null => {
      const med = toMedication(resource, included);
      if (!med) return null;
      return {
        kind: "medication",
        label: `${med.name}${med.dose ? `, ${med.dose}` : ""} (${med.source.toLowerCase()})`,
        date: toHistoryItem("medications", resource, included)?.date,
        status: "active",
        link: { tab: "summary" },
        medication: { name: med.name, dose: med.dose, source: med.source },
      };
    })
    .filter(nonNull);
  return { data: { facts, truncated: data.more }, notice };
}

const HISTORY_KINDS = { allergies: "allergy", encounters: "encounter", immunizations: "immunization" } as const satisfies Record<string, BriefSourceKind>;

/** The newest page of one history type. */
async function historyFacts(fhir: FhirClient, name: keyof typeof HISTORY_KINDS, id: string, signal: AbortSignal, extra: Record<string, string> = {}): Promise<Loaded> {
  const { body } = await fhir.get<Bundle>(historySearch(name, id, extra), signal);
  const facts = resourcesOf(body)
    .filter((r) => r.resourceType !== "OperationOutcome" && r.status !== "cancelled")
    .map((r) => toHistoryItem(name, r))
    .filter(nonNull)
    .map((h): Draft => ({
      kind: HISTORY_KINDS[name],
      label: h.detail ? `${h.title} (${h.detail})` : h.title,
      date: h.date,
      status: h.status,
      link: { tab: "history", section: name },
    }));
  return { facts, truncated: !!nextLinkOf(body) };
}

export interface BriefRecords {
  since: string;
  facts: BriefFact[];
  notIncluded: BriefGap[];
  littleData: boolean;
  /** Set only when no section at all could be loaded. */
  failure?: string;
}

export async function gatherRecords(fhir: FhirClient, id: string, asOf: string, signal: AbortSignal, birthDate: Promise<string>): Promise<BriefRecords> {
  // Encounters before `asOf` come first: the "changed since" date decides which older vitals to fetch.
  const encounters = section(async () => {
    const loaded = await historyFacts(fhir, "encounters", id, signal, { date: `lt${asOf}` });
    return { data: { ...loaded, facts: loaded.facts.filter((f) => !f.date || day(f.date) < asOf) } };
  }, signal);
  const lastVisit = encounters.then((s) => {
    const dates = s.status === "ok" ? s.data.facts.filter((f) => f.date && f.status !== "planned").map((f) => day(f.date!)) : [];
    return dates.sort((a, b) => dateValue(b) - dateValue(a))[0];
  });
  const since = lastVisit.then((visit) => visit ?? yearBefore(asOf));

  const sections: Record<BriefSection, Promise<Section<Loaded>>> = {
    vitals: since.then((s) => section(async () => ({ data: await vitalFacts(fhir, id, s, signal, await birthDate) }), signal)),
    conditions: section(async () => ({ data: await conditionFacts(fhir, id, signal) }), signal),
    medications: section(() => medicationFacts(fhir, id, signal), signal),
    allergies: section(async () => ({ data: await historyFacts(fhir, "allergies", id, signal) }), signal),
    encounters,
    immunizations: section(async () => ({ data: await historyFacts(fhir, "immunizations", id, signal) }), signal),
  };
  const [from, visit, loaded] = await Promise.all([since, lastVisit, Promise.all(BRIEF_SECTIONS.map((name) => sections[name]))]);

  const drafts: Draft[] = [];
  const notIncluded: BriefGap[] = [];
  BRIEF_SECTIONS.forEach((name, i) => {
    const result = loaded[i]!;
    if (result.status === "error") {
      notIncluded.push({ section: name, reason: "failed" });
      return;
    }
    // A notice means one of the two medication searches failed.
    if (result.notice) notIncluded.push({ section: name, reason: "failed" });
    // Encounters are read for the last visit. Once that is found, older ones being unread isn't worth a warning.
    if (result.data.truncated && !(name === "encounters" && visit)) notIncluded.push({ section: name, reason: "truncated" });
    drafts.push(...result.data.facts);
  });

  const facts = drafts.map((draft, i): BriefFact => ({
    id: `S${i + 1}`,
    ...draft,
    ago: agoLabel(draft.date, asOf)?.label,
    afterSince: !!draft.date && dateValue(day(draft.date)) > dateValue(from),
  }));
  const errors = loaded.flatMap((s) => (s.status === "error" ? [s.message] : []));
  // A section that failed could hold recent records, so nothing is claimed then.
  const yearAgo = dateValue(yearBefore(asOf));
  const littleData = !notIncluded.some((g) => g.reason === "failed") && !facts.some((f) => f.date && dateValue(day(f.date)) > yearAgo);
  return { since: from, facts, notIncluded, littleData, failure: errors.length === loaded.length ? errors[0] : undefined };
}

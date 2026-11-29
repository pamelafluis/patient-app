// Checks one case against the app's API. Used by the offline test (in-memory
// server) and by the phase 7 suite (real server, locally or deployed).
import { expect } from "bun:test";
import type { ChartSummary, HistoryPage, PatientPage, VitalHistory } from "../../packages/shared/src/index.ts";
import type { Case } from "./cases.ts";

/** GETs an /api path and returns the parsed body; throws on any non-2xx status. */
export type GetJson = <T>(path: string) => Promise<T>;

async function pages<T extends { nextCursor?: string }>(get: GetJson, path: string): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  do {
    const sep = path.includes("?") ? "&" : "?";
    const page: T = await get<T>(cursor ? `${path}${sep}cursor=${encodeURIComponent(cursor)}` : path);
    out.push(page);
    cursor = page.nextCursor;
  } while (cursor && out.length < 50);
  return out;
}

export const searchIds = async (get: GetJson, query: string) =>
  (await pages<PatientPage>(get, `/api/patients?name=${encodeURIComponent(query)}`)).flatMap((p) => p.items.map((i) => i.id));

const sorted = (xs: string[]) => [...xs].sort();

export async function checkCase(get: GetJson, c: Pick<Case, "patientId" | "expect">): Promise<void> {
  const e = c.expect;
  const id = encodeURIComponent(c.patientId);
  const s = await get<ChartSummary>(`/api/patients/${id}/summary`);

  for (const field of ["displayName", "gender", "birthDate", "age"] as const) {
    if (e[field] !== undefined) expect({ [field]: s.patient[field] }).toEqual({ [field]: e[field] });
  }
  if (s.vitals.status !== "ok") throw new Error(`vitals: ${s.vitals.message}`);
  for (const [kind, want] of Object.entries(e.vitals ?? {})) {
    const got = s.vitals.data[kind as keyof typeof s.vitals.data];
    expect({ [kind]: got && { text: got.text, unit: got.unit } }).toEqual({ [kind]: want });
  }
  if (e.conditions) {
    if (s.conditions.status !== "ok") throw new Error(`conditions: ${s.conditions.message}`);
    expect(sorted(s.conditions.data.items.map((i) => i.name))).toEqual(sorted(e.conditions));
  }
  if (e.medications) {
    if (s.medications.status !== "ok") throw new Error(`medications: ${s.medications.message}`);
    expect(sorted(s.medications.data.items.map((m) => `${m.source}: ${m.name}`))).toEqual(sorted(e.medications.map((m) => `${m.source}: ${m.name}`)));
    for (const { name, source, dose } of e.medications.filter((m) => m.dose)) {
      expect(s.medications.data.items).toContainEqual(expect.objectContaining({ name, source, dose }));
    }
  }

  const history = async (section: string) => (await pages<HistoryPage>(get, `/api/patients/${id}/history/${section}`)).flatMap((p) => p.items);
  if (e.pastConditions) expect(sorted((await history("conditions")).map((i) => i.title))).toEqual(sorted(e.pastConditions));
  if (e.pastMedications) expect(sorted((await history("medications")).map((i) => i.title))).toEqual(sorted(e.pastMedications));
  for (const section of e.history ?? []) {
    const page = await get<HistoryPage>(`/api/patients/${id}/history/${section}`);
    expect({ section, any: page.items.length > 0 }).toEqual({ section, any: true });
  }

  if (e.longHistory) {
    const found = await pages<HistoryPage>(get, `/api/patients/${id}/history/${e.longHistory.section}`);
    expect(found.length).toBeGreaterThan(1);
    expect(new Set(found.flatMap((p) => p.items.map((i) => i.id))).size).toBe(e.longHistory.total);
  }

  if (e.trend) {
    const trend = await pages<VitalHistory>(get, `/api/patients/${id}/vitals/${e.trend.kind}`);
    expect(trend.flatMap((p) => p.readings.map((r) => r.text))).toEqual(e.trend.texts);
  }
  for (const query of e.foundBy ?? []) {
    expect({ query, found: (await searchIds(get, query)).includes(c.patientId) }).toEqual({ query, found: true });
  }
}

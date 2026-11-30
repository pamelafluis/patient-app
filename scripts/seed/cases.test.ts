// Offline check of the case definitions: each case's resources, served by a small
// in-memory FHIR server, must produce its expected result through the real API.
// Catches a wrong case or expectation before anything is written to a server.
import { describe, expect, test } from "bun:test";
import { createApp } from "../../apps/api/src/app.ts";
import { envConfigProvider } from "../../apps/api/src/config.ts";
import { checkCase, searchIds, type GetJson } from "./assertions.ts";
import { buildCases, entriesOf } from "./cases.ts";
import { TAG_CODE, type Json } from "./lib.ts";

const BASE = "https://fhir.test/r4";
const NOW = new Date("2026-11-25T12:00:00Z");
const cases = buildCases(NOW);
const store: Json[] = cases.flatMap((c) => c.resources);

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Only the searches the app makes. */
function search(url: URL): Json {
  const [type, id] = url.pathname.slice("/r4/".length).split("/") as [string, string?];
  if (id) return store.find((r) => r.resourceType === type && r.id === id)!;
  const q = url.searchParams;
  let found = store.filter((r) => r.resourceType === type);
  const list = (name: string) => q.get(name)?.split(",");
  const patient = q.get("patient");
  if (patient) found = found.filter((r) => (r.subject ?? r.patient)?.reference === `Patient/${patient}`);
  for (const word of q.getAll("name")) {
    found = found.filter((r) => (r.name ?? []).some((n: Json) => [n.family, ...(n.given ?? [])].some((part) => part && fold(part).startsWith(fold(word)))));
  }
  const codes = list("code")?.map((c) => c.split("|")[1]);
  if (codes) found = found.filter((r) => r.code.coding.some((c: Json) => codes.includes(c.code)));
  const clinical = list("clinical-status");
  if (clinical) found = found.filter((r) => clinical.includes(r.clinicalStatus?.coding[0].code));
  const status = list("status");
  if (status) found = found.filter((r) => status.includes(r.status));
  if (q.get("_sort") === "-date") found = [...found].sort((a, b) => Date.parse(b.effectiveDateTime ?? 0) - Date.parse(a.effectiveDateTime ?? 0));

  const offset = Number(q.get("_offset") ?? 0);
  const count = Number(q.get("_count") ?? 20);
  const page = found.slice(offset, offset + count);
  const refs = q.has("_include") ? page.map((r) => r.medicationReference?.reference).filter(Boolean) : [];
  const included = store.filter((r) => refs.includes(`${r.resourceType}/${r.id}`));
  const next = new URL(url);
  next.searchParams.set("_offset", String(offset + count));
  return {
    resourceType: "Bundle",
    entry: [...page, ...included].map((resource) => ({ resource })),
    link: offset + count < found.length ? [{ relation: "next", url: next.toString() }] : [],
  };
}

const app = createApp({
  config: envConfigProvider({ FHIR_BASE_URL: BASE, CURSOR_KEY: "k".repeat(40) }),
  fetch: (async (input: string | URL | Request) => Response.json(search(new URL(String(input))))) as typeof fetch,
  now: () => NOW,
});
const get: GetJson = async <T>(path: string) => {
  const res = await app.request(path);
  if (!res.ok) throw new Error(`${res.status} ${path}`);
  return (await res.json()) as T;
};

describe("synthetic cases", () => {
  for (const c of cases) test(c.name, () => checkCase(get, c));

  test("a shared family name spans several pages", async () => {
    expect((await searchIds(get, "Zzcase")).length).toBeGreaterThan(20);
  });

  test("ids are unique, valid and every resource is tagged", () => {
    const keys = store.map((r) => `${r.resourceType}/${r.id}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const r of store) {
      expect(r.id).toMatch(/^pas-[A-Za-z0-9.-]{1,60}$/);
      expect(r.meta.tag[0].code).toBe(TAG_CODE);
    }
    expect(entriesOf(cases[0]!)[0]!.request).toEqual({ method: "PUT", url: `Patient/${cases[0]!.patientId}` });
  });
});

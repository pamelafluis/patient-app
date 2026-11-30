// Phase 7: every case in expected.json against the API and the real FHIR server.
// Not part of `bun run test`.
//   bun run test:synthetic                          the app in-process, using .env
//   SITE_URL=… ACCESS_TOKEN=… bun run test:synthetic    the deployed API
// BASELINE_ONLY=1 checks just the baseline examples (usable before the load).
// WRITES=1 also edits the synthetic edit-safety patient (needs approval; in-process only).
import { beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../../apps/api/src/app.ts";
import { envConfigProvider } from "../../apps/api/src/config.ts";
import type { PatientDetail } from "../../packages/shared/src/index.ts";
import { checkCase, searchIds, type GetJson } from "./assertions.ts";
import type { Case } from "./cases.ts";
import { connect, OUT_DIR, type Json } from "./lib.ts";

const { SITE_URL, ACCESS_TOKEN, BASELINE_ONLY, WRITES } = process.env;
if (SITE_URL && !ACCESS_TOKEN) throw new Error("SITE_URL needs ACCESS_TOKEN");

const manifest = (await Bun.file(new URL("expected.json", OUT_DIR)).json()) as { cases: Pick<Case, "name" | "phase" | "patientId" | "expect">[] };
const cases = manifest.cases.filter((c) => c.phase === 7 && (!BASELINE_ONLY || c.name.startsWith("baseline-")));

const app = SITE_URL ? undefined : createApp({ config: envConfigProvider({ CURSOR_KEY: "x".repeat(40), ...process.env }) });
const request = async (path: string, init: RequestInit = {}): Promise<Response> =>
  app
    ? app.request(path, init)
    : fetch(new URL(path, SITE_URL), { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${ACCESS_TOKEN}` } });
const get: GetJson = async <T>(path: string) => {
  const res = await request(path);
  if (!res.ok) throw new Error(`${res.status} from ${path.split("?")[0]}`);
  return (await res.json()) as T;
};

const TIMEOUT = 60_000;

describe(`synthetic data, ${SITE_URL ? "deployed" : "local"}`, () => {
  for (const c of cases) test(c.name, () => checkCase(get, c), TIMEOUT);

  test("the patient list pages without repeating anyone", async () => {
    const first = await get<{ items: { id: string }[]; nextCursor?: string }>("/api/patients");
    expect(first.nextCursor).toBeDefined();
    const second = await get<{ items: { id: string }[] }>(`/api/patients?cursor=${encodeURIComponent(first.nextCursor!)}`);
    expect(second.items.length).toBeGreaterThan(0);
    const ids = [...first.items, ...second.items].map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  }, TIMEOUT);

  test("a search with no match returns nothing", async () => {
    expect(await searchIds(get, "Qqnomatchxyz")).toEqual([]);
  }, TIMEOUT);

  test.skipIf(!!BASELINE_ONLY)("a shared family name spans several pages", async () => {
    expect((await searchIds(get, "Zzcase")).length).toBeGreaterThan(20);
  }, TIMEOUT);
});

describe.skipIf(!WRITES || !!SITE_URL)("edit safety (writes to a synthetic patient)", () => {
  const id = "pas-edit-safety";
  let raw: () => Promise<Json>;
  beforeAll(async () => {
    const { client } = await connect();
    raw = async () => (await client.get<Json>(`Patient/${id}`)).body;
  });

  test("an edit keeps everything it doesn't change, and a stale version conflicts", async () => {
    const before = await raw();
    const opened = await get<PatientDetail>(`/api/patients/${id}`);
    const put = (given: string, version?: string) =>
      request(`/api/patients/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ given, family: opened.family, gender: opened.gender, birthDate: opened.birthDate, version }),
      });
    try {
      expect((await put("Edited", opened.version)).status).toBe(200);
      const after = await raw();
      expect(after.identifier).toEqual(before.identifier);
      expect(after.extension).toEqual(before.extension);
      expect(after.telecom).toEqual(before.telecom);
      expect(after.meta.tag).toEqual(expect.arrayContaining(before.meta.tag));
      expect(after.name.filter((n: Json) => n.use !== "official")).toEqual(before.name.filter((n: Json) => n.use !== "official"));
      expect(after.name.find((n: Json) => n.use === "official").given).toEqual(["Edited"]);
      expect((await put("Stale", opened.version)).status).toBe(409);
    } finally {
      // Put the original given name back so the case can be rerun.
      await put(opened.given, (await get<PatientDetail>(`/api/patients/${id}`)).version);
    }
  }, TIMEOUT);
});

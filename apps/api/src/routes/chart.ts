import { Hono } from "hono";
import {
  HISTORY_SECTIONS,
  VITAL_KINDS,
  type ChartSummary,
  type HistoryItem,
  type HistoryPage,
  type HistorySection,
  type VitalHistory,
  type VitalKind,
} from "@patient-app/shared";
import {
  activeConditions,
  activeMedications,
  codeParam,
  HISTORY_PAGE,
  historySearch,
  isMedicationRecord,
  latestVitals,
  nonNull,
  resourcesOf,
  section,
  VITALS_PAGE,
  type Bundle,
} from "../chart-loaders.ts";
import type { ConfigProvider } from "../config.ts";
import { FhirClient } from "../fhir/client.ts";
import { nextLinkOf, OFFSET_PAGING, signCursor, verifyCursor } from "../fhir/paging.ts";
import { includedMedications, toHistoryItem } from "../mappers/clinical.ts";
import { toDetail } from "../mappers/patient.ts";
import { readingsOf } from "../mappers/vitals.ts";

const PAST_MED_STATUS = "completed,stopped,on-hold";

export interface ChartDeps {
  config: ConfigProvider;
  fhir: FhirClient;
  today: () => Promise<string>;
  briefEnabled: boolean;
}

export function chartRoutes({ config, fhir, today, briefEnabled }: ChartDeps) {
  const app = new Hono();

  app.get("/api/patients/:id/summary", async (c) => {
    const id = encodeURIComponent(c.req.param("id"));
    const signal = c.req.raw.signal;
    const [patient, vitals, conditions, medications, asOf] = await Promise.all([
      fhir.get(`Patient/${id}`, signal),
      section(() => latestVitals(fhir, id, signal), signal),
      section(async () => ({ data: (await activeConditions(fhir, id, signal)).data }), signal),
      section(async () => {
        const { data, notice } = await activeMedications(fhir, id, signal);
        return { data, notice };
      }, signal),
      today(),
    ]);
    const summary: ChartSummary = { patient: toDetail(patient.body, asOf, patient.etag), asOf, briefEnabled, vitals, conditions, medications };
    return c.json(summary);
  });

  app.get("/api/patients/:id/vitals/:kind", async (c) => {
    const kind = c.req.param("kind") as VitalKind;
    if (!(VITAL_KINDS as readonly string[]).includes(kind)) return c.json({ error: "not-found", message: "Unknown vital sign" }, 404);
    const cfg = await config.get();
    const cursor = c.req.query("cursor");
    const path = cursor
      ? await verifyCursor(cursor, cfg.fhir.baseUrl, cfg.cursorKey)
      : `Observation?${new URLSearchParams({ patient: c.req.param("id"), code: codeParam([kind]), _sort: "-date", _count: String(VITALS_PAGE), ...OFFSET_PAGING })}`;
    const { body } = await fhir.get<Bundle>(path, c.req.raw.signal);
    const next = nextLinkOf(body);
    const page: VitalHistory = {
      readings: readingsOf(resourcesOf(body), kind),
      nextCursor: next ? await signCursor(next, cfg.fhir.baseUrl, cfg.cursorKey) : undefined,
    };
    return c.json(page);
  });

  app.get("/api/patients/:id/history/:section", async (c) => {
    const name = c.req.param("section") as HistorySection;
    if (!(HISTORY_SECTIONS as readonly string[]).includes(name)) return c.json({ error: "not-found", message: "Unknown history section" }, 404);
    const patient = c.req.param("id");
    const signal = c.req.raw.signal;
    const cfg = await config.get();
    const cursor = c.req.query("cursor");
    const verify = (v: string) => verifyCursor(v, cfg.fhir.baseUrl, cfg.cursorKey);
    const sign = async (v?: string) => (v ? signCursor(v, cfg.fhir.baseUrl, cfg.cursorKey) : "");
    const count = String(HISTORY_PAGE);
    const search = (type: string, extra: Record<string, string> = {}) => `${type}?${new URLSearchParams({ patient, ...extra, _count: count })}`;

    if (name === "medications") {
      // Past medications come from two resource types, so the cursor holds one signed link per type.
      const parts = cursor?.split("~");
      if (cursor && parts?.length !== 2) return c.json({ error: "cursor", message: "That page link is no longer valid." }, 400);
      const get = async (link: string | undefined, first: string) => {
        if (cursor && !link) return null; // that type was already exhausted
        return fhir.get<Bundle>(cursor ? await verify(link!) : first, signal);
      };
      const [a, b] = await Promise.all([
        get(parts?.[0], search("MedicationRequest", { status: PAST_MED_STATUS, _include: "MedicationRequest:medication" })),
        get(parts?.[1], search("MedicationStatement", { status: PAST_MED_STATUS })),
      ]);
      const bundles = [a?.body, b?.body].filter((x): x is Bundle => !!x);
      const items: HistoryItem[] = bundles
        .flatMap((bundle) => {
          const rs = resourcesOf(bundle);
          const inc = includedMedications(rs);
          return rs.filter(isMedicationRecord).map((r) => toHistoryItem("medications", r, inc));
        })
        .filter(nonNull);
      const nextA = a ? nextLinkOf(a.body) : undefined;
      const nextB = b ? nextLinkOf(b.body) : undefined;
      const page: HistoryPage = { items, nextCursor: nextA || nextB ? `${await sign(nextA)}~${await sign(nextB)}` : undefined };
      return c.json(page);
    }

    const { body } = await fhir.get<Bundle>(cursor ? await verify(cursor) : historySearch(name, patient), signal);
    const next = nextLinkOf(body);
    const page: HistoryPage = {
      items: resourcesOf(body)
        .filter((r) => r.resourceType !== "OperationOutcome")
        .map((r) => toHistoryItem(name, r))
        .filter(nonNull),
      nextCursor: next ? await sign(next) : undefined,
    };
    return c.json(page);
  });

  return app;
}

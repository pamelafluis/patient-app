// Shared by the seed scripts. Reads FHIR_BASE_URL and FHIR_BEARER_TOKEN from .env
// (Bun loads it when run from the repository root). The base URL holds a secret
// path segment, so nothing here prints it: every error goes through `scrub`.
import { mkdirSync } from "node:fs";
import { envConfigProvider } from "../../apps/api/src/config.ts";
import { FhirClient } from "../../apps/api/src/fhir/client.ts";
import { nextLinkOf } from "../../apps/api/src/fhir/paging.ts";

export type Json = Record<string, any>;

export const TAG_SYSTEM = "urn:patient-app:tags";
export const TAG_CODE = "patient-app-synthetic";
export const RUN_SYSTEM = "urn:patient-app:seed-run";

export const OUT_DIR = new URL("./out/", import.meta.url);

export async function connect() {
  // The seed scripts sign no cursors, so a placeholder key is enough.
  const config = envConfigProvider({ CURSOR_KEY: "x".repeat(40), ...process.env });
  const { fhir } = await config.get();
  const client = new FhirClient({ config, timeoutMs: 120_000, maxRetries: 5, retryDelayMs: 1000 });

  /** Every resource matching a search, following all pages. */
  async function all(search: string): Promise<Json[]> {
    const out: Json[] = [];
    // Offset paging: without it HAPI can drop results (see OFFSET_PAGING in apps/api).
    let next: string | undefined = `${search}${search.includes("?") ? "&" : "?"}_offset=0`;
    while (next) {
      const { body }: { body: Json } = await client.get<Json>(next);
      for (const e of body.entry ?? []) if (e.resource && e.search?.mode !== "outcome") out.push(e.resource);
      next = nextLinkOf(body);
    }
    return out;
  }

  const transaction = (entry: Json[]) => client.post<Json>("", { resourceType: "Bundle", type: "transaction", entry });

  const scrub = (text: string) => text.split(fhir.baseUrl).join("<base>").split(new URL(fhir.baseUrl).host).join("<host>");

  return { client, all, transaction, scrub };
}

export async function writeOut(name: string, data: unknown): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });
  await Bun.write(new URL(name, OUT_DIR), JSON.stringify(data, null, 2) + "\n");
}

/** Runs a script body, reporting failures without leaking the server address. */
export async function main(run: (server: Awaited<ReturnType<typeof connect>>) => Promise<void>): Promise<void> {
  let server: Awaited<ReturnType<typeof connect>> | undefined;
  try {
    server = await connect();
    await run(server);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("failed:", server ? server.scrub(message) : message);
    process.exitCode = 1;
  }
}

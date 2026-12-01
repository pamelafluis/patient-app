import { expect, test } from "bun:test";
import { buildDemo, DEMO_PATIENTS } from "./demo.ts";
import { TAG_CODE, type Json } from "./lib.ts";

const entry = (resource: Json) => ({ fullUrl: `urn:uuid:${resource.id}`, resource });
const observation = (id: string, code: string) => ({ resourceType: "Observation", id, subject: { reference: "urn:uuid:p" }, code: { coding: [{ code }] } });

const bundle = {
  entry: [
    entry({ resourceType: "Patient", id: "p", identifier: [{ value: "made-up" }] }),
    entry(observation("bp", "85354-9")),
    entry(observation("survey", "75626-2")),
    entry({ resourceType: "Claim", id: "claim" }),
    entry({ resourceType: "Medication", id: "drug", code: { text: "Drug" } }),
    entry({
      resourceType: "MedicationRequest",
      id: "rx",
      status: "active",
      subject: { reference: "urn:uuid:p" },
      encounter: { reference: "urn:uuid:gone" },
      requester: { reference: "Practitioner?identifier=1" },
      medicationReference: { reference: "urn:uuid:drug" },
    }),
  ],
};

test("keeps what the app reads, tags it, and points references at what is loaded", () => {
  const resources = buildDemo(DEMO_PATIENTS[0]!, bundle, "2026-11-30");

  expect(resources.every((r) => r.meta.tag.some((t: Json) => t.code === TAG_CODE))).toBe(true);
  expect(resources.map((r) => r.id)).not.toContain("pas-demo-survey");
  expect(resources.map((r) => r.resourceType)).not.toContain("Claim");
  expect(resources[0]!.identifier).toBeUndefined();

  const rx = resources.find((r) => r.id === "pas-demo-rx")!;
  expect(rx.medicationReference).toEqual({ reference: "Medication/pas-demo-drug" });
  expect(rx.subject).toEqual({ reference: "Patient/pas-demo-p" });
  expect(rx.encounter).toBeUndefined();
  expect(rx.requester).toBeUndefined();

  const added = resources.filter((r) => r.id.startsWith("pas-demo-brief-"));
  expect(added.length).toBe(DEMO_PATIENTS[0]!.add.length);
  expect(added.every((r) => (r.subject ?? r.patient).reference === "Patient/pas-demo-p")).toBe(true);
});

test("applies demographic changes to the Patient only", () => {
  const spec = DEMO_PATIENTS.find((p) => p.key === "transfer")!;
  const withBirth = { entry: bundle.entry.map((e) => (e.resource.resourceType === "Patient" ? entry({ ...e.resource, birthDate: "1983-10-21" }) : e)) };
  const resources = buildDemo(spec, withBirth, "2026-11-30");
  expect(resources.find((r) => r.resourceType === "Patient")!.birthDate).toBe("1983");
  expect(resources.filter((r) => "birthDate" in r).length).toBe(1);
});

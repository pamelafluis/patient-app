// Deletes everything carrying the synthetic tag, and nothing else. Dry run unless --apply.
//   bun scripts/seed/cleanup.ts [--apply]
import { main, TAG_CODE, TAG_SYSTEM, type Json } from "./lib.ts";

const apply = process.argv.includes("--apply");
// Referencing types come before what they reference. Task is written from phase 11.
const TYPES = ["Task", "Observation", "Condition", "MedicationRequest", "MedicationStatement", "Medication", "Immunization", "AllergyIntolerance", "Procedure", "Encounter", "Patient"];

await main(async ({ all, transaction }) => {
  const doomed: Json[] = [];
  for (const type of TYPES) {
    const found = await all(`${type}?_tag=${encodeURIComponent(`${TAG_SYSTEM}|${TAG_CODE}`)}&_count=200`);
    // Check each resource's own tag too: a server that ignored _tag must not cost us baseline data.
    const tagged = found.filter((r) => r.resourceType === type && r.meta?.tag?.some((t: Json) => t.system === TAG_SYSTEM && t.code === TAG_CODE));
    if (tagged.length !== found.length) throw new Error(`${type}: the tag search returned untagged resources; nothing was deleted`);
    console.log(type, tagged.length);
    doomed.push(...tagged);
  }
  if (!apply) return console.log(`Dry run: ${doomed.length} resources would be deleted. Add --apply to delete.`);
  if (doomed.length) await transaction(doomed.map((r) => ({ request: { method: "DELETE", url: `${r.resourceType}/${r.id}` } })));
  console.log(`deleted ${doomed.length}`);
});

// Loads the injected cases, one transaction per case. Dry run unless --apply.
//   bun scripts/seed/load.ts            show what would be written
//   bun scripts/seed/load.ts --apply    write it (needs product owner approval)
// Fixed ids with PUT make reruns update the same resources and refresh their dates.
import { buildCases, entriesOf } from "./cases.ts";
import { main } from "./lib.ts";

const apply = process.argv.includes("--apply");
const cases = buildCases();

const counts = new Map<string, number>();
for (const c of cases) for (const r of c.resources) counts.set(r.resourceType, (counts.get(r.resourceType) ?? 0) + 1);
console.log(`${cases.length} cases, resources to write:`, Object.fromEntries(counts));

if (!apply) {
  console.log("Dry run: nothing was written. Add --apply to load.");
} else {
  await main(async ({ transaction }) => {
    for (const c of cases) {
      await transaction(entriesOf(c));
      console.log("loaded", c.name, c.resources.length);
    }
  });
}

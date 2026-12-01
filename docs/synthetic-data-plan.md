# Synthetic data plan

Part of [plan.md](plan.md), phase 6 (build and load) and phase 7 (test against it).

## Goal

A repeatable, tagged synthetic dataset on the FHIR server that covers every mapping rule in plan.md section 2, with the expected result for each case written down so tests can assert it. Synthetic data only; no real patient data.

## Starting point

The target server (the one in `.env`) is a private, already-provisioned FHIR server. It already holds a Synthea-generated population, loaded earlier by POSTing each Synthea output file (hospital and practitioner bundles first, then the patient bundles) as a transaction to the base URL with a bearer token. That data is **untagged**, and it is the baseline. This plan does not regenerate or reload it. It audits the baseline, then adds only what is missing.

Because this server accepts transaction bundles, the loader can use them (the earlier finding that only Firely advertises `batch` applied to the public servers).

Keep the server base URL and token in `.env` only. The base URL contains a secret path segment, so it must not appear in docs, scripts or commits either.

## Pipeline

Bun scripts in `scripts/seed/`, run from the repository root. Nothing generated is committed (`scripts/seed/out/` is ignored).

| Command | Does | Writes to the server |
|---|---|---|
| `bun run seed:audit` | Coverage report, `out/audit.json` | No |
| `bun run seed:load` | Dry run; add `--apply` to load the cases in `cases.ts` | Only with `--apply` |
| `bun run seed:demo` | Dry run of the two [demo patients](#demo-patients); add `--apply` to load them | Only with `--apply` |
| `bun run seed:manifest` | `out/expected.json`: injected cases and baseline examples (run the audit first) | No |
| `bun run test:synthetic` | API assertions. `BASELINE_ONLY=1` before the load; `WRITES=1` adds the edit check; `SITE_URL` and `ACCESS_TOKEN` test the deployed API | Only with `WRITES=1` |
| `bun run test:synthetic:e2e` | The same cases on screen, local only (ports 8788 and 5198) | No |
| `bun run seed:cleanup` | Dry run; add `--apply` to delete everything tagged | Only with `--apply` |
| `bun run compare:brief` | Runs the brief rules on nine of the patients, report in `out/brief-compare/` (needs `expected.json`); `--live` also calls Bedrock models, which costs money and needs approval | No |
| `bunx playwright test -c playwright.demo.config.ts`, from `apps/web` | Records the captioned walkthrough video of these patients to `apps/web/demo/out/`; blocks every API request that isn't a GET | No |

1. **Audit (read-only).** Query the existing data against the case matrix and record which cases the baseline already covers (for example, patients whose latest BP sits at each boundary, or with `MedicationStatement`s). Output: a coverage report listing covered and missing cases, with the ids of patients that already serve as examples.
2. **Augment.** For each missing case, build the resources. Every case gets its own new patient (family name `Zzcase`, so they sort last): nearly all need a controlled state, such as an exact latest reading, and baseline charts stay as they were. Every injected resource has a fixed id.
3. **Tag.** Every *new* resource carries `meta.tag` `patient-app-synthetic` (system `urn:patient-app:tags`) plus the run date. Baseline resources stay untouched, so cleanup removes only what we added.
4. **Load.** Send transaction bundles, with `PUT` on the fixed ids so reruns update instead of duplicating. Respect 429 with retry. Dates are relative to the run date.
5. **Manifest.** `expected.json` records, for each case, the patient id and what the app must show: latest BP, status, listed conditions and medications, and so on. Baseline patients used as examples are included with their audited values.
6. **Cleanup.** Delete everything carrying the tag.

Only if the audit shows the baseline is too small or too uniform for paging and search cases, regenerate more patients with Synthea (needs Java 17+; pin the version, fixed seed, FHIR R4, hypertension module on) and load them tagged.

## Audit results (2026-11-25)

HAPI 8.8.1, FHIR 4.0.1. Transactions and conditional operations supported, `meta.versionId` and ETags present, no rate-limit headers. 118 patients, 58,367 observations (5,381 vital signs), 4,104 conditions, 6,643 medication requests, no medication statements. Units on vital signs are only `mm[Hg]`, `/min`, `Cel` and `%`.

Missing from the baseline, so injected: missing name; given name only; gender `other`; partial and missing birth date; BP panel `55284-4`; raw floats; retracted readings; all four BP boundaries; recurrence, relapse, inactive, refuted and entered-in-error conditions; hypertension as `38341003` and `I10`; referenced medications and medication statements.

**Server behavior found:** without `_offset`, a search where a resource can match twice returns short pages with no `next` link. Seen: a name search returning 10 of 87 patients, an SpO₂ query returning 3 of 21 readings, and a chart showing "No reading" for a recorded heart rate. See plan.md, section 2.

Loaded 2026-11-25: 267 tagged resources (39 patients, 203 observations, 18 conditions, 4 medication requests, 2 medication statements, 1 medication), taking the server to 157 patients.

Reloaded 2026-11-29 with the pre-visit brief cases: 305 tagged resources (44 patients, 207 observations, 20 conditions, 5 medication requests, 3 medication statements, 1 medication, 25 immunizations), taking the server to 162 patients.

## Demo patients

Two patients for showing the pre-visit brief, with ordinary names rather than `Zzcase`. Their history comes from Synthea; [demo.ts](../scripts/seed/demo.ts) keeps what the app reads, tags it, and adds recent events dated after the last Synthea visit. Loaded 2026-11-30: 895 tagged resources (559 and 336), taking the server to 164 patients, and both briefs were checked read-only against the server.

Generate with the local Synthea build (commit `5441eef7d`), then copy the two bundles starting `Keshia_Cherly_Dicki_` and `Adolph_Hansen_` from its `fhir` output to `scripts/seed/out/synthea-demo/`:

```sh
java -jar build/libs/synthea-with-dependencies.jar -s 1130 -cs 1130 -p 60 -a 50-70 -r 20261130 -e 20261130 --exporter.baseDirectory=<new folder>/ --generate.append_numbers_to_person_names=false --exporter.hospital.fhir.export=false --exporter.practitioner.fhir.export=false Texas Dallas
```

| Patient | Added to the Synthea history | What the brief shows |
|---|---|---|
| Keshia Dicki | A reported dose of lisinopril that differs from the prescribed one (with dose text added to the prescription, as Synthea writes none), sinusitis, a penicillin allergy, reported ibuprofen, a 152/94 reading | Blood pressure change, new condition, new medication record, new allergy; above goal, two doses, every allergy with anaphylaxis first, active conditions without most social history; all three questions |
| Adolph Hansen | A 186/122 reading, a heart rate of 108, an influenza immunization | Two vital changes, immunization given, "needs review now", adherence question |

One synthetic condition about partner abuse is left out of Keshia Dicki's copy, to keep it off screen in a demo.

Rules these two don't show, and where to see them: an old reading and little recent data (Brief Sparse), a partly read section (Brief Long), no encounter (Brief Fallback), a deceased patient and a child (the baseline examples in [manual-test-plan.md](manual-test-plan.md), section 3c). The single "On record" line and removed lines are covered by unit tests only.

The dates are fixed, not relative to the load date, so "changed since" and the lines stay the same; only the ages of records grow.

## Case matrix

"Native" means Synthea produces it; "injected" means the augment step adds it.

| Area | Cases | Source |
|---|---|---|
| Names and demographics | Missing name; multiple names (official, usual, old); given name only; each of the four genders; partial birth date (year, year-month); missing birth date; age 100+; newborn | Injected |
| Vitals | BP panel `85354-9` and `55284-4` with components; heart rate, temperature, respiration; both SpO₂ codes; temperature in °F and °C; unknown unit (shown as recorded); raw float values; newest reading `entered-in-error` or `cancelled`; vital missing from page 1 with a next page; several BPs on one day (lowest systolic and diastolic win); 2021-era readings; no BP at all | BP, heart rate, temperature, respiration native; the rest injected |
| Conditions | Active, recurrence, relapse, resolved, inactive, `refuted`, `entered-in-error`; hypertension coded SNOMED `59621000`, `38341003` and ICD-10 `I10` | Mixed |
| Medications | Active `MedicationRequest` with drug included; patient with `MedicationStatement` only; patient with both; stopped and completed excluded | Requests native; Statements injected |
| Full history | Allergies, encounters, procedures, immunizations, resolved conditions | Native |
| Edit safety | Patient with identifiers, extensions and several names; server that returns no `meta.versionId` | Injected; the no-version case stays in the mock server if the target server always sets versions |
| Paging and search | Several pages of patients; shared family names; apostrophes, hyphens and diacritics; a search with no match | Native plus injected names |
| Pre-visit brief (phase 8) | Sparse record with little recent data; same drug prescribed and reported with different doses; history long enough to be truncated; record text that reads like an instruction; no encounter, so "changed since" falls back to 12 months. A failed section stays in mock-server tests | Injected |
| BP worklist (deferred, phase 11) | Latest BP at 139/89, 140/90, 179/119, 180/120; confirmed no BP in 12 months; many readings to force truncation; hypertension patient outside ages 18-85 | Injected |

## Limits and open decisions

- Synthea can't create odd or malformed resources, so the augment step does the real work for edge cases.
- Some cases stay in mock-server tests because a real server can't be made to produce them: 429, timeouts, expired cursors, no version.
- **Baseline is untagged**, so we can't delete it selectively and shouldn't modify it beyond adding tagged resources. If the server is ever reset, rerun the original Synthea load, then the augment step.
- **Server limits are unknown** (transaction size, whether `meta.versionId` is set, rate limits, token expiry). The audit step records them.
- **Writes need product owner approval** (plan.md section 5), including the augment load, even though the server is the project's own.
- **Dates.** Generate relative to the run date so "last 12 months" stays valid, or set `DEMO_AS_OF`.

## Testing against it (phase 7)

For each case in `expected.json`, assert the API output with a `bun test` integration suite and the key UI states with Playwright, locally and then deployed. A mismatch is a bug in the mappers, not a reason to edit the data.

**The brief cases (phase 8):** the suites above assert only their charts. What the brief says about them is checked by `bun run compare:brief` ([brief-checks.ts](../scripts/seed/brief-checks.ts)) and by hand ([manual-test-plan.md](manual-test-plan.md), section 3b). Deceased patients and a newborn come from baseline examples (section 3c).

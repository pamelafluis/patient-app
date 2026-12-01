# Known bugs

Found on 2026-11-29 by reading the code while writing [fhir-requests.md](fhir-requests.md). None has been reproduced yet.

## How to fix them

Test first:

1. **Reproduce.** Write a test for the correct behaviour and run it. It must fail, and for the reason described here. If it passes, the bug is not what we think: update this file.
2. **Fix.** Make the smallest change that makes the test pass.
3. **Check.** Run `bun run test`.
4. **Record.** Set the status below, and update [fhir-requests.md](fhir-requests.md) if the requests changed.

| # | Bug | Priority | Status |
|---|---|---|---|
| 1 | Create and update break if the server returns no body | High | Open |
| 2 | Medication history fails completely if one search fails | Medium | Open |
| 3 | Some history sections have no sort order | Medium | Open |
| 4 | Retrying a failed create can make a duplicate patient | Medium | Open |

Priorities are a first proposal.

## 1. Create and update break if the server returns no body

**Problem.** Neither `POST Patient` nor `PUT Patient/{id}` sends `Prefer: return=representation`, and the app assumes the response holds the saved patient. For an empty response, [`fhir/client.ts`](../apps/api/src/fhir/client.ts) returns `{}`, which becomes a patient with the ID `"undefined"`. The app reports success.

**Reproduce** in [`patients.test.ts`](../apps/api/test/patients.test.ts):

- The mock server answers `POST Patient` with `201`, no body and a `Location` header. `POST /api/patients` should return the new patient's real ID. Today it returns `"undefined"`.
- The mock server answers `PUT` with `200` and no body. `PUT /api/patients/p1` should return the saved patient. Today it returns ID `"undefined"` and no name.
- Both writes should send `Prefer: return=representation`.

**Fix direction.** Send the header. Because a server may ignore it, also handle an empty response by reading the patient: from `Location` after a create, and by ID after an update.

**Decide:** what to show if a create returns neither a body nor a `Location`. The message must not invite a retry, because the patient was probably created (see bug 4).

## 2. Medication history fails completely if one search fails

**Problem.** The history route in [`routes/chart.ts`](../apps/api/src/routes/chart.ts) runs the `MedicationRequest` and `MedicationStatement` searches with `Promise.all`, so one failure fails the section. The chart summary shows the half that worked, with a note.

**Reproduce** in [`chart.test.ts`](../apps/api/test/chart.test.ts):

- `MedicationRequest` returns `500` and `MedicationStatement` succeeds. `GET /api/patients/p1/history/medications` should return `200` with the reported medications and a note that prescriptions couldn't be loaded. Today it returns `502`.
- The same the other way round.
- Both fail: the request still fails. This should pass today, and guards the fix.

**Fix direction.** Use `Promise.allSettled`, as `activeMedications` does. `HistoryPage` in `packages/shared` needs a `notice` field, and [`HistoryPanel.tsx`](../apps/web/src/features/chart/HistoryPanel.tsx) needs to show it, with its own test.

**Watch out:** the combined cursor uses an empty part to mean "no more pages". A failed search must not be recorded that way, or its records silently disappear from later pages. Add a test for a failure on the first page and on a later page.

## 3. Some history sections have no sort order

**Problem.** The history searches for conditions, medications and allergies send no `_sort`. The server chooses the order, so the newest records may not be on the first page of 20.

**Reproduce** in [`chart.test.ts`](../apps/api/test/chart.test.ts): check that each of these searches sends a `_sort`. None does today.

Candidate R4 sort parameters, **not yet checked against a server**:

| Search | `_sort` |
|---|---|
| `Condition` | `-abatement-date` or `-recorded-date` |
| `MedicationRequest` | `-authoredon` |
| `MedicationStatement` | `-effective` |
| `AllergyIntolerance` | `-date` |

**Before fixing:** try each parameter with a read-only request against the servers we use. A server may reject or ignore it, and a mock test can't show that.

**Decide:**

- Which date to sort conditions by. The screen shows abatement, then onset, then recorded date, and many records lack some of these.
- Whether to also sort in the app. Medications joins two separately sorted lists.
- Whether `_offset=0` is needed, if sorting makes a resource match twice (see [Why `_offset=0`](fhir-requests.md#why-_offset0)).

## 4. Retrying a failed create can make a duplicate patient

**Problem.** `POST Patient` has no duplicate protection. If the server saves the patient but the response is lost or takes more than 10 seconds, the app shows an error. Saving again creates a second patient. The save button is disabled only while a save is in progress.

**Reproduce** in [`patients.test.ts`](../apps/api/test/patients.test.ts):

- The mock server stores the patient, then times out. Send the same `POST /api/patients` again. The mock server should hold one patient. Today it holds two.

The mock must behave like a server that supports conditional create: with `If-None-Exist`, it returns the existing match and stores nothing new.

**Fix direction.** The web app makes one random ID each time the create drawer opens. The API stores it as a patient `identifier` and sends `If-None-Exist: identifier=<system>|<id>`. `FhirClient.post` already accepts extra headers.

**Decide:**

- The identifier system URI.
- What to do on a server without conditional create. Check support on the servers we use first.

This protects against retrying the same form only. It does not detect a patient who was already registered earlier.

# Visit note to record: spec (proposal)

Status: proposal, not started. Needs the product owner's decisions in "Open questions" before work begins.

The practitioner types (or dictates) a note during or after a visit. The app proposes the structured changes it found: an encounter, vital signs, conditions, medications, allergies, immunizations, procedures. The practitioner reviews and accepts them, and they are saved to the FHIR server in one transaction, linked to the original note.

**Nothing is written without the practitioner accepting it.** The model drafts; the practitioner decides.

## Why a new screen, not the Edit patient drawer

Edit patient is a narrow drawer for four demographic fields. A visit note needs the note and the proposed changes side by side, room to compare with what is already on record, and a review step. Demographics and clinical data also have different risks and audit needs. So: a new full-page screen, reached from the chart.

## How a typical visit maps to the record

Most primary care notes follow SOAP. Each part feeds different FHIR resources:

| Note part | Typical content | FHIR resources |
|---|---|---|
| Visit context | Date, type (follow-up, annual, acute), reason | `Encounter` (class, type, reasonCode, period) |
| Subjective | Complaint, history, "taking 2 tablets", "stopped ibuprofen", "allergic to penicillin, rash" | `Condition` (symptoms, problem-list-item), `MedicationStatement` (reported use), `AllergyIntolerance` |
| Objective | "BP 152/94, HR 72, T 37.8, RR 16, SpO2 97% on RA", exam findings | `Observation` (vital-signs, LOINC), exam `Observation`s (later) |
| Assessment | "Hypertension, uncontrolled", "acute sinusitis" | `Condition` (encounter-diagnosis, verificationStatus) |
| Plan | "Increase lisinopril to 20 mg daily", "flu shot given today", "recheck BP in 4 weeks" | `MedicationRequest`, `Immunization`, `Procedure`, `ServiceRequest` / follow-up (later) |

The note itself is kept as a `DocumentReference` (or `Composition` later), so every structured item points back to the text it came from.

## Place

- Chart header: a **Record visit** button next to Edit. Opens `/patients/:id/visit` (new route, own lazy chunk).
- From the Brief tab: **Start visit note**, which pre-fills the visit date and shows the brief beside the note for reference.
- After saving, the app returns to the chart's Summary, where new vitals and items appear with today's date.

## Layout (desktop)

```
┌ ← Dicki, Keshia · Female · 52 y ──────────────────── [Discard] [Save 7 items] ┐
│ Visit: [Follow-up ▾]  Date: [2026-12-01]  Reason: [Hypertension follow-up    ] │
├──────────────────────────────────┬─────────────────────────────────────────────┤
│ NOTE                             │ PROPOSED CHANGES          [Accept all clear]│
│ ┌──────────────────────────────┐ │ VITAL SIGNS                                 │
│ │ F/u HTN. Reports taking 2    │ │ ☑ Blood pressure 148/92 mmHg   new   [1]    │
│ │ tabs lisinopril daily, BP    │ │ ☑ Heart rate 72 /min            new   [2]   │
│ │ 148/92, HR 72. Denies chest  │ │ MEDICATIONS                                 │
│ │ pain. Rash with penicillin.  │ │ ⚠ lisinopril 10 mg → 2 tablets daily        │
│ │ Plan: increase lisinopril    │ │    Changes the active prescription    [3]   │
│ │ to 20 mg daily, flu shot     │ │ ALLERGIES                                   │
│ │ given, recheck 4 weeks.      │ │ ◌ Penicillin – rash   already recorded [4]  │
│ └──────────────────────────────┘ │ IMMUNIZATIONS                               │
│ [🎤 Dictate]  [Find changes]     │ ☑ Influenza vaccine, today      new   [5]   │
│                                  │ NOT RECORDED                                │
│                                  │ – "Denies chest pain" (negative finding)    │
└──────────────────────────────────┴─────────────────────────────────────────────┘
```

- **Left: the note.** Plain text, autosaved as a draft in the browser while typing. Dictation uses the browser's speech recognition where available (a convenience, not required).
- **Right: proposed changes**, grouped in a fixed order (vitals, conditions, medications, allergies, immunizations, procedures), each group listing only what was found.
- **Find changes** runs extraction on request (like Prepare brief), and again on request after edits. It never runs on every keystroke.
- Phone: one column; the note collapses to a summary bar while reviewing.

## A proposed change (card)

Each card shows:

- **What will be written**, in plain words with the coded term underneath (e.g. "Blood pressure 148/92 mmHg", "LOINC 85354-9").
- **Status against the record**, always as an icon plus words:
  - **New:** nothing like it on record.
  - **Updates existing:** changes something active (a dose, a condition's status). Shows before → after.
  - **Already recorded:** matches an existing item, so it is unticked by default and not duplicated.
  - **Conflicts:** disagrees with the record (e.g. the record says "no known allergies"). Must be resolved before saving.
  - **Needs detail:** a required field is missing or unclear (no unit, no dose, an ambiguous drug). It can't be ticked until filled in.
- **Evidence:** a numbered chip like the brief's sources. Hovering or focusing it highlights the exact words in the note; the note highlights work the other way round too.
- **Edit in place:** values, dates, dose and status are editable in the card, using the same validation as elsewhere (UCUM units, no future dates, FHIR value sets).
- **A tick box.** Clear items (New, with every field present) start ticked; everything else starts unticked.

"Not recorded" lists what was deliberately left out, such as negative findings ("denies chest pain") and plans with no target yet ("recheck in 4 weeks", until follow-ups are supported), so the practitioner can see nothing was silently lost.

## Minimal clicks

- The usual path is type → **Find changes** → **Save N items**, three actions for a clean note.
- **Accept all clear** ticks every New item with no warnings in one click.
- Keyboard: `Ctrl+Enter` finds changes, `J`/`K` move between cards, `Space` ticks, `E` edits, `Ctrl+S` saves.
- The visit type, date and reason default from the note ("f/u HTN" → follow-up, hypertension) and today's date.

## States

| State | What shows |
|---|---|
| Empty note | Placeholder with a short example note; Find changes disabled |
| Finding | Cards area shows "Reading the note…" with Cancel (same pattern as the brief) |
| Nothing found | "No structured changes found. The note will still be saved." |
| Partly failed | Found groups show; a yellow notice names the group that failed, with Retry |
| Note edited after finding | Banner: "The note changed. Find changes again?" Ticked items are kept if their evidence text is unchanged |
| Saving | Button shows progress; the page is locked |
| Saved | Toast "Visit saved: 7 items", then back to the chart |
| Save conflict | The record changed meanwhile (another user): affected cards are re-checked and marked, nothing is overwritten |

## Behavior and safety rules

1. **Never write unreviewed data.** Only ticked cards are saved, and only after Save.
2. **Every saved resource links to its evidence**: a `Provenance` resource per save names the practitioner, the time, the note (`DocumentReference`) and the method ("drafted by model X, accepted by user").
3. **Negation and uncertainty:** "denies", "no", "rule out", "?", "possible" never become active conditions. Possible diagnoses are proposed as `verificationStatus = provisional`, unticked.
4. **No guessing.** A missing unit, dose, route or date is "Needs detail", never filled in. A temperature without a unit is not assumed to be °C or °F.
5. **Dates:** items default to the encounter date. Relative dates ("last week", "2 days ago") are resolved against the encounter date and shown, so they can be checked.
6. **Medication changes** create a new `MedicationRequest` and end the old one (`status = stopped`, `priorPrescription` link), rather than editing history. Reported use ("taking 2 tabs") is a `MedicationStatement`, as the app already treats it.
7. **Allergies:** "NKDA" is recorded only if there are no active allergies, and conflicts with any existing ones.
8. **Duplicates** are matched on code and date window (vitals: same code within 10 minutes; conditions, allergies: same code, active; immunizations: same vaccine code and date).
9. **Undo:** a saved item can be marked `entered-in-error` from the history list. The chart already hides such records.

## Implementation

### Shared (`packages/shared`)

- `visit.ts`: Zod schemas for `VisitDraft` (encounter fields, note text) and `ProposedItem` (a discriminated union by kind: vital, condition, medicationRequest, medicationStatement, allergy, immunization, procedure). Each item carries `evidence: { start, end }[]` offsets into the note, `status`, and its FHIR-ready fields.
- The same schemas validate the model's output, the review UI's edits and the API's save request.

### API (`apps/api`)

- `POST /api/patients/:id/visit/extract` takes `{ note, encounterDate }` and returns `ProposedItem[]`. Steps:
  1. **Extract** with a model through a `VisitExtractor` interface (like `BriefModel`). Use structured output with the `ProposedItem` JSON schema, and instruct the model to quote evidence spans and to skip negated findings. A rules extractor handles vitals by pattern ("BP 148/92", "T 101.3F", "SpO2 97%") as a fallback and cross-check.
  2. **Verify evidence:** drop any item whose quoted span is not in the note (as the brief drops uncited lines), and report the count.
  3. **Code** terms against value sets: LOINC for vitals (the existing `VITAL_CODES`), SNOMED CT for conditions and allergens, RxNorm for drugs, CVX for vaccines. v1 uses a curated local list of common codes plus free text with `text` only when there's no match, shown as "Not coded".
  4. **Compare** with the record using the existing chart loaders (`chart-loaders.ts`) to set New, Updates existing, Already recorded or Conflicts.
  5. **Validate** with the shared schemas: units, ranges (e.g. systolic 50–300), no future dates.
- `POST /api/patients/:id/visit` takes the accepted items and the note, and builds one FHIR **transaction** bundle:
  - `DocumentReference` (the note), `Encounter`, the accepted resources (all referencing the encounter and patient), and `Provenance` targeting all of them.
  - `If-None-Exist` on a client-generated visit id makes a retried save idempotent.
  - `If-Match` versions on any resource it updates (a stopped prescription), so a 409 surfaces as "Save conflict".
- Logging: never log note text or extracted values; log counts, timings and the model id only.

### Web (`apps/web`)

- `features/visit/VisitNotePage.tsx` (route `/patients/:id/visit`, lazy), `NoteEditor.tsx` (textarea with highlight overlay for evidence spans), `ProposedChanges.tsx`, `ChangeCard.tsx`.
- TanStack Query: extraction is a mutation started on request (never automatic); saving invalidates `["chart", ...]` so the chart shows the new data at once.
- The draft note is kept in `sessionStorage` until saved or discarded, so a refresh doesn't lose it. It's cleared on save, and never put in the URL.

### Infra (`infra`)

- Lambda permission for `bedrock:InvokeModel` on the chosen model only. Its own API Gateway throttle, like the brief route. A Lambda timeout long enough for a model call (about 30 s).
- An alarm on extraction errors.

### Model choice

The brief comparison (plan section 3) found no model good enough for writing brief lines. Extraction is a different task: structured output with quoted evidence, then deterministic checks. It needs its own comparison:

- **Corpus:** 40–60 synthetic visit notes written against the Synthea demo patients. Cover the hard cases: negations, dose changes, relative dates, units in °F and lb, abbreviations (HTN, SOB, NKDA), dictation errors, and notes with nothing to extract. Each note has hand-written expected items.
- **Metrics:** per-item precision and recall by kind; wrong values (worst); negations wrongly made positive (must be 0); unit errors (must be 0).
- **Bar to qualify:** zero negation and unit errors, and wrong values ≤ 1%. Recall matters less, because the practitioner can add what was missed.
- **Candidates:** Claude models on Bedrock first (Claude Haiku 5.5 was AccessDenied for this account on 2026-11-30, so request access or test Claude Sonnet 5.5), plus one non-Anthropic model for comparison. The rules extractor alone is the baseline.
- Live model calls cost money and need the product owner's approval (plan section 5).

## Privacy and compliance

The current setup is **synthetic data only**. Free-text notes are the most sensitive data in a record. Before any real note is entered, the plan's prerequisites still apply (AWS BAA, a private FHIR server, audit logging, compliance review), plus:

- confirm the chosen Bedrock model is HIPAA-eligible under the BAA;
- don't keep note text in logs or browser storage beyond the draft;
- keep `Provenance` and `DocumentReference` for audit.

## Phases

1. **Vitals only, rules extractor, no model.** The full review UI, the transaction save, Provenance and DocumentReference. This proves the workflow with no model risk.
2. **Model extraction** for conditions, allergies and immunizations, after the comparison qualifies a model.
3. **Medication changes** (stop/start/change dose), which carry the highest risk, with mandatory review (never auto-ticked).
4. **Later:** procedures, exam findings, follow-up `ServiceRequest`s, templates, and a note list on the Full history tab.

## Tests

- Shared: schema tests for each item kind, including negative values, unit checks and future dates.
- API: extraction against a fake extractor (evidence verification, comparison statuses, coding fallback); the transaction bundle's shape; idempotent retry; 409 handling; no note text in logs.
- Web: card states, evidence highlighting, Accept all clear, keyboard paths, and a Playwright journey that types a note, accepts, saves, and sees the new vitals on the chart (mocked API).
- Synthetic: a live write check, with approval, on a tagged synthetic patient, then cleanup.

## Open questions for the product owner

1. Should a visit be savable with only the note (no structured items)? Recommended: yes.
2. Who may record visits? Any signed-in user now; roles need Cognito groups.
3. Should medication changes from a note be allowed in v1, or wait for phase 3? Recommended: wait.
4. Is dictation wanted? It's browser speech recognition only, so it's unavailable in some browsers.
5. Which terminology source should be used beyond the curated list (a hosted terminology server such as a FHIR `ValueSet/$expand` endpoint, or a licensed RxNorm/SNOMED copy)?

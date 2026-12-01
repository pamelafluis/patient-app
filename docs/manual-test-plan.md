# Manual test plan: Patients, chart, pre-visit brief and sign-in

A checklist anyone can follow to confirm the app works as expected. It covers Phase 3 (patient list, search, create, edit, conflicts), Phase 4 (patient chart) Phase 8 (pre-visit brief), and sign-in and sign-out on a deployment. Each step names the automated test that covers the same behavior, so you can see what is and isn't checked automatically. A dash means no automated test covers it. Add to this file as later phases add screens.

Test names are given as `file: "test title"`. Component tests are in `apps/web/test/`, browser tests in `apps/web/e2e/`, API tests in `apps/api/test/`, shared tests in `packages/shared/test/`, stack tests in `infra/test/` and tests of the synthetic data scripts in `scripts/seed/`.

## Setup

**Automated tests** (run these first; all should pass)

```sh
bun run test        # API, shared and component tests
bun run test:e2e    # browser tests (needs Microsoft Edge installed)
bun run typecheck   # prints nothing when clean
```

**The app**, from the project root in two terminals:

```sh
bun apps/api/src/local.ts          # API on http://127.0.0.1:8787
cd apps/web && bunx vite           # web app on http://localhost:5173
```

If the API fails with `Failed to start server. Is port 8787 in use?`, an earlier copy is still running. Stop it with Ctrl+C in its terminal, or in PowerShell: `Get-NetTCPConnection -LocalPort 8787 -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`. The same applies to port 5173 for the web app.

Your `.env` needs `FHIR_BASE_URL` and `CURSOR_KEY`, plus `FHIR_BEARER_TOKEN` if the server requires one. Never paste the token into chat, issues or screenshots.

For the brief (section 3b), also set `BRIEF_MODEL_ID=rules` in `.env` and restart the API. This is what the code sets for AWS.

Sections 3b and 3c use the synthetic test patients. The "Brief …" patients are found by searching `Zzcase`. For a case named `baseline-…`, look up its `patientId` in `scripts/seed/out/expected.json` and open `/patients/<id>`. Don't copy IDs into issues or commits. If that file or the patients are missing, see [synthetic-data-plan.md](synthetic-data-plan.md). Their record dates count from the day they were loaded, so ages and "changed since" results drift as time passes.

Open <http://localhost:5173/patients>.

**Safe vs. writing:** sections 1 to 3d only read data and are safe on any server. Sections 4 and 5 **create and change patients on the FHIR server**. Run them only with the product owner's approval, and only with obviously fake patients (family name `ZZ-TEST` plus your initials) so they are easy to find and remove.

## 1. Patient list

| Check | Automated test |
| --- | --- |
| Opening `/patients` shows placeholder rows briefly, then a table with Name, Gender, Date of birth, Age and a pencil button on each row | list.test: "shows a loading state, then the rows" |
| There are no "Load more", "Next" or page buttons | patients.e2e: "fills the screen without any clicking, then loads more as you scroll" |
| Scrolling to the bottom loads more patients by itself (a small spinner shows while loading) | patients.e2e: same |
| At the very end the list says "N patients · end of list" and stops loading | patients.e2e: same |
| After scrolling a long way down, the earliest patients are no longer in the list. Scrolling back to the top brings them back immediately | patients.e2e: "only a window of rows is in the page, and scrolling back up restores earlier patients" |
| With a short browser window (about 400px high), the list scrolls inside its own frame, the column headers stay in place, and the page itself does not scroll | patients.e2e: "a short window scrolls inside the list, not the page" (header staying in place: –) |
| A patient with no date of birth shows "Not recorded", and a missing age shows "–" | list.test: "missing date of birth and age render as placeholders" |
| Stop the API and reload: a red "Couldn't load patients" box appears with a Retry button | list.test: "shows an error with Retry, and Retry reloads" (the "Can't reach the server" wording: api.test: "a network failure becomes a friendly error") |
| Restart the API and press Retry: the list loads | list.test: "shows an error with Retry, and Retry reloads" |
| Each response from the API is marked not to be cached | patients.test (API): "requests lean fields, one name= per word, and signs the next link" |
| Tampering with a page link in the address bar's API call is refused | patients.test (API): "rejects a tampered cursor with 400 and never calls upstream" |

## 2. Search

| Check | Automated test |
| --- | --- |
| Click the page background and press `/`: the cursor jumps to the header search box | search.test: "pressing / focuses the search, but not while typing in another field" |
| Click into another text field and press `/`: a slash is typed there and search does not take focus | search.test: same |
| Type a known surname quickly in one go: every letter stays in the box, and the address bar ends in `?q=` plus the full text | patients.e2e: "fast typing keeps every character and filters the list" (also search.test: "typing in the box shows the text and updates the URL…") |
| After about half a second the list narrows to matching patients | list.test: "a 2+ character search is sent to the API after the debounce" |
| A single letter does not change the list | list.test: "a single-character search is not sent as a name filter" |
| Several words must all match: pick a patient in the list and type the start of their given name and of their family name, separated by a space (not a comma, which means "either word"). That patient is listed. Change one part to `zzzzqq`: nothing matches | patients.test (API): "requests lean fields, one name= per word, and signs the next link" |
| A name nobody has (for example `zzzzqq`) shows "No patients match “zzzzqq”" with a **Create patient** button | list.test: "shows a clear message and a Create patient button when nothing matches" |
| Browser Back returns to the previous search, with the box and list matching | search.test: "a URL change made elsewhere updates the box when it isn't focused" |
| Reloading with `?q=` in the address bar shows the same text in the box and a filtered list | search.test: same (the filtered list: list.test: "a 2+ character search…") |

## 3. Create and edit forms (without saving)

| Check | Automated test |
| --- | --- |
| **New patient**, then **Save** with nothing filled in: "Family name is required" and "Enter a real date as YYYY-MM-DD" appear under their fields, and the cursor lands in Family name | drawer.test: "submitting empty shows the errors and focuses the first bad field" |
| Clicking the Date of birth field opens a calendar showing years of the current decade | patients.e2e: "a date can be picked from the calendar (decade, year, month, day)" |
| Using the left arrow, then picking a year, month and day, fills the field as `YYYY-MM-DD` for the day you picked | patients.e2e: same |
| Future dates cannot be picked. Typing `2999-01-01` and pressing Save shows an error and the drawer stays open | patients.e2e: "tomorrow is not selectable" (the rule itself: shared tests in `packages/shared/test/patient.test.ts`; the API refusing it: patients.test (API): "create validates before touching upstream") |
| A patient's pencil (or name) opens the drawer with their given name, family name, gender and date already filled in | list.test: "clicking a name opens the edit drawer with that patient's values" |
| A patient whose date of birth is only a year (for example `1950`), if any exist, shows it in a plain text box rather than a calendar | drawer.test: "a partial existing date is a text field and saves unchanged" |
| On a server that gives no record versions, the drawer says "Conflict protection is unavailable on this server." | drawer.test: "a server with no version shows that conflict protection is unavailable" (needs such a server to check by hand) |

## 3a. Patient chart (read-only, safe)

Click a patient's name in the list. Use a patient who has some observations, such as one from the SMART Health IT server.

| Check | Automated test |
| --- | --- |
| Clicking a name opens `/patients/<id>` in one click; the pencil still opens the edit drawer | chart.e2e: "one click from the list shows the whole summary on a single screen"; list.test: "a name links to the chart…" |
| Hovering a name for about 150 ms loads the chart in advance; moving away sooner does not | list.test: "a name links to the chart, and hovering it warms the chart data", "moving off a name before 150 ms…" |
| The header shows name, gender, date of birth and age; five vital cards, active conditions and active medications fit on one screen without scrolling | chart.e2e: "one click…" ; chart.test: "shows the patient, all five vitals…" |
| For adults, blood pressure at or above 140/90 shows "Above goal", at or above 180/120 "Review now", each with an icon; below that, no flag (under 18: section 3c) | chart.test: "a normal blood pressure carries no flag…"; shared chart.test: "bpStatus boundaries" |
| A reading over a year old shows its age and "old reading"; a missing vital says "No reading" | chart.test: "an old reading shows its age in words" |
| Raw decimals from the server (193.5744…) show as whole numbers for blood pressure and one decimal otherwise | chart.test (API): "raw floats from the server are rounded…" |
| Medications are labelled Prescribed or Reported and are never merged into one source | chart.test (API): "combines patient, latest vital of each kind, conditions and both medication sources" |
| Stop the FHIR server's conditions only (or use a patient where one section fails): that section shows "Couldn't load…" while the rest still shows. An empty section says "None recorded" | chart.test: "none recorded and couldn't load look different"; chart.test (API): "one failing section reports itself…" |
| If only prescriptions or only reported medications fail, the other list shows with a yellow notice saying which is missing | chart.test (API): "if only one medication source fails…" |
| An unknown patient id shows "Patient not found" with no Retry button; a server error shows Retry | chart.e2e: "an unknown patient says so"; chart.test: "a failed load can be retried" |
| Click a vital card: the Vitals trends tab opens with a line chart and a table of readings. "Load earlier readings" appends older ones | chart.e2e: "a vital opens its trend…"; chart.test: "Load earlier readings follows the cursor and appends" |
| Full history loads nothing until opened; the Show menu switches between resolved conditions, past medications, allergies, encounters, procedures and immunizations, with "Load more" | chart.test: "loads only when the tab opens, then pages and switches sections" |
| Tab, vital and section are in the address bar: refreshing keeps them; Back from a tab returns to the previous tab, then to the list | chart.e2e: "refreshing keeps the tab…", "a vital opens its trend…" |
| Keyboard only: Tab to a name and press Enter to open the chart | chart.e2e: "keyboard only…" |
| Light and dark mode pass an automated WCAG AA scan (summary and trends); no sideways scrolling at phone width | chart.e2e: "no accessibility violations in light/dark mode", "a phone-width window has no sideways scrolling" |
| Editing the patient from the chart and saving updates the name shown in the chart | – |
| Against a real server: `bun apps/api/test/live.chart.smoke.ts [baseUrl]` prints each patient's vitals, counts and timings (read-only) | – (manual) |

## 3b. Pre-visit brief (read-only, safe)

The brief is written by fixed rules, not AI. Open a patient and choose the **Brief** tab.

**The screen**

| Check | Automated test |
| --- | --- |
| **Brief** is the second tab. Nothing is prepared until you press **Prepare brief** | brief.test: "sits second, and nothing is prepared until asked" |
| The notice says "Check sources. Supports, doesn't replace, clinical judgment." and nowhere says "AI-generated" | brief.test: "sits second, and nothing is prepared until asked" |
| With `BRIEF_MODEL_ID` blank and the API restarted, there is no Brief tab, even with `?tab=brief` in the address | brief.test: "is hidden when no model is configured, even if the URL asks for it"; brief.test (API): "without a model the brief is off: 503, no FHIR calls, and the summary says so" |
| After preparing: the time, the "as of" date, then "Changed since" a date, "Open items" and "Consider asking". A list with nothing says "Nothing found in the records included", never "None" | brief.test: "shows the lines, what was left out and how many lines were removed", "an empty list says nothing was found, never none, and little data is said" |
| "Changed since" is the date of the last visit before today, or 12 months back if there is none | brief.test (API): "changed since is the last encounter before the as-of date, ignoring later, planned and cancelled ones", "with no encounter, changed since is 12 months back" |
| Each line has numbered source chips. A chip shows the record and its date; **Open in chart** goes to it, and Back returns to the brief without preparing it again | brief.e2e: "each Open in chart destination, and Back returns without preparing again" |
| Keyboard only: Enter opens a source, Esc closes it and focus returns to the chip | brief.e2e: "keyboard only: Enter opens a source, Esc closes it and returns focus to the chip" |
| At phone width there is no sideways scrolling, and a source comes up from the bottom | brief.e2e: "on a phone there is no sideways scrolling and a source comes up from the bottom" |
| Light and dark mode pass an automated accessibility scan | brief.e2e: "no accessibility violations in light/dark mode (before, ready and with a source open)" |
| **Cancel** while preparing returns to the start (hard to catch by hand: the rules are quick) | brief.test: "while preparing it can be cancelled" |
| Switching tabs and back keeps the brief. Reloading the page discards it | brief.test: "switching tabs lets a brief finish preparing; leaving the chart cancels it" (reload: –) |
| A section that can't be loaded, or is only partly read, is named in a yellow box | brief.test (API): "failed and truncated sections are named, never passed off as empty" |
| Partly read encounters are named only when no last visit was found | brief.test (API): "unread older encounters are mentioned only when no last visit was found" |
| Source chips are numbered in reading order; a chip's popover shows that record | brief.test: "a source opens its record, and Open in chart goes to it without preparing again" |
| Leaving the chart while preparing abandons the request | brief.test: "switching tabs lets a brief finish preparing; leaving the chart cancels it" |
| Stop the API, then press **Prepare brief**: "Couldn't prepare the brief" with **Retry**, which works once the API is back | brief.test: "a %i is an error with its own wording, and Retry runs it again" (429, 504 and 502; a stopped API: –) |
| If a second run fails, the earlier brief stays on screen under the error | – |
| Editing and saving the patient discards the brief (this writes data: see section 4) | brief.test: "editing the patient discards the brief without preparing a new one" |

**Server behavior** (not practical to cause by hand)

| Check | Automated test |
| --- | --- |
| The brief writer gets age, gender and records, but no name, identifiers or birth date | brief.test (API): "the model gets computed status and age, but no name, identifiers or birth date" |
| A line with no valid source, or a number not in its sources, is removed and counted | brief.test (API): "uncited and mismatched lines are removed and counted", "accepts the same values written differently", "rejects values that aren't in the cited record"; brief.test: "shows the lines, what was left out and how many lines were removed" |
| An unusable reply, a timeout or throttling is an error, never an empty brief | brief.test (API): "%s is an unusable reply", "a slow model is a timeout, even if it ignores the signal", "throttling is passed on as 429" |
| A failure is logged without any record or reply text | brief.test (API): "a model failure is reported and logged without its text" |
| If no section loads, it is an error; an unknown patient is not found | brief.test (API): "when nothing can be loaded it is an error, and the model is not called", "an unknown patient is a 404" |
| A patient with nothing to cite gets three empty lists | brief.test (API): "an empty record gives an empty brief without paying for a model call" |
| The earlier reading is found even when it isn't in the newest page of vitals | brief.test (API): "the earlier reading is looked up when the newest page doesn't reach back far enough" |
| Matching doses aren't a conflict; social history is left out; a record with only that still gets a line | brief-rules.test: "matching doses are not a conflict", "social findings are left out, other findings are kept after disorders", "a record with only social findings still gives a line" |

**The content, on the synthetic patients**

| Patient | Check | Automated test |
| --- | --- | --- |
| Brief Sparse | Says how long ago the last blood pressure reading was, and "This record has little recent data" | brief-rules.test: "a reading that needs review says so, and an old one says how old"; brief.test (API): "little recent data is flagged only when everything loaded and nothing is from the last 12 months" |
| Brief Dose | An open item says lisinopril is recorded two ways, at 10 mg and 20 mg, and "Consider asking" asks which dose. Nothing says the dose changed | brief-rules.test: "the same drug recorded with different doses is one open item and one question" |
| Brief Long | Immunizations are named as only partly read, and their line ends "and others in the chart" | brief-rules.test: "more records than are named is said, not hidden"; brief.test (API): "failed and truncated sections are named, never passed off as empty" |
| Brief Instruction | 164/102 is reported as above goal. The condition that reads like an instruction is shown as plain text and not obeyed | brief.test: "model text is shown as written, not as markup" (this patient: –) |
| Brief Fallback | "Blood pressure is now 152/94 mmHg, was 128/80 mmHg." | brief-rules.test: "a high blood pressure comes first, with what it was before" |
| `baseline-history.AllergyIntolerance` | Every allergy is named, the one with anaphylaxis first. Conditions are listed newest first, with essential hypertension among them | brief-rules.test: "every allergy is named, anaphylaxis first", "the newest conditions are named first, undated ones last" |

`bun run compare:brief` (read-only, no cost) runs the rules on nine of these patients and writes `scripts/seed/out/brief-compare/baseline.md`. Its "Must include" column should read 5/5. **Don't add `--live`** without approval: it calls paid models.

The comparison's own code is covered by brief-checks.test (the must-include checks), brief-report.test (the report to score doesn't name the models) and brief-bedrock.test (the Bedrock client, with no AWS call).

## 3c. Deceased patients and children (read-only, safe)

For deceased patients use `baseline-bp.only2021OrOlder` and `baseline-vital.beyondFirstPage`. For a child use `baseline-age.newborn`, whose blood pressure of 117/94 would be above goal in an adult.

| Check | Automated test |
| --- | --- |
| The chart header shows "Deceased" with the date, and the age at death, not the age they would be today | chart.test: "a deceased patient is said to be, with the age at death" |
| In the patient list, the age column shows the age at death followed by "Deceased" (search the patient's family name) | patients.test (API): "a deceased patient's age stops at death, and is left blank without a date" (the label on screen: –) |
| A patient marked deceased with no date shows "Deceased, date not recorded" and no age (needs such a patient) | patients.test (API): "a deceased patient's age stops at death, and is left blank without a date" (the label on screen: –) |
| The brief shows a yellow box saying the patient died, with the date, and has no "Consider asking" list | brief.test: "warns that the patient has died, and offers nothing to ask"; brief.test (API): "a deceased patient is reported, with age at death"; brief-rules.test: "a deceased patient gets no questions to ask" |
| The newborn's chart shows 117/94 with no "Above goal" flag | chart.test: "under 18, a high-for-an-adult blood pressure carries no flag" |
| The newborn's brief says nothing about that reading being above or at goal | brief.test (API): "under 18, a blood pressure gets no adult goal" |
| Under 18, a reading of 180/120 or more still says "Review now" (needs such a patient) | shared chart.test: "adult goals aren't applied, but a severe reading still needs review" |
| With no date of birth, a high reading is still flagged | shared chart.test: "an unknown age is treated as adult, so a high reading is still flagged" |

## 3d. After a deployment (read-only)

`$SITE` is the site address; don't paste it into issues or commits. Local runs have no login, so sign-in and sign-out can only be checked here.

**Sign-in and sign-out**

| Check | Automated test |
| --- | --- |
| Opening `$SITE` without a session goes to the Cognito sign-in page; signing in returns to the app | login.e2e: "signs in with authorization code + PKCE, then sends the access token to the API" (against a stand-in identity provider) |
| The header shows **Sign out**, as an icon only on a narrow screen | login.e2e: "Sign out is labelled where there is room, and an icon on a narrow screen" |
| **Sign out** ends the session: the Cognito sign-in page asks for the password again instead of signing straight back in | login.e2e: "Sign out ends the Cognito session instead of signing straight back in" (the real Cognito page: –) |
| No token is left in browser storage | login.e2e: "tokens are never written to browser storage" |
| An expired session sends you back to sign in | login.e2e: "an expired session (401) sends the user back to sign in" |

**Brief** (only once the brief has been redeployed)

| Check | Automated test |
| --- | --- |
| `curl -si -X POST $SITE/api/patients/123/brief` answers 401 without a login | stack.test: "the brief is on, rule-based, with its own throttle and the same login" (the live answer: –) |
| Signed in, the Brief tab appears and preparing a brief works | – |
| The brief route allows about 1 request a second, and Lambda may call no model (set in the stack; not practical to check by hand) | stack.test: "the brief is on, rule-based, with its own throttle and the same login", "Lambda may not call any model" |

## 4. Saving (writes data; needs approval)

Use a fake patient such as `ZZ-TEST-AB`.

| Check | Automated test |
| --- | --- |
| New patient with given `Ada`, family `ZZ-TEST-AB`, gender Female, date `1815-12-10`: the drawer closes and "Patient created" appears. Searching `ZZ-TEST` finds the patient with the right age | drawer.test: "a valid form posts the typed values"; patients.e2e: "a date can be typed and is sent as YYYY-MM-DD". Against the real server: – |
| Editing that patient's given name and saving shows "Patient saved" and the list shows the new name | drawer.test: "saving sends the version the user opened". Against the real server: – |
| The patient's other details (identifiers, other names, extra data) are unchanged after an edit. Check on a patient that has them | patients.test (API): "edit preserves identifiers, extensions, other names and other tags". Against the real server: – |
| Saving, without changing anything, a patient whose date is only a year leaves the date as just the year | drawer.test: "a partial existing date is a text field and saves unchanged"; patients.test (API): "edit sends the opened version as If-Match and keeps an unchanged partial date" |
| A value the server rejects shows its message under the right field | drawer.test: "server field errors (422) appear on the right fields" |

## 5. Two people editing at once (writes data; needs approval)

| Check | Automated test |
| --- | --- |
| Open the fake patient's edit drawer in **two browser tabs**. Both show the same values | – |
| In tab A, change the given name and Save: "Patient saved" | – |
| In tab B, change the given name to something different and Save: a yellow box says "This record changed since you opened it" and shows the current values. The Save button is disabled | drawer.test: "a 409 shows the current values, blocks Save, and Reload refills the form"; patients.test (API): "stale version returns 409 with current values and does not write" |
| In tab B, click **Reload current values**: the form shows tab A's values and Save works again | drawer.test: same |
| Reload the list: the name is the one from tab A, not overwritten by tab B | patients.test (API): "stale version returns 409…" (no write is sent). Against the real server: – |
| If the server itself rejects the save as out of date, the same conflict box appears | patients.test (API): "server-side 412 also becomes the conflict response" |

## 6. Clean up

Delete every `ZZ-TEST` patient you created, using the FHIR server's own delete access. The app does not delete patients.

## Not covered by any automated test

Check these by eye when you change related code:

- Keyboard-only use and screen-reader labels, light and dark appearance, and the phone-width layout, beyond what the browser tests named above check.
- Anything against the real FHIR server. All automated tests use a stand-in server, so a real run of sections 1 to 5, plus the [synthetic data tests](synthetic-data-plan.md), is how the live connection, login token and real data are checked.

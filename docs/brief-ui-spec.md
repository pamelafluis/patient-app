# Pre-visit brief: UI spec

Part of [plan.md](plan.md), phase 8. The brief is written by rules, not AI: no model passed the comparison (plan.md, section 3).

**User:** a clinician about to see a patient. **Goal:** see what changed, what is open and what to ask, and check any line against the record it came from.

## Place

- A chart tab named **Brief**, second after Summary, at `/patients/:id?tab=brief`. Two clicks from the chart to a result.
- The tab is hidden when the chart summary says `briefEnabled: false` (no model configured).
- New `apps/web/src/features/chart/BriefPanel.tsx`; `TABS` in `PatientChartPage.tsx` gains `brief`.

## Layout

```text
[Summary] [Brief] [Vitals trends] [Full history]
┌───────────────────────────────────────────────────────────────┐
│ Pre-visit brief                              [Prepare again]  │
│ Prepared 10:42 · records as of 25 Nov 2026                    │
│ ⓘ Check sources. Supports, doesn't replace,                   │
│   clinical judgment.                                          │
│ ⚠ Not included: immunizations (couldn't load)                 │
│                                                               │
│ Changed since 3 Mar 2026                                      │
│  • Blood pressure rose from 132/84 to 152/94.      [1] [2]    │
│ Open items                                                    │
│  • Latest blood pressure is above goal.            [2]        │
│ Consider asking                                               │
│  • Are you taking lisinopril every day?            [3]        │
│                                                               │
│ 1 line removed because it couldn't be matched to a record.    │
└───────────────────────────────────────────────────────────────┘
```

- About ten lines in total, so it can be read in under a minute.
- "Changed since" shows the date the server chose: see [The "since" date](#the-since-date).
- The layout is illustrative. The deployed wording is in [What the lines say](#what-the-lines-say).

## The "since" date

The date of the patient's last visit before the "as of" date. If there isn't one, 12 months before the "as of" date. The server chooses it, in [facts.ts](../apps/api/src/brief/facts.ts).

- **"As of" date:** today (the UTC date), or `DEMO_AS_OF` when set.
- **Last visit:** the latest encounter start date strictly before the "as of" date, so a visit on that day doesn't count. Cancelled, planned, entered-in-error and undated encounters are ignored.
- **Any kind of encounter counts**, including a minor or administrative one. A very recent one leaves little to report as changed. This is accepted for the first version.
- **Fallback:** 12 months back, when no encounter qualifies or encounters couldn't be loaded. In the second case the brief also lists encounters as not included.
- **Only the newest 20 encounters are read.** If there are more, the brief says so only when none of those 20 gave a last visit.

For each vital, the brief takes the latest reading and compares it with the newest reading on or before the "since" date. With a "since" date of 3 Mar 2026:

| Blood pressure readings | What the brief gets |
|---|---|
| 2 Nov 2026: 152/94; 3 Mar 2026: 132/84 | Both, so it can say it rose |
| 2 Nov 2026: 152/94; 1 Jun 2026: 140/90; 10 Jan 2026: 128/80 | 152/94 and 128/80; the June reading is left out |
| 2 Nov 2026: 152/94 only | 152/94, with nothing to compare |
| 10 Jan 2026: 128/80 only | 128/80 as the latest, with no change since the "since" date |

## What the lines say

Written by [rules-model.ts](../apps/api/src/brief/rules-model.ts). Each list is in the order below and cut to its limit from the end, without saying that lines were cut.

**Records read:** the latest reading of each of the five vitals (and the one it changed from), active conditions and medications, and the newest page of encounters and immunizations, plus one page of allergies. Procedures, past conditions and past medications aren't read.

| List (limit) | Line | When |
|---|---|---|
| Changed since (4) | "Blood pressure is now 152/94 mmHg, was 128/80 mmHg." (any vital) | The latest reading is after the "since" date and differs from the earlier one |
| | "New conditions: …", "New medication records: …", "New allergies: …", "Immunizations given: …" | Records dated after the "since" date |
| Open items (4) | "Latest blood pressure … is above goal." or "… needs review now." | The latest reading is high |
| | "… is recorded two ways: …" | A drug is prescribed and reported with different dose text. The text is compared as written, ignoring case |
| | "Allergies: …" (every one read) | Any allergy not inactive or resolved |
| | "Last blood pressure reading was 2 y ago." | The latest reading is a year old or more |
| | "Active conditions: …" | Any active condition |
| Consider asking (3) | "Which dose of … are you taking?" | Each dose conflict |
| | "Blood pressure is high: are you taking your medicines as directed?" | High blood pressure and any active medication |
| | "Still taking these reported medicines: …?" | Reported medications that aren't part of a dose conflict |

- A line names up to 5 records, then "and others in the chart". The allergy line in open items names all those read.
- Allergies put anaphylaxis first. Conditions put disorders first, then the newest, with undated ones last.
- Social history filed as conditions (education, employment, social contact, military service findings) is left out. Tags such as "(disorder)" are removed.
- If no rule applies but there are records, one open item reads "On record: …".
- A deceased patient gets no questions.
- The server then drops any line with no valid source, or with a number that isn't in the records it cites ([check.ts](../apps/api/src/brief/check.ts)).

## States

| State | Shows |
|---|---|
| Not yet prepared | One sentence on what it reads, the check-sources notice, **Prepare brief** button |
| Preparing | Skeleton lines, "Reading the record…", **Cancel**; the prepare button is disabled |
| Ready | The layout above. The button reads **Prepare again** |
| Partial | Yellow alert naming each section that couldn't be loaded, or was only partly read because it has more pages. Partly read encounters are named only when no last visit was found (see [The "since" date](#the-since-date)) |
| Empty section | "Nothing found in the records included". Never "none", which would claim more than we know |
| Very little data | The brief, plus "This record has little recent data". Shown when every section loaded and no record is dated within the 12 months before the "as of" date |
| Deceased patient | A yellow alert: "This record says the patient died on …" (or "has died", with no date), "Check before preparing for a visit." No "Consider asking" section |
| Nothing to cite | All three lists say nothing was found; no line is made up |
| Lines removed | A count under the brief. Hidden when zero |
| Error | `SectionError` (from `SummaryPanel.tsx`), titled "Couldn't prepare the brief", with **Retry**. A timeout and "too many requests" have their own wording. If every line was removed, or no section could be loaded, it is an error, not an empty brief |
| Error on a second run | The error, above the earlier brief, which keeps its "Prepared" time |

## Sources

- Numbered chips follow each line, numbered in the order they are first read. Each is a button with a full name, such as "Source 2: blood pressure, 9 Oct 2026".
- Click or Enter opens a popover with the record's text, date and status, and **Open in chart**. Esc closes it and returns focus to the chip.
- **Open in chart** goes to:

| Record | Destination |
|---|---|
| Vital sign | Vitals trends, with that vital selected |
| Active condition or medication | Summary |
| Anything else | Full history, with that section selected |

- Back returns to the brief without preparing it again.

## Behavior

- Never runs automatically and isn't prefetched on hover, because each run reads many records from the FHIR server.
- The result is held in memory only (TanStack Query, no automatic refetch), so switching tabs doesn't regenerate it. Reloading the page discards it. Nothing goes to `localStorage`.
- Switching tabs lets a brief finish preparing. **Cancel**, or leaving the chart, abandons the request in the browser. On AWS the Lambda may still finish it, which would matter if a paid model were added.
- Editing the patient clears the cached brief.
- Lines render as plain text. Markdown, HTML and links from the model are not interpreted.

## Layout and accessibility

- Same Mantine components and teal accent as the rest of the chart; reading width about 700 px.
- On a phone, chips wrap under their line and the popover becomes a bottom drawer, titled "Source N".
- A heading per section, lines as lists, and a polite live region announces when the brief is ready.
- Status always has an icon and words, not color alone. Red and amber are only for clinical status and warnings.
- WCAG AA, keyboard operable, light and dark.

## Not in the first version

Editing, copying or printing the brief; saving it to the record; follow-up chat; rating buttons.

## Check in the browser

With the fake model: every state above, each **Open in chart** destination and Back, keyboard only, an accessibility scan, phone width, light and dark.

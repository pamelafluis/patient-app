# Patient app capabilities: voiceover

One block per scene, in order: a bold scene title, then the line Polly reads.
The titles must match the scenes in capabilities.e2e.ts. Each scene is held for as long as its line takes to read,
so a longer line makes a longer video: keep the total under about 460 words for a five-minute cut.
Write FHIR as FHIR; voice.ts makes Polly say "fire".

**Patient app**
A patient app for practitioners, on a FHIR server. Every patient here is synthetic.

**All patients**
It opens on every patient: name, gender, date of birth, and age.

**All patients**
One scrolling list. More patients load as you scroll.

**Search by name**
Press slash anywhere and type. Results update as you go.

**One click to the chart**
One click opens the chart, already loading from the hover.

**Latest vital signs**
All five vital signs, each with its date and how long ago.

**Flags that don't rely on color**
One fifty two over ninety four is marked above goal, with an icon and words.

**Old readings**
This oxygen reading is from 2020, so it's marked old.

**Conditions and medications**
Active conditions with onset dates, and active medications with doses.

**Records that disagree**
Lisinopril: prescribed one tablet, reported two. Both are shown, by source.

**Trends**
One click on a vital opens its trend and every reading.

**Full medical history**
Full history: past conditions and medicines, allergies, encounters, procedures, immunizations.

**Pre-visit brief**
The pre-visit brief reads the whole record, but only when you ask.

**Pre-visit brief**
Ready in a moment, written by rules, not A I, to support clinical judgment.

**What changed**
First, what changed since her last visit: higher blood pressure, sinusitis, ibuprofen, and a penicillin allergy.

**What changed**
Each change shows the old value beside the new.

**Open items**
Next, open items that need attention at this visit.

**Open items**
Blood pressure above goal, and lisinopril recorded two ways, side by side.

**Open items**
Every allergy, with the most serious, shellfish anaphylaxis, first.

**Consider asking**
Then questions to ask: which dose, whether she takes her medicines, and the ibuprofen.

**Every line has a source**
Every line cites its sources. Click a number to see the record.

**Every line has a source**
Open in chart jumps straight to that reading.

**Every line has a source**
Come back, and the brief is still here until you prepare it again.

**Urgent readings**
Adolph Hansen's one eighty six over one twenty two is marked review now.

**Pre-visit brief**
His brief leads with the jump in pressure and heart rate, and his flu shot.

**Complex patients**
Noel Rowe, eighty five: twenty four conditions and ten medications on one screen.

**Long histories**
A hundred and thirty six encounters load a page at a time.

**Deceased patients**
Theo Larkin died in 2023. It's shown at the top, and his age stops there.

**Pre-visit brief**
His brief warns first, notes little recent data, and asks no questions.

**Incomplete records**
Latanya Hand has only a birth year on record, shown as is, nothing invented.

**Units**
Her temperature, recorded in Fahrenheit, shows as thirty eight point five Celsius.

**New patient**
Adding a patient opens a short form. Missing details are caught before saving.

**Valid gender values**
Gender is one click, limited to FHIR's four values.

**No future dates**
The date picker greys out the future.

**No future dates**
A typed future date is refused too, and the server checks the same rules.

**Saved to the FHIR server**
One click saves her to the FHIR server.

**Empty charts**
A new chart says no reading and none recorded, never a blank.

**Edit a patient**
Edits save back to the FHIR server without overwriting others' changes.

**Edit a patient**
The list updates too, and the pencil edits from here.

**Patient app**
List, search, chart, create and edit, a click or two each. Thanks for watching.

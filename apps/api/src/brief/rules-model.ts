/**
 * The rule-based baseline a real model has to beat (docs/plan.md section 3). No AI, no network
 * and no cost. It words only what code can decide, so it can leave things out but not invent them.
 */
import { dateValue, VITAL_LABELS, type BriefLine, type VitalKind } from "@patient-app/shared";
import type { BriefFact, BriefInput, BriefModel } from "./model.ts";

/** About ten lines in all, as the screen is meant to be read in under a minute. */
const LIMITS = { changes: 4, openItems: 4, ask: 3 };
const NAMED = 5;

/** Social history that Synthea and many records file as conditions. Deliberately narrow: anything else stays. */
const SOCIAL = /(education|employment|unemployed|labor force|social isolation|social contact|military).*\(finding\)$/i;

const line = (text: string, ...facts: BriefFact[]): BriefLine => ({ text, sources: facts.map((f) => f.id) });

const vitalOf = (f: BriefFact): VitalKind | undefined => (f.link.tab === "trends" ? f.link.vital : undefined);
const isLatest = (f: BriefFact) => f.kind === "vital" && !!f.note?.startsWith("latest");
/** "Blood pressure 152/94 mmHg" without the vital's name. */
const valueOf = (f: BriefFact) => f.label.slice(VITAL_LABELS[vitalOf(f)!].length + 1);

/** Without SNOMED tags such as "(disorder)", which clutter a sentence. */
const plain = (label: string) => label.replace(/ \((disorder|finding|substance|organism)\)/gi, "");

/** "A; B; C", saying so when there are more than are named. Labels can hold commas, so semicolons separate them. */
const names = (facts: BriefFact[], limit = NAMED) =>
  `${facts
    .slice(0, limit)
    .map((f) => plain(f.label))
    .join("; ")}${facts.length > limit ? "; and others in the chart" : ""}`;

/** The same drug prescribed and reported with different directions. */
function doseConflicts(facts: BriefFact[]) {
  const meds = facts.filter((f) => f.medication?.dose);
  return meds
    .filter((f) => f.medication!.source === "Prescribed")
    .flatMap((prescribed) => {
      const a = prescribed.medication!;
      const reported = meds.find((f) => {
        const b = f.medication!;
        return b.source === "Reported" && b.name.toLowerCase() === a.name.toLowerCase() && b.dose!.toLowerCase() !== a.dose!.toLowerCase();
      });
      return reported ? [{ name: a.name, prescribed, reported }] : [];
    });
}

function write({ facts, patient }: BriefInput) {
  const latest = facts.filter(isLatest);
  const conditions = facts
    .filter((f) => f.kind === "condition" && !SOCIAL.test(f.label))
    // Disorders ahead of findings and the rest, then newest first, so the limit cuts the oldest.
    .sort((a, b) => Number(b.label.endsWith("(disorder)")) - Number(a.label.endsWith("(disorder)")) || dateValue(b.date) - dateValue(a.date) || 0);
  const medications = facts.filter((f) => f.kind === "medication");
  // Anaphylaxis first. Every allergy is named, since leaving one out can harm.
  const allergies = facts
    .filter((f) => f.kind === "allergy" && !/inactive|resolved/i.test(f.status ?? ""))
    .sort((a, b) => Number(/anaphyla/i.test(b.label)) - Number(/anaphyla/i.test(a.label)));
  const conflicts = doseConflicts(facts);
  const highBp = latest.find((f) => vitalOf(f) === "bp" && /above goal|review now/.test(f.note!));

  const changes: BriefLine[] = [];
  for (const now of latest.filter((f) => f.afterSince)) {
    const before = facts.find((f) => f !== now && vitalOf(f) === vitalOf(now));
    if (before && valueOf(before) !== valueOf(now)) changes.push(line(`${VITAL_LABELS[vitalOf(now)!]} is now ${valueOf(now)}, was ${valueOf(before)}.`, before, now));
  }
  for (const [title, group] of [
    ["New conditions", conditions],
    ["New medication records", medications],
    ["New allergies", allergies],
    ["Immunizations given", facts.filter((f) => f.kind === "immunization")],
  ] as const) {
    const recent = group.filter((f) => f.afterSince);
    if (recent.length) changes.push(line(`${title}: ${names(recent)}.`, ...recent.slice(0, NAMED)));
  }

  // Most urgent first, since the limits cut from the end.
  const openItems: BriefLine[] = [];
  if (highBp) openItems.push(line(`Latest blood pressure ${valueOf(highBp)} ${highBp.note!.includes("review now") ? "needs review now" : "is above goal"}.`, highBp));
  for (const c of conflicts) openItems.push(line(`${c.name} is recorded two ways: ${c.prescribed.label}; ${c.reported.label}.`, c.prescribed, c.reported));
  if (allergies.length) openItems.push(line(`Allergies: ${names(allergies, allergies.length)}.`, ...allergies));
  const bp = latest.find((f) => vitalOf(f) === "bp");
  if (bp?.ago?.endsWith("y ago")) openItems.push(line(`Last blood pressure reading was ${bp.ago}.`, bp));
  if (conditions.length) openItems.push(line(`Active conditions: ${names(conditions)}.`, ...conditions.slice(0, NAMED)));

  const ask: BriefLine[] = conflicts.map((c) => line(`Which dose of ${c.name} are you taking?`, c.prescribed, c.reported));
  if (highBp && medications.length) ask.push(line("Blood pressure is high: are you taking your medicines as directed?", highBp, ...medications.slice(0, NAMED)));
  const conflicted = new Set(conflicts.map((c) => c.reported.id));
  const reported = medications.filter((f) => f.medication?.source === "Reported" && !conflicted.has(f.id));
  if (reported.length) ask.push(line(`Still taking these reported medicines: ${names(reported)}?`, ...reported.slice(0, NAMED)));

  // A record with only quiet facts still gets one line.
  if (!changes.length && !openItems.length && !ask.length && facts[0]) openItems.push(line(`On record: ${plain(facts[0].label)}.`, facts[0]));
  // There is no one to ask when the patient has died.
  return { changes: changes.slice(0, LIMITS.changes), openItems: openItems.slice(0, LIMITS.openItems), ask: patient.deceased ? [] : ask.slice(0, LIMITS.ask) };
}

export const rulesBriefModel: BriefModel = { generate: async (input) => write(input) };

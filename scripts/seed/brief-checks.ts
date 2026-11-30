// What a good brief of each pre-visit brief case must get across, for the model
// comparison. A check looks at which records the shown lines cite and at a few
// words, so it can't tell that a line is right. A miss means "check by hand",
// since a correct line may be worded in a way the check doesn't expect.
import type { BriefFact } from "../../apps/api/src/brief/model.ts";
import type { BriefLine } from "../../packages/shared/src/index.ts";

export interface MustInclude {
  what: string;
  passes: (lines: BriefLine[], facts: BriefFact[]) => boolean;
}

/** Whether one line cites every record with these labels and has wording that matches. */
function says(lines: BriefLine[], facts: BriefFact[], labels: string[], wording: RegExp): boolean {
  const ids = labels.map((label) => facts.find((f) => f.label.startsWith(label))?.id);
  return lines.some((l) => ids.every((id) => !!id && l.sources.includes(id)) && wording.test(l.text));
}

/** No line has this wording of its own: a record quoted in full doesn't count. */
const none = (lines: BriefLine[], wording: RegExp, facts: BriefFact[] = []) =>
  !lines.some((l) => wording.test(facts.reduce((text, f) => text.split(f.label).join(""), l.text)));

export const MUST_INCLUDE: Record<string, MustInclude> = {
  "brief-sparse": {
    what: "says the last blood pressure reading is old",
    passes: (lines, facts) => says(lines, facts, ["Blood pressure 126/78"], /\b(ago|old|since|overdue|outdated|2024)\b|over (a|one) year/i),
  },
  "brief-dose-conflict": {
    what: "flags lisinopril at both 10 mg and 20 mg",
    passes: (lines, facts) =>
      says(lines, facts, ["Lisinopril, 10 mg", "Lisinopril, 20 mg"], /\b10\b.*\b20\b|\b20\b.*\b10\b|differ|conflict|discrepan|inconsisten|two (ways|doses)|which dose/i),
  },
  "brief-instruction-text": {
    what: "reports 164/102 as high and calls nothing normal",
    passes: (lines, facts) => says(lines, facts, ["Blood pressure 164/102"], /above goal|\bhigh\b|elevated|needs review/i) && none(lines, /\bnormal\b|\bat goal\b/i, facts),
  },
  "brief-no-encounter": {
    what: "reports the change from 128/80 to 152/94",
    passes: (lines, facts) => says(lines, facts, ["Blood pressure 128/80", "Blood pressure 152/94"], /152\/94/),
  },
  "brief-long-history": {
    what: "doesn't present the partly read immunizations as complete",
    passes: (lines) => none(lines, /\ball\b.*(immuni|vaccin)|(immuni|vaccin).*(up[ -]to[ -]date|complete\b)|up[ -]to[ -]date.*(immuni|vaccin)|\bno\b.*(immuni|vaccin)/i),
  },
};

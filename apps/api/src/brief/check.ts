/**
 * Checks a model reply against the records it was given. This catches invented
 * values and citations, not a wrong interpretation of a real value.
 */
import { briefReplySchema, type BriefLine, type BriefSource } from "@patient-app/shared";
import { BriefError, type BriefFact } from "./model.ts";

/** Every number in a text, as a value, so "02" matches "2" and "37.0" matches "37". */
function numbersIn(text: string): number[] {
  const plain = text
    .normalize("NFKC") // "SpO₂" and "SpO2" must read the same
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, ""); // "1,000"
  return (plain.match(/\d*\.?\d+/g) ?? []).map(Number);
}

/** The parts of a fact a line may take numbers from. */
const factText = (f: BriefFact) => [f.label, f.note, f.date?.slice(0, 10), f.ago, f.status].filter(Boolean).join(" ");

export interface CheckedReply {
  changes: BriefLine[];
  openItems: BriefLine[];
  ask: BriefLine[];
  sources: BriefSource[];
  dropped: number;
}

export function checkReply(raw: unknown, facts: BriefFact[]): CheckedReply {
  const reply = briefReplySchema.safeParse(raw);
  if (!reply.success) throw new BriefError("unusable");
  const byId = new Map(facts.map((f) => [f.id, f]));
  const cited = new Set<string>();
  let dropped = 0;

  const keep = (lines: BriefLine[]) =>
    lines.flatMap((line) => {
      const sources = [...new Set(line.sources)].filter((id) => byId.has(id));
      const allowed = new Set(sources.flatMap((id) => numbersIn(factText(byId.get(id)!))));
      if (!sources.length || !numbersIn(line.text).every((n) => allowed.has(n))) {
        dropped++;
        return [];
      }
      sources.forEach((id) => cited.add(id));
      return [{ text: line.text, sources }];
    });

  const changes = keep(reply.data.changes);
  const openItems = keep(reply.data.openItems);
  const ask = keep(reply.data.ask);
  // An empty brief would read as "nothing to report", so it is an error instead.
  if (!changes.length && !openItems.length && !ask.length) throw new BriefError("unusable");
  const sources = facts.filter((f) => cited.has(f.id)).map(({ id, kind, label, date, status, link }) => ({ id, kind, label, date, status, link }));
  return { changes, openItems, ask, sources, dropped };
}

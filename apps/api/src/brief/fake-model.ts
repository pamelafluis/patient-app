/** A stand-in for tests and local runs: fixed rules, no AI, no network. */
import type { BriefLine } from "@patient-app/shared";
import type { BriefFact, BriefModel } from "./model.ts";

const PER_LIST = 4;

const line = (text: string, ...facts: BriefFact[]): BriefLine => ({ text, sources: facts.map((f) => f.id) });
const vitalOf = (f: BriefFact) => (f.link.tab === "trends" ? f.link.vital : undefined);
const isLatest = (f: BriefFact) => f.kind === "vital" && !!f.note?.startsWith("latest");

export const fakeBriefModel: BriefModel = {
  async generate({ facts }) {
    const changes = facts
      .filter((f) => f.afterSince && (f.kind !== "vital" || isLatest(f)))
      .map((f) => {
        const earlier = f.kind === "vital" ? facts.find((e) => e !== f && vitalOf(e) === vitalOf(f)) : undefined;
        return earlier ? line(`${f.label}, previously ${earlier.label}.`, earlier, f) : line(`New: ${f.label}.`, f);
      });
    const openItems = [
      ...facts.filter((f) => isLatest(f) && /above goal|review now/.test(f.note!)).map((f) => line("Latest blood pressure is above goal.", f)),
      ...facts.filter((f) => f.kind === "condition").map((f) => line(`Active: ${f.label}.`, f)),
    ];
    const ask = facts.filter((f) => f.kind === "medication").map((f) => line(`Are you taking this as recorded: ${f.label}?`, f));
    // A record with only quiet facts still gets one line.
    if (!changes.length && !openItems.length && !ask.length && facts[0]) openItems.push(line(`On record: ${facts[0].label}.`, facts[0]));
    return { changes: changes.slice(0, PER_LIST), openItems: openItems.slice(0, PER_LIST), ask: ask.slice(0, PER_LIST) };
  },
};

/** The AI pre-visit brief: see docs/plan.md section 3 and docs/brief-ui-spec.md. */
import { z } from "zod";
import type { HistorySection, VitalKind } from "./chart.ts";

export const BRIEF_SECTIONS = ["vitals", "conditions", "medications", "allergies", "encounters", "immunizations"] as const;
export type BriefSection = (typeof BRIEF_SECTIONS)[number];

export type BriefSourceKind = "vital" | "condition" | "medication" | "allergy" | "encounter" | "immunization";

/** Where "Open in chart" goes for a record. */
export type BriefLink = { tab: "summary" } | { tab: "trends"; vital: VitalKind } | { tab: "history"; section: HistorySection };

/** One record a line can cite. */
export interface BriefSource {
  /** "S1", "S2", ... Numbered for this brief only; not a record id. */
  id: string;
  kind: BriefSourceKind;
  label: string;
  /** As recorded; may be partial or absent. */
  date?: string;
  status?: string;
  link: BriefLink;
}

export interface BriefLine {
  text: string;
  /** Ids of entries in `Brief.sources`. Never empty. */
  sources: string[];
}

export interface BriefGap {
  section: BriefSection;
  /** "truncated" means only the newest page was read. */
  reason: "failed" | "truncated";
}

export interface Brief {
  preparedAt: string;
  asOf: string;
  /** Present when the record says the patient has died. */
  deceased?: { date?: string };
  /** "Changed since" date: the last encounter before `asOf`, otherwise 12 months back. */
  since: string;
  changes: BriefLine[];
  openItems: BriefLine[];
  ask: BriefLine[];
  /** Only the records some line cites. */
  sources: BriefSource[];
  notIncluded: BriefGap[];
  /** Everything loaded, yet no record is dated within the 12 months before `asOf`. */
  littleData: boolean;
  /** Lines removed because they couldn't be matched to a record. */
  dropped: number;
}

const replyLines = z.array(z.object({ text: z.string().trim().min(1), sources: z.array(z.string()) }));

/** What the model must return. Anything else is an unusable reply. */
export const briefReplySchema = z.object({ changes: replyLines, openItems: replyLines, ask: replyLines });
export type BriefReply = z.infer<typeof briefReplySchema>;

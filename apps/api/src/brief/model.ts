import type { BriefGap, BriefSource, Gender, MedicationItem } from "@patient-app/shared";

/** A record as the model sees it. Status and age labels are worked out here, not by the model. */
export interface BriefFact extends BriefSource {
  /** Computed in code, e.g. "latest, above goal". */
  note?: string;
  /** How old the record is at `asOf`, e.g. "3 mo ago". */
  ago?: string;
  /** Dated after the "changed since" date. */
  afterSince: boolean;
  /** Set for medications, so name, dose and origin needn't be read back out of the label. */
  medication?: Pick<MedicationItem, "name" | "dose" | "source">;
}

/** Everything the model receives: no name, identifiers or birth date. */
export interface BriefInput {
  asOf: string;
  since: string;
  patient: { age: number | null; gender: Gender; deceased?: true };
  facts: BriefFact[];
  notIncluded: BriefGap[];
}

export interface BriefModel {
  /** Returns the parsed reply, unchecked. Throws BriefError when throttled. */
  generate(input: BriefInput, signal: AbortSignal): Promise<unknown>;
}

const FAILURES = {
  throttled: [429, "Too many brief requests. Try again shortly."],
  timeout: [504, "Preparing the brief took too long."],
  unusable: [502, "The brief couldn't be checked against the record."],
} as const;

export class BriefError extends Error {
  readonly status: 429 | 502 | 504;
  constructor(readonly kind: keyof typeof FAILURES) {
    // Messages are fixed text: model output and record text are never echoed.
    super(FAILURES[kind][1]);
    this.status = FAILURES[kind][0];
  }
}

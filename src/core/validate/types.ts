import type { SourceRange } from '../policy';

export type Severity = 'error' | 'warning' | 'info';

export type IssueCode =
  // files
  | 'unreadable-file'
  | 'xml-malformed'
  | 'not-a-policy'
  | 'schema'
  // references and inheritance
  | 'missing-reference'
  | 'missing-base-policy'
  | 'base-policy-loop'
  | 'duplicate-id'
  // journeys
  | 'step-order'
  | 'broken-exchange-target'
  | 'claim-not-set'
  // hygiene
  | 'case-mismatch'
  | 'unused';

/**
 * A problem found by code. The message says what is wrong in plain words;
 * explaining why and proposing fixes is the guide's job, not the validator's.
 */
export interface Issue {
  code: IssueCode;
  severity: Severity;
  message: string;
  /** Where to point: the exact reference or definition. Absent only for whole-file problems without a position. */
  at?: SourceRange;
  /** Graph nodes involved, most relevant first. They may include keys of missing targets. */
  nodes: string[];
  /** Other places that explain the issue, such as the first of two duplicate definitions. */
  related?: SourceRange[];
}

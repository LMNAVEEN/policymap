import type { InputFile } from '../core/policy';

export interface LoadRequest {
  type: 'load';
  files: InputFile[];
}

export interface FileSummary {
  path: string;
  policyId: string | null;
  lines: number;
  xmlErrors: string[];
  /** Saving without edits gives the same bytes. */
  roundTrips: boolean;
}

export interface LoadResult {
  type: 'loaded';
  ms: number;
  files: FileSummary[];
  unreadable: { path: string; error: string }[];
  nodeCounts: Record<string, number>;
  edgeCount: number;
  issues: IssueSummary[];
}

export interface IssueSummary {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  file?: string;
  line?: number;
}

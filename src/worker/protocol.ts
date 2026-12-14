import type { InputFile } from '../core/policy';
import type { Snapshot } from '../core/snapshot';
import type { Issue } from '../core/validate';

export interface LoadRequest {
  type: 'load';
  revision: number;
  files: InputFile[];
}

/** Sent as soon as files are parsed and the fast checks have run. */
export interface ModelMessage {
  type: 'model';
  revision: number;
  snapshot: Snapshot;
  ms: number;
}

/** Sent later, when the slower schema check has finished. */
export interface SchemaMessage {
  type: 'schema';
  revision: number;
  issues: Issue[];
}

export interface FailureMessage {
  type: 'failed';
  revision: number;
  error: string;
}

export type WorkerMessage = ModelMessage | SchemaMessage | FailureMessage;

import type { CheckedFix, Command, EditResult, HistoryState, Preview } from '../core/edit';
import type { InputFile } from '../core/policy';
import type { Snapshot } from '../core/snapshot';
import type { Issue } from '../core/validate';

/** Requests that change the model carry a revision; the page ignores answers to older revisions. */
export type WorkerRequest =
  | { type: 'load'; revision: number; files: InputFile[] }
  | { type: 'command'; revision: number; command: Command }
  | { type: 'undo'; revision: number }
  | { type: 'redo'; revision: number }
  /** Questions that change nothing are answered by request id. */
  | { type: 'preview'; requestId: number; command: Command }
  | { type: 'fixes'; requestId: number; issue: Issue }
  | { type: 'export'; requestId: number; all: boolean };

export type LoadRequest = Extract<WorkerRequest, { type: 'load' }>;

/** Sent after a load or an edit, as soon as files are parsed and the fast checks have run. */
export interface ModelMessage {
  type: 'model';
  revision: number;
  snapshot: Snapshot;
  ms: number;
  /** Present after an edit, undo or redo. */
  edit?: EditResult;
  history: HistoryState;
}

/** Sent later, when the slower schema check has finished: every schema issue. */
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

/** An edit that could not be made. Nothing changed. */
export interface RejectedMessage {
  type: 'rejected';
  revision: number;
  error: string;
}

export type ReplyMessage =
  | { type: 'reply'; requestId: number; preview: Preview }
  | { type: 'reply'; requestId: number; fixes: CheckedFix[] }
  | { type: 'reply'; requestId: number; files: { path: string; bytes: Uint8Array }[] }
  | { type: 'reply'; requestId: number; error: string };

export type WorkerMessage = ModelMessage | SchemaMessage | FailureMessage | RejectedMessage | ReplyMessage;

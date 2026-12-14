import { encodeText } from '../xml';
import { buildWorkspace, loadText, loadWorkspace } from '../policy';
import type { InputFile, Workspace } from '../policy';
import { roundTripsOf, snapshotOf } from '../snapshot';
import type { Snapshot } from '../snapshot';
import { checkSchema, sortIssues, validateWorkspace } from '../validate';
import type { Issue } from '../validate';
import { CommandError, planCommand } from './commands';
import type { Command, Plan } from './commands';
import { diffText } from './diff';
import type { FileDiff } from './diff';
import { proposeFixes } from './fixes';
import type { FixProposal } from './fixes';
import { impactOf, issueDelta, issueId } from './impact';
import type { Impact } from './impact';

interface FileChange {
  path: string;
  before: string;
  after: string;
}

/** One step in the history. Whole texts are kept, so undo gives back the exact bytes. */
interface Change {
  label: string;
  files: FileChange[];
  rename?: Plan['rename'];
}

/** What an edit (or an undo or redo) did, for the map and the guide card. */
export interface EditResult {
  label: string;
  files: string[];
  /** Issues the edit caused, and issues it made go away. */
  added: Issue[];
  resolved: Issue[];
  /** What the new errors break, back to the journeys. */
  impact: Impact;
  /** The node to show the guide card beside. */
  focus?: string;
  ms: number;
}

export interface Preview {
  label: string;
  diffs: FileDiff[];
  added: Issue[];
  resolved: Issue[];
  errorsBefore: number;
  errorsAfter: number;
}

export interface CheckedFix extends FixProposal {
  preview: Preview;
}

export interface HistoryState {
  undo?: string;
  redo?: string;
}

const errorCount = (issues: Issue[]) => issues.filter((i) => i.severity === 'error').length;

/**
 * Holds the policy files while they are edited. Every edit is planned as small text
 * changes, the changed files are parsed again, and the whole workspace is re-validated.
 */
export class PolicyEditor {
  ws: Workspace;
  /** Results of the fast checks. */
  private issues: Issue[];
  /** Schema check results per file; a changed file has none until it is checked again. */
  private schema = new Map<string, Issue[]>();
  private original = new Map<string, string>();
  private roundTrips: Map<string, boolean>;
  private history: Change[] = [];
  private future: Change[] = [];

  constructor(inputs: InputFile[]) {
    this.ws = loadWorkspace(inputs);
    this.issues = validateWorkspace(this.ws);
    this.roundTrips = roundTripsOf(this.ws, inputs);
    for (const f of this.ws.files) this.original.set(f.path, f.doc.source);
  }

  /** Issues found so far: the fast checks, and the schema results of files not changed since their check. */
  allIssues(): Issue[] {
    return sortIssues([...this.issues, ...[...this.schema.values()].flat()]);
  }

  modified(): Set<string> {
    return new Set(this.ws.files.filter((f) => f.doc.source !== this.original.get(f.path)).map((f) => f.path));
  }

  snapshot(): Snapshot {
    return snapshotOf(this.ws, this.allIssues(), this.roundTrips, this.modified());
  }

  historyState(): HistoryState {
    return { undo: this.history.at(-1)?.label, redo: this.future.at(-1)?.label };
  }

  /** Runs the schema check on files that have no current result, and returns all schema issues. */
  async checkSchema(): Promise<Issue[]> {
    const pending = this.ws.files.filter((f) => !this.schema.has(f.path));
    if (pending.length) {
      const found = await checkSchema(pending);
      for (const f of pending) {
        // Keep the result only if the file has not been edited again while it was checked.
        const current = this.ws.files.find((x) => x.path === f.path);
        if (current === f) this.schema.set(f.path, found.filter((i) => i.at?.file === f.path));
      }
    }
    return [...this.schema.values()].flat();
  }

  /** The workspace as it would be with new texts for some files. Only those files are parsed again. */
  private withTexts(texts: Map<string, string>): Workspace {
    const files = this.ws.files.map((f) => {
      const text = texts.get(f.path);
      return text === undefined ? f : loadText(f.path, text, f.encoding);
    });
    return buildWorkspace(files, this.ws.unreadable);
  }

  run(cmd: Command): EditResult {
    const t0 = performance.now();
    const plan = planCommand(this.ws, cmd);
    const change: Change = {
      label: plan.label,
      files: [...plan.texts].map(([path, after]) => ({ path, before: this.textOf(path), after })),
      rename: plan.rename,
    };
    this.history.push(change);
    this.future = [];
    return this.commit(change, 'after', t0, focusOf(cmd, plan));
  }

  undo(): EditResult {
    const change = this.history.pop();
    if (!change) throw new CommandError('There is nothing to undo.');
    this.future.push(change);
    return this.commit(change, 'before', performance.now(), undefined, `Undo: ${change.label}`);
  }

  redo(): EditResult {
    const change = this.future.pop();
    if (!change) throw new CommandError('There is nothing to redo.');
    this.history.push(change);
    return this.commit(change, 'after', performance.now(), undefined, `Redo: ${change.label}`);
  }

  private textOf(path: string): string {
    return this.ws.files.find((f) => f.path === path)!.doc.source;
  }

  private commit(change: Change, side: 'before' | 'after', t0: number, focus?: (ws: Workspace) => string | undefined, label = change.label): EditResult {
    const texts = new Map(change.files.map((f) => [f.path, f[side]]));
    const before = this.issues;
    this.ws = this.withTexts(texts);
    this.issues = validateWorkspace(this.ws);
    for (const path of texts.keys()) this.schema.delete(path);
    const { added, resolved } = issueDelta(before, this.issues);
    const broken = added.filter((i) => i.severity === 'error');
    const impact = impactOf(this.ws.graph, broken.flatMap((i) => i.nodes));
    const focusKey = focus?.(this.ws);
    return {
      label,
      files: [...texts.keys()],
      added,
      resolved,
      impact,
      focus: focusKey && this.ws.graph.nodes.has(focusKey) ? focusKey : broken[0]?.nodes.find((k) => this.ws.graph.nodes.has(k)),
      ms: performance.now() - t0,
    };
  }

  /** What a command would change, and what the checks would say afterwards. Nothing is applied. */
  preview(cmd: Command): Preview {
    const plan = planCommand(this.ws, cmd);
    const after = validateWorkspace(this.withTexts(plan.texts));
    const { added, resolved } = issueDelta(this.issues, after);
    return {
      label: plan.label,
      diffs: [...plan.texts].map(([path, text]) => diffText(path, this.textOf(path), text)),
      added,
      resolved,
      errorsBefore: errorCount(this.issues),
      errorsAfter: errorCount(after),
    };
  }

  /** Fixes for an issue that re-validation shows will work: the issue goes and no new error appears. */
  fixes(issue: Issue): CheckedFix[] {
    const id = issueId(issue);
    const out: CheckedFix[] = [];
    for (const proposal of proposeFixes(this.ws, issue, this.history.at(-1)?.rename)) {
      try {
        const preview = this.preview(proposal.command);
        const solved = preview.resolved.some((i) => issueId(i) === id);
        if (solved && !preview.added.some((i) => i.severity === 'error')) out.push({ ...proposal, preview });
      } catch (e) {
        if (!(e instanceof CommandError)) throw e;
      }
    }
    return out;
  }

  /** Files to save: by default only those an edit changed, in their original encoding. */
  exportFiles(onlyModified = true): { path: string; bytes: Uint8Array }[] {
    const modified = this.modified();
    return this.ws.files
      .filter((f) => !onlyModified || modified.has(f.path))
      .map((f) => ({ path: f.path, bytes: encodeText(f.doc.source, f.encoding) }));
  }
}

/** Where the guide card should sit after a command: the item it changed, under its new name if renamed. */
function focusOf(cmd: Command, plan: Plan): ((ws: Workspace) => string | undefined) | undefined {
  const rename = plan.rename;
  if (cmd.type === 'rename' && rename) {
    return (ws) => {
      for (const n of ws.graph.nodes.values()) if (n.kind === rename.kind && n.id === rename.to) return n.key;
      return undefined;
    };
  }
  if ('node' in cmd) return () => cmd.node;
  if ('journey' in cmd) return () => cmd.journey;
  if ('step' in cmd) return () => cmd.step;
  return undefined;
}

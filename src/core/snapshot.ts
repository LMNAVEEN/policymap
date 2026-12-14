import { saveFile } from './policy';
import type { GraphEdge, GraphNode, InputFile, PolicyInfo, Workspace } from './policy';
import type { Issue } from './validate';

export interface SnapshotFile {
  path: string;
  text: string;
  policyId: string | null;
  lineCount: number;
  /** Saving the file as loaded gives the same bytes. */
  roundTrips: boolean;
  /** Changed by an edit since it was loaded. */
  modified: boolean;
}

/** Everything the page needs to draw the map: plain data that can cross from the worker. */
export interface Snapshot {
  nodes: GraphNode[];
  edges: GraphEdge[];
  policies: PolicyInfo[];
  files: SnapshotFile[];
  issues: Issue[];
}

/** For each file: does saving it unchanged give back the bytes that were loaded? */
export function roundTripsOf(ws: Workspace, inputs: InputFile[]): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const f of ws.files) {
    const input = inputs.find((i) => i.path === f.path);
    const saved = saveFile(f);
    out.set(f.path, !!input && saved.length === input.bytes.length && saved.every((b, i) => b === input.bytes[i]));
  }
  return out;
}

export function makeSnapshot(ws: Workspace, inputs: InputFile[], issues: Issue[]): Snapshot {
  return snapshotOf(ws, issues, roundTripsOf(ws, inputs), new Set());
}

export function snapshotOf(ws: Workspace, issues: Issue[], roundTrips: Map<string, boolean>, modified: Set<string>): Snapshot {
  return {
    nodes: [...ws.graph.nodes.values()],
    edges: ws.graph.edges,
    policies: [...ws.graph.policies.values()],
    files: ws.files.map((f) => ({
      path: f.path,
      text: f.doc.source,
      policyId: f.policy?.policyId ?? null,
      lineCount: f.lines.lineCount,
      roundTrips: roundTrips.get(f.path) ?? false,
      modified: modified.has(f.path),
    })),
    issues,
  };
}

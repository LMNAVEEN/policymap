import { saveFile } from './policy';
import type { GraphEdge, GraphNode, InputFile, PolicyInfo, Workspace } from './policy';
import type { Issue } from './validate';

export interface SnapshotFile {
  path: string;
  text: string;
  policyId: string | null;
  lineCount: number;
  /** Saving without edits gives the same bytes. */
  roundTrips: boolean;
}

/** Everything the page needs to draw the map: plain data that can cross from the worker. */
export interface Snapshot {
  nodes: GraphNode[];
  edges: GraphEdge[];
  policies: PolicyInfo[];
  files: SnapshotFile[];
  issues: Issue[];
}

export function makeSnapshot(ws: Workspace, inputs: InputFile[], issues: Issue[]): Snapshot {
  return {
    nodes: [...ws.graph.nodes.values()],
    edges: ws.graph.edges,
    policies: [...ws.graph.policies.values()],
    files: ws.files.map((f) => {
      const input = inputs.find((i) => i.path === f.path);
      const saved = saveFile(f);
      return {
        path: f.path,
        text: f.doc.source,
        policyId: f.policy?.policyId ?? null,
        lineCount: f.lines.lineCount,
        roundTrips: !!input && saved.length === input.bytes.length && saved.every((b, i) => b === input.bytes[i]),
      };
    }),
    issues,
  };
}

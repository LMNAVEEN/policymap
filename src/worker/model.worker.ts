/// <reference lib="webworker" />
import { loadWorkspace, saveFile } from '../core/policy';
import { validateAll } from '../core/validate';
import type { LoadRequest, LoadResult } from './protocol';

// Parsing runs here, off the main thread, so the page stays responsive.
self.onmessage = async (event: MessageEvent<LoadRequest>) => {
  const t0 = performance.now();
  const { files: inputs } = event.data;
  const ws = loadWorkspace(inputs);
  const issues = await validateAll(ws);
  const ms = performance.now() - t0;

  const nodeCounts: Record<string, number> = {};
  for (const n of ws.graph.nodes.values()) nodeCounts[n.kind] = (nodeCounts[n.kind] ?? 0) + 1;

  const result: LoadResult = {
    type: 'loaded',
    ms,
    files: ws.files.map((f) => {
      const input = inputs.find((i) => i.path === f.path)!;
      const saved = saveFile(f);
      return {
        path: f.path,
        policyId: f.policy?.policyId ?? null,
        lines: f.lines.lineCount,
        xmlErrors: f.doc.errors.map((e) => `line ${f.lines.line(e.offset)}: ${e.message}`),
        roundTrips: saved.length === input.bytes.length && saved.every((b, i) => b === input.bytes[i]),
      };
    }),
    unreadable: ws.unreadable,
    nodeCounts,
    edgeCount: ws.graph.edges.length,
    issues: issues.map((i) => ({ severity: i.severity, code: i.code, message: i.message, file: i.at?.file, line: i.at?.startLine })),
  };
  self.postMessage(result);
};

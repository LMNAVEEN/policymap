import type { GraphEdge, NodeKind, Workspace } from '../policy';
import type { Issue } from '../validate';
import { retarget } from './commands';
import type { Command, Plan } from './commands';

/** A fix written by code. The editor previews it and keeps it only if re-validation shows it works. */
export interface FixProposal {
  title: string;
  detail: string;
  command: Command;
}

/** The unresolved (or case-different) reference an issue points at. */
export function edgeOfIssue(ws: Workspace, issue: Issue): GraphEdge | undefined {
  const at = issue.at;
  if (!at) return undefined;
  return ws.graph.edges.find((e) => e.at && e.at.file === at.file && e.at.start === at.start && e.at.end === at.end);
}

const kindOfKey = (key: string) => key.slice(0, key.indexOf(':')) as NodeKind;
/** Exchanges are scoped to their journey: the key's part before `/`. */
const scopeOf = (key: string) => (key.startsWith('claimsExchange:') ? key.slice(0, key.lastIndexOf('/')) : kindOfKey(key));

/** Edit distance, for "did you mean". */
export function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length]!;
}

/** Existing Ids of the same kind (and journey, for exchanges) closest to `id`, best first. */
export function closestIds(ws: Workspace, targetKey: string, id: string, max = 2): string[] {
  const scope = scopeOf(targetKey);
  const lower = id.toLowerCase();
  // About one typo per five characters: close enough to be a slip, not a different item.
  const limit = Math.max(2, Math.ceil(id.length / 5));
  const scored: [string, number][] = [];
  const seen = new Set<string>();
  for (const node of ws.graph.nodes.values()) {
    if (scopeOf(node.key) !== scope || seen.has(node.id)) continue;
    seen.add(node.id);
    const d = distance(lower, node.id.toLowerCase());
    if (d > 0 && d <= limit) scored.push([node.id, d]);
  }
  return scored.sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).slice(0, max).map(([s]) => s);
}

/**
 * Fixes for one issue, most likely first. `lastRename` is the latest rename in the history,
 * so references left behind by it can follow the new name.
 */
export function proposeFixes(ws: Workspace, issue: Issue, lastRename?: Plan['rename']): FixProposal[] {
  const out: FixProposal[] = [];
  switch (issue.code) {
    case 'missing-reference':
    case 'broken-exchange-target':
    case 'case-mismatch': {
      const edge = edgeOfIssue(ws, issue);
      if (!edge?.at || edge.targetId === undefined) break;
      const file = ws.files.find((f) => f.path === edge.at!.file)!;
      const targetKind = kindOfKey(edge.to);

      if (lastRename && lastRename.kind === targetKind && lastRename.from.toLowerCase() === edge.targetId.toLowerCase()) {
        // Every reference still using the old name, across all files.
        const stale = ws.graph.edges.filter(
          (e) => !e.resolved && e.at && e.targetId?.toLowerCase() === lastRename.from.toLowerCase() && kindOfKey(e.to) === targetKind,
        );
        const files = new Set(stale.map((e) => e.at!.file));
        out.push({
          title: `Update ${stale.length === 1 ? 'the reference' : `all ${stale.length} references`} to ${lastRename.to}`,
          detail: `${lastRename.from} was renamed to ${lastRename.to}. ${stale.length === 1 ? 'This reference still uses' : `These references in ${files.size} file${files.size > 1 ? 's' : ''} still use`} the old name.`,
          command: {
            type: 'replaceText',
            label: `Update references to ${lastRename.to}`,
            edits: stale.map((e) => retarget(ws.files.find((f) => f.path === e.at!.file)!, e.at!, lastRename.to)),
          },
        });
      }

      if (issue.code === 'case-mismatch') {
        const target = ws.graph.nodes.get(edge.to);
        if (target) {
          out.push({
            title: `Write it as ${target.id}`,
            detail: `B2C treats Ids that differ only by letter case as the same, but matching them exactly avoids confusion.`,
            command: { type: 'replaceText', label: `Change ${edge.targetId} to ${target.id}`, edits: [retarget(file, edge.at, target.id)] },
          });
        }
        break;
      }

      // After a rename, the reference simply follows the new name; look-alikes would only distract.
      if (out.length) break;
      for (const id of closestIds(ws, edge.to, edge.targetId)) {
        out.push({
          title: `Point to ${id}`,
          detail: `${id} exists and is spelled almost the same as ${edge.targetId}.`,
          command: { type: 'replaceText', label: `Change ${edge.targetId} to ${id}`, edits: [retarget(file, edge.at, id)] },
        });
      }
      break;
    }

    case 'step-order': {
      const journey = issue.nodes.find((k) => k.startsWith('journey:') || k.startsWith('subJourney:'));
      if (journey && ws.graph.nodes.has(journey)) {
        out.push({
          title: 'Renumber the steps 1, 2, 3 …',
          detail: 'Steps keep their current order; only their Order numbers change.',
          command: { type: 'renumberSteps', journey },
        });
      }
      break;
    }
  }
  return out;
}

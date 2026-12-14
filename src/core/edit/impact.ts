import type { EdgeKind, GraphEdge, GraphNode } from '../policy';
import type { Issue } from '../validate';

/** The few parts of a graph the impact walk needs, so the page can run it on its own copy too. */
export interface GraphLike {
  nodes: Map<string, GraphNode>;
  incoming: Map<string, GraphEdge[]>;
}

export interface Impact {
  /** Nodes that break or depend on something broken, the broken ones first. */
  nodes: string[];
  /** Dependency edges along which the breakage spreads, as `from->to`. */
  edges: string[];
  /** Journeys and sub journeys that can no longer run as written. */
  journeys: string[];
  /** Relying-party policies whose journey is affected. */
  policies: string[];
}

/** Edges that do not carry breakage: a policy holding an item does not depend on it. */
const NOT_DEPENDENCIES = new Set<EdgeKind>(['defines', 'basePolicy']);

export const edgeId = (e: { from: string; to: string }) => `${e.from}->${e.to}`;

/**
 * Walks backwards from broken items to everything that depends on them: a missing claim
 * breaks the profiles that read it, those break the steps that run them, and those
 * break their journeys and the policies that start those journeys.
 */
export function impactOf(graph: GraphLike, seeds: Iterable<string>, limit = 400): Impact {
  const seen = new Set<string>();
  const edges = new Set<string>();
  const queue: string[] = [];
  for (const s of seeds) {
    if (!seen.has(s)) {
      seen.add(s);
      queue.push(s);
    }
  }
  while (queue.length && seen.size < limit) {
    const key = queue.shift()!;
    for (const e of graph.incoming.get(key) ?? []) {
      if (NOT_DEPENDENCIES.has(e.kind)) continue;
      edges.add(edgeId(e));
      if (!seen.has(e.from)) {
        seen.add(e.from);
        queue.push(e.from);
      }
    }
  }
  const nodes = [...seen];
  const kindOf = (k: string) => graph.nodes.get(k)?.kind;
  return {
    nodes,
    edges: [...edges],
    journeys: nodes.filter((k) => kindOf(k) === 'journey' || kindOf(k) === 'subJourney'),
    policies: nodes.filter((k) => kindOf(k) === 'policy'),
  };
}

/** Everything that would break if `key` were deleted: direct dependents, then the chain up to the journeys. */
export function dependentsOf(graph: GraphLike, key: string): { direct: GraphEdge[]; impact: Impact } {
  const direct = (graph.incoming.get(key) ?? []).filter((e) => !NOT_DEPENDENCIES.has(e.kind) && !isStructural(e.kind));
  const impact = impactOf(graph, direct.map((e) => e.from));
  return { direct, impact };
}

/** Edges from a container to what it holds: deleting the item deletes these with it. */
export function isStructural(kind: EdgeKind): boolean {
  return kind === 'hasStep' || kind === 'hasPrecondition' || kind === 'hasExchange' || kind === 'defines';
}

/** A stable identity for an issue, so the issues before and after an edit can be compared. */
export function issueId(issue: Issue): string {
  return `${issue.code}|${issue.message}|${issue.nodes.join(',')}`;
}

/** Issues that appear and disappear between two validation runs. */
export function issueDelta(before: Issue[], after: Issue[]): { added: Issue[]; resolved: Issue[] } {
  const was = new Set(before.map(issueId));
  const now = new Set(after.map(issueId));
  return { added: after.filter((i) => !was.has(issueId(i))), resolved: before.filter((i) => !now.has(issueId(i))) };
}

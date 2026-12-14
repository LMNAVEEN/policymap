import type { EdgeKind, GraphEdge, GraphNode, PolicyInfo } from '../../core/policy';
import type { Snapshot, SnapshotFile } from '../../core/snapshot';
import type { Issue, Severity } from '../../core/validate';

export type IssueCounts = Record<Severity, number>;

const empty = (): IssueCounts => ({ error: 0, warning: 0, info: 0 });

/** Lookups over a snapshot, built once on the page each time the model changes. */
export class ModelIndex {
  readonly nodes = new Map<string, GraphNode>();
  readonly out = new Map<string, GraphEdge[]>();
  readonly in = new Map<string, GraphEdge[]>();
  readonly policies = new Map<string, PolicyInfo>();
  readonly files = new Map<string, SnapshotFile>();
  readonly issues: Issue[];
  /** Issues on each node itself. */
  readonly issuesOf = new Map<string, Issue[]>();
  /** Counts that include every node below (a journey counts its steps' issues). */
  private readonly rolled = new Map<string, IssueCounts>();

  constructor(readonly snapshot: Snapshot) {
    for (const n of snapshot.nodes) this.nodes.set(n.key, n);
    for (const e of snapshot.edges) {
      push(this.out, e.from, e);
      push(this.in, e.to, e);
    }
    for (const p of snapshot.policies) this.policies.set(p.policyId, p);
    for (const f of snapshot.files) this.files.set(f.path, f);
    this.issues = snapshot.issues;
    for (const issue of this.issues) {
      for (const key of this.ownersOf(issue)) push(this.issuesOf, key, issue);
    }
    for (const [key, list] of this.issuesOf) {
      const seen = new Set<string>();
      for (let k: string | undefined = key; k && !seen.has(k); k = this.containerOf(k)) {
        seen.add(k);
        const counts = this.rolled.get(k) ?? empty();
        for (const i of list) counts[i.severity]++;
        this.rolled.set(k, counts);
      }
    }
  }

  /**
   * The existing nodes an issue belongs to. Missing targets (the second node of a
   * missing reference) are skipped; issues without nodes go to the policy of their file.
   */
  ownersOf(issue: Issue): string[] {
    const keys = issue.nodes.filter((k) => this.nodes.has(k));
    if (keys.length) return issue.code === 'missing-reference' || issue.code === 'missing-base-policy' ? [keys[0]!] : keys;
    const policyId = issue.at && this.files.get(issue.at.file)?.policyId;
    return policyId && this.nodes.has(`policy:${policyId}`) ? [`policy:${policyId}`] : [];
  }

  /** The node a view would show an issue on, if any. */
  primaryNodeOf(issue: Issue): string | undefined {
    return this.ownersOf(issue)[0];
  }

  /** Step for an exchange or precondition, journey for a step, policy for top-level items. */
  containerOf(key: string): string | undefined {
    const node = this.nodes.get(key);
    if (!node) return undefined;
    if (node.parent) return node.parent;
    if (node.kind === 'policy') return undefined;
    // A definition belongs to the policies that define it; roll up into the first (base-most).
    const policyId = node.fragments[0]?.policyId;
    return policyId ? `policy:${policyId}` : undefined;
  }

  counts(key: string, rolledUp: boolean): IssueCounts {
    if (rolledUp) return this.rolled.get(key) ?? empty();
    const counts = empty();
    for (const i of this.issuesOf.get(key) ?? []) counts[i.severity]++;
    return counts;
  }

  edgesFrom(key: string, ...kinds: EdgeKind[]): GraphEdge[] {
    return (this.out.get(key) ?? []).filter((e) => kinds.length === 0 || kinds.includes(e.kind));
  }

  edgesTo(key: string, ...kinds: EdgeKind[]): GraphEdge[] {
    return (this.in.get(key) ?? []).filter((e) => kinds.length === 0 || kinds.includes(e.kind));
  }

  /** Resolved targets of the given edge kinds, in document order, without repeats. */
  targets(key: string, ...kinds: EdgeKind[]): GraphNode[] {
    return uniqueNodes(this.edgesFrom(key, ...kinds).filter((e) => e.resolved).map((e) => this.nodes.get(e.to)!));
  }

  sources(key: string, ...kinds: EdgeKind[]): GraphNode[] {
    return uniqueNodes(this.edgesTo(key, ...kinds).map((e) => this.nodes.get(e.from)).filter((n): n is GraphNode => !!n));
  }

  stepsOf(journeyKey: string): GraphNode[] {
    return this.targets(journeyKey, 'hasStep').sort((a, b) => orderValue(a) - orderValue(b));
  }

  /** The journey (or sub journey) a step, exchange or precondition is in. */
  journeyOf(key: string): GraphNode | undefined {
    let node = this.nodes.get(key);
    while (node && node.kind !== 'journey' && node.kind !== 'subJourney') node = node.parent ? this.nodes.get(node.parent) : undefined;
    return node;
  }
}

export function orderValue(step: GraphNode): number {
  return /^\d+$/.test(step.id) ? Number(step.id) : Number.POSITIVE_INFINITY;
}

function uniqueNodes(nodes: GraphNode[]): GraphNode[] {
  const seen = new Set<string>();
  return nodes.filter((n) => !seen.has(n.key) && !!seen.add(n.key));
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

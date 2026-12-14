import type { EdgeKind, GraphEdge, GraphNode, NodeKind, PolicyGraph, SourceRange } from '../policy';

export const KIND_NAME: Record<NodeKind, string> = {
  policy: 'policy',
  journey: 'user journey',
  subJourney: 'sub journey',
  step: 'orchestration step',
  precondition: 'precondition',
  claimsExchange: 'claims exchange',
  technicalProfile: 'technical profile',
  claimsTransformation: 'claims transformation',
  claim: 'claim',
  contentDefinition: 'content definition',
  displayControl: 'display control',
};

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** `technical profile "AAD-Common"`, or `step 3 of user journey "SignUpOrSignIn"`. */
export function describe(graph: PolicyGraph, node: GraphNode): string {
  if (node.kind === 'step') {
    const journey = node.parent ? graph.nodes.get(node.parent) : undefined;
    return journey ? `step ${node.id} of ${describe(graph, journey)}` : `step ${node.id}`;
  }
  if (node.kind === 'claimsExchange' || node.kind === 'precondition') {
    const step = node.parent ? graph.nodes.get(node.parent) : undefined;
    const what = node.kind === 'claimsExchange' ? `claims exchange "${node.id}"` : `precondition "${node.label}"`;
    return step ? `${what} in ${describe(graph, step)}` : what;
  }
  return `${KIND_NAME[node.kind]} "${node.id}"`;
}

export function outgoing(graph: PolicyGraph, key: string, ...kinds: EdgeKind[]): GraphEdge[] {
  return (graph.outgoing.get(key) ?? []).filter((e) => kinds.length === 0 || kinds.includes(e.kind));
}

export function targets(graph: PolicyGraph, key: string, ...kinds: EdgeKind[]): GraphNode[] {
  return outgoing(graph, key, ...kinds).flatMap((e) => (e.resolved ? [graph.nodes.get(e.to)!] : []));
}

export function lastFragment(node: GraphNode): SourceRange {
  return node.fragments[node.fragments.length - 1]!;
}

/** Steps of a journey or sub journey, sorted by numeric Order (non-numeric last). */
export function stepsOf(graph: PolicyGraph, journeyKey: string): GraphNode[] {
  return targets(graph, journeyKey, 'hasStep').sort((a, b) => orderOf(a) - orderOf(b));
}

export function orderOf(step: GraphNode): number {
  return /^\d+$/.test(step.id) ? Number(step.id) : Number.POSITIVE_INFINITY;
}

export const quoteList = (items: string[]) => items.map((i) => `"${i}"`).join(', ');

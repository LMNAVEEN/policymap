import type { LineIndex, Span, XmlDocument } from '../xml';
import type { ExtractedPolicy, RawDef } from './extract';
import type { EdgeKind, GraphEdge, GraphNode, NodeKind, PolicyGraph, PolicyInfo, SourceRange } from './types';

export interface GraphInputFile {
  path: string;
  doc: XmlDocument;
  lines: LineIndex;
  policy: ExtractedPolicy;
}

/** Kinds whose Id is shared across the inheritance chain and merged when redefined. */
const SHARED_KINDS = new Set<NodeKind>([
  'journey',
  'subJourney',
  'technicalProfile',
  'claimsTransformation',
  'claim',
  'contentDefinition',
  'displayControl',
]);

const STRUCTURE: Partial<Record<NodeKind, EdgeKind>> = {
  step: 'hasStep',
  precondition: 'hasPrecondition',
  claimsExchange: 'hasExchange',
};

/**
 * Builds one dependency graph from all policy files, with inheritance resolved:
 * an item redefined in a derived policy becomes one node with several fragments,
 * and each reference resolves only within the referring policy's base chain.
 */
export function buildGraph(inputFiles: GraphInputFile[]): PolicyGraph {
  const policies = resolvePolicies(inputFiles);
  const policyByLowerId = new Map([...policies.values()].map((p) => [p.policyId.toLowerCase(), p]));
  const depth = (policyId: string) => policies.get(policyId)?.chain.length ?? 0;
  const chainOf = (policyId: string) => policies.get(policyId)?.chain ?? [policyId];

  // Base policies first, so fragments run from base to derived and derived values win.
  const files = inputFiles
    .map((f, index) => ({ ...f, index }))
    .sort((a, b) => depth(a.policy.policyId) - depth(b.policy.policyId) || a.index - b.index);

  const keys = new Map<string, string>(); // `${file}:${def}` -> node key
  const defKey = (fileIndex: number, defIndex: number) => keys.get(`${fileIndex}:${defIndex}`)!;
  const sharedLookup = assignSharedKeys(files, keys, chainOf);

  const resolveShared = (kind: NodeKind, id: string, fromPolicy: string): string | undefined => {
    const components = sharedLookup.get(`${kind}:${id.toLowerCase()}`);
    if (!components) return undefined;
    for (const policyId of chainOf(fromPolicy)) {
      const hit = components.find((c) => c.policies.has(policyId));
      if (hit) return hit.key;
    }
    return undefined;
  };

  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const structural = new Set<string>();
  const addStructural = (from: string, to: string, kind: EdgeKind, policyId: string) => {
    const id = `${from}|${to}|${kind}`;
    if (structural.has(id)) return;
    structural.add(id);
    edges.push({ from, to, kind, resolved: true, policyId });
  };

  const preconditionCount = new Map<string, number>();
  for (const f of files) {
    const policyId = f.policy.policyId;
    const range = (span: Span): SourceRange => ({
      file: f.path,
      start: span.start,
      end: span.end,
      startLine: f.lines.line(span.start),
      endLine: f.lines.line(Math.max(span.start, span.end - 1)),
    });

    f.policy.defs.forEach((def, i) => {
      let key: string;
      if (def.kind === 'policy') key = `policy:${def.id}`;
      else if (SHARED_KINDS.has(def.kind)) key = defKey(f.index, i);
      else {
        const parentKey = defKey(f.index, def.parent!);
        if (def.kind === 'step') key = `step:${parentKey}#${def.id}`;
        else if (def.kind === 'claimsExchange') key = `claimsExchange:${journeyKeyOf(f, def, defKey)}/${def.id.toLowerCase()}`;
        else {
          const n = (preconditionCount.get(parentKey) ?? 0) + 1;
          preconditionCount.set(parentKey, n);
          key = `precondition:${parentKey}#${n}`;
        }
      }
      keys.set(`${f.index}:${i}`, key);

      let node = nodes.get(key);
      if (!node) {
        node = { key, kind: def.kind, id: def.id, label: '', fragments: [], props: {} };
        if (def.parent !== undefined) node.parent = defKey(f.index, def.parent);
        nodes.set(key, node);
      }
      node.fragments.push({ ...range(def.el), policyId, writtenId: def.id });
      Object.assign(node.props, def.props);
      if (def.label) node.label = def.label;

      if (def.parent !== undefined) addStructural(node.parent!, key, STRUCTURE[def.kind]!, policyId);
      else if (def.kind !== 'policy') addStructural(`policy:${policyId}`, key, 'defines', policyId);
    });

    for (const ref of f.policy.refs) {
      let to: string | undefined;
      let fallback: string;
      if (ref.targetKind === 'policy') {
        const target = policyByLowerId.get(ref.targetId.toLowerCase());
        fallback = `policy:${ref.targetId}`;
        to = target && `policy:${target.policyId}`;
      } else if (ref.targetKind === 'claimsExchange') {
        const journeyKey = ref.journey === undefined ? '?' : defKey(f.index, ref.journey);
        fallback = `claimsExchange:${journeyKey}/${ref.targetId.toLowerCase()}`;
        to = fallback; // checked once every node exists
      } else {
        fallback = `${ref.targetKind}:${ref.targetId}`;
        to = resolveShared(ref.targetKind, ref.targetId, policyId);
      }
      edges.push({
        from: defKey(f.index, ref.from),
        to: to ?? fallback,
        kind: ref.kind,
        resolved: to !== undefined,
        policyId,
        targetId: ref.targetId,
        ...(ref.defaultValue !== undefined && { defaultValue: ref.defaultValue }),
        at: range(ref.at),
      });
    }
  }

  for (const node of nodes.values()) if (!node.label) node.label = node.id;
  for (const edge of edges) if (edge.kind === 'selectsExchange' || edge.kind === 'validatesExchange') edge.resolved = nodes.has(edge.to);

  const outgoing = new Map<string, GraphEdge[]>();
  const incoming = new Map<string, GraphEdge[]>();
  for (const edge of edges) {
    push(outgoing, edge.from, edge);
    push(incoming, edge.to, edge);
  }
  return { nodes, edges, outgoing, incoming, policies };
}

function journeyKeyOf(
  f: GraphInputFile & { index: number },
  def: RawDef,
  defKey: (fileIndex: number, defIndex: number) => string,
): string {
  // An exchange's parent is a step, whose parent is the journey.
  const step = f.policy.defs[def.parent!]!;
  return defKey(f.index, step.parent!);
}

function resolvePolicies(files: GraphInputFile[]): Map<string, PolicyInfo> {
  const policies = new Map<string, PolicyInfo>();
  for (const f of files) {
    const { policyId, basePolicyId } = f.policy;
    if (!policies.has(policyId)) policies.set(policyId, { policyId, file: f.path, basePolicyId, chain: [], chainBroken: false });
  }
  const byLowerId = new Map([...policies.values()].map((p) => [p.policyId.toLowerCase(), p]));
  for (const info of policies.values()) {
    const seen = new Set<string>();
    let current: PolicyInfo | undefined = info;
    while (current && !seen.has(current.policyId)) {
      seen.add(current.policyId);
      info.chain.push(current.policyId);
      if (!current.basePolicyId) break;
      const next = byLowerId.get(current.basePolicyId.toLowerCase());
      if (!next || seen.has(next.policyId)) info.chainBroken = true;
      current = next;
    }
  }
  return policies;
}

interface Component {
  key: string;
  policies: Set<string>;
}

/**
 * Gives every shared-kind def its node key. Defs with the same kind and Id (ignoring case) are one node
 * when their policies are related by inheritance. Unrelated policies (two relying party
 * files that both define `PolicyProfile`) get separate nodes, suffixed with `@policyId`.
 */
function assignSharedKeys(
  files: Array<GraphInputFile & { index: number }>,
  keys: Map<string, string>,
  chainOf: (policyId: string) => string[],
): Map<string, Component[]> {
  const groups = new Map<string, Array<{ slot: string; policyId: string; id: string }>>();
  for (const f of files) {
    f.policy.defs.forEach((def, i) => {
      if (!SHARED_KINDS.has(def.kind)) return;
      push(groups, `${def.kind}:${def.id.toLowerCase()}`, { slot: `${f.index}:${i}`, policyId: f.policy.policyId, id: def.id });
    });
  }

  const lookup = new Map<string, Component[]>();
  for (const [groupKey, members] of groups) {
    const parent = members.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const a = members[i]!.policyId;
        const b = members[j]!.policyId;
        if (chainOf(a).includes(b) || chainOf(b).includes(a)) parent[find(i)] = find(j);
      }
    }
    const byRoot = new Map<number, number[]>();
    members.forEach((_, i) => push(byRoot, find(i), i));
    const components: Component[] = [];
    for (const indexes of byRoot.values()) {
      const policySet = new Set(indexes.map((i) => members[i]!.policyId));
      // Members are in base-first order, so the first one is the root-most definition.
      const first = members[indexes[0]!]!;
      const base = `${groupKey.slice(0, groupKey.indexOf(':'))}:${first.id}`;
      const key = byRoot.size === 1 ? base : `${base}@${first.policyId}`;
      for (const i of indexes) keys.set(members[i]!.slot, key);
      components.push({ key, policies: policySet });
    }
    lookup.set(groupKey, components);
  }
  return lookup;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

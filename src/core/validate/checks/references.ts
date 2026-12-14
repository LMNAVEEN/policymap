import type { Fragment, GraphNode, PolicyGraph } from '../../policy';
import type { Issue } from '../types';
import { KIND_NAME, capitalize, describe } from '../util';

/** References whose target does not exist in the referring policy's base chain. */
export function checkReferences(graph: PolicyGraph): Issue[] {
  // Every definition by kind and lower-case Id, to say where a missing target lives instead.
  const anywhere = new Map<string, GraphNode[]>();
  for (const node of graph.nodes.values()) {
    const k = `${node.kind}:${node.id.toLowerCase()}`;
    anywhere.set(k, [...(anywhere.get(k) ?? []), node]);
  }

  const issues: Issue[] = [];
  for (const edge of graph.edges) {
    if (edge.resolved || !edge.at) continue;
    if (edge.kind === 'basePolicy') {
      issues.push({
        code: 'missing-base-policy',
        severity: 'error',
        message: `Base policy "${edge.targetId}" is not loaded. Add its file, or correct the PolicyId.`,
        at: edge.at,
        nodes: [edge.from, edge.to],
      });
      continue;
    }
    if (edge.kind === 'selectsExchange' || edge.kind === 'validatesExchange') continue; // checked with journeys

    const targetKind = graph.nodes.get(edge.to)?.kind ?? (edge.to.slice(0, edge.to.indexOf(':')) as GraphNode['kind']);
    const from = graph.nodes.get(edge.from);
    let message = `${capitalize(KIND_NAME[targetKind])} "${edge.targetId}" is not defined in policy ${edge.policyId} or its base policies.`;
    const elsewhere = (anywhere.get(`${targetKind}:${edge.targetId!.toLowerCase()}`) ?? []).flatMap((n) => n.fragments.map((f) => f.policyId));
    if (elsewhere.length) {
      message += ` It is defined in ${[...new Set(elsewhere)].join(', ')}, which ${edge.policyId} does not inherit from.`;
    }
    if (from) message += ` Used by ${describe(graph, from)}.`;
    issues.push({ code: 'missing-reference', severity: 'error', message, at: edge.at, nodes: [edge.from, edge.to] });
  }

  for (const info of graph.policies.values()) {
    const edge = (graph.outgoing.get(`policy:${info.policyId}`) ?? []).find((e) => e.kind === 'basePolicy');
    if (!info.chainBroken || !edge?.resolved) continue;
    // The chain stopped because the last policy's base was already in it. Report only from inside the loop.
    const last = graph.policies.get(info.chain[info.chain.length - 1]!)!;
    const repeated = [...graph.policies.values()].find((p) => p.policyId.toLowerCase() === last.basePolicyId?.toLowerCase());
    if (repeated?.policyId === info.policyId) {
      issues.push({
        code: 'base-policy-loop',
        severity: 'error',
        message: `The base policy chain loops back to itself: ${[...info.chain, info.policyId].join(' → ')}.`,
        at: edge.at,
        nodes: info.chain.map((p) => `policy:${p}`),
      });
    }
  }
  return issues;
}

/** The same Id defined twice in one policy. */
export function checkDuplicates(graph: PolicyGraph): Issue[] {
  const issues: Issue[] = [];
  for (const node of graph.nodes.values()) {
    if (node.kind === 'precondition' || node.fragments.length < 2) continue;
    const byPolicy = new Map<string, Fragment[]>();
    for (const f of node.fragments) byPolicy.set(f.policyId, [...(byPolicy.get(f.policyId) ?? []), f]);
    for (const [policyId, fragments] of byPolicy) {
      if (fragments.length < 2) continue;
      const [first, ...rest] = fragments as [Fragment, ...Fragment[]];
      for (const f of rest) {
        if (f.writtenId !== first.writtenId) continue; // differs only by case: reported by checkCase
        issues.push({ code: 'duplicate-id', severity: 'error', message: duplicateMessage(graph, node, policyId), at: f, nodes: [node.key], related: [first] });
      }
    }
  }
  return issues;
}

function duplicateMessage(graph: PolicyGraph, node: GraphNode, policyId: string): string {
  const parent = node.parent ? graph.nodes.get(node.parent) : undefined;
  switch (node.kind) {
    case 'policy':
      return `PolicyId "${node.id}" is used by more than one file.`;
    case 'step':
      return `Order ${node.id} is used by two steps of ${parent ? describe(graph, parent) : 'this journey'}.`;
    case 'claimsExchange': {
      const journey = parent?.parent ? graph.nodes.get(parent.parent) : undefined;
      return `Claims exchange Id "${node.id}" is used twice in ${journey ? describe(graph, journey) : 'this journey'}.`;
    }
    default:
      return `${capitalize(describe(graph, node))} is defined twice in policy ${policyId}.`;
  }
}

/** Ids that match only when letter case is ignored. B2C ignores case, but it hides typos and confuses tools. */
export function checkCase(graph: PolicyGraph): Issue[] {
  const issues: Issue[] = [];
  for (const edge of graph.edges) {
    if (!edge.resolved || !edge.at || edge.targetId === undefined) continue;
    const target = graph.nodes.get(edge.to)!;
    if (target.fragments.some((f) => f.writtenId === edge.targetId)) continue;
    issues.push({
      code: 'case-mismatch',
      severity: 'warning',
      message: `"${edge.targetId}" refers to ${KIND_NAME[target.kind]} "${target.id}", which is written with different letter case.`,
      at: edge.at,
      nodes: [edge.from, target.key],
      related: [target.fragments[0]!],
    });
  }
  for (const node of graph.nodes.values()) {
    const first = node.fragments[0]!;
    for (const f of node.fragments.slice(1)) {
      if (f.writtenId === first.writtenId || f.writtenId.toLowerCase() !== first.writtenId.toLowerCase()) continue;
      issues.push({
        code: 'case-mismatch',
        severity: 'warning',
        message: `${capitalize(KIND_NAME[node.kind])} "${f.writtenId}" is also written "${first.writtenId}" in ${first.policyId}. Pick one spelling.`,
        at: f,
        nodes: [node.key],
        related: [first],
      });
    }
  }
  const policies = [...graph.policies.values()];
  for (let i = 0; i < policies.length; i++) {
    for (let j = i + 1; j < policies.length; j++) {
      const a = policies[i]!;
      const b = policies[j]!;
      if (a.policyId.toLowerCase() !== b.policyId.toLowerCase()) continue;
      const node = graph.nodes.get(`policy:${b.policyId}`)!;
      issues.push({
        code: 'case-mismatch',
        severity: 'warning',
        message: `PolicyId "${b.policyId}" differs from "${a.policyId}" only by letter case. B2C will treat them as the same policy.`,
        at: node.fragments[0]!,
        nodes: [node.key, `policy:${a.policyId}`],
      });
    }
  }
  return issues;
}

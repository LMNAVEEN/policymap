import type { EdgeKind, NodeKind, PolicyGraph } from '../../policy';
import type { Issue } from '../types';
import { capitalize, describe } from '../util';

const CHECKED = new Set<NodeKind>([
  'journey',
  'subJourney',
  'technicalProfile',
  'claimsTransformation',
  'claim',
  'contentDefinition',
  'displayControl',
]);

const STRUCTURAL = new Set<EdgeKind>(['defines', 'hasStep', 'hasPrecondition', 'hasExchange']);

/**
 * B2C uses some definitions without any reference in the XML. They must not be
 * reported as unused, or a user might delete them.
 */
const USED_IMPLICITLY = new Set([
  'contentDefinition:api.error', // B2C's error page
  'technicalProfile:tpengine_c3bd4fe2-1775-4013-b91d-35f16d377d13', // the trust framework engine's own profile
]);

/** Definitions nothing refers to. Information only: base policies are meant to offer more than one journey uses. */
export function checkUnused(graph: PolicyGraph): Issue[] {
  const issues: Issue[] = [];
  for (const node of graph.nodes.values()) {
    if (!CHECKED.has(node.kind) || USED_IMPLICITLY.has(`${node.kind}:${node.id.toLowerCase()}`)) continue;
    const used = (graph.incoming.get(node.key) ?? []).some((e) => !STRUCTURAL.has(e.kind) && e.from !== node.key);
    if (used) continue;
    issues.push({
      code: 'unused',
      severity: 'info',
      message:
        node.kind === 'journey'
          ? `${capitalize(describe(graph, node))} is not the default journey or an endpoint of any loaded relying party policy.`
          : `${capitalize(describe(graph, node))} is defined but nothing uses it.`,
      at: node.fragments[0]!,
      nodes: [node.key],
    });
  }
  return issues;
}

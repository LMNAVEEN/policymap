import type { PolicyGraph } from '../../policy';
import type { Issue } from '../types';
import { capitalize, describe, lastFragment, orderOf, stepsOf } from '../util';

/** Step Order values must be whole numbers running 1, 2, 3 ... without gaps. */
export function checkStepOrder(graph: PolicyGraph): Issue[] {
  const issues: Issue[] = [];
  for (const journey of graph.nodes.values()) {
    if (journey.kind !== 'journey' && journey.kind !== 'subJourney') continue;
    const steps = stepsOf(graph, journey.key);
    const where = describe(graph, journey);
    let previous = 0;
    for (const step of steps) {
      const order = orderOf(step);
      if (!Number.isFinite(order)) {
        issues.push({
          code: 'step-order',
          severity: 'error',
          message: step.id.startsWith('?')
            ? `A step in ${where} has no Order attribute.`
            : `Step Order "${step.id}" in ${where} is not a whole number.`,
          at: lastFragment(step),
          nodes: [step.key, journey.key],
        });
        continue;
      }
      if (order > previous + 1) {
        const missing = order - previous === 2 ? `step ${previous + 1} is missing` : `steps ${previous + 1} to ${order - 1} are missing`;
        issues.push({
          code: 'step-order',
          severity: 'error',
          message:
            previous === 0
              ? `${capitalize(where)} starts at step ${order}; it must start at 1.`
              : `${capitalize(where)} jumps from step ${previous} to step ${order}: ${missing}.`,
          at: lastFragment(step),
          nodes: [step.key, journey.key],
        });
      }
      previous = order;
    }
  }
  return issues;
}

/**
 * A ClaimsProviderSelection names a ClaimsExchange by Id. That exchange must exist in the
 * same journey, in a later step, which runs the provider the user picked.
 */
export function checkExchangeTargets(graph: PolicyGraph): Issue[] {
  const issues: Issue[] = [];
  for (const edge of graph.edges) {
    if ((edge.kind !== 'selectsExchange' && edge.kind !== 'validatesExchange') || !edge.at) continue;
    const step = graph.nodes.get(edge.from)!;
    const journey = graph.nodes.get(step.parent!)!;
    const attribute = edge.kind === 'selectsExchange' ? 'TargetClaimsExchangeId' : 'ValidationClaimsExchangeId';
    if (!edge.resolved) {
      issues.push({
        code: 'broken-exchange-target',
        severity: 'error',
        message: `${capitalize(describe(graph, step))} has ${attribute} "${edge.targetId}", but no step of ${describe(graph, journey)} has a claims exchange with that Id.`,
        at: edge.at,
        nodes: [step.key, edge.to, journey.key],
      });
      continue;
    }
    const target = graph.nodes.get(edge.to)!;
    const targetStep = graph.nodes.get(target.parent!)!;
    if (edge.kind === 'selectsExchange' && orderOf(targetStep) <= orderOf(step)) {
      issues.push({
        code: 'broken-exchange-target',
        severity: 'error',
        message: `${capitalize(describe(graph, step))} offers claims exchange "${target.id}", but that exchange is in step ${targetStep.id}, which does not come after it. The chosen provider would never run.`,
        at: edge.at,
        nodes: [step.key, target.key, journey.key],
        related: [lastFragment(target)],
      });
    }
  }
  return issues;
}

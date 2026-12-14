import type { GraphNode, NodeKind } from '../../core/policy';

export const KIND_LABEL: Record<NodeKind, string> = {
  policy: 'Policy',
  journey: 'User journey',
  subJourney: 'Sub journey',
  step: 'Step',
  precondition: 'Precondition',
  claimsExchange: 'Claims exchange',
  technicalProfile: 'Technical profile',
  claimsTransformation: 'Claims transformation',
  claim: 'Claim',
  contentDefinition: 'Content definition',
  displayControl: 'Display control',
};

/** `Skip if objectId exists`, `Skip if identityProvider = facebook.com`, ... */
export function preconditionText(p: GraphNode): string {
  const values = (p.props.Values ?? '').split(', ').filter(Boolean);
  const [claim = '?', value] = values;
  const when = p.props.ExecuteActionsIf !== 'false';
  const action = p.props.Action === 'SkipThisOrchestrationStep' || !p.props.Action ? 'Skip' : p.props.Action;
  if (p.props.Type === 'ClaimsExist') return `${action} if ${claim} ${when ? 'exists' : 'does not exist'}`;
  if (p.props.Type === 'ClaimEquals') return `${action} if ${claim} ${when ? '=' : '≠'} ${value ?? '?'}`;
  return `${action} if ${p.label}`;
}

/** A short human name for any node. */
export function nodeTitle(n: GraphNode): string {
  if (n.kind === 'step') return `Step ${n.id}`;
  if (n.kind === 'precondition') return preconditionText(n);
  return n.id;
}

export function protocolText(n: GraphNode): string | undefined {
  const handler = n.props.Handler?.split(',')[0]?.split('.').pop();
  const name = n.props.Name;
  if (handler && name === 'Proprietary') return handler.replace(/Provider$/, '');
  return name;
}

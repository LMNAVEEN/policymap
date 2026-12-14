import type { NodeKind } from '../policy/types';

/** Ids are written in the Id attribute, except a policy's, which is PolicyId. Kinds without one cannot be renamed. */
export const ID_ATTRIBUTE: Partial<Record<NodeKind, string>> = {
  policy: 'PolicyId',
  journey: 'Id',
  subJourney: 'Id',
  claimsExchange: 'Id',
  technicalProfile: 'Id',
  claimsTransformation: 'Id',
  claim: 'Id',
  contentDefinition: 'Id',
  displayControl: 'Id',
};

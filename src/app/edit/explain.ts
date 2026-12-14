import type { IssueCode } from '../../core/validate';

/**
 * Why an issue matters, in plain words. Written by hand for each kind of check:
 * the code detects the problem, this text only explains it.
 */
export const WHY: Record<IssueCode, string> = {
  'missing-reference':
    'B2C looks up every reference by its Id when the policy is uploaded. An Id that matches nothing in this policy or its base policies makes the upload fail.',
  'broken-exchange-target':
    'A selection step offers buttons that each lead to a claims exchange in a later step of the same journey. If the exchange is not there, the button leads nowhere and the upload fails.',
  'step-order':
    'Steps run in the order of their Order numbers, which must be 1, 2, 3 … without gaps. B2C rejects a journey whose numbers skip or repeat.',
  'duplicate-id':
    'Two items of the same kind with the same Id in one policy are ambiguous; B2C rejects the policy.',
  'missing-base-policy':
    'This policy extends a base policy that is not loaded. Load the base file, or fix the PolicyId in BasePolicy.',
  'base-policy-loop':
    'Policies extend each other in a circle, so neither can be resolved.',
  'claim-not-set':
    'A step reads a claim that no earlier step sets. At run time it will be empty, which may be fine if it is optional.',
  'case-mismatch':
    'B2C ignores letter case when it matches Ids, so this works, but two spellings of one Id are easy to confuse.',
  unused: 'Nothing refers to this item. It is harmless, but may be left over from an earlier change.',
  schema: 'The XML does not follow the B2C schema: an element or attribute is misspelled, missing, or in the wrong place.',
  'xml-malformed': 'The file is not well-formed XML, so nothing after the error can be read reliably.',
  'not-a-policy': 'The file is XML but not a TrustFrameworkPolicy.',
  'unreadable-file': 'The file could not be read as text.',
};

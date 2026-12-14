/** References that can be added to a technical profile or claims transformation. */
export type ReferenceRelation =
  | 'inputClaim'
  | 'outputClaim'
  | 'persistedClaim'
  | 'displayClaim'
  | 'inputTransformation'
  | 'outputTransformation'
  | 'validationProfile'
  | 'includes'
  | 'sessionProfile';

export interface ReferenceShape {
  /** Container below the profile, or none for a direct child. */
  container?: string;
  element: string;
  attribute: string;
  targetKind: 'claim' | 'claimsTransformation' | 'technicalProfile';
}

export const REFERENCE_SHAPE: Record<ReferenceRelation, ReferenceShape> = {
  inputClaim: { container: 'InputClaims', element: 'InputClaim', attribute: 'ClaimTypeReferenceId', targetKind: 'claim' },
  outputClaim: { container: 'OutputClaims', element: 'OutputClaim', attribute: 'ClaimTypeReferenceId', targetKind: 'claim' },
  persistedClaim: { container: 'PersistedClaims', element: 'PersistedClaim', attribute: 'ClaimTypeReferenceId', targetKind: 'claim' },
  displayClaim: { container: 'DisplayClaims', element: 'DisplayClaim', attribute: 'ClaimTypeReferenceId', targetKind: 'claim' },
  inputTransformation: { container: 'InputClaimsTransformations', element: 'InputClaimsTransformation', attribute: 'ReferenceId', targetKind: 'claimsTransformation' },
  outputTransformation: { container: 'OutputClaimsTransformations', element: 'OutputClaimsTransformation', attribute: 'ReferenceId', targetKind: 'claimsTransformation' },
  validationProfile: { container: 'ValidationTechnicalProfiles', element: 'ValidationTechnicalProfile', attribute: 'ReferenceId', targetKind: 'technicalProfile' },
  includes: { element: 'IncludeTechnicalProfile', attribute: 'ReferenceId', targetKind: 'technicalProfile' },
  sessionProfile: { element: 'UseTechnicalProfileForSessionManagement', attribute: 'ReferenceId', targetKind: 'technicalProfile' },
};

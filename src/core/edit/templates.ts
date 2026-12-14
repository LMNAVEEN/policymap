import { escapeAttribute, escapeText } from './text';
import type { ReferenceShape } from './shapes';

export { REFERENCE_SHAPE } from './shapes';
export type { ReferenceRelation, ReferenceShape } from './shapes';

/** Kinds that can be added at the top of a policy file. */
export type AddableKind = 'claim' | 'technicalProfile' | 'claimsTransformation' | 'contentDefinition' | 'journey' | 'subJourney';

export interface Placement {
  /** Containers below the policy root, created when missing. */
  path: string[];
  /** The element name inserted into the last container. */
  child: string;
}

export const PLACEMENT: Record<AddableKind, Placement> = {
  claim: { path: ['BuildingBlocks', 'ClaimsSchema'], child: 'ClaimType' },
  claimsTransformation: { path: ['BuildingBlocks', 'ClaimsTransformations'], child: 'ClaimsTransformation' },
  contentDefinition: { path: ['BuildingBlocks', 'ContentDefinitions'], child: 'ContentDefinition' },
  technicalProfile: { path: ['ClaimsProviders'], child: 'ClaimsProvider' },
  journey: { path: ['UserJourneys'], child: 'UserJourney' },
  subJourney: { path: ['SubJourneys'], child: 'SubJourney' },
};

const a = (v: string) => escapeAttribute(v, '"');
const t = escapeText;

/**
 * Small, schema-valid starting points. Indented with two spaces; insertion converts
 * that to the file's own indentation.
 */
export function template(kind: AddableKind, id: string): string {
  switch (kind) {
    case 'claim':
      return [`<ClaimType Id="${a(id)}">`, `  <DisplayName>${t(id)}</DisplayName>`, '  <DataType>string</DataType>', '</ClaimType>'].join('\n');
    case 'claimsTransformation':
      return [
        `<ClaimsTransformation Id="${a(id)}" TransformationMethod="CopyClaim">`,
        '  <InputClaims>',
        '    <InputClaim ClaimTypeReferenceId="objectId" TransformationClaimType="inputClaim" />',
        '  </InputClaims>',
        '  <OutputClaims>',
        '    <OutputClaim ClaimTypeReferenceId="objectId" TransformationClaimType="outputClaim" />',
        '  </OutputClaims>',
        '</ClaimsTransformation>',
      ].join('\n');
    case 'contentDefinition':
      return [
        `<ContentDefinition Id="${a(id)}">`,
        '  <LoadUri>~/tenant/templates/AzureBlue/selfAsserted.cshtml</LoadUri>',
        '  <RecoveryUri>~/common/default_page_error.html</RecoveryUri>',
        '  <DataUri>urn:com:microsoft:aad:b2c:elements:contract:selfasserted:2.1.7</DataUri>',
        '</ContentDefinition>',
      ].join('\n');
    case 'technicalProfile':
      return [
        '<ClaimsProvider>',
        `  <DisplayName>${t(id)}</DisplayName>`,
        '  <TechnicalProfiles>',
        `    <TechnicalProfile Id="${a(id)}">`,
        `      <DisplayName>${t(id)}</DisplayName>`,
        '      <Protocol Name="Proprietary" Handler="Web.TPEngine.Providers.ClaimsTransformationProtocolProvider, Web.TPEngine, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null" />',
        '      <OutputClaims>',
        '        <OutputClaim ClaimTypeReferenceId="objectId" />',
        '      </OutputClaims>',
        '    </TechnicalProfile>',
        '  </TechnicalProfiles>',
        '</ClaimsProvider>',
      ].join('\n');
    case 'journey':
      return [
        `<UserJourney Id="${a(id)}">`,
        '  <OrchestrationSteps>',
        '    <OrchestrationStep Order="1" Type="SendClaims" CpimIssuerTechnicalProfileReferenceId="JwtIssuer" />',
        '  </OrchestrationSteps>',
        '</UserJourney>',
      ].join('\n');
    case 'subJourney':
      return [
        `<SubJourney Id="${a(id)}" Type="Call">`,
        '  <OrchestrationSteps>',
        '    <OrchestrationStep Order="1" Type="ClaimsExchange">',
        '      <ClaimsExchanges>',
        `        <ClaimsExchange Id="${a(id)}Exchange" TechnicalProfileReferenceId="SelfAsserted-Social" />`,
        '      </ClaimsExchanges>',
        '    </OrchestrationStep>',
        '  </OrchestrationSteps>',
        '</SubJourney>',
      ].join('\n');
  }
}

export function stepTemplate(order: number, exchangeId: string, technicalProfile: string): string {
  return [
    `<OrchestrationStep Order="${order}" Type="ClaimsExchange">`,
    '  <ClaimsExchanges>',
    `    <ClaimsExchange Id="${a(exchangeId)}" TechnicalProfileReferenceId="${a(technicalProfile)}" />`,
    '  </ClaimsExchanges>',
    '</OrchestrationStep>',
  ].join('\n');
}

export function preconditionTemplate(claim: string, exists: boolean): string {
  return [
    `<Precondition Type="ClaimsExist" ExecuteActionsIf="${exists}">`,
    `  <Value>${t(claim)}</Value>`,
    '  <Action>SkipThisOrchestrationStep</Action>',
    '</Precondition>',
  ].join('\n');
}

export function exchangeTemplate(id: string, technicalProfile: string): string {
  return `<ClaimsExchange Id="${a(id)}" TechnicalProfileReferenceId="${a(technicalProfile)}" />`;
}

export function referenceTemplate(shape: ReferenceShape, id: string, inTransformation: boolean): string {
  const extra = inTransformation && shape.targetKind === 'claim' ? ` TransformationClaimType="${shape.element === 'InputClaim' ? 'inputClaim' : 'outputClaim'}"` : '';
  return `<${shape.element} ${shape.attribute}="${a(id)}"${extra} />`;
}

/** Converts a two-space indented snippet to the file's indent unit. */
export function reindent(snippet: string, unit: string): string {
  if (unit === '  ') return snippet;
  return snippet.replace(/^((?: {2})+)/gm, (spaces) => unit.repeat(spaces.length / 2));
}

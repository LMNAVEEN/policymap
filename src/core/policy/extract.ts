import { attr, attrValue, child, children, descendants, textOf } from '../xml';
import type { Span, XmlDocument, XmlElement } from '../xml';
import type { EdgeKind, NodeKind } from './types';

/** An item defined in one file, before inheritance is resolved. */
export interface RawDef {
  kind: NodeKind;
  id: string;
  el: XmlElement;
  label: string;
  props: Record<string, string>;
  /** Index of the structural parent def in the same file (journey for a step, step for an exchange). */
  parent?: number;
}

/** A reference written in one file, before it is resolved to a node. */
export interface RawRef {
  from: number;
  kind: EdgeKind;
  targetKind: NodeKind;
  targetId: string;
  /** Claims exchanges are looked up inside the journey of the step that refers to them. */
  journey?: number;
  /** A claim reference's `DefaultValue`, if it has one. */
  defaultValue?: string;
  at: Span;
}

export interface ExtractedPolicy {
  policyId: string;
  basePolicyId?: string;
  defs: RawDef[];
  refs: RawRef[];
}

interface Rule {
  attr: string;
  kind: EdgeKind;
  target: NodeKind;
}

/** Attribute references, by element name. */
const RULES: Record<string, Rule[]> = {
  InputClaim: [{ attr: 'ClaimTypeReferenceId', kind: 'inputClaim', target: 'claim' }],
  OutputClaim: [{ attr: 'ClaimTypeReferenceId', kind: 'outputClaim', target: 'claim' }],
  PersistedClaim: [{ attr: 'ClaimTypeReferenceId', kind: 'persistedClaim', target: 'claim' }],
  DisplayClaim: [
    { attr: 'ClaimTypeReferenceId', kind: 'displayClaim', target: 'claim' },
    { attr: 'DisplayControlReferenceId', kind: 'displayControl', target: 'displayControl' },
  ],
  InputClaimsTransformation: [{ attr: 'ReferenceId', kind: 'inputTransformation', target: 'claimsTransformation' }],
  OutputClaimsTransformation: [{ attr: 'ReferenceId', kind: 'outputTransformation', target: 'claimsTransformation' }],
  ValidationTechnicalProfile: [{ attr: 'ReferenceId', kind: 'validationProfile', target: 'technicalProfile' }],
  ValidationClaimsExchangeTechnicalProfile: [
    { attr: 'TechnicalProfileReferenceId', kind: 'validationProfile', target: 'technicalProfile' },
  ],
  UseTechnicalProfileForSessionManagement: [{ attr: 'ReferenceId', kind: 'sessionProfile', target: 'technicalProfile' }],
  IncludeTechnicalProfile: [{ attr: 'ReferenceId', kind: 'includes', target: 'technicalProfile' }],
  ClaimsExchange: [{ attr: 'TechnicalProfileReferenceId', kind: 'invokesProfile', target: 'technicalProfile' }],
  OrchestrationStep: [
    { attr: 'CpimIssuerTechnicalProfileReferenceId', kind: 'issuer', target: 'technicalProfile' },
    { attr: 'ContentDefinitionReferenceId', kind: 'contentDefinition', target: 'contentDefinition' },
  ],
  UserJourney: [{ attr: 'DefaultCpimIssuerTechnicalProfileReferenceId', kind: 'issuer', target: 'technicalProfile' }],
  Candidate: [{ attr: 'SubJourneyReferenceId', kind: 'subJourney', target: 'subJourney' }],
  ClaimsProviderSelection: [
    { attr: 'TargetClaimsExchangeId', kind: 'selectsExchange', target: 'claimsExchange' },
    { attr: 'ValidationClaimsExchangeId', kind: 'validatesExchange', target: 'claimsExchange' },
  ],
  DefaultUserJourney: [{ attr: 'ReferenceId', kind: 'defaultJourney', target: 'journey' }],
  Endpoint: [{ attr: 'UserJourneyReferenceId', kind: 'endpointJourney', target: 'journey' }],
};

/** Span of an element's text with surrounding whitespace left out. */
function trimmedTextSpan(source: string, el: XmlElement): Span {
  let start = el.openEnd;
  let end = el.closeStart;
  while (start < end && /\s/.test(source[start]!)) start++;
  while (end > start && /\s/.test(source[end - 1]!)) end--;
  return { start, end };
}

export function extractPolicy(doc: XmlDocument): ExtractedPolicy | null {
  const root = doc.root;
  if (!root || root.name !== 'TrustFrameworkPolicy') return null;
  const src = doc.source;
  const defs: RawDef[] = [];
  const refs: RawRef[] = [];
  const defElements = new Set<XmlElement>();

  const policyId = attrValue(root, 'PolicyId') ?? '';
  const add = (def: RawDef): number => {
    defElements.add(def.el);
    return defs.push(def) - 1;
  };
  const policy = add({ kind: 'policy', id: policyId, el: root, label: policyId, props: {} });

  const baseEl = child(root, 'BasePolicy');
  const basePolicyEl = baseEl && child(baseEl, 'PolicyId');
  const basePolicyId = basePolicyEl ? textOf(src, basePolicyEl).trim() : undefined;
  if (basePolicyEl && basePolicyId) {
    refs.push({ from: policy, kind: 'basePolicy', targetKind: 'policy', targetId: basePolicyId, at: trimmedTextSpan(src, basePolicyEl) });
  }

  const displayName = (el: XmlElement) => {
    const dn = child(el, 'DisplayName');
    return dn ? textOf(src, dn).trim() : '';
  };

  // Building blocks
  const blocks = descendants(root, 'BuildingBlocks');
  for (const el of blocks.flatMap((b) => descendants(b, 'ClaimsSchema', 'ClaimType'))) {
    const dataType = child(el, 'DataType');
    add({
      kind: 'claim',
      id: attrValue(el, 'Id') ?? '',
      el,
      label: displayName(el),
      props: dataType ? { DataType: textOf(src, dataType).trim() } : {},
    });
  }
  for (const el of blocks.flatMap((b) => descendants(b, 'ClaimsTransformations', 'ClaimsTransformation'))) {
    add({ kind: 'claimsTransformation', id: attrValue(el, 'Id') ?? '', el, label: '', props: pick(el, 'TransformationMethod') });
  }
  for (const el of blocks.flatMap((b) => descendants(b, 'ContentDefinitions', 'ContentDefinition'))) {
    add({ kind: 'contentDefinition', id: attrValue(el, 'Id') ?? '', el, label: '', props: {} });
  }
  for (const el of blocks.flatMap((b) => descendants(b, 'DisplayControls', 'DisplayControl'))) {
    add({ kind: 'displayControl', id: attrValue(el, 'Id') ?? '', el, label: '', props: pick(el, 'UserInterfaceControlType') });
  }

  // Technical profiles
  for (const provider of descendants(root, 'ClaimsProviders', 'ClaimsProvider')) {
    const providerName = displayName(provider);
    for (const el of descendants(provider, 'TechnicalProfiles', 'TechnicalProfile')) {
      const protocol = child(el, 'Protocol');
      const props: Record<string, string> = {};
      if (providerName) props.ClaimsProvider = providerName;
      if (protocol) Object.assign(props, pick(protocol, 'Name', 'Handler'));
      Object.assign(props, metadataProps(src, el));
      add({ kind: 'technicalProfile', id: attrValue(el, 'Id') ?? '', el, label: displayName(el), props });
    }
  }

  // Journeys and sub journeys
  const journeys = [
    ...descendants(root, 'UserJourneys', 'UserJourney').map((el) => ['journey', el] as const),
    ...descendants(root, 'SubJourneys', 'SubJourney').map((el) => ['subJourney', el] as const),
  ];
  for (const [kind, el] of journeys) {
    const journey = add({ kind, id: attrValue(el, 'Id') ?? '', el, label: '', props: pick(el, 'Type') });
    for (const [index, stepEl] of descendants(el, 'OrchestrationSteps', 'OrchestrationStep').entries()) {
      const order = attrValue(stepEl, 'Order') ?? `?${index + 1}`;
      const type = attrValue(stepEl, 'Type') ?? '';
      const step = add({ kind: 'step', id: order, el: stepEl, label: `Step ${order}: ${type}`, props: pick(stepEl, 'Order', 'Type'), parent: journey });
      for (const preEl of descendants(stepEl, 'Preconditions', 'Precondition')) {
        const values = children(preEl, 'Value').map((v) => textOf(src, v).trim());
        const action = child(preEl, 'Action');
        const props = pick(preEl, 'Type', 'ExecuteActionsIf');
        props.Values = values.join(', ');
        if (action) props.Action = textOf(src, action).trim();
        const label = `${props.Type ?? ''} ${values.join(' ')}`.trim();
        add({ kind: 'precondition', id: label, el: preEl, label, props, parent: step });
      }
      for (const exEl of descendants(stepEl, 'ClaimsExchanges', 'ClaimsExchange')) {
        const id = attrValue(exEl, 'Id') ?? '';
        add({ kind: 'claimsExchange', id, el: exEl, label: id, props: {}, parent: step });
      }
    }
  }

  // Relying party
  for (const rp of children(root, 'RelyingParty')) {
    for (const el of children(rp, 'TechnicalProfile')) {
      const protocol = child(el, 'Protocol');
      add({
        kind: 'technicalProfile',
        id: attrValue(el, 'Id') ?? '',
        el,
        label: displayName(el),
        props: { ...(protocol ? pick(protocol, 'Name') : {}), RelyingParty: 'true' },
      });
      const idAttr = attr(el, 'Id');
      if (idAttr) {
        refs.push({ from: policy, kind: 'relyingPartyProfile', targetKind: 'technicalProfile', targetId: idAttr.value, at: valueSpan(idAttr) });
      }
    }
  }

  // References inside each def. The walk stops at nested defs, which collect their own.
  const journeyOf = (index: number): number | undefined => {
    let i: number | undefined = index;
    while (i !== undefined && defs[i]!.kind !== 'journey' && defs[i]!.kind !== 'subJourney') i = defs[i]!.parent;
    return i;
  };
  const visit = (el: XmlElement, from: number, isRoot: boolean) => {
    if (!isRoot && defElements.has(el)) return;
    for (const rule of RULES[el.name] ?? []) {
      const a = attr(el, rule.attr);
      if (!a) continue;
      const ref: RawRef = { from, kind: rule.kind, targetKind: rule.target, targetId: a.value, at: valueSpan(a) };
      if (rule.target === 'claimsExchange') ref.journey = journeyOf(from);
      if (rule.target === 'claim') {
        const dv = attrValue(el, 'DefaultValue');
        if (dv !== undefined) ref.defaultValue = dv;
      }
      refs.push(ref);
    }
    if (el.name === 'Item' && attrValue(el, 'Key') === 'ContentDefinitionReferenceId') {
      refs.push({ from, kind: 'contentDefinition', targetKind: 'contentDefinition', targetId: textOf(src, el).trim(), at: trimmedTextSpan(src, el) });
    }
    if (el.name === 'Precondition') {
      const type = attrValue(el, 'Type');
      const first = child(el, 'Value');
      if (first && (type === 'ClaimsExist' || type === 'ClaimEquals')) {
        refs.push({ from, kind: 'conditionClaim', targetKind: 'claim', targetId: textOf(src, first).trim(), at: trimmedTextSpan(src, first) });
      }
    }
    for (const c of el.children) if (c.type === 'element') visit(c, from, false);
  };
  // RelyingParty references (default journey, endpoints) belong to the policy itself.
  for (const rp of children(root, 'RelyingParty')) visit(rp, policy, true);
  for (let i = 1; i < defs.length; i++) visit(defs[i]!.el, i, true);

  return { policyId, basePolicyId, defs, refs };
}

/** Metadata that decides what a profile does at run time, for the journey simulation. */
const METADATA_PROPS = new Set(['Operation', 'RaiseErrorIfClaimsPrincipalDoesNotExist', 'RaiseErrorIfClaimsPrincipalAlreadyExists']);

function metadataProps(source: string, el: XmlElement): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of descendants(el, 'Metadata', 'Item')) {
    const key = attrValue(item, 'Key');
    if (key && METADATA_PROPS.has(key)) out[key] = textOf(source, item).trim();
  }
  return out;
}

function valueSpan(a: { valueStart: number; valueEnd: number }): Span {
  return { start: a.valueStart, end: a.valueEnd };
}

function pick(el: XmlElement, ...names: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of names) {
    const v = attrValue(el, name);
    if (v !== undefined) out[name] = v;
  }
  return out;
}

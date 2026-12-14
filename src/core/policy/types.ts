export type NodeKind =
  | 'policy'
  | 'journey'
  | 'subJourney'
  | 'step'
  | 'precondition'
  | 'claimsExchange'
  | 'technicalProfile'
  | 'claimsTransformation'
  | 'claim'
  | 'contentDefinition'
  | 'displayControl';

export type EdgeKind =
  // structure
  | 'basePolicy'
  | 'defines'
  | 'hasStep'
  | 'hasPrecondition'
  | 'hasExchange'
  // journeys
  | 'defaultJourney'
  | 'endpointJourney'
  | 'relyingPartyProfile'
  | 'selectsExchange'
  | 'validatesExchange'
  | 'invokesProfile'
  | 'issuer'
  | 'subJourney'
  | 'conditionClaim'
  // technical profiles, transformations, display controls
  | 'inputClaim'
  | 'outputClaim'
  | 'persistedClaim'
  | 'displayClaim'
  | 'displayControl'
  | 'inputTransformation'
  | 'outputTransformation'
  | 'validationProfile'
  | 'sessionProfile'
  | 'includes'
  | 'contentDefinition';

/** Where something is written: a file and a character range, with 1-based lines. */
export interface SourceRange {
  file: string;
  start: number;
  end: number;
  startLine: number;
  endLine: number;
}

/** One place a node is defined. With inheritance, a node can be defined in several files. */
export interface Fragment extends SourceRange {
  policyId: string;
  /** The Id exactly as this definition writes it (letter case can differ between fragments). */
  writtenId: string;
}

export interface GraphNode {
  /** Unique key, e.g. `technicalProfile:AAD-Common` or `step:journey:SignUpOrSignIn#3`. */
  key: string;
  kind: NodeKind;
  /** The Id as written in XML (for a step, its Order). */
  id: string;
  label: string;
  /** Structural parent: a step's journey, an exchange's or precondition's step. */
  parent?: string;
  /** Ordered from the root base policy down to the most derived policy. */
  fragments: Fragment[];
  /** Selected values for display, merged so that derived policies win, e.g. `Type`, `DataType`. */
  props: Record<string, string>;
}

export interface GraphEdge {
  from: string;
  to: string;
  kind: EdgeKind;
  /**
   * False when the target does not exist in the policy's inheritance chain.
   * Ids are matched ignoring letter case, as B2C does; compare `targetId` with the
   * target node's `id` to find references whose case differs.
   */
  resolved: boolean;
  /** The Id exactly as the reference writes it. Structural edges have none. */
  targetId?: string;
  /** A claim reference's `DefaultValue`, if it has one. */
  defaultValue?: string;
  /** The policy whose file holds the reference. */
  policyId: string;
  /** Where the reference is written (the attribute value or element text). Structural edges have none. */
  at?: SourceRange;
}

export interface PolicyInfo {
  policyId: string;
  file: string;
  basePolicyId?: string;
  /** This policy, then its base, then its base's base, and so on. */
  chain: string[];
  /** True when the chain names a policy that is not loaded, or loops. */
  chainBroken: boolean;
}

export interface PolicyGraph {
  nodes: Map<string, GraphNode>;
  edges: GraphEdge[];
  outgoing: Map<string, GraphEdge[]>;
  incoming: Map<string, GraphEdge[]>;
  policies: Map<string, PolicyInfo>;
}

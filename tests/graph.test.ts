import { describe, expect, it } from 'vitest';
import { loadWorkspace } from '../src/core/policy';
import type { PolicyGraph } from '../src/core/policy';
import { folder, starterFolders } from './starterPack';

const unresolved = (g: PolicyGraph) => g.edges.filter((e) => !e.resolved).map((e) => `${e.kind} -> ${e.to}`);
const textAt = (files: { path: string; bytes: Uint8Array }[], r: { file: string; start: number; end: number }) =>
  new TextDecoder('utf-8', { ignoreBOM: true }).decode(files.find((f) => f.path === r.file)!.bytes).slice(r.start, r.end);

describe('dependency graph on complete starter pack folders', () => {
  const complete = starterFolders().filter((f) => !f.name.startsWith('scenarios/') || f.name.endsWith('passwordless'));

  it.each(complete.map((f) => [f.name, f] as const))('%s: every reference resolves', (_, f) => {
    const { graph } = loadWorkspace(f.files);
    expect(graph.nodes.size).toBeGreaterThan(50);
    expect(unresolved(graph)).toEqual([]);
  });

  it.each([
    ['scenarios/linkedin-identity-provider'],
    ['scenarios/password-change'],
  ])('%s resolves on top of the SocialAndLocalAccounts base', (name) => {
    const base = folder('SocialAndLocalAccounts').files.filter((f) => f.path === 'TrustFrameworkBase.xml');
    expect(unresolved(loadWorkspace([...base, ...folder(name).files]).graph)).toEqual([]);
  });

  it('scenario folders on their own report the missing base policy', () => {
    const { graph } = loadWorkspace(folder('scenarios/password-change').files);
    expect(unresolved(graph)).toContain('basePolicy -> policy:B2C_1A_TrustFrameworkBase');
    expect(graph.policies.get('B2C_1A_TrustFrameworkExtensions')!.chainBroken).toBe(true);
  });
});

describe('LocalAccounts graph', () => {
  const { files } = folder('LocalAccounts');
  const { graph } = loadWorkspace(files);
  const node = (key: string) => {
    const n = graph.nodes.get(key);
    if (!n) throw new Error(`no node ${key}`);
    return n;
  };
  const out = (key: string, kind?: string) => (graph.outgoing.get(key) ?? []).filter((e) => !kind || e.kind === kind);

  it('resolves the inheritance chain', () => {
    expect(graph.policies.get('B2C_1A_signup_signin')!.chain).toEqual([
      'B2C_1A_signup_signin',
      'B2C_1A_TrustFrameworkExtensions',
      'B2C_1A_TrustFrameworkLocalization',
      'B2C_1A_TrustFrameworkBase',
    ]);
    expect(out('policy:B2C_1A_TrustFrameworkExtensions', 'basePolicy').map((e) => e.to)).toEqual([
      'policy:B2C_1A_TrustFrameworkLocalization',
    ]);
  });

  it('merges a technical profile redefined in a derived policy into one node, base first', () => {
    const tp = node('technicalProfile:login-NonInteractive');
    expect(tp.fragments.map((f) => [f.file, f.startLine])).toEqual([
      ['TrustFrameworkBase.xml', 446],
      ['TrustFrameworkExtensions.xml', 25],
    ]);
  });

  it('knows file and line range of every node, matching the source text', () => {
    for (const n of graph.nodes.values()) {
      expect(n.fragments.length).toBeGreaterThan(0);
      for (const f of n.fragments) {
        expect(f.endLine).toBeGreaterThanOrEqual(f.startLine);
        expect(textAt(files, f)).toMatch(/^<[A-Za-z]/);
      }
    }
    const journey = node('journey:SignUpOrSignIn');
    expect(journey.fragments[0]!.startLine).toBe(875);
    expect(textAt(files, journey.fragments[0]!)).toMatch(/^<UserJourney Id="SignUpOrSignIn">[\s\S]*<\/UserJourney>$/);
  });

  it('records where each reference is written', () => {
    for (const e of graph.edges) if (e.at) expect(textAt(files, e.at)).toBe(e.targetId);
  });

  it('models a journey: steps, exchanges, profiles, issuer', () => {
    const steps = out('journey:SignUpOrSignIn', 'hasStep').map((e) => node(e.to));
    expect(steps.map((s) => s.label)).toEqual([
      'Step 1: CombinedSignInAndSignUp',
      'Step 2: ClaimsExchange',
      'Step 3: ClaimsExchange',
      'Step 4: SendClaims',
    ]);
    const step1 = steps[0]!.key;
    expect(out(step1, 'contentDefinition').map((e) => e.to)).toEqual(['contentDefinition:api.signuporsignin']);
    const exchange = out(step1, 'hasExchange')[0]!.to;
    expect(node(exchange).parent).toBe(step1);
    expect(out(exchange, 'invokesProfile').map((e) => e.to)).toEqual([
      'technicalProfile:SelfAsserted-LocalAccountSignin-Email',
    ]);
    expect(out(steps[3]!.key, 'issuer').map((e) => e.to)).toEqual(['technicalProfile:JwtIssuer']);
    expect(out('policy:B2C_1A_signup_signin', 'defaultJourney').map((e) => e.to)).toEqual(['journey:SignUpOrSignIn']);
  });

  it('links preconditions to the claims they test', () => {
    const pre = [...graph.nodes.values()].filter((n) => n.kind === 'precondition');
    expect(pre.length).toBeGreaterThan(0);
    for (const p of pre) {
      expect(node(p.parent!).kind).toBe('step');
      if (p.props.Type === 'ClaimsExist' || p.props.Type === 'ClaimEquals') {
        expect(out(p.key, 'conditionClaim')).toHaveLength(1);
      }
    }
  });

  it('keeps relying party profiles of sibling policies apart', () => {
    const profiles = [...graph.nodes.keys()].filter((k) => k.startsWith('technicalProfile:PolicyProfile'));
    expect(profiles.sort()).toEqual([
      'technicalProfile:PolicyProfile@B2C_1A_PasswordReset',
      'technicalProfile:PolicyProfile@B2C_1A_ProfileEdit',
      'technicalProfile:PolicyProfile@B2C_1A_signup_signin',
    ]);
    expect(out('policy:B2C_1A_ProfileEdit', 'relyingPartyProfile').map((e) => e.to)).toEqual([
      'technicalProfile:PolicyProfile@B2C_1A_ProfileEdit',
    ]);
  });

  it('matches ids ignoring case but keeps the written id', () => {
    const edge = graph.edges.find((e) => e.targetId === 'surName')!;
    expect(edge.resolved).toBe(true);
    expect(edge.to).toBe('claim:surname');
  });

  it('indexes edges both ways', () => {
    const users = graph.incoming.get('claim:objectId')!;
    expect(users.length).toBeGreaterThan(10);
    expect(users.every((e) => e.to === 'claim:objectId')).toBe(true);
  });
});

describe('phone-number-passwordless graph', () => {
  const { graph } = loadWorkspace(folder('scenarios/phone-number-passwordless').files);

  it('keeps a journey and a sub journey with the same Id apart', () => {
    expect(graph.nodes.get('journey:ChangePhoneNumber')!.kind).toBe('journey');
    expect(graph.nodes.get('subJourney:ChangePhoneNumber')!.kind).toBe('subJourney');
  });

  it('links journeys to the sub journeys they invoke', () => {
    const targets = graph.edges.filter((e) => e.kind === 'subJourney').map((e) => e.to);
    expect(targets).toContain('subJourney:SignInWithPhone');
    expect(graph.edges.filter((e) => e.kind === 'subJourney').every((e) => e.resolved)).toBe(true);
  });
});

describe('inheritance edge cases', () => {
  const policy = (id: string, base: string | null, body: string) => ({
    path: `${id}.xml`,
    bytes: new TextEncoder().encode(
      `<TrustFrameworkPolicy PolicyId="${id}">${base ? `<BasePolicy><PolicyId>${base}</PolicyId></BasePolicy>` : ''}${body}</TrustFrameworkPolicy>`,
    ),
  });
  const claims = '<BuildingBlocks><ClaimsSchema><ClaimType Id="c"/></ClaimsSchema></BuildingBlocks>';
  const tp = (id: string, claim: string) =>
    `<ClaimsProviders><ClaimsProvider><TechnicalProfiles><TechnicalProfile Id="${id}"><OutputClaims><OutputClaim ClaimTypeReferenceId="${claim}"/></OutputClaims></TechnicalProfile></TechnicalProfiles></ClaimsProvider></ClaimsProviders>`;

  it('only resolves references within the base chain', () => {
    const { graph } = loadWorkspace([policy('A', null, claims), policy('B', null, tp('t', 'c'))]);
    expect(unresolved(graph)).toEqual(['outputClaim -> claim:c']);
  });

  it('survives a base policy loop', () => {
    const { graph } = loadWorkspace([policy('A', 'B', ''), policy('B', 'A', '')]);
    expect(graph.policies.get('A')!.chain).toEqual(['A', 'B']);
    expect(graph.policies.get('A')!.chainBroken).toBe(true);
  });

  it('lets a derived policy override props of a base definition', () => {
    const { graph } = loadWorkspace([
      policy('Base', null, claims + '<UserJourneys><UserJourney Id="j"><OrchestrationSteps><OrchestrationStep Order="1" Type="ClaimsExchange"/></OrchestrationSteps></UserJourney></UserJourneys>'),
      policy('Ext', 'Base', '<UserJourneys><UserJourney Id="j"><OrchestrationSteps><OrchestrationStep Order="1" Type="SendClaims"/></OrchestrationSteps></UserJourney></UserJourneys>'),
    ]);
    const step = graph.nodes.get('step:journey:j#1')!;
    expect(step.fragments.map((f) => f.policyId)).toEqual(['Base', 'Ext']);
    expect(step.props.Type).toBe('SendClaims');
  });
});

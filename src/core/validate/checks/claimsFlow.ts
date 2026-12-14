import type { GraphEdge, GraphNode, PolicyGraph } from '../../policy';
import type { Issue } from '../types';
import { describe, outgoing, quoteList, stepsOf, targets } from '../util';

/**
 * Walks each user journey step by step, tracking which claims could have a value,
 * and warns when something reads a claim that no earlier step can set.
 *
 * It is deliberately forgiving, so a warning is worth a look:
 * - Steps can be skipped by preconditions, so a claim counts as set once any earlier step sets it.
 * - Alternative exchanges in one step don't see each other's claims.
 * - Input claims of self-asserted pages only prefill the form, and federated identity
 *   providers (OpenID Connect, OAuth, SAML) only send inputs that exist, so those are not reads.
 * - An input claim with a DefaultValue is never a read of an unset claim.
 * - Persisted claims are not reads: Azure AD skips a persisted claim that has no value.
 */
export function checkClaimsFlow(graph: PolicyGraph): Issue[] {
  const flow = new Flow(graph);
  for (const node of graph.nodes.values()) {
    if (node.kind === 'journey') flow.runJourney(node);
  }
  flow.checkRelyingParties();
  return flow.issues();
}

interface Profile {
  inputs: GraphEdge[];
  outputs: GraphEdge[];
  display: GraphEdge[];
  displayControls: string[];
  inputTransforms: string[];
  outputTransforms: string[];
  validations: string[];
  handler: string;
  protocol: string;
}

interface Read {
  edge: GraphEdge;
  journeys: Set<string>;
  /** Step and technical profile where it was first seen. */
  step: string;
  profile?: string;
}

interface Context {
  journey: string;
  step: string;
  profile?: string;
}

const FEDERATION = new Set(['OpenIdConnect', 'OAuth1', 'OAuth2', 'SAML2']);

class Flow {
  private readonly profiles = new Map<string, Profile>();
  private readonly reads = new Map<string, Read>();
  private readonly finalClaims = new Map<string, Set<string>>();
  private readonly extra: Issue[] = [];

  constructor(private readonly graph: PolicyGraph) {}

  runJourney(journey: GraphNode) {
    const available = new Set<string>();
    this.runSteps(journey.key, journey.key, available, new Set());
    this.finalClaims.set(journey.key, available);
  }

  private runSteps(journeyKey: string, containerKey: string, available: Set<string>, stack: Set<string>) {
    if (stack.has(containerKey)) return;
    stack.add(containerKey);
    for (const step of stepsOf(this.graph, containerKey)) {
      const ctx: Context = { journey: journeyKey, step: step.key };
      for (const sub of targets(this.graph, step.key, 'subJourney')) this.runSteps(journeyKey, sub.key, available, stack);

      const after = new Set(available);
      for (const exchange of targets(this.graph, step.key, 'hasExchange')) {
        const local = new Set(available);
        for (const tp of targets(this.graph, exchange.key, 'invokesProfile')) this.runProfile(tp.key, local, ctx, new Set());
        for (const c of local) after.add(c);
      }
      if (step.props.Type === 'GetClaims') {
        // GetClaims takes claims from the request; its profile's claims become available.
        for (const tp of targets(this.graph, step.key, 'issuer')) {
          const p = this.profile(tp.key);
          for (const e of [...p.inputs, ...p.outputs]) if (e.resolved) after.add(e.to);
        }
      }
      for (const c of after) available.add(c);
    }
    stack.delete(containerKey);
  }

  private runProfile(key: string, available: Set<string>, outer: Context, stack: Set<string>) {
    if (stack.has(key)) return;
    stack.add(key);
    const ctx: Context = { ...outer, profile: key };
    const p = this.profile(key);
    const selfAsserted = /SelfAssertedAttributeProvider/i.test(p.handler);

    for (const ct of p.inputTransforms) this.runTransform(ct, available, ctx);
    if (!selfAsserted && !FEDERATION.has(p.protocol)) {
      for (const e of p.inputs) this.read(e, available, ctx);
    }
    if (selfAsserted) {
      for (const dc of p.displayControls) {
        for (const e of outgoing(this.graph, dc, 'displayClaim', 'outputClaim', 'inputClaim')) this.set(e, available);
      }
      for (const e of p.display) this.set(e, available);
    }
    for (const e of p.outputs) this.set(e, available);
    for (const v of p.validations) this.runProfile(v, available, ctx, stack);
    for (const ct of p.outputTransforms) this.runTransform(ct, available, ctx);
    stack.delete(key);
  }

  private runTransform(key: string, available: Set<string>, ctx: Context) {
    for (const e of outgoing(this.graph, key, 'inputClaim')) this.read(e, available, { ...ctx, profile: ctx.profile });
    for (const e of outgoing(this.graph, key, 'outputClaim')) this.set(e, available);
  }

  private set(e: GraphEdge, available: Set<string>) {
    if (e.resolved) available.add(e.to);
  }

  private read(e: GraphEdge, available: Set<string>, ctx: Context) {
    if (!e.resolved || !e.at || e.defaultValue !== undefined || available.has(e.to)) return;
    const id = `${e.at.file}:${e.at.start}`;
    const known = this.reads.get(id);
    if (known) known.journeys.add(ctx.journey);
    else this.reads.set(id, { edge: e, journeys: new Set([ctx.journey]), step: ctx.step, profile: ctx.profile });
  }

  /** The relying party's output claims go into the token, so they should be set by the journey. */
  checkRelyingParties() {
    for (const info of this.graph.policies.values()) {
      const policyKey = `policy:${info.policyId}`;
      const journey = outgoing(this.graph, policyKey, 'defaultJourney').find((e) => e.resolved);
      if (!journey) continue;
      const final = this.finalClaims.get(journey.to);
      if (!final) continue;
      for (const rp of targets(this.graph, policyKey, 'relyingPartyProfile')) {
        for (const e of outgoing(this.graph, rp.key, 'outputClaim')) {
          if (!e.resolved || !e.at || e.defaultValue !== undefined || final.has(e.to)) continue;
          this.extra.push({
            code: 'claim-not-set',
            severity: 'warning',
            message: `Claim "${e.targetId}" is returned in the token, but no step of ${describe(this.graph, this.graph.nodes.get(journey.to)!)} sets it, so it will be left out.`,
            at: e.at,
            nodes: [e.to, rp.key, journey.to],
          });
        }
      }
    }
  }

  issues(): Issue[] {
    const out = [...this.extra];
    for (const r of this.reads.values()) {
      const journeys = [...r.journeys].map((k) => this.graph.nodes.get(k)!);
      const step = this.graph.nodes.get(r.step)!;
      const reader = this.graph.nodes.get(r.edge.from)!;
      const via = r.profile && r.profile !== reader.key ? ` (run by technical profile "${this.graph.nodes.get(r.profile)!.id}")` : '';
      const where =
        journeys.length === 1
          ? `step ${step.id} of ${describe(this.graph, journeys[0]!)}`
          : `user journeys ${quoteList(journeys.map((j) => j.id))}`;
      out.push({
        code: 'claim-not-set',
        severity: 'warning',
        message: `Claim "${r.edge.targetId}" is read by ${describe(this.graph, reader)}${via} in ${where}, but no earlier step sets it.`,
        at: r.edge.at,
        nodes: [r.edge.to, reader.key, ...(r.profile && r.profile !== reader.key ? [r.profile] : []), ...journeys.map((j) => j.key)],
      });
    }
    return out;
  }

  /** A technical profile's claims, including those of profiles it includes. */
  private profile(key: string, stack = new Set<string>()): Profile {
    const cached = this.profiles.get(key);
    if (cached) return cached;
    const node = this.graph.nodes.get(key)!;
    const p: Profile = {
      inputs: [],
      outputs: [],
      display: [],
      displayControls: [],
      inputTransforms: [],
      outputTransforms: [],
      validations: [],
      handler: '',
      protocol: '',
    };
    stack.add(key);
    for (const inc of targets(this.graph, key, 'includes')) {
      if (stack.has(inc.key)) continue;
      const base = this.profile(inc.key, stack);
      for (const k of Object.keys(p) as (keyof Profile)[]) {
        if (Array.isArray(p[k])) (p[k] as unknown[]).push(...(base[k] as unknown[]));
      }
      p.handler = base.handler;
      p.protocol = base.protocol;
    }
    stack.delete(key);
    const ids = (kind: GraphEdge['kind']) => outgoing(this.graph, key, kind).filter((e) => e.resolved).map((e) => e.to);
    p.inputs.push(...outgoing(this.graph, key, 'inputClaim'));
    p.outputs.push(...outgoing(this.graph, key, 'outputClaim'));
    p.display.push(...outgoing(this.graph, key, 'displayClaim').filter((e) => e.to.startsWith('claim:')));
    p.displayControls.push(...ids('displayControl'));
    p.inputTransforms.push(...ids('inputTransformation'));
    p.outputTransforms.push(...ids('outputTransformation'));
    p.validations.push(...ids('validationProfile'));
    p.handler = node.props.Handler ?? p.handler;
    p.protocol = node.props.Name ?? p.protocol;
    this.profiles.set(key, p);
    return p;
  }
}

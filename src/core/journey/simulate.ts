import type { GraphEdge, GraphNode } from '../policy/types';

/**
 * Walks a user journey step by step for one scenario: which choice the user makes on
 * each selection page, and whether their account already exists. It follows the rules
 * B2C applies (preconditions, claims set by each profile, directory reads and writes),
 * but it is a model: values that only exist at run time are assumed, and said so.
 */

/** The parts of the graph the simulation reads. ModelIndex fits this shape. */
export interface SimGraph {
  nodes: Map<string, GraphNode>;
  out: Map<string, GraphEdge[]>;
}

export interface Choice {
  /** Exchange key the choice leads to. */
  exchange: string;
  label: string;
  /** `signIn`: the form on this page; `provider`: a button for a later step; `signUp`: the sign-up link. */
  kind: 'signIn' | 'provider' | 'signUp';
}

export interface Scenario {
  /** Choice per selection step key, by index into `choicesOf(step)`. Missing: the first. */
  choices: Record<string, number>;
  /** Whether the user already has an account in the directory. */
  accountExists: boolean;
}

export type StepStatus = 'ran' | 'skipped' | 'error' | 'end' | 'notReached';

export interface StepRun {
  step: string;
  /** The journey or sub journey the step belongs to. */
  journey: string;
  status: StepStatus;
  /** In plain words: why it ran, was skipped, or failed. */
  reason: string;
  /** Exchange that ran, if any. */
  exchange?: string;
  /** Profiles that ran, the main one first, then its validation profiles. */
  profiles: string[];
  /** Claims this step set. */
  set: string[];
  /** A value the simulation had to assume. */
  assumed?: string;
  /** How deep in sub journeys. */
  depth: number;
}

export interface Simulation {
  journey: string;
  steps: StepRun[];
  outcome: 'token' | 'error' | 'incomplete';
  /** Claims and their values at the end; `undefined` for a value only known at run time. */
  claims: Map<string, string | undefined>;
}

const SELECTION_TYPES = new Set(['CombinedSignInAndSignUp', 'ClaimsProviderSelection']);
const MAX_DEPTH = 5;
const RUNTIME = undefined;

const idOf = (g: SimGraph, key: string) => g.nodes.get(key)?.id ?? key.slice(key.indexOf(':') + 1);
const edges = (g: SimGraph, key: string, ...kinds: GraphEdge['kind'][]) => (g.out.get(key) ?? []).filter((e) => kinds.includes(e.kind));

/** Steps of a journey in Order. */
export function stepsOf(g: SimGraph, journey: string): GraphNode[] {
  const order = (n: GraphNode) => (/^\d+$/.test(n.id) ? Number(n.id) : Infinity);
  return edges(g, journey, 'hasStep')
    .map((e) => g.nodes.get(e.to)!)
    .filter(Boolean)
    .sort((a, b) => order(a) - order(b));
}

/** What the user can pick on a selection page. */
export function choicesOf(g: SimGraph, step: string): Choice[] {
  const node = g.nodes.get(step);
  if (!node || !SELECTION_TYPES.has(node.props.Type ?? '')) return [];
  const out: Choice[] = [];
  const targets = new Set<string>();
  for (const e of edges(g, step, 'selectsExchange', 'validatesExchange')) {
    if (!e.resolved) continue;
    const exchangeId = idOf(g, e.to);
    if (e.kind === 'validatesExchange') {
      const profile = edges(g, e.to, 'invokesProfile')[0];
      out.push({ exchange: e.to, kind: 'signIn', label: `Sign in on this page (${profile ? idOf(g, profile.to) : exchangeId})` });
    } else {
      targets.add(e.to);
      out.push({ exchange: e.to, kind: 'provider', label: providerLabel(exchangeId) });
    }
  }
  // Combined sign-in and sign-up pages also offer the sign-up link: the next step's exchange no button names.
  if (node.props.Type === 'CombinedSignInAndSignUp' && node.parent) {
    const steps = stepsOf(g, node.parent);
    const next = steps[steps.findIndex((s) => s.key === step) + 1];
    for (const e of next ? edges(g, next.key, 'hasExchange') : []) {
      if (!targets.has(e.to)) out.push({ exchange: e.to, kind: 'signUp', label: `Sign up (${idOf(g, e.to)})` });
    }
  }
  return out;
}

function providerLabel(exchangeId: string): string {
  const name = exchangeId.replace(/Exchange$/i, '');
  return `Continue with ${name || exchangeId}`;
}

interface Profile {
  key: string;
  props: Record<string, string>;
}

/** A profile with the settings it inherits through IncludeTechnicalProfile (its own win). */
function effective(g: SimGraph, key: string, seen = new Set<string>()): Profile {
  if (seen.has(key)) return { key, props: {} };
  seen.add(key);
  const props: Record<string, string> = {};
  for (const e of edges(g, key, 'includes')) if (e.resolved) Object.assign(props, effective(g, e.to, seen).props);
  Object.assign(props, g.nodes.get(key)?.props ?? {});
  return { key, props };
}

/** Output claims of a profile, its included profiles first; with their default values. */
function outputsOf(g: SimGraph, key: string, kind: 'outputClaim', seen = new Set<string>()): GraphEdge[] {
  if (seen.has(key)) return [];
  seen.add(key);
  const inherited = edges(g, key, 'includes').filter((e) => e.resolved).flatMap((e) => outputsOf(g, e.to, kind, seen));
  return [...inherited, ...edges(g, key, kind)];
}

class Run {
  claims = new Map<string, string | undefined>();
  accountExists: boolean;
  /** The exchange picked on the last selection page. */
  picked?: string;
  steps: StepRun[] = [];
  /** Things worth saying about the profiles that ran in the current step. */
  notes: string[] = [];
  stopped = false;
  ended = false;

  constructor(
    private g: SimGraph,
    private scenario: Scenario,
  ) {
    this.accountExists = scenario.accountExists;
  }

  private set(claim: string, value: string | undefined, setNow: string[]) {
    const known = this.claims.get(claim);
    // An output without a default keeps a value already known: it passes the claim through.
    if (this.claims.has(claim) && value === RUNTIME && known !== RUNTIME) return;
    if (!this.claims.has(claim)) setNow.push(claim);
    this.claims.set(claim, value);
  }

  /** Runs a technical profile and its validation profiles. Returns a reason if it fails. */
  runProfile(key: string, ran: string[], setNow: string[], depth = 0): string | undefined {
    if (depth > MAX_DEPTH) return undefined;
    ran.push(key);
    const p = effective(this.g, key);
    const directory = /AzureActiveDirectoryProvider/i.test(p.props.Handler ?? '') || /AzureActiveDirectory/i.test(p.props.Name ?? '');
    const operation = p.props.Operation;
    const id = idOf(this.g, key);
    let produces = true;
    if (directory && operation === 'Read' && !this.accountExists) {
      if (p.props.RaiseErrorIfClaimsPrincipalDoesNotExist === 'true') return `${id} reads the user from the directory, but there is no account, and it is set to raise an error then.`;
      produces = false;
      this.notes.push(`${id} finds no account, so it sets nothing.`);
    }
    if (directory && operation === 'Write') {
      if (this.accountExists && p.props.RaiseErrorIfClaimsPrincipalAlreadyExists === 'true') return `${id} creates an account, but one already exists, and it is set to raise an error then.`;
      if (!this.accountExists && p.props.RaiseErrorIfClaimsPrincipalDoesNotExist === 'true') return `${id} updates an account that does not exist.`;
      if (!this.accountExists) this.notes.push(`${id} creates the account.`);
      this.accountExists = true;
    }
    if (produces) {
      for (const e of outputsOf(this.g, key, 'outputClaim')) if (e.resolved) this.set(idOf(this.g, e.to), e.defaultValue ?? RUNTIME, setNow);
      for (const ct of edges(this.g, key, 'outputTransformation').filter((e) => e.resolved)) {
        for (const e of edges(this.g, ct.to, 'outputClaim')) if (e.resolved) this.set(idOf(this.g, e.to), e.defaultValue ?? RUNTIME, setNow);
      }
    }
    for (const v of edges(this.g, key, 'validationProfile').filter((e) => e.resolved)) {
      const failed = this.runProfile(v.to, ran, setNow, depth + 1);
      if (failed) return failed;
    }
    return undefined;
  }

  /** Whether a step's preconditions skip it, and why. */
  private skipReason(step: string): { skip: boolean; reason: string; assumed?: string } | undefined {
    for (const e of edges(this.g, step, 'hasPrecondition')) {
      const pre = this.g.nodes.get(e.to);
      if (!pre || (pre.props.Action ?? '') !== 'SkipThisOrchestrationStep') continue;
      const [claim = '', value] = (pre.props.Values ?? '').split(', ');
      const whenTrue = (pre.props.ExecuteActionsIf ?? 'true').toLowerCase() === 'true';
      let holds: boolean;
      let assumed: string | undefined;
      let fact: string;
      if (pre.props.Type === 'ClaimsExist') {
        holds = this.claims.has(claim);
        fact = holds ? `${claim} is set` : `${claim} is not set`;
      } else if (pre.props.Type === 'ClaimEquals') {
        const has = this.claims.has(claim);
        const actual = this.claims.get(claim);
        if (has && actual === RUNTIME) {
          assumed = `${claim} gets its value at run time; assumed it is not "${value}".`;
          holds = false;
          fact = `${claim} is assumed not to be "${value}"`;
        } else {
          holds = actual === value;
          fact = !has ? `${claim} is not set` : holds ? `${claim} is "${value}"` : `${claim} is "${actual}", not "${value}"`;
        }
      } else continue;
      if (holds === whenTrue) return { skip: true, reason: `Skipped: ${fact}.`, assumed };
      if (assumed) return { skip: false, reason: '', assumed };
    }
    return undefined;
  }

  journey(journey: string, depth: number) {
    for (const step of stepsOf(this.g, journey)) {
      if (this.stopped || this.ended) {
        this.steps.push({ step: step.key, journey, status: 'notReached', reason: this.ended ? 'The token was already sent.' : 'The journey stopped before this step.', profiles: [], set: [], depth });
        continue;
      }
      this.step(step, journey, depth);
    }
  }

  private step(step: GraphNode, journey: string, depth: number) {
    const type = step.props.Type ?? '';
    const base = { step: step.key, journey, depth };
    const skip = this.skipReason(step.key);
    if (skip?.skip) {
      this.steps.push({ ...base, status: 'skipped', reason: skip.reason, profiles: [], set: [], assumed: skip.assumed });
      return;
    }
    const assumed = skip?.assumed;
    this.notes = [];
    const ran: string[] = [];
    const setNow: string[] = [];

    if (type === 'SendClaims') {
      const issuer = edges(this.g, step.key, 'issuer')[0];
      if (issuer?.resolved) this.runProfile(issuer.to, ran, setNow);
      this.ended = true;
      this.steps.push({ ...base, status: 'end', reason: `Sends the token${issuer ? ` (${idOf(this.g, issuer.to)})` : ''}.`, profiles: ran, set: setNow, assumed });
      return;
    }

    if (type === 'InvokeSubJourney') {
      const sub = edges(this.g, step.key, 'subJourney').find((e) => e.resolved);
      this.steps.push({ ...base, status: 'ran', reason: sub ? `Runs sub journey ${idOf(this.g, sub.to)}.` : 'Runs a sub journey that is not defined.', profiles: [], set: [], assumed });
      if (sub && depth < MAX_DEPTH) {
        this.journey(sub.to, depth + 1);
        if (this.g.nodes.get(sub.to)?.props.Type === 'Transfer') this.ended = true;
      }
      return;
    }

    let exchange: string | undefined;
    let reason: string;
    if (SELECTION_TYPES.has(type)) {
      const choices = choicesOf(this.g, step.key);
      const choice = choices[this.scenario.choices[step.key] ?? 0];
      this.picked = choice?.exchange;
      if (choice?.kind === 'signIn') {
        exchange = choice.exchange;
        // Signing in proves the account exists.
        this.accountExists = true;
      }
      reason = choice ? `The user picks: ${choice.label}.` : 'Shows the selection page.';
    } else {
      const options = edges(this.g, step.key, 'hasExchange').map((e) => e.to);
      exchange = options.length > 1 ? (options.includes(this.picked ?? '') ? this.picked : options[0]) : options[0];
      const profile = exchange ? edges(this.g, exchange, 'invokesProfile')[0] : undefined;
      const runs = profile ? `Runs ${profile.targetId ?? idOf(this.g, profile.to)}` : 'Runs';
      reason =
        options.length > 1
          ? exchange === this.picked
            ? `${runs}, the option the user picked.`
            : `${runs}, the first of ${options.length} options.`
          : `${runs}.`;
    }

    if (exchange) {
      const profile = edges(this.g, exchange, 'invokesProfile')[0];
      if (profile && !profile.resolved) {
        this.stopped = true;
        this.steps.push({ ...base, status: 'error', reason: `Its technical profile ${profile.targetId} is not defined.`, exchange, profiles: [], set: [], assumed });
        return;
      }
      const failed = profile ? this.runProfile(profile.to, ran, setNow) : undefined;
      if (failed) {
        this.stopped = true;
        this.steps.push({ ...base, status: 'error', reason: failed, exchange, profiles: ran, set: setNow, assumed });
        return;
      }
    } else if (type !== 'CombinedSignInAndSignUp' && type !== 'ClaimsProviderSelection') {
      // GetClaims and similar steps run their issuer profile.
      const issuer = edges(this.g, step.key, 'issuer')[0];
      if (issuer?.resolved) this.runProfile(issuer.to, ran, setNow);
    }
    if (this.notes.length) reason = `${reason} ${this.notes.join(' ')}`;
    this.steps.push({ ...base, status: 'ran', reason, exchange, profiles: ran, set: setNow, assumed });
  }
}

export function simulate(g: SimGraph, journey: string, scenario: Scenario): Simulation {
  const run = new Run(g, scenario);
  run.journey(journey, 0);
  return {
    journey,
    steps: run.steps,
    outcome: run.stopped ? 'error' : run.ended ? 'token' : 'incomplete',
    claims: run.claims,
  };
}

/** Ready-made scenarios: one per choice on the first selection page, for a new and an existing account. */
export function presetsOf(g: SimGraph, journey: string): { label: string; scenario: Scenario }[] {
  const first = stepsOf(g, journey).find((s) => SELECTION_TYPES.has(s.props.Type ?? ''));
  const choices = first ? choicesOf(g, first.key) : [];
  if (!first || !choices.length) {
    return [
      { label: 'Existing account', scenario: { choices: {}, accountExists: true } },
      { label: 'New account', scenario: { choices: {}, accountExists: false } },
    ];
  }
  return choices.flatMap((c, i) => {
    const choicesFor = { [first.key]: i };
    if (c.kind === 'signIn') return [{ label: 'Sign in with an existing account', scenario: { choices: choicesFor, accountExists: true } }];
    if (c.kind === 'signUp') return [{ label: 'Sign up as a new user', scenario: { choices: choicesFor, accountExists: false } }];
    const name = c.label.replace(/^Continue with /, '');
    return [
      { label: `${name}: new user`, scenario: { choices: choicesFor, accountExists: false } },
      { label: `${name}: returning user`, scenario: { choices: choicesFor, accountExists: true } },
    ];
  });
}

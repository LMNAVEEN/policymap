import type { EdgeKind, GraphEdge, GraphNode, NodeKind } from '../../core/policy';
import type { ModelIndex } from '../model/ModelIndex';
import { KIND_LABEL, nodeTitle, preconditionText, protocolText } from './text';
import type { CardRow, View, ViewEdge, ViewNode, ViewState } from './types';

/** Above this many cards a view stops adding more and says how many it left out. */
export const MAX_NODES = 60;

const ROW_HEIGHT = 20;
const CARD_BASE_HEIGHT = 62;

/** Where double-clicking a node takes you. */
export function drillFor(n: GraphNode): ViewState | undefined {
  switch (n.kind) {
    case 'policy':
      return { level: 'journeys', policy: n.key };
    case 'journey':
    case 'subJourney':
      return { level: 'steps', journey: n.key };
    case 'step':
      return { level: 'profiles', focus: n.key };
    case 'claimsExchange':
    case 'precondition':
      return n.parent ? { level: 'profiles', focus: n.parent } : undefined;
    case 'technicalProfile':
    case 'claimsTransformation':
    case 'claim':
      return { level: 'claims', focus: n.key };
    case 'contentDefinition':
    case 'displayControl':
      return { level: 'profiles', focus: n.key };
  }
}

/** The view in which a node appears as a card, used by search. */
export function homeViewOf(n: GraphNode, m: ModelIndex): { view: ViewState; select: string } {
  switch (n.kind) {
    case 'policy':
      return { view: { level: 'policies' }, select: n.key };
    case 'journey':
    case 'subJourney':
      return { view: { level: 'journeys' }, select: n.key };
    case 'step':
      return { view: { level: 'steps', journey: n.parent! }, select: n.key };
    case 'claimsExchange':
    case 'precondition': {
      const step = m.nodes.get(n.parent!)!;
      return { view: { level: 'steps', journey: step.parent! }, select: step.key };
    }
    case 'claim':
      return { view: { level: 'claims', focus: n.key }, select: n.key };
    default:
      return { view: { level: 'profiles', focus: n.key }, select: n.key };
  }
}

export function buildView(m: ModelIndex, state: ViewState): View {
  const b = new Builder(m);
  switch (state.level) {
    case 'policies':
      policiesView(b, m);
      break;
    case 'journeys':
      journeysView(b, m, state.policy);
      break;
    case 'steps':
      stepsView(b, m, state.journey);
      break;
    case 'profiles':
      profilesView(b, m, state.focus);
      break;
    case 'claims':
      claimsView(b, m, state.focus);
      break;
  }
  return {
    state,
    nodes: [...b.nodes.values()],
    edges: b.edges,
    direction: state.level === 'profiles' || state.level === 'claims' ? 'RIGHT' : 'DOWN',
    hidden: b.hidden,
  };
}

// ---------------------------------------------------------------- levels

function policiesView(b: Builder, m: ModelIndex) {
  for (const n of m.nodes.values()) {
    if (n.kind !== 'policy') continue;
    const rows: CardRow[] = [];
    for (const e of m.edgesFrom(n.key, 'defaultJourney')) {
      rows.push({ text: `Runs ${e.targetId}`, target: e.resolved ? e.to : undefined, tone: e.resolved ? 'accent' : 'error' });
    }
    const info = m.policies.get(n.id);
    b.node(n, { subtitle: info?.file, rows });
  }
  for (const n of [...b.nodes.values()]) {
    for (const e of m.edgesFrom(n.key, 'basePolicy')) {
      // Base above derived: draw the arrow from the base down to the policy that extends it.
      const base = b.target(e);
      if (base) b.edge(base, n.key, 'basePolicy', { broken: !e.resolved, label: 'extended by' });
    }
  }
}

function journeysView(b: Builder, m: ModelIndex, policyKey?: string) {
  const policy = policyKey ? m.nodes.get(policyKey) : undefined;
  const chain = policy ? new Set(m.policies.get(policy.id)?.chain ?? [policy.id]) : undefined;
  const journeys = [...m.nodes.values()].filter(
    (n) => (n.kind === 'journey' || n.kind === 'subJourney') && (!chain || n.fragments.some((f) => chain.has(f.policyId))),
  );
  journeys.sort((a, b2) => (a.kind === b2.kind ? 0 : a.kind === 'journey' ? -1 : 1));

  // Relying party policies that start journeys: the chosen one, or all of them.
  const starters = policy
    ? [policy]
    : [...m.nodes.values()].filter((n) => n.kind === 'policy' && m.edgesFrom(n.key, 'defaultJourney', 'endpointJourney').length);
  for (const p of starters) {
    b.node(p, { subtitle: m.policies.get(p.id)?.file, focus: p === policy });
  }
  for (const j of journeys) b.node(j, { subtitle: `${KIND_LABEL[j.kind]} · ${m.stepsOf(j.key).length} steps` });

  for (const p of starters) {
    for (const e of m.edgesFrom(p.key, 'defaultJourney', 'endpointJourney')) {
      const to = b.target(e);
      if (to) b.edge(p.key, to, e.kind, { label: e.kind === 'defaultJourney' ? 'runs' : 'endpoint', broken: !e.resolved });
    }
  }
  for (const j of journeys) {
    for (const step of m.stepsOf(j.key)) {
      for (const e of m.edgesFrom(step.key, 'subJourney')) {
        const to = b.target(e);
        if (to) b.edge(j.key, to, 'subJourney', { label: `step ${step.id}`, broken: !e.resolved });
      }
    }
  }
}

function stepsView(b: Builder, m: ModelIndex, journeyKey: string) {
  const steps = m.stepsOf(journeyKey);
  for (const step of steps) b.node(step, { subtitle: step.props.Type, rows: stepRows(m, step), width: 300 });

  steps.forEach((step, i) => {
    const next = steps[i + 1];
    if (next) b.edge(step.key, next.key, 'next');
    // Choices that lead to the same step share one arrow, listing the exchanges offered.
    const offered = new Map<string, string[]>();
    for (const e of m.edgesFrom(step.key, 'selectsExchange')) {
      if (!e.resolved) continue;
      const targetStep = m.nodes.get(e.to)!.parent!;
      if (targetStep !== step.key) offered.set(targetStep, [...(offered.get(targetStep) ?? []), e.targetId!]);
    }
    for (const [target, ids] of offered) {
      b.edge(step.key, target, 'selectsExchange', { label: ids.length > 2 ? `${ids.slice(0, 2).join(', ')} +${ids.length - 2}` : ids.join(', '), dashed: true });
    }
    for (const e of m.edgesFrom(step.key, 'selectsExchange', 'validatesExchange')) {
      if (e.resolved) {
        const targetStep = m.nodes.get(e.to)!.parent!;
        if (e.kind === 'validatesExchange' && targetStep !== step.key) b.edge(step.key, targetStep, e.kind, { label: e.targetId, dashed: true });
      } else {
        const ghost = b.missing(e);
        if (ghost) b.edge(step.key, ghost, e.kind, { label: e.targetId, dashed: true, broken: true });
      }
    }
    for (const e of m.edgesFrom(step.key, 'subJourney')) {
      const to = b.target(e);
      if (to) b.edge(step.key, to, 'subJourney', { label: 'invokes', broken: !e.resolved });
    }
  });
}

function stepRows(m: ModelIndex, step: GraphNode): CardRow[] {
  const rows: CardRow[] = [];
  for (const p of m.targets(step.key, 'hasPrecondition')) rows.push({ text: preconditionText(p), target: p.key, tone: 'muted' });
  for (const ex of m.targets(step.key, 'hasExchange')) {
    for (const e of m.edgesFrom(ex.key, 'invokesProfile')) {
      rows.push({ text: `${ex.id} → ${e.targetId}`, target: e.resolved ? e.to : ex.key, tone: e.resolved ? undefined : 'error' });
    }
  }
  for (const e of m.edgesFrom(step.key, 'issuer')) {
    rows.push({ text: `Issuer: ${e.targetId}`, target: e.resolved ? e.to : undefined, tone: e.resolved ? undefined : 'error' });
  }
  for (const e of m.edgesFrom(step.key, 'contentDefinition')) {
    rows.push({ text: `Page: ${e.targetId}`, target: e.resolved ? e.to : undefined, tone: e.resolved ? 'muted' : 'error' });
  }
  return rows;
}

const PROFILE_DEPENDENCIES: Partial<Record<EdgeKind, string>> = {
  includes: 'includes',
  validationProfile: 'validates with',
  sessionProfile: 'session',
  inputTransformation: 'input transform',
  outputTransformation: 'output transform',
  contentDefinition: 'page',
  displayControl: 'control',
};

function profilesView(b: Builder, m: ModelIndex, focusKey: string) {
  const focus = m.nodes.get(focusKey);
  if (!focus) return;
  if (focus.kind === 'step') {
    const journey = m.journeyOf(focus.key);
    b.node(focus, { subtitle: `${focus.props.Type ?? ''} · ${journey?.id ?? ''}`, focus: true });
    const primary: string[] = [];
    for (const ex of m.targets(focus.key, 'hasExchange')) {
      for (const e of m.edgesFrom(ex.key, 'invokesProfile')) {
        const to = b.target(e);
        if (!to) continue;
        b.edge(focus.key, to, 'invokesProfile', { label: ex.id, broken: !e.resolved });
        if (e.resolved) primary.push(to);
      }
    }
    for (const e of m.edgesFrom(focus.key, 'issuer', 'contentDefinition')) {
      const to = b.target(e);
      if (!to) continue;
      b.edge(focus.key, to, e.kind, { label: e.kind === 'issuer' ? 'issuer' : 'page', broken: !e.resolved });
      if (e.resolved) primary.push(to);
    }
    for (const key of primary) expandDependencies(b, m, key, 0);
    return;
  }

  b.node(focus, { focus: true });
  // Who uses it, drawn on the left.
  for (const e of m.edgesTo(focus.key, ...(Object.keys(PROFILE_DEPENDENCIES) as EdgeKind[]), 'invokesProfile', 'issuer', 'relyingPartyProfile')) {
    let user = m.nodes.get(e.from);
    let label = e.kind === 'invokesProfile' ? user?.id : PROFILE_DEPENDENCIES[e.kind] ?? e.kind;
    if (user?.kind === 'claimsExchange') user = m.nodes.get(user.parent!);
    if (!user) continue;
    if (e.kind === 'relyingPartyProfile') label = 'relying party';
    const key = b.node(user, user.kind === 'step' ? { subtitle: m.journeyOf(user.key)?.id } : {});
    if (key) b.edge(key, focus.key, e.kind, { label });
  }
  expandDependencies(b, m, focus.key, 0);
}

/** What a profile depends on, following includes and validation profiles a few levels deep. */
function expandDependencies(b: Builder, m: ModelIndex, key: string, depth: number) {
  if (depth > 3) return;
  for (const e of m.edgesFrom(key, ...(Object.keys(PROFILE_DEPENDENCIES) as EdgeKind[]))) {
    const existed = b.nodes.has(e.resolved ? e.to : `missing:${e.to}`);
    const to = b.target(e);
    if (!to) continue;
    b.edge(key, to, e.kind, { label: PROFILE_DEPENDENCIES[e.kind], dashed: e.kind === 'sessionProfile', broken: !e.resolved });
    if ((e.kind === 'includes' || e.kind === 'validationProfile') && e.resolved && !existed) expandDependencies(b, m, to, depth + 1);
  }
}

const CLAIM_ROLE: Partial<Record<EdgeKind, { label: string; sets: boolean }>> = {
  inputClaim: { label: 'in', sets: false },
  outputClaim: { label: 'out', sets: true },
  persistedClaim: { label: 'persist', sets: false },
  displayClaim: { label: 'display', sets: true },
  conditionClaim: { label: 'tests', sets: false },
};

function claimsView(b: Builder, m: ModelIndex, focusKey: string) {
  const focus = m.nodes.get(focusKey);
  if (!focus) return;
  b.node(focus, { focus: true });

  if (focus.kind === 'claim') {
    for (const e of m.edgesTo(focus.key, ...(Object.keys(CLAIM_ROLE) as EdgeKind[]))) {
      let user = m.nodes.get(e.from);
      if (user?.kind === 'precondition') user = m.nodes.get(user.parent!);
      if (!user) continue;
      const key = b.node(user, user.kind === 'step' ? { subtitle: m.journeyOf(user.key)?.id } : {});
      if (!key) continue;
      const role = CLAIM_ROLE[e.kind]!;
      // Things that set the claim on the left, things that read it on the right.
      if (role.sets) b.edge(key, focus.key, e.kind, { label: role.label });
      else b.edge(focus.key, key, e.kind, { label: role.label });
    }
    return;
  }

  const claimsOf = (ownerKey: string) => {
    for (const e of m.edgesFrom(ownerKey, ...(Object.keys(CLAIM_ROLE) as EdgeKind[]))) {
      const role = CLAIM_ROLE[e.kind]!;
      const to = b.target(e, e.defaultValue !== undefined ? { rows: [{ text: `default: ${e.defaultValue}`, tone: 'muted' }] } : {});
      if (!to) continue;
      if (role.sets) b.edge(ownerKey, to, e.kind, { label: role.label, broken: !e.resolved });
      else b.edge(to, ownerKey, e.kind, { label: role.label, broken: !e.resolved });
    }
    for (const e of m.edgesFrom(ownerKey, 'inputTransformation', 'outputTransformation', 'validationProfile', 'displayControl')) {
      const to = b.target(e);
      if (to) b.edge(ownerKey, to, e.kind, { label: PROFILE_DEPENDENCIES[e.kind], broken: !e.resolved });
    }
  };
  claimsOf(focus.key);
  // Included profiles contribute their claims too.
  const seen = new Set([focus.key]);
  const walk = (key: string) => {
    for (const inc of m.targets(key, 'includes')) {
      if (seen.has(inc.key)) continue;
      seen.add(inc.key);
      const k = b.node(inc);
      if (!k) continue;
      b.edge(key, k, 'includes', { label: 'includes' });
      claimsOf(k);
      walk(k);
    }
  };
  walk(focus.key);
}

// ---------------------------------------------------------------- builder

class Builder {
  readonly nodes = new Map<string, ViewNode>();
  readonly edges: ViewEdge[] = [];
  hidden = 0;
  private readonly edgeIds = new Set<string>();

  constructor(private readonly m: ModelIndex) {}

  /** Adds a card for a graph node (once). Returns its key, or undefined when the view is full. */
  node(n: GraphNode, extra: Partial<ViewNode> = {}): string | undefined {
    const existing = this.nodes.get(n.key);
    if (existing) {
      if (extra.focus) existing.focus = true;
      return n.key;
    }
    if (this.nodes.size >= MAX_NODES) {
      this.hidden++;
      return undefined;
    }
    const rows = extra.rows ?? defaultRows(this.m, n);
    const rolledUp = n.kind === 'policy' || n.kind === 'journey' || n.kind === 'subJourney' || n.kind === 'step';
    this.nodes.set(n.key, {
      key: n.key,
      kind: n.kind,
      missing: false,
      title: nodeTitle(n),
      subtitle: defaultSubtitle(n),
      issues: this.m.counts(n.key, rolledUp),
      drill: drillFor(n),
      width: 240,
      ...extra,
      rows,
      height: CARD_BASE_HEIGHT + rows.length * ROW_HEIGHT,
    });
    return n.key;
  }

  /** A card for an edge's target: the real node, or a red placeholder when it is missing. */
  target(e: GraphEdge, extra: Partial<ViewNode> = {}): string | undefined {
    if (e.resolved) {
      const n = this.m.nodes.get(e.to);
      return n ? this.node(n, extra) : undefined;
    }
    return this.missing(e);
  }

  missing(e: GraphEdge): string | undefined {
    const key = `missing:${e.to}`;
    if (this.nodes.has(key)) return key;
    if (this.nodes.size >= MAX_NODES) {
      this.hidden++;
      return undefined;
    }
    const kind = e.to.slice(0, e.to.indexOf(':')) as NodeKind;
    this.nodes.set(key, {
      key,
      kind,
      missing: true,
      title: e.targetId ?? e.to,
      subtitle: `${KIND_LABEL[kind] ?? 'Item'} · not defined`,
      rows: [],
      issues: { error: 1, warning: 0, info: 0 },
      width: 240,
      height: CARD_BASE_HEIGHT,
    });
    return key;
  }

  edge(from: string, to: string, kind: ViewEdge['kind'], opts: Partial<ViewEdge> = {}) {
    if (!this.nodes.has(from) || !this.nodes.has(to) || from === to) return;
    const id = `${from}->${to}:${kind}:${opts.label ?? ''}`;
    if (this.edgeIds.has(id)) return;
    this.edgeIds.add(id);
    this.edges.push({ id, from, to, kind, ...opts });
  }
}

function defaultSubtitle(n: GraphNode): string {
  switch (n.kind) {
    case 'technicalProfile':
      return [KIND_LABEL[n.kind], protocolText(n)].filter(Boolean).join(' · ');
    case 'claim':
      return [KIND_LABEL[n.kind], n.props.DataType].filter(Boolean).join(' · ');
    case 'claimsTransformation':
      return [KIND_LABEL[n.kind], n.props.TransformationMethod].filter(Boolean).join(' · ');
    case 'step':
      return n.props.Type ?? KIND_LABEL[n.kind];
    default:
      return KIND_LABEL[n.kind];
  }
}

function defaultRows(m: ModelIndex, n: GraphNode): CardRow[] {
  if (n.kind === 'technicalProfile' || n.kind === 'claimsTransformation') {
    const count = (kind: EdgeKind) => m.edgesFrom(n.key, kind).length;
    const parts = [
      [count('inputClaim'), 'in'],
      [count('outputClaim'), 'out'],
      [count('persistedClaim'), 'persisted'],
    ]
      .filter(([c]) => c)
      .map(([c, w]) => `${c} ${w}`);
    return parts.length ? [{ text: `Claims: ${parts.join(' · ')}`, tone: 'muted' }] : [];
  }
  if (n.kind === 'claim' && n.label && n.label !== n.id) return [{ text: n.label, tone: 'muted' }];
  return [];
}

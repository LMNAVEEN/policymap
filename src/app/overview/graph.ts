import type { GraphNode } from '../../core/policy';
import type { Impact } from '../../core/edit/impact';
import type { ModelIndex } from '../model/ModelIndex';
import { nodeTitle } from '../views/text';

/**
 * The 3D overview: policies and journeys in space. Steps and the technical profiles they run
 * are added only for the journey in focus, so the scene stays small and smooth.
 */

export type Tier = 'policy' | 'journey' | 'detail';
export type Status = 'error' | 'warning' | 'ok';

export interface OverviewNode {
  id: string;
  tier: Tier;
  label: string;
  /** "Policy", "Journey", "Step 3", … for the hover text. */
  kindText: string;
  status: Status;
  /** For details: the journey they belong to, so they start next to it. */
  near?: string;
}

export type LinkKind = 'base' | 'starts' | 'defines' | 'subJourney' | 'step' | 'runs';

export interface OverviewLink {
  id: string;
  source: string;
  target: string;
  kind: LinkKind;
  broken: boolean;
}

export interface Overview {
  nodes: OverviewNode[];
  links: OverviewLink[];
  /** The journey whose details are shown. */
  focus?: string;
}

/** Above this many details the focused journey shows only its steps. */
export const MAX_DETAILS = 60;

export function overviewOf(m: ModelIndex, focusKey?: string): Overview {
  const nodes = new Map<string, OverviewNode>();
  const links = new Map<string, OverviewLink>();
  const link = (source: string, target: string, kind: LinkKind, broken = false) => {
    if (source === target || !nodes.has(source) || !nodes.has(target)) return;
    const id = `${kind}:${source}->${target}`;
    if (!links.has(id)) links.set(id, { id, source, target, kind, broken });
  };
  const add = (n: GraphNode, tier: Tier, kindText: string, near?: string) =>
    nodes.set(n.key, { id: n.key, tier, label: n.kind === 'step' ? kindText : nodeTitle(n), kindText, status: statusOf(m, n.key, tier !== 'detail'), near });

  const all = [...m.nodes.values()];
  for (const n of all) if (n.kind === 'policy') add(n, 'policy', 'Policy');
  for (const n of all) if (n.kind === 'journey' || n.kind === 'subJourney') add(n, 'journey', n.kind === 'journey' ? 'User journey' : 'Sub journey');

  for (const n of all) {
    if (n.kind === 'policy') {
      for (const e of m.edgesFrom(n.key, 'basePolicy')) {
        if (e.resolved) link(e.to, n.key, 'base');
        else {
          // A missing base policy is shown as a red stand-in, so the break is visible.
          const id = e.to;
          if (!nodes.has(id)) nodes.set(id, { id, tier: 'policy', label: e.targetId ?? id, kindText: 'Missing policy', status: 'error' });
          link(id, n.key, 'base', true);
        }
      }
      for (const e of m.edgesFrom(n.key, 'defaultJourney', 'endpointJourney')) if (e.resolved) link(n.key, e.to, 'starts');
    } else if (n.kind === 'journey' || n.kind === 'subJourney') {
      // The policy that first defines the journey holds it.
      const holder = n.fragments[0]?.policyId;
      if (holder) link(`policy:${holder}`, n.key, 'defines');
      for (const step of m.stepsOf(n.key)) {
        for (const e of m.edgesFrom(step.key, 'subJourney')) if (e.resolved) link(n.key, e.to, 'subJourney');
      }
    }
  }

  const focus = focusKey ? journeyFor(m, focusKey) : undefined;
  if (focus) {
    let count = 0;
    let previous = focus;
    const steps = m.stepsOf(focus);
    for (const step of steps) {
      if (count++ >= MAX_DETAILS) break;
      add(step, 'detail', `Step ${step.id}`, focus);
      link(previous, step.key, 'step');
      previous = step.key;
    }
    for (const step of steps) {
      if (!nodes.has(step.key)) continue;
      for (const tp of runsOf(m, step.key)) {
        if (!nodes.has(tp.key)) {
          if (count++ >= MAX_DETAILS) break;
          add(tp, 'detail', 'Technical profile', focus);
        }
        link(step.key, tp.key, 'runs');
      }
    }
  }

  return { nodes: [...nodes.values()], links: [...links.values()], focus };
}

/** The journey a key belongs to, if it is a journey or lies inside one. */
export function journeyFor(m: ModelIndex, key: string): string | undefined {
  const node = m.nodes.get(key);
  if (!node) return undefined;
  if (node.kind === 'journey' || node.kind === 'subJourney') return node.key;
  return m.journeyOf(key)?.key;
}

/** Technical profiles a step runs: its exchanges' profiles and the token issuer. */
function runsOf(m: ModelIndex, stepKey: string): GraphNode[] {
  const out: GraphNode[] = [...m.targets(stepKey, 'issuer')];
  for (const ex of m.targets(stepKey, 'hasExchange')) out.push(...m.targets(ex.key, 'invokesProfile'));
  return out;
}

function statusOf(m: ModelIndex, key: string, rolledUp: boolean): Status {
  const c = m.counts(key, rolledUp);
  return c.error ? 'error' : c.warning ? 'warning' : 'ok';
}

/** Where a model node shows in the overview: itself, else the journey it is in, else its policy. */
export function placeOf(m: ModelIndex, shown: Set<string>, key: string): string | undefined {
  const seen = new Set<string>();
  for (let k: string | undefined = key; k && !seen.has(k); ) {
    if (shown.has(k)) return k;
    seen.add(k);
    const journey: GraphNode | undefined = m.nodes.has(k) ? m.journeyOf(k) : undefined;
    k = journey && !seen.has(journey.key) ? journey.key : m.containerOf(k);
  }
  return undefined;
}

export interface Pulse {
  /** Overview nodes the break reaches. */
  nodes: string[];
  /** The way the red pulse travels, from the broken item towards what depends on it. */
  links: { id: string; source: string; target: string; depth: number }[];
}

/**
 * Lays an impact onto the overview. Each dependency edge `a->b` (a needs b) becomes a hop from
 * where b shows to where a shows; hops inside one overview node vanish. Depth counts hops
 * from the broken item, so the pulse can travel outwards.
 */
export function pulseOf(m: ModelIndex, overview: Overview, impact: Impact): Pulse {
  const shown = new Set(overview.nodes.map((n) => n.id));
  const place = (k: string) => placeOf(m, shown, k);
  const hit = new Set<string>();
  for (const k of impact.nodes) {
    const p = place(k);
    if (p) hit.add(p);
  }
  const hops = new Map<string, Set<string>>();
  for (const edge of impact.edges) {
    const [from, to] = edge.split('->') as [string, string];
    const a = place(from);
    const b = place(to);
    if (!a || !b || a === b) continue;
    let set = hops.get(b);
    if (!set) hops.set(b, (set = new Set()));
    set.add(a);
  }
  // Breadth first from the places nothing leads into: where the break starts.
  const reached = new Set([...hops.values()].flatMap((s) => [...s]));
  const starts = [...hit].filter((p) => !reached.has(p));
  const depth = new Map<string, number>();
  const queue = starts.length ? starts : [...hit].slice(0, 1);
  for (const s of queue) depth.set(s, 0);
  const links: Pulse['links'] = [];
  let i = 0;
  const visit = () => {
    for (; i < queue.length; i++) {
      const at = queue[i]!;
      for (const next of hops.get(at) ?? []) {
        links.push({ id: `pulse:${at}->${next}`, source: at, target: next, depth: depth.get(at)! });
        if (!depth.has(next)) {
          depth.set(next, depth.get(at)! + 1);
          queue.push(next);
        }
      }
    }
  };
  visit();
  // A cycle with no way in: start it too.
  for (const b of hops.keys()) {
    if (depth.has(b)) continue;
    depth.set(b, 0);
    queue.push(b);
    visit();
  }
  return { nodes: [...hit], links };
}

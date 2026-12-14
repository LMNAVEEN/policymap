import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import ForceGraph3D from 'react-force-graph-3d';
import type { ForceGraphMethods, LinkObject, NodeObject } from 'react-force-graph-3d';
import SpriteText from 'three-spritetext';
import type { ModelIndex } from '../model/ModelIndex';
import { useMap } from '../state/store';
import { nodeTitle } from '../views/text';
import { setOverviewCapture } from './capture';
import { journeyFor, overviewOf, placeOf, pulseOf } from './graph';
import type { LinkKind, OverviewLink, OverviewNode } from './graph';

/*
 * The 3D overview. Policies sit on top, each below the policy it builds on; journeys below them.
 * The journey in focus opens into its steps and the technical profiles they run. Nothing here
 * edits: the 2D map does that. Colours follow the app: soft white and grey, ice blue for what
 * is selected, red only for breakage, amber only for warnings.
 */

const COLOR = {
  policy: '#e8eaed',
  journey: '#b9c0c9',
  detail: '#7d8590',
  accent: '#8ecae6',
  error: '#e5484d',
  warning: '#f5a524',
  link: '#4a515c',
  linkStrong: '#6b727c',
  background: '#1c1f24',
};

const SIZE = { policy: 3, journey: 2, detail: 0.6 } as const;
const REL_SIZE = 4;
const LEVEL_GAP = 45;

type N = NodeObject<OverviewNode & { ty: number }>;
type L = LinkObject<N, Omit<OverviewLink, 'kind'> & { kind: LinkKind | 'pulse'; depth?: number }>;

export default function Overview3D() {
  const model = useMap((s) => s.model)!;
  const selected = useMap((s) => s.selected);
  const centerRequest = useMap((s) => s.centerRequest);
  const guide = useMap((s) => s.guide);
  const reduced = useMap((s) => s.reducedMotion);
  const { jumpTo, select } = useMap.getState();

  const fg = useRef<ForceGraphMethods<N, L> | undefined>(undefined);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hovered, setHovered] = useState<string>();
  const [camera, setCamera] = useState<string>();
  const [ready, setReady] = useState(false);

  // The journey in focus follows the selection; selecting a policy closes it.
  const lastFocus = useRef<string | undefined>(undefined);
  const focus = useMemo(() => {
    const key = selected?.replace(/^missing:/, '');
    const journey = key ? journeyFor(model, key) : undefined;
    if (journey) lastFocus.current = journey;
    else if (key && model.nodes.get(key)?.kind === 'policy') lastFocus.current = undefined;
    if (lastFocus.current && !model.nodes.has(lastFocus.current)) lastFocus.current = undefined;
    return lastFocus.current;
  }, [model, selected]);

  const overview = useMemo(() => overviewOf(model, focus), [model, focus]);
  const pulse = useMemo(() => (guide?.impact.nodes.length ? pulseOf(model, overview, guide.impact) : undefined), [model, overview, guide]);

  // Keep where things were: earlier nodes stay put, new details start beside their journey.
  const previous = useRef<{ nodes: N[]; links: L[] } | undefined>(undefined);
  const data = useMemo(() => {
    const old = new Map((previous.current?.nodes ?? []).map((n) => [n.id as string, n]));
    const levels = levelsOf(model, overview.nodes);
    const nodes: N[] = overview.nodes.map((n) => {
      // Each item keeps the height of its layer; only its place across the layer is laid out.
      const ty = -levels.get(n.id)! * LEVEL_GAP;
      const node: N = { ...n, ty, y: ty, fy: ty };
      const before = old.get(n.id);
      if (before?.x !== undefined) {
        Object.assign(node, { x: before.x, z: before.z });
        if (n.tier !== 'detail') Object.assign(node, { fx: before.x, fz: before.z });
      } else if (n.near) {
        const home = old.get(n.near);
        if (home?.x !== undefined) {
          const [dx, , dz] = jitter(n.id);
          Object.assign(node, { x: home.x + dx, z: home.z! + dz });
        }
      }
      return node;
    });
    const pair = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
    const pulsed = new Set((pulse?.links ?? []).map((l) => pair(l.source, l.target)));
    const links: L[] = [
      ...overview.links.filter((l) => !pulsed.has(pair(l.source, l.target))).map((l) => ({ ...l })),
      ...(pulse?.links ?? []).map((l) => ({ id: l.id, source: l.source, target: l.target, kind: 'pulse' as const, broken: true, depth: l.depth })),
    ];
    return { nodes, links };
  }, [model, overview, pulse]);
  useEffect(() => {
    previous.current = data;
  }, [data]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }));
    ro.observe(el);
    setSize({ width: el.clientWidth, height: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // Forces: items spread out across their layer.
  const forcesSet = useRef(false);
  useEffect(() => {
    const g = fg.current;
    if (!g || forcesSet.current || !size.width) return;
    forcesSet.current = true;
    // Details push each other less, so they stay close to their journey.
    (g.d3Force('charge') as unknown as { strength(v: (n: N) => number): void } | undefined)?.strength((n) => (n.tier === 'detail' ? -25 : -120));
    (g.d3Force('link') as unknown as { distance(v: number): void } | undefined)?.distance(36);
    g.d3ReheatSimulation();
  }, [size.width]);

  /** Frames a group of items, never closer than a comfortable distance. */
  const frame = useCallback(
    (ids: Set<string>, ms: number) => {
      const list = data.nodes.filter((n) => ids.has(n.id as string) && n.x !== undefined);
      if (!list.length || !fg.current) return;
      const c = { x: 0, y: 0, z: 0 };
      for (const n of list) {
        c.x += n.x! / list.length;
        c.y += n.y! / list.length;
        c.z += n.z! / list.length;
      }
      const radius = Math.max(...list.map((n) => Math.hypot(n.x! - c.x, n.y! - c.y, n.z! - c.z)));
      // Far enough that the whole group fits the camera's view, with a margin.
      const fov = ((fg.current.camera() as unknown as { fov?: number }).fov ?? 40) * (Math.PI / 180);
      const distance = Math.max(160, (radius * 1.25) / Math.tan(fov / 2));
      fg.current.cameraPosition({ x: c.x, y: c.y + distance * 0.15, z: c.z + distance }, c, ms);
    },
    [data],
  );

  /** Flies the camera to sit in front of an item. */
  const pending = useRef<string | undefined>(undefined);
  const settle = useRef<string | undefined>(undefined);
  const flyTo = useCallback(
    (id: string) => {
      const n = data.nodes.find((x) => x.id === id);
      if (!n || n.x === undefined || !fg.current) {
        pending.current = id;
        return;
      }
      pending.current = undefined;
      setCamera(id);
      if (id === focus) {
        // A journey in focus: show it with its steps and the profiles they run, again once they settle.
        settle.current = id;
        frame(new Set(data.nodes.filter((x) => x.id === id || x.near === id).map((x) => x.id as string)), reduced ? 0 : 1000);
        return;
      }
      const distance = n.tier === 'detail' ? 110 : 170;
      fg.current.cameraPosition({ x: n.x, y: n.y! + 20, z: n.z! + distance }, { x: n.x, y: n.y!, z: n.z! }, reduced ? 0 : 1000);
      setCamera(id);
    },
    [data, reduced, focus, frame],
  );

  // Search, the lists and the details panel ask for an item: fly to where it shows.
  const handled = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!centerRequest || handled.current === centerRequest.nonce) return;
    handled.current = centerRequest.nonce;
    const place = placeOf(model, new Set(data.nodes.map((n) => n.id as string)), centerRequest.key);
    if (place) flyTo(place);
  }, [centerRequest, data, model, flyTo]);

  // A new break: frame everything it reaches.
  const framed = useRef<typeof guide>(undefined);
  useEffect(() => {
    if (!guide || !pulse || framed.current === guide || !ready) return;
    framed.current = guide;
    const hit = new Set(pulse.nodes);
    const t = setTimeout(() => frame(hit, reduced ? 0 : 1000), 60);
    return () => clearTimeout(t);
  }, [guide, pulse, ready, reduced, frame]);

  // The red pulse travels outwards from the break, hop by hop, again and again.
  useEffect(() => {
    if (reduced || !pulse?.links.length) return;
    const pulseLinks = data.links.filter((l) => l.kind === 'pulse');
    const timers: number[] = [];
    const wave = () => {
      for (const l of pulseLinks) timers.push(window.setTimeout(() => fg.current?.emitParticle(l), (l.depth ?? 0) * 450));
    };
    const start = window.setTimeout(wave, 300);
    const every = window.setInterval(wave, 2400);
    return () => {
      clearTimeout(start);
      clearInterval(every);
      timers.forEach(clearTimeout);
    };
  }, [data, pulse, reduced]);

  // Export draws the scene once more and copies it at once, while the picture is still there.
  useEffect(() => {
    setOverviewCapture(() => {
      const g = fg.current;
      if (!g) return Promise.resolve(null);
      const renderer = g.renderer();
      renderer.render(g.scene(), g.camera());
      return new Promise((resolve) => renderer.domElement.toBlob(resolve, 'image/png'));
    });
    return () => setOverviewCapture(undefined);
  }, []);

  const onStop = () => {
    if (!ready) {
      setReady(true);
      if (!camera && !pending.current) frame(new Set(data.nodes.map((n) => n.id as string)), 0);
    }
    if (pending.current) flyTo(pending.current);
    else if (settle.current && settle.current === focus) {
      const id = settle.current;
      settle.current = undefined;
      frame(new Set(data.nodes.filter((x) => x.id === id || x.near === id).map((x) => x.id as string)), reduced ? 0 : 600);
    }
  };

  const hit = useMemo(() => new Set(pulse?.nodes ?? []), [pulse]);
  const colorOf = (n: N) => {
    if (n.id === selected || n.id === hovered) return COLOR.accent;
    if (hit.has(n.id as string) || n.status === 'error') return COLOR.error;
    if (n.status === 'warning') return COLOR.warning;
    if (n.id === focus) return COLOR.accent;
    return COLOR[n.tier];
  };

  const label = useCallback((n: N) => {
    const text = new SpriteText(n.label, n.tier === 'policy' ? 3.4 : n.tier === 'journey' ? 3 : 2.2, n.tier === 'detail' ? '#9aa0a8' : COLOR.policy);
    text.fontFace = 'system-ui, Segoe UI, sans-serif';
    text.material.depthWrite = false;
    text.position.set(0, -(Math.cbrt(SIZE[n.tier]) * REL_SIZE + 3.5), 0);
    return text;
  }, []);

  const pulseCount = pulse?.links.length ?? 0;
  return (
    <div
      ref={box}
      className="overview"
      data-testid="overview"
      data-nodes={data.nodes.length}
      data-focus={focus ?? ''}
      data-pulse={pulseCount}
      data-camera={camera ?? ''}
      data-ready={ready}
    >
      {size.width > 0 && (
        <ForceGraph3D<N, L>
          ref={fg}
          width={size.width}
          height={size.height}
          graphData={data}
          controlType="orbit"
          backgroundColor={COLOR.background}
          showNavInfo={false}
          enableNodeDrag={false}
          nodeRelSize={REL_SIZE}
          nodeVal={(n) => SIZE[n.tier]}
          nodeColor={colorOf}
          nodeOpacity={0.95}
          nodeResolution={16}
          nodeLabel={(n) => `<div class="ov-tip"><b>${esc(n.label)}</b><br>${esc(n.kindText)}${n.status !== 'ok' ? ` · ${n.status === 'error' ? 'has errors' : 'has warnings'}` : ''}</div>`}
          nodeThreeObject={label}
          nodeThreeObjectExtend
          linkColor={(l) => (l.broken ? COLOR.error : l.kind === 'starts' || l.kind === 'step' ? COLOR.linkStrong : COLOR.link)}
          linkWidth={(l) => (l.kind === 'pulse' ? 1.2 : 0)}
          linkOpacity={0.55}
          linkLabel={(l) => esc(LINK_TEXT[l.kind])}
          linkDirectionalArrowLength={(l) => (l.kind === 'base' || l.kind === 'starts' || l.kind === 'step' ? 3 : 0)}
          linkDirectionalArrowRelPos={1}
          linkDirectionalArrowColor={(l) => (l.broken ? COLOR.error : COLOR.linkStrong)}
          linkDirectionalParticleSpeed={0.018}
          linkDirectionalParticleWidth={3}
          linkDirectionalParticleColor={() => COLOR.error}
          warmupTicks={reduced ? 300 : 80}
          cooldownTicks={reduced ? 0 : Infinity}
          cooldownTime={reduced ? 0 : 2500}
          onEngineStop={onStop}
          onEngineTick={() => pending.current && flyTo(pending.current)}
          onNodeHover={(n) => setHovered(n ? (n.id as string) : undefined)}
          onNodeClick={(n) => {
            const id = n.id as string;
            if (model.nodes.has(id)) jumpTo(id);
            else {
              select(`missing:${id}`);
              flyTo(id);
            }
          }}
          onBackgroundClick={() => select(undefined)}
        />
      )}
      <OverviewList nodes={overview.nodes} focus={focus} selected={selected} />
      {guide && <BreakPanel />}
      {!ready && <div className="ov-loading">Arranging the overview…</div>}
    </div>
  );
}

const LINK_TEXT: Record<LinkKind | 'pulse', string> = {
  base: 'builds on',
  starts: 'starts this journey',
  defines: 'holds this journey',
  subJourney: 'invokes this sub journey',
  step: 'next step',
  runs: 'runs',
  pulse: 'breaks this',
};

/** Policies above the policies they build on; journeys below all policies; details below their journey. */
function levelsOf(m: ModelIndex, nodes: OverviewNode[]): Map<string, number> {
  const levels = new Map<string, number>();
  let deepest = 0;
  for (const n of nodes) {
    if (n.tier !== 'policy') continue;
    const id = m.nodes.get(n.id)?.id;
    const chain = id ? m.policies.get(id)?.chain.length ?? 1 : 1;
    levels.set(n.id, chain - 1);
    deepest = Math.max(deepest, chain - 1);
  }
  const journeyLevel = deepest + 1.6;
  for (const n of nodes) {
    if (n.tier === 'journey') levels.set(n.id, journeyLevel);
    else if (n.tier === 'detail') levels.set(n.id, journeyLevel + (n.id.startsWith('step:') ? 1.2 : 2.1));
  }
  return levels;
}

/** A small fixed offset from an id, so new details do not all start on one spot. */
function jitter(id: string): [number, number, number] {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  const f = (shift: number) => (((h >>> shift) & 0xff) / 255 - 0.5) * 30;
  return [f(0), f(8), f(16)];
}

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** The same items as a list: readable without the picture, and a quick way to fly anywhere. */
function OverviewList({ nodes, focus, selected }: { nodes: OverviewNode[]; focus?: string; selected?: string }) {
  const { jumpTo, editIn2d } = useMap.getState();
  const model = useMap((s) => s.model)!;
  const policies = nodes.filter((n) => n.tier === 'policy');
  const journeys = nodes.filter((n) => n.tier === 'journey');
  const steps = focus ? model.stepsOf(focus).filter((s) => nodes.some((n) => n.id === s.key)) : [];
  const item = (key: string, text: string, status: OverviewNode['status'], depth = 0) => (
    <li key={key}>
      <button
        className={`ov-item${key === selected ? ' current' : ''}`}
        style={depth ? { paddingLeft: 10 + depth * 14 } : undefined}
        onClick={() => (model.nodes.has(key) ? jumpTo(key) : undefined)}
        aria-current={key === selected ? 'true' : undefined}
        data-testid="ov-item"
        data-key={key}
      >
        <span className={`ov-dot ${status}`} />
        {text}
      </button>
    </li>
  );
  return (
    <nav className="ov-list" aria-label="Items in the 3D overview">
      <div className="ov-hint">Drag to turn · scroll to zoom · click an item to fly to it</div>
      <h3>Policies</h3>
      <ul>{policies.map((n) => item(n.id, n.label, n.status))}</ul>
      <h3>Journeys</h3>
      <ul>
        {journeys.map((n) => [
          item(n.id, n.label, n.status),
          ...(n.id === focus ? steps.map((s) => item(s.key, nodeTitle(s), nodes.find((x) => x.id === s.key)!.status, 1)) : []),
        ])}
      </ul>
      <div className="ov-legend" aria-hidden>
        <span><span className="ov-dot error" />breaks</span>
        <span><span className="ov-dot warning" />warnings</span>
        <span><span className="ov-dot current" />selected</span>
      </div>
      <button className="button primary ov-edit" onClick={() => editIn2d(selected?.startsWith('missing:') ? undefined : selected)} data-testid="ov-edit">
        Edit in the 2D map
      </button>
    </nav>
  );
}

/** What a break reaches, beside the pulse that shows it. */
function BreakPanel() {
  const guide = useMap((s) => s.guide)!;
  const model = useMap((s) => s.model)!;
  const { editIn2d, closeGuide } = useMap.getState();
  const errors = guide.issues.filter((i) => i.severity === 'error');
  const journeys = guide.impact.journeys.map((k) => model.nodes.get(k)?.id ?? k);
  const policies = guide.impact.policies.map((k) => model.nodes.get(k)?.id ?? k);
  return (
    <section className="ov-guide" data-testid="ov-guide" aria-live="polite">
      <h3>{guide.title}</h3>
      {errors.length > 0 ? (
        <p>
          The red pulse runs from the break to what depends on it.{' '}
          {journeys.length ? `It reaches ${count(journeys.length, 'journey')}: ${journeys.join(', ')}` : 'No journey depends on it'}
          {policies.length ? `, started by ${count(policies.length, 'policy', 'policies')}: ${policies.join(', ')}.` : '.'}
        </p>
      ) : (
        <p>{guide.issues[0]?.message}</p>
      )}
      <div className="ov-guide-actions">
        <button className="button primary" onClick={() => editIn2d(guide.anchor)} data-testid="ov-fix">
          Fix in the 2D map
        </button>
        <button onClick={closeGuide}>Close</button>
      </div>
    </section>
  );
}

const count = (n: number, one: string, many = `${one}s`) => (n === 1 ? `one ${one}` : `${n} ${many}`);

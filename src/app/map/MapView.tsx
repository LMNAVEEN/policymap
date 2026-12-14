import { Background, Controls, MarkerType, Panel, ReactFlow, ReactFlowProvider, useReactFlow } from '@xyflow/react';
import type { NodeMouseHandler } from '@xyflow/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { currentView, useMap } from '../state/store';
import { buildView } from '../views/buildView';
import type { View } from '../views/types';
import { CardNode } from './CardNode';
import type { CardFlowNode } from './CardNode';
import { LabeledEdge } from './LabeledEdge';
import type { LabelAt, LabeledFlowEdge } from './LabeledEdge';
import { layoutView } from './layout';

const nodeTypes = { card: CardNode };
const edgeTypes = { labeled: LabeledEdge };

const COLORS = {
  edge: '#5c6470',
  accent: '#8ecae6',
  error: '#e5484d',
  label: '#9aa0a8',
};

export function MapView() {
  return (
    <ReactFlowProvider>
      <Flow />
    </ReactFlowProvider>
  );
}

/** Below this zoom, card text is too small to read. */
const READABLE_ZOOM = 0.7;
const MAX_OPEN_ZOOM = 1.1;
const PAD = 32;

/**
 * Where the camera starts on a view: the whole view if it fits at a readable size,
 * otherwise readable and at the start of the flow (top for journeys, left for profiles).
 */
function openingViewport(laidOut: { view: View; nodes: CardFlowNode[] }, width: number, height: number) {
  const ns = laidOut.nodes;
  const minX = Math.min(...ns.map((n) => n.position.x));
  const minY = Math.min(...ns.map((n) => n.position.y));
  const maxX = Math.max(...ns.map((n) => n.position.x + (n.width ?? 0)));
  const maxY = Math.max(...ns.map((n) => n.position.y + (n.height ?? 0)));
  const fitX = (width - 2 * PAD) / Math.max(1, maxX - minX);
  const fitY = (height - 2 * PAD) / Math.max(1, maxY - minY);
  const zoom = Math.max(READABLE_ZOOM, Math.min(fitX, fitY, MAX_OPEN_ZOOM));
  // Centre along an axis when the view fits on it; otherwise start at its beginning.
  const place = (size: number, from: number, to: number) =>
    (to - from) * zoom <= size - 2 * PAD ? (size - (to - from) * zoom) / 2 - from * zoom : PAD - from * zoom;
  return { x: place(width, minX, maxX), y: place(height, minY, maxY), zoom };
}

function Flow() {
  const wrapper = useRef<HTMLDivElement>(null);
  const model = useMap((s) => s.model)!;
  const state = useMap(currentView);
  const selected = useMap((s) => s.selected);
  const centerRequest = useMap((s) => s.centerRequest);
  const reducedMotion = useMap((s) => s.reducedMotion);
  const { select, drill } = useMap.getState();
  const flow = useReactFlow();

  const view = useMemo(() => buildView(model, state), [model, state]);
  const [laidOut, setLaidOut] = useState<{ view: View; nodes: CardFlowNode[] } | null>(null);

  // Lay out each new view off the render path; ignore results for views already replaced.
  useEffect(() => {
    let current = true;
    layoutView(view).then((positions) => {
      if (!current) return;
      const nodes: CardFlowNode[] = view.nodes.map((card) => ({
        id: card.key,
        type: 'card',
        position: positions.get(card.key) ?? { x: 0, y: 0 },
        width: card.width,
        height: card.height,
        data: { card, direction: view.direction, selected: false, dimmed: false },
      }));
      setLaidOut({ view, nodes });
    });
    return () => {
      current = false;
    };
  }, [view]);

  const nodes = useMemo(
    () => laidOut?.nodes.map((n) => (n.id === selected ? { ...n, data: { ...n.data, selected: true } } : n)) ?? [],
    [laidOut, selected],
  );

  const edges = useMemo<LabeledFlowEdge[]>(() => {
    const viewEdges = laidOut?.view.edges ?? [];
    const into = new Map<string, number>();
    const outOf = new Map<string, number>();
    for (const e of viewEdges) {
      into.set(e.to, (into.get(e.to) ?? 0) + 1);
      outOf.set(e.from, (outOf.get(e.from) ?? 0) + 1);
    }
    return viewEdges.map((e) => {
      const touchesSelected = selected !== undefined && (e.from === selected || e.to === selected);
      const color = e.broken ? COLORS.error : touchesSelected ? COLORS.accent : COLORS.edge;
      // Put the label at the end no other edge shares.
      const labelAt: LabelAt = into.get(e.to) === 1 ? 'target' : outOf.get(e.from) === 1 ? 'source' : 'middle';
      return {
        id: e.id,
        source: e.from,
        target: e.to,
        type: 'labeled',
        label: e.label,
        data: { labelAt, broken: !!e.broken },
        style: { stroke: color, strokeWidth: touchesSelected ? 2 : 1.4, strokeDasharray: e.dashed || e.broken ? '5 4' : undefined },
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
      };
    });
  }, [laidOut, selected]);

  // Move the camera once the new cards are on screen: to a requested node, or to fit the view.
  // Only when the view (or the loaded files) change, so a schema result arriving later
  // does not pull the camera away from where the user panned.
  const loadId = useMap((s) => s.loadId);
  const lastCamera = useRef<string>('');
  useEffect(() => {
    if (!laidOut) return;
    const target = centerRequest && laidOut.nodes.find((n) => n.id === centerRequest.key);
    const id = target ? `center:${centerRequest!.nonce}` : `fit:${loadId}:${JSON.stringify(laidOut.view.state)}`;
    if (lastCamera.current === id) return;
    lastCamera.current = id;
    const duration = reducedMotion ? 0 : 450;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (target) {
          flow.setCenter(target.position.x + (target.width ?? 240) / 2, target.position.y + (target.height ?? 60) / 2, { zoom: 1.1, duration });
        } else if (wrapper.current) {
          flow.setViewport(openingViewport(laidOut, wrapper.current.clientWidth, wrapper.current.clientHeight), { duration });
        }
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [laidOut, centerRequest, reducedMotion, flow, loadId]);

  const onNodeClick: NodeMouseHandler<CardFlowNode> = (_, node) => select(node.id);
  const onNodeDoubleClick: NodeMouseHandler<CardFlowNode> = (_, node) => {
    if (node.data.card.drill) drill(node.data.card.drill);
  };

  return (
    <div ref={wrapper} style={{ position: 'absolute', inset: 0 }}>
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodeClick={onNodeClick}
      onNodeDoubleClick={onNodeDoubleClick}
      onPaneClick={() => select(undefined)}
      nodesDraggable={false}
      nodesConnectable={false}
      zoomOnDoubleClick={false}
      minZoom={0.15}
      maxZoom={2}
    >
      <Background gap={24} size={1} color="#2c313a" />
      <Controls showInteractive={false} />
      {view.hidden > 0 && (
        <Panel position="top-left" className="hidden-note">
          {view.hidden} more items not shown. Open an item to see its part of the map.
        </Panel>
      )}
    </ReactFlow>
    </div>
  );
}

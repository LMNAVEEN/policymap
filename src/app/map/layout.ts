import type { ELK } from 'elkjs/lib/elk-api';
import type { View } from '../views/types';

// ELK is large, so it loads on first use instead of delaying the first screen.
let elk: Promise<ELK> | undefined;
const getElk = () => (elk ??= import('elkjs/lib/elk.bundled.js').then((m) => new m.default()));

export type Positions = Map<string, { x: number; y: number }>;

/** Places a view's cards in layers along its direction (ELK "layered"). Views are small, so this takes milliseconds. */
export async function layoutView(view: View): Promise<Positions> {
  const graph = await (await getElk()).layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': view.direction,
      'elk.spacing.nodeNode': '36',
      'elk.layered.spacing.nodeNodeBetweenLayers': view.direction === 'DOWN' ? '64' : '110',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.separateConnectedComponents': 'true',
      'elk.spacing.componentComponent': '60',
    },
    children: view.nodes.map((n) => ({ id: n.key, width: n.width, height: n.height })),
    edges: view.edges.map((e) => ({ id: e.id, sources: [e.from], targets: [e.to] })),
  });
  const positions: Positions = new Map();
  for (const child of graph.children ?? []) positions.set(child.id, { x: child.x ?? 0, y: child.y ?? 0 });
  return positions;
}

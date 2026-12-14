import { BaseEdge, EdgeLabelRenderer, Position, getSmoothStepPath } from '@xyflow/react';
import type { Edge, EdgeProps } from '@xyflow/react';

export type LabelAt = 'source' | 'target' | 'middle';
export type LabeledEdgeData = { labelAt: LabelAt; broken: boolean };
export type LabeledFlowEdge = Edge<LabeledEdgeData, 'labeled'>;

/**
 * A right-angled edge whose label sits at the end that is not shared with other edges,
 * so labels on a common trunk do not pile up on each other.
 */
export function LabeledEdge(props: EdgeProps<LabeledFlowEdge>) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, style, markerEnd, label, data } = props;
  const [path, midX, midY] = getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, borderRadius: 8 });

  let transform: string;
  const at = data?.labelAt ?? 'middle';
  if (at === 'target') {
    transform =
      targetPosition === Position.Left
        ? `translate(-100%, -100%) translate(${targetX - 14}px, ${targetY - 2}px)`
        : `translate(6px, -100%) translate(${targetX}px, ${targetY - 6}px)`;
  } else if (at === 'source') {
    transform =
      sourcePosition === Position.Right
        ? `translate(0, -100%) translate(${sourceX + 10}px, ${sourceY - 2}px)`
        : `translate(6px, 0) translate(${sourceX}px, ${sourceY + 6}px)`;
  } else {
    transform = `translate(-50%, -50%) translate(${midX}px, ${midY}px)`;
  }

  return (
    <>
      <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} />
      {label && (
        <EdgeLabelRenderer>
          <div className={data?.broken ? 'edge-label broken' : 'edge-label'} style={{ transform }}>
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

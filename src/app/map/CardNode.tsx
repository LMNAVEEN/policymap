import { Handle, NodeToolbar, Position } from '@xyflow/react';
import type { Node, NodeProps } from '@xyflow/react';
import { motion } from 'motion/react';
import { memo } from 'react';
import { KIND_LABEL } from '../views/text';
import type { ViewNode } from '../views/types';
import { useMap } from '../state/store';
import { GuideCard } from '../edit/GuideCard';

export type CardData = {
  card: ViewNode;
  direction: 'DOWN' | 'RIGHT';
  selected: boolean;
  dimmed: boolean;
  /** Part of what the last edit broke: the broken item itself, or something that depends on it. */
  impact?: 'broken' | 'path';
  /** The guide card opens beside this card. */
  guide?: boolean;
  /** Where the simulated user is: this step ran, was skipped, failed, or is not revealed yet. */
  sim?: { status: 'ran' | 'skipped' | 'error' | 'end' | 'notReached' | 'hidden'; current: boolean; reason: string };
};

const SIM_TEXT = { ran: 'Runs', skipped: 'Skipped', error: 'Fails', end: 'Token', notReached: 'Not reached', hidden: '' } as const;
export type CardFlowNode = Node<CardData, 'card'>;

/** One item on the map: what it is, its name, a few rows of detail, and its problems. */
export const CardNode = memo(function CardNode({ data }: NodeProps<CardFlowNode>) {
  const { card, direction, selected, dimmed, impact, guide, sim } = data;
  const select = useMap((s) => s.select);
  const openGuide = useMap((s) => (guide ? s.guide : undefined));
  const state = card.issues.error ? 'has-error' : card.issues.warning ? 'has-warning' : '';
  const classes = ['card', state, card.missing && 'missing', card.focus && 'focus', selected && 'selected', dimmed && 'dimmed', impact && `impact ${impact}`, sim && `sim sim-${sim.status}`, sim?.current && 'sim-current'];
  const [target, source] = direction === 'DOWN' ? [Position.Top, Position.Bottom] : [Position.Left, Position.Right];

  return (
    <motion.div
      className={classes.filter(Boolean).join(' ')}
      style={{ width: card.width, minHeight: card.height }}
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: dimmed ? 0.45 : 1, scale: 1 }}
      transition={{ duration: 0.22, ease: 'easeOut' }}
      data-testid="card"
      data-key={card.key}
      data-state={state || 'ok'}
      data-impact={impact}
      data-sim={sim?.status}
      title={sim?.reason || undefined}
    >
      {sim && sim.status !== 'hidden' && <span className={`sim-pill ${sim.status}`}>{SIM_TEXT[sim.status]}</span>}
      {openGuide && (
        <NodeToolbar isVisible position={direction === 'DOWN' ? Position.Right : Position.Bottom} align="start" offset={16}>
          <GuideCard guide={openGuide} />
        </NodeToolbar>
      )}
      <Handle type="target" position={target} className="handle" isConnectable={false} />
      <div className="card-kind">
        <span>{card.missing ? 'Missing' : KIND_LABEL[card.kind]}</span>
        {(card.issues.error > 0 || card.issues.warning > 0) && (
          <span className="badges">
            {card.issues.error > 0 && <span className="badge error" title={`${card.issues.error} errors`}>{card.issues.error}</span>}
            {card.issues.warning > 0 && <span className="badge warning" title={`${card.issues.warning} warnings`}>{card.issues.warning}</span>}
          </span>
        )}
      </div>
      <div className="card-title" title={card.title}>{card.title}</div>
      {card.subtitle && <div className="card-subtitle" title={card.subtitle}>{card.subtitle}</div>}
      {card.rows.length > 0 && (
        <ul className="card-rows">
          {card.rows.map((row, i) => (
            <li
              key={i}
              className={['row', row.tone, row.target && 'link'].filter(Boolean).join(' ')}
              title={row.text}
              onClick={
                row.target
                  ? (e) => {
                      e.stopPropagation();
                      select(row.target);
                    }
                  : undefined
              }
            >
              {row.text}
            </li>
          ))}
        </ul>
      )}
      <Handle type="source" position={source} className="handle" isConnectable={false} />
    </motion.div>
  );
});

import type { EdgeKind, NodeKind } from '../../core/policy';
import type { IssueCounts } from '../model/ModelIndex';

/**
 * Zoom levels, from far to near. Each shows a small part of the model around one focus,
 * so the map never draws everything at once.
 */
export type ViewState =
  | { level: 'policies' }
  /** Journeys a policy can use, or all journeys. */
  | { level: 'journeys'; policy?: string }
  | { level: 'steps'; journey: string }
  /** Technical profiles of a step, or the neighbourhood of one profile, transformation, content definition or display control. */
  | { level: 'profiles'; focus: string }
  /** Claims of a technical profile or transformation, or everything that uses one claim. */
  | { level: 'claims'; focus: string };

export type Level = ViewState['level'];

export const LEVELS: Level[] = ['policies', 'journeys', 'steps', 'profiles', 'claims'];

export interface CardRow {
  text: string;
  /** A node to select when the row is clicked. */
  target?: string;
  tone?: 'muted' | 'accent' | 'error';
}

export interface ViewNode {
  /** Graph node key, or `missing:<key>` for a reference whose target does not exist. */
  key: string;
  kind: NodeKind;
  missing: boolean;
  title: string;
  subtitle?: string;
  rows: CardRow[];
  issues: IssueCounts;
  /** Where double-click takes you. */
  drill?: ViewState;
  /** The node the view is about. */
  focus?: boolean;
  width: number;
  height: number;
}

export interface ViewEdge {
  id: string;
  from: string;
  to: string;
  kind: EdgeKind | 'next';
  label?: string;
  /** Selection edges and optional paths are dashed. */
  dashed?: boolean;
  broken?: boolean;
}

export interface View {
  state: ViewState;
  nodes: ViewNode[];
  edges: ViewEdge[];
  direction: 'DOWN' | 'RIGHT';
  /** Items left out to keep the view readable. */
  hidden: number;
}

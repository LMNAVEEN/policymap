import type { ModelIndex } from '../model/ModelIndex';
import type { ViewState } from './types';

/** Breadcrumb text for a view. */
export function viewLabel(state: ViewState, m: ModelIndex): { level: string; label: string } {
  switch (state.level) {
    case 'policies':
      return { level: 'Map', label: 'Policies' };
    case 'journeys':
      return { level: 'Journeys', label: state.policy ? m.nodes.get(state.policy)?.id ?? '?' : 'All journeys' };
    case 'steps':
      return { level: 'Steps', label: m.nodes.get(state.journey)?.id ?? '?' };
    case 'profiles': {
      const n = m.nodes.get(state.focus);
      return { level: 'Profiles', label: n?.kind === 'step' ? `Step ${n.id}` : n?.id ?? '?' };
    }
    case 'claims':
      return { level: 'Claims', label: m.nodes.get(state.focus)?.id ?? '?' };
  }
}

/** A sensible breadcrumb trail ending at a view, for jumps that skip levels (search, issues). */
export function canonicalTrail(state: ViewState, m: ModelIndex): ViewState[] {
  const root: ViewState = { level: 'policies' };
  switch (state.level) {
    case 'policies':
      return [root];
    case 'journeys':
      return [root, state];
    case 'steps':
      return [root, { level: 'journeys' }, state];
    case 'profiles': {
      const focus = m.nodes.get(state.focus);
      if (focus?.kind === 'step' && focus.parent) return [...canonicalTrail({ level: 'steps', journey: focus.parent }, m), state];
      return [root, state];
    }
    case 'claims': {
      const focus = m.nodes.get(state.focus);
      if (focus?.kind === 'technicalProfile' || focus?.kind === 'claimsTransformation') {
        return [root, { level: 'profiles', focus: state.focus }, state];
      }
      return [root, state];
    }
  }
}

/** Whether a view still makes sense after the model changed (its focus still exists). */
export function viewExists(state: ViewState, m: ModelIndex): boolean {
  switch (state.level) {
    case 'policies':
      return true;
    case 'journeys':
      return !state.policy || m.nodes.has(state.policy);
    case 'steps':
      return m.nodes.has(state.journey);
    default:
      return m.nodes.has(state.focus);
  }
}

export const sameView = (a: ViewState, b: ViewState) => JSON.stringify(a) === JSON.stringify(b);

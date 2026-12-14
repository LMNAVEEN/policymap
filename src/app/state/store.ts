import { create } from 'zustand';
import type { InputFile } from '../../core/policy';
import { sortIssues } from '../../core/validate/sort';
import type { LoadRequest, WorkerMessage } from '../../worker/protocol';
import { ModelIndex } from '../model/ModelIndex';
import { homeViewOf } from '../views/buildView';
import { canonicalTrail, sameView, viewExists } from '../views/trail';
import type { ViewState } from '../views/types';

export type LoadStatus = 'empty' | 'loading' | 'ready' | 'failed';

interface MapState {
  status: LoadStatus;
  error?: string;
  model?: ModelIndex;
  /** Changes with each set of loaded files (not when only the schema result arrives). */
  loadId: number;
  loadMs?: number;
  schemaPending: boolean;
  /** Breadcrumb trail; the last entry is the view on screen. */
  trail: ViewState[];
  selected?: string;
  /** Asks the map to move the camera to a node once it is laid out. */
  centerRequest?: { key: string; nonce: number };
  searchOpen: boolean;
  issuesOpen: boolean;
  reducedMotion: boolean;

  load(files: InputFile[]): void;
  /** Opens a deeper view from the current one. */
  drill(view: ViewState): void;
  /** Goes back to a breadcrumb. */
  goTo(index: number): void;
  up(): void;
  select(key: string | undefined): void;
  /** Shows any node in the view where it lives, selects it, and centres the camera on it. */
  jumpTo(key: string): void;
  setSearchOpen(open: boolean): void;
  setIssuesOpen(open: boolean): void;
  setReducedMotion(on: boolean): void;
}

const ROOT: ViewState = { level: 'policies' };
const MOTION_KEY = 'policymap.reducedMotion';

let worker: Worker | undefined;
let revision = 0;

export const useMap = create<MapState>((set, get) => {
  const onMessage = (event: MessageEvent<WorkerMessage>) => {
    const msg = event.data;
    if (msg.revision !== revision) return; // an older load finished late
    if (msg.type === 'failed') {
      set({ status: 'failed', error: msg.error, schemaPending: false });
    } else if (msg.type === 'model') {
      const model = new ModelIndex(msg.snapshot);
      const trail = get().trail.filter((v) => viewExists(v, model));
      const selected = get().selected;
      set({
        status: 'ready',
        model,
        loadId: msg.revision,
        loadMs: msg.ms,
        trail: trail.length ? trail : [ROOT],
        selected: selected && model.nodes.has(selected) ? selected : undefined,
      });
    } else {
      const model = get().model;
      if (model) {
        const issues = sortIssues([...model.snapshot.issues, ...msg.issues]);
        set({ model: new ModelIndex({ ...model.snapshot, issues }) });
      }
      set({ schemaPending: false });
    }
  };

  return {
    status: 'empty',
    loadId: 0,
    schemaPending: false,
    trail: [ROOT],
    searchOpen: false,
    issuesOpen: false,
    reducedMotion: readMotionSetting(),

    load(files) {
      if (!worker) {
        worker = new Worker(new URL('../../worker/model.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = onMessage;
      }
      revision++;
      set({ status: 'loading', error: undefined, schemaPending: true, trail: [ROOT], selected: undefined });
      worker.postMessage({ type: 'load', revision, files } satisfies LoadRequest);
    },

    drill(view) {
      const trail = get().trail;
      if (sameView(trail[trail.length - 1]!, view)) return;
      set({ trail: [...trail, view] });
    },

    goTo(index) {
      set({ trail: get().trail.slice(0, index + 1) });
    },

    up() {
      const trail = get().trail;
      if (trail.length > 1) set({ trail: trail.slice(0, -1) });
    },

    select(key) {
      set({ selected: key });
    },

    jumpTo(key) {
      const model = get().model;
      const node = model?.nodes.get(key);
      if (!model || !node) return;
      const { view, select } = homeViewOf(node, model);
      const current = get().trail;
      const trail = sameView(current[current.length - 1]!, view) ? current : canonicalTrail(view, model);
      set({ trail, selected: select, centerRequest: { key: select, nonce: Date.now() }, searchOpen: false });
    },

    setSearchOpen(open) {
      set({ searchOpen: open });
    },
    setIssuesOpen(open) {
      set({ issuesOpen: open });
    },
    setReducedMotion(on) {
      try {
        localStorage.setItem(MOTION_KEY, on ? '1' : '0');
      } catch {
        // storage can be unavailable; the setting then lasts for this visit only
      }
      set({ reducedMotion: on });
    },
  };
});

function readMotionSetting(): boolean {
  try {
    const stored = localStorage.getItem(MOTION_KEY);
    if (stored !== null) return stored === '1';
  } catch {
    // ignore
  }
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export const currentView = (s: MapState) => s.trail[s.trail.length - 1]!;

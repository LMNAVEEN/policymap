import { create } from 'zustand';
import type { CheckedFix, Command, HistoryState, Impact, Preview } from '../../core/edit';
import { impactOf } from '../../core/edit/impact';
import { DEFAULT_SETTINGS } from '../../core/guide/providers';
import type { ModelSettings } from '../../core/guide/providers';
import { simulate } from '../../core/journey/simulate';
import type { Scenario, Simulation } from '../../core/journey/simulate';
import type { InputFile } from '../../core/policy';
import type { Issue } from '../../core/validate';
import { sortIssues } from '../../core/validate/sort';
import type { ReplyMessage, WorkerMessage, WorkerRequest } from '../../worker/protocol';
import { ModelIndex } from '../model/ModelIndex';
import { homeViewOf } from '../views/buildView';
import { canonicalTrail, sameView, viewExists } from '../views/trail';
import type { ViewState } from '../views/types';

export type LoadStatus = 'empty' | 'loading' | 'ready' | 'failed';

/** Dialogs opened from the details panel. */
export type Dialog = { type: 'delete'; key: string } | { type: 'xml'; key: string; fragment: number } | { type: 'ai' } | { type: 'export' };

/** A journey being simulated: the scenario, its result, and how far the animation has got. */
export interface SimState {
  journey: string;
  scenario: Scenario;
  result: Simulation;
  /** Index of the step shown as current; steps after it are not revealed yet. */
  playhead: number;
  playing: boolean;
}

/** The guide card: problems to explain, where they sit on the map, and what they break. */
export interface Guide {
  anchor: string;
  title: string;
  issues: Issue[];
  impact: Impact;
  /** The edit that caused the problems, when the guide opened after one. */
  edit?: string;
}

/** The 2D editor, where all editing happens, or the 3D overview of policies and journeys. */
export type ViewMode = '2d' | '3d';

export interface Notice {
  text: string;
  tone: 'error' | 'info';
  id: number;
}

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
  mode: ViewMode;
  /** Labels of the change undo and redo would reverse or repeat. */
  history: HistoryState;
  /** An edit was sent and its result has not come back yet. */
  editing: boolean;
  /** Drives the red path and the guide card: opened by an edit that broke something, or for any problem. */
  guide?: Guide;
  /** How to reach a local model. AI help is off until turned on here. */
  aiSettings: ModelSettings;
  /** Model addresses the user agreed to send to without asking again, until the page reloads. */
  aiConsent: string[];
  sim?: SimState;
  /** The guided demo, by step index. */
  tour?: number;
  notice?: Notice;
  dialog?: Dialog;

  load(files: InputFile[]): void;
  run(command: Command): void;
  undo(): void;
  redo(): void;
  preview(command: Command): Promise<Preview>;
  fixesFor(issue: Issue): Promise<CheckedFix[]>;
  exportFiles(all: boolean): Promise<{ path: string; bytes: Uint8Array }[]>;
  closeGuide(): void;
  /** Opens the guide for a problem from the list, on the map where it sits. */
  openGuide(issue: Issue): void;
  setAiSettings(settings: ModelSettings): void;
  /** Starts or changes a simulation; with `play`, animates from the first step. */
  simulateJourney(journey: string, scenario: Scenario, play?: boolean): void;
  setPlayhead(index: number, playing?: boolean): void;
  stopSimulation(): void;
  setTour(step: number | undefined): void;
  allowAi(endpoint: string): void;
  setDialog(dialog: Dialog | undefined): void;
  notify(text: string, tone?: Notice['tone']): void;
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
  setMode(mode: ViewMode): void;
  /** Leaves the 3D overview for the 2D editor, showing a node there. */
  editIn2d(key?: string): void;
}

const ROOT: ViewState = { level: 'policies' };
const MOTION_KEY = 'policymap.reducedMotion';
const MODE_KEY = 'policymap.view';

let worker: Worker | undefined;
let revision = 0;
/** Revision of the last load, so the camera refits on a new load but not after an edit. */
let loadRevision = 0;
let requestId = 0;
const waiting = new Map<number, (reply: ReplyMessage) => void>();

export const useMap = create<MapState>((set, get) => {
  const onMessage = (event: MessageEvent<WorkerMessage>) => {
    const msg = event.data;
    if (msg.type === 'reply') {
      waiting.get(msg.requestId)?.(msg);
      waiting.delete(msg.requestId);
      return;
    }
    if (msg.revision !== revision) return; // an older request finished late
    if (msg.type === 'failed') {
      set({ status: 'failed', error: msg.error, schemaPending: false, editing: false });
    } else if (msg.type === 'rejected') {
      set({ editing: false });
      get().notify(msg.error, 'error');
    } else if (msg.type === 'model') {
      const model = new ModelIndex(msg.snapshot);
      const trail = get().trail.filter((v) => viewExists(v, model));
      const edit = msg.edit;
      let selected = get().selected;
      if (selected && !model.nodes.has(selected)) selected = edit?.focus;
      const broke = edit?.added.some((i) => i.severity === 'error');
      // A simulation follows edits: same scenario, new result.
      const prevSim = get().sim;
      const sim =
        prevSim && model.nodes.has(prevSim.journey) && msg.revision !== loadRevision
          ? { ...prevSim, result: simulate(model, prevSim.journey, prevSim.scenario), playing: false, playhead: Infinity }
          : undefined;
      set({
        status: 'ready',
        model,
        loadId: msg.revision === loadRevision ? msg.revision : get().loadId,
        loadMs: edit ? get().loadMs : msg.ms,
        trail: trail.length ? trail : [ROOT],
        selected,
        history: msg.history,
        editing: false,
        sim,
        schemaPending: true,
        guide:
          edit && broke
            ? {
                anchor: edit.focus ?? edit.impact.nodes[0] ?? '',
                title: `${edit.label} broke ${brokenCount(edit.added) === 1 ? 'one thing' : `${brokenCount(edit.added)} things`}`,
                issues: edit.added.filter((i) => i.severity === 'error'),
                impact: edit.impact,
                edit: edit.label,
              }
            : undefined,
      });
      if (edit && !broke) {
        const fixed = edit.resolved.filter((i) => i.severity === 'error').length;
        get().notify(fixed ? `${edit.label}. ${fixed} problem${fixed > 1 ? 's' : ''} fixed.` : `${edit.label}.`);
      }
    } else {
      const model = get().model;
      if (model) {
        // The schema result replaces all earlier schema issues.
        const issues = sortIssues([...model.snapshot.issues.filter((i) => i.code !== 'schema'), ...msg.issues]);
        set({ model: new ModelIndex({ ...model.snapshot, issues }) });
      }
      set({ schemaPending: false });
    }
  };

  const send = (message: WorkerRequest) => worker?.postMessage(message);

  /** A question for the worker that changes nothing, answered by id. */
  const ask = <T,>(build: (id: number) => WorkerRequest, pick: (reply: ReplyMessage) => T | undefined): Promise<T> =>
    new Promise((resolve, reject) => {
      if (!worker) return reject(new Error('No files are loaded.'));
      const id = ++requestId;
      waiting.set(id, (reply) => {
        if ('error' in reply) reject(new Error(reply.error));
        else resolve(pick(reply) as T);
      });
      send(build(id));
    });

  let noticeId = 0;

  return {
    status: 'empty',
    loadId: 0,
    schemaPending: false,
    trail: [ROOT],
    searchOpen: false,
    issuesOpen: false,
    reducedMotion: readMotionSetting(),
    mode: readMode(),
    aiSettings: readAiSettings(),
    aiConsent: [],
    history: {},
    editing: false,

    load(files) {
      if (!worker) {
        worker = new Worker(new URL('../../worker/model.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = onMessage;
      }
      revision++;
      loadRevision = revision;
      set({ status: 'loading', error: undefined, schemaPending: true, trail: [ROOT], selected: undefined, guide: undefined, dialog: undefined, history: {}, sim: undefined, tour: undefined });
      send({ type: 'load', revision, files });
    },

    run(command) {
      revision++;
      set({ editing: true });
      send({ type: 'command', revision, command });
    },
    undo() {
      if (!get().history.undo) return;
      revision++;
      set({ editing: true });
      send({ type: 'undo', revision });
    },
    redo() {
      if (!get().history.redo) return;
      revision++;
      set({ editing: true });
      send({ type: 'redo', revision });
    },
    preview(command) {
      return ask((id) => ({ type: 'preview', requestId: id, command }), (r) => ('preview' in r ? r.preview : undefined));
    },
    fixesFor(issue) {
      return ask((id) => ({ type: 'fixes', requestId: id, issue }), (r) => ('fixes' in r ? r.fixes : undefined));
    },
    exportFiles(all) {
      return ask((id) => ({ type: 'export', requestId: id, all }), (r) => ('files' in r ? r.files : undefined));
    },
    closeGuide() {
      set({ guide: undefined });
    },
    openGuide(issue) {
      const model = get().model;
      if (!model) return;
      const anchor = model.primaryNodeOf(issue);
      if (anchor) get().jumpTo(anchor);
      const where = anchor ? model.nodes.get(anchor) : undefined;
      // Only errors break anything; a warning has no path to light up.
      const impact = issue.severity === 'error' ? impactOf({ nodes: model.nodes, incoming: model.in }, issue.nodes) : { nodes: [], edges: [], journeys: [], policies: [] };
      set({
        guide: { anchor: anchor ?? '', title: `${issue.severity === 'error' ? 'Problem' : issue.severity === 'warning' ? 'Warning' : 'Note'}${where ? ` in ${where.id}` : ''}`, issues: [issue], impact },
        issuesOpen: false,
      });
    },
    setAiSettings(aiSettings) {
      try {
        localStorage.setItem(AI_KEY, JSON.stringify(aiSettings));
      } catch {
        // kept for this visit only
      }
      set({ aiSettings });
    },
    simulateJourney(journey, scenario, play = false) {
      const model = get().model;
      if (!model) return;
      const result = simulate(model, journey, scenario);
      set({ sim: { journey, scenario, result, playhead: play && !get().reducedMotion ? 0 : Infinity, playing: play && !get().reducedMotion } });
    },
    setPlayhead(index, playing) {
      const sim = get().sim;
      if (!sim) return;
      const last = sim.result.steps.length - 1;
      const playhead = Math.max(0, Math.min(index, last));
      set({ sim: { ...sim, playhead: playhead >= last ? Infinity : playhead, playing: (playing ?? sim.playing) && playhead < last } });
    },
    stopSimulation() {
      set({ sim: undefined });
    },
    setTour(tour) {
      set({ tour });
    },
    allowAi(endpoint) {
      set({ aiConsent: [...get().aiConsent, endpoint] });
    },
    setDialog(dialog) {
      set({ dialog });
    },
    notify(text, tone = 'info') {
      set({ notice: { text, tone, id: ++noticeId } });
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
    setMode(mode) {
      try {
        localStorage.setItem(MODE_KEY, mode);
      } catch {
        // kept for this visit only
      }
      set({ mode });
    },
    editIn2d(key) {
      if (key && get().model?.nodes.has(key)) get().jumpTo(key);
      get().setMode('2d');
    },
  };
});

const AI_KEY = 'policymap.ai';

const brokenCount = (issues: Issue[]) => issues.filter((i) => i.severity === 'error').length;

/** Where the model runs is remembered; consent to send is not. */
function readAiSettings(): ModelSettings {
  try {
    const stored = localStorage.getItem(AI_KEY);
    if (stored) return { ...DEFAULT_SETTINGS, ...(JSON.parse(stored) as Partial<ModelSettings>) };
  } catch {
    // ignore
  }
  return DEFAULT_SETTINGS;
}

function readMode(): ViewMode {
  try {
    return localStorage.getItem(MODE_KEY) === '3d' && canUse3d() ? '3d' : '2d';
  } catch {
    return '2d';
  }
}

let webgl: boolean | undefined;

/** The 3D overview needs WebGL; without it the 2D map is the only view. */
export function canUse3d(): boolean {
  if (webgl === undefined) {
    try {
      const canvas = document.createElement('canvas');
      webgl = !!(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
    } catch {
      webgl = false;
    }
  }
  return webgl;
}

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

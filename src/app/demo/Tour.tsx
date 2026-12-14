import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { InputFile } from '../../core/policy';
import { presetsOf } from '../../core/journey/simulate';
import { canUse3d, useMap } from '../state/store';

/** The demo policies, bundled as files so they load byte for byte like the user's own. */
const DEMO_URLS = import.meta.glob('../../demo/starter-pack/*.xml', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

export async function demoFiles(): Promise<InputFile[]> {
  return Promise.all(
    Object.entries(DEMO_URLS).map(async ([path, url]) => ({
      path: path.slice(path.lastIndexOf('/') + 1),
      bytes: new Uint8Array(await (await fetch(url)).arrayBuffer()),
    })),
  );
}

export async function startDemo() {
  const s = useMap.getState();
  s.setMode('2d');
  s.load(await demoFiles());
  s.setTour(0);
}

const JOURNEY = 'journey:SignUpOrSignIn';
const RENAMED = { from: 'technicalProfile:AAD-UserReadUsingObjectId', to: 'AAD-ReadUser' };

/** Waits until the store meets a condition, or gives up quietly. */
function waitFor(test: () => boolean, ms = 6000): Promise<boolean> {
  return new Promise((resolve) => {
    if (test()) return resolve(true);
    const start = Date.now();
    const unsub = useMap.subscribe(() => {
      if (test()) {
        unsub();
        resolve(true);
      } else if (Date.now() - start > ms) {
        unsub();
        resolve(false);
      }
    });
    setTimeout(() => {
      unsub();
      resolve(test());
    }, ms);
  });
}

const ready = () => useMap.getState().status === 'ready' && !useMap.getState().editing;

function playPreset(label: string) {
  const s = useMap.getState();
  const preset = presetsOf(s.model!, JOURNEY).find((p) => p.label === label);
  if (preset) s.simulateJourney(JOURNEY, preset.scenario, true);
}

/** Applies the guide's first fix, as if the user pressed Apply. */
async function applyGuideFix() {
  const s = useMap.getState();
  const issue = s.guide?.issues[0];
  if (!issue) return;
  const [fix] = await s.fixesFor(issue);
  if (fix) {
    s.run(fix.command);
    await waitFor(() => !useMap.getState().guide && ready());
  }
}

interface TourStep {
  title: string;
  text: string;
  /** What to point at on screen. */
  target?: string;
  /** The view the step is shown in; 2D unless it says otherwise. */
  mode?: '3d';
  /** Brings the app into the state this step talks about. Safe to run again. */
  enter?: () => Promise<void> | void;
}

const STEPS: TourStep[] = [
  {
    title: 'A map of your policies',
    text: 'These are the six files of Microsoft’s starter pack for social and local accounts. Each card is a policy; the arrows show which one builds on which. Everything runs in this browser: nothing is uploaded.',
    target: '[data-testid="map"]',
    enter: async () => {
      await waitFor(ready);
      useMap.getState().stopSimulation();
      useMap.getState().goTo(0);
    },
  },
  {
    title: 'Zoom in to a journey',
    text: 'This is the sign-up or sign-in journey, one card per step, in order. Double-click a card to go a level deeper, Backspace to come back up, and Ctrl+K to search for anything.',
    target: '[data-testid="map"]',
    enter: () => {
      const s = useMap.getState();
      s.stopSimulation();
      s.jumpTo(`step:${JOURNEY}#1`);
    },
  },
  {
    title: 'Walk a user through it',
    text: 'A new user who picks Facebook: each step lights up as it runs. Steps that are skipped fade, and the list says why, from the step’s own preconditions.',
    target: '[data-testid="simulator"]',
    enter: () => {
      useMap.getState().jumpTo(`step:${JOURNEY}#1`);
      playPreset('Facebook: new user');
    },
  },
  {
    title: 'Change one choice',
    text: 'Now a returning user signs in with email. The sign-up and social steps are skipped, because the sign-in already set objectId. Try the other scenarios, or tick “already has an account”.',
    target: '[data-testid="simulator"]',
    enter: () => playPreset('Sign in with an existing account'),
  },
  {
    title: 'Make a breaking change',
    text: 'We renamed a technical profile without updating the step that runs it. The checks catch it at once: the broken step turns red, and the guide card says what broke, why, and which journeys are affected.',
    target: '.guide',
    enter: async () => {
      const s = useMap.getState();
      s.stopSimulation();
      s.jumpTo(`step:${JOURNEY}#5`);
      if (s.model?.nodes.has(RENAMED.from)) {
        await waitFor(ready);
        s.run({ type: 'rename', node: RENAMED.from, newId: RENAMED.to, updateReferences: false });
        await waitFor(() => !!useMap.getState().guide);
      }
    },
  },
  {
    title: 'The same break, in 3D',
    text: 'The 3D overview shows policies and journeys in space. The red pulse runs from the broken step out to every journey and policy that depends on it. Drag to turn it, scroll to zoom, click to fly to an item. Editing stays in the 2D map.',
    target: '[data-testid="overview"]',
    mode: '3d',
  },
  {
    title: 'A fix, checked before you apply it',
    text: 'The fix is written by code, tried on a copy and checked again, and shown as a diff with the error count before and after. Press Apply in the card, or Next to apply it now. Every change can be undone with Ctrl+Z.',
    target: '[data-testid="apply-fix"]',
    enter: () => useMap.getState().jumpTo(`step:${JOURNEY}#5`),
  },
  {
    title: 'Export, and ask a local AI',
    text: 'Export the files in their original encoding, a report of all problems, a journey walk-through or a picture of the map. With a model on your computer (Ollama), the guide can explain in more depth: only after you have seen exactly what is sent, with tenant names, URLs and secrets removed.',
    target: '[data-testid="export"]',
    enter: applyGuideFix,
  },
  {
    title: 'Before you ship',
    text: 'These checks cannot prove a policy runs. Test in a B2C tenant before release. Load your own files to begin.',
    target: '.limit',
  },
];

/** The guided demo: a card that explains, and an outline around what it explains. */
export function Tour() {
  const index = useMap((s) => s.tour);
  const { setTour } = useMap.getState();
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [busy, setBusy] = useState(false);
  const entered = useRef<number | undefined>(undefined);
  // The 3D step needs WebGL; without it the demo skips it.
  const steps = useMemo(() => STEPS.filter((s) => s.mode !== '3d' || canUse3d()), []);
  const step = index === undefined ? undefined : steps[index];

  // Run the step's action once when it opens.
  useEffect(() => {
    if (index === undefined || entered.current === index) return;
    entered.current = index;
    const next = steps[index];
    if (next && (next.mode ?? '2d') !== useMap.getState().mode) useMap.getState().setMode(next.mode ?? '2d');
    const enter = next?.enter;
    if (!enter) return;
    setBusy(true);
    Promise.resolve(enter()).finally(() => setBusy(false));
  }, [index, steps]);

  // Follow the target as the map moves and panels open.
  useEffect(() => {
    if (!step?.target) return setRect(null);
    const update = () => setRect(document.querySelector(step.target!)?.getBoundingClientRect() ?? null);
    update();
    const t = setInterval(update, 250);
    return () => clearInterval(t);
  }, [step]);

  useEffect(() => {
    if (index === undefined) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setTour(undefined);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, setTour]);

  if (index === undefined || !step) return null;
  const last = index === steps.length - 1;
  const go = (to: number) => setTour(to);

  return (
    <>
      {rect && (
        <motion.div
          className="tour-spot"
          initial={false}
          animate={{ left: rect.left - 6, top: rect.top - 6, width: rect.width + 12, height: rect.height + 12 }}
          transition={{ duration: 0.25 }}
        />
      )}
      <AnimatePresence mode="wait">
        <motion.div
          key={index}
          className="tour"
          role="dialog"
          aria-label="Guided demo"
          data-testid="tour"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
        >
          <div className="tour-count">
            Guided demo · {index + 1} of {steps.length}
          </div>
          <h3 data-testid="tour-title">{step.title}</h3>
          <p>{step.text}</p>
          <div className="tour-actions">
            <button className="link" onClick={() => setTour(undefined)} data-testid="tour-end">End demo</button>
            <span className="spacer" />
            {index > 0 && <button onClick={() => go(index - 1)} disabled={busy}>Back</button>}
            <button className="button primary" onClick={() => (last ? setTour(undefined) : go(index + 1))} disabled={busy} data-testid="tour-next">
              {busy ? 'Working…' : last ? 'Finish' : 'Next'}
            </button>
          </div>
          <p className="tour-credit">Demo policies: Azure AD B2C starter pack, © Microsoft, MIT licence.</p>
        </motion.div>
      </AnimatePresence>
    </>
  );
}

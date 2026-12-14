import { useEffect, useMemo } from 'react';
import { choicesOf, presetsOf, stepsOf } from '../../core/journey/simulate';
import type { Scenario, StepRun } from '../../core/journey/simulate';
import { useMap } from '../state/store';
import { nodeTitle } from '../views/text';

const STEP_MS = 900;

const STATUS_TEXT: Record<StepRun['status'], string> = {
  ran: 'Runs',
  skipped: 'Skipped',
  error: 'Fails',
  end: 'Sends token',
  notReached: 'Not reached',
};

const sameScenario = (a: Scenario, b: Scenario) =>
  a.accountExists === b.accountExists && JSON.stringify(Object.entries(a.choices).sort()) === JSON.stringify(Object.entries(b.choices).sort());

/** Plays a user through the journey on screen: which steps run, which are skipped, and why. */
export function Simulator({ journey }: { journey: string }) {
  const model = useMap((s) => s.model)!;
  const sim = useMap((s) => (s.sim?.journey === journey ? s.sim : undefined));
  const reducedMotion = useMap((s) => s.reducedMotion);
  const { simulateJourney, setPlayhead, stopSimulation, select } = useMap.getState();
  const presets = useMemo(() => presetsOf(model, journey), [model, journey]);
  const selections = useMemo(
    () => stepsOf(model, journey).map((s) => ({ step: s, choices: choicesOf(model, s.key) })).filter((x) => x.choices.length > 0),
    [model, journey],
  );

  // Advance one step at a time while playing.
  useEffect(() => {
    if (!sim?.playing) return;
    const t = setTimeout(() => setPlayhead(sim.playhead + 1), STEP_MS);
    return () => clearTimeout(t);
  }, [sim?.playing, sim?.playhead, setPlayhead]);

  if (!sim) {
    return (
      <button className="sim-open" data-testid="sim-open" onClick={() => simulateJourney(journey, presets[0]!.scenario, true)}>
        ▶ Simulate a user
      </button>
    );
  }

  const { scenario, result } = sim;
  const change = (next: Scenario) => simulateJourney(journey, next, true);
  const ran = result.steps.filter((s) => s.status === 'ran' || s.status === 'end').length;
  const skipped = result.steps.filter((s) => s.status === 'skipped').length;
  const failed = result.steps.find((s) => s.status === 'error');
  const finished = sim.playhead === Infinity;
  const assumed = result.steps.filter((s) => s.assumed).map((s) => s.assumed!);

  return (
    <div className="simulator" data-testid="simulator" onWheel={(e) => e.stopPropagation()}>
      <div className="sim-head">
        <span className="sim-title">Simulate a user</span>
        <button className="icon" onClick={stopSimulation} aria-label="Stop simulating">×</button>
      </div>

      <div className="sim-presets" role="group" aria-label="Scenarios">
        {presets.map((p) => (
          <button key={p.label} className={sameScenario(p.scenario, scenario) ? 'chip-button active' : 'chip-button'} onClick={() => change(p.scenario)} data-testid="sim-preset">
            {p.label}
          </button>
        ))}
      </div>

      {selections.map(({ step, choices }) => (
        <label key={step.key} className="sim-field">
          <span>{nodeTitle(step)}: the user picks</span>
          <select
            value={scenario.choices[step.key] ?? 0}
            onChange={(e) => change({ ...scenario, choices: { ...scenario.choices, [step.key]: Number(e.target.value) } })}
          >
            {choices.map((c, i) => <option key={c.exchange} value={i}>{c.label}</option>)}
          </select>
        </label>
      ))}
      <label className="check sim-field">
        <input type="checkbox" checked={scenario.accountExists} onChange={(e) => change({ ...scenario, accountExists: e.target.checked })} data-testid="sim-account" />
        The user already has an account
      </label>

      <div className="inline-actions">
        <button onClick={() => (finished ? simulateJourney(journey, scenario, true) : setPlayhead(sim.playhead, !sim.playing))} disabled={reducedMotion} data-testid="sim-play">
          {finished ? 'Replay' : sim.playing ? 'Pause' : 'Play'}
        </button>
        <button onClick={() => setPlayhead((finished ? -1 : sim.playhead) + 1, false)} data-testid="sim-step">Step</button>
        <button onClick={() => setPlayhead(Infinity, false)} disabled={finished} data-testid="sim-all">Show all</button>
      </div>

      <p className={failed ? 'sim-outcome error-text' : 'sim-outcome'} data-testid="sim-outcome">
        {!finished
          ? `Playing: step ${Math.min(sim.playhead + 1, result.steps.length)} of ${result.steps.length}.`
          : failed
          ? `Stops with an error at ${nodeTitle(model.nodes.get(failed.step)!)}.`
          : result.outcome === 'token'
            ? `Ends with a token: ${ran} steps run, ${skipped} skipped.`
            : 'The journey ends without sending a token.'}
      </p>

      <ol className="sim-steps" data-testid="sim-steps">
        {result.steps.map((s, i) => {
          const shown = i <= sim.playhead;
          const node = model.nodes.get(s.step);
          return (
            <li
              key={`${s.step}-${i}`}
              className={['sim-step', shown ? s.status : 'hidden', i === sim.playhead && 'current'].filter(Boolean).join(' ')}
              style={{ paddingLeft: 8 + s.depth * 12 }}
              data-status={shown ? s.status : 'hidden'}
            >
              <button
                className="link"
                onClick={() => {
                  select(s.step);
                  setPlayhead(i, false);
                }}
              >
                {node ? nodeTitle(node) : s.step}
              </button>{' '}
              <span className="sim-status">{shown ? STATUS_TEXT[s.status] : '…'}</span>
              {shown && <div className="sim-reason">{s.reason}{s.set.length > 0 && <span className="muted"> Sets {s.set.join(', ')}.</span>}</div>}
            </li>
          );
        })}
      </ol>

      {assumed.length > 0 && <p className="muted small">Assumed: {[...new Set(assumed)].join(' ')}</p>}
      <p className="muted small">A model of how B2C runs the journey, not a test run.</p>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import type { Command, Preview } from '../../core/edit';
import { answerToCommand, parseAnswer } from '../../core/guide/answer';
import type { GuideAnswer } from '../../core/guide/answer';
import { complete, isLocal } from '../../core/guide/providers';
import { describeSummary } from '../../core/guide/redact';
import { buildRequest } from '../../core/guide/request';
import type { GuideRequest } from '../../core/guide/request';
import type { Guide } from '../state/store';
import { useMap } from '../state/store';
import { DiffView } from './DiffView';
import { WHY } from './explain';

type State =
  | { step: 'idle' }
  | { step: 'consent'; request: GuideRequest }
  | { step: 'asking'; request: GuideRequest }
  | { step: 'answer'; answer: GuideAnswer; request: GuideRequest; fix?: { command: Command; preview: Preview } | { error: string } }
  | { step: 'failed'; error: string };

const endpointOf = (s: { kind: string; baseUrl: string; model: string }) => `${s.kind}|${s.baseUrl}|${s.model}`;
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/**
 * Asks a model to explain the problem and propose a fix. Code still decides: the fix is
 * matched to the file, re-validated and shown as a diff, and applied only on Apply.
 * Nothing is sent before the user has seen exactly what will be sent and agreed.
 */
export function AiHelp({ guide, offered }: { guide: Guide; offered: string[] }) {
  const settings = useMap((s) => s.aiSettings);
  const consent = useMap((s) => s.aiConsent);
  const model = useMap((s) => s.model)!;
  const editing = useMap((s) => s.editing);
  const { setDialog, allowAi, preview, run } = useMap.getState();
  const [state, setState] = useState<State>({ step: 'idle' });
  const [remember, setRemember] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  if (!settings.enabled || !settings.model) {
    return (
      <section className="ai">
        <h4>Ask AI</h4>
        <p className="muted">
          A model on your computer can explain this in more depth and suggest another fix.{' '}
          <button className="link" onClick={() => setDialog({ type: 'ai' })} data-testid="ai-setup">Set up AI help</button>
        </p>
      </section>
    );
  }

  const endpoint = endpointOf(settings);
  const local = isLocal(settings.baseUrl);

  const prepare = () => {
    const request = buildRequest(model, guide.issues, { why: (i) => WHY[i.code], edit: guide.edit, offered });
    if (consent.includes(endpoint)) send(request);
    else setState({ step: 'consent', request });
  };

  const send = async (request: GuideRequest) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setState({ step: 'asking', request });
    try {
      const raw = await complete(settings, [{ role: 'system', content: request.system }, { role: 'user', content: request.user }], controller.signal);
      const answer = parseAnswer(raw);
      answer.explanation = request.redactor.restore(answer.explanation);
      if (!answer.fix) return setState({ step: 'answer', answer, request });
      let fix: { command: Command; preview: Preview } | { error: string };
      try {
        const command = answerToCommand(answer, request, model.files);
        fix = { command, preview: await preview(command) };
      } catch (e) {
        fix = { error: e instanceof Error ? e.message : String(e) };
      }
      if (!controller.signal.aborted) setState({ step: 'answer', answer, request, fix });
    } catch (e) {
      if (!controller.signal.aborted || (e instanceof Error && e.message !== 'Cancelled.')) {
        setState({ step: 'failed', error: e instanceof Error ? e.message : String(e) });
      }
    }
  };

  return (
    <section className="ai" data-testid="ai">
      <h4>Ask AI</h4>

      {state.step === 'idle' && (
        <button onClick={prepare} data-testid="ai-ask">Ask {settings.model}</button>
      )}

      {state.step === 'consent' && (
        <div className="consent" data-testid="ai-consent">
          <p>
            This text goes to <strong>{settings.model}</strong> at {hostOf(settings.baseUrl)}
            {local ? ', which runs on this computer.' : '.'} {describeSummary(state.request.redactor.summary())}
          </p>
          {!local && (
            <p className="warning-text">This address is not on this computer: the text below will leave it.</p>
          )}
          <details>
            <summary>Show exactly what is sent</summary>
            <pre className="payload" data-testid="ai-payload">{state.request.user}</pre>
          </details>
          <label className="check">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Don’t ask again until I reload the page
          </label>
          <div className="inline-actions">
            <button
              className="button primary"
              data-testid="ai-send"
              onClick={() => {
                if (remember) allowAi(endpoint);
                send(state.request);
              }}
            >
              Send
            </button>
            <button onClick={() => setState({ step: 'idle' })}>Cancel</button>
          </div>
        </div>
      )}

      {state.step === 'asking' && (
        <div className="inline-actions">
          <span className="muted">Asking {settings.model}…</span>
          <button
            onClick={() => {
              abort.current?.abort();
              setState({ step: 'idle' });
            }}
          >
            Cancel
          </button>
        </div>
      )}

      {state.step === 'failed' && (
        <>
          <p className="error-text" data-testid="ai-error">{state.error}</p>
          <button onClick={prepare}>Try again</button>
        </>
      )}

      {state.step === 'answer' && (
        <div data-testid="ai-answer">
          <p className="ai-explanation">{state.answer.explanation}</p>
          <p className="muted small">Written by {settings.model}. It can be wrong; the checks above are what count.</p>
          {state.fix && 'error' in state.fix && (
            <p className="muted" data-testid="ai-fix-refused">
              Its fix could not be used: {state.fix.error} Nothing was changed.
            </p>
          )}
          {state.fix && 'command' in state.fix && (
            <AiFix
              summary={state.answer.fix!.summary}
              preview={state.fix.preview}
              disabled={editing}
              onApply={() => run((state.fix as { command: Command }).command)}
            />
          )}
          <button className="link" onClick={prepare}>Ask again</button>
        </div>
      )}
    </section>
  );
}

function AiFix({ summary, preview, disabled, onApply }: { summary: string; preview: Preview; disabled: boolean; onApply: () => void }) {
  const newErrors = preview.added.filter((i) => i.severity === 'error');
  const helps = preview.errorsAfter < preview.errorsBefore;
  return (
    <div className="ai-fix" data-testid="ai-fix">
      <p className="fix-title">{summary}</p>
      <DiffView diffs={preview.diffs} maxLines={14} />
      <p className={newErrors.length ? 'error-text' : 'recheck'} data-testid="ai-recheck">
        Checked by code: errors {preview.errorsBefore} → {preview.errorsAfter}.
        {newErrors.length > 0 && ` It adds ${newErrors.length === 1 ? 'a new problem' : `${newErrors.length} new problems`}: ${newErrors[0]!.message}`}
        {!newErrors.length && !helps && ' It does not solve the problem.'}
      </p>
      <button className={newErrors.length ? '' : 'button primary'} disabled={disabled} onClick={onApply} data-testid="ai-apply">
        {newErrors.length || !helps ? 'Apply anyway' : 'Apply AI fix'}
      </button>
    </div>
  );
}


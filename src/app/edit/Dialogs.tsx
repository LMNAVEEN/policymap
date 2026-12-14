import { AnimatePresence, motion } from 'motion/react';
import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { dependentsOf, isStructural } from '../../core/edit/impact';
import type { Preview } from '../../core/edit';
import { DEFAULT_URL, isLocal, listModels } from '../../core/guide/providers';
import type { ModelSettings, ProviderKind } from '../../core/guide/providers';
import { describeRef } from '../panels/DetailPanel';
import { useMap } from '../state/store';
import { KIND_LABEL, nodeTitle } from '../views/text';
import { presetsOf } from '../../core/journey/simulate';
import { journeyReport, problemsReport } from '../../core/report';
import { currentView } from '../state/store';
import { captureOverview } from '../overview/capture';
import { viewLabel } from '../views/trail';
import { DiffView } from './DiffView';
import { download, downloadBlob } from './download';

const XmlEditor = lazy(() => import('./XmlEditor'));

export function Dialogs() {
  const dialog = useMap((s) => s.dialog);
  const setDialog = useMap((s) => s.setDialog);
  return (
    <AnimatePresence>
      {dialog && (
        <motion.div
          className="overlay"
          key="dialog"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          onMouseDown={(e) => e.target === e.currentTarget && setDialog(undefined)}
        >
          {dialog.type === 'delete' && <DeleteDialog nodeKey={dialog.key} />}
          {dialog.type === 'xml' && <XmlDialog nodeKey={dialog.key} fragment={dialog.fragment} />}
          {dialog.type === 'ai' && <AiSettingsDialog />}
          {dialog.type === 'export' && <ExportDialog />}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function useEscape() {
  const setDialog = useMap((s) => s.setDialog);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDialog(undefined);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setDialog]);
}

const MAX_LISTED = 30;

/** Before a delete: everything that refers to the item, and the journeys that would break. */
function DeleteDialog({ nodeKey }: { nodeKey: string }) {
  useEscape();
  const model = useMap((s) => s.model)!;
  const { run, setDialog, jumpTo } = useMap.getState();
  const node = model.nodes.get(nodeKey);
  const deps = useMemo(() => dependentsOf({ nodes: model.nodes, incoming: model.in }, nodeKey), [model, nodeKey]);
  if (!node) return null;
  const contained = model.edgesFrom(nodeKey).filter((e) => isStructural(e.kind) && e.kind !== 'defines');
  const referrers = [...new Set(deps.direct.map((e) => e.from))];
  const journeys = deps.impact.journeys.map((k) => model.nodes.get(k)!).filter(Boolean);

  return (
    <div className="dialog" role="dialog" aria-label={`Delete ${node.id}`} data-testid="delete-dialog">
      <h2>Delete {KIND_LABEL[node.kind].toLowerCase()} {nodeTitle(node)}?</h2>
      {node.fragments.length > 1 && <p className="muted">It is defined in {node.fragments.length} files; every definition is removed.</p>}
      {contained.length > 0 && (
        <p className="muted">Its {contained.length} {contained.length === 1 ? 'part goes' : 'parts go'} with it.</p>
      )}
      {referrers.length === 0 ? (
        <p data-testid="no-dependents">Nothing refers to it. Deleting it breaks nothing.</p>
      ) : (
        <>
          <p className="error-text" data-testid="dependents-count">
            {referrers.length === 1 ? 'One item refers' : `${referrers.length} items refer`} to it and will break:
          </p>
          <ul className="dependents" data-testid="dependents">
            {referrers.slice(0, MAX_LISTED).map((k) => (
              <li key={k}>
                <button className="link" onClick={() => { setDialog(undefined); jumpTo(k); }}>
                  {KIND_LABEL[model.nodes.get(k)!.kind]} · {describeRef(model, k)}
                </button>
              </li>
            ))}
            {referrers.length > MAX_LISTED && <li className="muted">and {referrers.length - MAX_LISTED} more</li>}
          </ul>
          {journeys.length > 0 && (
            <p className="muted">
              Affected journeys: {journeys.map((j) => nodeTitle(j)).join(', ')}.
            </p>
          )}
        </>
      )}
      <div className="dialog-actions">
        <button onClick={() => setDialog(undefined)}>Cancel</button>
        <button
          className="button danger-solid"
          data-testid="confirm-delete"
          onClick={() => {
            setDialog(undefined);
            run({ type: 'delete', node: nodeKey });
          }}
        >
          Delete
        </button>
      </div>
    </div>
  );
}

/** The raw XML of one definition in a code editor. Changes are previewed, then applied as one edit. */
function XmlDialog({ nodeKey, fragment: index }: { nodeKey: string; fragment: number }) {
  useEscape();
  const model = useMap((s) => s.model)!;
  const { run, setDialog, preview } = useMap.getState();
  const node = model.nodes.get(nodeKey);
  const fragment = node?.fragments[index];
  const file = fragment && model.files.get(fragment.file);
  // Show the element with its own indentation, so its lines line up.
  const original = useMemo(() => {
    if (!fragment || !file) return undefined;
    const lineStart = Math.max(file.text.lastIndexOf('\n', fragment.start - 1) + 1, 0);
    const indent = file.text.slice(lineStart, fragment.start);
    const prefix = /^[ \t]*$/.test(indent) ? indent : '';
    return { prefix, text: file.text.slice(fragment.start, fragment.end) };
  }, [fragment, file]);
  const [value, setValue] = useState(original ? original.prefix + original.text : '');
  const [checked, setChecked] = useState<Preview | string | undefined>();

  if (!node || !fragment || !file || !original) return null;
  const newText = value.startsWith(original.prefix) ? value.slice(original.prefix.length) : value.trimStart();
  const command = {
    type: 'replaceText' as const,
    label: `Edit the XML of ${nodeTitle(node)}`,
    edits: [{ file: fragment.file, start: fragment.start, end: fragment.end, expected: original.text, text: newText }],
  };
  const unchanged = newText === original.text;

  return (
    <div className="dialog wide" role="dialog" aria-label={`Edit the XML of ${node.id}`} data-testid="xml-dialog">
      <h2>
        {nodeTitle(node)} <span className="muted">{fragment.file}, from line {fragment.startLine}</span>
      </h2>
      <div className="xml-editor">
        <Suspense fallback={<div className="muted editor-loading">Loading the editor…</div>}>
          <XmlEditor
            value={value}
            eol={file.text.includes('\r\n') ? '\r\n' : '\n'}
            onChange={(v) => {
              setValue(v);
              setChecked(undefined);
            }}
          />
        </Suspense>
      </div>
      {typeof checked === 'string' && <p className="error-text">{checked}</p>}
      {checked && typeof checked !== 'string' && (
        <div className="xml-preview" data-testid="xml-preview">
          <DiffView diffs={checked.diffs} maxLines={20} />
          <p className={checked.errorsAfter > checked.errorsBefore ? 'error-text' : 'muted'}>
            Errors {checked.errorsBefore} → {checked.errorsAfter}
            {checked.added.length > 0 && `: ${checked.added.filter((i) => i.severity === 'error').map((i) => i.message).slice(0, 2).join(' ')}`}
          </p>
        </div>
      )}
      <div className="dialog-actions">
        <button onClick={() => setDialog(undefined)}>Cancel</button>
        <button disabled={unchanged} onClick={() => preview(command).then(setChecked, (e: Error) => setChecked(e.message))} data-testid="xml-check">
          Check
        </button>
        <button
          className="button primary"
          disabled={unchanged}
          data-testid="xml-apply"
          onClick={() => {
            setDialog(undefined);
            run(command);
          }}
        >
          Apply
        </button>
      </div>
    </div>
  );
}

/**
 * Where the model runs. Off by default; a local server (Ollama, LM Studio, llama.cpp) keeps
 * everything on this computer. Consent to send is asked for each request, not here.
 */
function AiSettingsDialog() {
  useEscape();
  const saved = useMap((s) => s.aiSettings);
  const { setAiSettings, setDialog } = useMap.getState();
  const [draft, setDraft] = useState<ModelSettings>(saved);
  const [models, setModels] = useState<string[] | undefined>();
  const [status, setStatus] = useState<{ text: string; ok: boolean } | undefined>();
  const update = (patch: Partial<ModelSettings>) => setDraft((d) => ({ ...d, ...patch }));

  const find = () => {
    setStatus({ text: 'Looking for models…', ok: true });
    listModels(draft).then(
      (list) => {
        setModels(list);
        if (list.length && !list.includes(draft.model)) update({ model: list[0]! });
        setStatus(list.length ? { text: `Found ${list.length} model${list.length > 1 ? 's' : ''}.`, ok: true } : { text: 'The server has no models. For Ollama, run: ollama pull llama3.2', ok: false });
      },
      (e: Error) => setStatus({ text: e.message, ok: false }),
    );
  };
  useEffect(() => {
    if (draft.enabled) find();
    // Only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="dialog" role="dialog" aria-label="AI help" data-testid="ai-dialog">
      <h2>AI help</h2>
      <p className="muted">
        A language model can explain a problem in more depth and propose a fix. The checks stay in code: every fix is matched to your
        file, checked again and shown as a diff, and nothing changes until you apply it. Before anything is sent you see exactly what,
        with web addresses, tenant names, GUIDs, emails and secrets replaced by placeholders.
      </p>
      <label className="check">
        <input type="checkbox" checked={draft.enabled} onChange={(e) => update({ enabled: e.target.checked })} data-testid="ai-enabled" /> Turn on AI help
      </label>
      <div className="form-grid">
        <label htmlFor="ai-kind">Server</label>
        <select
          id="ai-kind"
          value={draft.kind}
          onChange={(e) => {
            const kind = e.target.value as ProviderKind;
            update({ kind, baseUrl: DEFAULT_URL[kind], model: '' });
            setModels(undefined);
          }}
        >
          <option value="ollama">Ollama</option>
          <option value="openai">OpenAI-compatible (LM Studio, llama.cpp, vLLM)</option>
        </select>
        <label htmlFor="ai-url">Address</label>
        <input id="ai-url" value={draft.baseUrl} onChange={(e) => update({ baseUrl: e.target.value })} spellCheck={false} data-testid="ai-url" />
        <label htmlFor="ai-model">Model</label>
        <div className="inline">
          {models?.length ? (
            <select id="ai-model" value={draft.model} onChange={(e) => update({ model: e.target.value })} data-testid="ai-model">
              {models.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          ) : (
            <input id="ai-model" value={draft.model} placeholder="e.g. llama3.2" onChange={(e) => update({ model: e.target.value })} spellCheck={false} data-testid="ai-model" />
          )}
          <button onClick={find} data-testid="ai-find">Find models</button>
        </div>
      </div>
      {status && <p className={status.ok ? 'muted' : 'error-text'} data-testid="ai-status">{status.text}</p>}
      {!isLocal(draft.baseUrl) && (
        <p className="warning-text">This address is not on this computer. Redacted policy text would leave it each time you send.</p>
      )}
      <div className="dialog-actions">
        <button onClick={() => setDialog(undefined)}>Cancel</button>
        <button
          className="button primary"
          data-testid="ai-save"
          disabled={draft.enabled && !draft.model.trim()}
          onClick={() => {
            setAiSettings({ ...draft, model: draft.model.trim(), baseUrl: draft.baseUrl.trim() });
            setDialog(undefined);
          }}
        >
          Save
        </button>
      </div>
    </div>
  );
}

const slug = (s: string) => s.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'export';

/** Files, reports and a picture of the map, all made in the browser. */
function ExportDialog() {
  useEscape();
  const model = useMap((s) => s.model)!;
  const sim = useMap((s) => s.sim);
  const view = useMap(currentView);
  const { exportFiles, setDialog, notify } = useMap.getState();
  const [busy, setBusy] = useState(false);
  const modified = model.snapshot.files.filter((f) => f.modified).length;

  const files = (all: boolean) =>
    exportFiles(all).then(
      (list) => {
        download(list);
        setDialog(undefined);
      },
      (e: Error) => notify(e.message, 'error'),
    );

  const report = () => {
    const text = problemsReport(model.snapshot.files, model.issues);
    downloadBlob('policy-check-report.md', new Blob([text], { type: 'text/markdown' }));
    setDialog(undefined);
  };

  const walkthrough = () => {
    if (!sim) return;
    const preset = presetsOf(model, sim.journey).find((p) => JSON.stringify(p.scenario) === JSON.stringify(sim.scenario));
    const label = preset?.label ?? (sim.scenario.accountExists ? 'existing account' : 'new account');
    const text = journeyReport(sim.result, model.nodes, label);
    downloadBlob(`journey-${slug(model.nodes.get(sim.journey)?.id ?? 'journey')}.md`, new Blob([text], { type: 'text/markdown' }));
    setDialog(undefined);
  };

  const picture = async () => {
    if (useMap.getState().mode === '3d') {
      setBusy(true);
      try {
        const blob = await captureOverview();
        if (!blob) throw new Error('The 3D view is not ready for a picture yet.');
        downloadBlob('overview-3d.png', blob);
        setDialog(undefined);
      } catch (e) {
        notify(e instanceof Error ? e.message : String(e), 'error');
      } finally {
        setBusy(false);
      }
      return;
    }
    const el = document.querySelector<HTMLElement>('.react-flow');
    if (!el) return;
    setBusy(true);
    try {
      const { toBlob } = await import('html-to-image');
      const skip = ['react-flow__controls', 'sim-panel', 'guide-panel', 'react-flow__node-toolbar'];
      const blob = await toBlob(el, {
        backgroundColor: '#1c1f24',
        pixelRatio: 2,
        filter: (node) => !(node instanceof HTMLElement && skip.some((c) => node.classList.contains(c))),
      });
      if (!blob) throw new Error('The picture could not be made.');
      const { level, label } = viewLabel(view, model);
      downloadBlob(`map-${slug(level)}-${slug(label)}.png`, blob);
      setDialog(undefined);
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dialog" role="dialog" aria-label="Export" data-testid="export-dialog">
      <h2>Export</h2>
      <ul className="export-list">
        <li>
          <button onClick={() => files(true)} data-testid="export-all">All policy files</button>
          <span className="muted">{model.snapshot.files.length} files in their original encoding{model.snapshot.files.length > 1 ? ', as a zip' : ''}.</span>
        </li>
        <li>
          <button onClick={() => files(false)} disabled={!modified} data-testid="export-changed">Changed files</button>
          <span className="muted">{modified ? `${modified} file${modified > 1 ? 's' : ''} changed since loading.` : 'No file has changed.'}</span>
        </li>
        <li>
          <button onClick={report} data-testid="export-report">Problems report</button>
          <span className="muted">Every problem with its file and line, as Markdown.</span>
        </li>
        <li>
          <button onClick={walkthrough} disabled={!sim} data-testid="export-journey">Journey walk-through</button>
          <span className="muted">{sim ? 'The simulated path, step by step, as Markdown.' : 'Simulate a journey first.'}</span>
        </li>
        <li>
          <button onClick={picture} disabled={busy} data-testid="export-png">{busy ? 'Drawing…' : 'Picture of this view'}</button>
          <span className="muted">The map as you see it, as PNG.</span>
        </li>
      </ul>
      <div className="dialog-actions">
        <button onClick={() => setDialog(undefined)}>Close</button>
      </div>
    </div>
  );
}

/** A short message after an edit, or why an edit was refused. */
export function NoticeToast() {
  const notice = useMap((s) => s.notice);
  const [shown, setShown] = useState(notice);
  useEffect(() => {
    setShown(notice);
    if (!notice) return;
    const t = setTimeout(() => setShown(undefined), notice.tone === 'error' ? 6000 : 3500);
    return () => clearTimeout(t);
  }, [notice]);
  return (
    <AnimatePresence>
      {shown && (
        <motion.div
          key={shown.id}
          className={`notice ${shown.tone}`}
          role="status"
          data-testid="notice"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
        >
          {shown.text}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

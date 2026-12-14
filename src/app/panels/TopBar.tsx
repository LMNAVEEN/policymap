import { countBySeverity } from '../../core/validate/sort';
import { download } from '../edit/download';
import { useMap } from '../state/store';
import { viewLabel } from '../views/trail';

export function TopBar({ onLoadFiles }: { onLoadFiles: () => void }) {
  const model = useMap((s) => s.model)!;
  const trail = useMap((s) => s.trail);
  const schemaPending = useMap((s) => s.schemaPending);
  const issuesOpen = useMap((s) => s.issuesOpen);
  const reducedMotion = useMap((s) => s.reducedMotion);
  const history = useMap((s) => s.history);
  const ai = useMap((s) => s.aiSettings);
  const editing = useMap((s) => s.editing);
  const { goTo, setSearchOpen, setIssuesOpen, setReducedMotion, undo, redo, exportFiles, notify, setDialog } = useMap.getState();
  const counts = countBySeverity(model.issues);
  const modified = model.snapshot.files.filter((f) => f.modified).length;

  return (
    <header className="topbar">
      <span className="brand">PolicyMap</span>
      <nav className="crumbs" aria-label="Zoom levels">
        {trail.map((state, i) => {
          const { level, label } = viewLabel(state, model);
          const last = i === trail.length - 1;
          return (
            <button key={i} className={last ? 'crumb current' : 'crumb'} onClick={() => goTo(i)} aria-current={last ? 'page' : undefined}>
              <span className="crumb-level">{level}</span>
              <span className="crumb-label">{label}</span>
            </button>
          );
        })}
      </nav>
      <div className="topbar-actions">
        <div className="history" role="group" aria-label="History">
          <button disabled={!history.undo || editing} onClick={undo} title={history.undo ? `Undo: ${history.undo} (Ctrl+Z)` : 'Nothing to undo'} data-testid="undo">
            Undo
          </button>
          <button disabled={!history.redo || editing} onClick={redo} title={history.redo ? `Redo: ${history.redo} (Ctrl+Y)` : 'Nothing to redo'} data-testid="redo">
            Redo
          </button>
        </div>
        <button
          disabled={modified === 0}
          data-testid="download"
          title={modified ? 'Save the changed files, in their original encoding' : 'No file has changed'}
          onClick={() =>
            exportFiles(false).then(download, (e: Error) => notify(e.message, 'error'))
          }
        >
          Download{modified > 0 && <span className="count info">{modified}</span>}
        </button>
        <button className="search-button" onClick={() => setSearchOpen(true)} title="Search (Ctrl+K)">
          Search <kbd>Ctrl K</kbd>
        </button>
        <button
          className={issuesOpen ? 'issue-toggle active' : 'issue-toggle'}
          onClick={() => setIssuesOpen(!issuesOpen)}
          data-testid="issue-toggle"
          title="Show problems"
        >
          <span className="count error">{counts.error}</span>
          <span className="count warning">{counts.warning}</span>
          <span className="count info">{counts.info}</span>
          {schemaPending ? <span className="pending">checking schema…</span> : <span className="pending done" data-testid="schema-done">schema checked</span>}
        </button>
        <button onClick={() => setDialog({ type: 'export' })} data-testid="export">Export</button>
        <button onClick={() => setDialog({ type: 'ai' })} data-testid="ai-settings" title="AI help: a local model explains problems and suggests fixes">
          {ai.enabled && ai.model ? `AI: ${ai.model}` : 'AI off'}
        </button>
        <label className="toggle" title="Turn off animations">
          <input type="checkbox" checked={reducedMotion} onChange={(e) => setReducedMotion(e.target.checked)} />
          Reduce motion
        </label>
        <button onClick={onLoadFiles}>Load files</button>
      </div>
    </header>
  );
}

import { countBySeverity } from '../../core/validate/sort';
import { useMap } from '../state/store';
import { viewLabel } from '../views/trail';

export function TopBar({ onLoadFiles }: { onLoadFiles: () => void }) {
  const model = useMap((s) => s.model)!;
  const trail = useMap((s) => s.trail);
  const schemaPending = useMap((s) => s.schemaPending);
  const issuesOpen = useMap((s) => s.issuesOpen);
  const reducedMotion = useMap((s) => s.reducedMotion);
  const { goTo, setSearchOpen, setIssuesOpen, setReducedMotion } = useMap.getState();
  const counts = countBySeverity(model.issues);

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
        <label className="toggle" title="Turn off animations">
          <input type="checkbox" checked={reducedMotion} onChange={(e) => setReducedMotion(e.target.checked)} />
          Reduce motion
        </label>
        <button onClick={onLoadFiles}>Load files</button>
      </div>
    </header>
  );
}

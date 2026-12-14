import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import type { CheckedFix, EditResult } from '../../core/edit';
import { useMap } from '../state/store';
import { nodeTitle } from '../views/text';
import { DiffView } from './DiffView';
import { WHY } from './explain';

const MAX_LISTED = 2;

/**
 * Opens beside the node an edit broke: what broke, why, which journeys it affects,
 * and a fix that code proposed and re-validated. Nothing changes until Apply.
 */
export function GuideCard({ edit }: { edit: EditResult }) {
  const model = useMap((s) => s.model)!;
  const editing = useMap((s) => s.editing);
  const { fixesFor, run, undo, closeGuide, jumpTo } = useMap.getState();
  const broken = edit.added.filter((i) => i.severity === 'error');
  const first = broken[0];
  const [fixes, setFixes] = useState<CheckedFix[] | 'loading' | 'failed'>('loading');
  const [choice, setChoice] = useState(0);

  useEffect(() => {
    if (!first) return;
    let current = true;
    setFixes('loading');
    setChoice(0);
    fixesFor(first).then(
      (list) => current && setFixes(list),
      () => current && setFixes('failed'),
    );
    return () => {
      current = false;
    };
  }, [first, fixesFor]);

  if (!first) return null;
  const fix = Array.isArray(fixes) ? fixes[choice] : undefined;
  const journeys = edit.impact.journeys.map((k) => model.nodes.get(k)).filter((n) => !!n);

  return (
    <motion.div
      className="guide"
      data-testid="guide"
      role="dialog"
      aria-label="What this edit broke"
      initial={{ opacity: 0, x: -8 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.2 }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="guide-head">
        <span className="guide-title">
          {edit.label} broke {broken.length === 1 ? 'one thing' : `${broken.length} things`}
        </span>
        <button className="icon" onClick={closeGuide} aria-label="Close guide">×</button>
      </div>

      <section>
        <h4>What broke</h4>
        <ul className="issue-list">
          {broken.slice(0, MAX_LISTED).map((issue, i) => (
            <li key={i} className="error">
              <span className="dot" />
              <span>
                {issue.message}
                {issue.at && <span className="where"> {issue.at.file}:{issue.at.startLine}</span>}
              </span>
            </li>
          ))}
          {broken.length > MAX_LISTED && <li className="muted">and {broken.length - MAX_LISTED} more like it</li>}
        </ul>
      </section>

      <section>
        <h4>Why</h4>
        <p>{WHY[first.code]}</p>
      </section>

      {journeys.length > 0 && (
        <section>
          <h4>Affected journeys</h4>
          <div className="chips">
            {journeys.map((j) => (
              <button key={j.key} className="chip-button" onClick={() => jumpTo(j.key)}>
                {nodeTitle(j)}
              </button>
            ))}
          </div>
        </section>
      )}

      <section>
        <h4>Suggested fix</h4>
        {fixes === 'loading' && <p className="muted">Looking for a fix and checking it…</p>}
        {fixes === 'failed' && <p className="muted">The fix could not be prepared. Undo the edit, or change the XML.</p>}
        {Array.isArray(fixes) && !fix && <p className="muted">No fix can be written automatically for this. Undo the edit, or change the XML.</p>}
        {Array.isArray(fixes) && fixes.length > 1 && (
          <div className="fix-options" role="radiogroup">
            {fixes.map((f, i) => (
              <label key={i}>
                <input type="radio" checked={i === choice} onChange={() => setChoice(i)} /> {f.title}
              </label>
            ))}
          </div>
        )}
        {fix && (
          <>
            {fixes.length === 1 && <p className="fix-title">{fix.title}</p>}
            <p className="muted">{fix.detail}</p>
            <DiffView diffs={fix.preview.diffs} maxLines={14} />
            <p className="recheck" data-testid="recheck">
              Checked again with the fix: errors {fix.preview.errorsBefore} → {fix.preview.errorsAfter}.
            </p>
          </>
        )}
      </section>

      <div className="guide-actions">
        {fix && (
          <button className="button primary" disabled={editing} onClick={() => run(fix.command)} data-testid="apply-fix">
            Apply fix
          </button>
        )}
        <button disabled={editing} onClick={undo} data-testid="undo-edit">Undo the edit</button>
      </div>
    </motion.div>
  );
}

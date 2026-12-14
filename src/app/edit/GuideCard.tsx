import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import type { CheckedFix } from '../../core/edit';
import type { Guide } from '../state/store';
import { useMap } from '../state/store';
import { nodeTitle } from '../views/text';
import { AiHelp } from './AiHelp';
import { DiffView } from './DiffView';
import { WHY } from './explain';

const MAX_LISTED = 2;

/**
 * Opens beside the node a problem sits on: what broke, why, which journeys it affects,
 * and a fix that code proposed and re-validated. A local model can explain more and
 * propose another fix, which is checked the same way. Nothing changes until Apply.
 */
export function GuideCard({ guide }: { guide: Guide }) {
  const model = useMap((s) => s.model)!;
  const editing = useMap((s) => s.editing);
  const history = useMap((s) => s.history);
  const { fixesFor, run, undo, closeGuide, jumpTo } = useMap.getState();
  const issues = guide.issues;
  const first = issues[0];
  const severity = first?.severity ?? 'error';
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
  const journeys = guide.impact.journeys.map((k) => model.nodes.get(k)).filter((n) => !!n);

  return (
    <motion.div
      className={`guide ${severity}`}
      data-testid="guide"
      role="dialog"
      aria-label={guide.title}
      initial={{ opacity: 0, x: -8 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.2 }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="guide-head">
        <span className="guide-title">{guide.title}</span>
        <button className="icon" onClick={closeGuide} aria-label="Close guide">×</button>
      </div>

      <section>
        <h4>{guide.edit ? 'What broke' : 'What is wrong'}</h4>
        <ul className="issue-list">
          {issues.slice(0, MAX_LISTED).map((issue, i) => (
            <li key={i} className={issue.severity}>
              <span className="dot" />
              <span>
                {issue.message}
                {issue.at && <span className="where"> {issue.at.file}:{issue.at.startLine}</span>}
              </span>
            </li>
          ))}
          {issues.length > MAX_LISTED && <li className="muted">and {issues.length - MAX_LISTED} more like it</li>}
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
        {fixes === 'failed' && <p className="muted">The fix could not be prepared.</p>}
        {Array.isArray(fixes) && !fix && (
          <p className="muted">No fix can be written by code for this. {guide.edit ? 'Undo the edit, ask the AI, or change the XML.' : 'Ask the AI, or change the XML.'}</p>
        )}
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

      <AiHelp key={issues.map((i) => i.message).join('|')} guide={guide} offered={Array.isArray(fixes) ? fixes.map((f) => f.title) : []} />

      {(fix || (guide.edit && history.undo)) && (
        <div className="guide-actions">
          {fix && (
            <button className="button primary" disabled={editing} onClick={() => run(fix.command)} data-testid="apply-fix">
              Apply suggested fix
            </button>
          )}
          {guide.edit && history.undo && (
            <button disabled={editing} onClick={undo} data-testid="undo-edit">Undo the edit</button>
          )}
        </div>
      )}
    </motion.div>
  );
}

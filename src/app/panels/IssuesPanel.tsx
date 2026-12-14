import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import type { Severity } from '../../core/validate';
import { useMap } from '../state/store';

const LABEL: Record<Severity, string> = { error: 'Errors', warning: 'Warnings', info: 'Information' };

/** Every problem in one list. Clicking one flies to the item it is about. */
export function IssuesPanel() {
  const open = useMap((s) => s.issuesOpen);
  return (
    <AnimatePresence>
      {open && (
        <motion.section
          key="issues"
          className="issues-panel"
          initial={{ y: 24, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 24, opacity: 0 }}
          transition={{ duration: 0.2 }}
          data-testid="issues-panel"
        >
          <Issues />
        </motion.section>
      )}
    </AnimatePresence>
  );
}

function Issues() {
  const model = useMap((s) => s.model)!;
  const { jumpTo, setIssuesOpen, openGuide } = useMap.getState();
  const [shown, setShown] = useState<Record<Severity, boolean>>({ error: true, warning: true, info: false });
  const list = model.issues.filter((i) => shown[i.severity]);

  return (
    <>
      <div className="issues-head">
        {(Object.keys(LABEL) as Severity[]).map((s) => (
          <label key={s} className={`chip ${s}`}>
            <input type="checkbox" checked={shown[s]} onChange={(e) => setShown({ ...shown, [s]: e.target.checked })} />
            {LABEL[s]} {model.issues.filter((i) => i.severity === s).length}
          </label>
        ))}
        <button className="close" onClick={() => setIssuesOpen(false)} aria-label="Close problems">Close</button>
      </div>
      {list.length === 0 ? (
        <p className="muted empty">No problems to show.</p>
      ) : (
        <ul className="issue-rows">
          {list.slice(0, 500).map((issue, i) => {
            const target = model.primaryNodeOf(issue);
            return (
              <li key={i} className={issue.severity}>
                <button className="issue-row" onClick={() => target && jumpTo(target)} disabled={!target} data-testid="issue-row">
                  <span className="dot" />
                  <span className="issue-message">{issue.message}</span>
                  {issue.at && <span className="where">{issue.at.file}:{issue.at.startLine}</span>}
                </button>
                {target && (
                  <button className="guide-button" onClick={() => openGuide(issue)} data-testid="issue-guide" title="Explain this and suggest a fix">
                    Guide
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

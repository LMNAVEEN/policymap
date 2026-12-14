import type { FileDiff } from '../../core/edit';

/** A unified diff: removed lines in red, added lines in the accent colour, with a little context. */
export function DiffView({ diffs, maxLines = 40 }: { diffs: FileDiff[]; maxLines?: number }) {
  let budget = maxLines;
  return (
    <div className="diff" data-testid="diff">
      {diffs.map((d) => (
        <div key={d.file}>
          <div className="diff-file">
            {d.file} <span className="diff-add">+{d.added}</span> <span className="diff-del">−{d.removed}</span>
          </div>
          {d.hunks.map((hunk, h) => {
            if (budget <= 0) return null;
            const shown = hunk.slice(0, budget);
            budget -= shown.length;
            return (
              <pre key={h} className="diff-hunk">
                {shown.map((l, i) => (
                  <div key={i} className={l.kind === '+' ? 'diff-line add' : l.kind === '-' ? 'diff-line del' : 'diff-line'}>
                    <span className="ln">{l.kind === '+' ? l.newLine : l.oldLine}</span>
                    <span className="sign">{l.kind}</span>
                    {l.text.replace(/^﻿/, '') || ' '}
                  </div>
                ))}
              </pre>
            );
          })}
        </div>
      ))}
      {budget <= 0 && <div className="muted diff-more">The change is longer; only its start is shown.</div>}
    </div>
  );
}

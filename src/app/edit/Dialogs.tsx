import { AnimatePresence, motion } from 'motion/react';
import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { dependentsOf, isStructural } from '../../core/edit/impact';
import type { Preview } from '../../core/edit';
import { describeRef } from '../panels/DetailPanel';
import { useMap } from '../state/store';
import { KIND_LABEL, nodeTitle } from '../views/text';
import { DiffView } from './DiffView';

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

import { AnimatePresence, motion } from 'motion/react';
import { useMemo, useState } from 'react';
import type { EdgeKind, Fragment, GraphEdge } from '../../core/policy';
import { REFERENCE_SHAPE } from '../../core/edit/shapes';
import type { Issue } from '../../core/validate';
import { EditSection } from '../edit/EditSection';
import type { ModelIndex } from '../model/ModelIndex';
import { useMap } from '../state/store';
import { drillFor } from '../views/buildView';
import { KIND_LABEL, nodeTitle } from '../views/text';

const EDGE_TEXT: Record<EdgeKind, [uses: string, usedBy: string]> = {
  basePolicy: ['Base policy', 'Extended by'],
  defines: ['Defines', 'Defined in policy'],
  hasStep: ['Steps', 'Journey'],
  hasPrecondition: ['Preconditions', 'Step'],
  hasExchange: ['Claims exchanges', 'Step'],
  defaultJourney: ['Default journey', 'Default journey of'],
  endpointJourney: ['Endpoint journeys', 'Endpoint of'],
  relyingPartyProfile: ['Relying party profile', 'Relying party of'],
  selectsExchange: ['Offers exchanges', 'Offered by'],
  validatesExchange: ['Validation exchange', 'Validation exchange of'],
  invokesProfile: ['Runs', 'Run by'],
  issuer: ['Token issuer', 'Issuer for'],
  subJourney: ['Invokes sub journey', 'Invoked by'],
  conditionClaim: ['Tests claim', 'Tested by'],
  inputClaim: ['Input claims', 'Input of'],
  outputClaim: ['Output claims', 'Output of'],
  persistedClaim: ['Persisted claims', 'Persisted by'],
  displayClaim: ['Display claims', 'Displayed by'],
  displayControl: ['Display controls', 'Used on'],
  inputTransformation: ['Input transformations', 'Input transformation of'],
  outputTransformation: ['Output transformations', 'Output transformation of'],
  validationProfile: ['Validation profiles', 'Validates for'],
  sessionProfile: ['Session management', 'Session management for'],
  includes: ['Includes', 'Included by'],
  contentDefinition: ['Page', 'Page of'],
};

const HIDDEN_IN_LISTS = new Set<EdgeKind>(['defines']);

export function DetailPanel() {
  const selected = useMap((s) => s.selected);
  return (
    <AnimatePresence>
      {selected && (
        <motion.aside
          key="details"
          className="details"
          initial={{ x: 40, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: 40, opacity: 0 }}
          transition={{ duration: 0.2 }}
          data-testid="details"
        >
          <Details key={selected} nodeKey={selected} />
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

function Details({ nodeKey }: { nodeKey: string }) {
  const model = useMap((s) => s.model)!;
  const { select, drill, editIn2d } = useMap.getState();
  const mode = useMap((s) => s.mode);

  if (nodeKey.startsWith('missing:')) return <MissingDetails model={model} targetKey={nodeKey.slice('missing:'.length)} />;
  const node = model.nodes.get(nodeKey);
  if (!node) return null;
  const drillTo = drillFor(node);
  const issues = model.issuesOf.get(node.key) ?? [];

  return (
    <>
      <div className="details-head">
        <div className="details-kind">{KIND_LABEL[node.kind]}</div>
        <h2 className="details-title">{nodeTitle(node)}</h2>
        {node.label && node.label !== node.id && node.kind !== 'step' && <div className="details-sub">{node.label}</div>}
        <div className="details-actions">
          {mode === '3d' ? (
            <button onClick={() => editIn2d(node.key)} data-testid="details-edit-2d">Edit in 2D</button>
          ) : (
            drillTo && <button onClick={() => drill(drillTo)}>Open</button>
          )}
          <button onClick={() => select(undefined)} aria-label="Close details">Close</button>
        </div>
      </div>

      {issues.length > 0 && (
        <section>
          <h3>Problems</h3>
          <IssueList issues={issues} />
        </section>
      )}

      {Object.keys(node.props).length > 0 && (
        <section>
          <h3>Properties</h3>
          <dl className="props">
            {Object.entries(node.props).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {mode === '2d' ? (
        <EditSection node={node} />
      ) : (
        <section>
          <h3>Edit</h3>
          <p className="muted small-text">All editing happens in the 2D map, where every change is checked and can be undone.</p>
        </section>
      )}

      <EdgeGroups title="Uses" edges={model.edgesFrom(node.key)} model={model} direction="out" />
      <EdgeGroups title="Used by" edges={model.edgesTo(node.key)} model={model} direction="in" />
      <SourceView fragments={node.fragments} model={model} />
    </>
  );
}

function MissingDetails({ model, targetKey }: { model: ModelIndex; targetKey: string }) {
  const refs = model.edgesTo(targetKey);
  const kind = targetKey.slice(0, targetKey.indexOf(':')) as keyof typeof KIND_LABEL;
  return (
    <>
      <div className="details-head">
        <div className="details-kind error-text">Missing {KIND_LABEL[kind]?.toLowerCase() ?? 'item'}</div>
        <h2 className="details-title">{refs[0]?.targetId ?? targetKey}</h2>
        <div className="details-sub">Referenced, but not defined in the policy or its base policies.</div>
      </div>
      <EdgeGroups title="Referenced by" edges={refs} model={model} direction="in" />
    </>
  );
}

function EdgeGroups({ title, edges, model, direction }: { title: string; edges: GraphEdge[]; model: ModelIndex; direction: 'in' | 'out' }) {
  const jumpTo = useMap((s) => s.jumpTo);
  const run = useMap((s) => s.run);
  const editing = useMap((s) => s.editing);
  const canEdit = useMap((s) => s.mode === '2d');
  const groups = new Map<EdgeKind, GraphEdge[]>();
  for (const e of edges) {
    if (HIDDEN_IN_LISTS.has(e.kind)) continue;
    groups.set(e.kind, [...(groups.get(e.kind) ?? []), e]);
  }
  if (!groups.size) return null;
  return (
    <section>
      <h3>{title}</h3>
      {[...groups].map(([kind, list]) => (
        <div key={kind} className="edge-group">
          <div className="edge-group-title">
            {EDGE_TEXT[kind][direction === 'out' ? 0 : 1]} <span className="muted">{list.length}</span>
          </div>
          <ul className="refs">
            {list.slice(0, 50).map((e, i) => {
              const key = direction === 'out' ? e.to : e.from;
              const other = model.nodes.get(key);
              const missing = direction === 'out' && !e.resolved;
              const text = other ? describeRef(model, other.key) : e.targetId ?? key;
              return (
                <li key={i}>
                  {missing ? (
                    <span className="error-text" title="Not defined">{text} (missing)</span>
                  ) : (
                    <button className="link" onClick={() => jumpTo(key)}>{text}</button>
                  )}
                  {e.defaultValue !== undefined && <span className="muted"> default {e.defaultValue}</span>}
                  {canEdit && direction === 'out' && e.at && e.kind in REFERENCE_SHAPE && (
                    <button
                      className="icon remove"
                      title="Remove this reference"
                      aria-label={`Remove ${e.targetId}`}
                      disabled={editing}
                      onClick={() => run({ type: 'removeReference', file: e.at!.file, start: e.at!.start })}
                    >
                      ×
                    </button>
                  )}
                </li>
              );
            })}
            {list.length > 50 && <li className="muted">and {list.length - 50} more</li>}
          </ul>
        </div>
      ))}
    </section>
  );
}

export function describeRef(model: ModelIndex, key: string): string {
  const n = model.nodes.get(key)!;
  if (n.kind === 'step' || n.kind === 'claimsExchange' || n.kind === 'precondition') {
    const journey = model.journeyOf(key);
    return `${journey?.id ?? ''} · ${nodeTitle(n)}`;
  }
  return nodeTitle(n);
}

function IssueList({ issues }: { issues: Issue[] }) {
  const openGuide = useMap((s) => s.openGuide);
  return (
    <ul className="issue-list">
      {issues.map((issue, i) => (
        <li key={i} className={issue.severity}>
          <span className="dot" />
          <span>
            {issue.message}
            {issue.at && <span className="where"> {issue.at.file}:{issue.at.startLine}</span>}{' '}
            <button className="link small" onClick={() => openGuide(issue)} data-testid="details-guide">Guide</button>
          </span>
        </li>
      ))}
    </ul>
  );
}

const MAX_SOURCE_LINES = 150;

/** The XML of one definition, read-only, with problem lines marked. */
function SourceView({ fragments, model }: { fragments: Fragment[]; model: ModelIndex }) {
  const [index, setIndex] = useState(fragments.length - 1);
  const fragment = fragments[Math.min(index, fragments.length - 1)];
  const file = fragment ? model.files.get(fragment.file) : undefined;
  const lines = useMemo(() => file?.text.split(/\r\n|\r|\n/) ?? [], [file]);
  if (!fragment || !file) return null;

  const marks = new Map<number, string>();
  for (const issue of model.issues) {
    if (issue.at?.file !== fragment.file) continue;
    if (issue.at.startLine < fragment.startLine || issue.at.startLine > fragment.endLine) continue;
    const prev = marks.get(issue.at.startLine);
    if (prev !== 'error') marks.set(issue.at.startLine, issue.severity);
  }
  const end = Math.min(fragment.endLine, fragment.startLine + MAX_SOURCE_LINES - 1);
  const shown = lines.slice(fragment.startLine - 1, end);

  return (
    <section>
      <h3>Source</h3>
      {fragments.length > 1 && (
        <div className="fragment-tabs" role="tablist">
          {fragments.map((f, i) => (
            <button key={i} role="tab" aria-selected={i === index} className={i === index ? 'tab active' : 'tab'} onClick={() => setIndex(i)} title={f.policyId}>
              {f.file}
            </button>
          ))}
        </div>
      )}
      <div className="source-file">
        {fragment.file}, lines {fragment.startLine}–{fragment.endLine}
      </div>
      <pre className="source">
        {shown.map((line, i) => {
          const n = fragment.startLine + i;
          return (
            <div key={n} className={marks.has(n) ? `line ${marks.get(n)}` : 'line'}>
              <span className="ln">{n}</span>
              {line.replace(/^﻿/, '') || ' '}
            </div>
          );
        })}
        {end < fragment.endLine && <div className="line muted">… {fragment.endLine - end} more lines</div>}
      </pre>
    </section>
  );
}

export { IssueList };

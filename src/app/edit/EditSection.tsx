import { useId, useMemo, useState } from 'react';
import { ID_ATTRIBUTE } from '../../core/edit/ids';
import { REFERENCE_SHAPE } from '../../core/edit/shapes';
import type { AddableKind, ReferenceRelation } from '../../core/edit';
import type { GraphNode, NodeKind } from '../../core/policy';
import type { ModelIndex } from '../model/ModelIndex';
import { useMap } from '../state/store';
import { KIND_LABEL } from '../views/text';

/** Edit controls for one item: rename, move, add, edit its XML, delete. */
export function EditSection({ node }: { node: GraphNode }) {
  const model = useMap((s) => s.model)!;
  const editing = useMap((s) => s.editing);
  const { run, setDialog } = useMap.getState();

  return (
    <section className="edit" data-testid="edit-section">
      <h3>Edit</h3>
      {ID_ATTRIBUTE[node.kind] && <RenameForm key={node.key} node={node} model={model} />}
      <div className="edit-buttons">
        {node.kind === 'step' && (
          <>
            <button disabled={editing} onClick={() => run({ type: 'move', node: node.key, direction: -1 })}>Move up</button>
            <button disabled={editing} onClick={() => run({ type: 'move', node: node.key, direction: 1 })}>Move down</button>
          </>
        )}
        <button onClick={() => setDialog({ type: 'xml', key: node.key, fragment: node.fragments.length - 1 })} data-testid="edit-xml">
          Edit XML
        </button>
        {node.kind !== 'policy' && (
          <button className="danger" onClick={() => setDialog({ type: 'delete', key: node.key })} data-testid="delete">
            Delete…
          </button>
        )}
      </div>
      <AddForm node={node} model={model} />
    </section>
  );
}

function RenameForm({ node, model }: { node: GraphNode; model: ModelIndex }) {
  const editing = useMap((s) => s.editing);
  const run = useMap((s) => s.run);
  const [id, setId] = useState(node.id);
  const [update, setUpdate] = useState(true);
  const refs = model.edgesTo(node.key).filter((e) => e.targetId !== undefined).length;
  const trimmed = id.trim();
  const valid = trimmed !== '' && trimmed !== node.id && !/\s/.test(trimmed);

  return (
    <form
      className="edit-row"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) run({ type: 'rename', node: node.key, newId: trimmed, updateReferences: update && refs > 0 });
      }}
    >
      <label className="field">
        <span>Id</span>
        <input value={id} onChange={(e) => setId(e.target.value)} spellCheck={false} data-testid="rename-input" />
      </label>
      {refs > 0 && (
        <label className="check">
          <input type="checkbox" checked={update} onChange={(e) => setUpdate(e.target.checked)} data-testid="rename-refs" />
          Also update the {refs === 1 ? 'reference' : `${refs} references`} to it
        </label>
      )}
      <button type="submit" disabled={!valid || editing} data-testid="rename">Rename</button>
    </form>
  );
}

const ADDABLE: AddableKind[] = ['claim', 'technicalProfile', 'claimsTransformation', 'contentDefinition', 'journey', 'subJourney'];

const RELATIONS: Record<'technicalProfile' | 'claimsTransformation', ReferenceRelation[]> = {
  technicalProfile: ['inputClaim', 'outputClaim', 'persistedClaim', 'displayClaim', 'inputTransformation', 'outputTransformation', 'validationProfile', 'includes', 'sessionProfile'],
  claimsTransformation: ['inputClaim', 'outputClaim'],
};

/** Ids that exist for a kind, for suggestions while typing. */
function useIds(model: ModelIndex, kind: NodeKind): string[] {
  return useMemo(() => [...new Set([...model.nodes.values()].filter((n) => n.kind === kind).map((n) => n.id))].sort(), [model, kind]);
}

function AddForm({ node, model }: { node: GraphNode; model: ModelIndex }) {
  if (node.kind === 'policy') return <AddItem node={node} />;
  if (node.kind === 'journey' || node.kind === 'subJourney') return <AddStep node={node} model={model} />;
  if (node.kind === 'step') return <AddToStep node={node} model={model} />;
  if (node.kind === 'technicalProfile' || node.kind === 'claimsTransformation') return <AddReference node={node} kind={node.kind} model={model} />;
  return null;
}

function AddItem({ node }: { node: GraphNode }) {
  const run = useMap((s) => s.run);
  const [kind, setKind] = useState<AddableKind>('claim');
  const [id, setId] = useState('');
  return (
    <form
      className="edit-row"
      onSubmit={(e) => {
        e.preventDefault();
        if (id.trim()) run({ type: 'add', kind, id: id.trim(), policyId: node.id });
        setId('');
      }}
    >
      <span className="edit-label">Add to this policy</span>
      <div className="inline">
        <select value={kind} onChange={(e) => setKind(e.target.value as AddableKind)} aria-label="Kind of item">
          {ADDABLE.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </select>
        <input placeholder="Id" value={id} onChange={(e) => setId(e.target.value)} spellCheck={false} aria-label="Id of the new item" />
        <button type="submit" disabled={!id.trim()}>Add</button>
      </div>
    </form>
  );
}

function AddStep({ node, model }: { node: GraphNode; model: ModelIndex }) {
  const run = useMap((s) => s.run);
  const profiles = useIds(model, 'technicalProfile');
  const [tp, setTp] = useState('');
  const list = useId();
  const steps = model.stepsOf(node.key).length;
  return (
    <form
      className="edit-row"
      onSubmit={(e) => {
        e.preventDefault();
        const id = tp.trim();
        if (id) run({ type: 'addStep', journey: node.key, position: steps, exchangeId: `${id.replace(/[^A-Za-z0-9]/g, '')}Exchange`, technicalProfile: id });
        setTp('');
      }}
    >
      <span className="edit-label">Add a step that runs</span>
      <div className="inline">
        <input list={list} placeholder="Technical profile" value={tp} onChange={(e) => setTp(e.target.value)} spellCheck={false} aria-label="Technical profile to run" />
        <datalist id={list}>{profiles.map((p) => <option key={p} value={p} />)}</datalist>
        <button type="submit" disabled={!tp.trim()}>Add step</button>
      </div>
    </form>
  );
}

function AddToStep({ node, model }: { node: GraphNode; model: ModelIndex }) {
  const run = useMap((s) => s.run);
  const claims = useIds(model, 'claim');
  const profiles = useIds(model, 'technicalProfile');
  const [what, setWhat] = useState<'precondition' | 'exchange'>('precondition');
  const [value, setValue] = useState('');
  const list = useId();
  const options = what === 'precondition' ? claims : profiles;
  return (
    <form
      className="edit-row"
      onSubmit={(e) => {
        e.preventDefault();
        const id = value.trim();
        if (!id) return;
        if (what === 'precondition') run({ type: 'addPrecondition', step: node.key, claim: id, exists: true });
        else run({ type: 'addExchange', step: node.key, exchangeId: `${id.replace(/[^A-Za-z0-9]/g, '')}Exchange`, technicalProfile: id });
        setValue('');
      }}
    >
      <span className="edit-label">Add to this step</span>
      <div className="inline">
        <select value={what} onChange={(e) => setWhat(e.target.value as typeof what)} aria-label="What to add">
          <option value="precondition">Skip if claim exists</option>
          <option value="exchange">Claims exchange</option>
        </select>
        <input list={list} placeholder={what === 'precondition' ? 'Claim' : 'Technical profile'} value={value} onChange={(e) => setValue(e.target.value)} spellCheck={false} aria-label="Id" />
        <datalist id={list}>{options.map((p) => <option key={p} value={p} />)}</datalist>
        <button type="submit" disabled={!value.trim()}>Add</button>
      </div>
    </form>
  );
}

function AddReference({ node, kind, model }: { node: GraphNode; kind: 'technicalProfile' | 'claimsTransformation'; model: ModelIndex }) {
  const run = useMap((s) => s.run);
  const [relation, setRelation] = useState<ReferenceRelation>('outputClaim');
  const [value, setValue] = useState('');
  const list = useId();
  const targets = useIds(model, REFERENCE_SHAPE[relation].targetKind);
  return (
    <form
      className="edit-row"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) run({ type: 'addReference', node: node.key, relation, targetId: value.trim() });
        setValue('');
      }}
    >
      <span className="edit-label">Add a reference</span>
      <div className="inline">
        <select value={relation} onChange={(e) => setRelation(e.target.value as ReferenceRelation)} aria-label="Kind of reference">
          {RELATIONS[kind].map((r) => <option key={r} value={r}>{REFERENCE_SHAPE[r].element}</option>)}
        </select>
        <input list={list} placeholder="Id" value={value} onChange={(e) => setValue(e.target.value)} spellCheck={false} aria-label="Id to reference" data-testid="reference-input" />
        <datalist id={list}>{targets.map((p) => <option key={p} value={p} />)}</datalist>
        <button type="submit" disabled={!value.trim()} data-testid="add-reference">Add</button>
      </div>
    </form>
  );
}

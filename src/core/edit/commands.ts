import { attr, attrValue, children } from '../xml';
import type { XmlElement } from '../xml';
import type { Fragment, GraphNode, NodeKind, Workspace, WorkspaceFile } from '../policy';
import { ID_ATTRIBUTE } from './ids';
import { ancestorsAt, elementAt, removalTarget, stepElements } from './locate';
import {
  PLACEMENT,
  REFERENCE_SHAPE,
  exchangeTemplate,
  preconditionTemplate,
  referenceTemplate,
  reindent,
  stepTemplate,
  template,
} from './templates';
import type { AddableKind, ReferenceRelation } from './templates';
import { applyEdits, escapeAttribute, escapeText, indentUnit, insertAtPath, insertChild, removeAttribute, removeElement, setAttribute } from './text';
import type { TextEdit } from './text';

/** A raw text replacement. `expected` guards against editing text that has changed since. */
export interface RawEdit {
  file: string;
  start: number;
  end: number;
  expected: string;
  text: string;
}

/** Every change the editor can make. Nodes are named by their graph key. */
export type Command =
  | { type: 'setAttribute'; node: string; attribute: string; value: string | null; fragment?: number }
  | { type: 'rename'; node: string; newId: string; updateReferences: boolean }
  | { type: 'delete'; node: string }
  | { type: 'add'; kind: AddableKind; id: string; policyId: string }
  | { type: 'addStep'; journey: string; position: number; exchangeId: string; technicalProfile: string }
  | { type: 'addExchange'; step: string; exchangeId: string; technicalProfile: string }
  | { type: 'addPrecondition'; step: string; claim: string; exists: boolean }
  | { type: 'addReference'; node: string; relation: ReferenceRelation; targetId: string; fragment?: number }
  | { type: 'removeReference'; file: string; start: number }
  | { type: 'move'; node: string; direction: -1 | 1 }
  | { type: 'renumberSteps'; journey: string }
  | { type: 'replaceText'; label: string; edits: RawEdit[] };

export { ID_ATTRIBUTE };

export class CommandError extends Error {}

/** What a command does: a label for the history, and the new text of each file it changes. */
export interface Plan {
  label: string;
  texts: Map<string, string>;
  /** Set when the command renames an item, so fixes can offer to follow the new name. */
  rename?: { kind: NodeKind; from: string; to: string };
}


const KIND_NAME: Record<NodeKind, string> = {
  policy: 'policy',
  journey: 'user journey',
  subJourney: 'sub journey',
  step: 'step',
  precondition: 'precondition',
  claimsExchange: 'claims exchange',
  technicalProfile: 'technical profile',
  claimsTransformation: 'claims transformation',
  claim: 'claim',
  contentDefinition: 'content definition',
  displayControl: 'display control',
};

/** Collects edits per file, then applies them in one go. */
class Edits {
  private byFile = new Map<string, TextEdit[]>();
  constructor(private ws: Workspace) {}

  file(path: string): WorkspaceFile {
    const f = this.ws.files.find((x) => x.path === path);
    if (!f) throw new CommandError(`File ${path} is not loaded.`);
    return f;
  }

  add(path: string, edit: TextEdit | null) {
    if (!edit) return;
    const list = this.byFile.get(path) ?? [];
    list.push(edit);
    this.byFile.set(path, list);
  }

  result(): Map<string, string> {
    const out = new Map<string, string>();
    for (const [path, edits] of this.byFile) {
      const source = this.file(path).doc.source;
      const text = applyEdits(source, edits);
      if (text !== source) out.set(path, text);
    }
    return out;
  }
}

function nodeOf(ws: Workspace, key: string): GraphNode {
  const node = ws.graph.nodes.get(key);
  if (!node) throw new CommandError('That item no longer exists. It may have been changed by an earlier edit.');
  return node;
}

function elementOf(ws: Workspace, fragment: Fragment): { file: WorkspaceFile; el: XmlElement } {
  const file = ws.files.find((f) => f.path === fragment.file);
  const el = file && elementAt(file.doc, fragment.start);
  if (!file || !el) throw new CommandError('The XML for this item has moved. Reload the item and try again.');
  return { file, el };
}

function pickFragment(node: GraphNode, index: number | undefined): Fragment {
  const f = node.fragments[index ?? node.fragments.length - 1];
  if (!f) throw new CommandError(`${node.id} has no definition to change.`);
  return f;
}

function checkId(id: string): string {
  const trimmed = id.trim();
  if (!trimmed) throw new CommandError('An Id cannot be empty.');
  if (/\s/.test(trimmed)) throw new CommandError('An Id cannot contain spaces.');
  return trimmed;
}

/** Writes a value into a reference's span, as an attribute value or as element text. */
function replaceSpan(source: string, start: number, end: number, value: string): TextEdit {
  const quote = source[start - 1];
  const isAttribute = (quote === '"' || quote === "'") && source[end] === quote;
  return { start, end, text: isAttribute ? escapeAttribute(value, quote) : escapeText(value) };
}

/** The element text with one attribute changed, for moving an element and renumbering it at once. */
function withAttribute(source: string, el: XmlElement, name: string, value: string): string {
  const edit = setAttribute(source, el, name, value);
  const text = source.slice(el.start, el.end);
  return text.slice(0, edit.start - el.start) + edit.text + text.slice(edit.end - el.start);
}

/** Order values of `steps` from index `from` on, shifted by `delta`. */
function shiftOrders(edits: Edits, path: string, source: string, steps: XmlElement[], from: number, delta: number) {
  for (const step of steps.slice(from)) {
    const order = Number(attrValue(step, 'Order'));
    if (Number.isFinite(order)) edits.add(path, setAttribute(source, step, 'Order', String(order + delta)));
  }
}

export function planCommand(ws: Workspace, cmd: Command): Plan {
  const edits = new Edits(ws);
  const done = (label: string, extra: Partial<Plan> = {}): Plan => {
    const texts = edits.result();
    if (!texts.size) throw new CommandError('This change would not change any file.');
    return { label, texts, ...extra };
  };

  switch (cmd.type) {
    case 'setAttribute': {
      const node = nodeOf(ws, cmd.node);
      // Default: the most derived definition that already has the attribute.
      let index = cmd.fragment ?? -1;
      for (let i = node.fragments.length - 1; index < 0 && i >= 0; i--) {
        if (attr(elementOf(ws, node.fragments[i]!).el, cmd.attribute) !== undefined) index = i;
      }
      const { file, el } = elementOf(ws, pickFragment(node, index >= 0 ? index : undefined));
      const src = file.doc.source;
      if (cmd.value === null) edits.add(file.path, removeAttribute(src, el, cmd.attribute));
      else edits.add(file.path, setAttribute(src, el, cmd.attribute, cmd.value));
      const verb = cmd.value === null ? `Remove ${cmd.attribute} from` : `Set ${cmd.attribute} on`;
      return done(`${verb} ${node.id}`);
    }

    case 'rename': {
      const node = nodeOf(ws, cmd.node);
      const idAttr = ID_ATTRIBUTE[node.kind];
      if (!idAttr) throw new CommandError(`A ${KIND_NAME[node.kind]} has no Id to rename.`);
      const newId = checkId(cmd.newId);
      if (newId === node.id) throw new CommandError('The new Id is the same as the old one.');
      for (const f of node.fragments) {
        const { file, el } = elementOf(ws, f);
        edits.add(file.path, setAttribute(file.doc.source, el, idAttr, newId));
      }
      if (cmd.updateReferences) {
        for (const edge of ws.graph.incoming.get(node.key) ?? []) {
          if (!edge.at || edge.targetId === undefined) continue;
          const file = edits.file(edge.at.file);
          edits.add(file.path, replaceSpan(file.doc.source, edge.at.start, edge.at.end, newId));
        }
      }
      return done(`Rename ${KIND_NAME[node.kind]} ${node.id} to ${newId}`, { rename: { kind: node.kind, from: node.id, to: newId } });
    }

    case 'delete': {
      const node = nodeOf(ws, cmd.node);
      if (node.kind === 'policy') throw new CommandError('Remove a whole policy file from the file list instead.');
      for (const f of node.fragments) {
        const { file, el } = elementOf(ws, f);
        const src = file.doc.source;
        const target = removalTarget(file.doc, el);
        edits.add(file.path, removeElement(src, target));
        if (node.kind === 'step' && target === el) {
          // Close the gap: later steps move up by one.
          const chain = ancestorsAt(file.doc, el.start);
          const journey = chain[chain.length - 3];
          if (journey) {
            const steps = stepElements(journey);
            shiftOrders(edits, file.path, src, steps, steps.indexOf(el) + 1, -1);
          }
        }
      }
      return done(`Delete ${KIND_NAME[node.kind]} ${node.kind === 'step' ? node.label : node.id}`);
    }

    case 'add': {
      const id = checkId(cmd.id);
      const policy = ws.graph.policies.get(cmd.policyId);
      if (!policy) throw new CommandError(`Policy ${cmd.policyId} is not loaded.`);
      const file = edits.file(policy.file);
      const root = file.doc.root!;
      const place = PLACEMENT[cmd.kind];
      const snippet = reindent(template(cmd.kind, id), indentUnit(file.doc.source, file.doc));
      edits.add(file.path, insertAtPath(file.doc.source, file.doc, root, place.path, place.child, snippet));
      return done(`Add ${KIND_NAME[cmd.kind]} ${id}`);
    }

    case 'addStep': {
      const journey = nodeOf(ws, cmd.journey);
      const { file, el } = elementOf(ws, pickFragment(journey, undefined));
      const src = file.doc.source;
      const steps = stepElements(el);
      const position = Math.max(0, Math.min(cmd.position, steps.length));
      const snippet = reindent(stepTemplate(position + 1, checkId(cmd.exchangeId), checkId(cmd.technicalProfile)), indentUnit(src, file.doc));
      const container = children(el, 'OrchestrationSteps')[0];
      if (container) edits.add(file.path, insertChild(src, file.doc, container, 'OrchestrationStep', snippet, position));
      else edits.add(file.path, insertAtPath(src, file.doc, el, ['OrchestrationSteps'], 'OrchestrationStep', snippet));
      shiftOrders(edits, file.path, src, steps, position, +1);
      return done(`Add step ${position + 1} to ${journey.id}`);
    }

    case 'addExchange': {
      const step = nodeOf(ws, cmd.step);
      const { file, el } = elementOf(ws, pickFragment(step, undefined));
      const snippet = exchangeTemplate(checkId(cmd.exchangeId), checkId(cmd.technicalProfile));
      edits.add(file.path, insertAtPath(file.doc.source, file.doc, el, ['ClaimsExchanges'], 'ClaimsExchange', snippet));
      return done(`Add exchange ${cmd.exchangeId} to ${step.label}`);
    }

    case 'addPrecondition': {
      const step = nodeOf(ws, cmd.step);
      const { file, el } = elementOf(ws, pickFragment(step, undefined));
      const src = file.doc.source;
      const snippet = reindent(preconditionTemplate(checkId(cmd.claim), cmd.exists), indentUnit(src, file.doc));
      edits.add(file.path, insertAtPath(src, file.doc, el, ['Preconditions'], 'Precondition', snippet));
      return done(`Add a precondition on ${cmd.claim} to ${step.label}`);
    }

    case 'addReference': {
      const node = nodeOf(ws, cmd.node);
      if (node.kind !== 'technicalProfile' && node.kind !== 'claimsTransformation') {
        throw new CommandError('References can be added to technical profiles and claims transformations.');
      }
      const shape = REFERENCE_SHAPE[cmd.relation];
      const { file, el } = elementOf(ws, pickFragment(node, cmd.fragment));
      const snippet = referenceTemplate(shape, checkId(cmd.targetId), node.kind === 'claimsTransformation');
      const path = shape.container ? [shape.container] : [];
      edits.add(file.path, insertAtPath(file.doc.source, file.doc, el, path, shape.element, snippet));
      return done(`Add ${shape.element} ${cmd.targetId} to ${node.id}`);
    }

    case 'removeReference': {
      const file = edits.file(cmd.file);
      const chain = ancestorsAt(file.doc, cmd.start);
      const el = chain[chain.length - 1];
      if (!el || cmd.start >= el.openEnd) throw new CommandError('That reference has moved. Reload the item and try again.');
      edits.add(file.path, removeElement(file.doc.source, removalTarget(file.doc, el)));
      return done(`Remove ${el.name} ${attrValue(el, 'ClaimTypeReferenceId') ?? attrValue(el, 'ReferenceId') ?? ''}`.trim());
    }

    case 'move': {
      const node = nodeOf(ws, cmd.node);
      if (node.kind !== 'step') throw new CommandError('Only steps can be moved.');
      const { file, el } = elementOf(ws, pickFragment(node, undefined));
      const src = file.doc.source;
      const siblings = children(ancestorsAt(file.doc, el.start).at(-2)!, 'OrchestrationStep');
      const i = siblings.indexOf(el);
      const other = siblings[i + cmd.direction];
      if (!other) throw new CommandError(cmd.direction < 0 ? 'This is already the first step.' : 'This is already the last step.');
      const orderA = attrValue(el, 'Order') ?? String(i + 1);
      const orderB = attrValue(other, 'Order') ?? String(i + cmd.direction + 1);
      // The two steps swap places and keep the numbering in place.
      edits.add(file.path, { start: el.start, end: el.end, text: withAttribute(src, other, 'Order', orderA) });
      edits.add(file.path, { start: other.start, end: other.end, text: withAttribute(src, el, 'Order', orderB) });
      return done(`Move step ${orderA} ${cmd.direction < 0 ? 'up' : 'down'}`);
    }

    case 'renumberSteps': {
      const journey = nodeOf(ws, cmd.journey);
      for (const f of journey.fragments) {
        const { file, el } = elementOf(ws, f);
        stepElements(el).forEach((step, i) => {
          if (attrValue(step, 'Order') !== String(i + 1)) edits.add(file.path, setAttribute(file.doc.source, step, 'Order', String(i + 1)));
        });
      }
      return done(`Renumber the steps of ${journey.id}`);
    }

    case 'replaceText': {
      for (const e of cmd.edits) {
        const file = edits.file(e.file);
        if (file.doc.source.slice(e.start, e.end) !== e.expected) {
          throw new CommandError('The text has changed since this edit was prepared. Try again.');
        }
        edits.add(file.path, { start: e.start, end: e.end, text: e.text });
      }
      return done(cmd.label);
    }
  }
}

/** A raw edit that writes `value` into a reference's span (attribute value or element text). */
export function retarget(file: WorkspaceFile, at: { start: number; end: number }, value: string): RawEdit {
  const src = file.doc.source;
  const e = replaceSpan(src, at.start, at.end, value);
  return { file: file.path, start: at.start, end: at.end, expected: src.slice(at.start, at.end), text: e.text };
}

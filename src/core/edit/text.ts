import { attr, children } from '../xml';
import type { XmlDocument, XmlElement } from '../xml';
import { childOrder } from './schemaOrder';

/** Replace source[start, end) with text. Offsets refer to the source before any edit. */
export interface TextEdit {
  start: number;
  end: number;
  text: string;
}

/** Applies non-overlapping edits to a source string. */
export function applyEdits(source: string, edits: TextEdit[]): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
  let out = source;
  let limit = Infinity;
  for (const e of sorted) {
    if (e.end > limit) throw new Error('Overlapping edits');
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
    limit = e.start;
  }
  return out;
}

export function newlineOf(source: string): string {
  const i = source.indexOf('\n');
  return i > 0 && source[i - 1] === '\r' ? '\r\n' : '\n';
}

export function escapeAttribute(value: string, quote: string): string {
  let out = value.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  out = quote === '"' ? out.replace(/"/g, '&quot;') : out.replace(/'/g, '&apos;');
  return out;
}

export function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Offset where the line holding `offset` starts. */
function lineStart(source: string, offset: number): number {
  let i = offset;
  while (i > 0 && source[i - 1] !== '\n' && source[i - 1] !== '\r') i--;
  return i;
}

/** The whitespace before an element on its line, or '' if something else comes first. */
export function indentOf(source: string, el: { start: number }): string {
  const before = source.slice(lineStart(source, el.start), el.start);
  return /^[ \t]*$/.test(before) ? before : '';
}

/** One step of indentation, guessed from a child's indent relative to its parent. */
export function indentUnit(source: string, doc: XmlDocument): string {
  const root = doc.root;
  const child = root && children(root)[0];
  if (root && child) {
    const outer = indentOf(source, root);
    const inner = indentOf(source, child);
    if (inner.startsWith(outer) && inner.length > outer.length) return inner.slice(outer.length);
  }
  return '  ';
}

/** Sets an attribute, keeping its quote style; adds it after the last attribute if missing. */
export function setAttribute(source: string, el: XmlElement, name: string, value: string): TextEdit {
  const a = attr(el, name);
  if (a) {
    return { start: a.valueStart, end: a.valueEnd, text: escapeAttribute(value, source[a.valueStart - 1]!) };
  }
  const last = el.attrs[el.attrs.length - 1];
  const at = last ? last.end : el.start + 1 + el.name.length;
  return { start: at, end: at, text: ` ${name}="${escapeAttribute(value, '"')}"` };
}

/** Removes an attribute and the space before it. */
export function removeAttribute(source: string, el: XmlElement, name: string): TextEdit | null {
  const a = attr(el, name);
  if (!a) return null;
  let start = a.start;
  while (start > 0 && /\s/.test(source[start - 1]!)) start--;
  return { start, end: a.end, text: '' };
}

/**
 * Removes an element. When it sits alone on its lines, its whole lines go too,
 * so no blank line is left behind.
 */
export function removeElement(source: string, el: XmlElement): TextEdit {
  const start = lineStart(source, el.start);
  const before = source.slice(start, el.start);
  let end = el.end;
  while (end < source.length && (source[end] === ' ' || source[end] === '\t')) end++;
  const atLineEnd = end === source.length || source[end] === '\n' || source[end] === '\r';
  if (/^[ \t]*$/.test(before) && atLineEnd) {
    if (source[end] === '\r') end++;
    if (source[end] === '\n') end++;
    return { start, end, text: '' };
  }
  return { start: el.start, end: el.end, text: '' };
}

/** Replaces an element's whole text. */
export function replaceElement(el: XmlElement, text: string): TextEdit {
  return { start: el.start, end: el.end, text };
}

/** Indents every line of a snippet after the first. */
function indentLines(snippet: string, indent: string, newline: string): string {
  return snippet.split(/\r?\n/).join(newline + indent);
}

/**
 * The first of the comments on the lines right above `el`, which describe it and should stay
 * with it; `el` itself when there are none.
 */
function leadingComments(source: string, parent: XmlElement, el: XmlElement): { start: number } {
  let anchor: { start: number } = el;
  const i = parent.children.indexOf(el);
  for (let j = i - 1; j >= 0; j--) {
    const node = parent.children[j]!;
    if (node.type === 'text') {
      const gap = source.slice(node.start, node.end);
      // Only whitespace with at most one line break: no blank line between comment and element.
      if (gap.trim() !== '' || (gap.match(/\n/g)?.length ?? 0) > 1) break;
      continue;
    }
    if (node.type !== 'comment' || indentOf(source, node) === '' && lineStart(source, node.start) !== node.start) break;
    anchor = node;
  }
  return anchor;
}

/**
 * Inserts a snippet as a child of `parent`, at a place the schema allows: after the last
 * sibling that the schema puts before it, or at `index` among siblings of the same name.
 * Indentation and line endings follow the file.
 */
export function insertChild(
  source: string,
  doc: XmlDocument,
  parent: XmlElement,
  childName: string,
  snippet: string,
  index?: number,
): TextEdit {
  const nl = newlineOf(source);
  const unit = indentUnit(source, doc);
  const kids = children(parent);

  // Siblings with the same name: insert among them.
  const same = kids.filter((k) => k.name === childName);
  let after: XmlElement | undefined;
  let before: XmlElement | undefined;
  if (same.length) {
    const i = index === undefined ? same.length : Math.max(0, Math.min(index, same.length));
    if (i < same.length) before = same[i];
    else after = same[same.length - 1];
  } else {
    // Otherwise follow the schema's order.
    const order = childOrder(parent.name);
    const rank = order.indexOf(childName);
    for (const k of kids) {
      const r = order.indexOf(k.name);
      if (rank >= 0 && r > rank) {
        before = k;
        break;
      }
      after = k;
    }
  }

  if (before) {
    const anchor = leadingComments(source, parent, before);
    const indent = indentOf(source, anchor);
    if (indent || lineStart(source, anchor.start) === anchor.start) {
      const at = lineStart(source, anchor.start);
      return { start: at, end: at, text: indent + indentLines(snippet, indent, nl) + nl };
    }
    return { start: anchor.start, end: anchor.start, text: indentLines(snippet, '', nl) + nl };
  }
  if (after) {
    const indent = indentOf(source, after);
    return { start: after.end, end: after.end, text: nl + indent + indentLines(snippet, indent, nl) };
  }

  // No element children yet: open the parent up.
  const outer = indentOf(source, parent);
  const inner = outer + unit;
  const body = nl + inner + indentLines(snippet, inner, nl) + nl + outer;
  if (parent.selfClosing) {
    let slash = parent.openEnd - 2;
    while (slash > parent.start && /\s/.test(source[slash - 1]!)) slash--;
    return { start: slash, end: parent.openEnd, text: `>${body}</${parent.name}>` };
  }
  const inside = source.slice(parent.openEnd, parent.closeStart);
  if (/^\s*$/.test(inside)) return { start: parent.openEnd, end: parent.closeStart, text: body };
  return { start: parent.closeStart, end: parent.closeStart, text: nl + inner + indentLines(snippet, inner, nl) + nl + outer };
}

/** Wraps a snippet in the elements of `path` (outermost first), indented one step per level. */
export function wrap(path: string[], snippet: string, unit: string): string {
  let out = snippet;
  for (let i = path.length - 1; i >= 0; i--) {
    out = `<${path[i]}>\n${unit}${out.split('\n').join(`\n${unit}`)}\n</${path[i]}>`;
  }
  return out;
}

/**
 * Inserts a snippet at the end of a path below `root`, creating missing containers,
 * e.g. path ['BuildingBlocks', 'ClaimsSchema'] for a new ClaimType.
 */
export function insertAtPath(source: string, doc: XmlDocument, root: XmlElement, path: string[], childName: string, snippet: string): TextEdit {
  let parent = root;
  let depth = 0;
  for (; depth < path.length; depth++) {
    const next = children(parent, path[depth]!)[0];
    if (!next) break;
    parent = next;
  }
  if (depth === path.length) return insertChild(source, doc, parent, childName, snippet);
  const missing = path.slice(depth);
  return insertChild(source, doc, parent, missing[0]!, wrap(missing, snippet, indentUnit(source, doc)));
}

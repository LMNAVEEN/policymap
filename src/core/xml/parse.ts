import { decodeEntities } from './entities';
import type { XmlAttr, XmlDocument, XmlElement, XmlError, XmlNode } from './types';

const GT = 62; // >
const SLASH = 47; // /
const EQ = 61; // =
const DQ = 34; // "
const SQ = 39; // '

function isSpace(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13;
}

function isNameStart(c: number): boolean {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 /* _ */ || c === 58 /* : */ || c > 127;
}

function isNameChar(c: number): boolean {
  return isNameStart(c) || (c >= 48 && c <= 57) || c === 45 /* - */ || c === 46 /* . */;
}

/**
 * Parses XML into a lossless tree. It never throws: malformed markup is reported in
 * `errors` and kept as text, so the tree still covers every character of the source.
 */
export function parseXml(source: string): XmlDocument {
  const errors: XmlError[] = [];
  const top: XmlNode[] = [];
  const stack: XmlElement[] = [];
  const n = source.length;
  let pos = 0;
  let textStart = 0;

  const container = (): XmlNode[] => (stack.length ? stack[stack.length - 1]!.children : top);
  const flushText = (upTo: number) => {
    if (upTo > textStart) container().push({ type: 'text', start: textStart, end: upTo });
  };
  const fail = (message: string, offset: number) => errors.push({ message, offset });

  /** Adds markup that spans [start, end) and continues after it. */
  const markup = (node: XmlNode) => {
    flushText(node.start);
    container().push(node);
    pos = textStart = node.end;
  };

  /** Finds `terminator` after `from`; reports and runs to end of file if missing. */
  const until = (from: number, terminator: string, what: string, start: number): number => {
    const i = source.indexOf(terminator, from);
    if (i === -1) {
      fail(`Unterminated ${what}`, start);
      return n;
    }
    return i + terminator.length;
  };

  while (pos < n) {
    const lt = source.indexOf('<', pos);
    if (lt === -1) break;
    const next = source.charCodeAt(lt + 1);

    if (source.startsWith('<!--', lt)) {
      markup({ type: 'comment', start: lt, end: until(lt + 4, '-->', 'comment', lt) });
      continue;
    }
    if (source.startsWith('<![CDATA[', lt)) {
      markup({ type: 'cdata', start: lt, end: until(lt + 9, ']]>', 'CDATA section', lt) });
      continue;
    }
    if (next === 63 /* ? */) {
      markup({ type: 'pi', start: lt, end: until(lt + 2, '?>', 'processing instruction', lt) });
      continue;
    }
    if (source.startsWith('<!DOCTYPE', lt)) {
      const bracket = source.indexOf('[', lt);
      const gt = source.indexOf('>', lt);
      const from = bracket !== -1 && (gt === -1 || bracket < gt) ? source.indexOf(']', bracket) : lt;
      markup({ type: 'doctype', start: lt, end: until(from === -1 ? n : from, '>', 'DOCTYPE', lt) });
      continue;
    }

    if (next === SLASH) {
      const end = readCloseTag(source, lt);
      if (end === -1) {
        fail('Malformed closing tag', lt);
        pos = lt + 1;
        continue;
      }
      const name = source.slice(lt + 2, end - 1).trim();
      let i = stack.length - 1;
      while (i >= 0 && stack[i]!.name !== name) i--;
      if (i === -1) {
        fail(`Closing tag </${name}> has no matching opening tag`, lt);
        pos = end; // kept as text
        continue;
      }
      flushText(lt);
      for (let j = stack.length - 1; j > i; j--) {
        const open = stack[j]!;
        fail(`<${open.name}> is not closed`, open.start);
        open.closeStart = open.end = lt;
      }
      const el = stack[i]!;
      el.closeStart = lt;
      el.end = end;
      stack.length = i;
      pos = textStart = end;
      continue;
    }

    if (isNameStart(next)) {
      const el = readOpenTag(source, lt, fail);
      if (!el) {
        pos = lt + 1; // kept as text
        continue;
      }
      markup(el);
      if (!el.selfClosing) stack.push(el);
      continue;
    }

    fail("A '<' that does not start a tag", lt);
    pos = lt + 1;
  }

  pos = n;
  flushText(n);
  for (const open of stack) {
    fail(`<${open.name}> is not closed`, open.start);
    open.closeStart = open.end = n;
  }

  const root = top.find((node): node is XmlElement => node.type === 'element') ?? null;
  if (!root) fail('No root element', 0);
  return { source, children: top, root, errors };
}

/** Returns the offset just after `>` of a closing tag at `lt`, or -1. */
function readCloseTag(source: string, lt: number): number {
  let p = lt + 2;
  if (!isNameStart(source.charCodeAt(p))) return -1;
  while (isNameChar(source.charCodeAt(p))) p++;
  while (isSpace(source.charCodeAt(p))) p++;
  return source.charCodeAt(p) === GT ? p + 1 : -1;
}

function readOpenTag(
  source: string,
  lt: number,
  fail: (message: string, offset: number) => void,
): XmlElement | null {
  let p = lt + 1;
  const nameStart = p;
  while (isNameChar(source.charCodeAt(p))) p++;
  const name = source.slice(nameStart, p);
  const attrs: XmlAttr[] = [];
  const seen = new Set<string>();

  for (;;) {
    const before = p;
    while (isSpace(source.charCodeAt(p))) p++;
    const c = source.charCodeAt(p);
    if (c === GT) {
      return element(name, lt, p + 1, attrs, false);
    }
    if (c === SLASH && source.charCodeAt(p + 1) === GT) {
      return element(name, lt, p + 2, attrs, true);
    }
    if (!isNameStart(c) || p === before) {
      fail(`Malformed tag <${name}>`, lt);
      return null;
    }
    const attrStart = p;
    while (isNameChar(source.charCodeAt(p))) p++;
    const attrName = source.slice(attrStart, p);
    while (isSpace(source.charCodeAt(p))) p++;
    if (source.charCodeAt(p) !== EQ) {
      fail(`Attribute ${attrName} has no value`, attrStart);
      return null;
    }
    p++;
    while (isSpace(source.charCodeAt(p))) p++;
    const quote = source.charCodeAt(p);
    if (quote !== DQ && quote !== SQ) {
      fail(`Attribute ${attrName} value is not quoted`, attrStart);
      return null;
    }
    const valueStart = p + 1;
    const valueEnd = source.indexOf(String.fromCharCode(quote), valueStart);
    if (valueEnd === -1) {
      fail(`Attribute ${attrName} value is not closed`, attrStart);
      return null;
    }
    if (seen.has(attrName)) fail(`Duplicate attribute ${attrName}`, attrStart);
    seen.add(attrName);
    p = valueEnd + 1;
    attrs.push({
      name: attrName,
      value: decodeEntities(source.slice(valueStart, valueEnd)),
      start: attrStart,
      end: p,
      valueStart,
      valueEnd,
    });
  }
}

function element(name: string, start: number, openEnd: number, attrs: XmlAttr[], selfClosing: boolean): XmlElement {
  // For an open element, closeStart and end are set when its closing tag is found.
  return { type: 'element', name, attrs, children: [], start, openEnd, closeStart: openEnd, end: openEnd, selfClosing };
}

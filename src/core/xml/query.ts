import { decodeEntities } from './entities';
import type { XmlAttr, XmlElement } from './types';

export function attr(el: XmlElement, name: string): XmlAttr | undefined {
  return el.attrs.find((a) => a.name === name);
}

export function attrValue(el: XmlElement, name: string): string | undefined {
  return attr(el, name)?.value;
}

export function children(el: XmlElement, name?: string): XmlElement[] {
  const out: XmlElement[] = [];
  for (const c of el.children) if (c.type === 'element' && (name === undefined || c.name === name)) out.push(c);
  return out;
}

export function child(el: XmlElement, name: string): XmlElement | undefined {
  for (const c of el.children) if (c.type === 'element' && c.name === name) return c;
  return undefined;
}

/** Follows a path of child element names, e.g. `descendants(tp, 'InputClaims', 'InputClaim')`. */
export function descendants(el: XmlElement, ...path: string[]): XmlElement[] {
  let level = [el];
  for (const name of path) level = level.flatMap((e) => children(e, name));
  return level;
}

/** Text content with entities decoded and CDATA unwrapped. */
export function textOf(source: string, el: XmlElement): string {
  let out = '';
  for (const c of el.children) {
    if (c.type === 'text') out += decodeEntities(source.slice(c.start, c.end));
    else if (c.type === 'cdata') out += source.slice(c.start + 9, c.end - 3);
    else if (c.type === 'element') out += textOf(source, c);
  }
  return out;
}

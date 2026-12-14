import { B2C_SCHEMA } from '../schema/xsd';
import { attrValue, children, parseXml } from '../xml';
import type { XmlElement } from '../xml';

/**
 * The order in which the B2C schema allows child elements, read from the schema itself.
 * New elements are inserted at a position the schema accepts.
 */
let cache: Map<string, string[]> | undefined;

export function childOrder(elementName: string): string[] {
  cache ??= readOrders();
  return cache.get(elementName) ?? [];
}

function readOrders(): Map<string, string[]> {
  const doc = parseXml(B2C_SCHEMA);
  const root = doc.root!;
  const types = new Map<string, XmlElement>();
  for (const t of children(root)) {
    if ((t.name === 'xs:complexType' || t.name === 'xs:simpleType') && attrValue(t, 'name')) types.set(attrValue(t, 'name')!, t);
  }

  const orders = new Map<string, string[]>();
  /** Child element names of a complex type, in document order, through sequences, choices and extensions. */
  const childNames = (type: XmlElement, seen: Set<XmlElement>): string[] => {
    if (seen.has(type)) return [];
    seen.add(type);
    const names: string[] = [];
    const walk = (el: XmlElement) => {
      for (const c of children(el)) {
        if (c.name === 'xs:element') {
          const name = attrValue(c, 'name') ?? attrValue(c, 'ref')?.replace(/^\w+:/, '');
          if (name && !names.includes(name)) names.push(name);
        } else if (c.name === 'xs:extension') {
          const base = types.get(attrValue(c, 'base')?.replace(/^\w+:/, '') ?? '');
          if (base) for (const n of childNames(base, seen)) if (!names.includes(n)) names.push(n);
          walk(c);
        } else if (c.name !== 'xs:attribute' && c.name !== 'xs:annotation') {
          walk(c);
        }
      }
    };
    walk(type);
    return names;
  };

  const visit = (el: XmlElement) => {
    for (const c of children(el)) {
      if (c.name === 'xs:element' && attrValue(c, 'name')) {
        const name = attrValue(c, 'name')!;
        const typeName = attrValue(c, 'type')?.replace(/^\w+:/, '');
        const inline = children(c, 'xs:complexType')[0];
        const type = inline ?? (typeName ? types.get(typeName) : undefined);
        if (type && !orders.has(name)) {
          const names = childNames(type, new Set());
          if (names.length) orders.set(name, names);
        }
      }
      visit(c);
    }
  };
  visit(root);
  return orders;
}

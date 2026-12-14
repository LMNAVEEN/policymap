import type { XmlDocument, XmlNode } from './types';

/**
 * Writes the tree back out by copying each node's own raw text from the source.
 * Because every character belongs to exactly one node, an unedited tree gives back
 * the source unchanged. The round trip test relies on this.
 */
export function serializeXml(doc: XmlDocument): string {
  const parts: string[] = [];
  const src = doc.source;
  const emit = (node: XmlNode) => {
    if (node.type !== 'element') {
      parts.push(src.slice(node.start, node.end));
      return;
    }
    parts.push(src.slice(node.start, node.openEnd));
    for (const child of node.children) emit(child);
    parts.push(src.slice(node.closeStart, node.end));
  };
  for (const node of doc.children) emit(node);
  return parts.join('');
}

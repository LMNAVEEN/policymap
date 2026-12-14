/**
 * A lossless XML tree. Every character of the source belongs to exactly one node,
 * so walking the tree and copying each node's raw text gives back the exact source.
 * All positions are character offsets into the source string (end is exclusive).
 */

export interface Span {
  start: number;
  end: number;
}

export interface XmlAttr extends Span {
  name: string;
  /** Value with entities decoded, e.g. `a &amp; b` becomes `a & b`. */
  value: string;
  /** Span of the value between the quotes, for precise edits later. */
  valueStart: number;
  valueEnd: number;
}

export interface XmlElement extends Span {
  type: 'element';
  name: string;
  attrs: XmlAttr[];
  children: XmlNode[];
  /** End of the opening tag (just after `>` or `/>`). */
  openEnd: number;
  /** Start of the closing tag. Equals `end` when there is no closing tag text. */
  closeStart: number;
  selfClosing: boolean;
}

export interface XmlText extends Span {
  type: 'text';
}

export interface XmlComment extends Span {
  type: 'comment';
}

export interface XmlCData extends Span {
  type: 'cdata';
}

/** Processing instruction, including the `<?xml ...?>` declaration. */
export interface XmlPI extends Span {
  type: 'pi';
}

export interface XmlDoctype extends Span {
  type: 'doctype';
}

export type XmlNode = XmlElement | XmlText | XmlComment | XmlCData | XmlPI | XmlDoctype;

export interface XmlError {
  message: string;
  offset: number;
}

export interface XmlDocument {
  source: string;
  children: XmlNode[];
  /** The first top-level element, if any. */
  root: XmlElement | null;
  /** Well-formedness problems. Parsing always recovers and still covers every character. */
  errors: XmlError[];
}

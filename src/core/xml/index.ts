export * from './types';
export { parseXml } from './parse';
export { serializeXml } from './serialize';
export { LineIndex } from './lines';
export { decodeEntities } from './entities';
export { decodeBytes, encodeText, DecodeError } from './encoding';
export type { DecodedFile, TextEncodingName } from './encoding';
export { attr, attrValue, child, children, descendants, textOf } from './query';

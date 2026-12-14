export type TextEncodingName = 'utf-8' | 'utf-16le' | 'utf-16be';

export interface DecodedFile {
  /** The text. A byte order mark, if present, is kept as U+FEFF at the start. */
  text: string;
  encoding: TextEncodingName;
}

export class DecodeError extends Error {}

/** Decodes file bytes without losing anything, so `encodeText(decodeBytes(b))` equals `b`. */
export function decodeBytes(bytes: Uint8Array): DecodedFile {
  let encoding: TextEncodingName = 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
  if (encoding !== 'utf-8' && bytes.length % 2 !== 0) throw new DecodeError('UTF-16 file has an odd number of bytes');
  try {
    const text = new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes);
    return { text, encoding };
  } catch {
    throw new DecodeError(`File is not valid ${encoding.toUpperCase()} text`);
  }
}

export function encodeText(text: string, encoding: TextEncodingName): Uint8Array {
  if (encoding === 'utf-8') return new TextEncoder().encode(text);
  const out = new Uint8Array(text.length * 2);
  const little = encoding === 'utf-16le';
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    out[i * 2 + (little ? 0 : 1)] = unit & 0xff;
    out[i * 2 + (little ? 1 : 0)] = unit >> 8;
  }
  return out;
}

import { DecodeError, LineIndex, decodeBytes, encodeText, parseXml, serializeXml } from '../xml';
import type { TextEncodingName, XmlDocument } from '../xml';
import { extractPolicy } from './extract';
import type { ExtractedPolicy } from './extract';
import { buildGraph } from './graph';
import type { PolicyGraph } from './types';

export interface InputFile {
  path: string;
  bytes: Uint8Array;
}

export interface WorkspaceFile {
  path: string;
  encoding: TextEncodingName;
  doc: XmlDocument;
  lines: LineIndex;
  /** Null when the file is not a TrustFrameworkPolicy. */
  policy: ExtractedPolicy | null;
}

export interface UnreadableFile {
  path: string;
  error: string;
}

export interface Workspace {
  files: WorkspaceFile[];
  unreadable: UnreadableFile[];
  graph: PolicyGraph;
}

export function loadFile(input: InputFile): WorkspaceFile {
  const { text, encoding } = decodeBytes(input.bytes);
  const doc = parseXml(text);
  return { path: input.path, encoding, doc, lines: new LineIndex(text), policy: extractPolicy(doc) };
}

/** Parses every file and builds one dependency graph across them. */
export function loadWorkspace(inputs: InputFile[]): Workspace {
  const files: WorkspaceFile[] = [];
  const unreadable: UnreadableFile[] = [];
  for (const input of inputs) {
    try {
      files.push(loadFile(input));
    } catch (e) {
      if (!(e instanceof DecodeError)) throw e;
      unreadable.push({ path: input.path, error: e.message });
    }
  }
  const graph = buildGraph(
    files.flatMap((f) => (f.policy ? [{ path: f.path, doc: f.doc, lines: f.lines, policy: f.policy }] : [])),
  );
  return { files, unreadable, graph };
}

/** The file's bytes as they would be saved, in its original encoding. */
export function saveFile(file: WorkspaceFile): Uint8Array {
  return encodeText(serializeXml(file.doc), file.encoding);
}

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
  return loadText(input.path, text, encoding);
}

/** Parses a file's text, as after an edit. */
export function loadText(path: string, text: string, encoding: TextEncodingName): WorkspaceFile {
  const doc = parseXml(text);
  return { path, encoding, doc, lines: new LineIndex(text), policy: extractPolicy(doc) };
}

/** Builds the dependency graph over already parsed files. */
export function buildWorkspace(files: WorkspaceFile[], unreadable: UnreadableFile[] = []): Workspace {
  const graph = buildGraph(
    files.flatMap((f) => (f.policy ? [{ path: f.path, doc: f.doc, lines: f.lines, policy: f.policy }] : [])),
  );
  return { files, unreadable, graph };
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
  return buildWorkspace(files, unreadable);
}

/** The file's bytes as they would be saved, in its original encoding. */
export function saveFile(file: WorkspaceFile): Uint8Array {
  return encodeText(serializeXml(file.doc), file.encoding);
}

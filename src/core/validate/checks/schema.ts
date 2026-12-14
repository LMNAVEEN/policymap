import { validateXML } from 'xmllint-wasm';
import { encodeText } from '../../xml';
import type { WorkspaceFile } from '../../policy';
import type { Issue } from '../types';
import { B2C_SCHEMA } from '../../schema/xsd';

export { B2C_SCHEMA };

/**
 * Validates files against the B2C policy schema (libxml2, compiled to WebAssembly).
 * Asynchronous and slower than the other checks, so callers can run it apart from them,
 * for example only on the file that was just edited.
 */
export async function checkSchema(files: WorkspaceFile[]): Promise<Issue[]> {
  // Files with broken XML are already reported; the schema check would only repeat that.
  const valid = files.filter((f) => f.policy && f.doc.errors.length === 0);
  if (!valid.length) return [];
  const result = await validateXML({
    // xmllint only reads UTF-8. Names are generated so no path can be mistaken for a command line flag.
    xml: valid.map((f, i) => ({ fileName: `file${i}.xml`, contents: encodeText(f.doc.source.replace(/^﻿/, ''), 'utf-8') })),
    schema: { fileName: 'TrustFrameworkPolicy.xsd', contents: B2C_SCHEMA },
  });
  return result.errors.map((e): Issue => {
    const index = Number(/^file(\d+)\.xml$/.exec(e.loc?.fileName ?? '')?.[1] ?? 0);
    const file = valid[index]!;
    const line = e.loc?.lineNumber ?? 1;
    const start = file.lines.lineStart(line);
    const nextLine = file.lines.lineStart(line + 1);
    return {
      code: 'schema',
      severity: 'error',
      message: cleanMessage(e.message),
      at: { file: file.path, start, end: line < file.lines.lineCount ? nextLine : file.doc.source.length, startLine: line, endLine: line },
      nodes: [],
    };
  });
}

function cleanMessage(message: string): string {
  return message
    .replace(/^Schemas validity error\s*:\s*/, '')
    .replace(/\{http:\/\/schemas\.microsoft\.com\/online\/cpim\/schemas\/2013\/06\}/g, '')
    .trim();
}

import type { Workspace } from '../../policy';
import type { Issue } from '../types';

/** Unreadable files, broken XML, and XML files that are not B2C policies. */
export function checkFiles(ws: Workspace): Issue[] {
  const issues: Issue[] = [];
  for (const f of ws.unreadable) {
    issues.push({ code: 'unreadable-file', severity: 'error', message: `${f.path} cannot be read: ${f.error}.`, nodes: [] });
  }
  for (const f of ws.files) {
    for (const e of f.doc.errors) {
      const line = f.lines.line(e.offset);
      issues.push({
        code: 'xml-malformed',
        severity: 'error',
        message: `${e.message}.`,
        at: { file: f.path, start: e.offset, end: Math.min(e.offset + 1, f.doc.source.length), startLine: line, endLine: line },
        nodes: [],
      });
    }
    if (f.doc.root && !f.policy) {
      const root = f.doc.root;
      issues.push({
        code: 'not-a-policy',
        severity: 'error',
        message: `The root element is <${root.name}>, so this is not a B2C policy file. Policy files start with <TrustFrameworkPolicy>.`,
        at: { file: f.path, start: root.start, end: root.openEnd, startLine: f.lines.line(root.start), endLine: f.lines.line(root.openEnd - 1) },
        nodes: [],
      });
    }
  }
  return issues;
}

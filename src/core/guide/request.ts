import { distance } from '../edit/distance';
import type { GraphNode, NodeKind } from '../policy/types';
import type { Issue } from '../validate/types';
import { Redactor } from './redact';

/** What the guide reads from the model on the page. ModelIndex fits this shape. */
export interface GuideSource {
  files: Map<string, { text: string }>;
  nodes: Map<string, GraphNode>;
}

/** A piece of a file shown to the model. Its fix may only change text inside it. */
export interface Excerpt {
  file: string;
  start: number;
  end: number;
  startLine: number;
  endLine: number;
}

export interface GuideRequest {
  system: string;
  /** The message exactly as it will be sent: already redacted. */
  user: string;
  redactor: Redactor;
  excerpts: Excerpt[];
}

export interface RequestOptions {
  /** Why each issue code matters, as the app explains it. */
  why: (issue: Issue) => string;
  /** The edit that caused the problems, if any. */
  edit?: string;
  /** Fixes the checker already offers, so the model can suggest something else or confirm one. */
  offered?: string[];
}

const MAX_EXCERPT_LINES = 80;
const MAX_ISSUES = 5;
const MAX_CANDIDATES = 8;

export const SYSTEM_PROMPT = `You help people fix Azure AD B2C custom policies (Identity Experience Framework XML).
A checker written in code has already found the problems. You do not need to find problems; explain them and, if you can, propose a fix.

Explain in plain words, in 2 to 5 sentences: what is wrong, why B2C cares, and what to change.

To propose a fix, give edits. Each edit replaces text in one file:
- "find" must be copied exactly from one of the excerpts, character for character, including spaces. Keep it short: just the line or attribute that must change.
- "replace" is the new text for it.
- Change as little as possible. Never invent an Id: when a reference is broken, use one of the existing Ids listed.
- Words like TENANT_1, URL_2, GUID_3, KEY_1 or SECRET_1 stand for values hidden for privacy. Keep them exactly as they are.
If no safe, small fix exists, set "fix" to null.

Answer with JSON only, in this shape:
{"explanation": "...", "fix": {"summary": "...", "edits": [{"file": "...", "find": "...", "replace": "..."}]}}
or
{"explanation": "...", "fix": null}`;

/** JSON schema of the answer, for servers that can constrain output (Ollama's `format`). */
export const ANSWER_SCHEMA = {
  type: 'object',
  properties: {
    explanation: { type: 'string' },
    fix: {
      anyOf: [
        { type: 'null' },
        {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            edits: {
              type: 'array',
              items: {
                type: 'object',
                properties: { file: { type: 'string' }, find: { type: 'string' }, replace: { type: 'string' } },
                required: ['file', 'find', 'replace'],
              },
            },
          },
          required: ['summary', 'edits'],
        },
      ],
    },
  },
  required: ['explanation', 'fix'],
} as const;

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return starts;
}

/** The smallest definition around an issue, or a window of lines around it when that is too long. */
function excerptFor(src: GuideSource, issue: Issue): Excerpt | undefined {
  const at = issue.at;
  if (!at) return undefined;
  const file = src.files.get(at.file);
  if (!file) return undefined;

  let best: { start: number; end: number; startLine: number; endLine: number } | undefined;
  const consider = (node: GraphNode | undefined) => {
    for (const f of node?.fragments ?? []) {
      if (f.file !== at.file || f.start > at.start || f.end < at.end) continue;
      if (!best || f.end - f.start < best.end - best.start) best = f;
    }
  };
  for (const key of issue.nodes) consider(src.nodes.get(key));
  if (!best) for (const node of src.nodes.values()) consider(node);

  const starts = lineStarts(file.text);
  let startLine = best?.startLine ?? Math.max(1, at.startLine - 10);
  let endLine = best?.endLine ?? Math.min(starts.length, at.endLine + 10);
  if (endLine - startLine + 1 > MAX_EXCERPT_LINES) {
    startLine = Math.max(startLine, at.startLine - Math.floor(MAX_EXCERPT_LINES / 2));
    endLine = Math.min(endLine, startLine + MAX_EXCERPT_LINES - 1);
  }
  const start = starts[startLine - 1]!;
  const next = starts[endLine];
  const end = next === undefined ? file.text.length : next - 1;
  return { file: at.file, start, end, startLine, endLine };
}

/** Existing Ids close to a broken reference, so the model can choose instead of inventing one. */
function candidatesFor(src: GuideSource, issue: Issue): { written: string; kind: NodeKind; ids: string[] } | undefined {
  if (issue.code !== 'missing-reference' && issue.code !== 'broken-exchange-target') return undefined;
  const missing = issue.nodes.find((k) => !src.nodes.has(k));
  const at = issue.at;
  if (!missing || !at) return undefined;
  const written = src.files.get(at.file)?.text.slice(at.start, at.end).trim();
  if (!written) return undefined;
  const kind = missing.slice(0, missing.indexOf(':')) as NodeKind;
  const scope = kind === 'claimsExchange' ? missing.slice(0, missing.lastIndexOf('/')) : undefined;
  const ids = new Set<string>();
  for (const n of src.nodes.values()) {
    if (n.kind !== kind) continue;
    if (scope && !n.key.startsWith(`${scope}/`)) continue;
    ids.add(n.id);
  }
  const lower = written.toLowerCase();
  const ranked = [...ids].sort((a, b) => distance(lower, a.toLowerCase()) - distance(lower, b.toLowerCase()) || a.localeCompare(b));
  return { written, kind, ids: ranked.slice(0, MAX_CANDIDATES) };
}

/** Builds the message for the model and hides private values in it. Nothing is sent here. */
export function buildRequest(src: GuideSource, issues: Issue[], opts: RequestOptions): GuideRequest {
  const shown = issues.slice(0, MAX_ISSUES);
  const parts: string[] = ['Problems found by the checker:'];
  shown.forEach((issue, i) => {
    const where = issue.at ? ` (file ${issue.at.file}, line ${issue.at.startLine})` : '';
    parts.push(`${i + 1}. [${issue.severity}] ${issue.message}${where}`, `   Why it matters: ${opts.why(issue)}`);
  });
  if (issues.length > shown.length) parts.push(`… and ${issues.length - shown.length} more problems of the same kind.`);
  if (opts.edit) parts.push('', `These problems appeared after this edit: ${opts.edit}.`);
  if (opts.offered?.length) parts.push('', `Fixes the checker already offers: ${opts.offered.join('; ')}.`);

  const seen = new Set<string>();
  for (const issue of shown) {
    const c = candidatesFor(src, issue);
    if (!c || seen.has(c.written)) continue;
    seen.add(c.written);
    parts.push('', `Existing ${c.kind} Ids spelled most like "${c.written}": ${c.ids.join(', ') || 'none'}.`);
  }

  const excerpts: Excerpt[] = [];
  for (const issue of shown) {
    const e = excerptFor(src, issue);
    if (!e) continue;
    const overlapping = excerpts.find((x) => x.file === e.file && x.start <= e.end && e.start <= x.end);
    if (overlapping) {
      // Merge into one excerpt, unless that makes it too long.
      const merged = { ...overlapping, start: Math.min(overlapping.start, e.start), end: Math.max(overlapping.end, e.end), startLine: Math.min(overlapping.startLine, e.startLine), endLine: Math.max(overlapping.endLine, e.endLine) };
      if (merged.endLine - merged.startLine < MAX_EXCERPT_LINES * 1.5) Object.assign(overlapping, merged);
      continue;
    }
    excerpts.push(e);
  }
  excerpts.forEach((e, i) => {
    const text = src.files.get(e.file)!.text.slice(e.start, e.end).replace(/\r\n?/g, '\n');
    parts.push('', `Excerpt ${i + 1}: file ${e.file}, lines ${e.startLine} to ${e.endLine}`, '```xml', text.replace(/^﻿/, ''), '```');
  });

  const redactor = new Redactor();
  return { system: SYSTEM_PROMPT, user: redactor.redact(parts.join('\n')), redactor, excerpts };
}

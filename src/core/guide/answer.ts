import type { Command, RawEdit } from '../edit/commands';
import type { Excerpt, GuideRequest } from './request';

export interface ProposedEdit {
  file: string;
  find: string;
  replace: string;
}

export interface GuideAnswer {
  explanation: string;
  fix: { summary: string; edits: ProposedEdit[] } | null;
}

/** The model's answer could not be used. Nothing was changed. */
export class GuideError extends Error {}

const MAX_EDITS = 12;

/** Reads the model's JSON, also when it is wrapped in a code fence or surrounded by words. */
export function parseAnswer(raw: string): GuideAnswer {
  const text = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1];
  const candidates = [text, fenced, text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)].filter((c): c is string => !!c);
  for (const c of candidates) {
    let value: unknown;
    try {
      value = JSON.parse(c);
    } catch {
      continue;
    }
    const answer = shape(value);
    if (answer) return answer;
  }
  throw new GuideError('The model did not answer in the expected form. Try again, or try another model.');
}

function shape(value: unknown): GuideAnswer | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.explanation !== 'string') return undefined;
  const fix = v.fix as Record<string, unknown> | null | undefined;
  if (!fix || typeof fix !== 'object' || !Array.isArray(fix.edits) || fix.edits.length === 0) {
    return { explanation: v.explanation.trim(), fix: null };
  }
  const edits = (fix.edits as unknown[])
    .filter((e): e is ProposedEdit => !!e && typeof e === 'object' && ['file', 'find', 'replace'].every((k) => typeof (e as Record<string, unknown>)[k] === 'string'))
    .slice(0, MAX_EDITS);
  if (!edits.length) return { explanation: v.explanation.trim(), fix: null };
  return { explanation: v.explanation.trim(), fix: { summary: typeof fix.summary === 'string' ? fix.summary.trim() : 'Proposed fix', edits } };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Every place `find` occurs inside the ranges, exactly or ignoring differences in whitespace. */
function locate(text: string, find: string, ranges: { start: number; end: number }[]): { start: number; end: number }[] {
  const inRanges = (s: number, e: number) => ranges.some((r) => s >= r.start && e <= r.end);
  const exact: { start: number; end: number }[] = [];
  for (let i = text.indexOf(find); i >= 0; i = text.indexOf(find, i + 1)) {
    if (inRanges(i, i + find.length)) exact.push({ start: i, end: i + find.length });
  }
  if (exact.length) return exact;
  // Small models often get indentation or line breaks wrong: match any run of whitespace.
  const tokens = find.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const pattern = new RegExp(tokens.map(escapeRegExp).join('\\s+'), 'g');
  return [...text.matchAll(pattern)].map((m) => ({ start: m.index, end: m.index + m[0].length })).filter((r) => inRanges(r.start, r.end));
}

/**
 * Turns the model's proposed edits into one editor command. Hidden values are put back,
 * line endings follow the file, and each `find` must match exactly one place in the
 * excerpts the model was shown. Validation happens afterwards, in the editor.
 */
export function answerToCommand(answer: GuideAnswer, request: GuideRequest, files: Map<string, { text: string }>): Command {
  if (!answer.fix) throw new GuideError('The model did not propose a fix.');
  const { redactor, excerpts } = request;
  const edits: RawEdit[] = [];
  for (const proposed of answer.fix.edits) {
    const invented = redactor.unknownPlaceholders(proposed.replace);
    if (invented.length) throw new GuideError(`The fix uses ${invented.join(', ')}, which stands for nothing in your files.`);
    const path = resolveFile(redactor.restore(proposed.file), excerpts);
    if (!path) throw new GuideError(`The fix names a file it was not shown: ${proposed.file}.`);
    const text = files.get(path)!.text;
    const crlf = text.includes('\r\n');
    const fit = (s: string) => {
      const restored = redactor.restore(s).replace(/\r\n?/g, '\n');
      return crlf ? restored.replace(/\n/g, '\r\n') : restored;
    };
    const find = fit(proposed.find);
    if (!find.trim()) throw new GuideError('The fix has an empty "find".');
    const ranges = excerpts.filter((e) => e.file === path);
    const places = locate(text, find, ranges);
    if (places.length === 0) throw new GuideError(`The fix wants to change text that is not in the excerpt: ${short(proposed.find)}`);
    if (places.length > 1) throw new GuideError(`The fix is ambiguous: ${short(proposed.find)} occurs ${places.length} times.`);
    const { start, end } = places[0]!;
    edits.push({ file: path, start, end, expected: text.slice(start, end), text: fit(proposed.replace) });
  }
  const sorted = [...edits].sort((a, b) => (a.file === b.file ? a.start - b.start : a.file.localeCompare(b.file)));
  for (let i = 1; i < sorted.length; i++) {
    const [a, b] = [sorted[i - 1]!, sorted[i]!];
    if (a.file === b.file && b.start < a.end) throw new GuideError('Two edits of the fix change the same text.');
  }
  if (edits.every((e) => e.expected === e.text)) throw new GuideError('The fix would not change anything.');
  return { type: 'replaceText', label: `AI fix: ${answer.fix.summary}`, edits };
}

/** A file named by the model, matched to an excerpt's file by full path or by name. */
function resolveFile(name: string, excerpts: Excerpt[]): string | undefined {
  const files = [...new Set(excerpts.map((e) => e.file))];
  const clean = name.trim();
  const base = (p: string) => p.slice(p.replace(/\\/g, '/').lastIndexOf('/') + 1).toLowerCase();
  return files.find((f) => f === clean) ?? files.find((f) => base(f) === base(clean)) ?? (files.length === 1 && !clean ? files[0] : undefined);
}

const short = (s: string) => (s.length > 80 ? `"${s.slice(0, 77)}…"` : `"${s}"`);

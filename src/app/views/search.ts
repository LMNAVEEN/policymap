import type { NodeKind } from '../../core/policy';
import type { ModelIndex } from '../model/ModelIndex';
import { KIND_LABEL } from './text';

export interface SearchHit {
  key: string;
  kind: NodeKind;
  title: string;
  detail: string;
}

interface Entry extends SearchHit {
  /** Lower-case Id, matched first. */
  id: string;
  /** Lower-case display name and context, matched second. */
  extra: string;
}

/** Finds any item by Id or display name: exact, then prefix, then word start, then anywhere, then letters in order. */
export class SearchIndex {
  private readonly entries: Entry[] = [];

  constructor(m: ModelIndex) {
    for (const n of m.nodes.values()) {
      if (n.kind === 'precondition') continue;
      let title = n.id;
      let detail = KIND_LABEL[n.kind];
      if (n.kind === 'step') {
        const journey = m.journeyOf(n.key);
        title = `${journey?.id ?? ''} step ${n.id}`;
        detail = `Step · ${n.props.Type ?? ''}`;
      } else if (n.kind === 'claimsExchange') {
        const journey = m.journeyOf(n.key);
        detail = `Claims exchange · ${journey?.id ?? ''}`;
      } else if (n.label && n.label !== n.id) {
        detail = `${detail} · ${n.label}`;
      }
      this.entries.push({ key: n.key, kind: n.kind, title, detail, id: title.toLowerCase(), extra: `${n.label} ${detail}`.toLowerCase() });
    }
  }

  search(query: string, limit = 30): SearchHit[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const scored: { entry: Entry; score: number }[] = [];
    for (const entry of this.entries) {
      const score = rank(entry, q);
      if (score !== null) scored.push({ entry, score });
    }
    scored.sort((a, b) => a.score - b.score || a.entry.title.length - b.entry.title.length || a.entry.title.localeCompare(b.entry.title));
    return scored.slice(0, limit).map(({ entry }) => ({ key: entry.key, kind: entry.kind, title: entry.title, detail: entry.detail }));
  }
}

function rank(e: Entry, q: string): number | null {
  if (e.id === q) return 0;
  if (e.id.startsWith(q)) return 1;
  if (wordStart(e.title, q)) return 2;
  if (e.id.includes(q)) return 3;
  if (e.extra.includes(q)) return 4;
  if (inOrder(e.id, q)) return 5;
  return null;
}

/** Matches at the start of a word: after `-`, `_`, `.`, a space, or a lower-to-upper case change. */
function wordStart(title: string, q: string): boolean {
  const lower = title.toLowerCase();
  for (let i = 1; i < title.length; i++) {
    const boundary = /[-_. ]/.test(title[i - 1]!) || (/[a-z]/.test(title[i - 1]!) && /[A-Z]/.test(title[i]!));
    if (boundary && lower.startsWith(q, i)) return true;
  }
  return false;
}

function inOrder(text: string, q: string): boolean {
  let i = 0;
  for (const ch of text) if (ch === q[i] && ++i === q.length) return true;
  return false;
}

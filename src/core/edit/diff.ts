export interface DiffLine {
  kind: ' ' | '+' | '-';
  text: string;
  /** 1-based line numbers in the old and new text (absent for added and removed lines respectively). */
  oldLine?: number;
  newLine?: number;
}

export interface FileDiff {
  file: string;
  hunks: DiffLine[][];
  added: number;
  removed: number;
}

/** A line diff (Myers), grouped into hunks with a few lines of context. */
export function diffText(file: string, before: string, after: string, context = 2): FileDiff {
  const a = before.split(/\r\n|\n|\r/);
  const b = after.split(/\r\n|\n|\r/);

  // Trim the common start and end; edits are local, so this leaves little to compare.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const script = myers(a.slice(start, endA), b.slice(start, endB));

  const lines: DiffLine[] = [];
  for (let i = 0; i < start; i++) lines.push({ kind: ' ', text: a[i]!, oldLine: i + 1, newLine: i + 1 });
  let oi = start;
  let ni = start;
  for (const op of script) {
    if (op === ' ') lines.push({ kind: ' ', text: a[oi]!, oldLine: ++oi, newLine: ++ni });
    else if (op === '-') lines.push({ kind: '-', text: a[oi]!, oldLine: ++oi });
    else lines.push({ kind: '+', text: b[ni]!, newLine: ++ni });
  }
  for (let i = endA; i < a.length; i++) lines.push({ kind: ' ', text: a[i]!, oldLine: ++oi, newLine: ++ni });

  const hunks: DiffLine[][] = [];
  let current: DiffLine[] | null = null;
  let lastChange = -Infinity;
  lines.forEach((line, i) => {
    if (line.kind === ' ') return;
    if (!current || i - lastChange > 2 * context + 1) {
      current = [];
      hunks.push(current);
      for (let j = Math.max(0, i - context, lastChange + context + 1); j < i; j++) current.push(lines[j]!);
    } else {
      for (let j = lastChange + 1; j < i; j++) current.push(lines[j]!);
    }
    current.push(line);
    lastChange = i;
    const next = lines.slice(i + 1).findIndex((l) => l.kind !== ' ');
    if (next === -1 || next > 2 * context) {
      for (let j = i + 1; j <= Math.min(lines.length - 1, i + context); j++) current.push(lines[j]!);
    }
  });
  // Context lines added after a change may be added again before the next one in the same hunk.
  const dedupe = (h: DiffLine[]) => h.filter((l, i) => i === 0 || l !== h[i - 1]);
  return {
    file,
    hunks: hunks.map(dedupe),
    added: lines.filter((l) => l.kind === '+').length,
    removed: lines.filter((l) => l.kind === '-').length,
  };
}

/** Shortest edit script between two line lists: ' ' keep, '-' remove, '+' add. */
function myers(a: string[], b: string[]): (' ' | '-' | '+')[] {
  const n = a.length;
  const m = b.length;
  if (n === 0) return Array(m).fill('+');
  if (m === 0) return Array(n).fill('-');
  // Very long changes: not worth a full search; show them as replaced.
  if (n * m > 4_000_000) return [...Array(n).fill('-'), ...Array(m).fill('+')];
  const max = n + m;
  const v = new Int32Array(2 * max + 2);
  const trace: Int32Array[] = [];
  outer: for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[k - 1 + max]! < v[k + 1 + max]!) ? v[k + 1 + max]! : v[k - 1 + max]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[k + max] = x;
      if (x >= n && y >= m) break outer;
    }
  }
  const ops: (' ' | '-' | '+')[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0 && (x > 0 || y > 0); d--) {
    const vd = trace[d]!;
    const k = x - y;
    const prevK = k === -d || (k !== d && vd[k - 1 + max]! < vd[k + 1 + max]!) ? k + 1 : k - 1;
    const prevX = vd[prevK + max]!;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push(' ');
      x--;
      y--;
    }
    if (d > 0) {
      if (x === prevX) {
        ops.push('+');
        y--;
      } else {
        ops.push('-');
        x--;
      }
    }
  }
  return ops.reverse();
}

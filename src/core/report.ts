import type { Simulation } from './journey/simulate';
import type { GraphNode } from './policy/types';
import type { Issue, Severity } from './validate/types';

export const LIMIT = 'These checks cannot prove a policy runs. Test in a B2C tenant before release.';

const HEADING: Record<Severity, string> = { error: 'Errors', warning: 'Warnings', info: 'Notes' };

/** Escapes text for a Markdown table cell or list item. */
function md(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').replace(/([*`[\]<>])/g, '\\$1');
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export interface ReportFile {
  path: string;
  policyId: string | null;
  lineCount: number;
  modified: boolean;
}

/** Every problem the checks found, grouped by severity, with where to look. */
export function problemsReport(files: ReportFile[], issues: Issue[], date = new Date()): string {
  const count = (s: Severity) => issues.filter((i) => i.severity === s).length;
  const lines = files.reduce((n, f) => n + f.lineCount, 0);
  const out = [
    '# Policy check report',
    '',
    `Checked ${date.toISOString().slice(0, 10)}: ${files.length} file${files.length === 1 ? '' : 's'}, ${lines.toLocaleString('en-US')} lines.`,
    '',
    `> ${LIMIT}`,
    '',
    `**${plural(count('error'), 'error')}, ${plural(count('warning'), 'warning')}, ${plural(count('info'), 'note')}.**`,
  ];
  for (const severity of ['error', 'warning', 'info'] as Severity[]) {
    const list = issues.filter((i) => i.severity === severity);
    if (!list.length) continue;
    out.push('', `## ${HEADING[severity]}`, '');
    for (const issue of list) {
      const where = issue.at ? `\`${issue.at.file}:${issue.at.startLine}\` ` : '';
      out.push(`- ${where}${md(issue.message)}`);
    }
  }
  out.push('', '## Files', '', '| File | Policy | Lines | Changed |', '| --- | --- | ---: | --- |');
  for (const f of files) out.push(`| ${md(f.path)} | ${md(f.policyId ?? '(not a policy)')} | ${f.lineCount} | ${f.modified ? 'yes' : ''} |`);
  return out.join('\n') + '\n';
}

const RESULT: Record<Simulation['steps'][number]['status'], string> = {
  ran: 'Runs',
  skipped: 'Skipped',
  error: 'Fails',
  end: 'Sends token',
  notReached: 'Not reached',
};

/** One simulated walk through a journey, step by step. */
export function journeyReport(sim: Simulation, nodes: Map<string, GraphNode>, scenario: string): string {
  const title = (key: string) => {
    const n = nodes.get(key);
    return n ? (n.kind === 'step' ? `Step ${n.id}` : n.id) : key;
  };
  const outcome =
    sim.outcome === 'token'
      ? 'The journey ends by sending a token.'
      : sim.outcome === 'error'
        ? `The journey stops with an error at ${title(sim.steps.find((s) => s.status === 'error')!.step)}.`
        : 'The journey ends without sending a token.';
  const out = [
    `# Journey ${md(title(sim.journey))}: ${md(scenario)}`,
    '',
    outcome,
    '',
    '| Step | Result | Why | Claims set |',
    '| --- | --- | --- | --- |',
  ];
  for (const s of sim.steps) {
    const indent = s.depth ? `${'↳ '.repeat(s.depth)}` : '';
    out.push(`| ${indent}${md(title(s.step))} | ${RESULT[s.status]} | ${md(s.reason)} | ${md(s.set.join(', '))} |`);
  }
  const assumed = [...new Set(sim.steps.flatMap((s) => (s.assumed ? [s.assumed] : [])))];
  if (assumed.length) out.push('', '**Assumed:** ' + assumed.map(md).join(' '));
  out.push('', `> This is a model of how B2C runs the journey, not a test run. ${LIMIT}`);
  return out.join('\n') + '\n';
}

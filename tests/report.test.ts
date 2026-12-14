import { describe, expect, it } from 'vitest';
import { simulate } from '../src/core/journey/simulate';
import { loadWorkspace } from '../src/core/policy';
import { LIMIT, journeyReport, problemsReport } from '../src/core/report';
import { validateWorkspace } from '../src/core/validate';
import { folder } from './starterPack';

describe('reports', () => {
  it('lists every problem with its place, the files, and the limit of the checks', () => {
    const ws = loadWorkspace(folder('SocialAndLocalAccounts').files);
    const issues = validateWorkspace(ws);
    issues.push({ code: 'missing-reference', severity: 'error', message: 'Claim "a|b" is not defined', nodes: [], at: { file: 'X.xml', start: 0, end: 1, startLine: 12, endLine: 12 } });
    const files = ws.files.map((f) => ({ path: f.path, policyId: f.policy?.policyId ?? null, lineCount: f.lines.lineCount, modified: f.path === 'TrustFrameworkBase.xml' }));
    const report = problemsReport(files, issues, new Date('2026-12-15T10:00:00Z'));
    expect(report).toContain('Checked 2026-12-15: 6 files, 1,705 lines.');
    expect(report).toContain(`> ${LIMIT}`);
    expect(report).toContain('**1 error, 2 warnings, 4 notes.**');
    expect(report).toContain('## Errors\n\n- `X.xml:12` Claim "a\\|b" is not defined');
    expect(report).toContain('| TrustFrameworkBase.xml | B2C_1A_TrustFrameworkBase | 1284 | yes |');
    expect(report.match(/^- /gm)!.length).toBe(issues.length);
  });

  it('writes a simulated journey as a table of steps and reasons', () => {
    const g = loadWorkspace(folder('SocialAndLocalAccounts').files).graph;
    const sg = { nodes: g.nodes, out: g.outgoing };
    const sim = simulate(sg, 'journey:SignUpOrSignIn', { choices: { 'step:journey:SignUpOrSignIn#1': 1 }, accountExists: true });
    const report = journeyReport(sim, g.nodes, 'Sign in with an existing account');
    expect(report).toContain('# Journey SignUpOrSignIn: Sign in with an existing account');
    expect(report).toContain('The journey ends by sending a token.');
    expect(report).toContain('| Step 2 | Skipped | Skipped: objectId is set. |  |');
    expect(report).toContain('| Step 7 | Sends token |');
  });
});

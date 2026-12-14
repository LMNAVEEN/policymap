import type { Workspace } from '../policy';
import { checkClaimsFlow } from './checks/claimsFlow';
import { checkFiles } from './checks/files';
import { checkExchangeTargets, checkStepOrder } from './checks/journeys';
import { checkCase, checkDuplicates, checkReferences } from './checks/references';
import { checkSchema } from './checks/schema';
import { checkUnused } from './checks/unused';
import type { Issue, Severity } from './types';

export * from './types';
export { checkSchema, B2C_SCHEMA } from './checks/schema';

/** Every check except the schema check, which is asynchronous. Fast enough to run on each edit. */
export function validateWorkspace(ws: Workspace): Issue[] {
  const g = ws.graph;
  return sortIssues([
    ...checkFiles(ws),
    ...checkReferences(g),
    ...checkDuplicates(g),
    ...checkStepOrder(g),
    ...checkExchangeTargets(g),
    ...checkClaimsFlow(g),
    ...checkCase(g),
    ...checkUnused(g),
  ]);
}

/** All checks, including the schema. */
export async function validateAll(ws: Workspace): Promise<Issue[]> {
  return sortIssues([...validateWorkspace(ws), ...(await checkSchema(ws.files))]);
}

const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

export function sortIssues(issues: Issue[]): Issue[] {
  return issues.sort(
    (a, b) =>
      RANK[a.severity] - RANK[b.severity] ||
      (a.at?.file ?? '').localeCompare(b.at?.file ?? '') ||
      (a.at?.start ?? 0) - (b.at?.start ?? 0),
  );
}

export function countBySeverity(issues: Issue[]): Record<Severity, number> {
  const out: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const i of issues) out[i.severity]++;
  return out;
}

import type { Workspace } from '../policy';
import { checkClaimsFlow } from './checks/claimsFlow';
import { checkFiles } from './checks/files';
import { checkExchangeTargets, checkStepOrder } from './checks/journeys';
import { checkCase, checkDuplicates, checkReferences } from './checks/references';
import { checkSchema } from './checks/schema';
import { checkUnused } from './checks/unused';
import { sortIssues } from './sort';
import type { Issue } from './types';

export * from './types';
export { checkSchema, B2C_SCHEMA } from './checks/schema';
export { sortIssues, countBySeverity } from './sort';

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

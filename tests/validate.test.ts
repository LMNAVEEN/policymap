import { describe, expect, it } from 'vitest';
import { loadWorkspace } from '../src/core/policy';
import type { InputFile } from '../src/core/policy';
import { validateAll, validateWorkspace } from '../src/core/validate';
import type { Issue, IssueCode, Severity } from '../src/core/validate';
import { folder, starterFolders } from './starterPack';

const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
const encoder = new TextEncoder();

interface Edit {
  file: string;
  /** Text to replace: the first occurrence, after `after` if given. */
  find: string;
  replace: string;
  after?: string;
  /** Part of `replace` whose line the issue must point to. Defaults to all of it. */
  marker?: string;
}

/** Applies text edits to a starter pack folder and returns the files and the line of each edit. */
function plant(folderName: string, edits: Edit[], extra: InputFile[] = []) {
  const texts = new Map(folder(folderName).files.map((f) => [f.path, decoder.decode(f.bytes)]));
  const lines: number[] = [];
  for (const e of edits) {
    const text = texts.get(e.file)!;
    const from = e.after ? text.indexOf(e.after) : 0;
    expect(from, `anchor ${e.after}`).toBeGreaterThanOrEqual(0);
    const at = text.indexOf(e.find, from);
    expect(at, `text to replace: ${e.find}`).toBeGreaterThanOrEqual(0);
    const changed = text.slice(0, at) + e.replace + text.slice(at + e.find.length);
    texts.set(e.file, changed);
    const markerAt = at + e.replace.indexOf(e.marker ?? e.replace);
    lines.push(changed.slice(0, markerAt).split('\n').length);
  }
  const files = [...[...texts].map(([path, text]) => ({ path, bytes: encoder.encode(text) })), ...extra];
  return { ws: loadWorkspace(files), lines };
}

function find(issues: Issue[], code: IssueCode, where: { file: string; line: number }, severity: Severity, message?: RegExp) {
  const hits = issues.filter((i) => i.code === code && i.at?.file === where.file && i.at.startLine === where.line);
  expect(hits, `${code} at ${where.file}:${where.line}; got:\n${issues.filter((i) => i.code === code).map((i) => `${i.at?.file}:${i.at?.startLine} ${i.message}`).join('\n')}`).not.toHaveLength(0);
  const hit = hits[0]!;
  expect(hit.severity).toBe(severity);
  if (message) expect(hit.message).toMatch(message);
  return hit;
}

const BASE = 'TrustFrameworkBase.xml';

describe('baseline: Microsoft starter pack', () => {
  const complete = starterFolders().filter((f) => !f.name.startsWith('scenarios/') || f.name.endsWith('passwordless'));

  it.each(complete.map((f) => [f.name, f] as const))('%s: no errors and no claim-flow warnings', async (_, f) => {
    const issues = await validateAll(loadWorkspace(f.files));
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(issues.filter((i) => i.code === 'claim-not-set')).toEqual([]);
    // The only warnings in the pack are its real surName / surname mix-up.
    expect(issues.filter((i) => i.severity === 'warning' && i.code !== 'case-mismatch')).toEqual([]);
  });

  it('does not call implicitly used items unused', () => {
    const issues = validateWorkspace(loadWorkspace(folder('LocalAccounts').files));
    const unused = issues.filter((i) => i.code === 'unused').map((i) => i.nodes[0]);
    expect(unused).not.toContain('technicalProfile:TpEngine_c3bd4fe2-1775-4013-b91d-35f16d377d13');
    expect(unused).not.toContain('journey:RedeemRefreshToken'); // used by a relying party endpoint
  });
});

describe('planted errors are caught at the right place', () => {
  it('missing reference', () => {
    const { ws, lines } = plant('LocalAccounts', [
      { file: BASE, find: 'ContentDefinitionReferenceId="api.signuporsignin"', replace: 'ContentDefinitionReferenceId="api.signuporsignin-typo"' },
    ]);
    const issue = find(validateWorkspace(ws), 'missing-reference', { file: BASE, line: lines[0]! }, 'error', /Content definition "api.signuporsignin-typo" is not defined/);
    expect(issue.nodes).toContain('step:journey:SignUpOrSignIn#1');
  });

  it('missing reference to something outside the base chain says where it is', () => {
    const extra = { path: 'Other.xml', bytes: encoder.encode('<TrustFrameworkPolicy PolicyId="B2C_1A_Other"><BuildingBlocks><ClaimsSchema><ClaimType Id="elsewhere"/></ClaimsSchema></BuildingBlocks></TrustFrameworkPolicy>') };
    const { ws, lines } = plant(
      'LocalAccounts',
      [{ file: 'SignUpOrSignin.xml', find: 'ClaimTypeReferenceId="objectId" PartnerClaimType="sub"', replace: 'ClaimTypeReferenceId="elsewhere" PartnerClaimType="sub"' }],
      [extra],
    );
    find(validateWorkspace(ws), 'missing-reference', { file: 'SignUpOrSignin.xml', line: lines[0]! }, 'error', /defined in B2C_1A_Other, which B2C_1A_signup_signin does not inherit from/);
  });

  it('missing base policy', () => {
    const { ws, lines } = plant('LocalAccounts', [
      { file: 'SignUpOrSignin.xml', find: '<PolicyId>B2C_1A_TrustFrameworkExtensions</PolicyId>', replace: '<PolicyId>B2C_1A_TrustFrameworkExtensionz</PolicyId>', marker: 'B2C_1A_' },
    ]);
    find(validateWorkspace(ws), 'missing-base-policy', { file: 'SignUpOrSignin.xml', line: lines[0]! }, 'error', /"B2C_1A_TrustFrameworkExtensionz" is not loaded/);
  });

  it('base policy loop', () => {
    const { ws, lines } = plant('LocalAccounts', [
      { file: 'TrustFrameworkLocalization.xml', find: '<PolicyId>B2C_1A_TrustFrameworkBase</PolicyId>', replace: '<PolicyId>B2C_1A_TrustFrameworkExtensions</PolicyId>' },
    ]);
    find(validateWorkspace(ws), 'base-policy-loop', { file: 'TrustFrameworkLocalization.xml', line: lines[0]! }, 'error', /loops back/);
  });

  it('duplicate Id', () => {
    const { ws, lines } = plant('LocalAccounts', [
      { file: BASE, find: '<ClaimType Id="objectId">', replace: '<ClaimType Id="email"><DataType>string</DataType></ClaimType><ClaimType Id="objectId">' },
    ]);
    const issues = validateWorkspace(ws).filter((i) => i.code === 'duplicate-id');
    expect(issues).toHaveLength(1);
    const issue = issues[0]!;
    expect(issue.message).toMatch(/Claim "email" is defined twice in policy B2C_1A_TrustFrameworkBase/);
    expect([issue.at!, ...issue.related!].map((r) => r.startLine)).toContain(lines[0]);
  });

  it('duplicate step order, which also leaves a gap', () => {
    const { ws, lines } = plant('LocalAccounts', [
      { file: BASE, after: '<UserJourney Id="SignUpOrSignIn">', find: '<OrchestrationStep Order="3"', replace: '<OrchestrationStep Order="2"' },
    ]);
    const issues = validateWorkspace(ws);
    find(issues, 'duplicate-id', { file: BASE, line: lines[0]! }, 'error', /Order 2 is used by two steps of user journey "SignUpOrSignIn"/);
    expect(issues.some((i) => i.code === 'step-order' && /jumps from step 2 to step 4/.test(i.message))).toBe(true);
  });

  it('step order gap', () => {
    const { ws, lines } = plant('LocalAccounts', [
      { file: BASE, after: '<UserJourney Id="SignUpOrSignIn">', find: '<OrchestrationStep Order="4"', replace: '<OrchestrationStep Order="6"' },
    ]);
    find(validateWorkspace(ws), 'step-order', { file: BASE, line: lines[0]! }, 'error', /User journey "SignUpOrSignIn" jumps from step 3 to step 6: steps 4 to 5 are missing/);
  });

  it('step order that is not a number', () => {
    const { ws, lines } = plant('LocalAccounts', [
      { file: BASE, after: '<UserJourney Id="ProfileEdit">', find: '<OrchestrationStep Order="2"', replace: '<OrchestrationStep Order="two"' },
    ]);
    find(validateWorkspace(ws), 'step-order', { file: BASE, line: lines[0]! }, 'error', /Order "two" in user journey "ProfileEdit" is not a whole number/);
  });

  it('broken exchange target: no such exchange', () => {
    const { ws, lines } = plant('LocalAccounts', [
      { file: BASE, find: 'ValidationClaimsExchangeId="LocalAccountSigninEmailExchange"', replace: 'ValidationClaimsExchangeId="LocalAccountSigninExchange"' },
    ]);
    find(validateWorkspace(ws), 'broken-exchange-target', { file: BASE, line: lines[0]! }, 'error', /"LocalAccountSigninExchange", but no step of user journey "SignUpOrSignIn" has a claims exchange with that Id/);
  });

  it('broken exchange target: exchange does not come after the selection', () => {
    const { ws, lines } = plant('SocialAndLocalAccounts', [
      { file: BASE, find: 'TargetClaimsExchangeId="FacebookExchange"', replace: 'TargetClaimsExchangeId="LocalAccountSigninEmailExchange"' },
    ]);
    find(validateWorkspace(ws), 'broken-exchange-target', { file: BASE, line: lines[0]! }, 'error', /is in step 1, which does not come after it/);
  });

  it('claim read before anything sets it', () => {
    const { ws, lines } = plant('LocalAccounts', [
      { file: BASE, after: '<TechnicalProfile Id="AAD-UserReadUsingObjectId">', find: '<InputClaim ClaimTypeReferenceId="objectId"', replace: '<InputClaim ClaimTypeReferenceId="upnUserName"' },
    ]);
    const issue = find(validateWorkspace(ws), 'claim-not-set', { file: BASE, line: lines[0]! }, 'warning', /Claim "upnUserName" is read by technical profile "AAD-UserReadUsingObjectId" in user journeys .*"SignUpOrSignIn".*but no earlier step sets it/);
    expect(issue.nodes[0]).toBe('claim:upnUserName');
  });

  it('claim returned in the token that the journey never sets', () => {
    const { ws, lines } = plant('LocalAccounts', [
      { file: 'SignUpOrSignin.xml', find: 'ClaimTypeReferenceId="objectId" PartnerClaimType="sub"', replace: 'ClaimTypeReferenceId="upnUserName" PartnerClaimType="sub"' },
    ]);
    find(validateWorkspace(ws), 'claim-not-set', { file: 'SignUpOrSignin.xml', line: lines[0]! }, 'warning', /"upnUserName" is returned in the token, but no step of user journey "SignUpOrSignIn" sets it/);
  });

  it('Ids that differ only by letter case', () => {
    const { ws, lines } = plant('LocalAccounts', [
      { file: BASE, find: 'ContentDefinitionReferenceId="api.signuporsignin"', replace: 'ContentDefinitionReferenceId="API.SignUpOrSignIn"' },
    ]);
    const issues = validateWorkspace(ws);
    find(issues, 'case-mismatch', { file: BASE, line: lines[0]! }, 'warning', /"API.SignUpOrSignIn" refers to content definition "api.signuporsignin"/);
    expect(issues.filter((i) => i.code === 'missing-reference')).toEqual([]);
  });

  it('unused item', () => {
    const { ws, lines } = plant('LocalAccounts', [
      { file: BASE, find: '<ClaimType Id="objectId">', replace: '<ClaimType Id="plantedUnused"><DataType>string</DataType></ClaimType><ClaimType Id="objectId">', marker: 'plantedUnused' },
    ]);
    find(validateWorkspace(ws), 'unused', { file: BASE, line: lines[0]! }, 'info', /Claim "plantedUnused" is defined but nothing uses it/);
  });

  it('malformed XML', () => {
    const { ws } = plant('LocalAccounts', [{ file: BASE, find: '</ClaimsSchema>', replace: '' }]);
    const issues = validateWorkspace(ws).filter((i) => i.code === 'xml-malformed');
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((i) => i.at?.file === BASE && i.severity === 'error')).toBe(true);
    expect(issues.map((i) => i.message).join(' ')).toMatch(/<ClaimsSchema> is not closed/);
  });

  it('file that is not a policy, and file that is not text', () => {
    const { ws } = plant('LocalAccounts', [], [
      { path: 'notes.xml', bytes: encoder.encode('<Notes/>') },
      { path: 'binary.xml', bytes: new Uint8Array([0x3c, 0xff, 0xfe, 0x3e]) },
    ]);
    const issues = validateWorkspace(ws);
    find(issues, 'not-a-policy', { file: 'notes.xml', line: 1 }, 'error', /root element is <Notes>/);
    expect(issues.find((i) => i.code === 'unreadable-file')?.message).toMatch(/binary.xml cannot be read/);
  });

  it('schema violation', async () => {
    const { ws, lines } = plant('LocalAccounts', [{ file: BASE, find: '</ClaimsSchema>', replace: '<Bogus /></ClaimsSchema>', marker: '<Bogus' }]);
    const issue = find(await validateAll(ws), 'schema', { file: BASE, line: lines[0]! }, 'error', /Element 'Bogus': This element is not expected/);
    expect(issue.message).not.toMatch(/schemas\.microsoft\.com/);
  });
});

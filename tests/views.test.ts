import { describe, expect, it } from 'vitest';
import { loadWorkspace } from '../src/core/policy';
import type { InputFile } from '../src/core/policy';
import { makeSnapshot } from '../src/core/snapshot';
import { validateWorkspace } from '../src/core/validate';
import { ModelIndex } from '../src/app/model/ModelIndex';
import { MAX_NODES, buildView, drillFor, homeViewOf } from '../src/app/views/buildView';
import { SearchIndex } from '../src/app/views/search';
import { canonicalTrail, viewLabel } from '../src/app/views/trail';
import type { View } from '../src/app/views/types';
import { folder, starterFolders } from './starterPack';

function model(files: InputFile[]) {
  const ws = loadWorkspace(files);
  return new ModelIndex(makeSnapshot(ws, files, validateWorkspace(ws)));
}

function withEdit(name: string, file: string, find: string, replace: string) {
  const files = folder(name).files.map((f) => {
    if (f.path !== file) return f;
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(f.bytes);
    expect(text).toContain(find);
    return { path: f.path, bytes: new TextEncoder().encode(text.replace(find, replace)) };
  });
  return model(files);
}

const titles = (v: View) => v.nodes.map((n) => n.title);

describe('views never draw everything, and stay consistent', () => {
  it.each(starterFolders().map((f) => [f.name, f] as const))('%s: every view of every item', (_, f) => {
    const m = model(f.files);
    let views = 0;
    for (const n of m.nodes.values()) {
      for (const state of [homeViewOf(n, m).view, drillFor(n)]) {
        if (!state) continue;
        const v = buildView(m, state);
        views++;
        expect(v.nodes.length).toBeGreaterThan(0);
        expect(v.nodes.length).toBeLessThanOrEqual(MAX_NODES);
        const keys = new Set(v.nodes.map((x) => x.key));
        expect(keys.size).toBe(v.nodes.length);
        for (const e of v.edges) {
          expect(keys.has(e.from) && keys.has(e.to), `${e.id} in ${JSON.stringify(state)}`).toBe(true);
        }
        // The searched item is actually on screen.
        if (state === homeViewOf(n, m).view) expect(keys.has(homeViewOf(n, m).select)).toBe(true);
      }
    }
    expect(views).toBeGreaterThanOrEqual(m.nodes.size);
  });
});

describe('LocalAccounts zoom levels', () => {
  const m = model(folder('LocalAccounts').files);

  it('policies: every policy, base above the policies that extend it', () => {
    const v = buildView(m, { level: 'policies' });
    expect(v.nodes).toHaveLength(6);
    expect(v.edges.filter((e) => e.kind === 'basePolicy').map((e) => [e.from, e.to])).toContainEqual([
      'policy:B2C_1A_TrustFrameworkBase',
      'policy:B2C_1A_TrustFrameworkLocalization',
    ]);
    const signup = v.nodes.find((n) => n.key === 'policy:B2C_1A_signup_signin')!;
    expect(signup.rows[0]).toMatchObject({ text: 'Runs SignUpOrSignIn', target: 'journey:SignUpOrSignIn' });
    expect(signup.drill).toEqual({ level: 'journeys', policy: 'policy:B2C_1A_signup_signin' });
  });

  it('journeys of a relying party', () => {
    const v = buildView(m, { level: 'journeys', policy: 'policy:B2C_1A_signup_signin' });
    expect(titles(v)).toEqual(expect.arrayContaining(['B2C_1A_signup_signin', 'SignUpOrSignIn', 'ProfileEdit', 'PasswordReset']));
    expect(v.edges).toContainEqual(expect.objectContaining({ from: 'policy:B2C_1A_signup_signin', to: 'journey:SignUpOrSignIn', label: 'runs' }));
  });

  it('steps in order, with what each step runs', () => {
    const v = buildView(m, { level: 'steps', journey: 'journey:SignUpOrSignIn' });
    expect(titles(v)).toEqual(['Step 1', 'Step 2', 'Step 3', 'Step 4']);
    expect(v.edges.filter((e) => e.kind === 'next')).toHaveLength(3);
    expect(v.nodes[0]!.rows.map((r) => r.text)).toContain('LocalAccountSigninEmailExchange → SelfAsserted-LocalAccountSignin-Email');
    expect(v.nodes[1]!.rows.map((r) => r.text)).toContain('Skip if objectId exists');
    expect(v.nodes[3]!.rows.map((r) => r.text)).toContain('Issuer: JwtIssuer');
  });

  it('profiles of a step, with their dependencies', () => {
    const v = buildView(m, { level: 'profiles', focus: 'step:journey:SignUpOrSignIn#2' });
    const keys = v.nodes.map((n) => n.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'technicalProfile:LocalAccountSignUpWithLogonEmail',
        'technicalProfile:AAD-UserWriteUsingLogonEmail',
        'technicalProfile:AAD-Common',
      ]),
    );
    expect(v.edges).toContainEqual(
      expect.objectContaining({ from: 'technicalProfile:LocalAccountSignUpWithLogonEmail', to: 'technicalProfile:AAD-UserWriteUsingLogonEmail', label: 'validates with' }),
    );
  });

  it('claims of a profile: inputs flow in, outputs flow out', () => {
    const v = buildView(m, { level: 'claims', focus: 'technicalProfile:AAD-UserReadUsingObjectId' });
    expect(v.edges).toContainEqual(expect.objectContaining({ from: 'claim:objectId', to: 'technicalProfile:AAD-UserReadUsingObjectId', label: 'in' }));
    expect(v.edges).toContainEqual(expect.objectContaining({ from: 'technicalProfile:AAD-UserReadUsingObjectId', to: 'claim:displayName', label: 'out' }));
  });

  it('a claim and everything that uses it', () => {
    const v = buildView(m, { level: 'claims', focus: 'claim:objectId' });
    expect(v.nodes.length + v.hidden).toBeGreaterThan(10);
    expect(v.nodes.find((n) => n.focus)!.key).toBe('claim:objectId');
    // A precondition that tests the claim is shown as its step.
    expect(v.edges.some((e) => e.label === 'tests' && e.to.startsWith('step:'))).toBe(true);
  });

  it('breadcrumbs for a jump straight to a step', () => {
    const trail = canonicalTrail({ level: 'profiles', focus: 'step:journey:SignUpOrSignIn#2' }, m);
    expect(trail.map((s) => viewLabel(s, m).label)).toEqual(['Policies', 'All journeys', 'SignUpOrSignIn', 'Step 2']);
  });
});

describe('breakage on the map', () => {
  it('a missing profile appears as a red placeholder, and its step, journey and policy count the error', () => {
    const m = withEdit('LocalAccounts', 'TrustFrameworkBase.xml', 'TechnicalProfileReferenceId="AAD-UserReadUsingObjectId"', 'TechnicalProfileReferenceId="AAD-Gone"');
    const steps = buildView(m, { level: 'steps', journey: 'journey:SignUpOrSignIn' });
    const step3 = steps.nodes.find((n) => n.title === 'Step 3')!;
    expect(step3.issues.error).toBeGreaterThan(0);
    expect(step3.rows.find((r) => r.text.includes('AAD-Gone'))?.tone).toBe('error');

    const profiles = buildView(m, { level: 'profiles', focus: step3.key });
    const ghost = profiles.nodes.find((n) => n.missing)!;
    expect(ghost).toMatchObject({ key: 'missing:technicalProfile:AAD-Gone', title: 'AAD-Gone' });
    expect(profiles.edges.find((e) => e.to === ghost.key)?.broken).toBe(true);

    expect(m.counts('journey:SignUpOrSignIn', true).error).toBeGreaterThan(0);
    expect(m.counts('policy:B2C_1A_TrustFrameworkBase', true).error).toBeGreaterThan(0);
    expect(m.counts('policy:B2C_1A_signup_signin', true).error).toBe(0);
  });

  it('a missing base policy appears above the policy that names it', () => {
    const m = withEdit('LocalAccounts', 'SignUpOrSignin.xml', '<PolicyId>B2C_1A_TrustFrameworkExtensions</PolicyId>', '<PolicyId>B2C_1A_Nope</PolicyId>');
    const v = buildView(m, { level: 'policies' });
    expect(v.edges).toContainEqual(expect.objectContaining({ from: 'missing:policy:B2C_1A_Nope', to: 'policy:B2C_1A_signup_signin', broken: true }));
  });
});

describe('search', () => {
  const m = model(folder('SocialAndLocalAccountsWithMfa').files);
  const search = new SearchIndex(m);

  it('puts an exact Id first', () => {
    expect(search.search('AAD-Common')[0]!.key).toBe('technicalProfile:AAD-Common');
  });

  it('finds word starts and letters in order, ignoring case', () => {
    expect(search.search('readusingobjectid').map((h) => h.key)).toContain('technicalProfile:AAD-UserReadUsingObjectId');
    expect(search.search('phonefactor').length).toBeGreaterThan(0);
    expect(search.search('aadurd').map((h) => h.key)).toContain('technicalProfile:AAD-UserReadUsingObjectId');
  });

  it('finds steps by journey name and display names', () => {
    expect(search.search('signuporsignin step 2')[0]!.key).toBe('step:journey:SignUpOrSignIn#2');
    expect(search.search("user's object id").map((h) => h.key)).toContain('claim:objectId');
  });

  it('lands each hit in a view that shows it', () => {
    for (const hit of search.search('a', 200)) {
      const { view, select } = homeViewOf(m.nodes.get(hit.key)!, m);
      expect(buildView(m, view).nodes.map((n) => n.key)).toContain(select);
    }
  });
});

import { describe, expect, it } from 'vitest';
import { impactOf } from '../src/core/edit/impact';
import { loadWorkspace } from '../src/core/policy';
import type { InputFile } from '../src/core/policy';
import { makeSnapshot } from '../src/core/snapshot';
import { validateWorkspace } from '../src/core/validate';
import { ModelIndex } from '../src/app/model/ModelIndex';
import { MAX_DETAILS, overviewOf, placeOf, pulseOf } from '../src/app/overview/graph';
import { folder, starterFolders } from './starterPack';

function model(files: InputFile[]) {
  const ws = loadWorkspace(files);
  return new ModelIndex(makeSnapshot(ws, files, validateWorkspace(ws)));
}

function edited(name: string, file: string, find: string, replace: string) {
  return model(
    folder(name).files.map((f) => {
      if (f.path !== file) return f;
      const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(f.bytes);
      expect(text).toContain(find);
      return { path: f.path, bytes: new TextEncoder().encode(text.split(find).join(replace)) };
    }),
  );
}

const ids = (list: { id: string }[]) => list.map((x) => x.id);

describe('3D overview', () => {
  const m = model(folder('SocialAndLocalAccounts').files);

  it('shows only policies and journeys until something is in focus', () => {
    const o = overviewOf(m);
    expect(o.focus).toBeUndefined();
    expect(new Set(o.nodes.map((n) => n.tier))).toEqual(new Set(['policy', 'journey']));
    expect(ids(o.nodes)).toContain('policy:B2C_1A_signup_signin');
    expect(ids(o.nodes)).toContain('journey:SignUpOrSignIn');
    // Base above derived, a relying party starts its journey, the base holds the journeys.
    const links = ids(o.links);
    expect(links).toContain('base:policy:B2C_1A_TrustFrameworkBase->policy:B2C_1A_TrustFrameworkLocalization');
    expect(links).toContain('starts:policy:B2C_1A_signup_signin->journey:SignUpOrSignIn');
    expect(links).toContain('defines:policy:B2C_1A_TrustFrameworkBase->journey:SignUpOrSignIn');
    expect(o.nodes.every((n) => n.status !== 'error')).toBe(true); // the base policy has a warning in the pack itself
  });

  it('adds the steps and technical profiles of the journey in focus, from any item inside it', () => {
    const o = overviewOf(m, 'claimsExchange:journey:SignUpOrSignIn/facebookexchange');
    expect(o.focus).toBe('journey:SignUpOrSignIn');
    const details = o.nodes.filter((n) => n.tier === 'detail');
    expect(details.filter((n) => n.id.startsWith('step:'))).toHaveLength(7);
    expect(ids(details)).toContain('technicalProfile:Facebook-OAUTH');
    expect(ids(details)).toContain('technicalProfile:JwtIssuer');
    expect(details.every((n) => n.near === 'journey:SignUpOrSignIn')).toBe(true);
    const links = ids(o.links);
    expect(links).toContain('step:journey:SignUpOrSignIn->step:journey:SignUpOrSignIn#1');
    expect(links).toContain('step:step:journey:SignUpOrSignIn#1->step:journey:SignUpOrSignIn#2');
    expect(links).toContain('runs:step:journey:SignUpOrSignIn#7->technicalProfile:JwtIssuer');
    // A technical profile on its own has no journey to focus.
    expect(overviewOf(m, 'technicalProfile:JwtIssuer').focus).toBeUndefined();
  });

  it('never shows more than a few dozen details, for every starter pack journey', () => {
    for (const { files } of starterFolders()) {
      const mm = model(files);
      const base = overviewOf(mm).nodes.length;
      for (const n of mm.nodes.values()) {
        if (n.kind !== 'journey' && n.kind !== 'subJourney') continue;
        const o = overviewOf(mm, n.key);
        expect(o.nodes.length - base).toBeLessThanOrEqual(MAX_DETAILS);
        const shown = new Set(ids(o.nodes));
        for (const l of o.links) expect(shown.has(l.source) && shown.has(l.target)).toBe(true);
      }
    }
  });

  it('places hidden items on the journey they are in, or on their policy', () => {
    const o = overviewOf(m);
    const shown = new Set(ids(o.nodes));
    expect(placeOf(m, shown, 'step:journey:SignUpOrSignIn#3')).toBe('journey:SignUpOrSignIn');
    expect(placeOf(m, shown, 'technicalProfile:Facebook-OAUTH')).toMatch(/^policy:/);
    expect(placeOf(m, shown, 'technicalProfile:Nope')).toBeUndefined();
  });

  it('turns a missing base policy into a red stand-in', () => {
    const mm = edited('SocialAndLocalAccounts', 'TrustFrameworkExtensions.xml', '<PolicyId>B2C_1A_TrustFrameworkLocalization</PolicyId>', '<PolicyId>B2C_1A_Nowhere</PolicyId>');
    const o = overviewOf(mm);
    const missing = o.nodes.find((n) => n.label === 'B2C_1A_Nowhere')!;
    expect(missing).toMatchObject({ tier: 'policy', status: 'error', kindText: 'Missing policy' });
    expect(o.links.find((l) => l.source === missing.id)).toMatchObject({ kind: 'base', broken: true });
  });

  it('sends a break from the broken item out to the journeys and policies that depend on it', () => {
    // Every reference to the profile now points nowhere.
    const mm = edited('SocialAndLocalAccounts', 'TrustFrameworkBase.xml', '<TechnicalProfile Id="AAD-UserReadUsingObjectId">', '<TechnicalProfile Id="AAD-ReadUser">');
    const issue = mm.issues.find((i) => i.code === 'missing-reference' && i.message.includes('AAD-UserReadUsingObjectId'))!;
    expect(issue).toBeDefined();
    const impact = impactOf({ nodes: mm.nodes, incoming: mm.in }, issue.nodes);

    const far = overviewOf(mm);
    const pulse = pulseOf(mm, far, impact);
    expect(pulse.nodes).toContain('journey:SignUpOrSignIn');
    expect(pulse.nodes).toContain('policy:B2C_1A_signup_signin');
    const hops = pulse.links.map((l) => `${l.source} > ${l.target} @${l.depth}`);
    expect(hops).toContain('journey:SignUpOrSignIn > policy:B2C_1A_signup_signin @0');
    // The pulse only uses places on screen, and starts where the break is.
    const shown = new Set(ids(far.nodes));
    for (const l of pulse.links) expect(shown.has(l.source) && shown.has(l.target)).toBe(true);
    expect(Math.min(...pulse.links.map((l) => l.depth))).toBe(0);

    // In focus, the pulse runs through the steps that use the profile.
    const near = overviewOf(mm, 'journey:SignUpOrSignIn');
    const closer = pulseOf(mm, near, impact);
    expect(closer.nodes).toContain('step:journey:SignUpOrSignIn#5');
    expect(closer.links.some((l) => l.source === 'step:journey:SignUpOrSignIn#5' && l.target === 'journey:SignUpOrSignIn')).toBe(true);
  });

  it('colours journeys by the problems inside them', () => {
    const mm = edited('SocialAndLocalAccounts', 'TrustFrameworkBase.xml', 'TechnicalProfileReferenceId="SelfAsserted-Social"', 'TechnicalProfileReferenceId="SelfAsserted-Socia"');
    const o = overviewOf(mm);
    expect(o.nodes.find((n) => n.id === 'journey:SignUpOrSignIn')!.status).toBe('error');
    expect(o.nodes.find((n) => n.id === 'policy:B2C_1A_signup_signin')!.status).toBe('ok');
  });
});

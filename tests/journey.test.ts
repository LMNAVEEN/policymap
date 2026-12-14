import { describe, expect, it } from 'vitest';
import { choicesOf, presetsOf, simulate } from '../src/core/journey/simulate';
import type { SimGraph, Simulation } from '../src/core/journey/simulate';
import { loadWorkspace } from '../src/core/policy';
import { folder, starterFolders } from './starterPack';

function graphOf(name: string): SimGraph {
  const g = loadWorkspace(folder(name).files).graph;
  return { nodes: g.nodes, out: g.outgoing };
}

/** "1 ran, 2 skipped, …" for readable expectations. */
const path = (sim: Simulation) => sim.steps.map((s) => `${s.step.slice(s.step.lastIndexOf('#') + 1)} ${s.status}`);

describe('journey simulation', () => {
  const g = graphOf('SocialAndLocalAccounts');
  const journey = 'journey:SignUpOrSignIn';
  const step1 = `step:${journey}#1`;

  it('lists the choices on the sign-in page: social button, sign-in form, sign-up link', () => {
    const choices = choicesOf(g, step1);
    expect(choices.map((c) => c.kind)).toEqual(['provider', 'signIn', 'signUp']);
    expect(choices[0]!.label).toBe('Continue with Facebook');
    expect(choices[2]!.label).toBe('Sign up (SignUpWithLogonEmailExchange)');
  });

  it('local sign-in skips the sign-up and social steps', () => {
    const sim = simulate(g, journey, { choices: { [step1]: 1 }, accountExists: true });
    expect(path(sim)).toEqual(['1 ran', '2 skipped', '3 skipped', '4 skipped', '5 ran', '6 skipped', '7 end']);
    expect(sim.outcome).toBe('token');
    expect(sim.claims.get('authenticationSource')).toBe('localAccountAuthentication');
    expect(sim.steps[1]!.reason).toBe('Skipped: objectId is set.');
    expect(sim.steps[2]!.reason).toBe('Skipped: authenticationSource is "localAccountAuthentication".');
  });

  it('local sign-up runs the sign-up page, which creates the account', () => {
    const sim = simulate(g, journey, { choices: { [step1]: 2 }, accountExists: false });
    expect(path(sim)).toEqual(['1 ran', '2 ran', '3 skipped', '4 skipped', '5 ran', '6 skipped', '7 end']);
    expect(sim.steps[1]!.profiles).toEqual(['technicalProfile:LocalAccountSignUpWithLogonEmail', 'technicalProfile:AAD-UserWriteUsingLogonEmail']);
    expect(sim.steps[1]!.set).toContain('newUser');
  });

  it('a new social user is asked for their details and written to the directory', () => {
    const sim = simulate(g, journey, { choices: { [step1]: 0 }, accountExists: false });
    expect(path(sim)).toEqual(['1 ran', '2 ran', '3 ran', '4 ran', '5 skipped', '6 skipped', '7 end']);
    expect(sim.steps[1]!.exchange).toBe(`claimsExchange:${journey}/facebookexchange`);
    expect(sim.steps[2]!.set).toEqual([]);
  });

  it('a returning social user is found in the directory and skips the profile page', () => {
    const sim = simulate(g, journey, { choices: { [step1]: 0 }, accountExists: true });
    expect(path(sim)).toEqual(['1 ran', '2 ran', '3 ran', '4 skipped', '5 skipped', '6 skipped', '7 end']);
    expect(sim.steps[2]!.set).toContain('objectId');
  });

  it('stops with an error when a required read finds no account, and marks later steps not reached', () => {
    // Profile edit needs an account; without one, the read raises an error.
    const sim = simulate(g, 'journey:ProfileEdit', { choices: {}, accountExists: false });
    expect(sim.outcome).toBe('error');
    const failed = sim.steps.find((s) => s.status === 'error')!;
    expect(failed.reason).toMatch(/there is no account/);
    expect(sim.steps.at(-1)!.status).toBe('notReached');
  });

  it('offers ready-made scenarios from the first selection page', () => {
    expect(presetsOf(g, journey).map((p) => p.label)).toEqual([
      'Facebook: new user',
      'Facebook: returning user',
      'Sign in with an existing account',
      'Sign up as a new user',
    ]);
  });

  it('every preset of every journey in the starter pack reaches the token, or stops with a reason', () => {
    let runs = 0;
    for (const f of starterFolders()) {
      const ws = loadWorkspace(f.files).graph;
      const sg = { nodes: ws.nodes, out: ws.outgoing };
      for (const node of ws.nodes.values()) {
        if (node.kind !== 'journey') continue;
        for (const preset of presetsOf(sg, node.key)) {
          const sim = simulate(sg, node.key, preset.scenario);
          runs++;
          const where = `${f.name} ${node.id} ${preset.label}`;
          expect(sim.steps.length, where).toBeGreaterThan(0);
          expect(['token', 'error'], where).toContain(sim.outcome);
          for (const s of sim.steps) expect(s.reason, where).not.toBe('');
        }
      }
    }
    expect(runs).toBeGreaterThan(30);
  });
});

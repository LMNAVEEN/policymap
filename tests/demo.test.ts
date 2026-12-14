import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { STARTER_PACK } from './starterPack';

it('the demo policies are the starter pack’s files, byte for byte', () => {
  const demo = join(import.meta.dirname, '..', 'src', 'demo', 'starter-pack');
  const xml = readdirSync(demo).filter((f) => f.endsWith('.xml'));
  expect(xml).toHaveLength(6);
  for (const f of xml) expect(readFileSync(join(demo, f)).equals(readFileSync(join(STARTER_PACK, 'SocialAndLocalAccounts', f))), f).toBe(true);
});

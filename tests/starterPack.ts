import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { InputFile } from '../src/core/policy';

export const STARTER_PACK = join(import.meta.dirname, '..', 'vendor', 'starter-pack');

export interface StarterFolder {
  name: string;
  files: InputFile[];
}

/** Every folder in the starter pack that holds XML files, with those files' raw bytes. */
export function starterFolders(): StarterFolder[] {
  if (!existsSync(STARTER_PACK)) {
    throw new Error('Starter pack missing. Run `npm run starter-pack` first.');
  }
  const out: StarterFolder[] = [];
  const walk = (dir: string) => {
    const entries = readdirSync(dir).filter((e) => e !== '.git');
    const xml = entries.filter((e) => e.toLowerCase().endsWith('.xml'));
    if (xml.length) {
      out.push({
        name: relative(STARTER_PACK, dir).replaceAll('\\', '/'),
        files: xml.map((e) => ({ path: e, bytes: new Uint8Array(readFileSync(join(dir, e))) })),
      });
    }
    for (const e of entries) if (statSync(join(dir, e)).isDirectory()) walk(join(dir, e));
  };
  walk(STARTER_PACK);
  return out;
}

export function folder(name: string): StarterFolder {
  const found = starterFolders().find((f) => f.name === name);
  if (!found) throw new Error(`No starter pack folder ${name}`);
  return found;
}

/** The MFA starter pack plus copies of its base policy under new ids, past 10,000 lines. */
export function tenThousandLines(): InputFile[] {
  const source = folder('SocialAndLocalAccountsWithMfa').files;
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  const files = [...source];
  let lines = source.reduce((n, f) => n + decoder.decode(f.bytes).split('\n').length, 0);
  const baseText = decoder.decode(source.find((f) => f.path === 'TrustFrameworkBase.xml')!.bytes);
  for (let i = 0; lines < 10_000; i++) {
    const text = baseText.replace('PolicyId="B2C_1A_TrustFrameworkBase"', `PolicyId="B2C_1A_Copy${i}"`);
    files.push({ path: `Copy${i}.xml`, bytes: new TextEncoder().encode(text) });
    lines += text.split('\n').length;
  }
  if (lines < 10_000) throw new Error('Not enough lines');
  return files;
}

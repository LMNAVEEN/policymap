import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const PACK = join(import.meta.dirname, '..', 'vendor', 'starter-pack');

export interface Upload {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export function starterFiles(folder: string, edit?: { file: string; find: string; replace: string }): Upload[] {
  const dir = join(PACK, folder);
  return readdirSync(dir)
    .filter((f) => f.endsWith('.xml'))
    .map((name) => {
      let buffer = readFileSync(join(dir, name));
      if (edit && edit.file === name) {
        const text = buffer.toString('utf8');
        if (!text.includes(edit.find)) throw new Error(`not found: ${edit.find}`);
        buffer = Buffer.from(text.replace(edit.find, edit.replace), 'utf8');
      }
      return { name, mimeType: 'text/xml', buffer };
    });
}

export async function load(page: Page, files: Upload[]) {
  await page.goto('/');
  await page.getByTestId('file-input').setInputFiles(files);
  await expect(page.getByTestId('map')).toBeVisible();
}

export const card = (page: Page, key: string) => page.locator(`[data-testid="card"][data-key="${key}"]`);

/** The MFA starter pack plus copies of its base policy under new ids, past 10,000 lines. */
export function tenThousandLines(): Upload[] {
  const files = starterFiles('SocialAndLocalAccountsWithMfa');
  const base = files.find((f) => f.name === 'TrustFrameworkBase.xml')!.buffer.toString('utf8');
  let lines = files.reduce((n, f) => n + f.buffer.toString('utf8').split('\n').length, 0);
  for (let i = 0; lines < 10_000; i++) {
    const text = base.replace('PolicyId="B2C_1A_TrustFrameworkBase"', `PolicyId="B2C_1A_Copy${i}"`);
    files.push({ name: `Copy${i}.xml`, mimeType: 'text/xml', buffer: Buffer.from(text) });
    lines += text.split('\n').length;
  }
  return files;
}

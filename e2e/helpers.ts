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

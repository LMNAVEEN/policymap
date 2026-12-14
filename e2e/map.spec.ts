import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const PACK = join(import.meta.dirname, '..', 'vendor', 'starter-pack');

interface Upload {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

function starterFiles(folder: string, edit?: { file: string; find: string; replace: string }): Upload[] {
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

async function load(page: Page, files: Upload[]) {
  await page.goto('/');
  await page.getByTestId('file-input').setInputFiles(files);
  await expect(page.getByTestId('map')).toBeVisible();
}

const card = (page: Page, key: string) => page.locator(`[data-testid="card"][data-key="${key}"]`);

test('loads the starter pack and drills from policies down to claims', async ({ page }) => {
  await load(page, starterFiles('LocalAccounts'));
  await expect(page.getByTestId('card')).toHaveCount(6);
  await expect(card(page, 'policy:B2C_1A_TrustFrameworkBase')).toBeVisible();

  // Policies > journeys
  await card(page, 'policy:B2C_1A_signup_signin').dblclick();
  await expect(card(page, 'journey:SignUpOrSignIn')).toBeVisible();
  // Journeys > steps
  await card(page, 'journey:SignUpOrSignIn').dblclick();
  await expect(page.getByTestId('card')).toHaveCount(4);
  await expect(card(page, 'step:journey:SignUpOrSignIn#1')).toContainText('LocalAccountSigninEmailExchange → SelfAsserted-LocalAccountSignin-Email');
  // Steps > technical profiles
  await card(page, 'step:journey:SignUpOrSignIn#3').dblclick();
  await expect(card(page, 'technicalProfile:AAD-UserReadUsingObjectId')).toBeVisible();
  // Technical profiles > claims
  await card(page, 'technicalProfile:AAD-UserReadUsingObjectId').dblclick();
  await expect(card(page, 'claim:objectId')).toBeVisible();

  const crumbs = page.getByRole('navigation', { name: 'Zoom levels' });
  await expect(crumbs).toContainText('Policies');
  await expect(crumbs).toContainText('SignUpOrSignIn');
  await expect(crumbs).toContainText('Step 3');
  await expect(crumbs).toContainText('AAD-UserReadUsingObjectId');

  // Back to the top through the breadcrumb.
  await crumbs.getByRole('button').first().click();
  await expect(page.getByTestId('card')).toHaveCount(6);
});

test('selecting an item shows its details and source', async ({ page }) => {
  await load(page, starterFiles('LocalAccounts'));
  await card(page, 'policy:B2C_1A_TrustFrameworkBase').click();
  const details = page.getByTestId('details');
  await expect(details).toContainText('B2C_1A_TrustFrameworkBase');
  await expect(details).toContainText('TrustFrameworkBase.xml, lines 2–980');
  await expect(details.locator('.source')).toContainText('<TrustFrameworkPolicy');
});

test('search flies to any item', async ({ page }) => {
  await load(page, starterFiles('LocalAccounts'));
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder(/Search technical profiles/).fill('readusingobjectid');
  await page.keyboard.press('Enter');
  await expect(card(page, 'technicalProfile:AAD-UserReadUsingObjectId')).toBeVisible();
  await expect(page.getByTestId('details')).toContainText('AAD-UserReadUsingObjectId');
  await expect(page.getByTestId('details')).toContainText('Run by');
});

test('a broken reference turns its step red and the problem list flies to it', async ({ page }) => {
  await load(
    page,
    starterFiles('LocalAccounts', {
      file: 'TrustFrameworkBase.xml',
      find: 'TechnicalProfileReferenceId="AAD-UserReadUsingObjectId"',
      replace: 'TechnicalProfileReferenceId="AAD-Gone"',
    }),
  );
  await expect(card(page, 'policy:B2C_1A_TrustFrameworkBase')).toHaveAttribute('data-state', 'has-error');
  await page.getByTestId('issue-toggle').click();
  const row = page.getByTestId('issue-row').filter({ hasText: 'Technical profile "AAD-Gone" is not defined' });
  await expect(row).toBeVisible();
  await row.click();
  await expect(card(page, 'step:journey:SignUpOrSignIn#3')).toHaveAttribute('data-state', 'has-error');
  await card(page, 'step:journey:SignUpOrSignIn#3').dblclick();
  await expect(card(page, 'missing:technicalProfile:AAD-Gone')).toBeVisible();
});

test('the schema check runs in the browser and reports schema errors', async ({ page }) => {
  await load(page, starterFiles('LocalAccounts', { file: 'TrustFrameworkBase.xml', find: '</ClaimsSchema>', replace: '<Bogus /></ClaimsSchema>' }));
  await expect(page.getByTestId('schema-done')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('issue-toggle').click();
  await expect(page.getByTestId('issues-panel')).toContainText("Element 'Bogus': This element is not expected");
});

test('a clean starter pack passes the schema check in the browser', async ({ page }) => {
  await load(page, starterFiles('SocialAndLocalAccountsWithMfa'));
  await expect(page.getByTestId('schema-done')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.count.error')).toHaveText('0');
});

/** The MFA starter pack plus copies of its base policy under new ids, past 10,000 lines. */
function tenThousandLines(): Upload[] {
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

test('10,000 lines load and draw in under 2 seconds', async ({ page }) => {
  const files = tenThousandLines();
  const lines = files.reduce((n, f) => n + f.buffer.toString('utf8').split('\n').length, 0);
  await page.goto('/');
  // Warm up: the first visit also downloads code, which is not what this measures.
  await page.getByTestId('file-input').setInputFiles(starterFiles('LocalAccounts'));
  await expect(page.getByTestId('card').first()).toBeVisible();
  await page.goto('/');

  const started = Date.now();
  await page.getByTestId('file-input').setInputFiles(files);
  await expect(page.getByTestId('card').first()).toBeVisible();
  const ms = Date.now() - started;
  console.log(`${lines} lines: map drawn in ${ms} ms`);
  expect(ms).toBeLessThan(2000);
});

test('panning the fullest view of 10,000 lines stays at 60 frames a second', async ({ page }) => {
  // "All journeys" of the 10,000-line workspace is the fullest view it has (about 30 cards).
  await load(page, tenThousandLines());
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder(/Search technical profiles/).fill('SignUpOrSignIn');
  await page.keyboard.press('Enter');
  await expect.poll(() => page.getByTestId('card').count()).toBeGreaterThanOrEqual(30);
  await page.waitForTimeout(800);

  await page.evaluate(() => {
    const w = window as unknown as { frames_: number[] };
    w.frames_ = [];
    let last = performance.now();
    const tick = (now: number) => {
      w.frames_.push(now - last);
      last = now;
      if (w.frames_.length < 400) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const box = (await page.getByTestId('map').boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 0; i < 90; i++) {
    await page.mouse.move(box.x + 40 + (i % 45) * 12, box.y + box.height / 2 + (i % 30) * 4);
  }
  await page.mouse.up();
  const frames = await page.evaluate(() => (window as unknown as { frames_: number[] }).frames_.slice(5));
  const sorted = [...frames].sort((a, b) => a - b);
  const p95 = sorted[Math.floor(sorted.length * 0.95)]!;
  const fps = 1000 / (frames.reduce((a, b) => a + b, 0) / frames.length);
  console.log(`panning ${await page.getByTestId('card').count()} cards: ${fps.toFixed(0)} fps average, 95th percentile frame ${p95.toFixed(1)} ms`);
  expect(fps).toBeGreaterThan(55);
  expect(p95).toBeLessThan(25);
});

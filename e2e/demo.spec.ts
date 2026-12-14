import { expect, test } from '@playwright/test';
import type { Download, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { card, load, starterFiles } from './helpers';

async function save(page: Page, click: () => Promise<void>): Promise<{ name: string; bytes: Buffer }> {
  const [file] = await Promise.all([page.waitForEvent('download'), click()]);
  return { name: (file as Download).suggestedFilename(), bytes: readFileSync(await file.path()) };
}

test('exports the files, a problems report, a journey walk-through and a picture', async ({ page }) => {
  await load(page, starterFiles('SocialAndLocalAccounts'));
  const dialog = page.getByTestId('export-dialog');

  await page.getByTestId('export').click();
  await expect(dialog.getByTestId('export-changed')).toBeDisabled();
  await expect(dialog.getByTestId('export-journey')).toBeDisabled();
  const zip = await save(page, () => dialog.getByTestId('export-all').click());
  expect(zip.name).toBe('policies.zip');
  expect(zip.bytes.subarray(0, 2).toString()).toBe('PK');
  // Stored, not compressed: the original bytes are inside the zip.
  const base = readFileSync('vendor/starter-pack/SocialAndLocalAccounts/TrustFrameworkBase.xml');
  expect(zip.bytes.includes(base)).toBe(true);

  await page.getByTestId('export').click();
  const report = await save(page, () => dialog.getByTestId('export-report').click());
  expect(report.name).toBe('policy-check-report.md');
  expect(report.bytes.toString()).toContain('These checks cannot prove a policy runs.');
  expect(report.bytes.toString()).toContain('"surName" refers to claim "surname"');

  await card(page, 'policy:B2C_1A_signup_signin').dblclick();
  await card(page, 'journey:SignUpOrSignIn').dblclick();
  await page.getByLabel('Reduce motion').check();
  await page.getByTestId('sim-open').click();
  await page.getByTestId('export').click();
  const walk = await save(page, () => dialog.getByTestId('export-journey').click());
  expect(walk.name).toBe('journey-SignUpOrSignIn.md');
  expect(walk.bytes.toString()).toContain('# Journey SignUpOrSignIn: Facebook: new user');

  await page.getByTestId('export').click();
  const png = await save(page, () => dialog.getByTestId('export-png').click());
  expect(png.name).toBe('map-Steps-SignUpOrSignIn.png');
  expect(png.bytes.subarray(1, 4).toString()).toBe('PNG');
  expect(png.bytes.length).toBeGreaterThan(20_000);
});

test('the guided demo walks through the map, a simulation, a breaking edit and its fix', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('demo').click();
  const tour = page.getByTestId('tour');
  const next = tour.getByTestId('tour-next');
  await expect(tour).toContainText('A map of your policies');
  await expect(page.getByTestId('card')).toHaveCount(6);

  await next.click();
  await expect(tour).toContainText('Zoom in to a journey');
  await expect(card(page, 'step:journey:SignUpOrSignIn#7')).toBeVisible();

  await next.click();
  await expect(page.getByTestId('simulator')).toBeVisible();
  await expect(card(page, 'step:journey:SignUpOrSignIn#4')).toHaveAttribute('data-sim', 'ran', { timeout: 10_000 });

  await next.click();
  await expect(tour).toContainText('Change one choice');
  await expect(card(page, 'step:journey:SignUpOrSignIn#2')).toHaveAttribute('data-sim', 'skipped', { timeout: 10_000 });
  await page.screenshot({ path: 'test-results/demo-sim.png' });

  await next.click();
  const guide = page.getByTestId('guide');
  await expect(guide).toContainText('broke');
  await expect(page.locator('.issue-toggle .count.error')).not.toHaveText('0');

  // The same break in 3D: a red pulse from the broken step to what depends on it.
  await next.click();
  await expect(tour).toContainText('The same break, in 3D');
  await expect(page.getByTestId('overview')).toHaveAttribute('data-ready', 'true', { timeout: 15_000 });
  expect(Number(await page.getByTestId('overview').getAttribute('data-pulse'))).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/demo-3d.png' });

  // Back in 2D for the fix.
  await next.click();
  await expect(tour).toContainText('checked before you apply it');
  await expect(page.getByTestId('map')).toBeVisible();
  await page.waitForTimeout(800); // let the outline and card settle for the picture
  await page.screenshot({ path: 'test-results/demo-guide.png' });

  await next.click();
  await expect(guide).toBeHidden();
  await expect(page.locator('.issue-toggle .count.error')).toHaveText('0');

  await next.click();
  await expect(tour).toContainText('Test in a B2C tenant before release.');
  await next.click();
  await expect(tour).toBeHidden();
});
